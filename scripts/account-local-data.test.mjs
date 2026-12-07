import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
const requireApi = createRequire(new URL('../artifacts/api-server/package.json', import.meta.url));
const requireApp = createRequire(new URL('../artifacts/speakup/package.json', import.meta.url));
const { transform } = requireApi('esbuild');
const { QueryClient } = requireApp('@tanstack/react-query');
async function load(relative, modules = {}, globals = {}) {
  let source;
  try { source = await readFile(new URL(relative, import.meta.url), 'utf8'); }
  catch (error) { if (error.code === 'ENOENT') return {}; throw error; }
  const { code } = await transform(source, { loader: relative.endsWith('.tsx') ? 'tsx' : 'ts', format: 'cjs', jsx: 'automatic' });
  const module = { exports: {} };
  const context = { module, exports: module.exports, require: name => name in modules ? modules[name] : requireApp(name), ...globals };
  new Function(...Object.keys(context), code)(...Object.values(context));
  return module.exports;
}
function storage(entries) {
  const values = new Map(entries);
  return { values, getItem: key => values.get(key) ?? null, removeItem: key => values.delete(key), setItem: (key, value) => values.set(key, value) };
}
const handoffEntries = [['speakup_current_topic','private topic'], ['speakup_practice_goal','private goal'], ['speakup_retry_session','17'], ['speakup_practice_mode','storytelling'], ['unrelated','keep']];
function indexedDb(rows) {
  return { open() {
    const request = {};
    queueMicrotask(() => {
      request.result = { close() {}, transaction() {
        const tx = { objectStore() { return { delete(userId) { const result = {}; queueMicrotask(() => { rows.delete(userId); tx.oncomplete(); }); return result; } }; } };
        return tx;
      } }; request.onsuccess();
    }); return request;
  } };
}
test('handoff cleanup removes private keys while retaining unrelated storage and saved drafts', async () => {
  const sessionStorage = storage(handoffEntries);
  const drafts = new Map([['owner', 'keep draft'], ['other', 'other draft']]);
  const helper = await load('../lib/auth-web/src/local-data.ts', {}, { window: { sessionStorage } });
  assert.equal(typeof helper.clearPracticeHandoff, 'function', 'account transitions must clear unscoped practice handoffs');
  assert.equal(helper.clearPracticeHandoff(), true);
  assert.deepEqual([...sessionStorage.values], [['unrelated','keep']]);
  assert.equal(drafts.size, 2);
});
test('account deletion removes only owner draft/completions, all handoffs and private query caches', async () => {
  const sessionStorage = storage(handoffEntries);
  const localStorage = storage([['speakup_completed_exercises:owner','private'], ['speakup_completed_exercises:other','other'], ['theme','dark']]);
  const rows = new Map([['owner','private draft'], ['other','other draft']]);
  const handoff = await load('../lib/auth-web/src/local-data.ts', {}, { window: { sessionStorage } });
  const drafts = await load('../artifacts/speakup/src/lib/recording-drafts.ts', {}, { globalThis: { indexedDB: indexedDb(rows) } });
  const helper = await load('../artifacts/speakup/src/lib/account-local-data.ts', { '@workspace/auth-web': handoff, './recording-drafts': drafts }, { window: { sessionStorage, localStorage } });
  assert.equal(typeof helper.deleteLocalAccountData, 'function', 'account deletion must clean browser practice data');
  const client = new QueryClient(); client.setQueryData(['private-report'], { transcript: 'private' });
  assert.equal(await helper.deleteLocalAccountData('owner', client), false);
  assert.deepEqual([...rows], [['other','other draft']]);
  assert.deepEqual([...localStorage.values], [['speakup_completed_exercises:other','other'], ['theme','dark']]);
  assert.deepEqual([...sessionStorage.values], [['unrelated','keep']]);
  assert.equal(client.getQueryData(['private-report']), undefined);
});
test('failed browser cleanup still clears caches and produces accurate login notices', async () => {
  const helper = await load('../artifacts/speakup/src/lib/account-local-data.ts', {
    '@workspace/auth-web': { clearPracticeHandoff: () => false },
    './recording-drafts': { createRecordingDraftStore: () => ({ delete: async () => { throw new Error('Blocked storage'); } }) },
  }, { window: { localStorage: { removeItem() { throw new Error('Blocked storage'); } } } });
  assert.equal(typeof helper.deleteLocalAccountData, 'function');
  const client = new QueryClient(); client.setQueryData(['private-report'], 'private');
  assert.equal(await helper.deleteLocalAccountData('owner', client), true);
  assert.equal(client.getQueryData(['private-report']), undefined);
  assert.equal(helper.accountDeletionDestination(false, false), '/login?account=deleted');
  assert.equal(helper.accountDeletionDestination(true, false), '/login?account=deleted&cleanup=server');
  assert.equal(helper.accountDeletionDestination(false, true), '/login?account=deleted&cleanup=browser');
  assert.equal(helper.accountDeletionDestination(true, true), '/login?account=deleted&cleanup=server-and-browser');
  assert.match(helper.accountDeletionNotice('server-and-browser'), /browser/);
  assert.match(helper.accountDeletionNotice('server-and-browser'), /server/);
});
function hooks() {
  const values = []; let index = 0;
  return { reset: () => { index = 0; }, React: {
    useState(initial) { const slot = index++; if (!(slot in values)) values[slot] = typeof initial === 'function' ? initial() : initial; return [values[slot], value => { values[slot] = typeof value === 'function' ? value(values[slot]) : value; }]; },
    useEffect() {}, useCallback: value => value,
  } };
}
function nodes(node) {
  if (!node || typeof node !== 'object') return [];
  const children = Array.isArray(node.props?.children) ? node.props.children.flat(Infinity) : [node.props?.children];
  return [node, ...children.flatMap(nodes)];
}
async function viewFixture(relative, modules, globals = {}) {
  const state = hooks();
  const jsx = (type, props) => ({ type, props });
  const ui = {};
  for (const [file, names] of Object.entries({ button:['Button'], input:['Input'], label:['Label'], badge:['Badge'], card:['Card','CardContent','CardDescription','CardHeader','CardTitle'] })) ui['@/components/ui/' + file] = Object.fromEntries(names.map(name => [name,name]));
  const component = await load(relative, { react: state.React, 'react/jsx-runtime': { jsx, jsxs: jsx }, 'lucide-react': {}, wouter: { Link:'Link', Redirect:'Redirect' }, ...ui, ...modules }, globals);
  return { render: () => { state.reset(); return component.default(); } };
}
test('logout clears handoffs before navigation and does not delete persistent owner drafts', async () => {
  const sessionStorage = storage(handoffEntries);
  const window = { sessionStorage, location: { href: '' } };
  const helper = await load('../lib/auth-web/src/local-data.ts', {}, { window });
  const state = hooks();
  const auth = await load('../lib/auth-web/src/use-auth.ts', { react: state.React, './local-data': helper }, { window });
  auth.useAuth().logout();
  assert.deepEqual([...sessionStorage.values], [['unrelated','keep']]);
  assert.match(window.location.href, /^\/api\/logout/);
});
test('successful local sign-in clears another account handoff before opening dashboard', async () => {
  const sessionStorage = storage(handoffEntries);
  let destination;
  const window = { sessionStorage, location: { hash:'', pathname:'/login', search:'', href:'http://localhost/login', assign: value => { destination = value; } }, history: { replaceState() {} } };
  const helper = await load('../lib/auth-web/src/local-data.ts', {}, { window });
  const view = await viewFixture('../artifacts/speakup/src/pages/Login.tsx', { '@workspace/auth-web': { useAuth: () => ({ isAuthenticated:false, isLoading:false }), ...helper }, '@/lib/account-local-data': { accountDeletionNotice: () => '' } }, { window, URLSearchParams, URL, FormData: class { get(key) { return key === 'email' ? 'other@example.com' : 'new password'; } }, fetch: async () => ({ ok:true, json:async () => ({ user: { id:'other' } }) }) });
  const form = nodes(view.render()).find(node => node.type === 'form');
  await form.props.onSubmit({ preventDefault() {}, currentTarget: {} });
  assert.deepEqual([...sessionStorage.values], [['unrelated','keep']]);
  assert.equal(destination, '/dashboard');
});
