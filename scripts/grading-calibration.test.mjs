import assert from 'node:assert/strict';
import { test } from 'node:test';
test('calibration reports variability and human reference disagreement honestly', async () => {
  const { summarizeGrades, validateHumanReviews } = await import('./grading-calibration.mjs');
  assert.deepEqual(summarizeGrades([70, 80, 90], 82), { count: 3, minimum: 70, maximum: 90, mean: 80, standardDeviation: 8.16, humanScore: 82, meanAbsoluteError: 7.33 });
  assert.equal(summarizeGrades([90]).humanScore, null);
  assert.equal(summarizeGrades([90]).meanAbsoluteError, null);
  assert.throws(() => summarizeGrades([NaN]), /Invalid/);
  const fixtures = [{ id: 'clear', rubricVersion: '2026-10-v1' }];
  assert.equal(validateHumanReviews([{ sampleId: 'clear', overall: 80, reviewer: 'Reviewer A', reviewedAt: '2026-10-09', rubricVersion: '2026-10-v1' }], fixtures).get('clear'), 80);
  assert.throws(() => validateHumanReviews([{ sampleId: 'clear', overall: 80 }], fixtures), /reviewer/);
  assert.throws(() => validateHumanReviews([{ sampleId: 'unknown', overall: 80, reviewer: 'A', reviewedAt: '2026-10-09', rubricVersion: '2026-10-v1' }], fixtures), /Unknown/);
});
test('synthetic calibration covers every mode and multiple levels without pretending to be reviewed', async () => {
  const { readFile } = await import('node:fs/promises');
  const fixtures = JSON.parse(await readFile(new URL('./fixtures/grading-samples.json', import.meta.url)));
  for (const mode of ['general', 'interview', 'presentation', 'storytelling', 'debate', 'conversation']) {
    const samples = fixtures.filter(fixture => fixture.practiceMode === mode);
    assert.ok(samples.length >= 3, `Insufficient ${mode} coverage`);
    assert.ok(samples.some(sample => sample.expectedOverall[1] <= 65));
    assert.ok(samples.some(sample => sample.expectedOverall[0] >= 65));
  }
  assert.ok(fixtures.every(fixture => fixture.referenceType === 'synthetic-unreviewed'));
});
