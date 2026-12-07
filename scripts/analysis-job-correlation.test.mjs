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
  new Function("module", "exports", "require", code)(
    module,
    module.exports,
    (name) => (name in mocks ? mocks[name] : localRequire(name)),
  );
  return module.exports;
}

// ---------------------------------------------------------------------------
// Mock database: a pool whose .query and .connect().query dispatch on SQL text.
// ---------------------------------------------------------------------------
function makeDatabase(script) {
  // script: array of { match(sql: string): boolean, result: any }. Consumed in order.
  const consumed = new Set();
  const query = async (sql, params = []) => {
    const entry = script.find((e, i) => !consumed.has(i) && e.match(sql));
    if (!entry) return { rows: [] };
    consumed.add(script.indexOf(entry));
    const result = typeof entry.result === "function" ? entry.result(sql, params) : entry.result;
    return result;
  };
  const client = { query, release: async () => {} };
  const pool = { query, connect: async () => client };
  return { pool, query };
}

// Capture structured log calls.
function makeLogger() {
  const info = [];
  const warn = [];
  const error = [];
  const loggerObj = {
    info: (...a) => info.push(a[0]),
    warn: (...a) => warn.push(a[0]),
    error: (...a) => error.push(a[0]),
  };
  return { logger: loggerObj, info, warn, error };
}

function rowsOf(rows) {
  return { rows, rowCount: rows.length };
}

const baseInput = {
  topic: "t", category: "General", difficulty: "medium", duration: 60,
  practiceMode: "general", clientRequestId: "req-1",
  transcript: "hello world",
};

async function enqueueHarness(existingRows) {
  // existingRows: rows for the SELECT-existing query (undefined => none)
  const logs = makeLogger();
  const query = async (sql, params = []) => {
    if (sql.includes("FROM users WHERE id=$1")) return rowsOf([{ id: "user-1" }]);
    if (sql.includes("FROM deleted_analysis_requests")) return rowsOf([]);
    if (sql.includes("FROM analysis_jobs WHERE user_id=$1 AND client_request_id=$2")) return rowsOf(existingRows ?? []);
    if (sql.includes("pg_advisory_xact_lock")) return rowsOf([]);
    if (sql.includes("count(*) AS total")) return rowsOf([{ total: "0", owned: "0" }]);
    return rowsOf([]);
  };
  const client = { query, release: async () => {} };
  const pool = { query, connect: async () => client };
  const mod = await load("../artifacts/api-server/src/lib/analysis-jobs.ts", {
    "@workspace/db": { pool },
    "drizzle-orm": { sql: (strings, ...values) => ({ strings, values }) },
    "node:fs/promises": { unlink: async () => {}, readFile: async () => Buffer.from(""), writeFile: async () => {} },
    "node:path": { dirname: (p) => p, resolve: (...a) => a.join("/"), join: (...a) => a.join("/"), basename: (p) => p.split("/").pop() },
    "node:crypto": { randomUUID: () => "uuid-new", createHash: () => ({ update: () => ({ digest: () => "hash" }) }) },
    "node:util": { isDeepStrictEqual: (a, b) => JSON.stringify(a) === JSON.stringify(b) },
    "@workspace/api-zod": { AnalyzeSessionBody: { parse: (v) => v } },
    "../routes/sessions": { performSessionAnalysis: async () => {} },
    "./job-policy": { CLAIM_SQL: "CLAIM_SQL", isTransientAnalysisError: () => false },
    "./logger": logs.logger,
    "./storage": { analysisInputsDirectory: "/tmp/jobs", ensureStorageDirectories: async () => {} },
    "./observability": { classifyError: (e) => (e && e.status === 503 ? "provider_server" : "unknown"), sanitizeErrorMessage: (m) => String(m) },
  });
  const job = await mod.enqueueAnalysis("user-1", baseInput, "req-client-1");
  return { job, logs, pool, mod };
}

async function workerHarness(claimResult, performResult, catchUpdateResult) {
  const logs = makeLogger();
  const queries = [];
  const query = async (sql, params = []) => {
    queries.push({ sql, params });
    if (sql.includes("UPDATE analysis_jobs j SET status='running'")) return claimResult;
    if (sql.includes("RETURNING status, attempts, next_attempt_at")) return catchUpdateResult || { rows: [] };
    return { rows: [] };
  };
  const pool = { query, connect: async () => ({ query, release: async () => {} }) };
  const mod = await load("../artifacts/api-server/src/lib/analysis-jobs.ts", {
    "@workspace/db": { pool },
    "drizzle-orm": { sql: (strings, ...values) => ({ strings, values }) },
    "node:fs/promises": { unlink: async () => {}, readFile: async () => Buffer.from(""), writeFile: async () => {} },
    "node:path": { dirname: () => "/tmp/jobs", resolve: (...a) => a.join("/"), join: (...a) => a.join("/"), basename: (p) => p.split("/").pop() },
    "node:crypto": { randomUUID: () => "token-x", createHash: () => ({ update: () => ({ digest: () => "h" }) }) },
    "node:util": { isDeepStrictEqual: (a, b) => JSON.stringify(a) === JSON.stringify(b) },
    "@workspace/api-zod": { AnalyzeSessionBody: { parse: (v) => v } },
    "../routes/sessions": { performSessionAnalysis: performResult },
    "./job-policy": { CLAIM_SQL: "WITH next AS ( SELECT id FROM analysis_jobs WHERE attempts < 3 AND next_attempt_at <= now() AND expires_at > now() AND (status = 'queued' OR (status = 'running' AND lease_until < now())) ORDER BY created_at FOR UPDATE SKIP LOCKED LIMIT 1 ) UPDATE analysis_jobs j SET status='running', stage='transcribing', attempts=j.attempts+1, lease_token=$1, lease_until=now()+interval '2 minutes', updated_at=now() FROM next WHERE j.id=next.id RETURNING j.*", isTransientAnalysisError: (e) => e && e.transient === true },
    "./logger": logs,
    "./storage": { analysisInputsDirectory: "/tmp/jobs", ensureStorageDirectories: async () => {} },
    "./observability": { classifyError: (e) => (e && e.status === 503 ? "provider_server" : "unknown"), sanitizeErrorMessage: (m) => String(m) },
  });
  await mod.runAnalysisWorkerOnce(50);
  return { logs, pool, queries, mod };
}

test("enqueueAnalysis stores the originating request ID on a new job", async () => {
  const { job } = await enqueueHarness(undefined);
  assert.equal(job.requestId, "req-client-1");
  assert.equal(job.reused, false);
});

test("enqueueAnalysis preserves original request ID when reusing a prior job", async () => {
  const { job } = await enqueueHarness([{ id: "job-old", status: "queued", stage: "queued", sessionId: null, error: null, request_id: "req-original", payload: { ...baseInput, $audioSha256: null }, input_path: null }]);
  assert.equal(job.reused, true);
  assert.equal(job.requestId, "req-original"); // original preserved, not overwritten by req-client-1
  assert.equal(job.id, "job-old");
});

test("enqueueAnalysis reuses a prior job without clobbering requestId even when new request ID differs", async () => {
  const { job } = await enqueueHarness([{ id: "job-r", status: "succeeded", stage: "complete", sessionId: 5, error: null, request_id: "req-first", payload: { ...baseInput, $audioSha256: null }, input_path: null }]);
  assert.equal(job.reused, true);
  assert.equal(job.requestId, "req-first");
  assert.equal(job.sessionId, 5);
});

test("legacy jobs without a request ID continue to function (null requestId)", async () => {
  const { job } = await enqueueHarness([{ id: "job-legacy", status: "queued", stage: "queued", sessionId: null, error: null, request_id: null, payload: { ...baseInput, $audioSha256: null }, input_path: null }]);
  assert.equal(job.reused, true);
  assert.equal(job.requestId, null);
  assert.equal(job.id, "job-legacy");
});

test("worker logs include originating request ID, attempt, stage, outcome and duration", async () => {
  const started = Date.now();
  const { logs } = await workerHarness(
    { rows: [{ id: "job-w", request_id: "req-w", client_request_id: "cw", attempts: 1, status: "running", stage: "transcribing", input_path: null, user_id: "u" }] },
    async () => {
      // resolve successfully after the claimed log; commit hook not needed
    },
    undefined,
  );
  const claimed = logs.info.find((e) => e.event === "analysis.job.claimed");
  assert.ok(claimed, "claimed log present");
  assert.equal(claimed.jobId, "job-w");
  assert.equal(claimed.requestId, "req-w");
  assert.equal(claimed.attempt, 1);
  assert.ok(typeof claimed.durationMs === "number" && claimed.durationMs >= 0);

  const completed = logs.info.find((e) => e.event === "analysis.job.completed");
  assert.ok(completed, "completed log present");
  assert.equal(completed.requestId, "req-w");
  assert.equal(completed.outcome, "success");
  assert.ok(typeof completed.durationMs === "number");
});

test("worker logs handle missing correlation safely (legacy job, null requestId)", async () => {
  const { logs } = await workerHarness(
    { rows: [{ id: "job-legacy", request_id: null, client_request_id: "c", attempts: 2, status: "running", stage: "running", input_path: null, user_id: "u" }] },
    async () => { throw new Error("boom"); },
    { rows: [{ status: "failed", attempts: 3, next_attempt_at: new Date() }] },
  );
  const failed = logs.warn.find((e) => e.event === "analysis.job.failed");
  assert.ok(failed);
  assert.equal(failed.requestId, null);
  assert.equal(failed.attempt, 2);
  assert.equal(failed.outcome, "terminal_failure");
  assert.equal(failed.errorCategory, "unknown"); // generic Error -> unknown

  const terminal = logs.info.find((e) => e.event === "analysis.job.terminal_failure");
  assert.ok(terminal);
  assert.equal(terminal.requestId, null);
});

test("retry attempts retain job correlation when transient and under attempt limit", async () => {
  const { logs } = await workerHarness(
    { rows: [{ id: "job-rt", request_id: "req-rt", client_request_id: "c", attempts: 1, status: "running", stage: "running", input_path: null, user_id: "u" }] },
    async () => { throw Object.assign(new Error("provider overloaded"), { transient: true, status: 503 }); },
    { rows: [{ status: "queued", attempts: 2, next_attempt_at: new Date() }] },
  );
  const failed = logs.warn.find((e) => e.event === "analysis.job.failed");
  assert.ok(failed);
  assert.equal(failed.requestId, "req-rt");
  assert.equal(failed.transient, true);
  assert.equal(failed.outcome, "retry_scheduled");
  assert.equal(failed.errorCategory, "provider_server");

  const retry = logs.info.find((e) => e.event === "analysis.job.retry_scheduled");
  assert.ok(retry);
  assert.equal(retry.requestId, "req-rt");
  assert.equal(retry.attempt, 1);
});

test("enqueueAnalysis idempotency unchanged: same clientRequestId reuses existing job", async () => {
  const { job } = await enqueueHarness([{ id: "job-idem", status: "queued", stage: "queued", sessionId: null, error: null, request_id: "req-orig", payload: baseInput, input_path: null }]);
  assert.equal(job.reused, true);
  assert.equal(job.requestId, "req-orig"); // first enqueued request ID retained
});
