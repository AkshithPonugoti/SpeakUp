import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const requireApi = createRequire(new URL('../artifacts/api-server/package.json', import.meta.url));
const { transform } = requireApi('esbuild');
const express = requireApi('express');

async function load(relativePath, dependencies = {}) {
  const source = await readFile(new URL(relativePath, import.meta.url), 'utf8');
  const { code } = await transform(source, { loader: 'ts', format: 'cjs' });
  const module = { exports: {} };
  const localRequire = createRequire(new URL(relativePath, import.meta.url));
  new Function('require', 'module', 'exports', code)(name => dependencies[name] ?? localRequire(name), module, module.exports);
  return module.exports;
}

async function serve(app, run) {
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve, reject) => { server.once('listening', resolve); server.once('error', reject); });
  try { return await run(`http://127.0.0.1:${server.address().port}`); }
  finally { await new Promise(resolve => server.close(resolve)); }
}

test('large JSON parsing is authenticated, audio-only, and still fits a 25 MB recording', async () => {
  const parsing = await load('../artifacts/api-server/src/middlewares/bodyParsing.ts');
  assert.ok(parseInt(parsing.AUDIO_BODY_LIMIT, 10) * 1024 * 1024 > Math.ceil((25 * 1024 * 1024) / 3) * 4);
  const app = express();
  app.use((req, _res, next) => { req.user = req.get('x-user') ? { id: req.get('x-user') } : undefined; req.isAuthenticated = () => Boolean(req.user); next(); });
  app.use(parsing.authenticatedAudioJson, parsing.ordinaryJson, parsing.ordinaryUrlencoded);
  app.post('/api/sessions/analyze', (req, res) => res.json({ length: req.body.data.length }));
  app.post('/api/ordinary', (_req, res) => res.json({ accepted: true }));
  app.post('/api/ordinary-form', (_req, res) => res.json({ accepted: true }));
  app.use(parsing.bodyParserErrorHandler);
  const largeValue = 'x'.repeat(300 * 1024);
  await serve(app, async base => {
    const body = JSON.stringify({ data: largeValue });
    assert.equal((await fetch(base + '/api/sessions/analyze', { method: 'POST', headers: { 'content-type': 'application/json' }, body })).status, 401);
    assert.equal((await fetch(base + '/api/sessions/analyze', { method: 'POST', headers: { 'content-type': 'application/json', 'x-user': 'owner' }, body })).status, 200);
    assert.equal((await fetch(base + '/api/ordinary', { method: 'POST', headers: { 'content-type': 'application/json' }, body })).status, 413);
    assert.equal((await fetch(base + '/api/ordinary-form', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: `data=${largeValue}` })).status, 413);
  });
});

test('paid AI admission rejects anonymous, concurrent, and over-rate requests deterministically', async () => {
  const admission = await load('../artifacts/api-server/src/middlewares/paidAiAdmission.ts');
  let releaseFirst;
  let markStarted;
  const started = new Promise(resolve => { markStarted = resolve; });
  const firstGate = new Promise(resolve => { releaseFirst = resolve; });
  const concurrentApp = express();
  concurrentApp.use((req, _res, next) => { req.user = req.get('x-user') ? { id: req.get('x-user') } : undefined; req.isAuthenticated = () => Boolean(req.user); next(); });
  concurrentApp.use(admission.createPaidAiAdmission({ maximumConcurrent: 1, maximumRequests: 10, now: () => 1_000 }));
  concurrentApp.get('/api/topics/random', async (_req, res) => { markStarted(); await firstGate; res.json({ ok: true }); });
  await serve(concurrentApp, async base => {
    assert.equal((await fetch(base + '/api/topics/random')).status, 401);
    const first = fetch(base + '/api/topics/random', { headers: { 'x-user': 'owner' } });
    await started;
    const blocked = await fetch(base + '/api/topics/random', { headers: { 'x-user': 'owner' } });
    assert.equal(blocked.status, 429);
    assert.equal(blocked.headers.get('retry-after'), '1');
    releaseFirst();
    assert.equal((await first).status, 200);
  });

  const rateApp = express();
  rateApp.use((req, _res, next) => { req.user = { id: 'owner' }; req.isAuthenticated = () => true; next(); });
  rateApp.use(admission.createPaidAiAdmission({ maximumConcurrent: 2, maximumRequests: 2, windowMs: 60_000, now: () => 1_000 }));
  rateApp.get('/api/recommendations', (_req, res) => res.json({ ok: true }));
  await serve(rateApp, async base => {
    assert.equal((await fetch(base + '/api/recommendations')).status, 200);
    assert.equal((await fetch(base + '/api/recommendations')).status, 200);
    const limited = await fetch(base + '/api/recommendations');
    assert.equal(limited.status, 429);
    assert.equal(limited.headers.get('retry-after'), '60');
  });
});

test('configured storage is absolute, private, writable, and leaves no readiness probes', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'speakup-storage-test-'));
  const configuredRoot = path.join(directory, 'data');
  const previousRoot = process.env.STORAGE_ROOT;
  try {
    await writeFile(path.join(directory, 'package.json'), '{}');
    const source = await readFile(new URL('../artifacts/api-server/src/lib/storage.ts', import.meta.url), 'utf8');
    const { code } = await transform(source, { loader: 'ts', format: 'esm' });
    const modulePath = path.join(directory, 'storage.mjs');
    await writeFile(modulePath, code);
    process.env.STORAGE_ROOT = configuredRoot;
    const storage = await import(pathToFileURL(modulePath).href + `?test=${Date.now()}`);
    assert.equal(storage.storageRoot, configuredRoot);
    assert.equal(storage.resolveStorageRoot(undefined, directory), directory);
    assert.throws(() => storage.resolveStorageRoot('relative/path', directory), /absolute path/);
    await storage.checkStorageWritable();
    for (const child of [storage.recordingsDirectory, storage.analysisInputsDirectory]) {
      assert.deepEqual((await readdir(child)).filter(name => name.startsWith('.readiness-')), []);
    }
  } finally {
    if (previousRoot === undefined) delete process.env.STORAGE_ROOT;
    else process.env.STORAGE_ROOT = previousRoot;
    await rm(directory, { recursive: true, force: true });
  }
});

test('readiness checks both PostgreSQL and writable storage without weakening liveness', async () => {
  let databaseHealthy = true;
  let storageHealthy = true;
  let databaseChecks = 0;
  let storageChecks = 0;
  const router = await load('../artifacts/api-server/src/routes/health.ts', {
    '@workspace/api-zod': { HealthCheckResponse: { parse: value => value } },
    '@workspace/db': { pool: { query: async () => { databaseChecks++; if (!databaseHealthy) throw new Error('database down'); } } },
    '../lib/storage': { checkStorageWritable: async () => { storageChecks++; if (!storageHealthy) throw new Error('storage read-only'); } },
  });
  const app = express();
  app.use(router.default);
  await serve(app, async base => {
    assert.equal((await fetch(base + '/healthz')).status, 200);
    assert.equal(databaseChecks, 0);
    assert.equal(storageChecks, 0);
    assert.equal((await fetch(base + '/readyz')).status, 200);
    databaseHealthy = false;
    assert.equal((await fetch(base + '/readyz')).status, 503);
    databaseHealthy = true;
    storageHealthy = false;
    assert.equal((await fetch(base + '/readyz')).status, 503);
    assert.ok(databaseChecks >= 3);
    assert.ok(storageChecks >= 3);
  });
});

test('production routes private recordings to the API and gates startup on readiness', async () => {
  const manifest = await readFile(
    new URL('../artifacts/api-server/.replit-artifact/artifact.toml', import.meta.url),
    'utf8',
  );
  assert.match(manifest, /paths\s*=\s*\["\/api",\s*"\/uploads"\]/);
  assert.match(manifest, /\[services\.production\.health\.startup\][\s\S]*path\s*=\s*"\/api\/readyz"/);
});

test('paid AI quotas isolate authenticated users, ignore supplied identities, and recover', async () => {
  const admission = await load('../artifacts/api-server/src/middlewares/paidAiAdmission.ts');
  const sessions = new Map([['alice-session', { id: 'alice' }], ['bob-session', { id: 'bob' }]]);
  let now = 1_000;
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    const sid = req.get('cookie')?.match(/(?:^|;\s*)sid=([^;]+)/)?.[1];
    req.user = sessions.get(sid);
    req.isAuthenticated = () => Boolean(req.user);
    next();
  });
  app.use(admission.createPaidAiAdmission({ maximumRequests: 2, windowMs: 60_000, now: () => now }));
  app.post('/api/sessions/analyze', (req, res) => res.json({ userId: req.user.id }));

  const post = (base, sid, suppliedId) => fetch(base + '/api/sessions/analyze', {
    method: 'POST',
    headers: { Cookie: `sid=${sid}`, 'Content-Type': 'application/json', 'X-User-Id': suppliedId },
    body: JSON.stringify({ userId: suppliedId }),
  });
  await serve(app, async base => {
    assert.equal((await post(base, 'alice-session', 'bob')).status, 200);
    assert.equal((await post(base, 'alice-session', 'bob')).status, 200);
    const limited = await post(base, 'alice-session', 'bob');
    assert.equal(limited.status, 429);
    assert.equal(limited.headers.get('retry-after'), '60');
    assert.equal((await post(base, 'bob-session', 'alice')).status, 200);
    now += 60_000;
    assert.equal((await post(base, 'alice-session', 'bob')).status, 200);
  });
});

test('generated analysis contract accepts its transcript boundary and rejects the next character', async () => {
  const { AnalyzeSessionBody } = await load('../lib/api-zod/src/generated/api.ts');
  const input = { topic: 'Practice', category: 'General', difficulty: 'medium', duration: 600 };
  assert.equal(AnalyzeSessionBody.safeParse({ ...input, transcript: 'x'.repeat(50_000) }).success, true);
  assert.equal(AnalyzeSessionBody.safeParse({ ...input, transcript: 'x'.repeat(50_001) }).success, false);
});
