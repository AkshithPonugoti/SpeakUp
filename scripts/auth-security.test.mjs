import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile, mkdtemp, writeFile, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
const requireApi = createRequire(new URL('../artifacts/api-server/package.json', import.meta.url));
const { transform } = requireApi('esbuild');
const express = requireApi('express');
async function load(relativePath, modules = {}, globals = {}) {
  const source = await readFile(new URL(relativePath, import.meta.url), 'utf8');
  const { code } = await transform(source, { loader: 'ts', format: 'cjs' });
  const module = { exports: {} };
  const context = { module, exports: module.exports, require: name => name in modules ? modules[name] : createRequire(new URL(relativePath, import.meta.url))(name), Buffer, process, ...globals };
  new Function(...Object.keys(context), code)(...Object.values(context));
  return module.exports;
}
test('passwords use unique salts and reject incorrect passwords and malformed hashes', async () => {
  const passwords = await load('../artifacts/api-server/src/lib/passwords.ts');
  const first = await passwords.hashPassword('my secret password');
  const second = await passwords.hashPassword('my secret password');
  assert.notEqual(first, second);
  assert.ok(!first.includes('my secret password'));
  assert.equal(await passwords.verifyPassword('my secret password', first), true);
  assert.equal(await passwords.verifyPassword('another password', first), false);
  assert.equal(await passwords.verifyPassword('my secret password', 'invalid'), false);
});
test('account input normalizes email and enforces password and name bounds', async () => {
  const passwords = await load('../artifacts/api-server/src/lib/passwords.ts');
  assert.deepEqual(passwords.validateCredentials({ email: '  Speaker@Example.com ', password: 'my secret password', firstName: '  Speaker  ' }, true), { email: 'speaker@example.com', password: 'my secret password', firstName: 'Speaker' });
  for (const input of [{ email: 'broken', password: 'long password' }, { email: 'a@b.com', password: 'short' }, { email: 'a@b.com', password: 'a'.repeat(129) }, { email: 'a@b.com', password: 'long password', firstName: 'a'.repeat(81) }]) {
    assert.throws(() => passwords.validateCredentials(input, true));
  }
});
async function serve(app, run) {
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  try { return await run('http://127.0.0.1:' + server.address().port); }
  finally { await new Promise(resolve => server.close(resolve)); }
}
test('recording playback requires ownership and supports private byte ranges', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'speakup-audio-test-'));
  const filename = 'session-1234567890123-abcdef.webm';
  await writeFile(path.join(directory, filename), 'sample recording');
  const columns = { userId: 'userId', audioUrl: 'audioUrl', id: 'id' };
  const eq = (column, value) => ({ column, value });
  const router = await load('../artifacts/api-server/src/routes/recordings.ts', {
    '@workspace/db': { practiceSessionsTable: columns, db: { select() { return { from() { return { where(conditions) { const owns = conditions.some(c => c.column === 'userId' && c.value === 'owner') && conditions.some(c => c.column === 'audioUrl' && c.value === '/uploads/' + filename); return { limit: async () => owns ? [{ id: 1 }] : [] }; } }; } }; } } },
    'drizzle-orm': { eq, and: (...conditions) => conditions },
    '../lib/storage': { recordingsDirectory: directory },
    path: { ...path, resolve: () => directory },
  });
  try {
    for (const [user, expected] of [[null, 401], ['other', 404], ['owner', 206]]) {
      const app = express();
      app.use((req, _res, next) => { req.isAuthenticated = () => !!user; req.user = user ? { id: user } : undefined; next(); });
      app.use('/uploads', router.default);
      await serve(app, async base => {
        const response = await fetch(base + '/uploads/' + filename, { headers: { range: 'bytes=0-5' } });
        assert.equal(response.status, expected);
        if (user === 'owner') { assert.equal(await response.text(), 'sample'); assert.equal(response.headers.get('cache-control'), 'private, no-store'); }
        assert.equal((await fetch(base + '/uploads/secret.txt')).status, user ? 404 : 401);
      });
    }
  } finally { await rm(directory, { recursive: true, force: true }); }
});


async function accountFixture(nodeEnv = 'development', failDatabase = false) {
  const passwords = await load('../artifacts/api-server/src/lib/passwords.ts');
  const users = new Map();
  const sessions = [];
  const router = await load('../artifacts/api-server/src/routes/auth.ts', {
    '@workspace/api-zod': { GetCurrentAuthUserResponse: { parse: value => value } },
    '@workspace/db': { usersTable: { email: 'email', id: 'id' }, db: {
      select() { if (failDatabase) throw new Error('private database details'); return { from() { return { where(condition) { return { limit: async () => users.has(condition.value) ? [users.get(condition.value)] : [] }; } }; } }; },
      insert() { return { values(user) { return { onConflictDoNothing() { return { returning: async () => { if (users.has(user.email)) return []; const saved = { id: 'account-' + users.size, lastName: null, profileImageUrl: null, ...user }; users.set(user.email, saved); return [saved]; } }; } }; } }; },
    } },
    'drizzle-orm': { eq: (column, value) => ({ column, value }) },
    '../lib/passwords': passwords,
    '../lib/account-actions': { issueAccountAction: async () => 'test-verification-token' },
    '../lib/email-preview': { isEmailAvailable: () => true, isEmailPreviewMode: () => true, writeAccountEmail: async () => {} },
    '../lib/auth': { SESSION_COOKIE: 'sid', SESSION_TTL: 604800000, getSessionId: () => undefined, createSession: async data => { sessions.push(data); return 'private-session-' + sessions.length; }, deleteSession: async () => {}, clearSession: async () => {}, getSession: async () => null },
  }, { process: { env: { NODE_ENV: nodeEnv } } });
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.isAuthenticated = () => false; next(); });
  app.use('/api', router.default);
  return { app, users, sessions };
}
const accountBody = { email: '  Person@Example.com ', password: 'personal passphrase', firstName: 'Person' };
function postAuth(base, route, body, headers = {}) { return fetch(base + '/api/auth/' + route, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) }); }
test('register and sign in create individual sessions without returning password hashes', async () => {
  const fixture = await accountFixture();
  await serve(fixture.app, async base => {
    const registered = await postAuth(base, 'register', accountBody);
    assert.equal(registered.status, 200);
    const body = await registered.json();
    assert.equal(body.user.email, 'person@example.com');
    assert.equal('passwordHash' in body.user, false);
    const cookie = registered.headers.get('set-cookie');
    assert.match(cookie, /HttpOnly/);
    assert.match(cookie, /SameSite=Lax/);
    assert.equal(fixture.sessions[0].user.id, body.user.id);
    assert.ok(fixture.users.get('person@example.com').passwordHash.startsWith('scrypt$'));
    const login = await postAuth(base, 'login', accountBody);
    assert.equal(login.status, 200);
    assert.equal((await login.json()).user.id, body.user.id);
    const duplicate = await postAuth(base, 'register', accountBody);
    assert.equal(duplicate.status, 409);
    assert.equal(fixture.users.size, 1);
    assert.equal(fixture.sessions.length, 2);
    const second = await postAuth(base, 'register', { ...accountBody, email: 'second@example.com' });
    assert.notEqual((await second.json()).user.id, body.user.id);
  });
});
test('wrong password and unknown account return the same generic error without a session', async () => {
  const fixture = await accountFixture();
  await serve(fixture.app, async base => {
    await postAuth(base, 'register', accountBody);
    const wrong = await postAuth(base, 'login', { ...accountBody, password: 'wrong passphrase' });
    const unknown = await postAuth(base, 'login', { ...accountBody, email: 'missing@example.com' });
    assert.equal(wrong.status, 401);
    assert.equal(unknown.status, 401);
    assert.deepEqual(await wrong.json(), await unknown.json());
    assert.equal(fixture.sessions.length, 1);
  });
});
test('local login redirects to the account page and cross-site login is rejected', async () => {
  const fixture = await accountFixture();
  await serve(fixture.app, async base => {
    const response = await fetch(base + '/api/login', { redirect: 'manual' });
    assert.equal(response.headers.get('location'), '/login');
    assert.equal(response.headers.get('set-cookie'), null);
    assert.equal((await postAuth(base, 'register', accountBody, { 'sec-fetch-site': 'cross-site', Origin: 'https://another.example' })).status, 403);
    assert.equal(fixture.users.size, 0);
  });
});
test('authentication attempts are limited and production cookies require HTTPS', async () => {
  const fixture = await accountFixture('production');
  await serve(fixture.app, async base => {
    const response = await postAuth(base, 'register', accountBody);
    assert.match(response.headers.get('set-cookie'), /Secure/);
    for (let attempt = 0; attempt < 9; attempt++) await postAuth(base, 'login', { email: accountBody.email, password: 'invalid' });
    const limited = await postAuth(base, 'login', accountBody);
    assert.equal(limited.status, 429);
    assert.ok(Number(limited.headers.get('retry-after')) > 0);
    assert.equal(fixture.sessions.length, 1);
  });
});
test('legacy shared demo sessions are invalidated without changing their saved data', async () => {
  let deleted = 0;
  const auth = await load('../artifacts/api-server/src/lib/auth.ts', {
    '@workspace/db': { sessionsTable: { sid: 'sid' }, db: { select() { return { from() { return { where: async () => [{ expire: new Date(Date.now() + 60000), sess: { user: { id: 'mock-user-123' }, access_token: 'mock-access-token' } }] }; } }; }, delete() { return { where: async () => { deleted++; } }; } } },
    'drizzle-orm': { eq: () => ({}) },
  });
  assert.equal(await auth.getSession('old-shared-session'), null);
  assert.equal(deleted, 1);
});

test('database failure returns a safe JSON sign-in error', async () => {
  const fixture = await accountFixture('development', true);
  await serve(fixture.app, async base => {
    const response = await postAuth(base, 'login', accountBody);
    assert.equal(response.status, 503);
    assert.equal((await response.json()).error, 'Unable to sign in right now. Please try again.');
  });
});
