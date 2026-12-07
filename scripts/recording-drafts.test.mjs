import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
const requireApi = createRequire(new URL('../artifacts/api-server/package.json', import.meta.url));
const { transform } = requireApi('esbuild');
const source = await readFile(new URL('../artifacts/speakup/src/lib/recording-drafts.ts', import.meta.url), 'utf8');
const { code } = await transform(source, { loader: 'ts', format: 'cjs' });
const module = { exports: {} };
new Function('module', 'exports', code)(module, module.exports);
const { createRecordingDraftStore, analyzeRecording, createRequestId, MAX_RECORDING_BYTES, MAX_RECORDING_DURATION_SECONDS, practiceMode, recordingElapsedSeconds, recordingExceedsUploadLimit } = module.exports;

function database() {
  const rows = new Map();
  const operations = [];
  let failNext = false;
  return { rows, operations, fail: () => { failNext = true; }, open() {
    const request = {};
    setTimeout(() => {
      request.result = { close() {}, transaction() {
        const transaction = { objectStore() {
          const execute = (operation, key, value) => {
            const result = {};
            setTimeout(() => {
              operations.push(operation);
              if (failNext) { failNext = false; transaction.error = new Error('Storage full'); transaction.onabort?.(); return; }
              if (operation === 'put') rows.set(key, structuredClone(value));
              if (operation === 'delete') rows.delete(key);
              result.result = operation === 'get' ? rows.get(key) : key;
              transaction.oncomplete?.();
            }, operation === 'put' ? 8 : 1);
            return result;
          };
          return { get: key => execute('get', key), put: value => execute('put', value.userId, value), delete: key => execute('delete', key) };
        } };
        return transaction;
      } };
      request.onsuccess?.();
    }, 1);
    return request;
  } };
}
function draft(userId, complete = false) {
  const pauseDetection = { method: 'ambient-rms-p90-2s-v1', thresholdRms: 0.021 };
  return { userId, clientRequestId: createRequestId(), blob: new Blob([complete ? 'complete take' : 'partial']), topic: { title: 'A useful lesson', category: 'Personal', difficulty: 'easy' }, duration: complete ? 12 : 3, transcript: 'An example', mimeType: 'audio/webm', pauseDetection, metrics: { audioDuration: 12, speakingSeconds: 10, pauseCount: 1, longestPause: 1, pauseDetection }, previousId: 14, mode: 'storytelling', goal: 'One example', complete, updatedAt: Date.now() };
}

test('partial and final saves are ordered across instances; delete cannot resurrect an older take', async () => {
  const db = database();
  const first = createRecordingDraftStore('alice-order', db);
  const second = createRecordingDraftStore('alice-order', db);
  const partial = draft('alice-order');
  const complete = { ...partial, ...draft('alice-order', true), clientRequestId: partial.clientRequestId };
  await Promise.all([first.save(partial), second.save(complete)]);
  const recovered = await first.load();
  assert.equal(recovered.complete, true);
  assert.equal(await recovered.blob.text(), 'complete take');
  assert.equal(recovered.clientRequestId, partial.clientRequestId);
  assert.equal(recovered.previousId, 14);
  assert.deepEqual(recovered.pauseDetection, complete.pauseDetection);
  assert.deepEqual(recovered.metrics, complete.metrics);
  await Promise.all([first.save(partial), second.delete()]);
  assert.equal(await first.load(), null);
  assert.deepEqual(db.operations.slice(-3), ['put', 'delete', 'get']);
});

test('draft reads and mutations remain scoped to the signed-in owner', async () => {
  const db = database();
  const alice = createRecordingDraftStore('alice-private', db);
  const bob = createRecordingDraftStore('bob-private', db);
  const own = draft('alice-private');
  await alice.save(own);
  assert.equal(await bob.load(), null);
  await assert.rejects(bob.save(own), /another account/);
  await bob.delete();
  assert.equal((await alice.load()).userId, 'alice-private');
  db.rows.set('bob-private', own);
  assert.equal(await bob.load(), null);
});

test('failed storage writes are reported and do not poison later saves or deletes', async () => {
  const db = database();
  const store = createRecordingDraftStore('storage-retry', db);
  db.fail();
  await assert.rejects(store.save(draft('storage-retry')), /Storage full/);
  await store.save(draft('storage-retry', true));
  assert.equal((await store.load()).complete, true);
  await store.delete();
  assert.equal(await store.load(), null);
  await assert.rejects(createRecordingDraftStore('no-storage', undefined).save(draft('no-storage')), /unavailable/);
});

test('request ids remain valid UUIDs and unknown modes fall back to general', () => {
  const id = createRequestId();
  assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.notEqual(id, createRequestId());
  assert.equal(practiceMode('interview'), 'interview');
  assert.equal(practiceMode('unknown'), 'general');
});

test('recording limits clamp elapsed time and match the server byte boundary', () => {
  assert.equal(MAX_RECORDING_DURATION_SECONDS, 600);
  assert.equal(recordingElapsedSeconds(10_000, 9_000), 0);
  assert.equal(recordingElapsedSeconds(10_000, 20_500), 10);
  assert.equal(recordingElapsedSeconds(10_000, 700_000), MAX_RECORDING_DURATION_SECONDS);
  assert.equal(recordingExceedsUploadLimit({ size: MAX_RECORDING_BYTES }), false);
  assert.equal(recordingExceedsUploadLimit({ size: MAX_RECORDING_BYTES + 1 }), true);
});

class FakeXHR {
  static requests = [];
  upload = {};
  headers = {};
  constructor() { FakeXHR.requests.push(this); }
  open(method, url) { this.method = method; this.url = url; }
  setRequestHeader(key, value) { this.headers[key] = value; }
  send(body) { this.body = body; }
  abort() { this.aborted = true; this.onabort?.(); }
  response(status, payload) { this.status = status; this.responseText = typeof payload === 'string' ? payload : JSON.stringify(payload); this.onload(); }
}
globalThis.XMLHttpRequest = FakeXHR;
globalThis.fetch = async url => ({ ok: true, json: async () => url.includes('analysis-jobs') ? { status: 'succeeded', stage: 'complete', sessionId: url.includes('job-2') ? 2 : 42 } : { id: url.endsWith('/2') ? 2 : 42 } });
function upload(signal = new AbortController().signal) {
  const progress = [];
  const promise = analyzeRecording({ topic: 'Example', duration: 6, audio: 'fixture', clientRequestId: createRequestId(), practiceMode: 'general' }, { signal, onProgress: state => progress.push(state) });
  return { promise, progress, xhr: FakeXHR.requests.at(-1) };
}

test('XHR reports upload percentage then analysis and uses credentialed same-origin transport', async () => {
  const { promise, progress, xhr } = upload();
  assert.equal(xhr.method, 'POST');
  assert.equal(xhr.url, '/api/analysis-jobs');
  assert.equal(xhr.withCredentials, true);
  assert.equal(xhr.headers['Content-Type'], 'application/json');
  assert.equal(JSON.parse(xhr.body).practiceMode, 'general');
  xhr.upload.onprogress({ loaded: 30, total: 100, lengthComputable: true });
  xhr.upload.onload();
  xhr.response(202, { id: 'job-42' });
  assert.equal((await promise).id, 42);
  assert.deepEqual(progress, [{ phase: 'uploading', percent: 0 }, { phase: 'uploading', percent: 30 }, { phase: 'analyzing', percent: 100 }, { phase: 'analyzing', percent: null, stage: 'complete' }]);
});

test('transport handles unknown upload size, server failure, network loss and invalid responses', async () => {
  const first = upload();
  first.xhr.upload.onprogress({ loaded: 1, total: 0, lengthComputable: false });
  assert.equal(first.progress.at(-1).percent, null);
  first.xhr.response(503, { error: 'Please retry later.' });
  await assert.rejects(first.promise, /Please retry later/);
  const second = upload();
  second.xhr.onerror();
  await assert.rejects(second.promise, /Connection lost/);
  const third = upload();
  third.xhr.response(200, 'broken JSON');
  await assert.rejects(third.promise, /unreadable response/);
});

test('unmount aborts the upload and settled success removes its abort listener', async () => {
  const controller = new AbortController();
  const pending = upload(controller.signal);
  controller.abort();
  await assert.rejects(pending.promise, /cancelled/);
  assert.equal(pending.xhr.aborted, true);
  const successfulController = new AbortController();
  const successful = upload(successfulController.signal);
  successful.xhr.response(202, { id: 'job-2' });
  await successful.promise;
  successfulController.abort();
  assert.equal(successful.xhr.aborted, undefined);
  const alreadyAborted = new AbortController();
  alreadyAborted.abort();
  const rejected = upload(alreadyAborted.signal);
  await assert.rejects(rejected.promise, /cancelled/);
  assert.equal(rejected.xhr.body, undefined);
});

test('recovered job polls the SQL job without uploading a duplicate recording', async () => {
  const before = FakeXHR.requests.length;
  let persisted;
  const session = await analyzeRecording({ topic: 'Saved', duration: 6 }, {
    jobId: 'job-42', signal: new AbortController().signal, onProgress() {}, onQueued: id => { persisted = id; },
  });
  assert.equal(FakeXHR.requests.length, before);
  assert.equal(persisted, 'job-42');
  assert.equal(session.id, 42);
});
test('terminal failure clears the stored job pointer before explicit retry', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: true, json: async () => ({ status: 'failed', stage: 'failed', error: 'Provider unavailable' }) });
  let failed = false;
  try {
    await assert.rejects(analyzeRecording({ topic: 'Saved', duration: 6 }, { jobId: 'job-failed', signal: new AbortController().signal, onProgress() {}, onJobFailed: () => { failed = true; } }), /Provider unavailable/);
    assert.equal(failed, true);
  } finally { globalThis.fetch = originalFetch; }
});

test('native EventSource streams job stages and closes on terminal success', async () => {
  const originalEventSource = globalThis.EventSource;
  const originalFetch = globalThis.fetch;
  class FakeEventSource {
    static instances = [];
    constructor(url, options) { this.url = url; this.options = options; FakeEventSource.instances.push(this); }
    close() { this.closed = true; }
    emit(payload) { this.onmessage?.({ data: JSON.stringify(payload) }); }
  }
  globalThis.EventSource = FakeEventSource;
  globalThis.fetch = async url => ({ ok: true, json: async () => ({ id: Number(url.split('/').at(-1)) }) });
  const progress = [];
  try {
    const promise = analyzeRecording({ topic: 'Streamed', duration: 6 }, { jobId: 'job-stream', signal: new AbortController().signal, onProgress: state => progress.push(state) });
    await Promise.resolve();
    const source = FakeEventSource.instances[0];
    assert.equal(source.url, '/api/analysis-jobs/job-stream/events');
    assert.equal(source.options.withCredentials, true);
    source.emit({ status: 'running', stage: 'transcribing', sessionId: null, error: null });
    source.emit({ status: 'succeeded', stage: 'complete', sessionId: 7, error: null });
    assert.equal((await promise).id, 7);
    assert.equal(source.closed, true);
    assert.deepEqual(progress.map(item => item.stage), ['transcribing', 'complete']);
  } finally {
    if (originalEventSource === undefined) delete globalThis.EventSource; else globalThis.EventSource = originalEventSource;
    globalThis.fetch = originalFetch;
  }
});

test('EventSource closes on error or abort and polling remains the fallback', async () => {
  const originalEventSource = globalThis.EventSource;
  const originalFetch = globalThis.fetch;
  class FakeEventSource {
    static instances = [];
    constructor() { FakeEventSource.instances.push(this); }
    close() { this.closed = true; }
    fail() { this.onerror?.(new Event('error')); }
  }
  globalThis.EventSource = FakeEventSource;
  globalThis.fetch = async url => ({ ok: true, json: async () => url.includes('analysis-jobs') ? { status: 'succeeded', stage: 'complete', sessionId: 9 } : { id: 9 } });
  try {
    const fallback = analyzeRecording({ topic: 'Fallback', duration: 6 }, { jobId: 'job-fallback', signal: new AbortController().signal, onProgress() {} });
    await Promise.resolve();
    const failedStream = FakeEventSource.instances[0];
    failedStream.fail();
    assert.equal((await fallback).id, 9);
    assert.equal(failedStream.closed, true);

    const controller = new AbortController();
    const aborted = analyzeRecording({ topic: 'Abort', duration: 6 }, { jobId: 'job-abort', signal: controller.signal, onProgress() {} });
    await Promise.resolve();
    const abortStream = FakeEventSource.instances[1];
    controller.abort();
    await assert.rejects(aborted, /Monitoring stopped/);
    assert.equal(abortStream.closed, true);
  } finally {
    if (originalEventSource === undefined) delete globalThis.EventSource; else globalThis.EventSource = originalEventSource;
    globalThis.fetch = originalFetch;
  }
});
