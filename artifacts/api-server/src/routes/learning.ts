import { Router } from "express";
import { pool } from "@workspace/db";
import {
  db,
  practiceSessionsTable,
  learningPreferencesTable,
  coachingCompletionsTable,
  learningProgressTable,
  usersTable,
} from "@workspace/db";
import { and, eq, desc, gte, sql } from "drizzle-orm";
import {
  buildLearningPlan,
  learningProgress,
  validCompletion,
  validWeeklyGoal,
} from "../lib/learning-plan";
import {
  adaptiveProgress,
  parseLearningContext,
  levels,
} from "../lib/adaptive-progress";
import { modeIds, RUBRIC_VERSION } from "../lib/rubrics";
import { generateMicroDrills, type MicroDrill } from "../lib/micro-drills";
import {
  buildPersonalCoaching,
  averageScore,
  exerciseForSkill,
  exerciseKey,
  skillTitle,
  type PersonalCoachingAssessment,
  type PersonalSession,
  ALL_SKILLS,
  type SkillName,
} from "../lib/personal-coach";

const router = Router();
router.get("/learning", async (req, res) => {
  if (!req.isAuthenticated()) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }
  const userId = req.user.id;
  const [sessions, preferences, completions, weekly, savedProgress] =
    await Promise.all([
      db
        .select()
        .from(practiceSessionsTable)
        .where(eq(practiceSessionsTable.userId, userId))
        .orderBy(desc(practiceSessionsTable.createdAt)),
      db
        .select()
        .from(learningPreferencesTable)
        .where(eq(learningPreferencesTable.userId, userId))
        .limit(1),
      db
        .select()
        .from(coachingCompletionsTable)
        .where(eq(coachingCompletionsTable.userId, userId))
        .orderBy(desc(coachingCompletionsTable.completedAt))
        .limit(50),
      db
        .select({ count: sql<number>`count(*)::int` })
        .from(practiceSessionsTable)
        .where(
          and(
            eq(practiceSessionsTable.userId, userId),
            gte(
              practiceSessionsTable.createdAt,
              new Date(Date.now() - 7 * 86400000),
            ),
          ),
        ),
      db
        .select()
        .from(learningProgressTable)
        .where(eq(learningProgressTable.userId, userId)),
    ]);
  const adaptive = modeIds.map((mode) =>
    adaptiveProgress(
      sessions,
      mode,
      RUBRIC_VERSION,
      savedProgress.find(
        (s) => s.mode === mode && s.rubricVersion === RUBRIC_VERSION,
      ),
    ),
  );
  // Lock the account row so deletion cannot race a new progression write.
  await db.transaction(async (tx) => {
    const [owner] = await tx
      .select({ id: usersTable.id })
      .from(usersTable)
      .where(eq(usersTable.id, userId))
      .for("update");
    if (!owner) return;
    for (const item of adaptive)
      await tx
        .insert(learningProgressTable)
        .values({
          userId,
          mode: item.mode,
          rubricVersion: RUBRIC_VERSION,
          targetSkill: item.targetSkill,
          recommendedLevel: item.recommendedLevel,
          successfulSteps: item.successfulSteps,
        })
        .onConflictDoUpdate({
          target: [
            learningProgressTable.userId,
            learningProgressTable.mode,
            learningProgressTable.rubricVersion,
          ],
          set: {
            targetSkill: item.targetSkill,
            recommendedLevel: item.recommendedLevel,
            successfulSteps: item.successfulSteps,
            updatedAt: new Date(),
          },
        });
  });
  const completionMap = Object.fromEntries(
    completions.map((c) => [
      c.exerciseKey,
      {
        completedAt: c.completedAt.toISOString(),
        reflection: c.reflection,
        elapsedSeconds: c.elapsedSeconds,
      },
    ]),
  );
  const context = parseLearningContext(preferences[0] ?? {});
  res.json({
    plan: buildLearningPlan(sessions, {
      completions: completionMap,
      goal: context?.purpose ?? null,
    }),
    progress: learningProgress(sessions),
    weeklyGoal: preferences[0]?.weeklyGoal ?? 3,
    weeklyCompleted: weekly[0]?.count ?? 0,
    context,
    adaptive,
    completions: completionMap,
  });
});
router.get("/learning/context", async (req, res) => {
  if (!req.isAuthenticated()) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }
  const [row] = await db
    .select()
    .from(learningPreferencesTable)
    .where(eq(learningPreferencesTable.userId, req.user.id));
  res.json(parseLearningContext(row ?? {}));
});
const saveContext: import("express").RequestHandler = async (req, res) => {
  if (!req.isAuthenticated()) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }
  const context = parseLearningContext(req.body);
  if (!context) {
    res
      .status(400)
      .json({
        error:
          "Use audience/job role up to 160 characters, purpose up to 300, and a supported time limit.",
      });
    return;
  }
  const saved = await db.transaction(async (tx) => {
    const [owner] = await tx
      .select({ id: usersTable.id })
      .from(usersTable)
      .where(eq(usersTable.id, req.user.id))
      .for("update");
    if (!owner) return false;
    await tx
      .insert(learningPreferencesTable)
      .values({ userId: req.user.id, ...context })
      .onConflictDoUpdate({
        target: learningPreferencesTable.userId,
        set: context,
      });
    return true;
  });
  res
    .status(saved ? 200 : 404)
    .json(saved ? context : { error: "Account unavailable" });
};
router.patch("/learning/context", saveContext);
router.post("/learning/context", saveContext);
router.post("/learning/progression", async (req, res) => {
  if (!req.isAuthenticated()) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }
  const { mode, overrideLevel } = req.body ?? {};
  if (
    !modeIds.includes(mode) ||
    !(overrideLevel === null || levels.includes(overrideLevel))
  ) {
    res
      .status(400)
      .json({
        error:
          "Choose a valid mode and difficulty, or null to follow the recommendation.",
      });
    return;
  }
  await db.transaction(async (tx) => {
    const [owner] = await tx
      .select({ id: usersTable.id })
      .from(usersTable)
      .where(eq(usersTable.id, req.user.id))
      .for("update");
    if (!owner) return;
    await tx
      .insert(learningProgressTable)
      .values({
        userId: req.user.id,
        mode,
        rubricVersion: RUBRIC_VERSION,
        overrideLevel,
      })
      .onConflictDoUpdate({
        target: [
          learningProgressTable.userId,
          learningProgressTable.mode,
          learningProgressTable.rubricVersion,
        ],
        set: { overrideLevel, updatedAt: new Date() },
      });
  });
  res.json({ mode, overrideLevel });
});
router.post("/learning/goal", async (req, res) => {
  if (!req.isAuthenticated()) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }
  if (!validWeeklyGoal(req.body?.weeklyGoal)) {
    res
      .status(400)
      .json({ error: "Weekly goal must be a whole number between 1 and 14." });
    return;
  }
  await db
    .insert(learningPreferencesTable)
    .values({ userId: req.user.id, weeklyGoal: req.body.weeklyGoal })
    .onConflictDoUpdate({
      target: learningPreferencesTable.userId,
      set: { weeklyGoal: req.body.weeklyGoal },
    });
  res.json({ weeklyGoal: req.body.weeklyGoal });
});
router.post("/learning/micro-drills", async (req, res) => {
  if (!req.isAuthenticated()) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }
  const userId = req.user.id;
  const { focusSkill } = req.body ?? {};
  const sessions = await db
    .select()
    .from(practiceSessionsTable)
    .where(eq(practiceSessionsTable.userId, userId))
    .orderBy(desc(practiceSessionsTable.createdAt))
    .limit(20);
  const drills = generateMicroDrills(sessions, focusSkill);
  res.json({ drills });
});
router.post("/learning/completions", async (req, res) => {
  if (!req.isAuthenticated()) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }
  if (!validCompletion(req.body)) {
    res.status(400).json({
      error:
        "Finish the timer and self-review, and write a reflection of 10–2000 characters.",
    });
    return;
  }
  const { exerciseKey, reflection, elapsedSeconds } = req.body;
  const completedAt = new Date();
  await db
    .insert(coachingCompletionsTable)
    .values({
      userId: req.user.id,
      exerciseKey,
      reflection: reflection.trim(),
      elapsedSeconds,
      completedAt,
    })
    .onConflictDoUpdate({
      target: [
        coachingCompletionsTable.userId,
        coachingCompletionsTable.exerciseKey,
      ],
      set: { reflection: reflection.trim(), elapsedSeconds, completedAt },
    });
  res.json({
    completedAt: completedAt.toISOString(),
    reflection: reflection.trim(),
    elapsedSeconds,
  });
});

// ---------------------------------------------------------------------------
// Personal Communication Coach
// ---------------------------------------------------------------------------

router.get("/coaching/personal", async (req, res) => {
  if (!req.isAuthenticated()) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }
  const userId = req.user.id;
  const [sessionsRows, preferences, completions] = await Promise.all([
    db
      .select()
      .from(practiceSessionsTable)
      .where(eq(practiceSessionsTable.userId, userId))
      .orderBy(desc(practiceSessionsTable.createdAt))
      .limit(10),
    db
      .select()
      .from(learningPreferencesTable)
      .where(eq(learningPreferencesTable.userId, userId))
      .limit(1),
    db
      .select()
      .from(coachingCompletionsTable)
      .where(eq(coachingCompletionsTable.userId, userId))
      .orderBy(desc(coachingCompletionsTable.completedAt))
      .limit(50),
  ]);

  const sessions: PersonalSession[] = sessionsRows.map((s) => ({
    id: s.id,
    createdAt: s.createdAt,
    scores: s.scores as Partial<Record<string, number>>,
    feedback: s.feedback as {
      summary: string;
      strengths: string[];
      weaknesses: string[];
      improvements: string[];
      grammarErrors: string[];
      repeatedWords: string[];
      fillerWords: string[];
      advancedVocabSuggestions?: string[];
      missingConclusion: boolean;
      speakingLevel: string;
      practiceRecommendation: string;
      scoreEvidence?: Array<{
        skill: SkillName;
        quote: string;
        reason: string;
        suggestion: string;
      }>;
      grammarCorrections?: Array<{
        original: string;
        corrected: string;
        explanation: string;
      }>;
      improvedSpeech?: string;
      rewriteChanges?: string[];
      assessmentReliability?: {
        level: "limited" | "moderate" | "strong";
        reasons: string[];
      };
    },
    wordCount: s.wordCount,
    duration: s.duration,
    transcript: s.transcript,
    practiceMode: s.practiceMode ?? undefined,
  }));

  const context = parseLearningContext(preferences[0] ?? {});
  const assessment = buildPersonalCoaching(
    sessions,
    context,
    completions.map((c) => ({
      exerciseKey: c.exerciseKey,
      skill: (c as { skill?: string | null }).skill ?? undefined,
      completedAt: c.completedAt,
      reflection: c.reflection,
    })),
  );

  res.json(assessment);
});

router.post("/coaching/personal", async (req, res) => {
  if (!req.isAuthenticated()) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }
  const userId = req.user.id;
  const { focusSkill } = req.body ?? {};

  const [sessionsRows, preferences, completions] = await Promise.all([
    db
      .select()
      .from(practiceSessionsTable)
      .where(eq(practiceSessionsTable.userId, userId))
      .orderBy(desc(practiceSessionsTable.createdAt))
      .limit(10),
    db
      .select()
      .from(learningPreferencesTable)
      .where(eq(learningPreferencesTable.userId, userId))
      .limit(1),
    db
      .select()
      .from(coachingCompletionsTable)
      .where(eq(coachingCompletionsTable.userId, userId))
      .orderBy(desc(coachingCompletionsTable.completedAt))
      .limit(50),
  ]);

  const sessions: PersonalSession[] = sessionsRows.map((s) => ({
    id: s.id,
    createdAt: s.createdAt,
    scores: s.scores as Partial<Record<string, number>>,
    feedback: s.feedback as {
      summary: string;
      strengths: string[];
      weaknesses: string[];
      improvements: string[];
      grammarErrors: string[];
      repeatedWords: string[];
      fillerWords: string[];
      advancedVocabSuggestions?: string[];
      missingConclusion: boolean;
      speakingLevel: string;
      practiceRecommendation: string;
      scoreEvidence?: Array<{
        skill: SkillName;
        quote: string;
        reason: string;
        suggestion: string;
      }>;
      grammarCorrections?: Array<{
        original: string;
        corrected: string;
        explanation: string;
      }>;
      improvedSpeech?: string;
      rewriteChanges?: string[];
      assessmentReliability?: {
        level: "limited" | "moderate" | "strong";
        reasons: string[];
      };
    },
    wordCount: s.wordCount,
    duration: s.duration,
    transcript: s.transcript,
    practiceMode: s.practiceMode ?? undefined,
  }));

  const context = parseLearningContext(preferences[0] ?? {});
  const assessment = buildPersonalCoaching(
    sessions,
    context,
    completions.map((c) => ({
      exerciseKey: c.exerciseKey,
      skill: (c as { skill?: string | null }).skill ?? undefined,
      completedAt: c.completedAt,
      reflection: c.reflection,
    })),
  );

  const targetSkill = (focusSkill && ALL_SKILLS.includes(focusSkill as SkillName))
    ? (focusSkill as SkillName)
    : assessment.focusSkill;

  let result: PersonalCoachingAssessment = assessment;
  if (targetSkill !== assessment.focusSkill) {
    const stats = averageScore(sessions, targetSkill);
    const exercise = exerciseForSkill(targetSkill);
    result = {
      ...assessment,
      focusSkill: targetSkill,
      previousScore: stats.average,
      currentScore: stats.average,
      suggestedExerciseKey: exerciseKey(targetSkill),
      suggestedExercise: exercise,
      nextExerciseFocus: `Practise ${skillTitle(targetSkill)} with the ${exercise.title} exercise.`,
    };
  }

  // Persist the assessment so improvement can be measured on the next session.
  try {
    await pool.query(
      `INSERT INTO personal_coaching_assessments
        (user_id, focus_skill, previous_score, current_score, improved, coaching_feedback, suggested_exercise_key, sessions_analyzed, communication_goal)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [
        userId,
        result.focusSkill,
        result.previousScore,
        result.currentScore,
        result.improved,
        result.coachingFeedback,
        result.suggestedExerciseKey,
        result.sessionsAnalyzed,
        result.communicationGoal ?? null,
      ],
    );
  } catch {
    // Non-fatal: assessment is still returned even if persistence fails.
  }

  res.json(result);
});

export default router;
