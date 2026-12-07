import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';

const requireApi = createRequire(new URL('../artifacts/api-server/package.json', import.meta.url));
const { transform } = requireApi('esbuild');
const source = await readFile(new URL('../artifacts/speakup/src/lib/audio-metrics.ts', import.meta.url), 'utf8');
const { code } = await transform(source, { loader: 'ts', format: 'cjs' });
const module = { exports: {} };
new Function('module', 'exports', code)(module, module.exports);
const { measureAudio } = module.exports;
const sampleRate = 1000;
const fixedPauseDetection = { method: 'fixed-rms-v1', thresholdRms: 0.015 };
function audio(...segments) {
  return Float32Array.from(segments.flatMap(([seconds, amplitude]) => Array(Math.round(seconds * sampleRate)).fill(amplitude)));
}

test('continuous voiced recording contains no pauses', () => {
  assert.deepEqual(measureAudio(audio([2, 0.1]), sampleRate), { audioDuration: 2, speakingSeconds: 2, pauseCount: 0, longestPause: 0, pauseDetection: fixedPauseDetection, prosody: { method: 'yin-contour-v1', pitchContour: [], monotoneRatio: 0, uptalkDetected: false, trailOffDetected: false, inflectionScore: 0 }, pauses: [] });
});

test('silence alone is not speech or a pause', () => {
  assert.deepEqual(measureAudio(audio([3, 0]), sampleRate), { audioDuration: 3, speakingSeconds: 0, pauseCount: 0, longestPause: 0, pauseDetection: fixedPauseDetection, prosody: { method: 'yin-contour-v1', pitchContour: [], monotoneRatio: 0, uptalkDetected: false, trailOffDetected: false, inflectionScore: 0 }, pauses: [] });
  assert.equal(measureAudio(audio([1, 0.01]), sampleRate).speakingSeconds, 0);
});

test('only internal gaps of at least half a second count', () => {
  const result = measureAudio(audio([1, 0], [1, 0.1], [0.5, 0], [1, 0.1], [0.3, 0], [1, 0.1], [1.2, 0], [1, 0.1], [2, 0]), sampleRate);
  assert.equal(result.audioDuration, 9);
  assert.equal(result.speakingSeconds, 4);
  assert.equal(result.pauseCount, 2);
  assert.equal(result.longestPause, 1.2);
  assert.deepEqual(result.pauseDetection, fixedPauseDetection);
  assert.ok(result.prosody);
  assert.equal(result.pauses.length, 2);
});

test('leading and trailing silence never inflate pauses', () => {
  assert.deepEqual(measureAudio(audio([2, 0], [0.8, 0.1], [3, 0]), sampleRate), { audioDuration: 5.8, speakingSeconds: 0.8, pauseCount: 0, longestPause: 0, pauseDetection: fixedPauseDetection, prosody: { method: 'yin-contour-v1', pitchContour: [], monotoneRatio: 0, uptalkDetected: false, trailOffDetected: false, inflectionScore: 0 }, pauses: [] });
});

test('empty input and partial blocks have finite durations', () => {
  assert.deepEqual(measureAudio(new Float32Array(), sampleRate), { audioDuration: 0, speakingSeconds: 0, pauseCount: 0, longestPause: 0, pauseDetection: fixedPauseDetection, prosody: { method: 'yin-contour-v1', pitchContour: [], monotoneRatio: 0, uptalkDetected: false, trailOffDetected: false, inflectionScore: 0 }, pauses: [] });
  assert.equal(measureAudio(new Float32Array(25).fill(0.1), sampleRate).speakingSeconds, 0.025);
  assert.throws(() => measureAudio(new Float32Array(), 0), RangeError);
});

test('calibrated threshold changes only energy-based delivery estimates and is returned', () => {
  const samples = sine(2, 200, 0.03);
  const standard = measureAudio(samples, 8000);
  const calibrated = measureAudio(samples, 8000, { method: 'ambient-rms-p90-2s-v1', thresholdRms: 0.05 });
  assert.equal(standard.speakingSeconds, 2);
  assert.equal(calibrated.speakingSeconds, 0);
  assert.deepEqual(calibrated.pauseDetection, { method: 'ambient-rms-p90-2s-v1', thresholdRms: 0.05 });
  assert.deepEqual(calibrated.pitch, standard.pitch, 'pause threshold must not change pitch eligibility');
});

function sine(seconds, hz, amplitude = 0.2, rate = 8000, phaseOffset = 0) {
  return Float32Array.from({ length: Math.round(seconds * rate) }, (_, index) => amplitude * Math.sin(2 * Math.PI * hz * index / rate + phaseOffset));
}

test('synthetic voiced audio produces bounded pitch and stability estimates with provenance', () => {
  const metrics = measureAudio(sine(2, 200), 8000);
  assert.ok(metrics.pitch);
  assert.equal(metrics.pitch.method, 'yin-frame-v1');
  assert.equal(metrics.pitch.sourceSampleRate, 8000);
  assert.ok(metrics.pitch.sampleCount >= 8 && metrics.pitch.sampleCount <= 1200);
  assert.ok(Math.abs(metrics.pitch.medianHz - 200) < 1);
  assert.ok(metrics.pitch.rangeHz < 1);
  assert.ok(metrics.pitch.variationSemitones < 0.1);
  assert.ok(metrics.vocalStability);
  assert.equal(metrics.vocalStability.method, 'adjacent-voiced-frames-v1');
  assert.ok(metrics.vocalStability.estimatedJitterPercent < 0.2);
  assert.ok(metrics.vocalStability.estimatedShimmerPercent < 0.2);
});

test('robust pitch range follows mixed synthetic tones and silence never fabricates pitch', () => {
  const first = sine(2, 160);
  const second = sine(2, 240, 0.2, 8000, Math.PI / 3);
  const mixed = new Float32Array(first.length + second.length);
  mixed.set(first);
  mixed.set(second, first.length);
  const metrics = measureAudio(mixed, 8000);
  assert.ok(metrics.pitch.lowHz > 158 && metrics.pitch.lowHz < 162);
  assert.ok(metrics.pitch.highHz > 238 && metrics.pitch.highHz < 242);
  assert.ok(metrics.pitch.rangeHz > 75);
  assert.ok(metrics.pitch.variationSemitones > 2);
  assert.equal(measureAudio(new Float32Array(8000), 8000).pitch, undefined);
});

test('ten-minute pitch work stays capped to a bounded frame sample', () => {
  const metrics = measureAudio(sine(10 * 60, 180, 0.08), 8000);
  assert.equal(metrics.audioDuration, 600);
  assert.ok(metrics.pitch);
  assert.equal(metrics.pitch.sampleCount, 1200);
  assert.ok(metrics.pitch.analyzedSeconds <= 60);
});
