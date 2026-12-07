export const BODY_LANGUAGE_METHOD = 'mediapipe-pose-hand-landmarker-v1' as const;

export interface BodyLandmark { x: number; y: number; z?: number; visibility?: number }

export interface BodyLanguageObservation {
  timestampMs: number;
  posePresent: boolean;
  leftHandPresent: boolean;
  rightHandPresent: boolean;
  leftHandOpen: boolean;
  rightHandOpen: boolean;
  armsCrossed: boolean;
  shoulderLevelDiff: number;
  torsoLean: number;
  faceCenter?: { x: number; y: number };
}

export interface BodyLanguageMetrics {
  method: typeof BODY_LANGUAGE_METHOD;
  sampleCount: number;
  poseSampleCount: number;
  leftHandSampleCount: number;
  rightHandSampleCount: number;
  openHandPercent: number;
  fidgetingPercent: number;
  armsCrossedPercent: number;
  slouchingPercent: number;
  shoulderRockingPercent: number;
  analyzedDurationSeconds: number;
}

export interface BodyLanguageCue {
  kind: 'arms-crossed' | 'fidgeting' | 'slouching' | 'leaning' | null;
  message: string;
}

const BODY_LANGUAGE_CUE_DELAY_MS = 5_000;
const MAX_SAMPLE_GAP_MS = 1_000;
const MAX_SAMPLES = 18000;
const MAX_ANALYZED_SECONDS = 1800;

const round = (value: number) => Math.round(value * 100) / 100;
const percent = (hits: number, total: number) => total ? round(Math.min(100, Math.max(0, (hits / total) * 100))) : 0;

// MediaPipe Pose landmark indices
const POSE = {
  NOSE: 0,
  LEFT_SHOULDER: 11,
  RIGHT_SHOULDER: 12,
  LEFT_ELBOW: 13,
  RIGHT_ELBOW: 14,
  LEFT_WRIST: 15,
  RIGHT_WRIST: 16,
  LEFT_HIP: 23,
  RIGHT_HIP: 24,
} as const;

function distance(a: BodyLandmark, b: BodyLandmark): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function isVisible(lm: BodyLandmark | undefined, threshold = 0.5): boolean {
  return Boolean(lm && (lm.visibility ?? 1) >= threshold);
}

export function observeBodyLanguage(
  poseLandmarks: BodyLandmark[] | undefined,
  leftHandLandmarks: BodyLandmark[] | undefined,
  rightHandLandmarks: BodyLandmark[] | undefined,
): BodyLanguageObservation {
  const now = Date.now();

  const nose = poseLandmarks?.[POSE.NOSE];
  const leftShoulder = poseLandmarks?.[POSE.LEFT_SHOULDER];
  const rightShoulder = poseLandmarks?.[POSE.RIGHT_SHOULDER];
  const leftWrist = poseLandmarks?.[POSE.LEFT_WRIST];
  const rightWrist = poseLandmarks?.[POSE.RIGHT_WRIST];
  const leftHip = poseLandmarks?.[POSE.LEFT_HIP];
  const rightHip = poseLandmarks?.[POSE.RIGHT_HIP];

  const posePresent = isVisible(nose) && isVisible(leftShoulder) && isVisible(rightShoulder);

  const leftHandPresent = isVisible(leftHandLandmarks?.[0]);
  const rightHandPresent = isVisible(rightHandLandmarks?.[0]);

  // Open hand: fingertips spread from palm (index/middle/pinky far from wrist)
  const handOpen = (hand: BodyLandmark[] | undefined): boolean => {
    if (!hand || hand.length < 5) return false;
    const wrist = hand[0];
    const indexTip = hand[8];
    const middleTip = hand[12];
    const pinkyTip = hand[20];
    if (!wrist || !indexTip || !middleTip || !pinkyTip) return false;
    const spread = distance(wrist, indexTip) + distance(wrist, middleTip) + distance(wrist, pinkyTip);
    return spread > 0.3;
  };

  const leftHandOpen = handOpen(leftHandLandmarks);
  const rightHandOpen = handOpen(rightHandLandmarks);

  // Arms crossed: left wrist near right shoulder or right wrist near left shoulder
  let armsCrossed = false;
  if (leftWrist && rightShoulder && rightWrist && leftShoulder) {
    const lwToRs = distance(leftWrist, rightShoulder);
    const rwToLs = distance(rightWrist, leftShoulder);
    armsCrossed = lwToRs < 0.15 || rwToLs < 0.15;
  }

  // Shoulder level difference (leaning sideways)
  let shoulderLevelDiff = 0;
  if (leftShoulder && rightShoulder) {
    shoulderLevelDiff = Math.abs(leftShoulder.y - rightShoulder.y);
  }

  // Torso lean: nose offset from shoulder-hip midpoint
  let torsoLean = 0;
  if (nose && leftShoulder && rightShoulder && leftHip && rightHip) {
    const shoulderMidX = (leftShoulder.x + rightShoulder.x) / 2;
    const hipMidX = (leftHip.x + rightHip.x) / 2;
    const bodyMidX = (shoulderMidX + hipMidX) / 2;
    torsoLean = Math.abs(nose.x - bodyMidX);
  }

  const faceCenter = nose ? { x: nose.x, y: nose.y } : undefined;

  return {
    timestampMs: now,
    posePresent,
    leftHandPresent,
    rightHandPresent,
    leftHandOpen,
    rightHandOpen,
    armsCrossed,
    shoulderLevelDiff,
    torsoLean,
    faceCenter,
  };
}

export class BodyLanguageCueTracker {
  private armsCrossedStartedAt: number | undefined;
  private fidgetingStartedAt: number | undefined;
  private slouchingStartedAt: number | undefined;
  private leaningStartedAt: number | undefined;
  private previousTimestamp: number | undefined;
  private previousShoulderDiff: number | undefined;
  private shoulderDiffSamples: number[] = [];

  constructor(private readonly delayMs = BODY_LANGUAGE_CUE_DELAY_MS) {}

  update(observation: BodyLanguageObservation): BodyLanguageCue {
    const { timestampMs } = observation;
    if (!Number.isFinite(timestampMs)) {
      this.reset();
      return { kind: null, message: '' };
    }

    if (
      this.previousTimestamp !== undefined &&
      (timestampMs < this.previousTimestamp || timestampMs - this.previousTimestamp > MAX_SAMPLE_GAP_MS)
    ) {
      this.reset();
    }
    this.previousTimestamp = timestampMs;

    // Arms crossed
    if (observation.armsCrossed) {
      this.armsCrossedStartedAt ??= timestampMs;
    } else {
      this.armsCrossedStartedAt = undefined;
    }
    if (this.armsCrossedStartedAt && timestampMs - this.armsCrossedStartedAt >= this.delayMs) {
      return { kind: 'arms-crossed', message: 'Try opening your arms to appear more open and confident.' };
    }

    // Fidgeting: hands near face or moving frequently (hand present but not open)
    if ((observation.leftHandPresent || observation.rightHandPresent) &&
      !(observation.leftHandOpen || observation.rightHandOpen)) {
      this.fidgetingStartedAt ??= timestampMs;
    } else {
      this.fidgetingStartedAt = undefined;
    }
    if (this.fidgetingStartedAt && timestampMs - this.fidgetingStartedAt >= this.delayMs) {
      return { kind: 'fidgeting', message: 'Try resting your hands to reduce fidgeting.' };
    }

    // Slouching: high torso lean
    if (observation.torsoLean > 0.08) {
      this.slouchingStartedAt ??= timestampMs;
    } else {
      this.slouchingStartedAt = undefined;
    }
    if (this.slouchingStartedAt && timestampMs - this.slouchingStartedAt >= this.delayMs) {
      return { kind: 'slouching', message: 'Sit up straight to project confidence.' };
    }

    // Leaning: shoulder level difference
    if (observation.shoulderLevelDiff > 0.04) {
      this.leaningStartedAt ??= timestampMs;
    } else {
      this.leaningStartedAt = undefined;
    }
    if (this.leaningStartedAt && timestampMs - this.leaningStartedAt >= this.delayMs) {
      return { kind: 'leaning', message: 'Keep your shoulders level. Avoid leaning to one side.' };
    }

    return { kind: null, message: '' };
  }

  reset() {
    this.armsCrossedStartedAt = undefined;
    this.fidgetingStartedAt = undefined;
    this.slouchingStartedAt = undefined;
    this.leaningStartedAt = undefined;
    this.previousTimestamp = undefined;
    this.previousShoulderDiff = undefined;
    this.shoulderDiffSamples = [];
  }
}

export class BodyLanguageAccumulator {
  private sampleCount = 0;
  private poseSampleCount = 0;
  private leftHandSampleCount = 0;
  private rightHandSampleCount = 0;
  private openHandHits = 0;
  private fidgetingHits = 0;
  private armsCrossedHits = 0;
  private slouchingHits = 0;
  private shoulderRockingHits = 0;
  private analyzedDurationSeconds = 0;
  private previousTimestamp: number | undefined;
  private previousShoulderDiff: number | undefined;
  private previousTorsoLean: number | undefined;

  add(observation: BodyLanguageObservation): void {
    if (this.sampleCount >= MAX_SAMPLES) return;
    if (!Number.isFinite(observation.timestampMs)) return;
    if (this.previousTimestamp === undefined) {
      this.analyzedDurationSeconds += 0.1;
    } else {
      this.analyzedDurationSeconds += Math.max(0, Math.min(0.25, (observation.timestampMs - this.previousTimestamp) / 1000));
    }
    this.previousTimestamp = observation.timestampMs;
    this.sampleCount++;

    if (!observation.posePresent) return;
    this.poseSampleCount++;

    if (observation.leftHandPresent) this.leftHandSampleCount++;
    if (observation.rightHandPresent) this.rightHandSampleCount++;

    if (observation.leftHandOpen || observation.rightHandOpen) this.openHandHits++;

    if ((observation.leftHandPresent || observation.rightHandPresent) &&
      !(observation.leftHandOpen || observation.rightHandOpen)) {
      this.fidgetingHits++;
    }

    if (observation.armsCrossed) this.armsCrossedHits++;

    if (observation.torsoLean > 0.08) this.slouchingHits++;

    // Shoulder rocking: significant change in shoulder level diff between frames
    if (observation.shoulderLevelDiff > 0 && this.previousShoulderDiff !== undefined) {
      const change = Math.abs(observation.shoulderLevelDiff - this.previousShoulderDiff);
      if (change > 0.02) this.shoulderRockingHits++;
    }
    this.previousShoulderDiff = observation.shoulderLevelDiff;

    if (observation.torsoLean > 0 && this.previousTorsoLean !== undefined) {
      const change = Math.abs(observation.torsoLean - this.previousTorsoLean);
      if (change > 0.02) this.shoulderRockingHits++;
    }
    this.previousTorsoLean = observation.torsoLean;
  }

  pause() {
    this.previousTimestamp = undefined;
  }

  snapshot(): BodyLanguageMetrics | undefined {
    if (!this.sampleCount) return undefined;
    return {
      method: BODY_LANGUAGE_METHOD,
      sampleCount: this.sampleCount,
      poseSampleCount: this.poseSampleCount,
      leftHandSampleCount: this.leftHandSampleCount,
      rightHandSampleCount: this.rightHandSampleCount,
      openHandPercent: percent(this.openHandHits, this.poseSampleCount),
      fidgetingPercent: percent(this.fidgetingHits, this.poseSampleCount),
      armsCrossedPercent: percent(this.armsCrossedHits, this.poseSampleCount),
      slouchingPercent: percent(this.slouchingHits, this.poseSampleCount),
      shoulderRockingPercent: percent(this.shoulderRockingHits, Math.max(1, this.poseSampleCount - 1)),
      analyzedDurationSeconds: round(Math.min(MAX_ANALYZED_SECONDS, this.analyzedDurationSeconds)),
    };
  }
}
