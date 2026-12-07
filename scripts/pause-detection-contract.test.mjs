import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { test } from 'node:test';

const requireApi = createRequire(new URL('../artifacts/api-server/package.json', import.meta.url));
const { transform } = requireApi('esbuild');
const source = await readFile(new URL('../artifacts/api-server/src/routes/sessions.ts', import.meta.url), 'utf8');
const { code } = await transform(source, { loader: 'ts', format: 'cjs' });
const module = { exports: {} };
const placeholders = { usersTable: {}, practiceSessionsTable: {}, userStatsTable: {}, userAchievementsTable: {}, insertPracticeSessionSchema: {} };
const modules = {
  express: requireApi('express'),
  '@workspace/db': { db: {}, ...placeholders },
  '../lib/ai': {},
  '../lib/logger': { logger: { error() {}, warn() {} } },
  'drizzle-orm': requireApi('drizzle-orm'),
  '../lib/rubrics': { RUBRIC_VERSION: 'test' },
  '../lib/report-pdf': {},
  '@workspace/api-zod': { AnalyzeSessionBody: {} },
  '../lib/session-maintenance': {},
  '../lib/storage': {},
  '../lib/ai-input': {},
};
new Function('module', 'exports', 'require', code)(module, module.exports, name => {
  if (name in modules) return modules[name];
  return requireApi(name);
});
const { hasConsistentClientMetrics, hasStrictClientMetricShape } = module.exports;

const baseMetrics = { audioDuration: 10, speakingSeconds: 8, pauseCount: 1, longestPause: 1 };
const input = pauseDetection => ({ audio: 'YWJj', duration: 10, deliveryMetrics: { ...baseMetrics, ...(pauseDetection ? { pauseDetection } : {}) } });

test('server accepts legacy and method-consistent pause provenance', () => {
  assert.equal(hasStrictClientMetricShape(input()), true);
  assert.equal(hasConsistentClientMetrics(input()), true);
  for (const provenance of [
    { method: 'fixed-rms-v1', thresholdRms: 0.015 },
    { method: 'ambient-rms-p90-2s-v1', thresholdRms: 0.008 },
    { method: 'ambient-rms-p90-2s-v1', thresholdRms: 0.05 },
  ]) {
    assert.equal(hasStrictClientMetricShape(input(provenance)), true);
    assert.equal(hasConsistentClientMetrics(input(provenance)), true);
  }
});

test('server rejects raw fields, mismatched methods, bounds, and non-quantized thresholds', () => {
  assert.equal(hasStrictClientMetricShape(input({ method: 'ambient-rms-p90-2s-v1', thresholdRms: 0.02, noiseFloorRms: 0.004 })), false);
  assert.equal(hasStrictClientMetricShape({ deliveryMetrics: { ...baseMetrics, ambientSamples: [0.1] } }), false);
  for (const provenance of [
    { method: 'fixed-rms-v1', thresholdRms: 0.014 },
    { method: 'ambient-rms-p90-2s-v1', thresholdRms: 0.007 },
    { method: 'ambient-rms-p90-2s-v1', thresholdRms: 0.0501 },
    { method: 'ambient-rms-p90-2s-v1', thresholdRms: 0.0105 },
    { method: 'invented', thresholdRms: 0.015 },
  ]) assert.equal(hasConsistentClientMetrics(input(provenance)), false, JSON.stringify(provenance));
});

test('delivery metrics remain outside the AI grading input', async () => {
  assert.match(source, /analyzeSpeechWithFallback\(\{[\s\S]*topic, category:[\s\S]*durationSeconds: duration,[\s\S]*\}\)/);
  const gradingCall = source.match(/analyzeSpeechWithFallback\(\{[\s\S]*?\n\s*\}\)/)?.[0] || '';
  assert.doesNotMatch(gradingCall, /deliveryMetrics|pauseDetection|thresholdRms/);
});
