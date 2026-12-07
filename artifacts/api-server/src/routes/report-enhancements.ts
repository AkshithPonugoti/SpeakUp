import { Router } from 'express';
import { db, usersTable, practiceSessionsTable, transcriptRevisionsTable, feedbackEventsTable } from '@workspace/db';
import { and, eq, desc, count } from 'drizzle-orm';
import { analyzeSpeechWithFallback } from '../lib/ai';
import { validateRevision, validateFeedbackEvent } from '../lib/report-revisions';
import { createRevisionPdf } from '../lib/revision-pdf';
import { MAX_ANALYSIS_DURATION_SECONDS, MAX_CATEGORY_CHARACTERS, MAX_TOPIC_CHARACTERS } from '../lib/ai-input';

const router = Router();
const inFlight = new Set<string>();
const languageSkills = ['grammar', 'vocabulary', 'structure', 'relevance'] as const;
router.use('/sessions/:id/revisions', (_req, res, next) => { res.set('Cache-Control', 'private, no-store'); next(); });
async function ownedSession(userId: string, id: number) {
  if (!Number.isSafeInteger(id) || id < 1) return null;
  const [session] = await db.select().from(practiceSessionsTable).where(and(eq(practiceSessionsTable.id, id), eq(practiceSessionsTable.userId, userId))).limit(1);
  return session ?? null;
}
router.get('/sessions/:id/revisions', async (req, res) => {
  if (!req.isAuthenticated()) { res.status(401).json({ error: 'Unauthorized' }); return; }
  const session = await ownedSession(req.user.id, Number(req.params.id));
  if (!session) { res.status(404).json({ error: 'Session not found' }); return; }
  const revisions = await db.select().from(transcriptRevisionsTable).where(and(eq(transcriptRevisionsTable.userId, req.user.id), eq(transcriptRevisionsTable.sessionId, session.id))).orderBy(desc(transcriptRevisionsTable.createdAt)).limit(20);
  res.json({ revisions, source: 'edited-text', countsTowardProgress: false });
});
router.post('/sessions/:id/revisions', async (req, res) => {
  if (!req.isAuthenticated()) { res.status(401).json({ error: 'Unauthorized' }); return; }
  const userId = req.user.id;
  const session = await ownedSession(userId, Number(req.params.id));
  if (!session) { res.status(404).json({ error: 'Session not found' }); return; }
  const input = validateRevision(req.body, session.transcript);
  if (!input) { res.status(400).json({ error: 'Enter changed text of 1–20,000 characters and an optional reason of up to 500 characters.' }); return; }
  if (inFlight.has(userId)) { res.status(409).json({ error: 'An edited-text evaluation is already running. Please wait.' }); return; }
  inFlight.add(userId);
  try {
    const [existing] = await db.select({ count: count() }).from(transcriptRevisionsTable).where(and(eq(transcriptRevisionsTable.userId, userId), eq(transcriptRevisionsTable.sessionId, session.id)));
    if (existing.count >= 20) { res.status(409).json({ error: 'This report has reached its limit of 20 text revisions.' }); return; }
    const wordCount = input.transcript.split(/\s+/).filter(Boolean).length;
    const result = await analyzeSpeechWithFallback({ topic: session.topic.slice(0, MAX_TOPIC_CHARACTERS), category: session.category.slice(0, MAX_CATEGORY_CHARACTERS), difficulty: ['easy', 'medium', 'hard'].includes(session.difficulty) ? session.difficulty : 'medium',
      practiceMode: session.practiceMode as any, transcript: input.transcript, wordCount,
      sentenceCount: input.transcript.split(/[.!?]+/).filter(part => part.trim()).length, durationSeconds: Math.min(MAX_ANALYSIS_DURATION_SECONDS, Math.max(5, session.duration)) });
    const scores = Object.fromEntries(languageSkills.map(skill => [skill, result.scores[skill]]));
    const feedback = { ...result.feedback, scoreEvidence: result.feedback.scoreEvidence?.filter(item => languageSkills.includes(item.skill as any)) };
    const revision = await db.transaction(async tx => {
      const [owner] = await tx.select({ id: usersTable.id }).from(usersTable).where(eq(usersTable.id, userId)).for('update');
      if (!owner) throw new Error('Account removed');
      const [parent] = await tx.select({ id: practiceSessionsTable.id }).from(practiceSessionsTable).where(and(eq(practiceSessionsTable.id, session.id), eq(practiceSessionsTable.userId, userId))).for('update');
      if (!parent) throw new Error('Report removed');
      const [limit] = await tx.select({ count: count() }).from(transcriptRevisionsTable).where(and(eq(transcriptRevisionsTable.userId, userId), eq(transcriptRevisionsTable.sessionId, session.id)));
      if (limit.count >= 20) throw new Error('Revision limit reached');
      const [saved] = await tx.insert(transcriptRevisionsTable).values({ userId, sessionId: session.id, ...input, scores, feedback }).returning();
      return saved;
    });
    res.status(201).json({ ...revision, source: 'edited-text', countsTowardProgress: false });
  } catch (error) {
    if (error instanceof Error && error.message === 'Revision limit reached') { res.status(409).json({ error: 'This report has reached its limit of 20 text revisions.' }); return; }
    res.status(503).json({ error: 'Edited-text evaluation could not be completed. Your original report is unchanged.' });
  }
  finally { inFlight.delete(userId); }
});
router.post('/sessions/:id/feedback-events', async (req, res) => {
  if (!req.isAuthenticated()) { res.status(401).json({ error: 'Unauthorized' }); return; }
  const session = await ownedSession(req.user.id, Number(req.params.id));
  if (!session) { res.status(404).json({ error: 'Session not found' }); return; }
  const input = validateFeedbackEvent(req.body);
  if (!input) { res.status(400).json({ error: 'Select recognition or unhelpful feedback and a comment of up to 1,000 characters.' }); return; }
  try {
    await db.transaction(async tx => {
      const [owner] = await tx.select({ id: usersTable.id }).from(usersTable).where(eq(usersTable.id, req.user.id)).for('update');
      if (!owner) throw new Error('Account removed');
      const [parent] = await tx.select({ id: practiceSessionsTable.id }).from(practiceSessionsTable).where(and(eq(practiceSessionsTable.id, session.id), eq(practiceSessionsTable.userId, req.user.id))).for('update');
      if (!parent) throw new Error('Report removed');
      await tx.insert(feedbackEventsTable).values({ userId: req.user.id, sessionId: session.id, ...input });
    });
    res.status(201).json({ saved: true });
  } catch { res.status(409).json({ error: 'This report is no longer available.' }); }
});
router.get('/sessions/:id/revisions/:revisionId/report.pdf', async (req, res) => {
  if (!req.isAuthenticated()) { res.status(401).json({ error: 'Unauthorized' }); return; }
  const id = Number(req.params.id), revisionId = Number(req.params.revisionId);
  if (!Number.isSafeInteger(revisionId) || revisionId < 1) { res.status(404).json({ error: 'Revision not found' }); return; }
  const session = await ownedSession(req.user.id, id);
  if (!session) { res.status(404).json({ error: 'Revision not found' }); return; }
  const [revision] = await db.select().from(transcriptRevisionsTable).where(and(eq(transcriptRevisionsTable.id, revisionId), eq(transcriptRevisionsTable.sessionId, id), eq(transcriptRevisionsTable.userId, req.user.id))).limit(1);
  if (!revision) { res.status(404).json({ error: 'Revision not found' }); return; }
  try { res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="speakup-edited-text-${revisionId}.pdf"` }).send(await createRevisionPdf(session.topic, revision)); }
  catch { res.status(503).json({ error: 'PDF could not be generated. Please try again.' }); }
});
export default router;
