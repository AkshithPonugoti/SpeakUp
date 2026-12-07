import { Router } from "express";
import { db } from "@workspace/db";
import { userStatsTable, userAchievementsTable } from "@workspace/db";
import { eq } from "drizzle-orm";
import { ACHIEVEMENTS } from "./sessions";

const router = Router();

router.get("/achievements", async (req, res) => {
  if (!req.isAuthenticated()) { res.status(401).json({ error: "Unauthorized" }); return; }
  const userId = req.user.id;

  const [stats, unlockedAchievements] = await Promise.all([
    db.select().from(userStatsTable).where(eq(userStatsTable.userId, userId)).limit(1),
    db.select().from(userAchievementsTable).where(eq(userAchievementsTable.userId, userId)),
  ]);

  const unlockedMap = new Map(unlockedAchievements.map(a => [a.achievementId, a.unlockedAt]));
  const totalXp = stats[0]?.xp ?? 0;
  const level = stats[0]?.level ?? 1;
  const currentLevelXp = Math.pow(level - 1, 2) * 100;
  const nextLevelXp = Math.pow(level, 2) * 100;

  const achievements = ACHIEVEMENTS.map(a => ({
    id: a.id,
    name: a.name,
    description: a.description,
    icon: a.icon,
    xpReward: a.xpReward,
    unlocked: unlockedMap.has(a.id),
    unlockedAt: unlockedMap.get(a.id)?.toISOString() ?? null,
  }));

  res.json({ achievements, totalXp, level, nextLevelXp, currentLevelXp });
});

export default router;
