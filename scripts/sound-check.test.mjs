import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { test } from 'node:test';

const requireApi = createRequire(new URL('../artifacts/api-server/package.json', import.meta.url));
const { transform } = requireApi('esbuild');
const source = await readFile(new URL('../artifacts/speakup/src/lib/sound-check.ts', import.meta.url), 'utf8');
const { code } = await transform(source, { loader: 'ts', format: 'cjs' });
const module = { exports: {} };
new Function('module', 'exports', code)(module, module.exports);
const { calibratedPauseDetection, runAmbientSoundCheck } = module.exports;

test('ambient p90 calibration is bounded, quantized, and falls back when undersampled', () => {
  assert.deepEqual(calibratedPauseDetection(Array(19).fill(0.01)), { method: 'fixed-rms-v1', thresholdRms: 0.015 });
  assert.deepEqual(calibratedPauseDetection([...Array(17).fill(0.004), ...Array(3).fill(0.01)]), { method: 'ambient-rms-p90-2s-v1', thresholdRms: 0.025 });
  assert.deepEqual(calibratedPauseDetection(Array(20).fill(0)), { method: 'ambient-rms-p90-2s-v1', thresholdRms: 0.008 });
  assert.deepEqual(calibratedPauseDetection(Array(20).fill(0.0046)), { method: 'ambient-rms-p90-2s-v1', thresholdRms: 0.012 });
  assert.deepEqual(calibratedPauseDetection(Array(20).fill(0.1)), { method: 'ambient-rms-p90-2s-v1', thresholdRms: 0.05 });
  assert.deepEqual(calibratedPauseDetection([...Array(19).fill(0.01), Number.NaN, -1, 2]), { method: 'fixed-rms-v1', thresholdRms: 0.015 });
});

function lifecycleFixture({ amplitude = 0.004, sampleFailure = false, mediaPromise } = {}) {
  const activeTimers = new Set();
  const events = [];
  const stream = { getTracks: () => [{ stop: () => events.push('track-stop') }] };
  const context = {
    state: 'running',
    createMediaStreamSource() {
      return { connect: () => events.push('source-connect'), disconnect: () => events.push('source-disconnect') };
    },
    createAnalyser() {
      return {
        fftSize: 0,
        getFloatTimeDomainData(frame) {
          if (sampleFailure) throw new Error('sample failed');
          frame.fill(amplitude);
        },
      };
    },
    async resume() { events.push('context-resume'); },
    async close() { context.state = 'closed'; events.push('context-close'); },
  };
  const runtime = {
    getUserMedia: async () => mediaPromise ? mediaPromise : stream,
    createAudioContext: () => context,
    setTimeout(callback, delayMs) {
      const handle = setTimeout(() => { activeTimers.delete(handle); callback(); }, delayMs);
      activeTimers.add(handle);
      return handle;
    },
    clearTimeout(handle) { activeTimers.delete(handle); clearTimeout(handle); },
  };
  return { activeTimers, context, events, runtime, stream };
}

test('successful and failed checks close every track, context, source, and timer', async () => {
  const success = lifecycleFixture();
  const result = await runAmbientSoundCheck(new AbortController().signal, success.runtime, { warmupMs: 1, sampleMs: 20, sampleIntervalMs: 1 });
  assert.deepEqual(result, { method: 'ambient-rms-p90-2s-v1', thresholdRms: 0.01 });
  assert.deepEqual(success.events, ['source-connect', 'source-disconnect', 'track-stop', 'context-close']);
  assert.equal(success.activeTimers.size, 0);

  const failure = lifecycleFixture({ sampleFailure: true });
  await assert.rejects(runAmbientSoundCheck(new AbortController().signal, failure.runtime, { warmupMs: 1, sampleMs: 20, sampleIntervalMs: 1 }), /sample failed/);
  assert.deepEqual(failure.events, ['source-connect', 'source-disconnect', 'track-stop', 'context-close']);
  assert.equal(failure.activeTimers.size, 0);
});

test('cancellation during permission or warm-up cannot leak late resources', async () => {
  let resolveMedia;
  const pendingMedia = new Promise(resolve => { resolveMedia = resolve; });
  const pending = lifecycleFixture({ mediaPromise: pendingMedia });
  const permissionController = new AbortController();
  const permissionAttempt = runAmbientSoundCheck(permissionController.signal, pending.runtime, { warmupMs: 1, sampleMs: 20, sampleIntervalMs: 1 });
  permissionController.abort();
  resolveMedia(pending.stream);
  await assert.rejects(permissionAttempt, { name: 'AbortError' });
  assert.deepEqual(pending.events, ['track-stop']);
  assert.equal(pending.activeTimers.size, 0);

  const warmup = lifecycleFixture();
  const warmupController = new AbortController();
  const warmupAttempt = runAmbientSoundCheck(warmupController.signal, warmup.runtime, { warmupMs: 1000, sampleMs: 20, sampleIntervalMs: 1 });
  await Promise.resolve();
  await Promise.resolve();
  warmupController.abort();
  await assert.rejects(warmupAttempt, { name: 'AbortError' });
  assert.deepEqual(warmup.events, ['source-connect', 'source-disconnect', 'track-stop', 'context-close']);
  assert.equal(warmup.activeTimers.size, 0);
});

test('recording source offers explicit local Sound Check and guards stale attempts and recovered audio', async () => {
  const [record, drafts] = await Promise.all([
    readFile(new URL('../artifacts/speakup/src/pages/Record.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../artifacts/speakup/src/lib/recording-drafts.ts', import.meta.url), 'utf8'),
  ]);
  assert.match(record, /else \{\s*setSoundCheckOpen\(true\)/);
  assert.match(record, />Start Sound Check</);
  assert.match(record, /No Sound Check audio, raw samples, or device identifiers are retained or uploaded/);
  assert.match(record, /soundCheckAttemptRef\.current !== attempt/);
  assert.match(record, /ownerRef\.current !== owner/);
  assert.match(record, /cancelSoundCheckAttempt\(\);[\s\S]*uploadAbortRef\.current\?\.abort/);
  assert.match(record, /draft\.pauseDetection \|\| draft\.metrics\?\.pauseDetection \|\| standardPauseDetection\(\)/);
  assert.match(record, /pauseDetection,\s*\.\.\.\(Number\.isInteger/);
  assert.match(drafts, /pauseDetection\?: PauseDetectionProvenance/);
  assert.doesNotMatch(drafts, /ambientSamples|ambientNoise|noiseFloor|deviceId/);
});
