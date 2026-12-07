import { Router } from "express";
import { db } from "@workspace/db";
import { practiceSessionsTable, userStatsTable } from "@workspace/db";
import { generateRecommendationsWithFallback } from "../lib/ai";
import { logger } from "../lib/logger";
import { eq, desc } from "drizzle-orm";

const router = Router();

router.get("/recommendations", async (req, res) => {
  if (!req.isAuthenticated()) { res.status(401).json({ error: "Unauthorized" }); return; }
  const userId = req.user.id;

  const [stats, recentSessions] = await Promise.all([
    db.select().from(userStatsTable).where(eq(userStatsTable.userId, userId)).limit(1),
    db.select().from(practiceSessionsTable).where(eq(practiceSessionsTable.userId, userId)).orderBy(desc(practiceSessionsTable.createdAt)).limit(10),
  ]);

  if (recentSessions.length === 0) {
    res.json({
      dailyPlan: "Start your first practice session today! Choose a topic that interests you and speak for at least 1 minute.",
      weeklyGoal: "Complete 3 practice sessions this week to build your speaking habit.",
      skillSuggestions: [
        "Begin with topics you are comfortable with to build confidence",
        "Record yourself to identify filler words like 'um' and 'uh'",
        "Practice speaking slowly and clearly",
        "Structure your speech with an intro, body, and conclusion",
      ],
      exercises: [
        { type: "fluency", title: "Mirror Practice", description: "Speak in front of a mirror for 3 minutes on any topic. Focus on maintaining eye contact and confident body language.", duration: 3 },
        { type: "structure", title: "The 1-2-3 Method", description: "Pick any topic and structure your speech: 1 opening statement, 2-3 supporting points, 1 conclusion.", duration: 5 },
        { type: "vocabulary", title: "Word of the Day", description: "Learn one new advanced word and use it in a sentence during your next practice session.", duration: 2 },
      ],
      focusSkill: "Fluency",
      targetFillerWordCount: null,
    });
    return;
  }

  const skillTotals = { grammar: 0, vocabulary: 0, fluency: 0, structure: 0, relevance: 0, confidence: 0 };
  const allFillerWords: string[] = [];

  for (const session of recentSessions) {
    const scores = session.scores as Record<string, number>;
    for (const k of Object.keys(skillTotals) as (keyof typeof skillTotals)[]) {
      skillTotals[k] += scores[k] || 0;
    }
    const feedback = session.feedback as { fillerWords?: string[] };
    if (feedback.fillerWords) allFillerWords.push(...feedback.fillerWords);
  }

  const n = recentSessions.length;
  const avgStats = {
    averageGrammar: Math.round(skillTotals.grammar / n),
    averageVocabulary: Math.round(skillTotals.vocabulary / n),
    averageFluency: Math.round(skillTotals.fluency / n),
    averageStructure: Math.round(skillTotals.structure / n),
    averageRelevance: Math.round(skillTotals.relevance / n),
    averageConfidence: Math.round(skillTotals.confidence / n),
    totalSessions: stats[0]?.totalSessions ?? n,
    recentFillerWords: [...new Set(allFillerWords)].slice(0, 10).map(word => word.slice(0, 100)),
  };

  try {
    const recommendations = await generateRecommendationsWithFallback(avgStats);
    res.json(recommendations);
  } catch (error) {
    logger.error({ error }, "Failed to generate recommendations");
    res.json({
      dailyPlan: "Practice speaking for 5 minutes today on a topic from your weakest category.",
      weeklyGoal: "Complete 4 practice sessions this week and focus on your weakest skill.",
      skillSuggestions: [
        "Focus on reducing filler words by pausing instead of saying 'um' or 'uh'",
        "Practice structuring your speech with a clear introduction and conclusion",
        "Expand your vocabulary by reading articles in your topic areas",
        "Record yourself and listen back to identify patterns",
      ],
      exercises: [
        { type: "fluency", title: "Pause Practice", description: "Replace all filler words with a deliberate 1-second pause. Practice a 2-minute speech.", duration: 5 },
        { type: "structure", title: "Mind Map Your Speech", description: "Before speaking, draw a quick mind map with your main point and 3 supporting ideas.", duration: 3 },
      ],
      focusSkill: "Fluency",
      targetFillerWordCount: null,
    });
  }
});

export default router;
