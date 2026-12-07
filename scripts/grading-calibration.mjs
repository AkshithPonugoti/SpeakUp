export function summarizeGrades(values, humanScore = null) {
  if (!values.length || values.some(value => !Number.isFinite(value) || value < 0 || value > 100)) throw new Error('Invalid grading scores');
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
  const round = value => Math.round(value * 100) / 100;
  return { count: values.length, minimum: Math.min(...values), maximum: Math.max(...values), mean: round(mean),
    standardDeviation: round(Math.sqrt(values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / values.length)),
    humanScore, meanAbsoluteError: humanScore === null ? null : round(values.reduce((sum, value) => sum + Math.abs(value - humanScore), 0) / values.length) };
}
export function validateHumanReviews(reviews, fixtures) {
  if (!Array.isArray(reviews)) throw new Error('Human reviews must be an array');
  const byId = new Map(fixtures.map(fixture => [fixture.id, fixture]));
  const scores = new Map();
  for (const review of reviews) {
    if (!review || typeof review.reviewer !== 'string' || !review.reviewer.trim() || typeof review.reviewedAt !== 'string' || !Number.isFinite(Date.parse(review.reviewedAt))) throw new Error('Human reviews require a reviewer and valid reviewedAt date');
    if (!byId.has(review.sampleId)) throw new Error('Unknown human review sample');
    if (review.rubricVersion !== byId.get(review.sampleId).rubricVersion) throw new Error('Human review rubric version must match the sample');
    if (!Number.isFinite(review.overall) || review.overall < 0 || review.overall > 100 || scores.has(review.sampleId)) throw new Error('Invalid or duplicate human reference score');
    scores.set(review.sampleId, review.overall);
  }
  return scores;
}
