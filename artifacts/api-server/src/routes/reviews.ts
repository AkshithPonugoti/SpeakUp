import { Router } from "express";
import {
  db,
  sessionReviewsTable,
  practiceSessionsTable,
  usersTable,
} from "@workspace/db";
import { and, eq, desc } from "drizzle-orm";

const router = Router();

// Get reviews for a session (owner or reviewer)
router.get("/sessions/:sessionId/reviews", async (req, res) => {
  if (!req.isAuthenticated()) { res.status(401).json({ error: "Unauthorized" }); return; }
  const userId = req.user.id;
  const sessionId = Number(req.params.sessionId);
  if (!Number.isInteger(sessionId) || sessionId < 1) { res.status(400).json({ error: "Invalid session id" }); return; }

  // Verify session ownership
  const [session] = await db
    .select()
    .from(practiceSessionsTable)
    .where(and(
      eq(practiceSessionsTable.id, sessionId),
      eq(practiceSessionsTable.userId, userId),
    ))
    .limit(1);
  if (!session) { res.status(404).json({ error: "Session not found" }); return; }

  const reviews = await db
    .select({
      id: sessionReviewsTable.id,
      sessionId: sessionReviewsTable.sessionId,
      reviewerId: sessionReviewsTable.reviewerId,
      revieweeId: sessionReviewsTable.revieweeId,
      timestampSeconds: sessionReviewsTable.timestampSeconds,
      type: sessionReviewsTable.type,
      content: sessionReviewsTable.content,
      createdAt: sessionReviewsTable.createdAt,
      reviewerName: usersTable.email,
    })
    .from(sessionReviewsTable)
    .innerJoin(usersTable, eq(sessionReviewsTable.reviewerId, usersTable.id))
    .where(eq(sessionReviewsTable.sessionId, sessionId))
    .orderBy(desc(sessionReviewsTable.createdAt));

  res.json({ reviews });
});

// Create a review
router.post("/sessions/:sessionId/reviews", async (req, res) => {
  if (!req.isAuthenticated()) { res.status(401).json({ error: "Unauthorized" }); return; }
  const userId = req.user.id;
  const sessionId = Number(req.params.sessionId);
  if (!Number.isInteger(sessionId) || sessionId < 1) { res.status(400).json({ error: "Invalid session id" }); return; }

  const { timestampSeconds, type = "text", content } = req.body ?? {};
  if (!content || typeof content !== "string" || content.trim().length === 0) {
    res.status(400).json({ error: "Review content is required." }); return;
  }
  if (typeof timestampSeconds !== "number" || timestampSeconds < 0) {
    res.status(400).json({ error: "Valid timestamp required." }); return;
  }

  // Verify session ownership
  const [session] = await db
    .select()
    .from(practiceSessionsTable)
    .where(and(
      eq(practiceSessionsTable.id, sessionId),
      eq(practiceSessionsTable.userId, userId),
    ))
    .limit(1);
  if (!session) { res.status(404).json({ error: "Session not found" }); return; }

  const [review] = await db
    .insert(sessionReviewsTable)
    .values({
      sessionId,
      reviewerId: userId,
      revieweeId: userId,
      timestampSeconds: Math.floor(timestampSeconds),
      type,
      content: content.trim(),
    })
    .returning();

  res.status(201).json(review);
});

// Delete a review (reviewer or owner)
router.delete("/sessions/:sessionId/reviews/:reviewId", async (req, res) => {
  if (!req.isAuthenticated()) { res.status(401).json({ error: "Unauthorized" }); return; }
  const userId = req.user.id;
  const sessionId = Number(req.params.sessionId);
  const reviewId = Number(req.params.reviewId);
  if (!Number.isInteger(sessionId) || !Number.isInteger(reviewId)) {
    res.status(400).json({ error: "Invalid ids" }); return;
  }

  const [review] = await db
    .select()
    .from(sessionReviewsTable)
    .where(and(
      eq(sessionReviewsTable.id, reviewId),
      eq(sessionReviewsTable.sessionId, sessionId),
    ))
    .limit(1);
  if (!review) { res.status(404).json({ error: "Review not found" }); return; }
  if (review.reviewerId !== userId && review.revieweeId !== userId) {
    res.status(403).json({ error: "Forbidden" }); return;
  }

  await db
    .delete(sessionReviewsTable)
    .where(eq(sessionReviewsTable.id, reviewId));
  res.json({ success: true });
});

export default router;
