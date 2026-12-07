import type { AnalyzeSessionInput, Session } from '@workspace/api-client-react';
import type { DeliveryMetrics, PauseDetectionProvenance } from './audio-metrics';
import type { VisualPresenceMetrics } from './visual-presence';
import type { BodyLanguageMetrics } from './body-language';

export type PracticeMode = 'general' | 'interview' | 'presentation' | 'storytelling' | 'debate' | 'conversation';
export const MAX_RECORDING_DURATION_SECONDS = 10 * 60;
export const MAX_RECORDING_BYTES = 25 * 1024 * 1024;

export function recordingElapsedSeconds(startedAt: number, now = Date.now()): number {
  return Math.min(MAX_RECORDING_DURATION_SECONDS, Math.max(0, Math.floor((now - startedAt) / 1000)));
}

export function recordingExceedsUploadLimit(blob: Pick<Blob, 'size'>): boolean {
  return blob.size > MAX_RECORDING_BYTES;
}

export function practiceMode(value: unknown): PracticeMode {
  return typeof value === 'string' && ['interview', 'presentation', 'storytelling', 'debate', 'conversation'].includes(value) ? value as PracticeMode : 'general';
}
export interface StoredRecordingDraft {
  userId: string;
  clientRequestId: string;
  analysisJobId?: string;
  blob: Blob;
  topic: { title: string; category: string; difficulty: AnalyzeSessionInput['difficulty']; tips?: string[]; goal?: string; practiceMode?: PracticeMode };
  duration: number;
  transcript: string;
  mimeType: string;
  pauseDetection?: PauseDetectionProvenance;
  metrics?: DeliveryMetrics;
  visualPresenceMetrics?: VisualPresenceMetrics;
  bodyLanguageMetrics?: BodyLanguageMetrics;
  previousId?: number;
  mode: PracticeMode;
  goal: string;
  complete: boolean;
  updatedAt: number;
}

export function createRequestId(): string {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

// Keep writes ordered across store instances, including final saves and deletes.
const queues = new Map<string, Promise<unknown>>();
export function createRecordingDraftStore(userId: string, factory?: IDBFactory) {
  try { factory ??= globalThis.indexedDB; } catch (_) { factory = undefined; }
  const transact = <T>(mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> => {
    if (!userId || !factory) return Promise.reject(new Error('Browser storage is unavailable.'));
    return new Promise((resolve, reject) => {
      const open = factory.open('speakup-recordings', 1);
      open.onupgradeneeded = () => { open.result.createObjectStore('drafts', { keyPath: 'userId' }); };
      open.onerror = () => reject(open.error || new Error('Unable to open browser storage.'));
      open.onblocked = () => reject(new Error('Browser storage is busy. Close other SpeakUp tabs and retry.'));
      open.onsuccess = () => {
        const db = open.result;
        try {
          const transaction = db.transaction('drafts', mode);
          const request = action(transaction.objectStore('drafts'));
          transaction.oncomplete = () => { db.close(); resolve(request.result); };
          transaction.onerror = transaction.onabort = () => { db.close(); reject(transaction.error || new Error('Unable to save this take.')); };
        } catch (error) { db.close(); reject(error); }
      };
    });
  };
  const enqueue = <T>(operation: () => Promise<T>) => {
    const pending = (queues.get(userId) || Promise.resolve()).catch(() => {}).then(operation);
    queues.set(userId, pending);
    void pending.finally(() => { if (queues.get(userId) === pending) queues.delete(userId); }).catch(() => {});
    return pending;
  };
  return {
    load: () => enqueue(async () => {
      const draft = await transact<StoredRecordingDraft | undefined>('readonly', store => store.get(userId));
      return draft?.userId === userId && draft.blob instanceof Blob && draft.topic?.title ? draft : null;
    }),
    save: (draft: StoredRecordingDraft) => {
      if (draft.userId !== userId) return Promise.reject(new Error('This take belongs to another account.'));
      return enqueue(() => transact('readwrite', store => store.put(draft)));
    },
    delete: () => enqueue(() => transact('readwrite', store => store.delete(userId))),
  };
}

export type UploadProgress = { phase: 'uploading' | 'analyzing'; percent: number | null; stage?: string };
type AnalysisJobSnapshot = { status: string; stage?: string; sessionId?: number | null; error?: string | null };

function isTransientFetchError(error: unknown): boolean {
  if (error instanceof Error) {
    const message = error.message.toLowerCase();
    if (/network|fetch|failed to fetch|connection|timeout|aborted|offline/.test(message)) return true;
    if (/429|502|503|504/.test(message)) return true;
  }
  return false;
}

async function fetchWithRetry(url: string, init: RequestInit, retries = 1): Promise<Response> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const response = await fetch(url, init);
      return response;
    } catch (error) {
      lastError = error;
      if (!isTransientFetchError(error) || attempt === retries) break;
      await new Promise(resolve => setTimeout(resolve, 1000 * (attempt + 1)));
    }
  }
  throw lastError;
}

async function fetchCompletedSession(job: AnalysisJobSnapshot, signal: AbortSignal): Promise<Session> {
  const report = await fetchWithRetry(`/api/sessions/${job.sessionId}`, { credentials: 'include', signal, cache: 'no-store' });
  if (!report.ok) throw new Error('Analysis finished but the report is unavailable.');
  return await report.json();
}

async function monitorWithEventSource(jobId: string, options: { signal: AbortSignal; onProgress: (progress: UploadProgress) => void; onJobFailed?: () => Promise<void> | void }): Promise<Session | null> {
  if (typeof globalThis.EventSource !== 'function') return null;
  return await new Promise<Session | null>((resolve, reject) => {
    let source: EventSource;
    let settled = false;
    let terminal = false;
    const finish = (result: Session | null, error?: Error) => {
      if (settled) return;
      settled = true;
      source?.close();
      options.signal.removeEventListener('abort', abort);
      if (error) reject(error); else resolve(result);
    };
    const abort = () => finish(null, new Error('Monitoring stopped. Analysis continues on the server.'));
    if (options.signal.aborted) { abort(); return; }
    try {
      source = new EventSource(`/api/analysis-jobs/${encodeURIComponent(jobId)}/events`, { withCredentials: true });
    } catch (_) {
      resolve(null);
      return;
    }
    options.signal.addEventListener('abort', abort, { once: true });
    source.onmessage = event => {
      if (settled || terminal) return;
      let job: AnalysisJobSnapshot;
      try { job = JSON.parse(event.data); } catch (_) { return; }
      options.onProgress({ phase: 'analyzing', percent: null, stage: job.stage });
      if (job.status === 'failed') {
        terminal = true;
        source.close();
        void Promise.resolve(options.onJobFailed?.()).then(() => finish(null, new Error(job.error || 'Analysis failed after automatic retries. Retry analysis when the provider is available.')), error => finish(null, error instanceof Error ? error : new Error('Unable to update the saved take.')));
      } else if (job.status === 'succeeded' && Number.isInteger(job.sessionId)) {
        terminal = true;
        source.close();
        void fetchCompletedSession(job, options.signal).then(session => finish(session), error => finish(null, error instanceof Error ? error : new Error('Analysis finished but the report is unavailable.')));
      }
    };
    source.onerror = () => {
      if (!terminal) finish(null);
    };
  });
}

// The upload is intentionally single-shot: retrying a POST that may already have
// reached the server would create duplicate jobs (the server dedupes by
// clientRequestId and answers a duplicate with 409, which would mask a queued
// job as a failure). Transient recovery is handled by the retained draft / page
// retry flow instead; only idempotent GET polls use fetchWithRetry.
async function createAnalysisJob(input: AnalyzeSessionInput, options: { signal: AbortSignal; onProgress: (progress: UploadProgress) => void }): Promise<string> {
  return await new Promise<string>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    let settled = false;
    const finish = (error?: Error, id?: string) => {
      if (settled) return;
      settled = true;
      options.signal.removeEventListener('abort', abort);
      if (error) reject(error); else resolve(id!);
    };
    const abort = () => { xhr.abort(); finish(new Error('Analysis was cancelled. Your take can be retried.')); };
    if (options.signal.aborted) { abort(); return; }
    options.signal.addEventListener('abort', abort, { once: true });
    xhr.open('POST', '/api/analysis-jobs');
    xhr.withCredentials = true;
    xhr.setRequestHeader('Content-Type', 'application/json');
    xhr.upload.onprogress = event => options.onProgress({ phase: 'uploading', percent: event.lengthComputable ? Math.min(100, Math.round(event.loaded / event.total * 100)) : null });
    xhr.upload.onload = () => options.onProgress({ phase: 'analyzing', percent: 100 });
    xhr.onload = () => {
      let payload: any;
      try { payload = JSON.parse(xhr.responseText); } catch (_) { finish(new Error('The server returned an unreadable response. Your take remains here; retry analysis.')); return; }
      if (xhr.status >= 200 && xhr.status < 300 && typeof payload?.id === 'string') finish(undefined, payload.id);
      else finish(new Error(typeof payload?.error === 'string' ? payload.error : 'Analysis could not finish. Your take remains here; retry analysis.'));
    };
    xhr.onerror = () => finish(new Error('Connection lost. Your take remains here; retry analysis when you are online.'));
    xhr.onabort = () => finish(new Error('Analysis was cancelled. Your take can be retried.'));
    options.onProgress({ phase: 'uploading', percent: 0 });
    try { xhr.send(JSON.stringify(input)); } catch (error) { finish(error instanceof Error ? error : new Error('Unable to upload this take.')); }
  });
}

export async function analyzeRecording(input: AnalyzeSessionInput, options: { signal: AbortSignal; onProgress: (progress: UploadProgress) => void; jobId?: string; onQueued?: (id: string) => Promise<void> | void; onJobFailed?: () => Promise<void> | void }): Promise<Session> {
  const jobId = options.jobId || await createAnalysisJob(input, { signal: options.signal, onProgress: options.onProgress });
  await options.onQueued?.(jobId);
  const streamed = await monitorWithEventSource(jobId, options);
  if (streamed) return streamed;
  while (!options.signal.aborted) {
    const response = await fetchWithRetry(`/api/analysis-jobs/${encodeURIComponent(jobId)}`, { credentials: 'include', signal: options.signal, cache: 'no-store' });
    const job = await response.json();
    if (!response.ok) throw new Error(job.error || 'Unable to check analysis. Your saved take can be retried.');
    options.onProgress({ phase: 'analyzing', percent: null, stage: job.stage });
    if (job.status === 'failed') { await options.onJobFailed?.(); throw new Error(job.error || 'Analysis failed after automatic retries. Retry analysis when the provider is available.'); }
    if (job.status === 'succeeded' && Number.isInteger(job.sessionId)) return await fetchCompletedSession(job, options.signal);
    await new Promise<void>((resolve, reject) => {
      const abort = () => { clearTimeout(timer); reject(new Error('Polling stopped. Analysis continues on the server.')); };
      const timer = setTimeout(() => { options.signal.removeEventListener('abort', abort); resolve(); }, 2000);
      options.signal.addEventListener('abort', abort, { once: true });
      if (options.signal.aborted) abort();
    });
  }
  throw new Error('Polling stopped. Analysis continues on the server.');
}
