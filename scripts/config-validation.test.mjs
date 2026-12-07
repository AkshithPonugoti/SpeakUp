import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";

const requireApi = createRequire(new URL("../artifacts/api-server/package.json", import.meta.url));
const { transform } = requireApi("esbuild");

async function load(relative, mocks = {}) {
  const input = await readFile(new URL(relative, import.meta.url), "utf8");
  const { code } = await transform(input, { loader: "ts", format: "cjs" });
  const module = { exports: {} };
  const localRequire = createRequire(new URL(relative, import.meta.url));
  new Function("module", "exports", "require", code)(
    module,
    module.exports,
    (name) => (name in mocks ? mocks[name] : localRequire(name)),
  );
  return module.exports;
}

const baseEnv = {
  NODE_ENV: "development",
  PORT: "8080",
  DATABASE_URL: "postgresql://postgres:strong-password@localhost:5432/speakup",
};

const storageMock = {
  "./storage": {
    resolveStorageRoot: (root, dir) => root ?? dir,
    apiPackageDirectory: "/app/artifacts/api-server",
  },
};

test("loadProductionConfig requires DATABASE_URL and PORT", async () => {
  const config = await load("../artifacts/api-server/src/lib/config.ts", storageMock);
  assert.throws(() => config.loadProductionConfig({}), /PORT/);
  assert.throws(
    () => config.loadProductionConfig({ ...baseEnv, DATABASE_URL: undefined }),
    /DATABASE_URL/,
  );
  assert.throws(() => config.loadProductionConfig({ ...baseEnv, PORT: "not-a-port" }), /PORT/);
});

test("development accepts insecure defaults and does not require HTTPS origin", async () => {
  const config = await load("../artifacts/api-server/src/lib/config.ts", storageMock);
  const resolved = config.loadProductionConfig({
    ...baseEnv,
    DATABASE_URL: "postgresql://postgres:password@localhost:5432/speakup",
    APP_ORIGIN: "http://localhost:23998",
  });
  assert.equal(resolved.isProduction, false);
  assert.equal(resolved.port, 8080);
  assert.equal(resolved.databaseUrl, "postgresql://postgres:password@localhost:5432/speakup");
});

test("production rejects insecure DATABASE_URL defaults without logging secrets", async () => {
  const config = await load("../artifacts/api-server/src/lib/config.ts", storageMock);
  const env = { ...baseEnv, NODE_ENV: "production" };
  for (const weak of [
    "postgresql://postgres:password@localhost:5432/speakup",
    "postgresql://postgres:speakup_local@localhost:5432/speakup",
  ]) {
    assert.throws(() => config.loadProductionConfig({ ...env, DATABASE_URL: weak }), /insecure/);
  }
  // Validation errors must never echo database credentials.
  try {
    config.loadProductionConfig({
      ...env,
      PORT: undefined,
      DATABASE_URL: "postgresql://admin:hunter2-secret@localhost:5432/db",
    });
    assert.fail("expected validation to throw");
  } catch (error) {
    const message = String(error.message);
    assert.ok(!message.includes("hunter2-secret"), "secret leaked: " + message);
    assert.ok(!message.includes("admin"), "username leaked: " + message);
  }
});

test("production rejects http:// APP_ORIGIN and accepts https://", async () => {
  const config = await load("../artifacts/api-server/src/lib/config.ts", storageMock);
  const env = { ...baseEnv, NODE_ENV: "production" };
  assert.throws(
    () => config.loadProductionConfig({ ...env, APP_ORIGIN: "http://example.com" }),
    /HTTPS/,
  );
  const resolved = config.loadProductionConfig({
    ...env,
    APP_ORIGIN: "https://speakup.example.com",
  });
  assert.equal(resolved.appOrigin, "https://speakup.example.com");
  assert.equal(resolved.isProduction, true);
});

test("optional providers are presence flags only, never mandatory", async () => {
  const config = await load("../artifacts/api-server/src/lib/config.ts", storageMock);
  const none = config.loadProductionConfig(baseEnv);
  assert.equal(none.hasOpenAI, false);
  assert.equal(none.hasGemini, false);
  assert.equal(none.hasAnthropic, false);
  assert.equal(none.hasElevenLabs, false);

  const all = config.loadProductionConfig({
    ...baseEnv,
    OPENAI_API_KEY: "sk-test",
    GEMINI_API_KEY: "AIza-test",
    ANTHROPIC_API_KEY: "sk-ant-test",
    ELEVENLABS_API_KEY: "el-test",
  });
  assert.equal(all.hasOpenAI, true);
  assert.equal(all.hasGemini, true);
  assert.equal(all.hasAnthropic, true);
  assert.equal(all.hasElevenLabs, true);
});

test("trust proxy parsing: default loopback and explicit values", async () => {
  const config = await load("../artifacts/api-server/src/lib/config.ts", storageMock);
  const get = (v) => config.getTrustedProxy({ ...baseEnv, TRUST_PROXY: v });
  assert.equal(get(undefined), "loopback");
  assert.equal(get(""), "loopback");
  assert.equal(get("true"), true);
  assert.equal(get("false"), false);
  assert.equal(get("loopback"), "loopback");
  assert.equal(get("linklocal"), "linklocal");
  assert.equal(get("uniquelocal"), "uniquelocal");
  assert.equal(get("10.0.0.0/8"), "10.0.0.0/8");
  assert.equal(get(" 1.2.3.4, 5.6.7.8 "), "1.2.3.4, 5.6.7.8");
});

test("resolved config contains no secret values", async () => {
  const config = await load("../artifacts/api-server/src/lib/config.ts", storageMock);
  const resolved = config.loadProductionConfig({
    ...baseEnv,
    OPENAI_API_KEY: "sk-secret-key-value",
    SMTP_PASSWORD: "smtp-secret",
  });
  const serialized = JSON.stringify(resolved);
  assert.equal(resolved.databaseUrl, baseEnv.DATABASE_URL);
  assert.ok(!serialized.includes("sk-secret-key-value"));
  assert.ok(!serialized.includes("smtp-secret"));
});
