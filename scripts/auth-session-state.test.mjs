import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { test } from 'node:test';

const requireApi = createRequire(
  new URL('../artifacts/api-server/package.json', import.meta.url),
);
const requireFront = createRequire(
  new URL('../artifacts/speakup/package.json', import.meta.url),
);
const { transform } = requireApi('esbuild');
const { QueryClient } = requireFront('@tanstack/react-query');

async function load(relative, modules = {}, globals = {}) {
  const source = await readFile(new URL(relative, import.meta.url), 'utf8');
  const { code } = await transform(source, {
    loader: relative.endsWith('.tsx') ? 'tsx' : 'ts',
    format: 'cjs',
    jsx: 'automatic',
  });
  const module = { exports: {} };
  const context = {
    module,
    exports: module.exports,
    require: (name) => (name in modules ? modules[name] : requireFront(name)),
    ...globals,
  };
  new Function(...Object.keys(context), code)(...Object.values(context));
  return module.exports;
}

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function storage(entries = []) {
  const values = new Map(entries);
  return {
    values,
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: (key) => values.delete(key),
  };
}

function nodes(node) {
  if (Array.isArray(node)) return node.flatMap(nodes);
  if (!node || typeof node !== 'object') return [];
  return [node, ...nodes(node.props?.children)];
}

function text(node) {
  if (Array.isArray(node)) return node.map(text).join('');
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (!node || typeof node !== 'object') return '';
  return text(node.props?.children);
}

test('auth consumers share one in-flight request and the fresh query cache', async () => {
  const auth = await load('../lib/auth-web/src/auth-query.ts');
  const client = new QueryClient();
  let calls = 0;
  const user = {
    id: 'speaker-1',
    email: 'speaker@example.com',
    firstName: 'Sam',
    lastName: null,
    profileImageUrl: null,
  };
  const fetcher = async () => {
    calls += 1;
    await new Promise((resolve) => setTimeout(resolve, 5));
    return jsonResponse({ user });
  };
  const options = auth.getAuthQueryOptions(fetcher);

  const [first, second] = await Promise.all([
    client.fetchQuery(options),
    client.fetchQuery(options),
  ]);
  const cached = await client.fetchQuery(auth.getAuthQueryOptions(fetcher));

  assert.equal(calls, 1);
  assert.deepEqual(first, second);
  assert.deepEqual(cached.user, user);

  auth.setCachedAuthUser(client, null);
  assert.deepEqual(client.getQueryData(auth.AUTH_QUERY_KEY), { user: null });
  client.clear();
});

test('401 and 403 are logged-out states while 5xx and network failures are unavailable', async () => {
  const auth = await load('../lib/auth-web/src/auth-query.ts');
  assert.deepEqual(
    await auth.fetchAuthUser(async () => new Response('', { status: 401 })),
    { user: null },
  );
  assert.deepEqual(
    await auth.fetchAuthUser(async () => new Response('', { status: 403 })),
    { user: null },
  );

  await assert.rejects(
    auth.fetchAuthUser(async () => jsonResponse({ error: 'down' }, 503)),
    (error) =>
      error instanceof auth.AuthRequestError && error.status === 503,
  );
  await assert.rejects(
    auth.fetchAuthUser(async () => {
      throw new TypeError('offline');
    }),
    (error) =>
      error instanceof auth.AuthRequestError && error.status === undefined,
  );

  const user = { id: 'known-user' };
  assert.equal(auth.getAuthStatus({ user }, false, true), 'authenticated');
  assert.equal(auth.getAuthStatus(undefined, false, true), 'unavailable');
  assert.equal(
    auth.getAuthStatus({ user: null }, false, false),
    'unauthenticated',
  );
  assert.equal(
    auth.getAuthStatus({ user: null }, false, true),
    'unavailable',
  );
});

test('return paths accept only local non-login paths and are consumed once', async () => {
  const paths = await load('../lib/auth-web/src/return-path.ts');
  const session = storage();

  assert.equal(
    paths.validateReturnPath('/analysis/42?compare=17'),
    '/analysis/42?compare=17',
  );
  for (const unsafe of [
    'https://example.com/dashboard',
    '//example.com/dashboard',
    '/login',
    '/app/login?next=/dashboard',
    '/dashboard#private',
    '/dashboard\\example.com',
  ]) {
    assert.equal(paths.validateReturnPath(unsafe), null);
  }

  assert.equal(paths.storeReturnPath('/history?page=2', session), true);
  assert.equal(paths.consumeReturnPath(session), '/history?page=2');
  assert.equal(session.values.has(paths.AUTH_RETURN_PATH_KEY), false);
  assert.equal(paths.consumeReturnPath(session), '/dashboard');

  session.setItem(paths.AUTH_RETURN_PATH_KEY, 'https://example.com');
  assert.equal(paths.consumeReturnPath(session), '/dashboard');
  assert.equal(session.values.has(paths.AUTH_RETURN_PATH_KEY), false);

  const blocked = {
    getItem() {
      throw new Error('blocked');
    },
    setItem() {
      throw new Error('blocked');
    },
    removeItem() {
      throw new Error('blocked');
    },
  };
  assert.equal(paths.storeReturnPath('/history', blocked), false);
  assert.equal(paths.consumeReturnPath(blocked), '/dashboard');
});

function hooks() {
  const values = [];
  let index = 0;
  return {
    reset() {
      index = 0;
    },
    React: {
      useState(initial) {
        const slot = index++;
        if (!(slot in values)) {
          values[slot] = typeof initial === 'function' ? initial() : initial;
        }
        return [
          values[slot],
          (next) => {
            values[slot] =
              typeof next === 'function' ? next(values[slot]) : next;
          },
        ];
      },
      useEffect() {},
      useRef(initial) {
        return { current: initial };
      },
    },
  };
}

test('successful local login updates shared auth and opens the consumed return path', async () => {
  const session = storage([
    ['speakup_current_topic', 'private topic'],
    ['speakup_practice_goal', 'private goal'],
    ['speakup_auth_return_to', '/analysis/42?compare=17'],
    ['unrelated', 'keep'],
  ]);
  let destination;
  let updatedUser;
  const window = {
    sessionStorage: session,
    location: {
      href: 'http://localhost/login',
      hash: '',
      pathname: '/login',
      search: '',
      assign(value) {
        destination = value;
      },
    },
    history: { replaceState() {} },
  };
  const paths = await load('../lib/auth-web/src/return-path.ts', {}, { window });
  const localData = await load('../lib/auth-web/src/local-data.ts', {}, { window });
  const state = hooks();
  const jsx = (type, props) => ({ type, props });
  const icons = Object.fromEntries(
    [
      'ArrowLeft',
      'ArrowRight',
      'AudioLines',
      'Loader2',
      'MailCheck',
      'Mic',
      'ShieldCheck',
      'Target',
    ].map((name) => [name, name]),
  );
  const login = await load(
    '../artifacts/speakup/src/pages/Login.tsx',
    {
      react: state.React,
      'react/jsx-runtime': { jsx, jsxs: jsx, Fragment: 'Fragment' },
      '@workspace/auth-web': {
        ...paths,
        ...localData,
        useAuth: () => ({
          isAuthenticated: false,
          isLoading: false,
          setUser(user) {
            updatedUser = user;
          },
        }),
      },
      '@/lib/account-local-data': { accountDeletionNotice: () => '' },
      '@/components/ui/button': { Button: 'button' },
      '@/components/ui/input': { Input: 'input' },
      '@/components/ui/label': { Label: 'label' },
      'lucide-react': icons,
      wouter: { Link: 'a' },
    },
    {
      window,
      URL,
      URLSearchParams,
      FormData: class {
        get(key) {
          if (key === 'email') return 'speaker@example.com';
          if (key === 'password') return 'strong password';
          return null;
        }
      },
      fetch: async () =>
        jsonResponse({
          user: {
            id: 'speaker-1',
            email: 'speaker@example.com',
            firstName: null,
            lastName: null,
            profileImageUrl: null,
          },
        }),
    },
  );

  state.reset();
  const tree = login.default();
  const form = nodes(tree).find((node) => node.type === 'form');
  await form.props.onSubmit({ preventDefault() {}, currentTarget: {} });

  assert.equal(updatedUser.id, 'speaker-1');
  assert.equal(destination, '/analysis/42?compare=17');
  assert.deepEqual([...session.values], [['unrelated', 'keep']]);
});

test('a transient auth failure renders a retryable protected-route alert, not login', async () => {
  const jsx = (type, props) => ({ type, props });
  class Component {
    constructor(props) {
      this.props = props;
    }
  }
  const React = {
    Component,
    Suspense: 'Suspense',
    lazy: () => 'LazyPage',
  };
  let authState;
  let retryCount = 0;
  let storedPath;
  const app = await load(
    '../artifacts/speakup/src/App.tsx',
    {
      react: React,
      'react/jsx-runtime': { jsx, jsxs: jsx, Fragment: 'Fragment' },
      '@tanstack/react-query': {
        QueryClient: class {},
        QueryClientProvider: 'QueryClientProvider',
      },
      '@workspace/auth-web': {
        AuthProvider: 'AuthProvider',
        useAuth: () => authState,
        storeReturnPath(path) {
          storedPath = path;
        },
      },
      '@/components/ThemeProvider': { ThemeProvider: 'ThemeProvider' },
      '@/pages/Landing': { __esModule: true, default: 'Landing' },
      '@/lib/route-metadata': {
        applyRouteMetadata() {},
        getRouteMetadata: () => ({}),
      },
      '@/components/layout/SidebarLayout': {
        SidebarLayout: 'SidebarLayout',
      },
      '@/components/ui/sonner': { Toaster: 'SonnerToaster' },
      '@/components/ui/toaster': { Toaster: 'Toaster' },
      '@/components/ui/tooltip': { TooltipProvider: 'TooltipProvider' },
      '@/pages/not-found': { __esModule: true, default: 'NotFound' },
      'lucide-react': { Loader2: 'Loader2' },
      wouter: {
        Redirect: 'Redirect',
        Route: 'Route',
        Router: 'Router',
        Switch: 'Switch',
      },
    },
    {
      window: {
        location: {
          pathname: '/history',
          search: '?page=2',
          reload() {},
        },
      },
    },
  );

  authState = {
    isAuthenticated: false,
    isLoading: false,
    isUnauthenticated: false,
    isUnavailable: true,
    isRefreshing: false,
    refresh: async () => {
      retryCount += 1;
    },
  };
  const protectedTree = app.ProtectedRoute({ component: 'Dashboard' });
  assert.equal(protectedTree.type, app.AuthUnavailable);
  const unavailable = protectedTree.type(protectedTree.props);
  const alert = nodes(unavailable).find((node) => node.props?.role === 'alert');
  const retry = nodes(unavailable).find((node) => node.type === 'button');
  assert.match(text(alert), /couldn't verify your session/i);
  assert.equal(retry.props.disabled, false);
  retry.props.onClick();
  assert.equal(retryCount, 1);
  assert.equal(storedPath, undefined);

  authState = {
    ...authState,
    isUnauthenticated: true,
    isUnavailable: false,
  };
  const redirect = app.ProtectedRoute({ component: 'Dashboard' });
  assert.equal(redirect.type, 'Redirect');
  assert.equal(redirect.props.to, '/login');
  assert.equal(storedPath, '/history?page=2');
});
