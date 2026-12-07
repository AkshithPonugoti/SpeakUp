import { Router } from "express";
import { db } from "@workspace/db";
import { usersTable, userStatsTable } from "@workspace/db";
import { eq } from "drizzle-orm";
import { activeDailyStreak } from "../lib/session-maintenance";

const router = Router();

router.get("/profile", async (req, res) => {
  if (!req.isAuthenticated()) { res.status(401).json({ error: "Unauthorized" }); return; }
  const userId = req.user.id;

  const [user, stats] = await Promise.all([
    db.select().from(usersTable).where(eq(usersTable.id, userId)).limit(1),
    db.select().from(userStatsTable).where(eq(userStatsTable.userId, userId)).limit(1),
  ]);

  const u = user[0];
  const s = stats[0];

  res.json({
    id: userId,
    email: u?.email ?? null,
    firstName: u?.firstName ?? null,
    lastName: u?.lastName ?? null,
    profileImageUrl: u?.profileImageUrl ?? null,
    totalSessions: s?.totalSessions ?? 0,
    averageScore: Math.round((s?.averageScore ?? 0) * 10) / 10,
    bestScore: Math.round((s?.bestScore ?? 0) * 10) / 10,
    currentStreak: activeDailyStreak(s?.lastSessionAt ?? null, s?.currentStreak ?? 0),
    longestStreak: s?.longestStreak ?? 0,
    totalMinutes: s?.totalMinutes ?? 0,
    xp: s?.xp ?? 0,
    level: s?.level ?? 1,
    createdAt: u?.createdAt?.toISOString() ?? new Date().toISOString(),
  });
});

export default router;
