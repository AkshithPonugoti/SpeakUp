import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
const require = createRequire(new URL('../artifacts/api-server/package.json', import.meta.url));
const { transform } = require('esbuild');
async function fixture({ loseLease = false, fail = false, hangFirst = false } = {}) {
  const queries = [], files = [];
  let release, runs = 0;
  const provider = new Promise(resolve => { release = resolve; });
  const job = { id: 'job', user_id: 'owner', input_path: null, payload: { topic: 'Example', duration: 5 }, lease_token: null };
  const pool = { async query(query, values) {
    queries.push({ query, values });
    if (query.startsWith('WITH next')) { job.lease_token = values[0]; return { rows: [job], rowCount: 1 }; }
    return { rows: [], rowCount: loseLease ? 0 : 1 };
  } };
  const { code } = await transform(await readFile('artifacts/api-server/src/lib/analysis-jobs.ts', 'utf8'), { loader: 'ts', format: 'cjs' });
  const module = { exports: {} };
  const deps = {
    '@workspace/db': { pool }, 'drizzle-orm': { sql: (parts, ...values) => ({ parts, values }) },
    '@workspace/api-zod': { AnalyzeSessionBody: { parse: input => input } },
    './job-policy': { CLAIM_SQL: 'WITH next test claim', isTransientAnalysisError: () => true }, './logger': { logger: { warn() {} } },
    './storage': { analysisInputsDirectory: '/private-analysis-inputs', ensureStorageDirectories: async () => {} },
    'node:fs/promises': { __esModule: true, default: { unlink: async path => files.push(path) } },
    '../routes/sessions': { performSessionAnalysis: async (_owner, _input, hooks) => {
      await hooks.stage('grading');
      if (hangFirst && ++runs === 1) await provider;
      if (fail) throw new Error('provider unavailable');
      await hooks.commit({ execute: async query => { queries.push({ query }); return { rowCount: loseLease ? 0 : 1 }; } }, 42);
    } },
  };
  new Function('require', 'module', 'exports', code)(name => deps[name] || require(name), module, module.exports);
  return { worker: module.exports, queries, files, release };
}
test('worker commits a completed report with its own lease token', async () => {
  const f = await fixture(); await f.worker.runAnalysisWorkerOnce();
  const commit = f.queries.find(item => typeof item.query === 'object');
  assert.ok(commit);
  assert.ok(commit.query.parts.join('').includes("status='succeeded'"));
  assert.ok(commit.query.values.includes(42));
  assert.ok(!f.queries.some(item => typeof item.query === 'string' && item.query.includes('CASE WHEN attempts')));
});
test('provider failure requeues only the matching lease and never marks completion', async () => {
  const f = await fixture({ fail: true }); await f.worker.runAnalysisWorkerOnce();
  assert.ok(!f.queries.some(item => typeof item.query === 'object'));
  const retry = f.queries.find(item => typeof item.query === 'string' && item.query.includes('CASE WHEN attempts'));
  assert.match(retry.query, /lease_token=\$2 AND status='running'/);
  assert.match(retry.query, /attempts>=3 OR NOT \$3/);
  assert.match(retry.query, /next_attempt_at=now\(\)\+make_interval/);
});
test('lost leases cannot enter the report commit hook', async () => {
  const f = await fixture({ loseLease: true }); await f.worker.runAnalysisWorkerOnce();
  assert.ok(!f.queries.some(item => typeof item.query === 'object'));
});
test('a hung provider frees the worker slot and late responses cannot commit', async () => {
  const f = await fixture({ hangFirst: true });
  await f.worker.runAnalysisWorkerOnce(5);
  assert.ok(f.queries.some(item => typeof item.query === 'string' && item.query.includes('CASE WHEN attempts')));
  f.release();
  await new Promise(resolve => setTimeout(resolve, 5));
  assert.ok(!f.queries.some(item => typeof item.query === 'object'));
  await f.worker.runAnalysisWorkerOnce(20);
  assert.equal(f.queries.filter(item => typeof item.query === 'object').length, 1);
});
test('shutdown interrupts the active worker and waits for its lease to be requeued', async () => {
  const f = await fixture({ hangFirst: true });
  const running = f.worker.runAnalysisWorkerOnce(1000);
  while (!f.queries.some(item => typeof item.query === 'string' && item.query.startsWith('WITH next'))) await new Promise(resolve => setImmediate(resolve));
  await f.worker.stopAnalysisWorker();
  await running;
  assert.ok(f.queries.some(item => typeof item.query === 'string' && item.query.includes('CASE WHEN attempts')));
  f.release();
});
