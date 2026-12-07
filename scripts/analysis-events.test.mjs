import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';

const requireApi = createRequire(new URL('../artifacts/api-server/package.json', import.meta.url));
const express = requireApi('express');
const { transform } = requireApi('esbuild');
const routeSource = await readFile(new URL('../artifacts/api-server/src/routes/analysis-jobs.ts', import.meta.url), 'utf8');

async function loadRouter(pool) {
  const { code } = await transform(routeSource, { loader: 'ts', format: 'cjs' });
  const module = { exports: {} };
  const dependencies = {
    express,
    '@workspace/db': { pool },
    '@workspace/api-zod': { AnalyzeSessionBody: { safeParse: () => ({ success: false }) } },
    '../lib/analysis-jobs': { enqueueAnalysis() {} },
    '../lib/ai-input': { isPracticalAnalysisInput() { return false; }, isValidBase64Recording() { return false; } },
    '../lib/logger': { logger: { warn() {}, error() {}, info() {} } },
    './sessions': { hasConsistentClientMetrics() { return false; }, hasStrictClientMetricShape() { return false; } },
  };
  new Function('require', 'module', 'exports', code)(name => dependencies[name] || requireApi(name), module, module.exports);
  return module.exports.default;
}

async function serve(router, authenticated = true) {
  const app = express();
  app.use((req, _res, next) => {
    req.isAuthenticated = () => authenticated;
    req.user = authenticated ? { id: 'owner-1' } : undefined;
    next();
  });
  app.use(router);
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  return { server, url: `http://127.0.0.1:${server.address().port}` };
}

test('authenticated SSE emits a sanitized owner-scoped snapshot and terminally closes', async () => {
  const calls = [];
  const pool = { async query(query, values) {
    calls.push({ query, values });
    return { rowCount: 1, rows: [calls.length === 1
      ? { id: 'job-1', status: 'running', stage: 'transcribing', sessionId: null, error: null }
      : { id: 'job-1', status: 'succeeded', stage: 'complete', sessionId: 42, error: null, input_path: 'secret.audio', lease_token: 'secret-token', payload: { audio: 'secret' } }] };
  } };
  const { server, url } = await serve(await loadRouter(pool));
  try {
    const response = await fetch(`${url}/analysis-jobs/job-1/events`);
    const body = await response.text();
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type'), /^text\/event-stream/);
    assert.match(response.headers.get('cache-control'), /no-store/);
    assert.match(response.headers.get('cache-control'), /no-transform/);
    assert.equal(response.headers.get('x-accel-buffering'), 'no');
    assert.match(body, /^: connected\n\ndata: /);
    assert.match(body, /"stage":"transcribing"/);
    assert.match(body, /"status":"succeeded"/);
    assert.match(body, /"sessionId":42/);
    assert.doesNotMatch(body, /input_path|lease_token|payload|secret/);
    assert.deepEqual(calls[0].values, ['job-1', 'owner-1']);
    assert.ok(calls.length >= 2, 'stream should emit a changed snapshot');
    assert.match(calls[0].query, /WHERE id=\$1 AND user_id=\$2/);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});

test('SSE rejects unauthenticated clients before querying and declares bounded cleanup', async () => {
  let queries = 0;
  const router = await loadRouter({ async query() { queries++; return { rowCount: 0, rows: [] }; } });
  const { server, url } = await serve(router, false);
  try {
    const response = await fetch(`${url}/analysis-jobs/job-1/events`);
    assert.equal(response.status, 401);
    assert.equal(queries, 0);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
  assert.match(routeSource, /res\.write\(': heartbeat\\n\\n'\)/);
  assert.match(routeSource, /10 \* 60 \* 1000/);
  assert.match(routeSource, /clearInterval\(pollTimer\)/);
  assert.match(routeSource, /clearInterval\(heartbeatTimer\)/);
  assert.match(routeSource, /req\.on\('close', cleanup\)/);
});
