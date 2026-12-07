import { Router } from "express";
import { db } from "@workspace/db";
import { practiceSessionsTable, userStatsTable } from "@workspace/db";
import { eq, desc, and, gte, sql, count } from "drizzle-orm";
import { activeDailyStreak } from "../lib/session-maintenance";

const router = Router();

function getSkillName(skill: string): string {
  const names: Record<string, string> = {
    grammar: "Grammar", vocabulary: "Vocabulary", fluency: "Fluency",
    structure: "Structure", relevance: "Relevance", confidence: "Confidence",
  };
  return names[skill] || skill;
}

router.get("/dashboard", async (req, res) => {
  if (!req.isAuthenticated()) { res.status(401).json({ error: "Unauthorized" }); return; }
  const userId = req.user.id;

  const [stats, recentSessions] = await Promise.all([
    db.select().from(userStatsTable).where(eq(userStatsTable.userId, userId)).limit(1),
    db.select().from(practiceSessionsTable).where(eq(practiceSessionsTable.userId, userId)).orderBy(desc(practiceSessionsTable.createdAt)).limit(5),
  ]);

  const now = new Date();
  const weekAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
  const monthAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);

  const [weeklySessions, monthlySessions] = await Promise.all([
    db.select({ count: sql<number>`count(*)::int` }).from(practiceSessionsTable).where(and(eq(practiceSessionsTable.userId, userId), gte(practiceSessionsTable.createdAt, weekAgo))),
    db.select({ count: sql<number>`count(*)::int` }).from(practiceSessionsTable).where(and(eq(practiceSessionsTable.userId, userId), gte(practiceSessionsTable.createdAt, monthAgo))),
  ]);

  let weakestSkill = "Fluency";
  let strongestSkill = "Grammar";

  if (recentSessions.length > 0) {
    const skillTotals: Record<string, number> = { grammar: 0, vocabulary: 0, fluency: 0, structure: 0, relevance: 0, confidence: 0 };
    for (const s of recentSessions) {
      const scores = s.scores as Record<string, number>;
      for (const k of Object.keys(skillTotals)) { skillTotals[k] += scores[k] || 0; }
    }
    const n = recentSessions.length;
    let minSkill = "fluency", maxSkill = "grammar", minVal = Infinity, maxVal = -Infinity;
    for (const [k, v] of Object.entries(skillTotals)) {
      const avg = v / n;
      if (avg < minVal) { minVal = avg; minSkill = k; }
      if (avg > maxVal) { maxVal = avg; maxSkill = k; }
    }
    weakestSkill = getSkillName(minSkill);
    strongestSkill = getSkillName(maxSkill);
  }

  const userStats = stats[0];
  res.json({
    totalSessions: userStats?.totalSessions ?? 0,
    averageScore: Math.round((userStats?.averageScore ?? 0) * 10) / 10,
    bestScore: Math.round((userStats?.bestScore ?? 0) * 10) / 10,
    currentStreak: activeDailyStreak(userStats?.lastSessionAt ?? null, userStats?.currentStreak ?? 0, now),
    longestStreak: userStats?.longestStreak ?? 0,
    totalMinutes: userStats?.totalMinutes ?? 0,
    weeklySessionCount: weeklySessions[0]?.count ?? 0,
    monthlySessionCount: monthlySessions[0]?.count ?? 0,
    weakestSkill,
    strongestSkill,
    recentSessions: recentSessions.map(({ transcriptSegments: _timing, ...session }) => session),
    xp: userStats?.xp ?? 0,
    level: userStats?.level ?? 1,
  });
});

router.get("/dashboard/progress", async (req, res) => {
  if (!req.isAuthenticated()) { res.status(401).json({ error: "Unauthorized" }); return; }
  const userId = req.user.id;
  const period = (req.query.period as string) || "month";

  const now = new Date();
  let startDate: Date;
  if (period === "week") startDate = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
  else if (period === "all") startDate = new Date("2020-01-01");
  else startDate = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);

  const sessions = await db.select().from(practiceSessionsTable)
    .where(and(eq(practiceSessionsTable.userId, userId), gte(practiceSessionsTable.createdAt, startDate)))
    .orderBy(practiceSessionsTable.createdAt);

  const points = sessions.map((s) => {
    const scores = s.scores as Record<string, number>;
    return {
      date: s.createdAt.toISOString().split("T")[0],
      overall: Math.round(scores.overall ?? 0),
      grammar: Math.round(scores.grammar ?? 0),
      vocabulary: Math.round(scores.vocabulary ?? 0),
      fluency: Math.round(scores.fluency ?? 0),
      structure: Math.round(scores.structure ?? 0),
      relevance: Math.round(scores.relevance ?? 0),
      confidence: Math.round(scores.confidence ?? 0),
    };
  });

  let improvementTrend = 0;
  if (points.length >= 2) {
    const first = points[0].overall;
    const last = points[points.length - 1].overall;
    improvementTrend = first > 0 ? Math.round(((last - first) / first) * 100) : 0;
  }

  res.json({ points, improvementTrend });
});

export default router;
