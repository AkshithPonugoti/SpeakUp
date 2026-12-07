import PDFDocument from 'pdfkit';
import type { SpeechFeedback } from '@workspace/db';
export function createRevisionPdf(topic: string, revision: { id: number; transcript: string; scores: Record<string, number>; feedback: SpeechFeedback; reason: string }): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 52, info: { Title: 'SpeakUp edited-text evaluation' } });
    const chunks: Buffer[] = [];
    doc.on('data', data => chunks.push(data)); doc.on('error', reject); doc.on('end', () => resolve(Buffer.concat(chunks)));
    try {
      if (process.env.REPORT_FONT_PATH) { doc.registerFont('Report', process.env.REPORT_FONT_PATH); doc.font('Report'); }
      const section = (title: string, text: string) => { doc.moveDown().fontSize(15).fillColor('#A96125').text(title); doc.moveDown(.4).fontSize(10.5).fillColor('#29241F').text(text, { lineGap: 3 }); };
      doc.fontSize(22).text('Edited-text evaluation');
      section('Source and limitations', `Revision ${revision.id}: edited text. This is language feedback only, not a new speaking assessment. Original scores and speaking progress are unchanged. AI feedback may vary.\nTopic: ${topic}\nReason: ${revision.reason || 'Not specified'}`);
      section('Language scores', Object.entries(revision.scores).map(([skill, score]) => `${skill}: ${score}/100`).join('\n'));
      section('Edited transcript', revision.transcript);
      section('Feedback', revision.feedback.summary);
      section('Corrections', revision.feedback.grammarCorrections?.map(item => `${item.original}\n→ ${item.corrected}\n${item.explanation}`).join('\n\n') || 'No specific corrections saved.');
      section('Next practice steps', (revision.feedback.improvements || []).join('\n'));
      if (revision.feedback.improvedSpeech) section('Suggested rewrite', revision.feedback.improvedSpeech);
      doc.end();
    } catch (error) { reject(error); doc.destroy(); }
  });
}
