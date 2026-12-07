export const MAX_TOPIC_CHARACTERS = 500;
export const MAX_CATEGORY_CHARACTERS = 100;
export const MAX_TRANSCRIPT_CHARACTERS = 50_000;
export const MAX_ANALYSIS_DURATION_SECONDS = 1_800;
export const MAX_RECORDING_BYTES = 25 * 1024 * 1024;
export const MAX_ROLEPLAY_RECORDING_BYTES = 9 * 1024 * 1024;

const difficulties = new Set(["easy", "medium", "hard"]);

export function isPracticalAnalysisInput(value: {
  topic: string;
  category: string;
  difficulty: string;
  duration: number;
  transcript?: string;
  wordCount?: number;
  sentenceCount?: number;
}): boolean {
  return (
    value.topic.trim().length >= 1 &&
    value.topic.length <= MAX_TOPIC_CHARACTERS &&
    value.category.trim().length >= 1 &&
    value.category.length <= MAX_CATEGORY_CHARACTERS &&
    difficulties.has(value.difficulty) &&
    Number.isInteger(value.duration) &&
    value.duration >= 5 &&
    value.duration <= MAX_ANALYSIS_DURATION_SECONDS &&
    (value.transcript === undefined ||
      value.transcript.length <= MAX_TRANSCRIPT_CHARACTERS) &&
    (value.wordCount === undefined ||
      (Number.isInteger(value.wordCount) &&
        value.wordCount >= 0 &&
        value.wordCount <= 10_000)) &&
    (value.sentenceCount === undefined ||
      (Number.isInteger(value.sentenceCount) &&
        value.sentenceCount >= 0 &&
        value.sentenceCount <= 5_000))
  );
}

export function isValidBase64Recording(
  audio: string,
  maximumBytes = MAX_RECORDING_BYTES,
): boolean {
  const maximumCharacters = Math.ceil(maximumBytes / 3) * 4;
  return (
    audio.length > 0 &&
    audio.length <= maximumCharacters &&
    /^[A-Za-z0-9+/]+={0,2}$/.test(audio) &&
    Buffer.from(audio, "base64").length <= maximumBytes
  );
}
