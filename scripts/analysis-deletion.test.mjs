import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
const require = createRequire(new URL('../artifacts/api-server/package.json', import.meta.url));
const { transform } = require('esbuild');
async function fixture() {
  const { pgTable, text, serial } = require('drizzle-orm/pg-core');
  const reports = pgTable('reports', { id: serial('id'), userId: text('user_id'), clientRequestId: text('client_request_id') });
  const users = pgTable('users', { id: text('id') });
  const stats = pgTable('stats', { userId: text('user_id') });
  const preferences = pgTable('learning_preferences', { userId: text('user_id') });
  const calls = [];
  let rows = [], tombstone = false, insertions = 0, release, started;
  const provider = new Promise(resolve => { release = resolve; });
  const providerStarted = new Promise(resolve => { started = resolve; });
  const db = {
    select() { return { from(table) { if (table === stats) throw new Error('Statistics temporarily unavailable'); const value = () => table === users ? [{ id: 'owner' }] : table === reports ? rows : [];
      return { where() { return { limit: async () => value(), for: async mode => { calls.push({ lock: table === users ? 'owner' : 'report', mode }); return value(); }, then: (resolve, reject) => Promise.resolve(value()).then(resolve, reject) }; } }; } }; },
    execute: async query => { const text = query.queryChunks?.map(chunk => chunk.value?.join?.('') || '').join('') || '';
      calls.push({ sql: text });
      if (text.includes('INSERT INTO deleted_analysis_requests')) tombstone = true;
      return { rows: [], rowCount: text.includes('SELECT 1 FROM deleted_analysis_requests') && tombstone ? 1 : 0 };
    },
    insert() { return { values(value) { insertions++; rows.push({ ...value, id: 42 }); return { onConflictDoNothing() { return this; }, returning: async () => rows }; } }; },
    delete() { return { where: async () => { rows = []; } }; },
    update() { return { set: () => ({ where: async () => {} }) }; },
    transaction: callback => callback(db),
  };
  const { code } = await transform(await readFile('artifacts/api-server/src/routes/sessions.ts', 'utf8'), { loader: 'ts', format: 'cjs' });
  const module = { exports: {} };
  const deps = {
    '@workspace/db': { db, practiceSessionsTable: reports, usersTable: users, userStatsTable: stats, learningPreferencesTable: preferences, userAchievementsTable: {}, insertPracticeSessionSchema: {} },
    '@workspace/api-zod': { AnalyzeSessionBody: {} }, '../lib/rubrics': { RUBRIC_VERSION: 'test' }, '../lib/report-pdf': {}, '../lib/logger': { logger: { warn() {}, error() {} } },
    '../lib/session-maintenance': { getRecordingPath: () => null, summarizeSessions: () => ({}) },
    '../lib/storage': { analysisInputsDirectory: '/private-analysis-inputs', recordingsDirectory: '/uploads', ensureStorageDirectories: async () => {} },
    '../lib/ai-input': { isPracticalAnalysisInput: () => true, isValidBase64Recording: () => true },
    '../lib/ai': { analyzeSpeechWithFallback: async params => { started(); await provider; return { transcript: params.transcript, wordCount: 12, sentenceCount: 1, scores: { overall: 60 }, feedback: {} }; } },
  };
  new Function('require', 'module', 'exports', code)(name => deps[name] || require(name), module, module.exports);
  const input = { topic: 'Example', duration: 10, transcript: 'An actual response for the example topic.', clientRequestId: 'request_test_123' };
  return { api: module.exports, input, calls, release, providerStarted, insertions: () => insertions, saved: () => { rows = [{ ...input, id: 42, userId: 'owner', audioUrl: null }]; } };
}
test('deleting a completed duplicate tombstones the request and fences a late synchronous save', async () => {
  const f = await fixture();
  const pending = f.api.performSessionAnalysis('owner', f.input);
  await f.providerStarted;
  f.saved();
  assert.equal(await f.api.deletePracticeSession('owner', 42), true);
  f.release();
  await assert.rejects(pending, /request was deleted/);
  assert.equal(f.insertions(), 0);
  assert.deepEqual(f.calls.filter(item => item.lock).slice(0, 2).map(item => item.lock), ['owner', 'report']);
  const cancel = f.calls.find(item => item.sql?.includes('UPDATE analysis_jobs'));
  assert.match(cancel.sql, /payload='\{\}'::jsonb/);
  assert.match(cancel.sql, /session_id=NULL/);
  assert.match(cancel.sql, /lease_token=NULL/);
});
test('timed-out analysis cannot save after a provider finally returns', async () => {
  const f = await fixture();
  const controller = new AbortController();
  const pending = f.api.performSessionAnalysis('owner', f.input, { signal: controller.signal });
  await f.providerStarted;
  controller.abort(); f.release();
  await assert.rejects(pending, /timed out/);
  assert.equal(f.insertions(), 0);
});
test('compatible synchronous analysis tolerates stats failure inside its locked report transaction', async () => {
  const f = await fixture();
  const pending = f.api.performSessionAnalysis('owner', f.input);
  await f.providerStarted; f.release();
  assert.equal((await pending).id, 42);
  assert.equal(f.insertions(), 1);
  assert.ok(f.calls.some(item => item.sql?.includes('SAVEPOINT analysis_stats')));
  assert.ok(f.calls.some(item => item.sql?.includes('ROLLBACK TO SAVEPOINT analysis_stats')));
});
