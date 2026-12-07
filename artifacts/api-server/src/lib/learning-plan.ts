export const learningSkills = [
  "grammar",
  "vocabulary",
  "fluency",
  "structure",
  "relevance",
  "confidence",
] as const;
export type LearningSkill = (typeof learningSkills)[number];
type LearningSession = {
  id: number;
  createdAt: Date;
  scores: Partial<Record<LearningSkill, number>>;
  transcript: string;
  wordCount: number;
  duration?: number;
  rubricVersion?: string | null;
  feedback: { fillerWords?: string[] };
  practiceMode?: string;
};

export const FILLER_MIN_WORDS = 30;

type Drill = { title: string; description: string; duration: number };
const drills: Record<LearningSkill, Drill[]> = {
  grammar: [
    {
      title: "One sentence, three ways",
      description:
        "Say a sentence in the past, present, and future. Listen for subject-verb agreement, then repeat your clearest version.",
      duration: 3,
    },
    {
      title: "Clean compound sentences",
      description:
        "Explain one idea using two compound sentences. Check each verb matches its subject, then repeat with a different example.",
      duration: 4,
    },
  ],
  vocabulary: [
    {
      title: "Find the precise word",
      description:
        "Describe a familiar idea. Replace three vague words with precise alternatives, then explain the idea again naturally.",
      duration: 3,
    },
    {
      title: "Explain it for your audience",
      description:
        "Explain the same concept twice: once simply, once with more precise terms. Keep both versions clear and natural.",
      duration: 4,
    },
  ],
  fluency: [
    {
      title: "Pause with intention",
      description:
        "Explain a familiar topic aloud. Pause silently between ideas instead of filling the gap, then repeat your strongest section.",
      duration: 2,
    },
    {
      title: "Steady pace run",
      description:
        "Speak for 60 seconds at a steady pace. When you feel a filler coming, pause, breathe, and continue the sentence.",
      duration: 3,
    },
  ],
  structure: [
    {
      title: "Point, example, takeaway",
      description:
        "State your main point, support it with a concrete example, and end with a takeaway. Repeat with a different example.",
      duration: 3,
    },
    {
      title: "Opening, two points, close",
      description:
        "Give a 60-second response with a clear opening, two supporting points, and a short conclusion. Keep each point relevant.",
      duration: 4,
    },
  ],
  relevance: [
    {
      title: "Answer the question first",
      description:
        "Choose a question. Answer it in one sentence, add only directly relevant details, and return to your answer at the end.",
      duration: 2,
    },
    {
      title: "Stay on the prompt",
      description:
        "Answer a prompt in 60 seconds. After each point, ask yourself whether it supports the question; remove anything off-track.",
      duration: 3,
    },
  ],
  confidence: [
    {
      title: "Commit to your opening",
      description:
        "Deliver a clear opening without hedging. Support it with a reason, take a calm pause, and finish with a direct takeaway.",
      duration: 2,
    },
    {
      title: "Calm close",
      description:
        "Deliver a 45-second answer with a direct opening and a confident closing sentence. Avoid hedges like maybe or I think.",
      duration: 3,
    },
  ],
};

export function transcriptFillerCount(
  transcript: string,
  labels: string[] = [],
): number {
  const phrases = [
    ...new Set(
      ["um", "uh", ...labels]
        .filter((s) => typeof s === "string")
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean),
    ),
  ].sort((a, b) => b.length - a.length);
  if (!phrases.length) return 0;
  const escaped = phrases.map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  return [
    ...transcript.matchAll(
      new RegExp(
        `(?<![\\p{L}\\p{N}_])(?:${escaped.join("|")})(?![\\p{L}\\p{N}_])`,
        "giu",
      ),
    ),
  ].length;
}

function isFiniteScore(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

export function exerciseKeyFor(skill: LearningSkill, drill: Drill): string {
  return JSON.stringify([skill, drill.title, drill.description, drill.duration]);
}

function pickDrill(
  skill: LearningSkill,
  completions: Record<string, { completedAt?: string }>,
): { exercise: { type: LearningSkill; title: string; description: string; duration: number }; exerciseKey: string; progressionLevel: number; repeated: boolean } {
  const options = drills[skill];
  const firstOpen = options.findIndex((d) => !completions[exerciseKeyFor(skill, d)]);
  if (firstOpen >= 0) {
    const drill = options[firstOpen];
    return {
      exercise: { type: skill, ...drill },
      exerciseKey: exerciseKeyFor(skill, drill),
      progressionLevel: firstOpen + 1,
      repeated: false,
    };
  }
  // All completed: rotate to the next progression step after the most recently completed.
  let latestIndex = 0;
  let latestTime = -1;
  options.forEach((d, i) => {
    const t = Date.parse(completions[exerciseKeyFor(skill, d)]?.completedAt ?? "");
    if (Number.isFinite(t) && t >= latestTime) {
      latestTime = t;
      latestIndex = i;
    }
  });
  const nextIndex = (latestIndex + 1) % options.length;
  const drill = options[nextIndex];
  return {
    exercise: { type: skill, ...drill },
    exerciseKey: exerciseKeyFor(skill, drill),
    progressionLevel: nextIndex + 1,
    repeated: true,
  };
}

type PlanOptions = {
  completions?: Record<string, { completedAt?: string }>;
  goal?: string | null;
};

export function buildLearningPlan(sessions: LearningSession[], options: PlanOptions = {}) {
  const completions = options.completions ?? {};
  const recent = sessions.slice(0, 10);
  const latestRubric = recent.find((s) => typeof s.rubricVersion === "string" && s.rubricVersion)?.rubricVersion ?? null;
  const comparable = latestRubric
    ? recent.filter((s) => s.rubricVersion === latestRubric)
    : recent.filter((s) => !s.rubricVersion);
  const history = comparable.length >= 2 ? comparable : recent;
  const comparableHistory = latestRubric ? comparable.length >= 2 : recent.length >= 2 && comparable.length === recent.length;

  const candidates = learningSkills
    .map((skill) => {
      const values = history
        .map((s) => s.scores[skill])
        .filter(isFiniteScore);
      const lowSessionCount = values.filter((v) => v < 70).length;
      const average = values.length
        ? Math.round(values.reduce((a, b) => a + b, 0) / values.length)
        : 0;
      return { skill, average, lowSessionCount, sampleCount: values.length };
    })
    .filter((s) => s.sampleCount > 0 && (history.length < 2 ? s.lowSessionCount > 0 : s.lowSessionCount >= 2));

  // Goal alignment is a light tie-breaker only when evidence exists.
  const goal = (options.goal ?? "").toLowerCase();
  const goalBoost = (skill: LearningSkill): number => {
    if (!goal) return 0;
    const map: Record<LearningSkill, string[]> = {
      grammar: ["grammar", "accuracy", "english", "interview"],
      vocabulary: ["vocabulary", "words", "interview", "presentation"],
      fluency: ["fluency", "filler", "smooth", "confidence", "conversation"],
      structure: ["structure", "organize", "presentation", "interview", "story"],
      relevance: ["relevance", "interview", "question", "answer"],
      confidence: ["confidence", "nervous", "presentation", "interview"],
    };
    return map[skill].some((k) => goal.includes(k)) ? 1 : 0;
  };

  candidates.sort(
    (a, b) =>
      b.lowSessionCount - a.lowSessionCount ||
      a.average - b.average ||
      goalBoost(b.skill) - goalBoost(a.skill) ||
      learningSkills.indexOf(a.skill) - learningSkills.indexOf(b.skill),
  );
  const selected = candidates.slice(0, 3);

  const focusSkills = selected.map(({ skill, average, lowSessionCount, sampleCount }) => {
    const picked = pickDrill(skill, completions);
    const provisional = history.length < 3 || sampleCount < 2 || !comparableHistory;
    const evidenceParts = [
      `scored below 70 in ${lowSessionCount} of ${sampleCount} recent comparable session${sampleCount === 1 ? "" : "s"}`,
      `average ${average}/100`,
    ];
    if (latestRubric) evidenceParts.push(`same rubric ${latestRubric}`);
    const scored = history
      .map((s) => ({ id: s.id, value: s.scores[skill] }))
      .filter((s): s is { id: number; value: number } => isFiniteScore(s.value));
    let measurement:
      | { status: "observed_improvement" | "observed_decline" | "no_clear_change" | "not_yet_measurable"; latest: number | null; previous: number | null; delta: number | null; note: string }
      = { status: "not_yet_measurable", latest: null, previous: null, delta: null, note: "Not yet measurable: need at least two comparable sessions with this skill scored." };
    if (scored.length >= 2 && comparableHistory) {
      const latest = scored[0].value;
      const previous = scored[1].value;
      const delta = latest - previous;
      if (delta >= 3) measurement = { status: "observed_improvement", latest, previous, delta, note: `Observed change: latest comparable ${skill} score (${latest}/100) is higher than the previous comparable score (${previous}/100).` };
      else if (delta <= -3) measurement = { status: "observed_decline", latest, previous, delta, note: `Observed change: latest comparable ${skill} score (${latest}/100) is lower than the previous comparable score (${previous}/100).` };
      else measurement = { status: "no_clear_change", latest, previous, delta, note: `No clear change yet: latest comparable ${skill} score (${latest}/100) is similar to the previous comparable score (${previous}/100).` };
    } else if (scored.length >= 2 && !comparableHistory) {
      measurement = { status: "not_yet_measurable", latest: scored[0].value, previous: scored[1].value, delta: scored[0].value - scored[1].value, note: "Not yet measurable across versions: recent sessions are not on the same rubric version." };
    }
    const reason = provisional
      ? `Early signal from ${history.length} session${history.length === 1 ? "" : "s"}: ${skill} ${evidenceParts.join(", ")}. Record at least 3 comparable sessions before treating this as a pattern.`
      : `${skill[0].toUpperCase() + skill.slice(1)} scored below 70 in ${lowSessionCount} of your last ${sampleCount} sessions (average ${average}/100).${latestRubric ? ` Based on ${sampleCount} comparable session${sampleCount === 1 ? "" : "s"} on rubric ${latestRubric}.` : ""}${picked.repeated ? " You completed the earlier drill for this skill, so this next step is recommended." : ""}`;
    return {
      skill,
      average,
      lowSessionCount,
      reason,
      provisional,
      evidence: {
        basedOnSessions: history.length,
        comparableSessions: sampleCount,
        lowSessionCount,
        average,
        rubricVersion: latestRubric,
        comparableHistory,
      },
      measurement,
      exercise: picked.exercise,
      exerciseKey: picked.exerciseKey,
      progressionLevel: picked.progressionLevel,
      completedBefore: picked.repeated,
    };
  });

  const recommendation = focusSkills[0]
    ? {
        skill: focusSkills[0].skill,
        title: focusSkills[0].exercise.title,
        reason: focusSkills[0].reason,
        exerciseKey: focusSkills[0].exerciseKey,
        provisional: focusSkills[0].provisional,
        evidence: focusSkills[0].evidence,
        nextAction: `Do "${focusSkills[0].exercise.title}" for ${focusSkills[0].exercise.duration} minutes, then record another session to measure the same skill.`,
        outcome: `We can compare your next comparable ${focusSkills[0].skill} score with this baseline (${focusSkills[0].average}/100).`,
        comparableHistory,
      }
    : {
        skill: null,
        title: null,
        reason:
          history.length < 3
            ? "Not enough comparable history yet. Start with a foundational exercise after a few recordings."
            : "No repeated scores below 70 in your recent comparable sessions. Keep building consistency.",
        exerciseKey: null,
        provisional: true,
        evidence: { basedOnSessions: history.length, comparableHistory },
        nextAction: "Record a short session, then revisit coaching for a personalized recommendation.",
        outcome: "After 3 comparable sessions, recommendations can be based on a stable pattern.",
        comparableHistory,
      };

  return {
    basedOnSessions: recent.length,
    comparableSessions: history.length,
    rubricVersion: latestRubric,
    focusSkills,
    recommendation,
    nextSteps:
      recent.length < 3
        ? [
            "Record at least 3 sessions to establish a reliable starting point.",
            "Try one short exercise, then apply your reflection in the next recording.",
          ]
        : selected.length
          ? [
              "Practice your first focus skill for a few minutes.",
              "Record another speech and compare the same skill across comparable attempts.",
            ]
          : [
              "No repeated scores below 70 in your recent comparable sessions. Keep building consistency.",
              "Try a new practice mode while maintaining your strengths.",
            ],
  };
}

export function learningProgress(sessions: LearningSession[]) {
  return sessions
    .slice(0, 50)
    .map((session) => {
      const fillerCount = transcriptFillerCount(
        session.transcript,
        session.feedback.fillerWords,
      );
      return {
        id: session.id,
        date: session.createdAt.toISOString(),
        practiceMode: session.practiceMode || "general",
        rubricVersion: session.rubricVersion ?? null,
        duration: Number.isFinite(session.duration)
          ? Math.max(0, Math.round(session.duration as number))
          : 0,
        scores: session.scores,
        fillerCount,
        fillerPer100Words:
          session.wordCount > 0
            ? Math.round((fillerCount / session.wordCount) * 1000) / 10
            : 0,
        wordCount: session.wordCount,
        hasTranscript: Boolean(session.transcript?.trim()),
        transcriptSufficient: session.wordCount >= FILLER_MIN_WORDS,
      };
    })
    .reverse();
}

export function validWeeklyGoal(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= 1 &&
    value <= 14
  );
}
export function validCompletion(
  value: unknown,
): value is {
  exerciseKey: string;
  reflection: string;
  elapsedSeconds: number;
  durationSeconds: number;
  selfReviewed: true;
  skill?: string;
} {
  if (!value || typeof value !== "object") return false;
  const v = value as Record<string, unknown>;
  const skillOk =
    v.skill === undefined ||
    (typeof v.skill === "string" && (learningSkills as readonly string[]).includes(v.skill));
  return (
    skillOk &&
    typeof v.exerciseKey === "string" &&
    v.exerciseKey.length > 0 &&
    v.exerciseKey.length <= 4096 &&
    typeof v.reflection === "string" &&
    v.reflection.trim().length >= 10 &&
    v.reflection.length <= 2000 &&
    typeof v.durationSeconds === "number" &&
    Number.isInteger(v.durationSeconds) &&
    v.durationSeconds >= 1 &&
    v.durationSeconds <= 3600 &&
    typeof v.elapsedSeconds === "number" &&
    Number.isInteger(v.elapsedSeconds) &&
    v.elapsedSeconds >= v.durationSeconds &&
    v.elapsedSeconds <= 86400 &&
    v.selfReviewed === true
  );
}
