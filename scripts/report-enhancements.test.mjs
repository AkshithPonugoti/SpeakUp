import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
const requireApi = createRequire(new URL('../artifacts/api-server/package.json', import.meta.url));
const { transform } = requireApi('esbuild');
async function load(path) {
  const { code } = await transform(await readFile(new URL(path, import.meta.url), 'utf8'), { loader: 'ts', format: 'cjs' });
  const module = { exports: {} };
  new Function('module', 'exports', code)(module, module.exports);
  return module.exports;
}
test('text revisions validate changed text without mutating the original report', async () => {
  const { validateRevision } = await load('../artifacts/api-server/src/lib/report-revisions.ts');
  const report = { transcript: 'I goes to class.' };
  assert.deepEqual(validateRevision({ transcript: 'I go to class.', reason: 'Recognition error' }, report.transcript), { transcript: 'I go to class.', reason: 'Recognition error' });
  assert.equal(report.transcript, 'I goes to class.');
  assert.equal(validateRevision({ transcript: '  ' }, report.transcript), null);
  assert.equal(validateRevision({ transcript: report.transcript }, report.transcript), null);
  assert.equal(validateRevision({ transcript: 'x'.repeat(20001) }, report.transcript), null);
});
test('issue reports reject unknown categories and oversized comments', async () => {
  const { validateFeedbackEvent } = await load('../artifacts/api-server/src/lib/report-revisions.ts');
  assert.deepEqual(validateFeedbackEvent({ kind: 'recognition', comment: '  missed words  ' }), { kind: 'recognition', comment: 'missed words' });
  assert.equal(validateFeedbackEvent({ kind: 'arbitrary' }), null);
  assert.equal(validateFeedbackEvent({ kind: 'unhelpful', comment: 'x'.repeat(1001) }), null);
});
test('timed quote lookup preserves repeated occurrences and rejects invalid timing', async () => {
  const { evidenceRanges } = await load('../artifacts/speakup/src/lib/audio-timeline.ts');
  const segments = [{ start: 0, end: 2, text: 'I think this works.' }, { start: 3, end: 5, text: 'I think we should try.' }];
  assert.deepEqual(evidenceRanges('I think', segments, 8), [{ start: 0, end: 2 }, { start: 3, end: 5 }]);
  assert.deepEqual(evidenceRanges('this works. I think', segments, 8), [{ start: 0, end: 5 }]);
  assert.deepEqual(evidenceRanges('made up', segments, 8), []);
  assert.deepEqual(evidenceRanges('I think', [{ start: -1, end: 2, text: 'I think' }], 8), []);
  assert.deepEqual(evidenceRanges('I think', [{ start: 7, end: 99, text: 'I think' }], 8), []);
});
test('waveform pauses derive from actual samples, ignoring leading and trailing silence', async () => {
  const { audioOverview } = await load('../artifacts/speakup/src/lib/audio-timeline.ts');
  const samples = Float32Array.from([...Array(100).fill(0), ...Array(100).fill(.5), ...Array(70).fill(0), ...Array(100).fill(.5), ...Array(100).fill(0)]);
  const result = audioOverview(samples, 100);
  assert.equal(result.peaks.length, 80);
  assert.equal(result.pauses.length, 1);
  assert.equal(result.pauses[0].start, 2);
  assert.equal(result.pauses[0].end, 2.7);
  assert.equal(audioOverview(samples, 100, 0.05).pauses.length, 1);
  const lowSignal = Float32Array.from([...Array(100).fill(0), ...Array(100).fill(.02), ...Array(70).fill(0), ...Array(100).fill(.02)]);
  assert.equal(audioOverview(lowSignal, 100, 0.015).pauses.length, 1);
  assert.equal(audioOverview(lowSignal, 100, 0.05).pauses.length, 0);
  assert.throws(() => audioOverview(samples, 0), RangeError);
  assert.throws(() => audioOverview(samples, 100, 0.5), RangeError);
});
