import type {
  PracticeExercise,
  Session,
  Topic,
} from "@workspace/api-client-react";

export const skillNames = [
  "grammar",
  "vocabulary",
  "fluency",
  "structure",
  "relevance",
  "confidence",
] as const;
export type HighlightKind = "grammar" | "filler" | "repeated";
export interface TranscriptSegment {
  text: string;
  kind?: HighlightKind;
}

export interface EvidenceLocation {
  quote: string;
  start: number;
  end: number;
}

export function findEvidenceOccurrences(transcript: string, quote: string): EvidenceLocation[] {
  if (!quote || !transcript) return [];
  const out: EvidenceLocation[] = [];
  let from = 0;
  while (from <= transcript.length - quote.length) {
    const index = transcript.indexOf(quote, from);
    if (index === -1) break;
    out.push({ quote, start: index, end: index + quote.length });
    from = index + 1;
  }
  return out;
}

export function isExactTranscriptQuote(transcript: string, quote: string): boolean {
  return quote.length > 0 && transcript.includes(quote);
}

export function resolveEvidenceLocation(
  transcript: string,
  quote: string,
  occurrence = 0,
): EvidenceLocation | null {
  const occurrences = findEvidenceOccurrences(transcript, quote);
  if (!occurrences.length) return null;
  const index = Math.min(Math.max(0, occurrence), occurrences.length - 1);
  return occurrences[index] ?? null;
}

export function evidenceForDisplay(
  transcript: string,
  quote: string | undefined | null,
): { quote: string; occurrences: number; valid: boolean } {
  const safeQuote = typeof quote === "string" ? quote : "";
  const occurrences = findEvidenceOccurrences(transcript, safeQuote).length;
  return { quote: safeQuote, occurrences, valid: occurrences > 0 };
}

// Return text nodes, never HTML. Grammar originals must be verbatim evidence.
export function highlightTranscript(
  transcript: string,
  feedback: {
    fillerWords?: string[];
    repeatedWords?: string[];
    grammarCorrections?: { original: string }[];
  },
): TranscriptSegment[] {
  const matches: {
    start: number;
    end: number;
    kind: HighlightKind;
    priority: number;
  }[] = [];
  const find = (phrase: string, kind: HighlightKind, exact = false) => {
    if (!phrase?.trim()) return;
    const escaped = phrase.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const pattern = exact
      ? escaped
      : `(?<![\\p{L}\\p{N}_])${escaped}(?![\\p{L}\\p{N}_])`;
    for (const match of transcript.matchAll(
      new RegExp(pattern, exact ? "gu" : "giu"),
    )) {
      matches.push({
        start: match.index!,
        end: match.index! + match[0].length,
        kind,
        priority: exact ? 3 : kind === "filler" ? 2 : 1,
      });
    }
  };
  feedback.grammarCorrections?.forEach((item) =>
    find(item.original, "grammar", true),
  );
  feedback.fillerWords?.forEach((word) => find(word, "filler"));
  feedback.repeatedWords?.forEach((word) => find(word, "repeated"));
  // Resolve overlap by evidence priority; keep every character of the original.
  const accepted: typeof matches = [];
  for (const match of matches.sort(
    (a, b) => b.priority - a.priority || a.start - b.start || b.end - a.end,
  )) {
    if (
      !accepted.some((item) => match.start < item.end && match.end > item.start)
    )
      accepted.push(match);
  }
  const segments: TranscriptSegment[] = [];
  let cursor = 0;
  for (const match of accepted.sort((a, b) => a.start - b.start)) {
    if (cursor < match.start)
      segments.push({ text: transcript.slice(cursor, match.start) });
    segments.push({
      text: transcript.slice(match.start, match.end),
      kind: match.kind,
    });
    cursor = match.end;
  }
  if (cursor < transcript.length)
    segments.push({ text: transcript.slice(cursor) });
  return segments;
}

export function sameTopic(a: string, b: string): boolean {
  const normalize = (value: string) =>
    value.trim().normalize("NFKC").replace(/\s+/g, " ").toLocaleLowerCase();
  return Boolean(normalize(a)) && normalize(a) === normalize(b);
}

export const LEGACY_RUBRIC_LABEL = "Unversioned (earlier standard)";

export function rubricVersionLabel(version: string | null | undefined): string {
  return version ? `Rubric ${version}` : LEGACY_RUBRIC_LABEL;
}

export interface AttemptComparison {
  topicMatches: boolean;
  modeMatches: boolean;
  /**
   * True only when both attempts recorded the same explicit rubric version.
   * Two unversioned (legacy) reports are never treated as the same standard,
   * because their rubric cannot be verified.
   */
  rubricMatches: boolean;
  /** Same topic and mode, so scores may be shown side by side. */
  canShowScores: boolean;
  /** Same topic, mode and explicit rubric version, so deltas are meaningful. */
  canShowDeltas: boolean;
  currentRubricLabel: string;
  previousRubricLabel: string;
}

type ComparableAttempt = Pick<Session, "topic" | "practiceMode" | "rubricVersion">;

export function compareAttempts(
  current: ComparableAttempt,
  previous: ComparableAttempt,
): AttemptComparison {
  const topicMatches = sameTopic(current.topic, previous.topic);
  const modeMatches =
    (current.practiceMode ?? "general") === (previous.practiceMode ?? "general");
  const rubricMatches =
    Boolean(current.rubricVersion) &&
    current.rubricVersion === previous.rubricVersion;
  return {
    topicMatches,
    modeMatches,
    rubricMatches,
    canShowScores: topicMatches && modeMatches,
    canShowDeltas: topicMatches && modeMatches && rubricMatches,
    currentRubricLabel: rubricVersionLabel(current.rubricVersion),
    previousRubricLabel: rubricVersionLabel(previous.rubricVersion),
  };
}

export function retryTopic(
  session: Pick<
    Session,
    "id" | "topic" | "category" | "difficulty" | "duration"
  > & Partial<Pick<Session, "practiceMode">>,
): Topic & { practiceMode?: Session["practiceMode"] } {
  return {
    ...(session.practiceMode ? { practiceMode: session.practiceMode } : {}),
    id: `retry-${session.id}`,
    title: session.topic,
    category: session.category,
    difficulty:
      session.difficulty === "easy" || session.difficulty === "hard"
        ? session.difficulty
        : "medium",
    estimatedMinutes: Math.max(1, Math.ceil(session.duration / 60)),
    tips: [
      "Use your feedback to improve this attempt.",
      "Finish with a clear takeaway.",
    ],
  };
}
export function exerciseTopic(exercise: PracticeExercise): Topic {
  return {
    id: `exercise-${exercise.type}`,
    title:
      exercise.type === "storytelling"
        ? "Tell a story about a challenge you overcame."
        : `Explain one useful lesson you learned recently. Focus on ${exercise.type}.`,
    category:
      exercise.type === "storytelling" ? "Storytelling" : "PersonalExperiences",
    difficulty: "medium",
    estimatedMinutes: Math.max(1, Math.ceil(exercise.duration)),
    tips: [
      exercise.description,
      "Open with one point, support it with an example, and close with a takeaway.",
    ],
  };
}

export interface ExerciseTimer {
  elapsedMs: number;
  startedAt: number | null;
}
export const emptyTimer: ExerciseTimer = { elapsedMs: 0, startedAt: null };
export function timerElapsed(
  timer: ExerciseTimer,
  now: number,
  durationMs: number,
): number {
  return Math.min(
    durationMs,
    timer.elapsedMs +
      (timer.startedAt === null ? 0 : Math.max(0, now - timer.startedAt)),
  );
}
export function pauseTimer(
  timer: ExerciseTimer,
  now: number,
  durationMs: number,
): ExerciseTimer {
  return { elapsedMs: timerElapsed(timer, now, durationMs), startedAt: null };
}
export function exerciseKey(exercise: PracticeExercise): string {
  return JSON.stringify([
    exercise.type,
    exercise.title,
    exercise.description,
    exercise.duration,
  ]);
}
export interface ExerciseCompletion {
  completedAt: string;
  reflection: string;
  checklist: string[];
}
export type CompletedExercises = Record<string, ExerciseCompletion>;
export function readCompletions(raw: string | null): CompletedExercises {
  try {
    const value: unknown = JSON.parse(raw ?? "{}");
    if (!value || typeof value !== "object" || Array.isArray(value)) return {};
    return Object.fromEntries(
      Object.entries(value).filter(
        ([, item]) =>
          item &&
          typeof item === "object" &&
          typeof item.completedAt === "string" &&
          Number.isFinite(Date.parse(item.completedAt)) &&
          typeof item.reflection === "string" &&
          Array.isArray(item.checklist) &&
          item.checklist.every((entry: unknown) => typeof entry === "string"),
      ),
    );
  } catch {
    return {};
  }
}
export function canCompleteExercise(
  elapsedMs: number,
  durationMs: number,
  reflection: string,
  checked: boolean[],
): boolean {
  return (
    durationMs > 0 &&
    elapsedMs >= durationMs &&
    reflection.trim().length > 0 &&
    checked.length > 0 &&
    checked.every(Boolean)
  );
}
export function formatSeconds(seconds: number): string {
  const value = Math.max(0, Math.ceil(seconds));
  return `${Math.floor(value / 60)}:${String(value % 60).padStart(2, "0")}`;
}
