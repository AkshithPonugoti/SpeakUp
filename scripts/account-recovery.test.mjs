import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile, mkdtemp, rm, readdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import os from 'node:os';
const requireApi = createRequire(new URL('../artifacts/api-server/package.json', import.meta.url));
const { transform } = requireApi('esbuild');
const express = requireApi('express');
async function load(relative, modules = {}, globals = {}) {
  let source;
  try { source = await readFile(new URL(relative, import.meta.url), 'utf8'); }
  catch (error) { if (error.code === 'ENOENT') return {}; throw error; }
  if (source.includes("from './email-config'")) { const config = await load('../artifacts/api-server/src/lib/email-config.ts'); modules['./email-config'] = { getEmailConfig: () => config.getEmailConfig(globals.process?.env || process.env) }; }
  const { code } = await transform(source, { loader: 'ts', format: 'cjs' });
  const module = { exports: {} };
  const context = { module, exports: module.exports, require: name => name in modules ? modules[name] : createRequire(new URL(relative, import.meta.url))(name), Buffer, process, ...globals };
  new Function(...Object.keys(context), code)(...Object.values(context));
  return module.exports;
}
// The database is doubled to keep these tests isolated from the user's saved accounts.
function databaseFixture() {
  const names = { analysisJobsTable: 'jobs', usersTable: 'users', accountActionsTable: 'actions', sessionsTable: 'sessions', practiceSessionsTable: 'reports', userStatsTable: 'stats', userAchievementsTable: 'achievements', learningPreferencesTable: 'preferences', coachingCompletionsTable: 'completions' };
  const tables = {};
  const rows = Object.fromEntries(Object.values(names).map(name => [name, []]));
  for (const [exportName, name] of Object.entries(names)) tables[exportName] = Object.fromEntries(['id','userId','email','tokenHash','kind','expiresAt','usedAt','sid','sess','passwordHash','audioUrl','inputPath','roleplayVoiceProvider'].map(key => [key, { table: name, key }]));
  const tableName = table => table.id.table;
  let locks = 0;
  const orm = {
    eq: (column, value) => row => row[column.key] === value,
    gt: (column, value) => row => row[column.key] > value,
    isNull: column => row => row[column.key] == null,
    and: (...predicates) => row => predicates.every(p => p(row)),
    sql: (_strings, ...values) => row => row.sess?.user?.id === values.at(-1),
  };
  const db = {
    select(selection) { return { from(table) { const result = (condition = () => true) => { const matches = rows[tableName(table)].filter(condition).map(row => selection ? Object.fromEntries(Object.entries(selection).map(([name, column]) => [name, row[column.key]])) : row); const chain = { then: (resolve, reject) => Promise.resolve(matches).then(resolve, reject), limit: () => chain, for: () => { locks++; return chain; } }; return chain; }; return { where: result }; } }; },
    insert(table) { return { values(value) { const list = rows[tableName(table)]; const saved = { id: 'action-' + list.length, usedAt: null, ...value }; list.push(saved); const chain = { returning: async () => [saved], then: (resolve, reject) => Promise.resolve(undefined).then(resolve, reject), onConflictDoUpdate({ target, set }) { const existing = list.find(row => row !== saved && row[target.key] === saved[target.key]); if (existing) { Object.assign(existing, set); list.splice(list.indexOf(saved), 1); } return chain; } }; return chain; } }; },
    update(table) { return { set(values) { return { where(condition) { const matches = rows[tableName(table)].filter(condition); matches.forEach(row => Object.assign(row, values)); return { returning: async () => matches, then: resolve => resolve(undefined) }; } }; } }; },
    delete(table) { return { where(condition) { const matches = rows[tableName(table)].filter(condition); rows[tableName(table)] = rows[tableName(table)].filter(row => !condition(row)); return { returning: async () => matches, then: resolve => resolve(undefined) }; } }; },
    async transaction(run) { const snapshot = structuredClone(rows); try { return await run(db); } catch (error) { Object.assign(rows, snapshot); throw error; } },
  };
  return { rows, tables, orm, db, locks: () => locks };
}
async function fixture() {
  const fixture = databaseFixture();
  const passwords = await load('../artifacts/api-server/src/lib/passwords.ts');
  fixture.rows.users.push({ id: 'owner', email: 'owner@example.com', passwordHash: await passwords.hashPassword('original password'), emailVerifiedAt: null });
  fixture.rows.users.push({ id: 'other', email: 'other@example.com', passwordHash: await passwords.hashPassword('another password') });
  fixture.rows.sessions.push({ sid: 'owner-session', sess: { user: { id: 'owner' } }, expire: new Date(Date.now() + 60000) }, { sid: 'other-session', sess: { user: { id: 'other' } }, expire: new Date(Date.now() + 60000) });
  const actions = await load('../artifacts/api-server/src/lib/account-actions.ts', { '@workspace/db': { db: fixture.db, ...fixture.tables }, 'drizzle-orm': fixture.orm, './passwords': passwords });
  return { ...fixture, actions, passwords };
}
test('recovery tokens are hashed, expire, revoke previous requests and cannot be reused', async () => {
  const f = await fixture();
  assert.equal(typeof f.actions.issueAccountAction, 'function', 'account recovery must issue private, expiring tokens');
  const first = await f.actions.issueAccountAction('owner', 'reset');
  assert.match(first, /^[a-f0-9]{64}$/);
  const stored = f.rows.actions[0];
  assert.notEqual(stored.tokenHash, first);
  assert.match(stored.tokenHash, /^[a-f0-9]{64}$/);
  assert.ok(stored.expiresAt.getTime() - Date.now() > 29 * 60000);
  assert.ok(stored.expiresAt.getTime() - Date.now() <= 30 * 60000);
  const second = await f.actions.issueAccountAction('owner', 'reset');
  assert.equal(await f.actions.resetAccountPassword(first, 'replacement password'), false);
  assert.equal(await f.actions.resetAccountPassword(second, 'replacement password'), true);
  assert.equal(await f.actions.resetAccountPassword(second, 'another replacement'), false);
  assert.equal(await f.passwords.verifyPassword('replacement password', f.rows.users[0].passwordHash), true);
  assert.deepEqual(f.rows.sessions.map(session => session.sid), ['other-session']);
  const expired = await f.actions.issueAccountAction('owner', 'reset');
  f.rows.actions.at(-1).expiresAt = new Date(Date.now() - 1);
  assert.equal(await f.actions.resetAccountPassword(expired, 'third replacement'), false);
});
test('verification is single use, rejects reset tokens, and marks only the token owner', async () => {
  const f = await fixture();
  assert.equal(typeof f.actions.verifyAccountEmail, 'function', 'verification must complete using its single-use token');
  const verify = await f.actions.issueAccountAction('owner', 'verify');
  assert.ok(f.rows.actions[0].expiresAt.getTime() - Date.now() > 23 * 3600000);
  const reset = await f.actions.issueAccountAction('owner', 'reset');
  assert.equal(await f.actions.verifyAccountEmail(reset), false);
  assert.equal(await f.actions.verifyAccountEmail(verify), true);
  assert.ok(f.rows.users[0].emailVerifiedAt instanceof Date);
  assert.equal(f.rows.users[1].emailVerifiedAt, undefined);
  assert.equal(await f.actions.verifyAccountEmail(verify), false);
  const expired = await f.actions.issueAccountAction('owner', 'verify');
  f.rows.actions.at(-1).expiresAt = new Date(Date.now() - 1);
  assert.equal(await f.actions.verifyAccountEmail(expired), false);
});
test('local email previews contain an escaped recipient and fragment link and never run in production', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'speakup-email-test-'));
  try {
    const email = await load('../artifacts/api-server/src/lib/email-preview.ts', { 'node:path': { ...path, resolve: () => directory } }, { process: { env: { NODE_ENV: 'development', APP_ORIGIN: 'http://localhost:23998' } } });
    assert.equal(typeof email.writeAccountEmail, 'function', 'local previews must deliver development verification and reset links');
    await email.writeAccountEmail('owner<safe>@example.com', 'reset', 'a'.repeat(64), 'owner');
    const files = await readdir(directory);
    assert.equal(files.length, 1);
    const html = await readFile(path.join(directory, files[0]), 'utf8');
    assert.ok(html.includes('owner&lt;safe&gt;@example.com'));
    assert.ok(html.includes('http://localhost:23998/login#reset=' + 'a'.repeat(64)));
    assert.equal(html.includes('?token='), false);
    const production = await load('../artifacts/api-server/src/lib/email-preview.ts', {}, { process: { env: { NODE_ENV: 'production' } } });
    await assert.rejects(production.writeAccountEmail('owner@example.com', 'reset', 'a'.repeat(64), 'owner'));
  } finally { await rm(directory, { recursive: true, force: true }); }
});
async function serve(app, run) {
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  try { return await run('http://127.0.0.1:' + server.address().port); }
  finally { await new Promise(resolve => server.close(resolve)); }
}
function request(base, route, body, method = 'POST', headers = {}) { return fetch(base + '/api' + route, { method, headers: { 'Content-Type': 'application/json', ...headers }, body: body === undefined ? undefined : JSON.stringify(body) }); }
async function routeFixture(authenticated = true) {
  const f = await fixture();
  const deliveries = [];
  const removed = [];
  const roleplayVoice = await load('../artifacts/api-server/src/lib/roleplay-voice.ts', { './ai': { openaiClient: null } });
  const router = await load('../artifacts/api-server/src/routes/account.ts', {
    '@workspace/db': { db: f.db, ...f.tables }, 'drizzle-orm': f.orm,
    '../lib/account-actions': f.actions, '../lib/passwords': f.passwords,
    '../lib/email-preview': { isEmailAvailable: () => true, isEmailPreviewMode: () => true, writeAccountEmail: async (...args) => deliveries.push(args), deleteAccountEmailPreviews: async id => removed.push('emails:' + id) },
    '../lib/analysis-jobs': { removeJobInput: async filename => removed.push('job:' + filename) },
    '../lib/session-maintenance': { getRecordingPath: url => /^\/uploads\/session-\d+-\w+\.webm$/.test(url || '') ? 'safe:' + url : null },
    'node:fs/promises': { unlink: async filename => removed.push(filename) },
    '../lib/auth': { SESSION_COOKIE: 'sid', clearSession: async res => res.clearCookie('sid'), invalidateUserSessions: async (_db, id) => { f.rows.sessions = f.rows.sessions.filter(row => row.sess.user.id !== id); } },
    '../lib/roleplay-voice': roleplayVoice,
  });
  assert.ok(router.default, 'account security routes must exist');
  const app = express(); app.use(express.json());
  app.use((req, _res, next) => { req.isAuthenticated = () => authenticated; req.user = authenticated ? { id: 'owner', email: 'owner@example.com' } : undefined; next(); });
  app.use('/api', router.default);
  return { ...f, app, deliveries, removed };
}
test('forgot password never identifies registered email or exposes reset tokens', async () => {
  const f = await routeFixture(false);
  await serve(f.app, async base => {
    const known = await request(base, '/auth/forgot-password', { email: 'owner@example.com' });
    const unknown = await request(base, '/auth/forgot-password', { email: 'missing@example.com' });
    assert.equal(known.status, 200); assert.equal(unknown.status, 200);
    const body = await known.json(); assert.deepEqual(body, await unknown.json());
    assert.equal(JSON.stringify(body).includes(f.deliveries[0][2]), false);
    assert.equal(f.deliveries.length, 1);
    assert.equal((await fetch(base + '/api/account/status')).status, 401);
    assert.equal((await fetch(base + '/api/account/roleplay-voice')).status, 401);
    assert.equal((await request(base, '/account/roleplay-voice', { provider: 'browser' }, 'PATCH')).status, 401);
    assert.equal((await request(base, '/account/resend-verification', {})).status, 401);
    assert.equal((await fetch(base + '/api/account/verification-preview')).status, 404);
    assert.equal((await request(base, '/auth/forgot-password', { email: 'owner@example.com' }, 'POST', { 'sec-fetch-site': 'cross-site' })).status, 403);
  });
});
test('deletion verifies password and email confirmation and removes only the account owner data', async () => {
  const f = await routeFixture();
  f.rows.jobs.push({ id: 'job-owner', userId: 'owner', inputPath: '/private/owner.audio' }, { id: 'job-other', userId: 'other', inputPath: '/private/other.audio' });
  f.rows.reports.push({ id: 1, userId: 'owner', audioUrl: '/uploads/session-123-abc.webm' }, { id: 2, userId: 'other', audioUrl: '/uploads/session-456-def.webm' });
  for (const table of ['stats', 'achievements', 'preferences', 'completions']) f.rows[table].push({ userId: 'owner' }, { userId: 'other' });
  await f.actions.issueAccountAction('owner', 'reset');
  await serve(f.app, async base => {
    assert.equal((await request(base, '/account', { password: 'incorrect password', confirmation: 'owner@example.com' }, 'DELETE')).status, 401);
    assert.equal(f.rows.users.length, 2);
    assert.equal((await request(base, '/account', { password: 'original password', confirmation: 'wrong@example.com' }, 'DELETE')).status, 400);
    assert.equal((await request(base, '/account', { password: 'original password', confirmation: 'owner@example.com' }, 'DELETE', { 'sec-fetch-site': 'cross-site' })).status, 403);
    const response = await request(base, '/account', { password: 'original password', confirmation: 'owner@example.com' }, 'DELETE');
    assert.equal(response.status, 200);
    assert.deepEqual(f.rows.users.map(user => user.id), ['other']);
    assert.deepEqual(f.rows.sessions.map(row => row.sid), ['other-session']);
    for (const table of ['reports', 'stats', 'achievements', 'preferences', 'completions']) assert.deepEqual(f.rows[table].map(row => row.userId), ['other']);
    assert.equal(f.rows.actions.length, 0);
    assert.deepEqual(f.rows.jobs.map(row => row.userId), ['other']);
    assert.deepEqual(f.removed, ['safe:/uploads/session-123-abc.webm', 'job:/private/owner.audio', 'emails:owner']);
    assert.match(response.headers.get('set-cookie'), /sid=;/);
  });
});
test('deleted and expired users cannot reuse saved authentication sessions', async () => {
  const f = databaseFixture();
  f.rows.sessions.push({ sid: 'deleted-session', expire: new Date(Date.now() + 60000), sess: { user: { id: 'deleted' }, access_token: 'local-password' } });
  const auth = await load('../artifacts/api-server/src/lib/auth.ts', { '@workspace/db': { db: f.db, ...f.tables }, 'drizzle-orm': f.orm });
  assert.equal(await auth.getSession('deleted-session'), null);
  assert.equal(f.rows.sessions.length, 0);
  f.rows.users.push({ id: 'owner' });
  f.rows.sessions.push({ sid: 'expired-session', expire: new Date(Date.now() - 1), sess: { user: { id: 'owner' }, access_token: 'local-password' } });
  assert.equal(await auth.getSession('expired-session'), null);
  assert.equal(f.rows.sessions.length, 0);
});

test('reset and verification routes validate inputs, clear cookies and reject link reuse', async () => {
  const f = await routeFixture(false);
  const verify = await f.actions.issueAccountAction('owner', 'verify');
  const reset = await f.actions.issueAccountAction('owner', 'reset');
  await serve(f.app, async base => {
    assert.equal((await request(base, '/auth/reset-password', { token: reset, password: 'short' })).status, 400);
    assert.equal((await request(base, '/auth/reset-password', { token: reset, password: 'new long password' }, 'POST', { 'sec-fetch-site': 'cross-site' })).status, 403);
    const response = await request(base, '/auth/reset-password', { token: reset, password: 'new long password' });
    assert.equal(response.status, 200); assert.match(response.headers.get('set-cookie'), /sid=;/);
    assert.equal(await f.passwords.verifyPassword('new long password', f.rows.users[0].passwordHash), true);
    assert.deepEqual(f.rows.sessions.map(row => row.sid), ['other-session']);
    assert.equal((await request(base, '/auth/reset-password', { token: reset, password: 'another password' })).status, 400);
    assert.equal((await request(base, '/auth/verify-email', { token: verify })).status, 200);
    assert.equal((await request(base, '/auth/verify-email', { token: verify })).status, 400);
  });
});
test('verification resend is authenticated and latest links replace earlier messages', async () => {
  const f = await routeFixture();
  await serve(f.app, async base => {
    const status = await (await fetch(base + '/api/account/status')).json();
    assert.deepEqual(status, { emailVerified: false, localAccount: true, previewMode: true, emailAvailable: true });
    await request(base, '/account/resend-verification', {});
    await request(base, '/account/resend-verification', {});
    assert.equal(f.deliveries.length, 2);
    assert.equal(await f.actions.verifyAccountEmail(f.deliveries[0][2]), false);
    assert.equal(await f.actions.verifyAccountEmail(f.deliveries[1][2]), true);
    await request(base, '/account/resend-verification', {});
    assert.equal(f.deliveries.length, 2);
    assert.equal((await (await fetch(base + '/api/account/status')).json()).emailVerified, true);
  });
});
test('provider accounts cannot be deleted using a guessed password', async () => {
  const f = await routeFixture();
  f.rows.users[0].passwordHash = null;
  await serve(f.app, async base => {
    assert.equal((await request(base, '/account', { password: 'original password', confirmation: 'owner@example.com' }, 'DELETE')).status, 409);
    assert.equal(f.rows.users.length, 2);
  });
});

test('Roleplay voice preference is owner locked, field-only, same-origin, and preserves unavailable choices', async () => {
  const previousOpenAi = process.env.OPENAI_API_KEY;
  const previousElevenKey = process.env.ELEVENLABS_API_KEY;
  const previousElevenVoice = process.env.ELEVENLABS_VOICE_ID;
  delete process.env.OPENAI_API_KEY;
  delete process.env.ELEVENLABS_API_KEY;
  delete process.env.ELEVENLABS_VOICE_ID;
  try {
    const f = await routeFixture();
    f.rows.preferences.push({ userId: 'owner', weeklyGoal: 4, audience: 'Leaders', roleplayVoiceProvider: 'browser' });
    await serve(f.app, async base => {
      const initial = await fetch(base + '/api/account/roleplay-voice');
      assert.equal(initial.status, 200);
      assert.equal(initial.headers.get('cache-control'), 'private, no-store');
      assert.deepEqual(await initial.json(), { savedProvider: 'browser', effectiveProvider: 'browser', availableProviders: ['browser'] });
      assert.equal((await request(base, '/account/roleplay-voice', { provider: 'browser' }, 'PATCH', { 'sec-fetch-site': 'cross-site' })).status, 403);
      assert.equal((await request(base, '/account/roleplay-voice', { provider: 'browser', voice: 'override' }, 'PATCH')).status, 400);
      assert.equal((await request(base, '/account/roleplay-voice', { provider: 'openai' }, 'PATCH')).status, 400);

      process.env.OPENAI_API_KEY = 'test-only-key';
      const locksBefore = f.locks();
      const saved = await request(base, '/account/roleplay-voice', { provider: 'openai' }, 'PATCH');
      assert.equal(saved.status, 200);
      assert.deepEqual(await saved.json(), { savedProvider: 'openai', effectiveProvider: 'openai', availableProviders: ['browser', 'openai'] });
      assert.ok(f.locks() > locksBefore);
      assert.equal(f.rows.preferences.length, 1);
      assert.deepEqual(f.rows.preferences[0], { userId: 'owner', weeklyGoal: 4, audience: 'Leaders', roleplayVoiceProvider: 'openai' });

      delete process.env.OPENAI_API_KEY;
      assert.deepEqual(await (await fetch(base + '/api/account/roleplay-voice')).json(), { savedProvider: 'openai', effectiveProvider: 'browser', availableProviders: ['browser'] });
    });
  } finally {
    if (previousOpenAi === undefined) delete process.env.OPENAI_API_KEY; else process.env.OPENAI_API_KEY = previousOpenAi;
    if (previousElevenKey === undefined) delete process.env.ELEVENLABS_API_KEY; else process.env.ELEVENLABS_API_KEY = previousElevenKey;
    if (previousElevenVoice === undefined) delete process.env.ELEVENLABS_VOICE_ID; else process.env.ELEVENLABS_VOICE_ID = previousElevenVoice;
  }
});

test('a login completing after password reset cannot authenticate with stale credentials', async () => {
  const f = databaseFixture();
  f.rows.users.push({ id: 'owner', passwordHash: 'new-password-hash' });
  const { createHash } = createRequire(import.meta.url)('node:crypto');
  const oldVersion = createHash('sha256').update('old-password-hash').digest('hex');
  f.rows.sessions.push({ sid: 'late-login', expire: new Date(Date.now() + 60000), sess: { user: { id: 'owner' }, access_token: 'local-password', credentialVersion: oldVersion } });
  const auth = await load('../artifacts/api-server/src/lib/auth.ts', { '@workspace/db': { db: f.db, ...f.tables }, 'drizzle-orm': f.orm });
  assert.equal(await auth.getSession('late-login'), null);
  assert.equal(f.rows.sessions.length, 0);
  const currentVersion = createHash('sha256').update('new-password-hash').digest('hex');
  f.rows.sessions.push({ sid: 'fresh-login', expire: new Date(Date.now() + 60000), sess: { user: { id: 'owner' }, access_token: 'local-password', credentialVersion: currentVersion } });
  assert.equal((await auth.getSession('fresh-login')).user.id, 'owner');
});

test('preserved accounts without a local password can set one with an owner email reset token', async () => {
  const f = await fixture(); f.rows.users[0].passwordHash = null;
  f.rows.reports.push({ id: 5, userId: 'owner', audioUrl: '/uploads/existing.webm' });
  const token = await f.actions.issueAccountAction('owner', 'reset');
  assert.equal(await f.actions.resetAccountPassword(token, 'new standalone password'), true);
  assert.equal(await f.passwords.verifyPassword('new standalone password', f.rows.users[0].passwordHash), true);
  assert.equal(f.rows.reports.length, 1);
  assert.deepEqual(f.rows.sessions.map(row => row.sid), ['other-session']);
});
