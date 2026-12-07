import { randomUUID } from "node:crypto";
import { Router } from "express";
import {
  db,
  learningSprintCompletionsTable,
  learningSprintEnrollmentsTable,
  usersTable,
  type LearningSprintCompletion,
  type LearningSprintEnrollment,
} from "@workspace/db";
import { and, desc, eq, inArray } from "drizzle-orm";
import {
  findSprintCatalog,
  nextSprintItem,
  orderedSprintItems,
  snapshotSprintCatalog,
  SPRINT_CATALOGS,
} from "../lib/sprint-catalog";

const router = Router();

class SprintError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

function sprintDto(
  enrollment: LearningSprintEnrollment,
  completions: LearningSprintCompletion[],
) {
  return {
    id: enrollment.id,
    programId: enrollment.programId,
    catalogVersion: enrollment.catalogVersion,
    status: enrollment.status,
    program: enrollment.catalogSnapshot,
    startedAt: enrollment.startedAt.toISOString(),
    completedAt: enrollment.completedAt?.toISOString() ?? null,
    abandonedAt: enrollment.abandonedAt?.toISOString() ?? null,
    updatedAt: enrollment.updatedAt.toISOString(),
    completions: completions
      .map((completion) => ({
        itemId: completion.itemId,
        item: completion.itemSnapshot,
        completedAt: completion.completedAt.toISOString(),
      }))
      .sort(
        (left, right) =>
          left.item.day - right.item.day || left.item.order - right.item.order,
      ),
  };
}

function sendSprintError(res: import("express").Response, error: unknown) {
  if (error instanceof SprintError) {
    res.status(error.status).json({ error: error.message });
    return;
  }
  if ((error as { code?: string } | null)?.code === "23505") {
    res.status(409).json({ error: "Finish or abandon your active program first." });
    return;
  }
  res.status(503).json({ error: "Programs are temporarily unavailable." });
}

router.use("/programs", (_req, res, next) => {
  res.set("Cache-Control", "private, no-store");
  next();
});

router.get("/programs", async (req, res) => {
  if (!req.isAuthenticated()) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }
  try {
    const enrollments = await db
      .select()
      .from(learningSprintEnrollmentsTable)
      .where(eq(learningSprintEnrollmentsTable.userId, req.user.id))
      .orderBy(desc(learningSprintEnrollmentsTable.startedAt))
      .limit(100);
    const ids = enrollments.map((enrollment) => enrollment.id);
    const completions = ids.length
      ? await db
          .select()
          .from(learningSprintCompletionsTable)
          .where(
            and(
              eq(learningSprintCompletionsTable.userId, req.user.id),
              inArray(learningSprintCompletionsTable.sprintId, ids),
            ),
          )
      : [];
    res.json({
      catalogs: SPRINT_CATALOGS,
      enrollments: enrollments.map((enrollment) =>
        sprintDto(
          enrollment,
          completions.filter(
            (completion) => completion.sprintId === enrollment.id,
          ),
        ),
      ),
    });
  } catch (error) {
    sendSprintError(res, error);
  }
});

router.get("/programs/current", async (req, res) => {
  if (!req.isAuthenticated()) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }
  try {
    const [enrollment] = await db
      .select()
      .from(learningSprintEnrollmentsTable)
      .where(
        and(
          eq(learningSprintEnrollmentsTable.userId, req.user.id),
          eq(learningSprintEnrollmentsTable.status, "active"),
        ),
      )
      .limit(1);
    if (!enrollment) {
      res.json({ enrollment: null });
      return;
    }
    const completions = await db
      .select()
      .from(learningSprintCompletionsTable)
      .where(
        and(
          eq(learningSprintCompletionsTable.userId, req.user.id),
          eq(learningSprintCompletionsTable.sprintId, enrollment.id),
        ),
      );
    res.json({ enrollment: sprintDto(enrollment, completions) });
  } catch (error) {
    sendSprintError(res, error);
  }
});

router.post("/programs/:programId/start", async (req, res) => {
  if (!req.isAuthenticated()) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }
  const requestedVersion = req.body?.version;
  if (requestedVersion !== undefined && typeof requestedVersion !== "string") {
    res.status(400).json({ error: "Choose a valid program version." });
    return;
  }
  const catalog = findSprintCatalog(req.params.programId, requestedVersion);
  if (!catalog) {
    res.status(404).json({ error: "Program not found." });
    return;
  }
  try {
    const enrollment = await db.transaction(async (tx) => {
      const [owner] = await tx
        .select({ id: usersTable.id })
        .from(usersTable)
        .where(eq(usersTable.id, req.user.id))
        .for("update");
      if (!owner) throw new SprintError(404, "Account unavailable.");
      const [active] = await tx
        .select({ id: learningSprintEnrollmentsTable.id })
        .from(learningSprintEnrollmentsTable)
        .where(
          and(
            eq(learningSprintEnrollmentsTable.userId, req.user.id),
            eq(learningSprintEnrollmentsTable.status, "active"),
          ),
        );
      if (active)
        throw new SprintError(
          409,
          "Finish or abandon your active program first.",
        );
      const [created] = await tx
        .insert(learningSprintEnrollmentsTable)
        .values({
          id: randomUUID(),
          userId: req.user.id,
          programId: catalog.id,
          catalogVersion: catalog.version,
          catalogSnapshot: snapshotSprintCatalog(catalog),
        })
        .returning();
      return created;
    });
    res.status(201).json({ enrollment: sprintDto(enrollment, []) });
  } catch (error) {
    sendSprintError(res, error);
  }
});

router.post("/programs/:sprintId/items/:itemId/complete", async (req, res) => {
  if (!req.isAuthenticated()) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }
  try {
    const result = await db.transaction(async (tx) => {
      const [enrollment] = await tx
        .select()
        .from(learningSprintEnrollmentsTable)
        .where(
          and(
            eq(learningSprintEnrollmentsTable.id, req.params.sprintId),
            eq(learningSprintEnrollmentsTable.userId, req.user.id),
          ),
        )
        .for("update");
      if (!enrollment) throw new SprintError(404, "Program enrollment not found.");

      const item = enrollment.catalogSnapshot.items.find(
        (candidate) => candidate.id === req.params.itemId,
      );
      if (!item) throw new SprintError(404, "Program item not found.");
      let completions = await tx
        .select()
        .from(learningSprintCompletionsTable)
        .where(
          and(
            eq(learningSprintCompletionsTable.sprintId, enrollment.id),
            eq(learningSprintCompletionsTable.userId, req.user.id),
          ),
        );
      if (completions.some((completion) => completion.itemId === item.id))
        return { enrollment, completions };
      if (enrollment.status !== "active")
        throw new SprintError(409, "This program is no longer active.");

      const next = nextSprintItem(
        enrollment.catalogSnapshot,
        completions.map((completion) => completion.itemId),
      );
      if (!next || next.id !== item.id)
        throw new SprintError(409, "Complete the current program day first.");

      const now = new Date();
      const [completion] = await tx
        .insert(learningSprintCompletionsTable)
        .values({
          sprintId: enrollment.id,
          userId: req.user.id,
          itemId: item.id,
          itemSnapshot: { ...item },
          completedAt: now,
        })
        .onConflictDoNothing()
        .returning();
      if (completion) completions = [...completions, completion];

      let updatedEnrollment = enrollment;
      if (
        completions.length >=
        orderedSprintItems(enrollment.catalogSnapshot).length
      ) {
        const [updated] = await tx
          .update(learningSprintEnrollmentsTable)
          .set({ status: "completed", completedAt: now, updatedAt: now })
          .where(
            and(
              eq(learningSprintEnrollmentsTable.id, enrollment.id),
              eq(learningSprintEnrollmentsTable.userId, req.user.id),
            ),
          )
          .returning();
        updatedEnrollment = updated;
      }
      return { enrollment: updatedEnrollment, completions };
    });
    res.json({
      enrollment: sprintDto(result.enrollment, result.completions),
    });
  } catch (error) {
    sendSprintError(res, error);
  }
});

router.post("/programs/:sprintId/abandon", async (req, res) => {
  if (!req.isAuthenticated()) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }
  try {
    const result = await db.transaction(async (tx) => {
      const [enrollment] = await tx
        .select()
        .from(learningSprintEnrollmentsTable)
        .where(
          and(
            eq(learningSprintEnrollmentsTable.id, req.params.sprintId),
            eq(learningSprintEnrollmentsTable.userId, req.user.id),
          ),
        )
        .for("update");
      if (!enrollment) throw new SprintError(404, "Program enrollment not found.");
      const completions = await tx
        .select()
        .from(learningSprintCompletionsTable)
        .where(
          and(
            eq(learningSprintCompletionsTable.sprintId, enrollment.id),
            eq(learningSprintCompletionsTable.userId, req.user.id),
          ),
        );
      if (enrollment.status === "abandoned") return { enrollment, completions };
      if (enrollment.status !== "active")
        throw new SprintError(409, "Completed programs cannot be abandoned.");
      const now = new Date();
      const [updated] = await tx
        .update(learningSprintEnrollmentsTable)
        .set({ status: "abandoned", abandonedAt: now, updatedAt: now })
        .where(
          and(
            eq(learningSprintEnrollmentsTable.id, enrollment.id),
            eq(learningSprintEnrollmentsTable.userId, req.user.id),
          ),
        )
        .returning();
      return { enrollment: updated, completions };
    });
    res.json({ enrollment: sprintDto(result.enrollment, result.completions) });
  } catch (error) {
    sendSprintError(res, error);
  }
});

export default router;
