import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';

const requireApi = createRequire(new URL('../artifacts/api-server/package.json', import.meta.url));
const { transform } = requireApi('esbuild');
async function load(relativePath, modules, globals = {}) {
  const source = await readFile(new URL(relativePath, import.meta.url), 'utf8');
  const { code } = await transform(source, { loader: relativePath.endsWith('.tsx') ? 'tsx' : 'ts', format: 'cjs', jsx: 'automatic' });
  const module = { exports: {} };
  const context = { module, exports: module.exports, require: name => name in modules ? modules[name] : createRequire(new URL(relativePath, import.meta.url))(name), console: { ...console, error() {} }, Buffer, process, ...globals };
  new Function(...Object.keys(context), code)(...Object.values(context));
  return module.exports;
}

const express = requireApi('express');
const schemas = await load('../lib/api-zod/src/generated/api.ts', {});
const storage = { recordingsDirectory: '/uploads', analysisInputsDirectory: '/private-analysis-inputs', ensureStorageDirectories: async () => {} };
const aiInput = await load('../artifacts/api-server/src/lib/ai-input.ts', {});
const maintenance = await load('../artifacts/api-server/src/lib/session-maintenance.ts', { './storage': storage });
const audioMetrics = await load('../artifacts/speakup/src/lib/audio-metrics.ts', {});
const soundCheck = await load('../artifacts/speakup/src/lib/sound-check.ts', {});
const recordingDrafts = await load('../artifacts/speakup/src/lib/recording-drafts.ts', {});
const recordingUx = await load('../artifacts/speakup/src/lib/recording-ux.ts', {
  './recording-drafts': recordingDrafts,
});
let analysisInput, manualInsertion;
const sessionSchema = await load('../lib/db/src/schema/sessions.ts', {});
const { pgTable, text } = requireApi('drizzle-orm/pg-core');
const learningPreferencesTable = pgTable('learning_preferences', { userId: text('user_id') });
const router = await load('../artifacts/api-server/src/routes/sessions.ts', {
  '@workspace/api-zod': schemas,
  '../lib/session-maintenance': maintenance,
  '../lib/rubrics': { RUBRIC_VERSION: '2026-10-v1' }, '../lib/report-pdf': { createReportPdf() {} },
  '@workspace/db': { ...sessionSchema, learningPreferencesTable, db: {
    select() { return { from() { return { where() { return { limit: async () => [], for: async () => [] }; } }; } }; },
    insert() { return { values(value) { manualInsertion = value; return { returning: async () => [{ ...value, id: 1 }] }; } }; },
  } },
  '../lib/ai': { async transcribeSpeechWithMetadata() { return { text: 'Audio transcription is available.', segments: [], provider: 'fixture', source: 'fixture', timingQuality: 'unavailable' }; }, analyzeSpeechWithFallback(params) { analysisInput = params; throw new Error('AI unavailable in request validation tests'); } },
  '../lib/logger': { logger: { error() {}, info() {}, warn() {} } },
  '../lib/storage': storage,
  '../lib/ai-input': aiInput,
});
async function analyze(body, endpoint = '/sessions/analyze') {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.isAuthenticated = () => true; req.user = { id: 'test' }; next(); });
  app.use(async (req, res, next) => { await router.default(req, res, next); });
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  try {
    return await fetch(`http://127.0.0.1:${server.address().port}${endpoint}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  } finally { await new Promise(resolve => server.close(resolve)); }
}
const input = { topic: 'Education', category: 'General', difficulty: 'medium', duration: 10 };
test('manual session creation cannot claim a recording belonging to someone else', async () => {
  const response = await analyze({ ...input, transcript: 'Education helps us learn.', wordCount: 5, sentenceCount: 1,
    audioUrl: '/uploads/session-123-victim.wav',
    deliveryMetrics: { audioDuration: 10, speakingSeconds: 5, pauseCount: 1, longestPause: 1 },
  }, '/sessions');
  assert.equal(response.status, 201);
  assert.equal(manualInsertion.audioUrl, null);
  assert.equal(manualInsertion.deliveryMetrics, null);
});
test('audio-only requests are transcribed before grading', async () => {
  analysisInput = undefined;
  await analyze({ ...input, audio: 'YWJj' });
  assert.equal(analysisInput?.transcript, 'Audio transcription is available.');
});
test('whitespace speech cannot receive a grade', async () => {
  const response = await analyze({ ...input, transcript: '   ' });
  assert.equal(response.status, 422);
});
for (const duration of [-1, 'ten', 0, 4]) {
  test(`invalid duration ${duration} is rejected before AI or database calls`, async () => {
    const response = await analyze({ ...input, duration, transcript: 'Education helps us understand the world.' });
    assert.equal(response.status, 400);
  });
}

for (const deliveryMetrics of [
  { audioDuration: 10, speakingSeconds: 20, pauseCount: 1, longestPause: 1 },
  { audioDuration: 10, speakingSeconds: 8, pauseCount: 1, longestPause: 11 },
  { audioDuration: 100, speakingSeconds: 8, pauseCount: 1, longestPause: 1 },
]) {
  test('inconsistent audio metrics are rejected before grading: ' + JSON.stringify(deliveryMetrics), async () => {
    const response = await analyze({ ...input, audio: 'YWJj', deliveryMetrics });
    assert.equal(response.status, 400);
  });
}

const visualPresenceMetrics = { method: 'mediapipe-face-landmarker-v1', sampleCount: 10, faceSampleCount: 8, gazeSampleCount: 7, stabilitySampleCount: 7, analyzedDurationSeconds: 1, facePresencePercent: 80, estimatedCameraGazePercent: 70, estimatedFramingPercent: 75, estimatedHeadStabilityPercent: 85 };
test('bounded visual aggregates pass validation without sending video', async () => {
  analysisInput = undefined;
  const response = await analyze({ ...input, audio: 'YWJj', visualPresenceMetrics });
  assert.equal(response.status, 503);
  assert.ok(analysisInput, 'valid aggregate metrics should reach analysis');
  assert.equal('video' in analysisInput, false);
});
for (const metrics of [
  { ...visualPresenceMetrics, faceSampleCount: 11 },
  { ...visualPresenceMetrics, facePresencePercent: 20 },
  { ...visualPresenceMetrics, analyzedDurationSeconds: 12 },
  { ...visualPresenceMetrics, sampleCount: 10.5 },
  { ...visualPresenceMetrics, unexpectedRawLandmarks: [] },
]) {
  test('invalid or non-aggregate visual input is rejected: ' + JSON.stringify(metrics), async () => {
    const response = await analyze({ ...input, audio: 'YWJj', visualPresenceMetrics: metrics });
    assert.equal(response.status, 400);
  });
}
test('session persistence maps only visual aggregate metrics to the report row', async () => {
  const source = await readFile(new URL('../artifacts/api-server/src/routes/sessions.ts', import.meta.url), 'utf8');
  assert.match(source, /visualPresenceMetrics: visualPresenceMetrics \?\? null/);
  assert.match(source, /visualPresenceMetrics: null/);
  assert.doesNotMatch(source, /videoUrl|videoBlob|faceLandmarks:/);
});

async function recording({ denied = false, failAnalysis = false, savedTake = null, holdAnalysis = false, badTopic = false, selectedTopic = { title: 'Education', category: 'General', difficulty: 'medium' } } = {}) {
  const states = [], refs = [], effects = [], timers = new Map(), errors = [], events = [], readers = [], savedCopies = [];
  let saved = savedTake, activeRecorder, finishAnalysis;
  let stateIndex = 0, refIndex = 0, timerId = 0, clockMs = 0, initialRender = true, mutation;
  const stream = { getTracks: () => [{ stop: () => events.push('track-stop') }] };
  const sessionStorage = {
    getItem: key => key === recordingUx.RECORDING_CONSENT_SESSION_KEY
      ? 'acknowledged'
      : key === 'speakup_current_topic'
        ? (badTopic ? '{' : JSON.stringify(selectedTopic))
        : null,
    setItem() {},
    removeItem() {},
  };
  class MediaRecorder {
    state = 'inactive'; mimeType = 'audio/webm';
    constructor() { activeRecorder = this; events.push('recorder-created'); }
    start(timeslice) { this.state = 'recording'; events.push('recorder-start'); assert.equal(timeslice, 1000); }
    stop() { this.state = 'inactive'; events.push('recorder-stop'); this.ondataavailable?.({ data: new Blob(['audio']) }); this.onstop?.(); }
  }
  class AudioContext {
    state = 'running';
    createAnalyser() { return { fftSize: 256, frequencyBinCount: 128 }; }
    createMediaStreamSource() { return { connect() {} }; }
    close() { this.state = 'closed'; events.push('context-close'); }
  }
  const setInterval = callback => { const id = ++timerId; timers.set(id, callback); return id; };
  const clearInterval = id => timers.delete(id);
  const React = {
    useState(initial) { const index = stateIndex++; if (index >= states.length) states.push(typeof initial === 'function' ? initial() : initial); return [states[index], next => { states[index] = typeof next === 'function' ? next(states[index]) : next; }]; },
    useRef(initial) { const index = refIndex++; if (index >= refs.length) refs.push({ current: initial }); return refs[index]; },
    useEffect(callback) { if (initialRender) effects.push(callback); },
  };
  const jsx = (type, props) => ({ type, props });
  const component = await load('../artifacts/speakup/src/pages/Record.tsx', {
    react: React, 'react/jsx-runtime': { jsx, jsxs: jsx },
    '@/lib/audio-metrics': audioMetrics,
    '@/lib/sound-check': soundCheck,
    '@/components/VisualPresenceCamera': { VisualPresenceCamera: 'VisualPresenceCamera' },
    '@/hooks/use-visual-presence': { useVisualPresence: () => ({ videoRef: { current: null }, status: 'off', error: '', metrics: undefined, start: async () => false, stop: () => undefined, reset() {} }) },
    '@/components/BodyLanguageCamera': { BodyLanguageCamera: 'BodyLanguageCamera' },
    '@/hooks/use-body-language': { useBodyLanguage: () => ({ videoRef: { current: null }, status: 'off', error: '', metrics: undefined, cue: undefined, start: async () => false, stop: () => undefined, reset() {} }) },
    '@/components/LiveCoachingHUD': { LiveCoachingHUD: 'LiveCoachingHUD' },
    '@/lib/recording-ux': {
      ...recordingUx,
      hasRecordingConsent: () => true,
      readRecordingSessionValue: key => recordingUx.readRecordingSessionValue(key, sessionStorage),
      removeRecordingSessionValue: key => recordingUx.removeRecordingSessionValue(key, sessionStorage),
      rememberRecordingConsent: () => recordingUx.rememberRecordingConsent(sessionStorage),
    },
    '@workspace/auth-web': { useAuth: () => ({ user: { id: 'fixture-owner' } }) },
    '@/lib/recording-drafts': {
      ...recordingDrafts,
      createRecordingDraftStore: () => ({
        load: async () => saved,
        save: async take => { saved = take; savedCopies.push(take); },
        delete: async () => { saved = null; events.push('draft-deleted'); },
      }),
      async analyzeRecording(data, options) {
        events.push('submitted'); mutation = { data: { data }, options };
        options.onProgress({ phase: 'uploading', percent: 0 });
        if (failAnalysis) throw new Error('Quota unavailable');
        if (holdAnalysis) return new Promise((resolve, reject) => {
          finishAnalysis = () => resolve({ id: 42 });
          options.signal.addEventListener('abort', () => reject(new Error('Cancelled')));
        });
        return { id: 42 };
      },
    },
    wouter: { useLocation: () => ['', path => events.push('navigate:' + path)] },
    '@/components/ui/button': { Button: 'button' }, '@/components/ui/card': { Card: 'card', CardContent: 'content' },
    '@/components/ui/dialog': {
      Dialog: 'dialog', DialogContent: 'dialog-content', DialogDescription: 'dialog-description',
      DialogFooter: 'dialog-footer', DialogHeader: 'dialog-header', DialogTitle: 'dialog-title',
    },
    'lucide-react': {}, sonner: { toast: { error: message => errors.push(message), success() {}, info() {} } },
    'framer-motion': { motion: { div: 'div' } },
  }, { window: { AudioContext, setInterval, addEventListener() {}, removeEventListener() {} }, document: { addEventListener() {}, removeEventListener() {} }, Date: class extends Date { static now() { return clockMs; } },
    navigator: { mediaDevices: { getUserMedia: async () => { if (denied) throw new Error('Permission denied'); return stream; } } },
    setInterval, clearInterval, cancelAnimationFrame() {}, requestAnimationFrame() { return 1; }, MediaRecorder, Blob,
    sessionStorage,
    FileReader: class { result = 'data:audio/webm;base64,YWJj'; readyState = 1; readAsDataURL() { readers.push(this); } abort() { this.readyState = 2; this.onabort?.(); } },
  });
  component.default();
  const cleanups = effects.map(effect => effect());
  initialRender = false;
  await new Promise(resolve => setImmediate(resolve));
  const text = node => typeof node === 'string' ? node : Array.isArray(node) ? node.map(text).join('') : node?.props ? text(node.props.children) : '';
  function find(node, label) {
    if (!node || typeof node !== 'object') return;
    if (node.type === 'button' && text(node).includes(label)) return node;
    for (const child of [node.props?.children].flat(Infinity)) { const found = find(child, label); if (found) return found; }
  }
  const render = () => { stateIndex = 0; refIndex = 0; return component.default(); };
  const click = label => { const button = find(render(), label); assert.ok(button, 'Expected button: ' + label); assert.ok(!button.props.disabled, 'Button should be enabled: ' + label); return button.props.onClick(); };
  const startHandler = savedTake ? null : find(render(), 'Start recording')?.props.onClick;
  return {
    start: () => (startHandler || find(render(), 'Start recording')?.props.onClick)?.(), stop: () => click('Stop recording'),
    submit: () => click(failAnalysis && events.includes('submitted') ? 'Retry analysis' : 'Analyze speech'),
    again: () => click('Record again'), resume: () => click('Resume saved take'), discard: () => click('Discard'),
    emitChunk: () => activeRecorder.ondataavailable?.({ data: new Blob(['partial audio']) }),
    analysisHandler: () => find(render(), 'Analyze speech').props.onClick,
    saved: () => saved, savedCopies, finishAnalysis: () => finishAnalysis?.(),
    tick(seconds, callbacks = seconds) { clockMs += seconds * 1000; for (let index = 0; index < callbacks; index++) for (const callback of [...timers.values()]) callback(); },
    readers, states, refs, timers, errors, events, mutation: () => mutation, tree: render, content: () => text(render()),
    cleanup: () => cleanups.forEach(cleanup => cleanup?.()),
  };
}

test('microphone denial leaves recording idle with no running timer', async () => {
  const page = await recording({ denied: true });
  await page.start();
  assert.equal(page.states[1], false);
  assert.equal(page.timers.size, 0);
  assert.equal(page.errors.length, 1);
});
test('data use is disclosed before microphone access', async () => {
  const page = await recording();
  assert.match(page.content(), /browser vendor/);
  assert.match(page.content(), /configured AI provider/);
  assert.match(page.content(), /IndexedDB on this device/);
  assert.match(page.content(), /retention settings/);
  page.cleanup();
});
test('leaving the recording page releases the microphone and timer', async () => {
  const page = await recording();
  await page.start();
  page.cleanup();
  assert.ok(page.events.includes('track-stop'));
  assert.ok(page.events.includes('recorder-stop'));
  assert.equal(page.timers.size, 0);
});

const validFeedback = { summary: 'A clear speech.', strengths: [], weaknesses: [], improvements: [], grammarErrors: [], repeatedWords: [], fillerWords: [], speakingLevel: 'Intermediate', practiceRecommendation: 'Practice your conclusion.' };
async function grade(response) {
  const claude = await load('../artifacts/api-server/src/lib/claude.ts', {
    '@workspace/api-zod': schemas,
    './transcription-timing': await load('../artifacts/api-server/src/lib/transcription-timing.ts', {}),
    '@anthropic-ai/sdk': class { messages = { create: async () => ({ content: [{ type: 'text', text: JSON.stringify(response) }] }) }; },
  }, { process: { env: { ANTHROPIC_API_KEY: 'test-key' } } });
  return claude.analyzeSpeechWithClaude({ topic: 'Education', category: 'General', difficulty: 'medium', transcript: 'Education helps us understand the world.', durationSeconds: 10 });
}
test('malformed AI results cannot become a fabricated default grade', async () => {
  await assert.rejects(() => grade({}));
});
test('out-of-range AI scores are rejected', async () => {
  await assert.rejects(() => grade({ scores: { grammar: 200, vocabulary: 60, fluency: 70, structure: 50, relevance: 90, confidence: 40, overall: 95 }, feedback: validFeedback }));
});
test('overall grade follows the documented weighted rubric', async () => {
  const result = await grade({ scores: { grammar: 80, vocabulary: 60, fluency: 70, structure: 50, relevance: 90, confidence: 40, overall: 95 }, feedback: validFeedback });
  assert.equal(result.scores.overall, 65);
});
test('speech counts come from the transcript rather than caller-supplied counts', async () => {
  analysisInput = undefined;
  await analyze({ ...input, transcript: 'Education  helps\n us understand the world.', wordCount: 999, sentenceCount: 999 });
  assert.equal(analysisInput.wordCount, 6);
  assert.equal(analysisInput.sentenceCount, 1);
});
test('a pending audio conversion cannot be overwritten by a new recording', async () => {
  const page = await recording();
  await page.start();
  page.stop();
  await page.start();
  assert.equal(page.events.filter(event => event === 'recorder-created').length, 1);
});
test('audio conversion completed after unmount cannot submit a session', async () => {
  const page = await recording();
  await page.start();
  page.tick(10);
  page.stop();
  const pendingSubmission = page.submit();
  const errorCount = page.errors.length;
  page.cleanup();
  page.readers[0].onloadend();
  await pendingSubmission;
  await Promise.resolve();
  assert.equal(page.errors.length, errorCount);
  assert.ok(!page.events.includes('submitted'));
});
test('recording duration follows elapsed time when background timer callbacks are delayed', async () => {
  const page = await recording();
  await page.start(); page.tick(10, 1);
  assert.equal(page.states[2], 10);
  page.cleanup();
});
test('a delayed background callback automatically stops at the duration cap', async () => {
  const page = await recording();
  await page.start();
  page.tick(recordingDrafts.MAX_RECORDING_DURATION_SECONDS + 45, 1);
  assert.equal(page.states[2], recordingDrafts.MAX_RECORDING_DURATION_SECONDS);
  assert.equal(page.events.filter(event => event === 'recorder-stop').length, 1);
  assert.equal(page.saved().duration, recordingDrafts.MAX_RECORDING_DURATION_SECONDS);
  assert.equal(page.saved().complete, true);
  page.cleanup();
});
test('stop captures elapsed duration even before a delayed timer fires', async () => {
  const page = await recording();
  await page.start(); page.tick(10, 0); page.stop();
  assert.equal(page.states[2], 10);
  const pending = page.submit(); page.readers[0].onloadend(); await pending;
  assert.equal(page.mutation().data.data.duration, 10);
  page.cleanup();
});
test('stopping a recording retains a review draft without submitting it', async () => {
  const page = await recording();
  await page.start(); page.tick(10); page.stop();
  assert.ok(!page.events.includes('submitted'));
  assert.equal(page.readers.length, 0);
  assert.ok(page.tree());
  page.cleanup();
});
test('failed analysis retains audio and allows explicit retry', async () => {
  const page = await recording({ failAnalysis: true });
  await page.start(); page.tick(10); page.stop();
  let pending = page.submit(); page.readers[0].onloadend(); await pending;
  assert.equal(page.events.filter(event => event === 'submitted').length, 1);
  assert.ok(!page.events.some(event => event.startsWith('navigate:')));
  const firstAudio = page.mutation().data.data.audio;
  const firstRequestId = page.mutation().data.data.clientRequestId;
  pending = page.submit(); page.readers[1].onloadend(); await pending;
  assert.equal(page.events.filter(event => event === 'submitted').length, 2);
  assert.equal(page.mutation().data.data.audio, firstAudio);
  assert.equal(page.mutation().data.data.clientRequestId, firstRequestId);
  assert.ok(page.saved().blob.size > 0);
  page.cleanup();
});

test('invalid selected topics redirect after checking recovery storage', async () => {
  const page = await recording({ badTopic: true });
  assert.ok(page.events.includes('navigate:/practice'));
  page.cleanup();
});

test('discarding a saved take keeps the newly selected topic and focus', async () => {
  const selectedTopic = { title: 'New selected prompt', category: 'General', difficulty: 'medium', goal: 'New chosen focus' };
  const savedTake = { userId: 'fixture-owner', clientRequestId: recordingDrafts.createRequestId(), blob: new Blob(['saved audio']), topic: { title: 'Older saved prompt', category: 'Personal', difficulty: 'easy' }, duration: 8, transcript: '', mimeType: 'audio/webm', mode: 'general', goal: 'Older saved focus', complete: true, updatedAt: 1 };
  const page = await recording({ savedTake, selectedTopic });
  assert.equal(page.states[0].title, selectedTopic.title);
  assert.match(page.content(), /New chosen focus/);
  page.discard();
  assert.equal(page.states[0].title, selectedTopic.title);
  assert.match(page.content(), /New chosen focus/);
  assert.equal(page.saved(), null);
  await page.start(); page.tick(6); page.stop();
  assert.equal(page.saved().topic.title, selectedTopic.title);
  assert.equal(page.saved().goal, selectedTopic.goal);
  page.cleanup();
});

test('resuming a saved take switches to its original topic and focus only after the choice', async () => {
  const selectedTopic = { title: 'New selected prompt', category: 'General', difficulty: 'medium', goal: 'New chosen focus' };
  const pauseDetection = { method: 'ambient-rms-p90-2s-v1', thresholdRms: 0.021 };
  const metrics = { audioDuration: 8, speakingSeconds: 6, pauseCount: 1, longestPause: 1, pauseDetection };
  const savedTake = { userId: 'fixture-owner', clientRequestId: recordingDrafts.createRequestId(), blob: new Blob(['saved audio']), topic: { title: 'Older saved prompt', category: 'Personal', difficulty: 'easy' }, duration: 8, transcript: '', mimeType: 'audio/webm', pauseDetection, metrics, mode: 'storytelling', goal: 'Older saved focus', complete: true, updatedAt: 1 };
  const page = await recording({ savedTake, selectedTopic });
  assert.equal(page.states[0].title, selectedTopic.title);
  assert.match(page.content(), /New chosen focus/);
  page.resume();
  assert.equal(page.states[0].title, savedTake.topic.title);
  assert.match(page.content(), /Older saved focus/);
  assert.doesNotMatch(page.content(), /New chosen focus/);
  const pending = page.submit(); page.readers[0].onloadend(); await pending;
  assert.equal(page.mutation().data.data.topic, savedTake.topic.title);
  assert.equal(page.mutation().data.data.practiceMode, savedTake.mode);
  assert.equal(page.mutation().data.data.clientRequestId, savedTake.clientRequestId);
  assert.deepEqual(page.mutation().data.data.deliveryMetrics, metrics);
  page.cleanup();
});

test('periodic chunks save an interrupted take before stop finalizes the full recording', async () => {
  const page = await recording();
  await page.start(); page.tick(3); page.emitChunk();
  assert.equal(page.saved().complete, false);
  assert.equal(page.saved().duration, 3);
  const requestId = page.saved().clientRequestId;
  page.tick(3); page.stop();
  assert.equal(page.saved().complete, true);
  assert.equal(page.saved().duration, 6);
  assert.equal(page.saved().clientRequestId, requestId);
  assert.ok(page.saved().blob.size > page.savedCopies[0].blob.size);
  page.cleanup();
});

test('recovered short interrupted takes require a restore decision and cannot be analyzed', async () => {
  const savedTake = { userId: 'fixture-owner', clientRequestId: recordingDrafts.createRequestId(), blob: new Blob(['partial']), topic: { title: 'Recovered topic', category: 'General', difficulty: 'medium' }, duration: 3, transcript: '', mimeType: 'audio/webm', mode: 'storytelling', goal: 'One useful example', complete: false, updatedAt: 1 };
  const page = await recording({ savedTake, badTopic: true });
  assert.match(page.content(), /Your take is still here/);
  assert.ok(!page.events.includes('recorder-created'));
  page.resume();
  assert.match(page.content(), /Recovered take/);
  assert.match(page.content(), /under 5 seconds/);
  assert.ok(!page.events.includes('submitted'));
  page.again();
  assert.equal(page.saved(), null);
  page.cleanup();
});

test('oversized recovered takes are retained without decoding or base64 conversion until discarded', async () => {
  let arrayBufferCalls = 0;
  const oversizedBlob = { size: recordingDrafts.MAX_RECORDING_BYTES + 1, type: 'audio/webm', arrayBuffer() { arrayBufferCalls++; throw new Error('must not decode'); } };
  const savedTake = { userId: 'fixture-owner', clientRequestId: recordingDrafts.createRequestId(), blob: oversizedBlob, topic: { title: 'Recovered topic', category: 'General', difficulty: 'medium' }, duration: 8, transcript: '', mimeType: 'audio/webm', mode: 'general', goal: 'One useful example', complete: true, updatedAt: 1 };
  const page = await recording({ savedTake });
  page.resume();
  assert.match(page.content(), /over the 25 MiB upload limit/);
  await page.analysisHandler()();
  assert.equal(arrayBufferCalls, 0);
  assert.equal(page.readers.length, 0);
  assert.ok(!page.events.includes('submitted'));
  assert.equal(page.saved(), savedTake);
  page.again();
  assert.equal(page.saved(), null);
  page.cleanup();
});

test('upload progress and analysis phase retain duplicate-submit lock and clean up the saved take', async () => {
  const page = await recording({ holdAnalysis: true });
  await page.start(); page.tick(10); page.stop();
  const handler = page.analysisHandler();
  const pending = handler();
  page.readers[0].onloadend();
  await new Promise(resolve => setImmediate(resolve));
  page.mutation().options.onProgress({ phase: 'uploading', percent: 37 });
  assert.match(page.content(), /Uploading 37%/);
  await handler();
  assert.equal(page.events.filter(event => event === 'submitted').length, 1);
  page.mutation().options.onProgress({ phase: 'analyzing', percent: 100 });
  assert.match(page.content(), /Analyzing speech/);
  page.finishAnalysis();
  await pending;
  assert.equal(page.saved(), null);
  assert.ok(page.events.includes('navigate:/analysis/42'));
  page.cleanup();
});

test('leaving while uploading aborts the request and preserves the stored take', async () => {
  const page = await recording({ holdAnalysis: true });
  await page.start(); page.tick(10); page.stop();
  const pending = page.submit();
  page.readers[0].onloadend();
  await new Promise(resolve => setImmediate(resolve));
  page.cleanup();
  await pending;
  assert.equal(page.mutation().options.signal.aborted, true);
  assert.ok(page.saved().blob.size > 0);
  assert.ok(!page.events.some(event => event.startsWith('navigate:')));
});

async function transcriptionFixture({ provider = 'openai', failOpenAI = false, geminiText = 'Communication skills matter.', segmentData = [], wordData = [] } = {}) {
  const calls = [];
  const aiModels = await load('../artifacts/api-server/src/lib/ai-models.ts', {}, { process: { env: {} } });
  const ai = await load('../artifacts/api-server/src/lib/ai.ts', {
    '@workspace/api-zod': schemas,
    './transcription-timing': await load('../artifacts/api-server/src/lib/transcription-timing.ts', {}),
    './rubrics': {}, './ai-models': aiModels, './logger': { logger: { info() {}, warn() {}, error() {} } },
    openai: { __esModule: true, default: class { audio = { transcriptions: { create: async request => { calls.push({ provider: 'openai', filename: request.file.name, model: request.model, format: request.response_format, granularities: request.timestamp_granularities }); if (failOpenAI) throw new Error('Quota unavailable'); return { text: 'Communication skills matter.', duration: 3, segments: segmentData, words: wordData }; } } }; }, toFile: async (_data, name) => ({ name }) },
    '@google/genai': { GoogleGenAI: class { models = { generateContent: async request => { calls.push({ provider: 'gemini', model: request.model, mimeType: request.contents[0].parts[0].inlineData.mimeType }); return { text: geminiText }; } }; } },
    '@anthropic-ai/sdk': class {},
  }, { process: { env: { OPENAI_API_KEY: 'test', GEMINI_API_KEY: 'test', AI_PROVIDER: provider } } });
  return { ai, calls };
}
test('transcription falls back to Gemini when OpenAI is unavailable', async () => {
  const { ai, calls } = await transcriptionFixture({ failOpenAI: true });
  assert.equal(await ai.transcribeSpeechWithFallback('YWJj', 'audio/wav'), 'Communication skills matter.');
  assert.deepEqual(calls.map(call => call.provider), ['openai', 'gemini']);
  assert.equal(calls[0].filename, 'speech.wav');
  assert.equal(calls[1].mimeType, 'audio/wav');
});
test('Gemini can be selected as the primary transcription provider', async () => {
  const { ai, calls } = await transcriptionFixture({ provider: 'gemini' });
  await ai.transcribeSpeechWithFallback('YWJj');
  assert.deepEqual(calls.map(call => call.provider), ['gemini']);
});
test('empty transcription is rejected when no provider can transcribe speech', async () => {
  const { ai } = await transcriptionFixture({ failOpenAI: true, geminiText: '   ' });
  await assert.rejects(() => ai.transcribeSpeechWithFallback('YWJj'));
});

test('real provider timestamps retain provenance; plain text fallback has no timing', async () => {
  const segments = [{ start: 0, end: 2, text: 'Communication skills matter.' }];
  const f = await transcriptionFixture({ segmentData: segments });
  const result = await f.ai.transcribeSpeechWithMetadata('YWJj', 'audio/webm', 3);
  assert.equal(f.calls[0].model, 'whisper-1');
  assert.equal(f.calls[0].format, 'verbose_json');
  assert.deepEqual(f.calls[0].granularities, ['word', 'segment']);
  assert.equal(result.timingQuality, 'provider');
  assert.deepEqual(result.segments, segments);
  assert.equal(result.provider, 'openai');
  const g = await transcriptionFixture({ provider: 'gemini' });
  const plain = await g.ai.transcribeSpeechWithMetadata('YWJj', 'audio/webm', 3);
  assert.deepEqual(plain.segments, []);
  assert.equal(plain.timingQuality, 'unavailable');
  assert.equal(plain.source, 'gemini-2.0-flash');
  assert.equal(g.calls[0].model, 'gemini-2.0-flash');
});

test('Whisper prefers valid words, falls back to valid segments, then stays honestly untimed', async () => {
  const segments = [{ start: 0, end: 3, text: 'Communication skills matter.' }];
  const words = [
    { start: 0, end: .8, word: 'Communication' },
    { start: .8, end: 1.5, word: 'skills' },
    { start: 1.5, end: 2.2, word: 'matter.' },
  ];
  const preferred = await transcriptionFixture({ segmentData: segments, wordData: words });
  assert.deepEqual((await preferred.ai.transcribeSpeechWithMetadata('YWJj', 'audio/webm', 3)).segments, words.map(({ word, ...timing }) => ({ ...timing, text: word })));

  const fallback = await transcriptionFixture({ segmentData: segments, wordData: [{ start: 2, end: 1, word: 'invalid' }] });
  assert.deepEqual((await fallback.ai.transcribeSpeechWithMetadata('YWJj', 'audio/webm', 3)).segments, segments);

  const unavailable = await transcriptionFixture({ segmentData: [{ start: 0, end: 4, text: 'too long' }], wordData: [{ start: -1, end: 1, word: 'invalid' }] });
  const result = await unavailable.ai.transcribeSpeechWithMetadata('YWJj', 'audio/webm', 3);
  assert.deepEqual(result.segments, []);
  assert.equal(result.timingQuality, 'unavailable');
});
