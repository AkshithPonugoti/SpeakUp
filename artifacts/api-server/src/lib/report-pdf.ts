import PDFDocument from 'pdfkit';
import type { PracticeSession } from '@workspace/db';

const INK = '#29241F';
const MUTED = '#6C6259';
const AMBER = '#A96125';
const PAPER = '#FFF2E5';

export async function createReportPdf(session: PracticeSession): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4', margins: { top: 52, bottom: 60, left: 52, right: 52 }, bufferPages: true,
      info: { Title: `SpeakUp practice report - ${session.topic}`, Author: 'SpeakUp', Subject: 'Speaking practice feedback' },
    });
    const chunks: Buffer[] = [];
    doc.on('data', chunk => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    try {
      // Fonts come from server configuration, never from a request or report field.
      const customFont = process.env.REPORT_FONT_PATH;
      if (customFont) doc.registerFont('Report', customFont);
      const regular = customFont ? 'Report' : 'Helvetica';
      const bold = customFont ? 'Report' : 'Helvetica-Bold';
      const italic = customFont ? 'Report' : 'Helvetica-Oblique';
      const left = doc.page.margins.left;
      const width = doc.page.width - left - doc.page.margins.right;
      const clean = (value: string) => value.replace(/[\u2010-\u2015]/g, '-').replace(/\u00a0/g, ' ');
      const ensureSpace = (height: number) => { if (doc.y + height > doc.page.height - doc.page.margins.bottom) doc.addPage(); };
      function pageAccent() {
        doc.save().strokeColor(AMBER).lineWidth(3).moveTo(left, 30).lineTo(left + 40, 30).stroke().restore();
      }
      doc.on('pageAdded', pageAccent);
      pageAccent();
      function body(value: string, style: 'regular' | 'italic' = 'regular') {
        doc.font(style === 'italic' ? italic : regular).fontSize(10.5).fillColor(INK)
          .text(clean(value), left, doc.y, { width, lineGap: 3, paragraphGap: 5 });
        doc.moveDown(0.6);
      }
      function section(title: string) {
        ensureSpace(65);
        doc.moveDown(0.6).font(bold).fontSize(15).fillColor(AMBER).text(title, left, doc.y, { width });
        doc.moveDown(0.6);
      }
      function label(title: string) {
        ensureSpace(38);
        doc.font(bold).fontSize(10.5).fillColor(INK).text(title, left, doc.y, { width });
        doc.moveDown(0.3);
      }
      function list(title: string, values: string[] | undefined) {
        if (!values?.length) return;
        label(title);
        for (const value of values) body('- ' + value);
      }
      const value = (number: number) => Number.isFinite(number) ? Math.round(number).toString() : 'N/A';
      const created = new Date(session.createdAt);
      const date = Number.isFinite(created.getTime()) ? created.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : 'Date unavailable';
      doc.font(bold).fontSize(11).fillColor(AMBER).text('SPEAKUP / PRACTICE REPORT', left, doc.y, { width, characterSpacing: 1 });
      doc.moveDown(1).font(bold).fontSize(25).fillColor(INK).text(clean(session.topic), left, doc.y, { width, lineGap: 4 });
      doc.moveDown(0.6).font(regular).fontSize(10).fillColor(MUTED).text(`Session ${session.id}  |  ${date}  |  ${value(session.duration)} seconds`, left, doc.y, { width });
      doc.moveDown(0.7);
      body(`Category: ${session.category}  |  Difficulty: ${session.difficulty}\nPractice mode: ${session.practiceMode || 'general'}  |  Rubric: ${session.rubricVersion || 'Original report'}\n${value(session.wordCount)} words  |  ${value(session.sentenceCount)} sentences`);

      section('Your scores');
      ensureSpace(108);
      const scoreY = doc.y;
      doc.roundedRect(left, scoreY, width, 94, 12).fill(PAPER);
      doc.font(bold).fontSize(31).fillColor(AMBER).text(`${value(session.scores.overall)}/100`, left + 18, scoreY + 18, { width: 145, lineBreak: false });
      doc.font(regular).fontSize(10).fillColor(MUTED).text('OVERALL SCORE', left + 20, scoreY + 62, { width: 140, lineBreak: false });
      const skills = ['grammar', 'vocabulary', 'fluency', 'structure', 'relevance', 'confidence'] as const;
      const skillWidth = (width - 176) / 2;
      for (const [index, skill] of skills.entries()) {
        const x = left + 174 + (index % 2) * skillWidth;
        const y = scoreY + 18 + Math.floor(index / 2) * 23;
        const name = skill[0].toUpperCase() + skill.slice(1);
        doc.font(regular).fontSize(9.5).fillColor(INK).text(`${name}: ${value(session.scores[skill])}`, x, y, { width: skillWidth - 8, lineBreak: false });
      }
      doc.x = left; doc.y = scoreY + 110;
      body(`Speaking level: ${session.feedback.speakingLevel}`);
      if (session.deliveryMetrics) {
        const metrics = session.deliveryMetrics;
        body(`Recorded delivery: ${value(metrics.speakingSeconds)} speaking seconds, ${value(metrics.pauseCount)} pauses, longest pause ${metrics.longestPause.toFixed(1)} seconds.`);
        body(metrics.pauseDetection?.method === 'ambient-rms-p90-2s-v1'
          ? 'Pause detection was locally calibrated with the optional Sound Check. These descriptive estimates did not affect AI grading.'
          : 'Pause detection used the standard local setting. These descriptive estimates did not affect AI grading.');
      }

      const feedback = session.feedback;
      section('Feedback');
      body(feedback.summary);
      list('Strengths', feedback.strengths);
      list('Areas to improve', feedback.weaknesses);
      list('Recommended improvements', feedback.improvements);
      label('Next practice step');
      body(feedback.practiceRecommendation);
      if (feedback.missingConclusion) body('Add a clear closing sentence that brings your main point together.');
      list('Grammar observations', feedback.grammarErrors);
      list('Repeated words', feedback.repeatedWords);
      list('Filler words', feedback.fillerWords);
      list('Vocabulary suggestions', feedback.advancedVocabSuggestions);

      if (feedback.scoreEvidence?.length) {
        section('Evidence behind the scores');
        for (const evidence of feedback.scoreEvidence) {
          label(evidence.skill[0].toUpperCase() + evidence.skill.slice(1));
          if (evidence.quote && session.transcript?.includes(evidence.quote)) body(`"${evidence.quote}"`, 'italic');
          else body('No exact transcript quote was saved for this point.', 'italic');
          body(evidence.reason);
          body('Try: ' + evidence.suggestion);
        }
      }
      if (feedback.grammarCorrections?.length) {
        section('Grammar corrections');
        for (const [index, correction] of feedback.grammarCorrections.entries()) {
          label('Correction ' + (index + 1));
          body('Original: ' + correction.original);
          body('Suggested: ' + correction.corrected);
          body(correction.explanation);
        }
      }

      section('Your original transcript');
      body(session.transcript || 'No transcript was saved for this report.');
      if (feedback.improvedSpeech) {
        section('Suggested improved speech');
        body('Use this as a practice example. Your original transcript remains above.');
        body(feedback.improvedSpeech);
        list('What changed', feedback.rewriteChanges);
      } else if (feedback.rewriteChanges?.length) {
        section('Suggested rewrite changes');
        list('What changed', feedback.rewriteChanges);
      }
      section('Assessment limitations');
      if (feedback.assessmentReliability) {
        label('Evidence coverage: ' + feedback.assessmentReliability.level);
        for (const reason of feedback.assessmentReliability.reasons) body('- ' + reason);
      }
      body('Scores are AI estimates for this practice sample and may vary across sessions. Read the transcript evidence and feedback alongside the scores. Confidence reflects the presentation of the answer; it does not measure your personality or feelings.');
      body('A short sample gives less evidence. Transcript-based feedback cannot fully assess pronunciation, vocal tone, or body language.');

      const pages = doc.bufferedPageRange();
      for (let index = pages.start; index < pages.start + pages.count; index++) {
        doc.switchToPage(index);
        doc.save().strokeColor('#E8DFD5').lineWidth(0.5).moveTo(left, doc.page.height - 46).lineTo(left + width, doc.page.height - 46).stroke().restore();
        const bottomMargin = doc.page.margins.bottom;
        doc.page.margins.bottom = 0;
        doc.font(regular).fontSize(8).fillColor(MUTED).text(`SpeakUp  |  Private practice report  |  Page ${index + 1} of ${pages.count}`, left, doc.page.height - 35, { width, align: 'right', lineBreak: false });
        doc.page.margins.bottom = bottomMargin;
      }
      doc.end();
    } catch (error) { doc.destroy(); reject(error); }
  });
}
