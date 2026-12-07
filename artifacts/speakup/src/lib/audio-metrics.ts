export interface DeliveryMetrics {
  audioDuration: number;
  speakingSeconds: number;
  pauseCount: number;
  longestPause: number;
  pauseDetection?: PauseDetectionProvenance;
  pitch?: PitchMetrics;
  vocalStability?: VocalStabilityMetrics;
  prosody?: ProsodyMetrics;
  pauses?: RawPause[];
}

export type PauseDetectionProvenance =
  | { method: 'ambient-rms-p90-2s-v1'; thresholdRms: number }
  | { method: 'fixed-rms-v1'; thresholdRms: 0.015 };

export interface PitchMetrics {
  method: 'yin-frame-v1';
  sourceSampleRate: number;
  sampleCount: number;
  analyzedSeconds: number;
  medianHz: number;
  lowHz: number;
  highHz: number;
  rangeHz: number;
  variationSemitones: number;
}

export interface VocalStabilityMetrics {
  method: 'adjacent-voiced-frames-v1';
  sampleCount: number;
  estimatedJitterPercent: number;
  estimatedShimmerPercent: number;
}

export interface PitchContourPoint {
  time: number;
  hz: number;
}

export interface ProsodyMetrics {
  method: 'yin-contour-v1';
  pitchContour: PitchContourPoint[];
  monotoneRatio: number;
  uptalkDetected: boolean;
  trailOffDetected: boolean;
  inflectionScore: number;
}

export interface PauseEvent {
  start: number;
  end: number;
  duration: number;
  kind: 'intentional' | 'hesitant';
  beforeText: string;
  afterText: string;
}

export type RawPause = { start: number; end: number };

const FRAME_SECONDS = 0.05;
const HOP_SECONDS = 0.025;
const ANALYSIS_SAMPLE_RATE = 8000;
const MAX_PITCH_FRAMES = 1200;
const BURST_COUNT = 20;
const MIN_PITCH_SAMPLES = 8;
const MIN_STABILITY_SAMPLES = 8;

type PitchFrame = { frameIndex: number; hz: number; rms: number; clarity: number };

function round(value: number, digits = 3) {
  const scale = 10 ** digits;
  return Math.round(value * scale) / scale;
}

function percentile(sorted: number[], fraction: number) {
  const position = (sorted.length - 1) * fraction;
  const lower = Math.floor(position);
  const upper = Math.ceil(position);
  if (lower === upper) return sorted[lower];
  return sorted[lower] + (sorted[upper] - sorted[lower]) * (position - lower);
}

function trimmedMean(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  const trim = sorted.length >= 20 ? Math.floor(sorted.length * 0.1) : 0;
  const kept = sorted.slice(trim, sorted.length - trim || undefined);
  return kept.reduce((total, value) => total + value, 0) / kept.length;
}

function selectedFrameIndices(totalFrames: number) {
  if (totalFrames <= MAX_PITCH_FRAMES) return Array.from({ length: totalFrames }, (_, index) => index);
  const framesPerBurst = Math.floor(MAX_PITCH_FRAMES / BURST_COUNT);
  const lastStart = totalFrames - framesPerBurst;
  const indices: number[] = [];
  for (let burst = 0; burst < BURST_COUNT; burst++) {
    const start = Math.round(lastStart * burst / (BURST_COUNT - 1));
    for (let offset = 0; offset < framesPerBurst; offset++) indices.push(start + offset);
  }
  return indices;
}

function estimatePitch(samples: Float32Array, sampleRate: number, frameIndex: number): PitchFrame | null {
  const analysisRate = Math.min(ANALYSIS_SAMPLE_RATE, sampleRate);
  const frameLength = Math.max(32, Math.round(analysisRate * FRAME_SECONDS));
  const sourceStart = Math.round(frameIndex * HOP_SECONDS * sampleRate);
  const sourceStep = sampleRate / analysisRate;
  const frame = new Float32Array(frameLength);
  let mean = 0;

  for (let index = 0; index < frameLength; index++) {
    const position = sourceStart + index * sourceStep;
    const lower = Math.floor(position);
    const fraction = position - lower;
    const value = samples[lower] * (1 - fraction) + (samples[Math.min(samples.length - 1, lower + 1)] || 0) * fraction;
    frame[index] = value;
    mean += value;
  }
  mean /= frameLength;
  let energy = 0;
  for (let index = 0; index < frameLength; index++) {
    frame[index] -= mean;
    energy += frame[index] * frame[index];
  }
  const rms = Math.sqrt(energy / frameLength);
  if (rms < 0.01) return null;

  const minLag = Math.max(2, Math.floor(analysisRate / Math.min(400, analysisRate / 4)));
  const maxLag = Math.min(frameLength - 3, Math.ceil(analysisRate / 65));
  if (maxLag <= minLag) return null;
  const comparisonLength = frameLength - maxLag;
  const difference = new Float64Array(maxLag + 1);
  const normalized = new Float64Array(maxLag + 1);
  let cumulative = 0;
  normalized[0] = 1;
  for (let lag = 1; lag <= maxLag; lag++) {
    let sum = 0;
    for (let index = 0; index < comparisonLength; index++) {
      const delta = frame[index] - frame[index + lag];
      sum += delta * delta;
    }
    difference[lag] = sum;
    cumulative += sum;
    normalized[lag] = cumulative > 0 ? sum * lag / cumulative : 1;
  }

  let candidate = -1;
  for (let lag = minLag; lag <= maxLag; lag++) {
    if (normalized[lag] >= 0.15) continue;
    candidate = lag;
    while (candidate < maxLag && normalized[candidate + 1] < normalized[candidate]) candidate++;
    break;
  }
  if (candidate < 0) {
    let best = minLag;
    for (let lag = minLag + 1; lag <= maxLag; lag++) if (normalized[lag] < normalized[best]) best = lag;
    if (normalized[best] > 0.3) return null;
    candidate = best;
  }

  const left = normalized[Math.max(minLag, candidate - 1)];
  const center = normalized[candidate];
  const right = normalized[Math.min(maxLag, candidate + 1)];
  const divisor = left - 2 * center + right;
  const adjustedLag = Math.max(minLag, Math.min(maxLag, candidate + (divisor ? 0.5 * (left - right) / divisor : 0)));
  const hz = analysisRate / adjustedLag;
  if (!Number.isFinite(hz) || hz < 65 || hz > 400) return null;
  return { frameIndex, hz, rms, clarity: 1 - center };
}

function measurePitch(samples: Float32Array, sampleRate: number): Pick<DeliveryMetrics, 'pitch' | 'vocalStability'> {
  const sourceFrameLength = Math.max(1, Math.round(sampleRate * FRAME_SECONDS));
  const hopLength = Math.max(1, Math.round(sampleRate * HOP_SECONDS));
  const totalFrames = samples.length < sourceFrameLength ? 0 : Math.floor((samples.length - sourceFrameLength) / hopLength) + 1;
  const frames = selectedFrameIndices(totalFrames)
    .map(frameIndex => estimatePitch(samples, sampleRate, frameIndex))
    .filter((frame): frame is PitchFrame => frame !== null && frame.clarity >= 0.7);
  if (frames.length < MIN_PITCH_SAMPLES) return {};

  const frequencies = frames.map(frame => frame.hz).sort((a, b) => a - b);
  const medianHz = percentile(frequencies, 0.5);
  const lowHz = percentile(frequencies, 0.1);
  const highHz = percentile(frequencies, 0.9);
  const boundedFrequencies = frequencies.filter(value => value >= lowHz && value <= highHz);
  const semitoneOffsets = boundedFrequencies.map(value => 12 * Math.log2(value / medianHz));
  const variationSemitones = Math.sqrt(semitoneOffsets.reduce((total, value) => total + value * value, 0) / semitoneOffsets.length);
  const pitch: PitchMetrics = {
    method: 'yin-frame-v1',
    sourceSampleRate: round(sampleRate, 0),
    sampleCount: frames.length,
    analyzedSeconds: round(frames.length * FRAME_SECONDS),
    medianHz: round(medianHz, 2),
    lowHz: round(lowHz, 2),
    highHz: round(highHz, 2),
    rangeHz: round(Math.max(0, highHz - lowHz), 2),
    variationSemitones: round(variationSemitones, 2),
  };

  const jitter: number[] = [];
  const shimmer: number[] = [];
  for (let index = 1; index < frames.length; index++) {
    const previous = frames[index - 1];
    const current = frames[index];
    if (current.frameIndex !== previous.frameIndex + 1 || Math.min(current.clarity, previous.clarity) < 0.8) continue;
    const ratio = current.hz / previous.hz;
    if (ratio < 0.8 || ratio > 1.25) continue;
    const previousPeriod = 1 / previous.hz;
    const currentPeriod = 1 / current.hz;
    jitter.push(Math.abs(currentPeriod - previousPeriod) / ((currentPeriod + previousPeriod) / 2) * 100);
    shimmer.push(Math.abs(current.rms - previous.rms) / ((current.rms + previous.rms) / 2) * 100);
  }
  if (jitter.length < MIN_STABILITY_SAMPLES) return { pitch };
  return {
    pitch,
    vocalStability: {
      method: 'adjacent-voiced-frames-v1',
      sampleCount: jitter.length,
      estimatedJitterPercent: round(Math.min(100, trimmedMean(jitter)), 2),
      estimatedShimmerPercent: round(Math.min(100, trimmedMean(shimmer)), 2),
    },
  };
}

export function detectPitchFrames(
  samples: Float32Array,
  sampleRate: number,
): PitchFrame[] {
  const sourceFrameLength = Math.max(1, Math.round(sampleRate * FRAME_SECONDS));
  const hopLength = Math.max(1, Math.round(sampleRate * HOP_SECONDS));
  const totalFrames =
    samples.length < sourceFrameLength
      ? 0
      : Math.floor((samples.length - sourceFrameLength) / hopLength) + 1;
  return selectedFrameIndices(totalFrames)
    .map((frameIndex) => estimatePitch(samples, sampleRate, frameIndex))
    .filter((frame): frame is PitchFrame => frame !== null && frame.clarity >= 0.7);
}

/**
 * Analyze pitch contour for prosody: monotone ratio, uptalk, trail-off,
 * and inflection score. Runs purely client-side on decoded PCM samples.
 */
export function analyzeProsody(
  samples: Float32Array,
  sampleRate: number,
): ProsodyMetrics {
  const frames = detectPitchFrames(samples, sampleRate);
  const contour: PitchContourPoint[] = frames.map((f) => ({
    time: round((f.frameIndex * HOP_SECONDS * sampleRate) / sampleRate, 3),
    hz: f.hz,
  }));

  if (contour.length < MIN_PITCH_SAMPLES) {
    return {
      method: 'yin-contour-v1',
      pitchContour: [],
      monotoneRatio: 0,
      uptalkDetected: false,
      trailOffDetected: false,
      inflectionScore: 0,
    };
  }

  const frequencies = contour.map((c) => c.hz).sort((a, b) => a - b);
  const medianHz = percentile(frequencies, 0.5);
  const oneSemitone = medianHz * (2 ** (1 / 12));
  const belowOneSemitone = medianHz / (2 ** (1 / 12));
  const monotoneCount = contour.filter(
    (c) => c.hz >= belowOneSemitone && c.hz <= oneSemitone,
  ).length;
  const monotoneRatio = round(monotoneCount / contour.length, 3);

  // Uptalk: rising contour at the end of voiced regions (last 20% rises >2 semitones)
  const lastQuarter = contour.slice(Math.floor(contour.length * 0.8));
  const uptalkCount = lastQuarter.filter((c, i, arr) => {
    if (i === 0) return false;
    return c.hz > arr[i - 1].hz * (2 ** (2 / 12));
  }).length;
  const uptalkDetected = uptalkCount / Math.max(1, lastQuarter.length) > 0.3;

  // Trail-off: amplitude + pitch decay in the last voiced frames
  const lastFrames = frames.slice(-Math.max(5, Math.floor(frames.length * 0.2)));
  const trailOffFrames = lastFrames.filter(
    (f, i, arr) => i > 0 && f.hz < arr[i - 1].hz * 0.95 && f.rms < arr[i - 1].rms * 0.8,
  ).length;
  const trailOffDetected = trailOffFrames / Math.max(1, lastFrames.length) > 0.4;

  // Inflection score: variance of semitone offsets from median
  const semitoneOffsets = contour.map((c) => 12 * Math.log2(c.hz / medianHz));
  const meanOffset =
    semitoneOffsets.reduce((a, b) => a + b, 0) / semitoneOffsets.length;
  const variance =
    semitoneOffsets.reduce((a, b) => a + (b - meanOffset) ** 2, 0) /
    semitoneOffsets.length;
  const inflectionScore = round(Math.sqrt(variance), 2);

  return {
    method: 'yin-contour-v1',
    pitchContour: contour,
    monotoneRatio,
    uptalkDetected,
    trailOffDetected,
    inflectionScore,
  };
}

/**
 * Classify pauses as intentional (after sentence boundaries) or hesitant
 * (mid-clause or followed by filler). Requires transcript text for context.
 */
export function classifyPauses(
  pauseTimes: { start: number; end: number }[],
  transcript: string,
  fillerWords: string[] = [],
): PauseEvent[] {
  const sentences = transcript.split(/[.!?]+/).filter(Boolean);
  const sentenceEndTimes: number[] = [];
  let cursor = 0;
  for (const s of sentences) {
    cursor += s.trim().length + 1;
    sentenceEndTimes.push(cursor);
  }

  const fillerSet = new Set(fillerWords.map((w) => w.toLowerCase()));
  return pauseTimes.map(({ start, end }) => {
    const duration = end - start;
    const beforeText = transcript
      .slice(Math.max(0, start - 100), start)
      .trim()
      .slice(-50);
    const afterText = transcript.slice(end, end + 100).trim().slice(0, 50);

    const isIntentional =
      sentenceEndTimes.some((t) => Math.abs(t - start) <= 50) ||
      /[.!?]\s*$/.test(beforeText) ||
      /^\s*[A-Z]/.test(afterText);

    const firstAfterWord = afterText
      .split(/\s+/)
      .find((w) => w.length > 0)
      ?.toLowerCase()
      .replace(/[.,!?;:"'()\[\]]/g, "");
    const isHesitant =
      !isIntentional ||
      (firstAfterWord && fillerSet.has(firstAfterWord));

    return {
      start: round(start, 2),
      end: round(end, 2),
      duration: round(duration, 2),
      kind: isIntentional && !isHesitant ? 'intentional' : 'hesitant',
      beforeText,
      afterText,
    };
  });
}

/** Estimate voiced time and internal pauses from 20 ms audio energy blocks. */
export function measureAudio(
  samples: Float32Array,
  sampleRate: number,
  pauseDetection: PauseDetectionProvenance = { method: 'fixed-rms-v1', thresholdRms: 0.015 },
): DeliveryMetrics {
  if (!Number.isFinite(sampleRate) || sampleRate <= 0) throw new RangeError('Invalid sample rate');
  const blockSize = Math.max(1, Math.round(sampleRate * 0.02));
  let speakingSamples = 0;
  let silentSamples = 0;
  let hasSpeech = false;
  let pauseCount = 0;
  let longestPause = 0;
  const pauseTimes: RawPause[] = [];
  let pauseStart = 0;

  for (let offset = 0; offset < samples.length; offset += blockSize) {
    const end = Math.min(offset + blockSize, samples.length);
    let energy = 0;
    for (let index = offset; index < end; index++) energy += samples[index] ** 2;
    const rms = Math.sqrt(energy / (end - offset));
    if (rms >= pauseDetection.thresholdRms) {
      pauseStart = 0;
      if (hasSpeech && silentSamples / sampleRate >= 0.5) {
        pauseCount++;
        longestPause = Math.max(longestPause, silentSamples / sampleRate);
        pauseTimes.push({
          start: round(pauseStart / sampleRate, 2),
          end: round(offset / sampleRate, 2),
        });
      }
      hasSpeech = true;
      silentSamples = 0;
      speakingSamples += end - offset;
    } else if (hasSpeech) {
      if (pauseStart === 0) pauseStart = offset;
      silentSamples += end - offset;
    }
  }

  const prosody = analyzeProsody(samples, sampleRate);

  return {
    audioDuration: round(samples.length / sampleRate),
    speakingSeconds: round(speakingSamples / sampleRate),
    pauseCount,
    longestPause: round(longestPause),
    pauseDetection: { ...pauseDetection },
    ...measurePitch(samples, sampleRate),
    prosody,
    pauses: pauseTimes,
  };
}
