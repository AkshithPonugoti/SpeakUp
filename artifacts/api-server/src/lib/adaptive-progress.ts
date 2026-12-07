const skills = [
  "grammar",
  "vocabulary",
  "fluency",
  "structure",
  "relevance",
  "confidence",
] as const;
export const levels = ["easy", "medium", "hard"] as const;
export type Difficulty = (typeof levels)[number];
export type LearningContext = {
  audience: string;
  jobRole: string;
  purpose: string;
  timeLimitSeconds: number | null;
  formalityLevel: string;
  tone: string;
};
export function parseLearningContext(value: unknown): LearningContext | null {
  if (!value || typeof value !== "object") return null;
  const input = value as Record<string, unknown>;
  const result: LearningContext = {
    audience: "",
    jobRole: "",
    purpose: "",
    timeLimitSeconds: null,
    formalityLevel: "professional",
    tone: "confident",
  };
  for (const key of ["audience", "jobRole", "purpose"] as const) {
    const field = input[key] ?? "";
    if (
      typeof field !== "string" ||
      field.length > (key === "purpose" ? 300 : 160)
    )
      return null;
    result[key] = field.trim();
  }
  const formality = input.formalityLevel ?? "professional";
  const tone = input.tone ?? "confident";
  if (
    typeof formality !== "string" ||
    formality.length > 80 ||
    typeof tone !== "string" ||
    tone.length > 80
  )
    return null;
  result.formalityLevel = formality.trim();
  result.tone = tone.trim();
  const seconds = input.timeLimitSeconds ?? null;
  if (
    seconds !== null &&
    ![30, 60, 90, 120, 180, 300].includes(seconds as number)
  )
    return null;
  result.timeLimitSeconds = seconds as number | null;
  return result;
}
type Sample = {
  id: number;
  practiceMode?: string;
  rubricVersion?: string | null;
  wordCount: number;
  audioUrl?: string | null;
  transcriptionSource?: string | null;
  evaluationSource?: string;
  scores: Partial<Record<(typeof skills)[number], number>>;
};
type Saved = { targetSkill?: string | null; overrideLevel?: string | null };
const explicitGeminiModel =
  /^gemini-[1-9]\d*\.\d+-[a-z0-9]+(?:-[a-z0-9]+)*$/;
const floatingGeminiModel =
  /(?:^|-)(?:latest|preview|experimental|exp)(?:-|$)/;
function isAudioTranscriptionSource(source: string): boolean {
  return (
    source === "whisper-1" ||
    (explicitGeminiModel.test(source) && !floatingGeminiModel.test(source))
  );
}
export function adaptiveProgress(
  samples: Sample[],
  mode: string,
  rubricVersion: string,
  saved: Saved = {},
) {
  const eligible = samples
    .filter(
      (s) =>
        s.practiceMode === mode &&
        s.rubricVersion === rubricVersion &&
        s.wordCount >= 30 &&
        (s.transcriptionSource
          ? isAudioTranscriptionSource(s.transcriptionSource)
          : Boolean(s.audioUrl)) &&
        (!s.evaluationSource || s.evaluationSource === "original_audio") &&
        skills.every(
          (skill) =>
            typeof s.scores[skill] === "number" &&
            Number.isFinite(s.scores[skill]),
        ),
    )
    .sort((a, b) => a.id - b.id);
  const baseline = eligible.slice(0, 3);
  const baselineReady = baseline.length === 3;
  const targetSkill = baselineReady
    ? skills.includes(saved.targetSkill as (typeof skills)[number])
      ? (saved.targetSkill as (typeof skills)[number])
      : [...skills].sort((a, b) => {
          const low = (skill: (typeof skills)[number]) =>
            baseline.filter((s) => s.scores[skill]! < 70).length;
          const avg = (skill: (typeof skills)[number]) =>
            baseline.reduce((sum, s) => sum + s.scores[skill]!, 0) / 3;
          return low(b) - low(a) || avg(a) - avg(b);
        })[0]
    : null;
  let levelIndex = 1,
    high = 0,
    low = 0,
    successfulSteps = 0;
  for (const row of baselineReady ? eligible.slice(3) : []) {
    const value = row.scores[targetSkill!]!;
    high = value >= 75 ? high + 1 : 0;
    low = value < 50 ? low + 1 : 0;
    if (high === 3) {
      levelIndex = Math.min(2, levelIndex + 1);
      successfulSteps++;
      high = 0;
      low = 0;
    }
    if (low === 3) {
      levelIndex = Math.max(0, levelIndex - 1);
      high = 0;
      low = 0;
    }
  }
  const recommendedLevel = levels[levelIndex];
  const overrideLevel = levels.includes(saved.overrideLevel as Difficulty)
    ? (saved.overrideLevel as Difficulty)
    : null;
  return {
    mode,
    rubricVersion,
    baselineReady,
    sampleCount: eligible.length,
    baselineSampleCount: baseline.length,
    targetSkill,
    recommendedLevel,
    overrideLevel,
    level: overrideLevel ?? recommendedLevel,
    successfulSteps,
    target: targetSkill
      ? `Practise ${targetSkill}: state one main point and one concrete example, then finish with a takeaway.`
      : "Record three original-audio sessions in this mode with at least 30 words each to establish your baseline.",
    rule: "Same mode and rubric; original audio; at least 30 words. After the three-session baseline, three consecutive target scores ≥75 recommend a harder level; three below 50 recommend an easier level. Edited text and self-reviewed drills do not count.",
  };
}
