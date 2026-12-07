export interface TimedSegment { start: number; end: number; text: string }

export const MAX_TIMED_TRANSCRIPT_ITEMS = 10_000;

interface TextToken { from: number; to: number; normalized: string }
export interface AlignedTimedSpan extends TimedSegment { from: number; to: number; tokenCount: number }
export interface TimedTranscriptGroup {
  start: number;
  end: number;
  from: number;
  to: number;
  spanStart: number;
  spanEnd: number;
}
export interface TimedTranscriptAlignment {
  granularity: 'word' | 'segment';
  spans: AlignedTimedSpan[];
  groups: TimedTranscriptGroup[];
}

const tokenPattern = /[\p{L}\p{M}\p{N}]+(?:['’\u02bc\-\u2010\u2011][\p{L}\p{M}\p{N}]+)*/gu;
const normalizeToken = (value: string) => value
  .normalize('NFKC')
  .replace(/[’\u02bc]/g, "'")
  .replace(/[\u2010\u2011]/g, '-')
  .toLowerCase();

function textTokens(value: string): TextToken[] {
  return Array.from(value.matchAll(tokenPattern), match => ({
    from: match.index,
    to: match.index + match[0].length,
    normalized: normalizeToken(match[0]),
  }));
}

export function hasValidTiming(segments: TimedSegment[], duration: number): boolean {
  if (!Array.isArray(segments) || !segments.length || segments.length > MAX_TIMED_TRANSCRIPT_ITEMS ||
    !Number.isFinite(duration) || duration <= 0) return false;
  let previousEnd = 0;
  for (const segment of segments) {
    if (!segment || !Number.isFinite(segment.start) || !Number.isFinite(segment.end) ||
      segment.start < previousEnd || segment.end <= segment.start || segment.end > duration + .2 ||
      typeof segment.text !== 'string' || !segment.text.trim()) return false;
    previousEnd = segment.end;
  }
  return true;
}

export function sequentiallyAlignTimedSpans(transcript: string, segments: TimedSegment[]): AlignedTimedSpan[] | null {
  const transcriptTokens = textTokens(transcript);
  if (!transcriptTokens.length || !segments.length) return null;
  const aligned: AlignedTimedSpan[] = [];
  let tokenIndex = 0;
  for (const segment of segments) {
    const providerTokens = textTokens(segment.text);
    if (!providerTokens.length || tokenIndex + providerTokens.length > transcriptTokens.length) return null;
    for (let index = 0; index < providerTokens.length; index++) {
      if (providerTokens[index].normalized !== transcriptTokens[tokenIndex + index].normalized) return null;
    }
    const first = transcriptTokens[tokenIndex];
    const last = transcriptTokens[tokenIndex + providerTokens.length - 1];
    aligned.push({ ...segment, from: first.from, to: last.to, tokenCount: providerTokens.length });
    tokenIndex += providerTokens.length;
  }
  return tokenIndex === transcriptTokens.length ? aligned : null;
}

export function groupAlignedTiming(
  transcript: string,
  spans: AlignedTimedSpan[],
  granularity: 'word' | 'segment',
): TimedTranscriptGroup[] {
  if (!spans.length) return [];
  if (granularity === 'segment') return spans.map((span, index) => ({
    start: span.start,
    end: span.end,
    from: span.from,
    to: spans[index + 1]?.from ?? transcript.length,
    spanStart: index,
    spanEnd: index + 1,
  }));

  const groups: TimedTranscriptGroup[] = [];
  let spanStart = 0;
  for (let index = 0; index < spans.length; index++) {
    const next = spans[index + 1];
    const between = transcript.slice(spans[index].to, next?.from ?? transcript.length);
    if (next && !/[.!?。！？]/u.test(between) && !/\n\s*\n/u.test(between)) continue;
    groups.push({
      start: spans[spanStart].start,
      end: spans[index].end,
      from: spans[spanStart].from,
      to: next?.from ?? transcript.length,
      spanStart,
      spanEnd: index + 1,
    });
    spanStart = index + 1;
  }
  return groups;
}

export function alignTranscriptTiming(
  transcript: string,
  segments: TimedSegment[],
  duration: number,
): TimedTranscriptAlignment | null {
  if (!hasValidTiming(segments, duration)) return null;
  const spans = sequentiallyAlignTimedSpans(transcript, segments);
  if (!spans) return null;
  // A lone provider span is indistinguishable from historical segment timing.
  const granularity = spans.length > 1 && spans.every(span => span.tokenCount === 1) ? 'word' : 'segment';
  return { granularity, spans, groups: groupAlignedTiming(transcript, spans, granularity) };
}

export function activeTimedGroupIndex(groups: TimedTranscriptGroup[], currentTime: number): number {
  if (!Number.isFinite(currentTime) || currentTime < 0) return -1;
  return groups.findIndex(group => currentTime >= group.start && currentTime < group.end);
}

export function evidenceRanges(quote: string, segments: TimedSegment[], duration: number): Array<{ start: number; end: number }> {
  if (!quote.trim() || !hasValidTiming(segments, duration)) return [];
  const needle = textTokens(quote).map(token => token.normalized);
  if (!needle.length) return [];
  const words = segments.flatMap((segment, segmentIndex) =>
    textTokens(segment.text).map(token => ({ normalized: token.normalized, segmentIndex })),
  );
  const result: Array<{ start: number; end: number }> = [];
  for (let index = 0; index + needle.length <= words.length; index++) {
    if (!needle.every((word, offset) => word === words[index + offset].normalized)) continue;
    result.push({
      start: segments[words[index].segmentIndex].start,
      end: segments[words[index + needle.length - 1].segmentIndex].end,
    });
  }
  return result;
}

export function audioOverview(samples: Float32Array, sampleRate: number, thresholdRms = 0.015) {
  if (!Number.isFinite(sampleRate) || sampleRate <= 0) throw new RangeError('Invalid sample rate');
  if (!Number.isFinite(thresholdRms) || thresholdRms < 0.008 || thresholdRms > 0.05) throw new RangeError('Invalid pause threshold');
  const peaks = Array.from({ length: 80 }, (_, bin) => {
    const from = Math.floor(bin * samples.length / 80), to = Math.floor((bin + 1) * samples.length / 80);
    let peak = 0;
    for (let index = from; index < to; index++) peak = Math.max(peak, Math.abs(samples[index]));
    return Math.min(1, peak);
  });
  const block = Math.max(1, Math.round(sampleRate * .02));
  const pauses: Array<{ start: number; end: number }> = [];
  let spoken = false, quietStart: number | null = null;
  for (let offset = 0; offset < samples.length; offset += block) {
    const end = Math.min(samples.length, offset + block);
    let energy = 0;
    for (let index = offset; index < end; index++) energy += samples[index] ** 2;
    if (Math.sqrt(energy / (end - offset)) >= thresholdRms) {
      if (spoken && quietStart !== null && (offset - quietStart) / sampleRate >= .5) pauses.push({ start: quietStart / sampleRate, end: offset / sampleRate });
      spoken = true;
      quietStart = null;
    } else if (spoken && quietStart === null) quietStart = offset;
  }
  return { peaks, pauses };
}
