import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
const requireApi = createRequire(new URL('../artifacts/api-server/package.json', import.meta.url));
const { transform } = requireApi('esbuild');
const source = await readFile(new URL('../artifacts/api-server/src/lib/session-maintenance.ts', import.meta.url), 'utf8');
const { code } = await transform(source, { loader: 'ts', format: 'cjs' });
const module = { exports: {} };
new Function('require', 'module', 'exports', code)(name => name === './storage' ? { recordingsDirectory: '/private/uploads' } : requireApi(name), module, module.exports);
const { activeDailyStreak, getRecordingPath, nextDailyStreak, summarizeSessions } = module.exports;
test('recording cleanup rejects paths outside uploads', () => {
  for (const url of ['/uploads/../.env', '/uploads/../../file.wav', 'https://example.com/file.wav', '/uploads/sub/file.wav', '/uploads/file.exe']) {
    assert.equal(getRecordingPath(url), null);
  }
  assert.ok(getRecordingPath('/uploads/session-123-abc123.webm').endsWith('session-123-abc123.webm'));
});
test('empty remaining history resets session aggregates', () => {
  assert.deepEqual(summarizeSessions([], new Date('2026-10-08T12:00:00Z')), {
    totalSessions: 0, averageScore: 0, bestScore: 0, totalMinutes: 0, currentStreak: 0, longestStreak: 0, lastSessionAt: null,
  });
});
test('remaining history recomputes scores and calendar streaks with same-day duplicates', () => {
  const sessions = [
    { duration: 40, scores: { overall: 60 }, createdAt: new Date('2026-10-07T12:00:00Z') },
    { duration: 40, scores: { overall: 80 }, createdAt: new Date('2026-10-08T08:00:00Z') },
    { duration: 40, scores: { overall: 70 }, createdAt: new Date('2026-10-08T09:00:00Z') },
  ];
  const result = summarizeSessions(sessions, new Date('2026-10-08T12:00:00Z'));
  assert.equal(result.totalSessions, 3); assert.equal(result.averageScore, 70); assert.equal(result.bestScore, 80);
  assert.equal(result.totalMinutes, 2); assert.equal(result.currentStreak, 2); assert.equal(result.longestStreak, 2);
  assert.equal(summarizeSessions(sessions, new Date('2026-10-12T12:00:00Z')).currentStreak, 0);
});
test('daily streaks follow UTC calendar days and expire on read', () => {
  const late = new Date('2026-10-07T23:59:00Z');
  assert.equal(nextDailyStreak(late, 4, new Date('2026-10-08T00:01:00Z')), 5);
  assert.equal(nextDailyStreak(late, 4, new Date('2026-10-08T23:58:00Z')), 5);
  assert.equal(nextDailyStreak(late, 4, new Date('2026-10-09T00:00:00Z')), 1);
  assert.equal(activeDailyStreak(late, 4, new Date('2026-10-08T23:58:00Z')), 4);
  assert.equal(activeDailyStreak(late, 4, new Date('2026-10-09T00:00:00Z')), 0);
});
