import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { test } from "node:test";

const requireApi = createRequire(new URL("../artifacts/api-server/package.json", import.meta.url));
const { transform } = requireApi("esbuild");

async function load(relative, mocks = {}) {
  const input = await readFile(new URL(relative, import.meta.url), "utf8");
  const { code } = await transform(input, { loader: "ts", format: "cjs" });
  const module = { exports: {} };
  const localRequire = createRequire(new URL(relative, import.meta.url));
  new Function("module", "exports", "require", code)(module, module.exports, (name) => (name in mocks ? mocks[name] : localRequire(name)));
  return module.exports;
}

test("request id normalization accepts safe values and rejects malformed ones", async () => {
  const mod = await load("../artifacts/api-server/src/lib/request-id.ts");
  assert.equal(mod.normalizeRequestId("abc-123.DEF:xyz"), "abc-123.DEF:xyz");
  assert.equal(mod.normalizeRequestId("  trimmed  "), "trimmed");
  assert.equal(mod.normalizeRequestId(""), undefined);
  assert.equal(mod.normalizeRequestId("a".repeat(129)), undefined);
  assert.equal(mod.normalizeRequestId("bad value"), undefined);
  assert.equal(mod.normalizeRequestId("bad\nvalue"), undefined);
  assert.equal(mod.normalizeRequestId(123), undefined);
  const generated = mod.resolveRequestId(undefined);
  assert.match(generated, /^[0-9a-f-]{36}$/i);
  assert.equal(mod.resolveRequestId("safe-id"), "safe-id");
});

test("error classification is safe and does not leak sensitive content", async () => {
  const obs = await load("../artifacts/api-server/src/lib/observability.ts");
  assert.equal(obs.classifyError(Object.assign(new Error("timeout"), { status: 408 })), "timeout");
  assert.equal(obs.classifyError(Object.assign(new Error("rate"), { status: 429 })), "rate_limit");
  assert.equal(obs.classifyError(Object.assign(new Error("bad key"), { status: 401 })), "auth_config");
  assert.equal(obs.classifyError(Object.assign(new Error("bad request"), { status: 400 })), "validation");
  assert.equal(obs.classifyError(Object.assign(new Error("upstream"), { status: 503 })), "provider_server");
  assert.equal(obs.classifyError(new Error("socket hang up ECONNRESET")), "connection");
  assert.equal(obs.classifyError(Object.assign(new Error("aborted"), { name: "AbortError" })), "cancelled");
  assert.equal(obs.classifyError(new Error("something odd")), "unknown");

  const meta = obs.safeErrorMeta(new Error("Authorization: Bearer sk-abcdefghijklmnopqrstuvwxyz123456"));
  assert.equal(meta.errorCategory, "unknown");
  assert.doesNotMatch(meta.errorMessage, /sk-[A-Za-z0-9]+/);
  assert.doesNotMatch(meta.errorMessage, /Bearer\s+[A-Za-z0-9]/);
  assert.match(meta.errorMessage, /\[redacted\]/);
});

test("provider transient classification stays bounded to retry-safe categories", async () => {
  const ai = await load("../artifacts/api-server/src/lib/ai.ts", {
    "@google/genai": { GoogleGenAI: class {} },
    "openai": class { constructor(){} static toFile=async()=>({}); },
    "@anthropic-ai/sdk": class {},
    "./logger": { logger: { info(){}, warn(){}, error(){} } },
    "@workspace/api-zod": { AnalyzeSessionResponse: { shape: { scores: { parse:(v)=>v }, feedback: { parse:(v)=>v } } } },
    "./rubrics": { getRubric: ()=>({title:"",criteria:"",weights:{}}), weightedScore:()=>0, assessmentReliability:()=>({}) },
    "./transcription-timing": { selectProviderTiming: ()=>[] },
    "./ai-models": { withGeminiModelFallback: async()=>({value:null,model:""}) },
    "./observability": await load("../artifacts/api-server/src/lib/observability.ts"),
  });
  assert.equal(ai.isTransientProviderError(Object.assign(new Error("rate limited"), { status: 429 })), true);
  assert.equal(ai.isTransientProviderError(Object.assign(new Error("gateway"), { status: 502 })), true);
  assert.equal(ai.isTransientProviderError(new Error("fetch failed ECONNRESET")), true);
  assert.equal(ai.isTransientProviderError(Object.assign(new Error("bad request"), { status: 400 })), false);
  assert.equal(ai.isTransientProviderError(Object.assign(new Error("unauthorized"), { status: 401 })), false);
  assert.equal(ai.classifyProviderError(Object.assign(new Error("bad request"), { status: 400 })), "validation");
});
