import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import { test } from 'node:test';

const requireApi = createRequire(
  new URL('../artifacts/api-server/package.json', import.meta.url),
);
const requireFront = createRequire(
  new URL('../artifacts/speakup/package.json', import.meta.url),
);
const { transform } = requireApi('esbuild');
const React = requireFront('react');
const { renderToStaticMarkup } = requireFront('react-dom/server');
const jsxRuntime = requireFront('react/jsx-runtime');

async function source(relative) {
  return readFile(new URL(relative, import.meta.url), 'utf8');
}

async function load(relative, modules = {}) {
  const input = await source(relative);
  const { code } = await transform(input, {
    loader: relative.endsWith('.tsx') ? 'tsx' : 'ts',
    format: 'cjs',
    jsx: 'automatic',
  });
  const module = { exports: {} };
  const context = {
    module,
    exports: module.exports,
    require: (name) => (name in modules ? modules[name] : requireFront(name)),
  };
  new Function(...Object.keys(context), code)(...Object.values(context));
  return module.exports;
}

function documentFixture() {
  const tags = [];
  return {
    title: '',
    tags,
    head: { append: (tag) => tags.push(tag) },
    createElement: () => ({
      attributes: {},
      setAttribute(name, value) {
        this.attributes[name] = value;
      },
    }),
    querySelector(selector) {
      const match = selector.match(/^meta\[(name|property)="([^"]+)"\]$/);
      if (!match) return null;
      return tags.find((tag) => tag.attributes[match[1]] === match[2]) ?? null;
    },
  };
}

function rootFixture(initial = ['dark']) {
  const classes = new Set(initial);
  return {
    classes,
    style: {},
    classList: {
      add: (...names) => names.forEach((name) => classes.add(name)),
      remove: (...names) => names.forEach((name) => classes.delete(name)),
    },
  };
}

test('route metadata is specific, shared where appropriate, and private by default', async () => {
  const metadata = await load(
    '../artifacts/speakup/src/lib/route-metadata.ts',
  );
  const landing = metadata.getRouteMetadata('/');
  assert.equal(landing.robots, 'index, follow');
  assert.match(landing.title, /AI Public Speaking Coach/);

  const privateLocations = [
    '/login',
    '/dashboard',
    '/practice',
    '/record',
    '/analysis/session-7?compare=session-3',
    '/history',
    '/achievements',
    '/coaching',
    '/roleplay',
    '/profile',
    '/missing-page',
  ];
  for (const location of privateLocations) {
    const result = metadata.getRouteMetadata(location);
    assert.equal(result.robots, 'noindex, nofollow', location);
    assert.equal(result.keywords, landing.keywords, location);
    assert.notEqual(result.title, landing.title, location);
    assert.notEqual(result.description, landing.description, location);
  }

  const target = documentFixture();
  const login = metadata.getRouteMetadata('/login');
  metadata.applyRouteMetadata(login, target);
  const content = (attribute, key) =>
    target.tags.find((tag) => tag.attributes[attribute] === key)?.attributes.content;
  assert.equal(target.title, login.title);
  assert.equal(content('name', 'robots'), 'noindex, nofollow');
  assert.equal(content('property', 'og:title'), login.title);
  assert.equal(content('name', 'twitter:description'), login.description);
  assert.equal(content('name', 'twitter:card'), 'summary');

  const session = metadata.getSessionRouteMetadata('  Quarterly   update  ');
  assert.equal(session.title, 'Quarterly update | SpeakUp speech report');
  assert.match(session.description, /Quarterly update/);
  assert.equal(session.robots, 'noindex, nofollow');
});

test('theme storage, system resolution, color-scheme, and first-paint bootstrap stay aligned', async () => {
  const [theme, html] = await Promise.all([
    load('../artifacts/speakup/src/components/ThemeProvider.tsx'),
    source('../artifacts/speakup/index.html'),
  ]);
  assert.equal(
    theme.readStoredTheme(
      { getItem: () => { throw new Error('blocked'); } },
      'vite-ui-theme',
      'dark',
    ),
    'dark',
  );
  assert.equal(
    theme.readStoredTheme({ getItem: () => 'invalid' }, 'vite-ui-theme', 'dark'),
    'dark',
  );

  const root = rootFixture();
  theme.applyTheme(root, 'system', false);
  assert.deepEqual([...root.classes], ['light']);
  assert.equal(root.style.colorScheme, 'light');
  theme.applyTheme(root, 'system', true);
  assert.deepEqual([...root.classes], ['dark']);
  assert.equal(root.style.colorScheme, 'dark');

  const bootstrap = html.match(/<script>([\s\S]*?)<\/script>/)?.[1];
  assert.ok(bootstrap, 'inline theme bootstrap exists');
  const bootRoot = rootFixture();
  runInNewContext(bootstrap, {
    document: { documentElement: bootRoot },
    localStorage: { getItem: () => 'system' },
    window: { matchMedia: () => ({ matches: false }) },
  });
  assert.deepEqual([...bootRoot.classes], ['light']);
  assert.equal(bootRoot.style.colorScheme, 'light');

  const guardedRoot = rootFixture();
  assert.doesNotThrow(() =>
    runInNewContext(bootstrap, {
      document: { documentElement: guardedRoot },
      localStorage: { getItem: () => { throw new Error('blocked'); } },
      window: { matchMedia: () => ({ matches: false }) },
    }),
  );
  assert.deepEqual([...guardedRoot.classes], ['dark']);

  const themeSource = await source(
    '../artifacts/speakup/src/components/ThemeProvider.tsx',
  );
  assert.match(themeSource, /media\.addEventListener\("change", updateTheme\)/);
  assert.match(themeSource, /media\.removeEventListener\("change", updateTheme\)/);
});

test('fluid heading utilities are bounded and used by every owned public page', async () => {
  const [css, landing, login, notFound] = await Promise.all([
    source('../artifacts/speakup/src/index.css'),
    source('../artifacts/speakup/src/pages/Landing.tsx'),
    source('../artifacts/speakup/src/pages/Login.tsx'),
    source('../artifacts/speakup/src/pages/not-found.tsx'),
  ]);
  for (const utility of [
    'text-fluid-display',
    'text-fluid-heading',
    'text-fluid-page-title',
  ]) {
    assert.match(css, new RegExp(`\\.${utility}\\s*\\{[\\s\\S]*?clamp\\(`));
  }
  assert.match(landing, /<h1 className="text-fluid-display/);
  assert.match(login, /<h1 className="text-fluid-heading/);
  assert.match(login, /<h2 className="text-fluid-page-title/);
  assert.match(notFound, /<h1 className="text-fluid-page-title/);
  assert.match(
    login,
    /text-sm text-muted-foreground"><ShieldCheck[^>]*\/>Your sessions are private/,
  );
});

test('Landing keeps meaningful content during delayed and unavailable auth', async () => {
  let authState;
  const icon = ({ className }) =>
    React.createElement('span', { 'aria-hidden': 'true', className });
  const landing = await load('../artifacts/speakup/src/pages/Landing.tsx', {
    react: React,
    'react/jsx-runtime': jsxRuntime,
    '@workspace/auth-web': { useAuth: () => authState },
    wouter: { Redirect: ({ to }) => React.createElement('a', { href: to }) },
    '@/components/ui/button': {
      Button: ({ children, variant, size, ...props }) =>
        React.createElement('button', props, children),
    },
    'lucide-react': {
      Mic: icon,
      Target: icon,
      Zap: icon,
      ArrowRight: icon,
    },
  });

  authState = {
    isAuthenticated: false,
    isLoading: true,
    isUnavailable: false,
    isRefreshing: false,
    login() {},
    async refresh() {},
  };
  const pending = renderToStaticMarkup(React.createElement(landing.default));
  assert.match(pending, /Master the room before/);
  assert.match(pending, /Real-time Practice/);
  assert.doesNotMatch(pending, /Loading SpeakUp/);

  authState = { ...authState, isLoading: false, isUnavailable: true };
  const unavailable = renderToStaticMarkup(React.createElement(landing.default));
  assert.match(unavailable, /Master the room before/);
  assert.match(unavailable, /couldn&#x27;t check your session/i);
  assert.match(unavailable, /Try again/);
});

test('static shell avoids font blocking and keeps critical CSS and metadata minimal', async () => {
  const [html, css, app, sonner] = await Promise.all([
    source('../artifacts/speakup/index.html'),
    source('../artifacts/speakup/src/index.css'),
    source('../artifacts/speakup/src/App.tsx'),
    source('../artifacts/speakup/src/components/ui/sonner.tsx'),
  ]);
  assert.doesNotMatch(html, /fonts\.(?:googleapis|gstatic)\.com/i);
  assert.doesNotMatch(html, /rel="(?:preconnect|modulepreload)"/i);
  assert.doesNotMatch(html, /(?:og|twitter):image|rel="canonical"/i);
  assert.match(html, /name="twitter:card" content="summary"/);
  assert.match(css, /--app-font-sans: ui-sans-serif, system-ui/);
  assert.doesNotMatch(css, /['"]Inter['"]/);
  assert.doesNotMatch(css, /@plugin\s+["']@tailwindcss\/typography/);
  assert.match(css, /@media \(prefers-color-scheme: dark\)/);

  const critical = html.match(/<style>([\s\S]*?)<\/style>/)?.[1] ?? '';
  assert.ok(critical.length > 0 && critical.length < 1200);
  assert.match(critical, /background:/);
  assert.match(critical, /color:/);
  assert.match(critical, /min-height:/);
  assert.match(critical, /\.skip-link/);

  assert.match(css, /\.dark\s*\{[\s\S]*?--destructive-text: 0 85% 72%/);
  assert.match(css, /\.text-destructive\s*\{\s*color: hsl\(var\(--destructive-text\)\)/);
  assert.match(css, /\[data-close-button\][\s\S]*?color: hsl\(var\(--popover-foreground\)\)/);
  assert.match(sonner, /closeButton:[\s\S]*?text-popover-foreground/);

  assert.doesNotMatch(app, /components\/ui\/toaster/);
  assert.doesNotMatch(app, /components\/ui\/tooltip/);
  assert.doesNotMatch(app, /const Landing = lazy/);
  assert.match(app, /import Landing from '@\/pages\/Landing'/);
  assert.match(app, /const SidebarLayout = lazy/);
  assert.match(app, /<SidebarLayout>[\s\S]*?<Suspense fallback=\{<PrivatePageLoading \/>\}>/);
  assert.match(app, /applyRouteMetadata\(getRouteMetadata\(location\)\)/);
});
