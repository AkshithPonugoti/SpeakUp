import { Router } from 'express';
import { pool } from '@workspace/db';
import { AnalyzeSessionBody } from '@workspace/api-zod';
import { enqueueAnalysis } from '../lib/analysis-jobs';
import { isPracticalAnalysisInput, isValidBase64Recording } from '../lib/ai-input';
import { logger } from '../lib/logger';
import { hasConsistentClientMetrics, hasStrictClientMetricShape } from './sessions';
const router = Router();
const snapshotQuery = 'SELECT id,status,stage,session_id AS "sessionId",request_id,error FROM analysis_jobs WHERE id=$1 AND user_id=$2';
const terminalStatuses = new Set(['succeeded', 'failed']);
const publicSnapshot = (row: Record<string, unknown>) => ({ id: row.id, status: row.status, stage: row.stage, sessionId: row.sessionId ?? null, error: row.error ?? null });
router.post('/analysis-jobs', async (req, res) => {
  if (!req.isAuthenticated()) { res.status(401).json({ error: 'Unauthorized' }); return; }
  const parsed = AnalyzeSessionBody.safeParse(req.body);
  if (!parsed.success) {
    logger.warn({ event: 'analysis.request.invalid_body', requestId: (req as { id?: string }).id, issueCount: parsed.error.issues.length }, 'Analysis request body validation failed');
  }
  if (!hasStrictClientMetricShape(req.body)) {
    logger.warn({ event: 'analysis.request.invalid_shape', requestId: (req as { id?: string }).id }, 'Analysis request shape validation failed');
  }
  if (!parsed.success || !hasStrictClientMetricShape(req.body) || !parsed.data.clientRequestId || !isPracticalAnalysisInput(parsed.data) || (!parsed.data.audio && !parsed.data.transcript?.trim())) {
    res.status(400).json({ error: 'Provide a request ID, bounded topic/category input, and a recording from 5 to 1,800 seconds.' }); return;
  }
  const { audio } = parsed.data;
  if (audio && !isValidBase64Recording(audio) || !hasConsistentClientMetrics(parsed.data)) {
    res.status(400).json({ error: 'Recording or bounded audio/visual estimates are invalid.' }); return;
  }
  const requestId = (req as { id?: string }).id;
  try {
    const job = await enqueueAnalysis(req.user.id, parsed.data, requestId);
    logger.info({ event: job.reused ? 'analysis.job.reused' : 'analysis.job.created', requestId, originatingRequestId: job.requestId, jobId: job.id, status: job.status, stage: job.stage });
    res.status(202).json({ id: job.id, status: job.status, stage: job.stage, sessionId: job.sessionId ?? null, error: job.error ?? null });
  }
  catch (error) {
    logger.error({ event: 'analysis.enqueue.failed', requestId, error }, 'Failed to enqueue analysis job');
    const message = error instanceof Error ? error.message : '';
    logger.warn({ event: 'analysis.job.enqueue_failed', requestId, errorCategory: message.startsWith('Request ID') ? 'conflict' : message.includes('request was deleted') ? 'not_found' : 'unknown' }, 'Analysis enqueue failed');
    if (message.startsWith('Request ID')) { res.status(409).json({ error: message }); return; }
    if (message.includes('request was deleted')) { res.status(410).json({ error: message }); return; }
    res.status(503).json({ error: message.startsWith('Analysis queue') ? message : 'Recording could not be queued. Please retry.' });
  }
});
router.get('/analysis-jobs/:id/events', async (req, res) => {
  if (!req.isAuthenticated()) { res.status(401).json({ error: 'Unauthorized' }); return; }
  const values = [req.params.id, req.user.id];
  const requestId = (req as { id?: string }).id;
  const initial = await pool.query(snapshotQuery, values);
  if (!initial.rowCount) { res.status(404).json({ error: 'Analysis job not found' }); return; }
  const originatingRequestId = initial.rows[0].request_id ?? null;
  logger.info({ event: 'analysis.sse.opened', requestId, jobId: req.params.id, originatingRequestId }, 'Analysis SSE opened');

  res.status(200).set({
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'private, no-cache, no-store, must-revalidate, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.flushHeaders();
  res.write(': connected\n\n');
  let lastSnapshot = '';
  let checking = false;
  let closed = false;
  let pollTimer: ReturnType<typeof setInterval> | undefined;
  let heartbeatTimer: ReturnType<typeof setInterval> | undefined;
  let lifetimeTimer: ReturnType<typeof setTimeout> | undefined;
  const cleanup = (reason = 'closed') => {
    if (closed) return;
    closed = true;
    clearInterval(pollTimer);
    clearInterval(heartbeatTimer);
    clearTimeout(lifetimeTimer);
    logger.info({ event: 'analysis.sse.closed', requestId, jobId: req.params.id, originatingRequestId, reason }, 'Analysis SSE closed');
  };
  const send = (snapshot: Record<string, unknown>) => {
    if (closed || res.writableEnded) return;
    const serialized = JSON.stringify(snapshot);
    if (serialized !== lastSnapshot) {
      lastSnapshot = serialized;
      res.write(`data: ${serialized}\n\n`);
    }
    if (terminalStatuses.has(String(snapshot.status))) {
      cleanup(String(snapshot.status));
      res.end();
    }
  };
  send(publicSnapshot(initial.rows[0]));
  if (closed) return;

  pollTimer = setInterval(() => {
    if (checking || closed) return;
    checking = true;
    void pool.query(snapshotQuery, values).then(result => {
      if (!result.rowCount) { cleanup('missing'); res.end(); return; }
      send(publicSnapshot(result.rows[0]));
    }).catch(() => { cleanup('error'); res.end(); }).finally(() => { checking = false; });
  }, 1000);
  heartbeatTimer = setInterval(() => {
    if (!closed && !res.writableEnded) res.write(': heartbeat\n\n');
  }, 15000);
  lifetimeTimer = setTimeout(() => { cleanup('timeout'); res.end(); }, 10 * 60 * 1000);
  pollTimer.unref?.();
  heartbeatTimer.unref?.();
  lifetimeTimer.unref?.();
  req.on('close', cleanup);
  res.on('close', cleanup);
});
router.get('/analysis-jobs/:id', async (req, res) => {
  if (!req.isAuthenticated()) { res.status(401).json({ error: 'Unauthorized' }); return; }
  const result = await pool.query(snapshotQuery, [req.params.id, req.user.id]);
  res.set('Cache-Control', 'private, no-store');
  if (!result.rowCount) { res.status(404).json({ error: 'Analysis job not found' }); return; }
  res.json(result.rows[0]);
});
export default router;
