import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
const require = createRequire(new URL('../artifacts/api-server/package.json', import.meta.url));
const { transform } = require('esbuild');
async function fixture({ status = 'failed', deleted = false, different = false } = {}) {
  const input = { topic: 'Example', duration: 10, transcript: 'An original transcript.', clientRequestId: 'request_test_123', audio: 'YWJj' };
  const { audio, ...payload } = input;
  const prior = { id: 'existing-job', status, stage: status, sessionId: null, error: 'Provider unavailable', payload: { ...payload, ...(different ? { topic: 'Other' } : {}) }, input_path: null };
  const operations = [], files = [];
  const client = { async query(query, values) {
    operations.push({ query, values });
    if (query.includes('SELECT id FROM users')) return { rowCount: 1, rows: [{ id: 'owner' }] };
    if (query.includes('SELECT 1 FROM deleted_analysis_requests')) return { rowCount: deleted ? 1 : 0, rows: [] };
    if (query.includes('SELECT id,status')) return { rowCount: 1, rows: [prior] };
    if (query.includes('count(*) AS total')) return { rowCount: 1, rows: [{ total: 0, owned: 0 }] };
    return { rowCount: 1, rows: [] };
  }, release() {} };
  const { code } = await transform(await readFile('artifacts/api-server/src/lib/analysis-jobs.ts', 'utf8'), { loader: 'ts', format: 'cjs' });
  const module = { exports: {} };
  const deps = { '@workspace/db': { pool: { connect: async () => client } }, '@workspace/api-zod': {}, '../routes/sessions': {}, './job-policy': {}, './logger': { logger: { warn() {} } },
    './storage': { analysisInputsDirectory: '/private-analysis-inputs', ensureStorageDirectories: async () => {} },
    'node:fs/promises': { __esModule: true, default: { mkdir: async () => {}, writeFile: async file => files.push(file), unlink: async () => {} } },
  };
  new Function('require', 'module', 'exports', code)(name => deps[name] || require(name), module, module.exports);
  return { queue: module.exports, input, operations, files };
}
test('explicit failed-job resubmission resets its bounded attempts and uploads private input', async () => {
  const f = await fixture();
  const result = await f.queue.enqueueAnalysis('owner', f.input);
  assert.equal(result.id, 'existing-job'); assert.equal(result.status, 'queued');
  const reset = f.operations.find(item => item.query.includes('attempts=0'));
  assert.ok(reset); assert.match(reset.query, /expires_at=now\(\)\+interval '24 hours'/);
  assert.equal(f.files.length, 1); assert.ok(f.files[0].includes('private-analysis-inputs'));
  assert.equal(JSON.parse(reset.values[1]).$audioSha256.length, 64);
});
test('queued duplicate does not reset a job or rewrite its recording', async () => {
  const f = await fixture({ status: 'queued' });
  assert.equal((await f.queue.enqueueAnalysis('owner', f.input)).status, 'queued');
  assert.equal(f.files.length, 0); assert.ok(!f.operations.some(item => item.query.includes('attempts=0')));
});
test('deleted request cannot be explicitly retried or create a private file', async () => {
  const f = await fixture({ deleted: true });
  await assert.rejects(f.queue.enqueueAnalysis('owner', f.input), /request was deleted/);
  assert.equal(f.files.length, 0);
});
test('reusing a request ID with different report input is rejected before upload', async () => {
  const f = await fixture({ different: true });
  await assert.rejects(f.queue.enqueueAnalysis('owner', f.input), /different recording/);
  assert.equal(f.files.length, 0);
});
