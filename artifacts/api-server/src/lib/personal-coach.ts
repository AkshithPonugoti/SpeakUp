import type { PracticeSession, SpeechScores, SpeechFeedback } from "@workspace/db";
import type { LearningContext } from "./adaptive-progress";

export type SkillName =
  | "grammar"
  | "vocabulary"
  | "fluency"
  | "structure"
  | "relevance"
  | "confidence";

export const ALL_SKILLS: SkillName[] = [
  "grammar",
  "vocabulary",
  "fluency",
  "structure",
  "relevance",
  "confidence",
];

export type PersonalSession = {
  id: number;
  createdAt: Date;
  scores: Partial<Record<SkillName, number>>;
  feedback: SpeechFeedback;
  wordCount: number;
  duration: number;
  transcript: string;
  practiceMode?: string | null;
};

export type PersonalCoachingAssessment = {
  focusSkill: SkillName;
  previousScore: number;
  currentScore: number;
  improved: boolean;
  coachingFeedback: string;
  suggestedExerciseKey: string;
  suggestedExercise: {
    title: string;
    description: string;
    durationSeconds: number;
    targetConstraint?: string;
    exampleTopic?: string;
  };
  sessionsAnalyzed: number;
  communicationGoal?: string;
  persistentWeaknesses: Array<{
    skill: SkillName;
    average: number;
    below70Count: number;
    totalSessions: number;
  }>;
  improvementNotes: string[];
  nextExerciseFocus: string;
};

type SessionWithSkill = PersonalSession & {
  skillScores: Record<SkillName, number | null>;
};

function skillScores(session: PersonalSession): Record<SkillName, number | null> {
  const result: Record<SkillName, number | null> = {} as Record<SkillName, number | null>;
  for (const skill of ALL_SKILLS) {
    const v = session.scores[skill];
    result[skill] = typeof v === "number" && Number.isFinite(v) ? v : null;
  }
  return result;
}

export function averageScore(
  sessions: PersonalSession[],
  skill: SkillName,
): { average: number; count: number; below70: number } {
  const values: number[] = [];
  let below70 = 0;
  for (const s of sessions) {
    const v = s.scores[skill];
    if (typeof v === "number" && Number.isFinite(v)) {
      values.push(v);
      if (v < 70) below70++;
    }
  }
  return {
    average: values.length ? Math.round(values.reduce((a, b) => a + b, 0) / values.length) : 0,
    count: values.length,
    below70,
  };
}

function totalFillerWords(sessions: PersonalSession[]): number {
  return sessions.reduce((sum, s) => sum + (s.feedback.fillerWords?.length ?? 0), 0);
}

function totalWordCount(sessions: PersonalSession[]): number {
  return sessions.reduce((sum, s) => sum + s.wordCount, 0);
}

function totalDuration(sessions: PersonalSession[]): number {
  return sessions.reduce((sum, s) => sum + s.duration, 0);
}

function mostCommonFiller(sessions: PersonalSession[]): { word: string; count: number } | null {
  const counts: Record<string, number> = {};
  for (const s of sessions) {
    for (const w of s.feedback.fillerWords ?? []) {
      counts[w] = (counts[w] ?? 0) + 1;
    }
  }
  const entry = Object.entries(counts).sort((a, b) => b[1] - a[1])[0];
  return entry ? { word: entry[0], count: entry[1] } : null;
}

export function skillTitle(skill: SkillName): string {
  return skill.charAt(0).toUpperCase() + skill.slice(1);
}

export function exerciseForSkill(skill: SkillName): {
  title: string;
  description: string;
  durationSeconds: number;
  targetConstraint?: string;
  exampleTopic?: string;
} {
  const drills: Record<SkillName, {
    title: string;
    description: string;
    durationSeconds: number;
    targetConstraint?: string;
    exampleTopic?: string;
  }> = {
    grammar: {
      title: "Three Sentence Structures",
      description: "Explain a familiar topic using exactly three required sentence structures: a simple sentence, a compound sentence, and a complex sentence. Listen for subject–verb agreement in each.",
      durationSeconds: 180,
      targetConstraint: "Simple + compound + complex sentences",
      exampleTopic: "Describe your typical morning routine.",
    },
    vocabulary: {
      title: "Concept Without Repetition",
      description: "Describe a concept you know well without repeating any common word (good, bad, nice, thing, stuff) more than once. Replace each with a precise alternative.",
      durationSeconds: 180,
      targetConstraint: "No repeated common words",
      exampleTopic: "Explain how your favorite app works.",
    },
    fluency: {
      title: "60 Seconds, Minimal Pauses",
      description: "Speak for 60 seconds on a familiar topic with minimal unnecessary pauses. Pause only between ideas, not within sentences.",
      durationSeconds: 180,
      targetConstraint: "Steady pacing, minimal filler",
      exampleTopic: "A skill you want to learn this year.",
    },
    structure: {
      title: "PREP or STAR Answer",
      description: "Answer a question using PREP (Point, Reason, Example, Point) or STAR (Situation, Task, Action, Result). Deliver it in under 2 minutes.",
      durationSeconds: 180,
      targetConstraint: "PREP or STAR structure",
      exampleTopic: "Describe a challenge you handled at work.",
    },
    relevance: {
      title: "Stay on Topic",
      description: "Answer a question in one sentence, then add only details that directly support that answer. Return to your answer at the end.",
      durationSeconds: 180,
      targetConstraint: "Direct answer first, no drifting",
      exampleTopic: "What is your greatest professional strength?",
    },
    confidence: {
      title: "Pacing and Vocal Variation",
      description: "Practice pacing and vocal variation. Speak with deliberate pauses for emphasis, vary your pitch on key words, and avoid monotone delivery.",
      durationSeconds: 180,
      targetConstraint: "Varied pacing and vocal emphasis",
      exampleTopic: "A change you would recommend at work.",
    },
  };
  return drills[skill];
}

export function exerciseKey(skill: SkillName): string {
  return `personal-coach:${skill}`;
}

export function measureSkillImprovement(
  sessions: PersonalSession[],
  skill: SkillName,
  afterDate: Date,
): { improved: boolean; previousAverage: number; currentAverage: number; sessionCount: number } {
  const before = sessions
    .filter((s) => s.createdAt < afterDate)
    .slice(0, 5);
  const after = sessions
    .filter((s) => s.createdAt >= afterDate)
    .slice(0, 5);

  const beforeStats = averageScore(before, skill);
  const afterStats = averageScore(after, skill);

  if (beforeStats.count === 0 || afterStats.count === 0) {
    return { improved: false, previousAverage: 0, currentAverage: 0, sessionCount: 0 };
  }

  return {
    improved: afterStats.average > beforeStats.average,
    previousAverage: beforeStats.average,
    currentAverage: afterStats.average,
    sessionCount: afterStats.count,
  };
}

export function buildPersonalCoaching(
  sessions: PersonalSession[],
  preferences: LearningContext | null,
  completions: Array<{ exerciseKey: string; skill?: string | null; completedAt: Date; reflection: string }>,
): PersonalCoachingAssessment {
  const recent = sessions.slice(0, 5);
  const sessionsAnalyzed = recent.length;

  if (sessionsAnalyzed === 0) {
    return {
      focusSkill: "confidence",
      previousScore: 0,
      currentScore: 0,
      improved: false,
      coachingFeedback:
        "Record your first speech to receive a personalized coaching plan. Your coach will analyze your latest sessions and suggest a targeted micro-exercise.",
      suggestedExerciseKey: exerciseKey("confidence"),
      suggestedExercise: exerciseForSkill("confidence"),
      sessionsAnalyzed: 0,
      communicationGoal: preferences?.purpose ?? undefined,
      persistentWeaknesses: [],
      improvementNotes: [],
      nextExerciseFocus: "Record a session to establish your baseline.",
    };
  }

  // Identify persistent weaknesses across recent sessions
  const weaknesses: Array<{
    skill: SkillName;
    average: number;
    below70Count: number;
    totalSessions: number;
  }> = [];

  for (const skill of ALL_SKILLS) {
    const stats = averageScore(recent, skill);
    if (stats.count > 0 && stats.below70 >= 2) {
      weaknesses.push({
        skill,
        average: stats.average,
        below70Count: stats.below70,
        totalSessions: stats.count,
      });
    }
  }

  weaknesses.sort((a, b) => b.below70Count - a.below70Count || a.average - b.average);

  const focusSkill = weaknesses[0]?.skill ?? ALL_SKILLS[0];
  const focusStats = averageScore(recent, focusSkill);
  const previousScore = focusStats.average;

  // Check if user improved on this skill after previously suggested exercises
  const improvementNotes: string[] = [];
  let improved = false;

  const pastAssessments = completions
    .filter((c) => c.skill === focusSkill)
    .sort((a, b) => b.completedAt.getTime() - a.completedAt.getTime())
    .slice(0, 3);

  if (pastAssessments.length > 0) {
    const mostRecent = pastAssessments[0];
    const measurement = measureSkillImprovement(sessions, focusSkill, mostRecent.completedAt);
    if (measurement.sessionCount > 0) {
      improved = measurement.improved;
      if (improved) {
        improvementNotes.push(
          `Your ${focusSkill} score rose from ${measurement.previousAverage} to ${measurement.currentAverage} after your last ${focusSkill} exercise.`,
        );
      } else {
        improvementNotes.push(
          `Your ${focusSkill} average is ${measurement.currentAverage}, similar to ${measurement.previousAverage} before your last exercise. Try the exercise again with a different topic.`,
        );
      }
    }
  }

  // Build specific, actionable coaching feedback
  const totalWords = totalWordCount(recent);
  const totalDurationSec = totalDuration(recent);
  const wpm = totalDurationSec > 0 ? Math.round((totalWords / totalDurationSec) * 60) : 0;
  const filler = mostCommonFiller(recent);
  const totalFillers = totalFillerWords(recent);

  const focusTitle = skillTitle(focusSkill);
  let coachingFeedback = `Over your last ${sessionsAnalyzed} session${sessionsAnalyzed === 1 ? "" : "s"}, your ${focusTitle} average is ${previousScore}/100. `;

  if (filler && totalFillers > 0) {
    coachingFeedback += `You used ${totalFillers} filler word${totalFillers === 1 ? "" : "s"} across these sessions, with "${filler.word}" appearing ${filler.count} time${filler.count === 1 ? "" : "s"}. `;
  }

  coachingFeedback += `Your pacing averages ${wpm} words per minute. `;

  if (previousScore < 50) {
    coachingFeedback += `This is your most persistent weakness — it scored below 70 in ${weaknesses.find((w) => w.skill === focusSkill)?.below70Count ?? 0} of your last ${sessionsAnalyzed} sessions. `;
  } else if (previousScore < 70) {
    coachingFeedback += `This skill needs focused practice — it has appeared below 70 in multiple recent sessions. `;
  } else {
    coachingFeedback += `This is your strongest area; keep maintaining it while shoring up weaker skills. `;
  }

  if (improved) {
    coachingFeedback += "You've shown improvement on your previous exercise — keep going.";
  } else if (pastAssessments.length > 0) {
    coachingFeedback += "Your last exercise didn't move the score yet. Try again with a fresh topic.";
  } else {
    coachingFeedback += "This is your first targeted focus — let's see how your next session compares.";
  }

  const exercise = exerciseForSkill(focusSkill);

  const goalPart = preferences?.purpose ? ` for ${preferences.purpose}` : "";
  const nextExerciseFocus = `Practise ${focusTitle}${goalPart} with the ${exercise.title} exercise.`;

  return {
    focusSkill,
    previousScore,
    currentScore: previousScore,
    improved,
    coachingFeedback,
    suggestedExerciseKey: exerciseKey(focusSkill),
    suggestedExercise: exercise,
    sessionsAnalyzed,
    communicationGoal: preferences?.purpose ?? undefined,
    persistentWeaknesses: weaknesses,
    improvementNotes,
    nextExerciseFocus,
  };
}
