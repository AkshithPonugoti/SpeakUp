import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';
function load(file) {
  const source = ts.transpile(fs.readFileSync(file, 'utf8'), { module: ts.ModuleKind.CommonJS });
  const module = { exports: {} }; new Function('module', 'exports', source)(module, module.exports); return module.exports;
}
test('provider segments reject overlap, missing text and out of bounds without estimating', () => {
  const { MAX_TRANSCRIPT_TIMING_ITEMS, selectProviderTiming, validateSegments, validateWords } = load('artifacts/api-server/src/lib/transcription-timing.ts');
  assert.deepEqual(validateSegments([{ start: 0, end: 2, text: 'Hello' }], 3), [{ start: 0, end: 2, text: 'Hello' }]);
  for (const value of [[{ start: -1, end: 2, text: 'Hello' }], [{ start: 0, end: 4, text: 'Hello' }], [{ start: 0, end: 2, text: '' }], [{ start: 0, end: 2, text: 'A' }, { start: 1, end: 3, text: 'B' }]]) assert.deepEqual(validateSegments(value, 3), []);
  assert.deepEqual(validateWords([{ start: 0, end: 1, word: ' Hello ' }], 3), [{ start: 0, end: 1, text: 'Hello' }]);
  assert.deepEqual(selectProviderTiming([{ start: 0, end: 1, word: 'Hello' }], [{ start: 0, end: 2, text: 'Hello there' }], 3), [{ start: 0, end: 1, text: 'Hello' }]);
  assert.deepEqual(selectProviderTiming([{ start: 2, end: 1, word: 'bad' }], [{ start: 0, end: 2, text: 'Hello there' }], 3), [{ start: 0, end: 2, text: 'Hello there' }]);
  assert.deepEqual(validateWords(Array.from({ length: MAX_TRANSCRIPT_TIMING_ITEMS + 1 }, (_, index) => ({ start: index, end: index + .5, word: 'word' })), MAX_TRANSCRIPT_TIMING_ITEMS + 1), []);
});
test('claiming jobs fences stale workers and bounds retries', () => {
  const { CLAIM_SQL } = load('artifacts/api-server/src/lib/job-policy.ts');
  assert.match(CLAIM_SQL, /SKIP LOCKED/);
  assert.match(CLAIM_SQL, /attempts < 3/);
  assert.match(CLAIM_SQL, /lease_until < now\(\)/);
  assert.match(CLAIM_SQL, /lease_token/);
  assert.match(CLAIM_SQL, /next_attempt_at <= now\(\)/);
  assert.match(CLAIM_SQL, /expires_at > now\(\)/);
});
test('invalid/auth/quota errors terminate; rate limits and connectivity retry', () => {
  const { isTransientAnalysisError } = load('artifacts/api-server/src/lib/job-policy.ts');
  for (const error of [{ status: 401 }, { status: 400 }, { code: 'ENOENT' }, new Error('insufficient_quota'), new Error('No speech detected'), new Error('Speech failed', { cause: { status: 403 } })]) assert.equal(isTransientAnalysisError(error), false);
  for (const error of [{ status: 429, message: 'Rate limit' }, { status: 500 }, new Error('Connection timed out')]) assert.equal(isTransientAnalysisError(error), true);
});
