export type TranscriptSegment = { start: number; end: number; text: string };
export type Transcription = { text: string; segments: TranscriptSegment[]; source: string; provider: string; timingQuality: 'provider' | 'unavailable' };

export const MAX_TRANSCRIPT_TIMING_ITEMS = 10_000;

type ProviderTiming = { start?: unknown; end?: unknown; text?: unknown; word?: unknown };

function validateTiming(
  value: unknown,
  duration: number,
  textField: 'text' | 'word',
): TranscriptSegment[] {
  if (!Array.isArray(value) || !value.length || value.length > MAX_TRANSCRIPT_TIMING_ITEMS ||
    !Number.isFinite(duration) || duration <= 0) return [];
  let previousEnd = 0;
  const result: TranscriptSegment[] = [];
  for (const item of value as ProviderTiming[]) {
    const text = item?.[textField];
    const start = item?.start;
    const end = item?.end;
    if (!item || typeof start !== 'number' || !Number.isFinite(start) ||
      typeof end !== 'number' || !Number.isFinite(end) || start < previousEnd ||
      end <= start || end > duration || typeof text !== 'string' || !text.trim()) return [];
    result.push({ start, end, text: text.trim() });
    previousEnd = end;
  }
  return result;
}

export function validateSegments(value: unknown, duration: number): TranscriptSegment[] {
  return validateTiming(value, duration, 'text');
}

export function validateWords(value: unknown, duration: number): TranscriptSegment[] {
  return validateTiming(value, duration, 'word');
}

export function selectProviderTiming(words: unknown, segments: unknown, duration: number): TranscriptSegment[] {
  const wordTiming = validateWords(words, duration);
  return wordTiming.length ? wordTiming : validateSegments(segments, duration);
}
