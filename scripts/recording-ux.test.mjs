import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { test } from 'node:test';

const requireApi = createRequire(new URL('../artifacts/api-server/package.json', import.meta.url));
const { transform } = requireApi('esbuild');

async function load(relativePath, modules = {}, globals = {}) {
  const source = await readFile(new URL(relativePath, import.meta.url), 'utf8');
  const { code } = await transform(source, {
    loader: relativePath.endsWith('.tsx') ? 'tsx' : 'ts',
    format: 'cjs',
    jsx: 'automatic',
  });
  const module = { exports: {} };
  const context = {
    module,
    exports: module.exports,
    require: name => {
      if (name in modules) return modules[name];
      throw new Error(`Unexpected module: ${name}`);
    },
    ...globals,
  };
  new Function(...Object.keys(context), code)(...Object.values(context));
  return module.exports;
}

const recordingDrafts = await load('../artifacts/speakup/src/lib/recording-drafts.ts');
const soundCheck = await load('../artifacts/speakup/src/lib/sound-check.ts');
const recordingUx = await load('../artifacts/speakup/src/lib/recording-ux.ts', {
  './recording-drafts': recordingDrafts,
});

function sessionStorageFixture(initial = {}) {
  const values = new Map(Object.entries(initial));
  return {
    values,
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: key => values.delete(key),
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

const flush = () => new Promise(resolve => setImmediate(resolve));

async function recordingFixture({ acknowledged = false, recovered = false } = {}) {
  const storage = sessionStorageFixture({
    speakup_current_topic: JSON.stringify({ title: 'A useful lesson', category: 'Personal', difficulty: 'easy' }),
    ...(acknowledged ? { [recordingUx.RECORDING_CONSENT_SESSION_KEY]: 'acknowledged' } : {}),
  });
  const states = [];
  const refs = [];
  const effects = [];
  const timers = new Map();
  const toasts = [];
  let stateIndex = 0;
  let refIndex = 0;
  let initialRender = true;
  let timerId = 0;
  let clock = 0;
  let requests = 0;
  let recorderStops = 0;
  let deletes = 0;
  let saved = null;
  let activeRecorder = null;

  class FakeBlob {
    constructor(parts = [], options = {}) {
      this.size = parts.reduce((total, part) => {
        if (typeof part === 'string') return total + Buffer.byteLength(part);
        if (typeof part?.size === 'number') return total + part.size;
        if (typeof part?.byteLength === 'number') return total + part.byteLength;
        return total;
      }, 0);
      this.type = options.type || '';
    }
    async arrayBuffer() { return new ArrayBuffer(0); }
  }

  class FakeMediaRecorder {
    state = 'inactive';
    mimeType = 'audio/webm';
    constructor() { activeRecorder = this; }
    start(timeslice) {
      assert.equal(timeslice, 1000);
      this.state = 'recording';
    }
    stop() {
      if (this.state === 'inactive') return;
      this.state = 'inactive';
      recorderStops++;
      this.onstop?.();
    }
    emit(size) {
      this.ondataavailable?.({ data: new FakeBlob([{ size }], { type: this.mimeType }) });
    }
  }

  const recoveredTake = recovered ? {
    userId: 'owner', clientRequestId: 'saved-take', blob: new FakeBlob(['saved audio'], { type: 'audio/webm' }),
    topic: { title: 'Saved topic', category: 'Personal', difficulty: 'easy' }, duration: 8, transcript: '',
    mimeType: 'audio/webm', mode: 'general', goal: 'One example', complete: true, updatedAt: 1,
  } : null;

  class FakeAudioContext {
    state = 'running';
    createAnalyser() {
      return { fftSize: 256, frequencyBinCount: 128, getByteFrequencyData() {} };
    }
    createMediaStreamSource() { return { connect() {} }; }
    close() { this.state = 'closed'; }
  }

  const setInterval = callback => {
    const id = ++timerId;
    timers.set(id, callback);
    return id;
  };
  const clearInterval = id => timers.delete(id);
  const React = {
    useState(initial) {
      const index = stateIndex++;
      if (!(index in states)) states[index] = typeof initial === 'function' ? initial() : initial;
      return [states[index], next => { states[index] = typeof next === 'function' ? next(states[index]) : next; }];
    },
    useRef(initial) {
      const index = refIndex++;
      return (refs[index] ??= { current: initial });
    },
    useEffect(callback) {
      if (initialRender) effects.push(callback);
    },
  };
  const jsx = (type, props) => ({ type, props });
  const stream = { getTracks: () => [{ stop() {} }] };
  const uxForFixture = {
    ...recordingUx,
    hasRecordingConsent: () => recordingUx.hasRecordingConsent(storage),
    rememberRecordingConsent: () => recordingUx.rememberRecordingConsent(storage),
    readRecordingSessionValue: key => recordingUx.readRecordingSessionValue(key, storage),
    removeRecordingSessionValue: key => recordingUx.removeRecordingSessionValue(key, storage),
  };
  const toast = {
    info: (message, options) => toasts.push({ kind: 'info', message, options }),
    error: (message, options) => toasts.push({ kind: 'error', message, options }),
    success: (message, options) => toasts.push({ kind: 'success', message, options }),
  };
  const icons = Object.fromEntries(['Mic', 'Square', 'Loader2', 'AlertCircle', 'Check', 'ArrowRight', 'RotateCcw', 'Target', 'Lightbulb', 'AudioLines'].map(name => [name, name]));
  const component = await load('../artifacts/speakup/src/pages/Record.tsx', {
    react: React,
    'react/jsx-runtime': { jsx, jsxs: jsx, Fragment: 'Fragment' },
    '@workspace/auth-web': { useAuth: () => ({ user: { id: 'owner' } }) },
    '@/lib/recording-drafts': {
      ...recordingDrafts,
      createRecordingDraftStore: () => ({
        load: async () => recoveredTake,
        save: async draft => { saved = draft; },
        delete: async () => { deletes++; saved = null; },
      }),
      analyzeRecording: async () => ({ id: 1 }),
    },
    '@/lib/recording-ux': uxForFixture,
    '@/lib/audio-metrics': { measureAudio: () => null },
    '@/lib/sound-check': soundCheck,
    '@/components/VisualPresenceCamera': { VisualPresenceCamera: 'VisualPresenceCamera' },
    '@/hooks/use-visual-presence': { useVisualPresence: () => ({ videoRef: { current: null }, status: 'off', error: '', metrics: undefined, start: async () => false, stop: () => undefined, reset() {} }) },
    '@/components/BodyLanguageCamera': { BodyLanguageCamera: 'BodyLanguageCamera' },
    '@/hooks/use-body-language': { useBodyLanguage: () => ({ videoRef: { current: null }, status: 'off', error: '', metrics: undefined, cue: undefined, start: async () => false, stop: () => undefined, reset() {} }) },
    '@/components/LiveCoachingHUD': { LiveCoachingHUD: 'LiveCoachingHUD' },
    '@/components/ui/button': { Button: 'button' },
    '@/components/ui/card': { Card: 'Card', CardContent: 'CardContent' },
    '@/components/ui/dialog': Object.fromEntries(['Dialog', 'DialogContent', 'DialogDescription', 'DialogFooter', 'DialogHeader', 'DialogTitle'].map(name => [name, name])),
    'lucide-react': icons,
    sonner: { toast },
    'framer-motion': { motion: { div: 'div' } },
    wouter: { useLocation: () => ['', () => {}] },
  }, {
    window: { AudioContext: FakeAudioContext, setInterval, addEventListener() {}, removeEventListener() {} },
    document: { addEventListener() {}, removeEventListener() {} },
    navigator: { mediaDevices: { getUserMedia: async () => { requests++; return stream; } } },
    MediaRecorder: FakeMediaRecorder,
    Blob: FakeBlob,
    FileReader: class {},
    URL: { createObjectURL: () => 'blob:take', revokeObjectURL() {} },
    Date: class extends Date { static now() { return clock; } },
    setInterval,
    clearInterval,
    requestAnimationFrame: () => 1,
    cancelAnimationFrame() {},
    Buffer,
  });

  component.default();
  const cleanups = effects.map(effect => effect());
  initialRender = false;
  await flush();

  const render = () => {
    stateIndex = 0;
    refIndex = 0;
    return component.default();
  };
  const findButton = label => nodes(render()).find(node => node.type === 'button' && text(node).includes(label));
  const click = label => {
    const button = findButton(label);
    assert.ok(button, `Expected button: ${label}`);
    assert.notEqual(button.props.disabled, true, `Expected enabled button: ${label}`);
    return button.props.onClick();
  };

  return {
    storage,
    render,
    click,
    async start() { click('Start recording'); await flush(); },
    async continue() { click('Continue'); await flush(); },
    emit: size => activeRecorder.emit(size),
    tick(seconds) {
      clock += seconds * 1000;
      for (const callback of [...timers.values()]) callback();
    },
    requests: () => requests,
    recorderStops: () => recorderStops,
    deletes: () => deletes,
    saved: () => saved,
    toasts,
    cleanup: () => cleanups.forEach(cleanup => cleanup?.()),
  };
}

test('recording acknowledgement is guarded and scoped to session storage', () => {
  const firstSession = sessionStorageFixture();
  assert.equal(recordingUx.hasRecordingConsent(firstSession), false);
  assert.equal(recordingUx.rememberRecordingConsent(firstSession), true);
  assert.equal(recordingUx.hasRecordingConsent(firstSession), true);
  assert.equal(recordingUx.hasRecordingConsent(sessionStorageFixture()), false);

  const blocked = {
    getItem() { throw new Error('blocked'); },
    setItem() { throw new Error('blocked'); },
    removeItem() { throw new Error('blocked'); },
  };
  assert.doesNotThrow(() => recordingUx.hasRecordingConsent(blocked));
  assert.equal(recordingUx.hasRecordingConsent(blocked), false);
  assert.equal(recordingUx.rememberRecordingConsent(blocked), false);
  assert.equal(recordingUx.removeRecordingSessionValue('anything', blocked), false);
});

test('the consent dialog blocks the first microphone request until Continue', async () => {
  const page = await recordingFixture();
  await page.start();
  assert.equal(page.requests(), 0);
  assert.equal(nodes(page.render()).find(node => node.type === 'Dialog').props.open, true);

  page.click('Cancel');
  assert.equal(page.requests(), 0);
  assert.equal(recordingUx.hasRecordingConsent(page.storage), false);

  await page.start();
  await page.continue();
  assert.equal(page.requests(), 1);
  assert.equal(recordingUx.hasRecordingConsent(page.storage), true);
  page.cleanup();
});

test('Sound Check is offered without microphone access only for a fresh studio take', async () => {
  const fresh = await recordingFixture({ acknowledged: true });
  const freshDialogs = nodes(fresh.render()).filter(node => node.type === 'Dialog');
  assert.equal(freshDialogs[0].props.open, true);
  assert.equal(fresh.requests(), 0);
  fresh.cleanup();

  const recovered = await recordingFixture({ acknowledged: true, recovered: true });
  const recoveredDialogs = nodes(recovered.render()).filter(node => node.type === 'Dialog');
  assert.equal(recoveredDialogs[0].props.open, false);
  assert.match(text(recovered.render()), /Your take is still here/);
  assert.equal(recovered.requests(), 0);
  recovered.cleanup();
});

test('duration and size automatic stops have distinct actionable feedback', async () => {
  assert.match(recordingUx.automaticRecordingStopFeedback('duration').title, /10-minute duration limit/);
  assert.match(recordingUx.automaticRecordingStopFeedback('size').title, /25 MiB size limit/);
  assert.equal(recordingUx.automaticRecordingStopReason(recordingDrafts.MAX_RECORDING_DURATION_SECONDS, 0), 'duration');
  assert.equal(recordingUx.automaticRecordingStopReason(0, recordingDrafts.MAX_RECORDING_BYTES), 'size');

  const page = await recordingFixture({ acknowledged: true });
  await page.start();
  page.tick(recordingDrafts.MAX_RECORDING_DURATION_SECONDS);
  const durationToast = page.toasts.find(entry => /duration limit/.test(entry.message));
  assert.ok(durationToast);
  assert.equal(durationToast.options.action.label, recordingUx.AUTOMATIC_STOP_ACTION_LABEL);
  assert.ok(page.saved(), 'duration-stopped draft should remain available');
  assert.equal(page.deletes(), 0);
  page.cleanup();
});

test('recording size thresholds drive meter classes, ARIA values, and a quiet transcript region', async () => {
  const limit = recordingDrafts.MAX_RECORDING_BYTES;
  assert.equal(recordingUx.recordingSizeProgress(limit * 0.8 - 1).indicatorClassName, 'bg-primary');
  assert.equal(recordingUx.recordingSizeProgress(limit * 0.8).indicatorClassName, 'bg-amber-500');
  assert.equal(recordingUx.recordingSizeProgress(limit).indicatorClassName, 'bg-destructive');

  const page = await recordingFixture({ acknowledged: true });
  await page.start();
  page.emit(limit * 0.8);
  const tree = page.render();
  const meter = nodes(tree).find(node => node.props?.role === 'progressbar' && node.props['aria-label'] === 'Recording size');
  assert.equal(meter.props['aria-valuemin'], 0);
  assert.equal(meter.props['aria-valuemax'], limit);
  assert.equal(meter.props['aria-valuenow'], limit * 0.8);
  assert.equal(meter.props['aria-valuetext'], '20 MiB of 25 MiB');
  assert.match(nodes(meter).find(node => typeof node.props?.className === 'string' && node.props.className.includes('bg-amber-500')).props.className, /bg-amber-500/);
  const transcript = nodes(tree).find(node => node.props?.['aria-labelledby'] === 'live-transcript-heading');
  assert.equal(transcript.props['aria-live'], 'off');
  assert.ok(nodes(tree).some(node => node.type === 'h2' && /Recording room/.test(text(node))));
  page.cleanup();
});

test('the 25 MiB cap stops recording and preserves the draft until its action is chosen', async () => {
  const page = await recordingFixture({ acknowledged: true });
  await page.start();
  page.emit(recordingDrafts.MAX_RECORDING_BYTES);
  assert.equal(page.recorderStops(), 1);
  assert.equal(page.saved().blob.size, recordingDrafts.MAX_RECORDING_BYTES);
  assert.equal(page.deletes(), 0);
  const sizeToast = page.toasts.find(entry => /size limit/.test(entry.message));
  assert.ok(sizeToast);
  assert.equal(sizeToast.options.action.label, 'Discard and start over');
  sizeToast.options.action.onClick();
  assert.equal(page.deletes(), 1);
  assert.equal(page.saved(), null);
  page.cleanup();
});

test('automatic-stop actions cannot discard another owner or a newer draft', async () => {
  const original = { userId: 'owner', clientRequestId: 'take-1', updatedAt: 10 };
  assert.equal(recordingUx.canDiscardRecordingDraft(original, original, 'owner'), true);
  assert.equal(recordingUx.canDiscardRecordingDraft(original, original, 'other-owner'), false);
  assert.equal(recordingUx.canDiscardRecordingDraft(original, { ...original, clientRequestId: 'take-2' }, 'owner'), false);
  assert.equal(recordingUx.canDiscardRecordingDraft(original, { ...original, updatedAt: 11 }, 'owner'), false);

  const page = await recordingFixture({ acknowledged: true });
  await page.start();
  page.emit(recordingDrafts.MAX_RECORDING_BYTES);
  const staleAction = page.toasts.find(entry => /size limit/.test(entry.message)).options.action.onClick;
  const stoppedRequestId = page.saved().clientRequestId;
  page.click('Record again');
  await page.start();
  page.emit(100);
  page.click('Stop recording');
  const newerRequestId = page.saved().clientRequestId;
  assert.notEqual(newerRequestId, stoppedRequestId);
  assert.equal(page.deletes(), 1);
  staleAction();
  assert.equal(page.deletes(), 1);
  assert.equal(page.saved().clientRequestId, newerRequestId);
  page.cleanup();
});

test('supported recording MIME selection prefers browser-supported formats and degrades safely', () => {
  assert.deepEqual(
    recordingUx.pickSupportedRecordingMimeType({ isTypeSupported: type => type === 'audio/webm;codecs=opus' }),
    { mimeType: 'audio/webm;codecs=opus', extension: 'webm' },
  );
  assert.deepEqual(
    recordingUx.pickSupportedRecordingMimeType({ isTypeSupported: type => type === 'audio/mp4' }),
    { mimeType: 'audio/mp4', extension: 'mp4' },
  );
  assert.equal(recordingUx.pickSupportedRecordingMimeType({ isTypeSupported: () => false }), null);
  assert.equal(recordingUx.pickSupportedRecordingMimeType({}), null);
});

test('microphone and storage errors map to actionable user messages', () => {
  const denied = recordingUx.microphoneErrorMessage({ name: 'NotAllowedError' });
  assert.match(denied.title, /permission/i);
  assert.equal(denied.canRetry, true);
  const missing = recordingUx.microphoneErrorMessage({ name: 'NotFoundError' });
  assert.match(missing.description, /microphone/i);
  const insecure = recordingUx.microphoneErrorMessage(null, { secureContext: false });
  assert.match(insecure.title, /secure/i);
  assert.equal(insecure.canRetry, false);
  const unsupported = recordingUx.microphoneErrorMessage(null, { hasMediaRecorder: false });
  assert.match(unsupported.title, /not supported/i);

  assert.match(recordingUx.storageErrorMessage({ name: 'QuotaExceededError' }), /storage space/i);
  assert.match(recordingUx.storageErrorMessage(new Error('Unable to open browser storage.')), /unavailable/i);
  assert.equal(recordingUx.formatAudioInputLabel('', 0), 'Microphone 1');
  assert.equal(recordingUx.formatAudioInputLabel('USB Mic', 1), 'USB Mic');
});

test('rolling WPM uses bounded recent recognition snapshots and falls during pauses', () => {
  const tracker = new recordingUx.RollingWpmTracker();
  tracker.reset(0);
  for (let second = 1; second <= 15; second++) {
    const transcript = Array.from({ length: second * 2 }, (_, index) => `word${index}`).join(' ');
    const estimate = tracker.observeTranscript(transcript, second * 1000);
    if (second < 5) assert.equal(estimate, null);
  }
  assert.equal(tracker.estimate(15_000), 120);
  assert.equal(tracker.estimate(16_000), 112);
  assert.equal(tracker.estimate(20_000), 80);
  assert.equal(tracker.estimate(30_000), 0);

  const revised = new recordingUx.RollingWpmTracker();
  revised.reset(0);
  assert.equal(revised.observeWordCount(12, 5_000), 144);
  assert.equal(revised.observeWordCount(8, 6_000), 80);
  assert.equal(revised.observeWordCount(14, 7_000), 120);

  const bounded = new recordingUx.RollingWpmTracker();
  bounded.reset(0);
  for (let timestamp = 10; timestamp <= 60_000; timestamp += 10) bounded.observeWordCount(timestamp / 10, timestamp);
  assert.ok(bounded.retainedSampleCount <= 64, `retained ${bounded.retainedSampleCount} samples`);
});

test('live pacing bands and unavailable state are explicit and accessible', async () => {
  const source = await readFile(new URL('../artifacts/speakup/src/pages/Record.tsx', import.meta.url), 'utf8');
  assert.match(source, /wpm < 110[\s\S]*label: 'Too slow'/);
  assert.match(source, /wpm < 120[\s\S]*label: 'Near target'/);
  assert.match(source, /wpm <= 150[\s\S]*label: 'Target pace'/);
  assert.match(source, /wpm <= 165[\s\S]*label: 'Near target'/);
  assert.match(source, /label: 'Too fast'/);
  assert.match(source, /Too slow: under 110 WPM\. Near target: 110-119 or 151-165\. Target: 120-150\. Too fast: over 165\./);
  assert.match(source, /Live pacing is unavailable in this browser\. Audio recording is unaffected\./);
  assert.match(source, /15-second rolling estimate/);
  assert.match(source, /rollingWpmRef\.current\.estimate\(now\)/);
  assert.match(source, /aria-labelledby="live-pacing-heading"/);
  assert.match(source, /aria-label="Estimated rolling speaking pace"/);
  assert.equal((source.match(/aria-label="Estimated rolling speaking pace"/g) || []).length, 1);
  assert.ok(source.indexOf('aria-label="Estimated rolling speaking pace"') < source.indexOf('aria-labelledby="live-pacing-heading"'), 'numeric WPM belongs in the Recording room header');
});

test('optional camera stays separate from MediaRecorder and declares local-only cleanup', async () => {
  const [record, hook, component] = await Promise.all([
    readFile(new URL('../artifacts/speakup/src/pages/Record.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../artifacts/speakup/src/hooks/use-visual-presence.ts', import.meta.url), 'utf8'),
    readFile(new URL('../artifacts/speakup/src/components/VisualPresenceCamera.tsx', import.meta.url), 'utf8'),
  ]);
  assert.match(record, /new MediaRecorder\(streamRef\.current!/);
  assert.match(record, /pickSupportedRecordingMimeType/);
  assert.doesNotMatch(record, /addTrack|getVideoTracks/);
  assert.match(hook, /getUserMedia\(\{[\s\S]*audio: false,[\s\S]*video:/);
  assert.match(hook, /getTracks\(\)\.forEach\(track => track\.stop\(\)\)/);
  assert.match(hook, /taskRef\.current\?\.close\(\)/);
  assert.match(hook, /cancelAnimationFrame/);
  assert.match(hook, /cueTrackerRef\.current\.reset\(\)/);
  assert.match(record, /visualPresence\.stop\(\)/);
  assert.match(component, /muted playsInline autoPlay/);
  assert.match(component, /status === 'analyzing' && cue/);
  assert.match(component, /aria-live="polite"/);
  assert.match(component, /Video is never recorded, uploaded, or stored/);
  assert.match(record, /only bounded aggregate estimates and sample counts/);
});
