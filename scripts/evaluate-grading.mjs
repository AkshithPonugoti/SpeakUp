import { readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { parseEnv } from 'node:util';
import { summarizeGrades, validateHumanReviews } from './grading-calibration.mjs';
const requireApi = createRequire(new URL('../artifacts/api-server/package.json', import.meta.url));
const { transform } = requireApi('esbuild');
async function load(path, modules = {}) {
  const { code } = await transform(await readFile(new URL(path, import.meta.url), 'utf8'), { loader: 'ts', format: 'cjs' });
  const module = { exports: {} };
  new Function('require','module','exports',code)(name => modules[name] ?? createRequire(new URL(path, import.meta.url))(name), module, module.exports);
  return module.exports;
}
const option = name => process.argv.find(arg => arg.startsWith(`--${name}=`))?.slice(name.length + 3);
const allFixtures = JSON.parse(await readFile(new URL('./fixtures/grading-samples.json', import.meta.url), 'utf8'));
const human = option('reviews') ? validateHumanReviews(JSON.parse(await readFile(option('reviews'), 'utf8')), allFixtures) : new Map();
const selection = option('samples')?.split(',');
if (selection?.some(id => !allFixtures.some(fixture => fixture.id === id))) throw new Error('Unknown --samples ID');
const fixtures = selection ? allFixtures.filter(fixture => selection.includes(fixture.id)) : allFixtures;
const repeats = Number(option('repeats') || 3);
if (!Number.isInteger(repeats) || repeats < 1 || repeats > 5) throw new Error('--repeats must be 1–5');
if (!process.argv.includes('--live')) {
  console.log(`${fixtures.length} fixed synthetic samples across six modes. ${human.size} supplied human reviews. No API calls made.`);
  console.log('Use --live --repeats=3 [--provider=gemini|openai] [--samples=id,id] [--reviews=file.json] [--output=file.json]. Live evaluation makes paid provider calls.');
  process.exit(0);
}
const env = parseEnv(await readFile(new URL('../.env', import.meta.url), 'utf8').catch(() => ''));
for (const key of ['OPENAI_API_KEY','GEMINI_API_KEY','GEMINI_MODEL_CHAIN','AI_PROVIDER']) if (!process.env[key] && env[key]) process.env[key] = env[key];
if (option('provider')) process.env.AI_PROVIDER = option('provider');
const schemas = await load('../lib/api-zod/src/generated/api.ts');
const rubrics = await load('../artifacts/api-server/src/lib/rubrics.ts');
const transcription = await load('../artifacts/api-server/src/lib/transcription-timing.ts');
const aiModels = await load('../artifacts/api-server/src/lib/ai-models.ts');
const ai = await load('../artifacts/api-server/src/lib/ai.ts', { '@workspace/api-zod': schemas, './rubrics': rubrics, './transcription-timing': transcription, './ai-models': aiModels, './logger': { logger: { info(){}, warn(){} } } });
const results = [];
for (const fixture of fixtures) {
  const attempts = [];
  for (let attempt = 0; attempt < repeats; attempt++) {
    try {
      const wordCount = fixture.transcript.split(/\s+/).filter(Boolean).length;
      const result = await ai.analyzeSpeechWithFallback({ topic: fixture.topic, category: 'General', difficulty: 'medium', practiceMode: fixture.practiceMode, transcript: fixture.transcript, wordCount, sentenceCount: fixture.transcript.split(/[.!?]+/).filter(s => s.trim()).length, durationSeconds: Math.max(5, wordCount / 2) });
      attempts.push({ overall: result.scores.overall, provider: result.gradingProvider, model: result.gradingModel });
    } catch { attempts.push({ error: 'Provider unavailable or invalid response' }); }
  }
  const scores = attempts.filter(attempt => Number.isFinite(attempt.overall)).map(attempt => attempt.overall);
  const summary = scores.length ? summarizeGrades(scores, human.get(fixture.id) ?? null) : null;
  const [minimum, maximum] = fixture.expectedOverall;
  const result = { sample: fixture.id, mode: fixture.practiceMode, fixtureVersion: fixture.fixtureVersion, rubricVersion: fixture.rubricVersion,
    referenceType: human.has(fixture.id) ? 'human-reviewed' : 'synthetic-unreviewed', attempts, summary, expected: fixture.expectedOverall,
    inBand: scores.length === repeats && scores.every(score => score >= minimum && score <= maximum) };
  results.push(result); console.log(JSON.stringify(result));
}
if (option('output')) await writeFile(option('output'), JSON.stringify({ evaluatedAt: new Date().toISOString(), repeats, results }, null, 2), { mode: 0o600 });
console.log('Synthetic ranges are regression checks. Supplied human references enable agreement measurement; this is not a validated proficiency test.');
if (results.some(result => !result.inBand)) process.exitCode = 1;
