import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
const requireApi = createRequire(new URL('../artifacts/api-server/package.json', import.meta.url));
const { transform } = requireApi('esbuild');
async function load(path, modules = {}) {
  const { code } = await transform(await readFile(new URL(path, import.meta.url), 'utf8'), { loader: 'ts', format: 'cjs' });
  const module = { exports: {} };
  new Function('require','module','exports',code)(name => modules[name] ?? createRequire(new URL(path, import.meta.url))(name),module,module.exports);
  return module.exports;
}
const schemas = await load('../lib/api-zod/src/generated/api.ts');
const rubrics = await load('../artifacts/api-server/src/lib/rubrics.ts');
const { pgTable, text, serial } = requireApi('drizzle-orm/pg-core');
const reports = pgTable('reports', { id: serial('id'), userId: text('user_id'), clientRequestId: text('client_request_id') });
const users = pgTable('users', { id: text('id') });
const stats = pgTable('stats', { userId: text('user_id') });
const preferences = pgTable('learning_preferences', { userId: text('user_id') });
async function fixture({ failFirst = false, deleted = false } = {}) {
  let calls = 0, rows = [], inserted = 0;
  const db = {
    execute: async () => ({ rows: [], rowCount: 0 }),
    select() { return { from(table) {
      if (table === stats) throw new Error('Stats temporarily unavailable');
      const value = table === users ? (deleted ? [] : [{ id: 'owner' }]) : rows;
      return { where() { return { limit: async () => value, for: async () => value }; } };
    } }; },
    insert() { return { values(value) { return { onConflictDoNothing() { return this; }, returning: async () => { inserted++; const row = { ...value, id: 42 }; rows.push(row); return [row]; } }; } }; },
    transaction(callback) { return callback(db); },
  };
  const module = await load('../artifacts/api-server/src/routes/sessions.ts', {
    '@workspace/api-zod': schemas, '@workspace/db': { db, practiceSessionsTable: reports, usersTable: users, userStatsTable: stats, learningPreferencesTable: preferences, userAchievementsTable: {}, insertPracticeSessionSchema: {} },
    '../lib/rubrics': rubrics, '../lib/report-pdf': { createReportPdf: async () => Buffer.from('%PDF') },
    '../lib/session-maintenance': {}, '../lib/logger': { logger: { error() {}, warn() {} } },
    '../lib/storage': { analysisInputsDirectory: '/private-analysis-inputs', recordingsDirectory: '/uploads', ensureStorageDirectories: async () => {} },
    '../lib/ai-input': { isPracticalAnalysisInput: () => true, isValidBase64Recording: () => true },
    '../lib/ai': { async analyzeSpeechWithFallback(params) { calls++; await new Promise(resolve => setTimeout(resolve, 25)); if(failFirst && calls === 1) throw new Error('Provider unavailable'); return { transcript: params.transcript, wordCount: 12, sentenceCount: 1, scores: { overall: 65 }, feedback: { summary: 'An invented test report' } }; } },
  });
  const app = requireApi('express')(); app.use(requireApi('express').json());
  app.use((req, _res, next) => { req.isAuthenticated=()=>true; req.user={id:'owner'}; next(); });
  app.use(module.default);
  const server = app.listen(0,'127.0.0.1'); await new Promise(resolve => server.once('listening',resolve));
  const send = () => fetch(`http://127.0.0.1:${server.address().port}/sessions/analyze`, { method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({ topic:'Communication',category:'General',difficulty:'medium',duration:30,transcript:'Clear speaking helps people understand an idea and put that lesson into practice.',clientRequestId:'request_test_123',practiceMode:'presentation' }) });
  return { send, calls:()=>calls, inserted:()=>inserted, close:()=>new Promise(resolve=>server.close(resolve)) };
}
test('concurrent submissions and later retries return one saved report even when stats fail', async () => {
  const f=await fixture(); try {
    const responses=await Promise.all([f.send(),f.send()]);
    assert.deepEqual(responses.map(r=>r.status),[200,200]);
    assert.deepEqual((await Promise.all(responses.map(r=>r.json()))).map(r=>r.id),[42,42]);
    assert.equal((await f.send()).status,200); assert.equal(f.calls(),1); assert.equal(f.inserted(),1);
  } finally { await f.close(); }
});
test('provider failure releases the retry key so the retained draft can be retried', async () => {
  const f=await fixture({failFirst:true}); try {
    assert.equal((await f.send()).status,503); assert.equal((await f.send()).status,200); assert.equal(f.calls(),2); assert.equal(f.inserted(),1);
  } finally { await f.close(); }
});
test('an in-flight analysis cannot create reports after its account was deleted', async () => {
  const f=await fixture({deleted:true}); try { assert.ok((await f.send()).status>=400); assert.equal(f.inserted(),0); } finally { await f.close(); }
});

test('provider failure returns a safe retry message without exposing provider details', async () => {
  const f = await fixture({ failFirst: true });
  try {
    const response = await f.send();
    assert.equal(response.status, 503);
    const body = await response.json();
    assert.equal(body.error, 'Speech analysis is temporarily unavailable. Please retry shortly.');
    assert.doesNotMatch(body.error, /provider|API_KEY|stack/i);
  } finally { await f.close(); }
});
