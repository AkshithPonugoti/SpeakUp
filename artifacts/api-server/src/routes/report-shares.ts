import { Router } from "express";
import {
  db,
  practiceSessionsTable,
  reportSharesTable,
  usersTable,
  type ReportShare,
} from "@workspace/db";
import { and, desc, eq, isNull } from "drizzle-orm";
import {
  createPublicResolveRateLimiter,
  createShareCapability,
  parseShareExpiryDays,
  shareSecretMatches,
  toPublicSharedReport,
} from "../lib/report-sharing";

const router = Router();
const resolveLimit = createPublicResolveRateLimiter();
const unavailable = { error: "This shared report is unavailable." };
const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function ownerShareDto(share: ReportShare) {
  const now = Date.now();
  return {
    shareId: share.shareId,
    sessionId: share.sessionId,
    createdAt: share.createdAt.toISOString(),
    expiresAt: share.expiresAt.toISOString(),
    revokedAt: share.revokedAt?.toISOString() ?? null,
    status: share.revokedAt
      ? "revoked"
      : share.expiresAt.getTime() <= now
        ? "expired"
        : "active",
  };
}

function setPublicShareHeaders(res: import("express").Response) {
  res.set({
    "Cache-Control": "no-store, max-age=0",
    Pragma: "no-cache",
    "Referrer-Policy": "no-referrer",
    "X-Robots-Tag": "noindex, nofollow, noarchive",
    "X-Content-Type-Options": "nosniff",
  });
}

router.use("/sessions/:id/shares", (_req, res, next) => {
  res.set("Cache-Control", "private, no-store");
  next();
});
router.use("/report-shares/:shareId", (_req, res, next) => {
  res.set("Cache-Control", "private, no-store");
  next();
});

router.get("/sessions/:id/shares", async (req, res) => {
  if (!req.isAuthenticated()) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }
  const sessionId = Number(req.params.id);
  if (!Number.isSafeInteger(sessionId) || sessionId < 1) {
    res.status(404).json({ error: "Report not found." });
    return;
  }
  try {
    const [session] = await db
      .select({ id: practiceSessionsTable.id })
      .from(practiceSessionsTable)
      .where(
        and(
          eq(practiceSessionsTable.id, sessionId),
          eq(practiceSessionsTable.userId, req.user.id),
        ),
      )
      .limit(1);
    if (!session) {
      res.status(404).json({ error: "Report not found." });
      return;
    }
    const shares = await db
      .select()
      .from(reportSharesTable)
      .where(
        and(
          eq(reportSharesTable.userId, req.user.id),
          eq(reportSharesTable.sessionId, sessionId),
        ),
      )
      .orderBy(desc(reportSharesTable.createdAt))
      .limit(100);
    res.json({ shares: shares.map(ownerShareDto) });
  } catch {
    res.status(503).json({ error: "Share links are temporarily unavailable." });
  }
});

router.post("/sessions/:id/shares", async (req, res) => {
  if (!req.isAuthenticated()) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }
  const sessionId = Number(req.params.id);
  const expiresInDays = parseShareExpiryDays(req.body?.expiresInDays);
  if (!Number.isSafeInteger(sessionId) || sessionId < 1) {
    res.status(404).json({ error: "Report not found." });
    return;
  }
  if (expiresInDays === null) {
    res.status(400).json({ error: "Choose an expiry of 1, 7, or 30 days." });
    return;
  }
  const capability = createShareCapability();
  try {
    const share = await db.transaction(async (tx) => {
      const [owner] = await tx
        .select({ id: usersTable.id })
        .from(usersTable)
        .where(eq(usersTable.id, req.user.id))
        .for("update");
      if (!owner) return null;
      const [session] = await tx
        .select({ id: practiceSessionsTable.id })
        .from(practiceSessionsTable)
        .where(
          and(
            eq(practiceSessionsTable.id, sessionId),
            eq(practiceSessionsTable.userId, req.user.id),
          ),
        )
        .for("update");
      if (!session) return null;
      const [created] = await tx
        .insert(reportSharesTable)
        .values({
          shareId: capability.shareId,
          userId: req.user.id,
          sessionId,
          tokenHash: capability.tokenHash,
          expiresAt: new Date(Date.now() + expiresInDays * 86_400_000),
        })
        .returning();
      return created;
    });
    if (!share) {
      res.status(404).json({ error: "Report not found." });
      return;
    }
    res.status(201).json({
      share: ownerShareDto(share),
      secret: capability.secret,
    });
  } catch {
    res.status(503).json({ error: "A share link could not be created." });
  }
});

router.delete("/report-shares/:shareId", async (req, res) => {
  if (!req.isAuthenticated()) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }
  try {
    const share = await db.transaction(async (tx) => {
      const [owned] = await tx
        .select()
        .from(reportSharesTable)
        .where(
          and(
            eq(reportSharesTable.shareId, req.params.shareId),
            eq(reportSharesTable.userId, req.user.id),
          ),
        )
        .for("update");
      if (!owned || owned.revokedAt) return owned ?? null;
      const [revoked] = await tx
        .update(reportSharesTable)
        .set({ revokedAt: new Date() })
        .where(
          and(
            eq(reportSharesTable.shareId, owned.shareId),
            eq(reportSharesTable.userId, req.user.id),
            isNull(reportSharesTable.revokedAt),
          ),
        )
        .returning();
      return revoked ?? null;
    });
    if (!share) {
      res.status(404).json({ error: "Share link not found." });
      return;
    }
    res.json({ share: ownerShareDto(share) });
  } catch {
    res.status(503).json({ error: "The share link could not be revoked." });
  }
});

router.post("/report-shares/resolve", async (req, res) => {
  setPublicShareHeaders(res);
  const rate = resolveLimit(req.ip || req.socket.remoteAddress || "unknown");
  if (!rate.allowed) {
    res.set("Retry-After", String(rate.retryAfterSeconds));
    res.status(429).json({ error: "Too many attempts. Please try again later." });
    return;
  }

  const shareId = req.body?.shareId;
  const secret = req.body?.secret;
  if (typeof shareId !== "string" || !uuidPattern.test(shareId)) {
    shareSecretMatches(secret, null);
    res.status(404).json(unavailable);
    return;
  }
  try {
    const resolved = await db.transaction(async (tx) => {
      const [share] = await tx
        .select()
        .from(reportSharesTable)
        .where(eq(reportSharesTable.shareId, shareId))
        .for("share");
      const matches = shareSecretMatches(secret, share?.tokenHash);
      if (
        !share ||
        !matches ||
        share.revokedAt ||
        share.expiresAt.getTime() <= Date.now()
      )
        return null;
      const [report] = await tx
        .select()
        .from(practiceSessionsTable)
        .where(
          and(
            eq(practiceSessionsTable.id, share.sessionId),
            eq(practiceSessionsTable.userId, share.userId),
          ),
        )
        .limit(1);
      if (!report) return null;
      return {
        expiresAt: share.expiresAt.toISOString(),
        report: toPublicSharedReport(report),
      };
    });
    if (!resolved) {
      res.status(404).json(unavailable);
      return;
    }
    res.json(resolved);
  } catch {
    res
      .status(503)
      .json({ error: "The shared report is temporarily unavailable." });
  }
});

export default router;
