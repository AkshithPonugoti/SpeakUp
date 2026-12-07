import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { inflateSync } from 'node:zlib';
const requireApi = createRequire(new URL('../artifacts/api-server/package.json', import.meta.url));
const { transform } = requireApi('esbuild');
async function loadReportPdf() {
  let source;
  try { source = await readFile(new URL('../artifacts/api-server/src/lib/report-pdf.ts', import.meta.url), 'utf8'); }
  catch (error) { if (error.code === 'ENOENT') return {}; throw error; }
  const { code } = await transform(source, { loader: 'ts', format: 'cjs' });
  const module = { exports: {} };
  new Function('module', 'exports', 'require', 'Buffer', 'process', code)(module, module.exports, requireApi, Buffer, process);
  return module.exports;
}
// Read actual PDF text operators, including compressed content, instead of mocking PDFKit.
function inspectPdf(buffer) {
  const raw = buffer.toString('latin1');
  const pageCount = (raw.match(/\/Type \/Page\b/g) || []).length;
  const texts = [];
  for (const match of raw.matchAll(/<<(.*?)>>\s*stream\r?\n([\s\S]*?)\r?\nendstream/gs)) {
    let stream = Buffer.from(match[2], 'latin1');
    if (match[1].includes('/FlateDecode')) stream = inflateSync(stream);
    const content = stream.toString('latin1');
    for (const text of content.matchAll(/<([a-f\d]+)>/gi)) texts.push(Buffer.from(text[1], 'hex').toString('latin1'));
  }
  return { pageCount, text: texts.join('') };
}
const session = {
  id: 42, userId: 'private-owner', topic: 'A meaningful conversation', category: 'Personal', difficulty: 'intermediate', practiceMode: 'storytelling', rubricVersion: 'speakup-v2', clientRequestId: null,
  duration: 90, wordCount: 45, sentenceCount: 6, createdAt: new Date('2026-10-08T10:00:00Z'), audioUrl: null,
  deliveryMetrics: { audioDuration: 90, speakingSeconds: 75, pauseCount: 3, longestPause: 2, pauseDetection: { method: 'ambient-rms-p90-2s-v1', thresholdRms: 0.021 } },
  transcript: 'ORIGINAL_TRANSCRIPT_SENTINEL. I learned to listen carefully before offering advice.',
  scores: { grammar: 71, vocabulary: 72, fluency: 73, structure: 74, relevance: 75, confidence: 76, overall: 74 },
  feedback: {
    summary: 'SUMMARY_SENTINEL: clear message with room to improve.', strengths: ['STRENGTH_SENTINEL'], weaknesses: ['WEAKNESS_SENTINEL'], improvements: ['IMPROVEMENT_SENTINEL'],
    grammarErrors: ['GRAMMAR_ERROR_SENTINEL'], repeatedWords: ['REPEATED_WORD_SENTINEL'], fillerWords: ['FILLER_SENTINEL'], advancedVocabSuggestions: ['VOCAB_SENTINEL'],
    missingConclusion: true, speakingLevel: 'Intermediate', practiceRecommendation: 'RECOMMENDATION_SENTINEL',
    scoreEvidence: [{ skill: 'structure', quote: 'I learned to listen carefully before offering advice.', reason: 'EVIDENCE_REASON_SENTINEL', suggestion: 'EVIDENCE_SUGGESTION_SENTINEL' }],
    grammarCorrections: [{ original: 'CORRECTION_ORIGINAL_SENTINEL', corrected: 'CORRECTION_FIXED_SENTINEL', explanation: 'CORRECTION_REASON_SENTINEL' }],
    improvedSpeech: 'REWRITE_SENTINEL', rewriteChanges: ['REWRITE_CHANGE_SENTINEL'], assessmentReliability: { level: 'limited', reasons: ['LIMITATION_SENTINEL'] },
  },
};
test('PDF export includes every saved report section and omits private account identifiers', async () => {
  const { createReportPdf } = await loadReportPdf();
  assert.equal(typeof createReportPdf, 'function', 'saved reports need a real PDF exporter');
  const pdf = await createReportPdf(session);
  assert.ok(Buffer.isBuffer(pdf));
  assert.match(pdf.toString('latin1', 0, 16), /^%PDF-1\./);
  assert.match(pdf.toString('latin1'), /%%EOF\s*$/);
  const report = inspectPdf(pdf);
  for (const marker of ['ORIGINAL_TRANSCRIPT_SENTINEL', 'SUMMARY_SENTINEL', 'STRENGTH_SENTINEL', 'WEAKNESS_SENTINEL', 'IMPROVEMENT_SENTINEL', 'GRAMMAR_ERROR_SENTINEL', 'REPEATED_WORD_SENTINEL', 'FILLER_SENTINEL', 'VOCAB_SENTINEL', 'RECOMMENDATION_SENTINEL', 'I learned to listen carefully before offering advice.', 'EVIDENCE_REASON_SENTINEL', 'EVIDENCE_SUGGESTION_SENTINEL', 'CORRECTION_ORIGINAL_SENTINEL', 'CORRECTION_FIXED_SENTINEL', 'CORRECTION_REASON_SENTINEL', 'REWRITE_SENTINEL', 'REWRITE_CHANGE_SENTINEL', 'LIMITATION_SENTINEL', 'storytelling', 'speakup-v2']) assert.ok(report.text.includes(marker), 'missing PDF content: ' + marker);
  assert.equal(report.text.includes('private-owner'), false);
  assert.ok(report.text.includes('locally calibrated'));
  assert.ok(report.text.includes('did not affect AI grading'));
  assert.equal(report.text.includes('0.021'), false);
  assert.ok(report.pageCount >= 2);
  for (let index = 1; index <= report.pageCount; index++) assert.ok(report.text.includes(`Page ${index} of ${report.pageCount}`), report.text.slice(-600));
});
test('PDF labels legacy and fixed pause detection as the standard local setting', async () => {
  const { createReportPdf } = await loadReportPdf();
  const fixed = await createReportPdf({ ...session, deliveryMetrics: { ...session.deliveryMetrics, pauseDetection: { method: 'fixed-rms-v1', thresholdRms: 0.015 } } });
  const legacy = await createReportPdf({ ...session, deliveryMetrics: { audioDuration: 90, speakingSeconds: 75, pauseCount: 3, longestPause: 2 } });
  assert.ok(inspectPdf(fixed).text.includes('standard local setting'));
  assert.ok(inspectPdf(legacy).text.includes('standard local setting'));
  assert.equal(inspectPdf(fixed).text.includes('0.015'), false);
});
test('long transcript and rewrite paginate without truncating the beginning or final paragraphs', async () => {
  const { createReportPdf } = await loadReportPdf();
  assert.equal(typeof createReportPdf, 'function', 'long reports need automatic PDF pagination');
  const paragraphs = Array.from({ length: 120 }, (_, index) => `PARAGRAPH_${index}_SENTINEL. This practice story develops a clear idea, gives a specific example, and connects it to the audience. `).join('\n\n');
  const pdf = await createReportPdf({ ...session, transcript: paragraphs + '\nTRANSCRIPT_END_SENTINEL', feedback: { ...session.feedback, improvedSpeech: paragraphs + '\nREWRITE_END_SENTINEL' } });
  const report = inspectPdf(pdf);
  assert.ok(report.pageCount > 10);
  assert.ok(report.pageCount < 100, 'pagination should not create a page per text line');
  for (let index = 0; index < 120; index++) assert.ok(report.text.includes(`PARAGRAPH_${index}_SENTINEL`), 'truncated paragraph ' + index);
  assert.ok(report.text.includes('TRANSCRIPT_END_SENTINEL'));
  assert.ok(report.text.includes('REWRITE_END_SENTINEL'));
  assert.ok(report.text.includes(`Page ${report.pageCount} of ${report.pageCount}`), report.text.slice(-600));
  if (process.env.REPORT_PDF_PREVIEW === '1') {
    await mkdir(new URL('../tmp/pdfs/', import.meta.url), { recursive: true });
    await writeFile(new URL('../tmp/pdfs/speakup-long-report.pdf', import.meta.url), pdf);
  }
});
test('older reports export successfully without new rubric, rewrite, evidence or reliability fields', async () => {
  const { createReportPdf } = await loadReportPdf();
  assert.equal(typeof createReportPdf, 'function');
  const { scoreEvidence, grammarCorrections, improvedSpeech, rewriteChanges, assessmentReliability, advancedVocabSuggestions, ...feedback } = session.feedback;
  const { practiceMode, rubricVersion, deliveryMetrics, ...older } = session;
  const pdf = await createReportPdf({ ...older, feedback });
  const report = inspectPdf(pdf);
  assert.ok(report.text.includes('ORIGINAL_TRANSCRIPT_SENTINEL'));
  assert.ok(report.text.includes('SUMMARY_SENTINEL'));
  assert.ok(report.text.includes('general'));
  if (process.env.REPORT_PDF_PREVIEW === '1') {
    await mkdir(new URL('../tmp/pdfs/', import.meta.url), { recursive: true });
    await writeFile(new URL('../tmp/pdfs/speakup-sample-report.pdf', import.meta.url), pdf);
  }
});



test('configured Unicode font embeds glyph mappings and invalid font configuration fails safely', async () => {
  const { createReportPdf } = await loadReportPdf();
  const previous = process.env.REPORT_FONT_PATH;
  try {
    process.env.REPORT_FONT_PATH = 'a-font-that-does-not-exist.ttf';
    await assert.rejects(createReportPdf(session));
    if (process.platform === 'win32') {
      process.env.REPORT_FONT_PATH = 'C:/Windows/Fonts/arial.ttf';
      const pdf = await createReportPdf({ ...session, transcript: 'Καλημέρα. UNICODE_TRANSCRIPT_END' });
      assert.ok(pdf.toString('latin1').includes('/FontFile2'));
      assert.ok(pdf.toString('latin1').includes('/ToUnicode'));
      if (process.env.REPORT_PDF_PREVIEW === '1') await writeFile(new URL('../tmp/pdfs/speakup-unicode-report.pdf', import.meta.url), pdf);
    }
  } finally {
    if (previous === undefined) delete process.env.REPORT_FONT_PATH;
    else process.env.REPORT_FONT_PATH = previous;
  }
});
