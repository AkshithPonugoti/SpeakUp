import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';

const requireApi = createRequire(new URL('../artifacts/api-server/package.json', import.meta.url));
const { transform } = requireApi('esbuild');
const source = await readFile(new URL('../artifacts/speakup/src/lib/visual-presence.ts', import.meta.url), 'utf8');
const { code } = await transform(source, { loader: 'ts', format: 'cjs' });
const module = { exports: {} };
new Function('module', 'exports', code)(module, module.exports);
const { observeVisualPresence, VisualPresenceAccumulator, VisualPresenceCueTracker } = module.exports;

function centeredFace() {
  const points = Array.from({ length: 478 }, () => ({ x: 0.5, y: 0.45, z: 0 }));
  points[10] = { x: 0.5, y: 0.25, z: 0 };
  points[152] = { x: 0.5, y: 0.65, z: 0 };
  points[234] = { x: 0.3, y: 0.45, z: 0 };
  points[454] = { x: 0.7, y: 0.45, z: 0 };
  points[33] = { x: 0.39, y: 0.4, z: 0 };
  points[133] = { x: 0.47, y: 0.4, z: 0 };
  points[362] = { x: 0.53, y: 0.4, z: 0 };
  points[263] = { x: 0.61, y: 0.4, z: 0 };
  points[468] = { x: 0.43, y: 0.4, z: 0 };
  points[473] = { x: 0.57, y: 0.4, z: 0 };
  points[1] = { x: 0.5, y: 0.48, z: -0.03 };
  return points;
}

test('landmark observations label framing and camera gaze as estimates', () => {
  const observation = observeVisualPresence(centeredFace());
  assert.equal(observation.facePresent, true);
  assert.equal(observation.gazeEligible, true);
  assert.equal(observation.estimatedCameraGaze, true);
  assert.equal(observation.estimatedGoodFraming, true);

  const lookingAway = centeredFace();
  lookingAway[468] = { x: 0.39, y: 0.4, z: 0 };
  assert.equal(observeVisualPresence(lookingAway).estimatedCameraGaze, false);
  assert.equal(observeVisualPresence([]).facePresent, false);
});

test('accumulator retains only bounded aggregate counts, duration, and percentages', () => {
  const accumulator = new VisualPresenceAccumulator();
  assert.equal(accumulator.snapshot(), undefined);
  accumulator.add(observeVisualPresence(), 0);
  accumulator.add(observeVisualPresence(), 100);
  const face = observeVisualPresence(centeredFace());
  for (let index = 2; index < 10; index++) accumulator.add(face, index * 100);
  const metrics = accumulator.snapshot();
  assert.equal(metrics.method, 'mediapipe-face-landmarker-v1');
  assert.equal(metrics.sampleCount, 10);
  assert.equal(metrics.faceSampleCount, 8);
  assert.equal(metrics.gazeSampleCount, 8);
  assert.equal(metrics.stabilitySampleCount, 7);
  assert.equal(metrics.facePresencePercent, 80);
  assert.equal(metrics.estimatedCameraGazePercent, 100);
  assert.equal(metrics.estimatedFramingPercent, 100);
  assert.equal(metrics.estimatedHeadStabilityPercent, 100);
  assert.equal(metrics.analyzedDurationSeconds, 1);
  assert.deepEqual(Object.keys(metrics).sort(), ['analyzedDurationSeconds', 'estimatedCameraGazePercent', 'estimatedFramingPercent', 'estimatedHeadStabilityPercent', 'facePresencePercent', 'faceSampleCount', 'gazeSampleCount', 'method', 'sampleCount', 'stabilitySampleCount'].sort());
});

test('pause prevents gaps from becoming duration or head movement samples', () => {
  const accumulator = new VisualPresenceAccumulator();
  const face = observeVisualPresence(centeredFace());
  accumulator.add(face, 0);
  accumulator.pause();
  accumulator.add(face, 60_000);
  const metrics = accumulator.snapshot();
  assert.equal(metrics.analyzedDurationSeconds, 0.2);
  assert.equal(metrics.stabilitySampleCount, 0);
});

test('visual cue tracker requires five continuous seconds and clears on correction', () => {
  const tracker = new VisualPresenceCueTracker();
  const missingFace = { facePresent: false, gazeEligible: false, estimatedCameraGaze: false, estimatedGoodFraming: false };
  for (let timestamp = 0; timestamp < 5_000; timestamp += 1_000) assert.equal(tracker.update(missingFace, timestamp), null);
  assert.equal(tracker.update(missingFace, 5_000), 'recenter');

  const framedAndLooking = { facePresent: true, gazeEligible: true, estimatedCameraGaze: true, estimatedGoodFraming: true };
  assert.equal(tracker.update(framedAndLooking, 5_100), null);
  assert.equal(tracker.update(missingFace, 10_100), null, 'a sampling gap must not count as a continuous streak');
});

test('visual cue tracker prioritizes framing over eligible gaze-away coaching', () => {
  const tracker = new VisualPresenceCueTracker();
  const gazeAway = { facePresent: true, gazeEligible: true, estimatedCameraGaze: false, estimatedGoodFraming: true };
  for (let timestamp = 0; timestamp < 5_000; timestamp += 1_000) assert.equal(tracker.update(gazeAway, timestamp), null);
  assert.equal(tracker.update(gazeAway, 5_000), 'look-toward-lens');

  const offCenter = { ...gazeAway, estimatedGoodFraming: false };
  assert.equal(tracker.update(offCenter, 5_100), null);
  for (let timestamp = 6_100; timestamp < 10_100; timestamp += 1_000) assert.equal(tracker.update(offCenter, timestamp), null);
  assert.equal(tracker.update(offCenter, 10_100), 'recenter');

  tracker.reset();
  assert.equal(tracker.update(offCenter, 20_000), null);
});
