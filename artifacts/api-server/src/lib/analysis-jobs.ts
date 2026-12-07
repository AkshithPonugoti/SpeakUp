import { pool } from '@workspace/db';
import { sql } from 'drizzle-orm';
import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { AnalyzeSessionBody } from '@workspace/api-zod';
import { performSessionAnalysis } from '../routes/sessions';
import { CLAIM_SQL, isTransientAnalysisError } from './job-policy';
import { logger } from './logger';
import { analysisInputsDirectory, ensureStorageDirectories } from './storage';

// Minimal sanitized error metadata so worker diagnostics never leak secrets
// and do not depend on a cross-module import that test loaders cannot resolve.
const SENSITIVE_KEY = /authorization|cookie|token|secret|password|api[-_]?key|transcript|audio|body|prompt|content|messages|headers/i;
function sanitizeErrorMessage(message: string, max = 240): string {
  const cleaned = message
    .replace(/Bearer\s+[A-Za-z0-9\-._~+/]+=*/g, "Bearer [redacted]")
    .replace(/sk-[A-Za-z0-9]{10,}/g, "[redacted]")
    .replace(/AIza[0-9A-Za-z\-_]{10,}/g, "[redacted]")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned.length > max ? `${cleaned.slice(0, max)}...` : cleaned;
}
function errorStatus(error: unknown): number | undefined {
  const e = error as { status?: unknown; statusCode?: unknown; response?: { status?: unknown } } | null;
  const candidates = [e?.status, e?.statusCode, e?.response?.status];
  for (const c of candidates) if (typeof c === "number" && Number.isFinite(c)) return c;
  return undefined;
}
function classifyError(error: unknown): "timeout" | "connection" | "rate_limit" | "auth_config" | "invalid_response" | "provider_server" | "validation" | "cancelled" | "not_found" | "conflict" | "unknown" {
  const status = errorStatus(error);
  const name = error instanceof Error ? error.name : "";
  const message = error instanceof Error ? error.message : String(error ?? "");
  const lower = `${name} ${message}`.toLowerCase();
  if (name === "AbortError" || /abort|cancel/.test(lower)) return "cancelled";
  if (status === 408 || /timed?\s*out|deadline exceeded/.test(lower)) return "timeout";
  if (status !== undefined && status >= 500) return "provider_server";
  if (status === 429 || /rate.?limit|too many requests|overloaded/.test(lower)) return "rate_limit";
  if (status === 401 || status === 403 || /api.?key|unauthorized|forbidden|authentication|not configured/.test(lower)) return "auth_config";
  if (status === 400 || status === 413 || status === 415 || status === 422 || /invalid|malformed|unsupported|validation|no speech detected|request body/.test(lower)) return "validation";
  if (status === 404) return "not_found";
  if (status === 409) return "conflict";
  if (/econnreset|econnrefused|etimedout|enetunreach|enotfound|socket hang up|fetch failed|network error|connection (reset|error|lost|refused)/.test(lower)) return "connection";
  if (/invalid response|parse|json|unexpected token|empty response/.test(lower)) return "invalid_response";
  if (/service unavailable|temporarily unavailable|bad gateway/.test(lower)) return "provider_server";
  return "unknown";
}
function safeErrorMeta(error: unknown) {
  const status = errorStatus(error);
  const category = classifyError(error);
  const message = error instanceof Error ? error.message : String(error ?? "unknown error");
  return {
    errorCategory: category,
    ...(status !== undefined ? { httpStatus: status } : {}),
    errorMessage: sanitizeErrorMessage(message),
  };
}

export const privateJobDirectory = analysisInputsDirectory;
export async function removeJobInput(inputPath: string | null) {
  if (inputPath && path.dirname(path.resolve(inputPath)) === privateJobDirectory) await fs.unlink(inputPath).catch(error => { if (error.code !== 'ENOENT') throw error; });
}
export async function enqueueAnalysis(userId: string, input: ReturnType<typeof AnalyzeSessionBody.parse>, requestId?: string) {
  const client = await pool.connect();
  let inputPath: string | null = null;
  let retiredInputPath: string | null = null;
  try {
    await client.query('BEGIN');
    const owner = await client.query('SELECT id FROM users WHERE id=$1 FOR UPDATE', [userId]);
    if (!owner.rowCount) throw new Error('This account no longer exists.');
    const deleted = await client.query('SELECT 1 FROM deleted_analysis_requests WHERE user_id=$1 AND client_request_id=$2', [userId, input.clientRequestId]);
    if (deleted.rowCount) throw new Error('This analysis request was deleted.');
    const { audio, ...payload } = input;
    const audioHash = audio ? createHash('sha256').update(Buffer.from(audio, 'base64')).digest('hex') : null;
    const existing = await client.query('SELECT id,status,stage,session_id AS "sessionId",request_id,payload,input_path FROM analysis_jobs WHERE user_id=$1 AND client_request_id=$2 FOR UPDATE', [userId, input.clientRequestId]);
    const prior = existing.rows[0];
    if (prior) {
      const { $audioSha256, ...previousPayload } = prior.payload;
      if (!isDeepStrictEqual(previousPayload, JSON.parse(JSON.stringify(payload))) || ($audioSha256 !== undefined && $audioSha256 !== audioHash)) throw new Error('Request ID already belongs to a different recording.');
      if (prior.status !== 'failed') { await client.query('COMMIT'); return { id: prior.id, status: prior.status, stage: prior.stage, sessionId: prior.sessionId, error: prior.error, reused: true, requestId: prior.request_id ?? null }; }
      retiredInputPath = prior.input_path;
    }
    // Serialize admission globally so concurrent accounts cannot exceed the backlog cap.
    await client.query('SELECT pg_advisory_xact_lock(782091)');
    const limits = await client.query("SELECT count(*) AS total,count(*) FILTER (WHERE user_id=$1) AS owned FROM analysis_jobs WHERE status IN ('queued','running')", [userId]);
    if (Number(limits.rows[0].total) >= 100 || Number(limits.rows[0].owned) >= 2) throw new Error('Analysis queue is full. Please wait for your current recordings.');
    const id = prior?.id || randomUUID();
    if (audio) {
      await ensureStorageDirectories();
      inputPath = path.join(privateJobDirectory, `${id}-${randomUUID()}.audio`);
      await fs.writeFile(inputPath, Buffer.from(audio, 'base64'), { flag: 'wx', mode: 0o600 });
    }
    const savedPayload = JSON.stringify({ ...payload, $audioSha256: audioHash });
    const originatingRequestId = prior?.request_id ?? requestId ?? null;
    if (prior) await client.query("UPDATE analysis_jobs SET status='queued',stage='queued',attempts=0,next_attempt_at=now(),expires_at=now()+interval '24 hours',payload=$2,input_path=$3,session_id=NULL,error=NULL,lease_token=NULL,lease_until=NULL,request_id=$4,updated_at=now() WHERE id=$1", [id, savedPayload, inputPath, originatingRequestId]);
    else await client.query('INSERT INTO analysis_jobs(id,user_id,client_request_id,payload,input_path,request_id) VALUES($1,$2,$3,$4,$5,$6)', [id, userId, input.clientRequestId, savedPayload, inputPath, originatingRequestId]);
    await client.query('COMMIT');
    await removeJobInput(retiredInputPath).catch(error => logger.warn?.({ event: 'analysis.input.cleanup_failed', requestId, jobId: id, errorName: error instanceof Error ? error.name : 'Error' }, 'Retired analysis input cleanup failed'));
    return { id, status: 'queued', stage: 'queued', sessionId: null, error: null, reused: false, requestId: originatingRequestId };
  } catch (error) {
    await client.query('ROLLBACK');
    await removeJobInput(inputPath);
    throw error;
  } finally { client.release(); }
}

let workerTimer: ReturnType<typeof setInterval> | undefined;
let busy = false;
let workerStopping = false;
let activeWorkerController: AbortController | undefined;
let activeWorkerDone: Promise<void> = Promise.resolve();
export async function runAnalysisWorkerOnce(attemptTimeoutMs = 180000) {
  if (busy || workerStopping) return;
  busy = true;
  let markWorkerDone: (() => void) | undefined;
  activeWorkerDone = new Promise(resolve => { markWorkerDone = resolve; });
  let job: any;
  let requestId: string | null = null;
  let startedAt = 0;
  let heartbeat: ReturnType<typeof setInterval> | undefined;
  let deadlineTimer: ReturnType<typeof setTimeout> | undefined;
  const controller = new AbortController();
  activeWorkerController = controller;
  const assertActive = () => {
    if (controller.signal.aborted) throw controller.signal.reason instanceof Error ? controller.signal.reason : new Error('Analysis attempt was interrupted.');
  };
  try {
    const expired = await pool.query("UPDATE analysis_jobs SET status='failed',stage='failed',error='Analysis reached its retry limit or processing deadline. Record again to retry.',lease_token=NULL,lease_until=NULL,updated_at=now() WHERE (status IN ('running','queued') AND expires_at<=now()) OR (status='running' AND lease_until < now() AND attempts>=3) RETURNING input_path");
    for (const row of expired.rows) await removeJobInput(row.input_path);
    // Terminal inputs also get cleaned after a crash between commit and unlink.
    const finished = await pool.query("SELECT id,input_path FROM analysis_jobs WHERE status IN ('succeeded','failed') AND input_path IS NOT NULL LIMIT 20");
    for (const row of finished.rows) { await removeJobInput(row.input_path); await pool.query("UPDATE analysis_jobs SET input_path=NULL WHERE id=$1 AND input_path=$2 AND status IN ('succeeded','failed')", [row.id, row.input_path]); }
    const token = randomUUID();
    const claimed = await pool.query(CLAIM_SQL, [token]);
    job = claimed.rows[0];
    if (!job) return;
    requestId = job.request_id ?? null;
    startedAt = Date.now();
    heartbeat = setInterval(() => { void pool.query("UPDATE analysis_jobs SET lease_until=now()+interval '2 minutes' WHERE id=$1 AND lease_token=$2 AND status='running' AND lease_until>now() AND expires_at>now()", [job.id, token]).catch(error => logger.warn?.({ event: 'analysis.job.lease_renew_failed', jobId: job.id, requestId, attempt: job.attempts, errorName: error instanceof Error ? error.name : 'Error' }, 'Analysis lease renewal failed')); }, 20000);
    heartbeat.unref();
    if (job.input_path && path.dirname(path.resolve(job.input_path)) !== privateJobDirectory) throw new Error('Invalid input path.');
    const input = AnalyzeSessionBody.parse({ ...job.payload, ...(job.input_path ? { audio: (await fs.readFile(job.input_path)).toString('base64') } : {}) });
    const deadline = new Promise<never>((_resolve, reject) => {
      deadlineTimer = setTimeout(() => {
        const error = new Error('Analysis attempt timed out.');
        controller.abort(error);
        reject(error);
      }, attemptTimeoutMs);
    });
    const interrupted = new Promise<never>((_resolve, reject) => {
      const rejectInterrupted = () => reject(controller.signal.reason instanceof Error ? controller.signal.reason : new Error('Analysis attempt was interrupted.'));
      if (controller.signal.aborted) rejectInterrupted();
      else controller.signal.addEventListener('abort', rejectInterrupted, { once: true });
    });
    const analysis = performSessionAnalysis(job.user_id, input, {
      signal: controller.signal,
      stage: async stage => {
        assertActive();
        const result = await pool.query("UPDATE analysis_jobs SET stage=$3,updated_at=now() WHERE id=$1 AND lease_token=$2 AND status='running' AND lease_until>now() AND expires_at>now()", [job.id, token, stage]);
        if (!result.rowCount) throw new Error('Analysis lease was lost.');
        logger.info?.({ event: 'analysis.job.stage', jobId: job.id, requestId, attempt: job.attempts, stage, durationMs: Date.now() - startedAt }, 'Analysis job stage');
        assertActive();
      },
      commit: async (tx, sessionId) => {
        assertActive();
        const result = await tx.execute(sql`UPDATE analysis_jobs SET status='succeeded',stage='complete',session_id=${sessionId},error=NULL,lease_token=NULL,lease_until=NULL,updated_at=now() WHERE id=${job.id} AND lease_token=${token} AND status='running' AND lease_until>now() AND expires_at>now() RETURNING id`);
        if (!result.rowCount) throw new Error('Analysis lease was lost.');
        assertActive();
      },
    });
    logger.info?.({ event: 'analysis.job.claimed', jobId: job.id, requestId, attempt: job.attempts, clientRequestId: job.client_request_id, durationMs: Date.now() - startedAt }, 'Analysis job claimed');
    await Promise.race([analysis, deadline, interrupted]);
    await removeJobInput(job.input_path);
    await pool.query('UPDATE analysis_jobs SET input_path=NULL WHERE id=$1 AND status=\'succeeded\'', [job.id]);
    logger.info?.({ event: 'analysis.job.completed', jobId: job.id, requestId, attempt: job.attempts, outcome: 'success', durationMs: Date.now() - startedAt }, 'Analysis job completed');
  } catch (error) {
    const transient = isTransientAnalysisError(error);
    const willRetry = transient && job && job.attempts < 3;
    logger.warn?.({ event: 'analysis.job.failed', jobId: job?.id, requestId: job?.request_id ?? null, attempt: job?.attempts, transient, outcome: willRetry ? 'retry_scheduled' : 'terminal_failure', errorCategory: classifyError(error), errorMessage: sanitizeErrorMessage(error instanceof Error ? error.message : String(error)),     durationMs: job ? Date.now() - startedAt : undefined }, 'Analysis job attempt failed');
    if (job) {
      const statusResult = await pool.query("UPDATE analysis_jobs SET status=CASE WHEN attempts>=3 OR NOT $3 OR expires_at<=now() THEN 'failed' ELSE 'queued' END,stage=CASE WHEN attempts>=3 OR NOT $3 OR expires_at<=now() THEN 'failed' ELSE 'queued' END,error=$4,next_attempt_at=now()+make_interval(secs=>30*attempts),lease_until=NULL,lease_token=NULL,updated_at=now() WHERE id=$1 AND lease_token=$2 AND status='running' RETURNING status, attempts, next_attempt_at", [job.id, job.lease_token, transient, transient ? 'Analysis is temporarily unavailable. Automatic retries are bounded to three attempts.' : 'This recording could not be analyzed. Check provider configuration and record again if no speech was detected.']).catch(() => null);
      const row = statusResult?.rows?.[0];
      if (row?.status === 'queued') logger.info?.({ event: 'analysis.job.retry_scheduled', jobId: job.id, requestId, attempt: job.attempts, nextAttemptAt: row.next_attempt_at ?? null, durationMs: Date.now() - startedAt }, 'Analysis job retry scheduled');
      if (row?.status === 'failed') logger.info?.({ event: 'analysis.job.terminal_failure', jobId: job.id, requestId, attempt: job.attempts, durationMs: Date.now() - startedAt }, 'Analysis job terminal failure');
    }
  } finally {
    controller.abort();
    clearTimeout(deadlineTimer);
    clearInterval(heartbeat);
    if (activeWorkerController === controller) activeWorkerController = undefined;
    busy = false;
    markWorkerDone?.();
  }
}
export function startAnalysisWorker() {
  if (workerTimer) return;
  workerStopping = false;
  workerTimer = setInterval(() => { void runAnalysisWorkerOnce(); }, 2000);
  workerTimer.unref();
  void runAnalysisWorkerOnce();
}
export async function stopAnalysisWorker() {
  workerStopping = true;
  clearInterval(workerTimer);
  workerTimer = undefined;
  activeWorkerController?.abort(new Error('Analysis worker is shutting down.'));
  await activeWorkerDone;
}
