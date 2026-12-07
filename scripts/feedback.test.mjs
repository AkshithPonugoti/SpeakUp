import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
const requireApi = createRequire(new URL('../artifacts/api-server/package.json', import.meta.url));
const { transform } = requireApi('esbuild');
async function load(path, modules, append = '') {
  const source = await readFile(new URL(path, import.meta.url), 'utf8');
  const { code } = await transform(source + append, { loader: 'ts', format: 'cjs' });
  const module = { exports: {} };
  new Function('require', 'module', 'exports', 'process', code)(name => modules[name] ?? createRequire(new URL(path, import.meta.url))(name), module, module.exports, { env: {} });
  return module.exports;
}
const schemas = await load('../lib/api-zod/src/generated/api.ts', {});
const rubrics = await load('../artifacts/api-server/src/lib/rubrics.ts', {});
const aiModels = await load('../artifacts/api-server/src/lib/ai-models.ts', {});
const ai = await load('../artifacts/api-server/src/lib/ai.ts', {
  './transcription-timing': await load('../artifacts/api-server/src/lib/transcription-timing.ts', {}),
  './rubrics': rubrics, './ai-models': aiModels, '@workspace/api-zod': schemas, './logger': { logger: { warn() {}, info() {} } },
  openai: { __esModule: true, default: class {} }, '@google/genai': { GoogleGenAI: class {} }, '@anthropic-ai/sdk': class {},
}, '\nexport { processAnalysisJson };');
const transcript = 'Education helps people share ideas. We is learning together.';
const base = {
  scores: { grammar: 60, vocabulary: 70, fluency: 70, structure: 65, relevance: 80, confidence: 60, overall: 90 },
  feedback: { summary: 'Keep practicing.', strengths: [], weaknesses: [], improvements: [], grammarErrors: [], repeatedWords: [], fillerWords: [], speakingLevel: 'Intermediate', practiceRecommendation: 'Practice grammar.' },
};
test('feedback preserves exact evidence and removes invented quotes or duplicate skills', () => {
  const result = ai.processAnalysisJson({ ...base, feedback: { ...base.feedback, scoreEvidence: [
    { skill: 'grammar', quote: 'We is learning together.', reason: 'Subject agreement.', suggestion: 'Use are.' },
    { skill: 'grammar', quote: 'Education', reason: 'Duplicate.', suggestion: 'Try again.' },
    { skill: 'confidence', quote: 'I am absolutely confident!', reason: 'Invented.', suggestion: 'Try again.' },
  ] } }, { transcript });
  assert.equal(result.feedback.scoreEvidence.length, 1);
  assert.equal(result.feedback.scoreEvidence[0].quote, 'We is learning together.');
});
test('grammar highlighting can only use wording present in the transcript', () => {
  const result = ai.processAnalysisJson({ ...base, feedback: { ...base.feedback, grammarCorrections: [
    { original: 'We is learning together.', corrected: 'We are learning together.', explanation: 'Subject agreement.' },
    { original: 'This was never said.', corrected: 'This was not said.', explanation: 'Invented.' },
  ] } }, { transcript });
  assert.deepEqual(result.feedback.grammarCorrections.map(item => item.original), ['We is learning together.']);
});
test('older feedback without evidence remains valid', () => {
  assert.equal(ai.processAnalysisJson(base, { transcript }).feedback.summary, 'Keep practicing.');
});

test('mode-specific weights change the overall score for the same six skills', () => {
  const scores = { grammar: 0, vocabulary: 0, fluency: 0, structure: 100, relevance: 100, confidence: 0, overall: 0 };
  const transcript = 'A clear opening with several supporting examples builds a coherent presentation and brings the audience toward an actionable conclusion.';
  assert.equal(ai.processAnalysisJson({ ...base, scores }, { transcript, practiceMode: 'general' }).scores.overall, 35);
  assert.equal(ai.processAnalysisJson({ ...base, scores }, { transcript, practiceMode: 'presentation' }).scores.overall, 50);
});

test('insufficient content cannot receive a high grade and receives a coverage label', () => {
  const scores = Object.fromEntries(Object.keys(base.scores).map(key => [key, 95]));
  const result = ai.processAnalysisJson({ ...base, scores }, { transcript: 'Hello world.' });
  assert.ok(Object.values(result.scores).every(score => score <= 35));
  assert.equal(result.feedback.assessmentReliability.level, 'limited');
});

test('rewrite and explanations survive validation without changing the original speech', () => {
  const result = ai.processAnalysisJson({ ...base, feedback: { ...base.feedback, improvedSpeech: 'Education helps people share ideas. We are learning together.', rewriteChanges: ['Changed is to are for subject agreement.'] } }, { transcript });
  assert.equal(result.transcript, transcript);
  assert.equal(result.feedback.rewriteChanges.length, 1);
  assert.match(result.feedback.improvedSpeech, /We are learning/);
});
