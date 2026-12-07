import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
const requireApi = createRequire(new URL('../artifacts/api-server/package.json', import.meta.url));
const { transform } = requireApi('esbuild');

async function load(relative, mocks = {}) {
  const input = await readFile(new URL(relative, import.meta.url), 'utf8');
  const { code } = await transform(input, { loader: 'ts', format: 'cjs' });
  const module = { exports: {} };
  const localRequire = createRequire(new URL(relative, import.meta.url));
  new Function("module", "exports", "require", code)(
    module,
    module.exports,
    (name) => (name in mocks ? mocks[name] : localRequire(name)),
  );
  return module.exports;
}

test("security headers middleware sets safe headers and passes through", async () => {
  const { securityHeaders } = await load("../artifacts/api-server/src/lib/security-headers.ts");
  const headers = {};
  const res = {
    setHeader: (name, value) => { headers[name] = value; },
  };
  let nextCalled = false;
  securityHeaders({}, res, () => { nextCalled = true; });
  assert.equal(nextCalled, true);
  const lower = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
  assert.equal(lower["x-content-type-options"], "nosniff");
  assert.equal(lower["referrer-policy"], "strict-origin-when-cross-origin");
  assert.equal(lower["x-frame-options"], "DENY");
});
