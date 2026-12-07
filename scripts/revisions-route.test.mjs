import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
const require = createRequire(new URL('../artifacts/api-server/package.json', import.meta.url));
const express = require('express');
const { transform } = require('esbuild');
async function load(file, dependencies = {}) {
  const { code } = await transform(await readFile(file, 'utf8'), { loader: 'ts', format: 'cjs' });
  const module = { exports: {} };
  new Function('require','module','exports',code)(name => dependencies[name] ?? require(name), module, module.exports);
  return module.exports;
}
async function fixture({ blockCount = false, transactionCount = 0 } = {}) {
  const report = { id: 1, userId: 'owner', transcript: 'Original transcript.', topic: 'Topic', category: 'General', difficulty: 'medium', practiceMode: 'general', duration: 60 };
  const tables = { usersTable: 'users', practiceSessionsTable: 'sessions', transcriptRevisionsTable: 'revisions', feedbackEventsTable: 'events' };
  let releaseCount, counted, evaluations = 0, inserts = 0;
  const countStarted = new Promise(resolve => counted = resolve);
  const barrier = new Promise(resolve => releaseCount = resolve);
  function query(inTransaction = false, selection) {
    let table;
    const result = async () => {
      if (table === 'revisions' && selection?.count) {
        if (!inTransaction && blockCount) { counted(); await barrier; }
        return [{ count: inTransaction ? transactionCount : 19 }];
      }
      return table === 'users' ? [{ id: 'owner' }] : [report];
    };
    const chain = { from(value) { table = value; return chain; }, where(){ return chain; }, limit(){ return result(); }, for(){ return result(); }, then(resolve, reject){ return result().then(resolve,reject); } };
    return chain;
  }
  const tx = { select: selection => query(true,selection), insert(){ inserts++; return { values(){ return { returning: async () => [{ id: 5 }] }; } }; } };
  const db = { select: selection => query(false,selection), transaction: work => work(tx) };
  const validators = await load('artifacts/api-server/src/lib/report-revisions.ts');
  const route = await load('artifacts/api-server/src/routes/report-enhancements.ts', {
    '@workspace/db': { db, ...tables }, 'drizzle-orm': { and: (...args) => args, eq: (...args) => args, desc: value => value, count: () => ({ count: true }) },
    '../lib/report-revisions': validators, '../lib/revision-pdf': { createRevisionPdf(){} },
    '../lib/ai-input': { MAX_ANALYSIS_DURATION_SECONDS: 1800, MAX_CATEGORY_CHARACTERS: 100, MAX_TOPIC_CHARACTERS: 500 },
    '../lib/ai': { analyzeSpeechWithFallback: async () => { evaluations++; return { scores: { grammar: 80, vocabulary: 80, structure: 80, relevance: 80 }, feedback: { summary: 'Edited text.' } }; } },
  });
  const app = express(); app.use(express.json()); app.use((req,_res,next) => { req.user={id:'owner'}; req.isAuthenticated=()=>true; next(); }); app.use(route.default);
  const server = app.listen(0, '127.0.0.1'); await new Promise((resolve,reject) => { server.once('listening',resolve); server.once('error',reject); });
  return { url: `http://127.0.0.1:${server.address().port}/sessions/1/revisions`, countStarted, releaseCount, stats: () => ({ evaluations, inserts, original: report.transcript }), close: () => new Promise(resolve => server.close(resolve)) };
}
const submit = url => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ transcript: 'Corrected transcript.' }) });
test('revision admission rejects concurrent evaluation while the first database count is pending', async () => {
  const state = await fixture({ blockCount: true });
  try {
    const first = submit(state.url);
    await state.countStarted;
    const second = await submit(state.url); assert.equal(second.status,409);
    state.releaseCount(); assert.equal((await first).status,201);
    assert.deepEqual(state.stats(), { evaluations: 1, inserts: 1, original: 'Original transcript.' });
  } finally { state.releaseCount(); await state.close(); }
});
test('locked insertion rechecks the revision limit if another process used the final slot', async () => {
  const state = await fixture({ transactionCount: 20 });
  try { assert.equal((await submit(state.url)).status,409); assert.equal(state.stats().inserts,0); assert.equal(state.stats().original,'Original transcript.'); }
  finally { await state.close(); }
});
