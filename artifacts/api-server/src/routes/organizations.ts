import { Router } from "express";
import { randomUUID } from "node:crypto";
import {
  db,
  organizationsTable,
  organizationMembersTable,
  assignmentsTable,
  usersTable,
  practiceSessionsTable,
} from "@workspace/db";
import { and, eq, desc, count, sql } from "drizzle-orm";

const router = Router();

const requireOrgMember = async (req: any, res: any, orgId: string) => {
  const [membership] = await db
    .select()
    .from(organizationMembersTable)
    .where(and(
      eq(organizationMembersTable.orgId, orgId),
      eq(organizationMembersTable.userId, req.user.id),
    ))
    .limit(1);
  if (!membership) { res.status(403).json({ error: "Not a member of this organization." }); return null; }
  return membership;
};

// List organizations for the current user
router.get("/organizations", async (req, res) => {
  if (!req.isAuthenticated()) { res.status(401).json({ error: "Unauthorized" }); return; }
  const memberships = await db
    .select({ org: organizationsTable, role: organizationMembersTable.role })
    .from(organizationMembersTable)
    .innerJoin(organizationsTable, eq(organizationMembersTable.orgId, organizationsTable.id))
    .where(eq(organizationMembersTable.userId, req.user.id));
  res.json({ organizations: memberships.map((m) => ({ ...m.org, role: m.role })) });
});

// Create an organization
router.post("/organizations", async (req, res) => {
  if (!req.isAuthenticated()) { res.status(401).json({ error: "Unauthorized" }); return; }
  const { name, slug } = req.body ?? {};
  if (!name || !slug || typeof slug !== "string") {
    res.status(400).json({ error: "Name and slug are required." }); return;
  }
  const [org] = await db
    .insert(organizationsTable)
    .values({ id: crypto.randomUUID(), name, slug })
    .returning();
  await db.insert(organizationMembersTable).values({
    id: crypto.randomUUID(),
    orgId: org.id,
    userId: req.user.id,
    role: "admin",
  });
  res.status(201).json(org);
});

// Get organization dashboard (aggregate skill progress)
router.get("/organizations/:orgId/dashboard", async (req, res) => {
  if (!req.isAuthenticated()) { res.status(401).json({ error: "Unauthorized" }); return; }
  const orgId = req.params.orgId;
  const membership = await requireOrgMember(req, res, orgId);
  if (!membership) return;

  const members = await db
    .select({ userId: organizationMembersTable.userId })
    .from(organizationMembersTable)
    .where(eq(organizationMembersTable.orgId, orgId));

  const userIds = members.map((m) => m.userId);
  if (userIds.length === 0) {
    res.json({ members: [], skillAverages: {} });
    return;
  }

  const sessions = await db
    .select()
    .from(practiceSessionsTable)
    .where(sql`${practiceSessionsTable.userId} = ANY(${userIds})`);

  const skillSums: Record<string, { sum: number; count: number }> = {};
  const skills = ["grammar", "vocabulary", "fluency", "structure", "relevance", "confidence"];
  for (const skill of skills) skillSums[skill] = { sum: 0, count: 0 };

  for (const s of sessions) {
    const scores = (s as any).scores;
    if (scores) {
      for (const skill of skills) {
        const v = scores[skill];
        if (typeof v === "number") {
          skillSums[skill].sum += v;
          skillSums[skill].count += 1;
        }
      }
    }
  }

  const skillAverages: Record<string, number> = {};
  for (const skill of skills) {
    const { sum, count } = skillSums[skill];
    skillAverages[skill] = count ? Math.round(sum / count) : 0;
  }

  res.json({
    members: userIds.length,
    totalSessions: sessions.length,
    skillAverages,
  });
});

// List assignments
router.get("/organizations/:orgId/assignments", async (req, res) => {
  if (!req.isAuthenticated()) { res.status(401).json({ error: "Unauthorized" }); return; }
  const orgId = req.params.orgId;
  await requireOrgMember(req, res, orgId);
  const rows = await db
    .select()
    .from(assignmentsTable)
    .where(eq(assignmentsTable.orgId, orgId))
    .orderBy(desc(assignmentsTable.createdAt));
  res.json({ assignments: rows });
});

// Create an assignment
router.post("/organizations/:orgId/assignments", async (req, res) => {
  if (!req.isAuthenticated()) { res.status(401).json({ error: "Unauthorized" }); return; }
  const orgId = req.params.orgId;
  const membership = await requireOrgMember(req, res, orgId);
  if (!membership) return;
  if (membership.role !== "admin" && membership.role !== "manager") {
    res.status(403).json({ error: "Only admins and managers can create assignments." }); return;
  }
  const { title, topic, category, difficulty, practiceMode, assigneeId, dueDate } = req.body ?? {};
  if (!title || !topic || !assigneeId) {
    res.status(400).json({ error: "Title, topic, and assignee are required." }); return;
  }
  const [assignment] = await db.insert(assignmentsTable).values({
    id: crypto.randomUUID(),
    orgId,
    title,
    topic,
    category: category ?? "General",
    difficulty: difficulty ?? "medium",
    practiceMode: practiceMode ?? "general",
    assigneeId,
    assignerId: req.user.id,
    dueDate: dueDate ? new Date(dueDate) : null,
  }).returning();
  res.status(201).json(assignment);
});

// List assignments for current user
router.get("/assignments", async (req, res) => {
  if (!req.isAuthenticated()) { res.status(401).json({ error: "Unauthorized" }); return; }
  const rows = await db
    .select()
    .from(assignmentsTable)
    .where(eq(assignmentsTable.assigneeId, req.user.id))
    .orderBy(desc(assignmentsTable.createdAt));
  res.json({ assignments: rows });
});

export default router;
