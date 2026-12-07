import { Router, type Request, type Response } from 'express';
import { db, accountStoragePreferencesTable, practiceSessionsTable, usersTable } from '@workspace/db';
import { eq, sql } from 'drizzle-orm';
import { expiredRecordings, parseRetentionDays } from '../lib/retention-policy';
import { cleanupUserRecordings } from '../lib/retention';
const router = Router();
const exportSkills = ['grammar', 'vocabulary', 'fluency', 'structure', 'relevance', 'confidence'] as const;
const exportModes = ['general', 'interview', 'presentation', 'storytelling', 'debate', 'conversation'] as const;
const MAX_EXPORT_SESSIONS = 1000;
const MAX_CSV_EXCERPT_CODE_POINTS = 500;
const MAX_RELATED_ROWS = 10000;
const MAX_ACCOUNT_ROWS = 5000;
type ExportSkill = typeof exportSkills[number];
type ExportFilters = {
  from: string | null;
  to: string | null;
  mode: typeof exportModes[number] | null;
  skill: ExportSkill | null;
  fromDate: Date | null;
  toExclusiveDate: Date | null;
};
type JsonRecord = Record<string, unknown>;

class ExportSizeError extends Error {}

function queryValue(value: unknown, name: string): string | null {
  if (value === undefined) return null;
  if (typeof value !== 'string' || !value) throw new Error(`${name} must be one value.`);
  return value;
}

function parseDate(value: string, name: string): Date {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new Error(`${name} must use YYYY-MM-DD.`);
  const date = new Date(`${value}T00:00:00.000Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value)
    throw new Error(`${name} must be a valid date.`);
  return date;
}

export function parseAccountExportFilters(query: Record<string, unknown>): ExportFilters {
  const unknown = Object.keys(query).find(key => !['from', 'to', 'mode', 'skill'].includes(key));
  if (unknown) throw new Error(`Unsupported export filter: ${unknown}.`);
  const from = queryValue(query.from, 'from');
  const to = queryValue(query.to, 'to');
  const mode = queryValue(query.mode, 'mode');
  const skill = queryValue(query.skill, 'skill');
  if (mode && !(exportModes as readonly string[]).includes(mode)) throw new Error('mode is not supported.');
  if (skill && !(exportSkills as readonly string[]).includes(skill)) throw new Error('skill is not supported.');
  const fromDate = from ? parseDate(from, 'from') : null;
  const toDate = to ? parseDate(to, 'to') : null;
  if (fromDate && toDate && fromDate > toDate) throw new Error('from must be on or before to.');
  return {
    from,
    to,
    mode: mode as ExportFilters['mode'],
    skill: skill as ExportFilters['skill'],
    fromDate,
    toExclusiveDate: toDate ? new Date(toDate.getTime() + 24 * 60 * 60 * 1000) : null,
  };
}

function isRecord(value: unknown): value is JsonRecord {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

const feedbackFields: Record<ExportSkill, readonly string[]> = {
  grammar: ['grammarErrors', 'grammarCorrections'],
  vocabulary: ['advancedVocabSuggestions'],
  fluency: ['repeatedWords', 'fillerWords'],
  structure: ['missingConclusion', 'improvedSpeech', 'rewriteChanges'],
  relevance: [],
  confidence: [],
};

export function projectReportToSkill(row: JsonRecord, skill: ExportSkill): JsonRecord {
  const scores = isRecord(row.scores) ? row.scores : {};
  const feedback = isRecord(row.feedback) ? row.feedback : {};
  const selectedScores: JsonRecord = {};
  if (Object.prototype.hasOwnProperty.call(scores, skill)) selectedScores[skill] = scores[skill];
  const selectedFeedback: JsonRecord = {};
  if (Array.isArray(feedback.scoreEvidence)) {
    selectedFeedback.scoreEvidence = feedback.scoreEvidence.filter(item =>
      isRecord(item) && item.skill === skill,
    );
  }
  for (const field of feedbackFields[skill]) {
    if (Object.prototype.hasOwnProperty.call(feedback, field)) selectedFeedback[field] = feedback[field];
  }
  return { ...row, scores: selectedScores, feedback: selectedFeedback };
}

export function accountExportFilename(
  filters: Pick<ExportFilters, 'from' | 'to' | 'mode' | 'skill'>,
  extension: 'json' | 'csv' = 'json',
): string {
  const parts = [
    filters.from && `from-${filters.from}`,
    filters.to && `to-${filters.to}`,
    filters.mode && `mode-${filters.mode}`,
    filters.skill && `skill-${filters.skill}`,
  ].filter(Boolean);
  return parts.length ? `speakup-account-data-${parts.join('-')}.${extension}` : `speakup-account-data.${extension}`;
}

export const accountCsvHeaders = [
  'session_id',
  'created_at',
  'topic',
  'category',
  'difficulty',
  'practice_mode',
  'rubric_version',
  'duration_seconds',
  'word_count',
  'sentence_count',
  'transcription_source',
  'transcription_provider',
  'timing_quality',
  'transcript_excerpt',
  'evidence_excerpt',
  'overall_score',
  'grammar_score',
  'vocabulary_score',
  'fluency_score',
  'structure_score',
  'relevance_score',
  'confidence_score',
] as const;
type AccountCsvHeader = typeof accountCsvHeaders[number];
type AccountCsvRow = Record<AccountCsvHeader, string | number>;

function textValue(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function numberValue(value: unknown): number | '' {
  return typeof value === 'number' && Number.isFinite(value) ? value : '';
}

function isoTimestamp(value: unknown): string {
  const date = value instanceof Date
    ? value
    : typeof value === 'string' || typeof value === 'number'
      ? new Date(value)
      : null;
  return date && Number.isFinite(date.getTime()) ? date.toISOString() : '';
}

function truncateCodePoints(value: string): string {
  return [...value].slice(0, MAX_CSV_EXCERPT_CODE_POINTS).join('');
}

function transcriptExcerpt(value: unknown): string {
  return truncateCodePoints(textValue(value).replace(/\s+/gu, ' ').trim());
}

function evidenceExcerpt(value: unknown, skill: ExportSkill | null): string {
  if (!isRecord(value) || !Array.isArray(value.scoreEvidence)) return '';
  const quotes = value.scoreEvidence.flatMap(item => {
    if (!isRecord(item) || typeof item.quote !== 'string' || (skill && item.skill !== skill)) return [];
    return [item.quote];
  });
  return truncateCodePoints(quotes.join('\r\n').replace(/\r\n|\r|\n/g, '\r\n'));
}

function formulaSafeCsvText(value: string): string {
  const normalized = value.replace(/\r\n|\r|\n/g, '\r\n');
  return /^[ \u00a0\u200b\ufeff]*[\t\r\n=+\-@]/u.test(normalized) ? `'${normalized}` : normalized;
}

function csvCell(value: string | number): string {
  const text = typeof value === 'string' ? formulaSafeCsvText(value) : String(value);
  return `"${text.replaceAll('"', '""')}"`;
}

function accountCsvRow(row: JsonRecord, skill: ExportSkill | null): AccountCsvRow {
  const scores = isRecord(row.scores) ? row.scores : {};
  const selectedScore = (name: ExportSkill) => skill && skill !== name ? '' : numberValue(scores[name]);
  return {
    session_id: numberValue(row.session_id),
    created_at: isoTimestamp(row.created_at),
    topic: textValue(row.topic),
    category: textValue(row.category),
    difficulty: textValue(row.difficulty),
    practice_mode: textValue(row.practice_mode),
    rubric_version: textValue(row.rubric_version),
    duration_seconds: numberValue(row.duration_seconds),
    word_count: numberValue(row.word_count),
    sentence_count: numberValue(row.sentence_count),
    transcription_source: textValue(row.transcription_source),
    transcription_provider: textValue(row.transcription_provider),
    timing_quality: textValue(row.timing_quality),
    transcript_excerpt: transcriptExcerpt(row.transcript),
    evidence_excerpt: evidenceExcerpt(row.feedback, skill),
    overall_score: skill ? '' : numberValue(scores.overall),
    grammar_score: selectedScore('grammar'),
    vocabulary_score: selectedScore('vocabulary'),
    fluency_score: selectedScore('fluency'),
    structure_score: selectedScore('structure'),
    relevance_score: selectedScore('relevance'),
    confidence_score: selectedScore('confidence'),
  };
}

export function createAccountSessionsCsv(rows: JsonRecord[], skill: ExportSkill | null): string {
  const header = accountCsvHeaders.map(csvCell).join(',');
  const body = rows.map(row => {
    const values = accountCsvRow(row, skill);
    return accountCsvHeaders.map(name => csvCell(values[name])).join(',');
  });
  return [header, ...body].join('\r\n') + '\r\n';
}

function resultRows(result: { rows: unknown[] }): JsonRecord[] {
  return result.rows.flatMap(row => {
    if (!isRecord(row) || !isRecord(row.data)) return [];
    return [row.data];
  });
}

function recordRows(result: { rows: unknown[] }): JsonRecord[] {
  return result.rows.filter(isRecord);
}

function bounded(rows: JsonRecord[], limit: number, label: string): JsonRecord[] {
  if (rows.length > limit)
    throw new ExportSizeError(`Your ${label} export is too large. Add date or Practice mode filters and try again.`);
  return rows;
}

function accountExportSessionFilters(filters: ExportFilters) {
  const fromClause = filters.fromDate ? sql`and t.created_at >= ${filters.fromDate}` : sql``;
  const toClause = filters.toExclusiveDate ? sql`and t.created_at < ${filters.toExclusiveDate}` : sql``;
  const modeClause = filters.mode ? sql`and t.practice_mode = ${filters.mode}` : sql``;
  return sql`${fromClause} ${toClause} ${modeClause}`;
}

function requireUser(req: Request, res: Response, mutation = false) {
  res.set('Cache-Control', 'private, no-store');
  if (!req.isAuthenticated()) { res.status(401).json({ error: 'Sign in to manage your data.' }); return false; }
  if (mutation) {
    const origin = req.get('origin');
    let allowed = req.get('sec-fetch-site') !== 'cross-site';
    if (origin) {
      try { const url = new URL(origin); allowed &&= url.host === (req.get('x-forwarded-host') || req.get('host')) || (process.env.NODE_ENV !== 'production' && ['localhost','127.0.0.1','[::1]'].includes(url.hostname) && ['localhost','127.0.0.1','::1'].includes(req.hostname)); }
      catch { allowed = false; }
    }
    if (!allowed) { res.status(403).json({ error: 'Open this action from SpeakUp.' }); return false; }
  }
  return true;
}
function fail(res: Response) { res.status(503).json({ error: 'Unable to manage your saved data right now.' }); }
router.get('/account/retention', async (req, res) => {
  if (!requireUser(req, res)) return;
  try {
    const [settings] = await db.select().from(accountStoragePreferencesTable).where(eq(accountStoragePreferencesTable.userId, req.user!.id));
    res.json({ retentionDays: settings?.retentionDays ?? 0 });
  } catch { fail(res); }
});
router.post('/account/retention/preview', async (req, res) => {
  if (!requireUser(req, res, true)) return;
  let days; try { days = parseRetentionDays(req.body?.retentionDays); } catch (error) { res.status(400).json({ error: (error as Error).message }); return; }
  try {
    const reports = await db.select({ id: practiceSessionsTable.id, topic: practiceSessionsTable.topic, createdAt: practiceSessionsTable.createdAt, audioUrl: practiceSessionsTable.audioUrl }).from(practiceSessionsTable).where(eq(practiceSessionsTable.userId, req.user!.id));
    const expired = expiredRecordings(reports, days);
    res.json({ retentionDays: days, affectedCount: expired.length, recordings: expired.slice(0,100).map(({ id, topic, createdAt }) => ({ id, topic, createdAt })), truncated: expired.length > 100 });
  } catch { fail(res); }
});
router.patch('/account/retention', async (req, res) => {
  if (!requireUser(req, res, true)) return;
  let days; try { days = parseRetentionDays(req.body?.retentionDays); } catch (error) { res.status(400).json({ error: (error as Error).message }); return; }
  if (days && req.body?.confirmed !== true) { res.status(400).json({ error: 'Preview the recordings and confirm audio removal first.' }); return; }
  try {
    await db.transaction(async tx => {
      const [user] = await tx.select({ id: usersTable.id }).from(usersTable).where(eq(usersTable.id, req.user!.id)).for('update');
      if (!user) throw new Error('Account deleted');
      await tx.insert(accountStoragePreferencesTable).values({ userId: req.user!.id, retentionDays: days }).onConflictDoUpdate({ target: accountStoragePreferencesTable.userId, set: { retentionDays: days, updatedAt: new Date() } });
    });
    res.json({ retentionDays: days, message: days ? 'Retention saved. Expired audio will be removed during cleanup; reports remain available.' : 'Recordings will be kept until you delete them.' });
  } catch { fail(res); }
});
router.post('/account/retention/cleanup', async (req, res) => {
  if (!requireUser(req, res, true)) return;
  if (req.body?.confirmed !== true) { res.status(400).json({ error: 'Confirm removal of expired audio first.' }); return; }
  try { res.json(await cleanupUserRecordings(req.user!.id)); } catch { fail(res); }
});
router.get('/account/export.csv', async (req, res) => {
  if (!requireUser(req, res)) return;
  let filters: ExportFilters;
  try { filters = parseAccountExportFilters(req.query as Record<string, unknown>); }
  catch (error) { res.status(400).json({ error: (error as Error).message }); return; }
  try {
    const sessions = await db.transaction(async tx => {
      const [user] = await tx.select({ id: usersTable.id }).from(usersTable).where(eq(usersTable.id, req.user!.id)).for('update');
      if (!user) throw new Error('Account deleted');
      const filterClause = accountExportSessionFilters(filters);
      const sessionQuery = await tx.execute(sql`select
        t.id as session_id,
        t.created_at at time zone 'UTC' as created_at,
        t.topic,
        t.category,
        t.difficulty,
        t.practice_mode,
        t.rubric_version,
        t.duration as duration_seconds,
        t.word_count,
        t.sentence_count,
        t.transcription_source,
        t.transcription_provider,
        t.timing_quality,
        t.transcript,
        t.scores,
        t.feedback
        from practice_sessions t where t.user_id = ${user.id} ${filterClause}
        order by t.created_at asc, t.id asc limit ${MAX_EXPORT_SESSIONS + 1}`);
      return bounded(recordRows(sessionQuery), MAX_EXPORT_SESSIONS, 'Practice report');
    });
    const csv = createAccountSessionsCsv(sessions, filters.skill);
    res.set({
      'Content-Disposition': `attachment; filename="${accountExportFilename(filters, 'csv')}"`,
      'Content-Type': 'text/csv; charset=utf-8',
      'X-Content-Type-Options': 'nosniff',
    }).send(Buffer.from(csv, 'utf8'));
  } catch (error) {
    if (error instanceof ExportSizeError) { res.status(413).json({ error: error.message }); return; }
    fail(res);
  }
});
router.get('/account/export', async (req, res) => {
  if (!requireUser(req, res)) return;
  let filters: ExportFilters;
  try { filters = parseAccountExportFilters(req.query as Record<string, unknown>); }
  catch (error) { res.status(400).json({ error: (error as Error).message }); return; }
  try {
    const data = await db.transaction(async tx => {
      const [user] = await tx.select({ id: usersTable.id, email: usersTable.email, firstName: usersTable.firstName, lastName: usersTable.lastName, createdAt: usersTable.createdAt }).from(usersTable).where(eq(usersTable.id, req.user!.id)).for('update');
      if (!user) throw new Error('Account deleted');
      const filterClause = accountExportSessionFilters(filters);
      const sessionQuery = await tx.execute(sql`select to_jsonb(t) - 'input_path' - 'input_file' - 'lease_token' as data
        from practice_sessions t where t.user_id = ${user.id} ${filterClause}
        order by t.created_at asc, t.id asc limit ${MAX_EXPORT_SESSIONS + 1}`);
      const sessions = bounded(resultRows(sessionQuery), MAX_EXPORT_SESSIONS, 'Practice report');
      const sessionIds = sessions.map(row => row.id).filter((id): id is number => Number.isSafeInteger(id) && (id as number) > 0);
      const result: Record<string, unknown> = {
        formatVersion: 3,
        exportedAt: new Date().toISOString(),
        filters: { from: filters.from, to: filters.to, mode: filters.mode, skill: filters.skill },
        account: user,
        practice_sessions: filters.skill ? sessions.map(row => projectReportToSkill(row, filters.skill!)) : sessions,
      };

      // These records reference reports and must never point outside the filtered owner set.
      for (const table of ['transcript_revisions', 'feedback_events'] as const) {
        if (!sessionIds.length) { result[table] = []; continue; }
        const query = await tx.execute(sql`select to_jsonb(t) - 'input_path' - 'input_file' - 'lease_token' as data
          from ${sql.identifier(table)} t where t.user_id = ${user.id} and t.session_id = any(${sessionIds}::int[])
          order by t.session_id asc, t.id asc limit ${MAX_RELATED_ROWS + 1}`);
        const rows = bounded(resultRows(query), MAX_RELATED_ROWS, table.replaceAll('_', ' '));
        result[table] = table === 'transcript_revisions' && filters.skill
          ? rows.map(row => projectReportToSkill(row, filters.skill!))
          : rows;
      }
      if (sessionIds.length) {
        const jobs = await tx.execute(sql`select to_jsonb(t) - 'input_path' - 'input_file' - 'lease_token' as data
          from analysis_jobs t where t.user_id = ${user.id} and t.session_id = any(${sessionIds}::int[])
          order by t.session_id asc, t.created_at asc, t.id asc limit ${MAX_RELATED_ROWS + 1}`);
        result.analysis_jobs = bounded(resultRows(jobs), MAX_RELATED_ROWS, 'analysis job');
      } else result.analysis_jobs = [];

      // Fixed identifiers only; credentials, recovery tokens, auth sessions, and server paths are excluded.
      for (const table of ['user_stats', 'user_achievements', 'learning_preferences', 'coaching_completions', 'account_storage_preferences', 'learning_progress', 'roleplay_conversations', 'learning_sprint_enrollments', 'learning_sprint_completions', 'report_shares']) {
        const query = await tx.execute(sql`select to_jsonb(t) - 'input_path' - 'input_file' - 'lease_token' - 'token_hash' as data
          from ${sql.identifier(table)} t where user_id = ${user.id}
          order by to_jsonb(t)::text limit ${MAX_ACCOUNT_ROWS + 1}`);
        result[table] = bounded(resultRows(query), MAX_ACCOUNT_ROWS, table.replaceAll('_', ' '));
      }
      const turns = await tx.execute(sql`select to_jsonb(t) as data from roleplay_turns t
        join roleplay_conversations c on c.id = t.conversation_id where c.user_id = ${user.id}
        order by t.created_at asc, t.id asc limit ${MAX_ACCOUNT_ROWS + 1}`);
      result.roleplay_turns = bounded(resultRows(turns), MAX_ACCOUNT_ROWS, 'roleplay turn');
      return result;
    });
    res.set('Content-Disposition', `attachment; filename="${accountExportFilename(filters)}"`).json(data);
  } catch (error) {
    if (error instanceof ExportSizeError) { res.status(413).json({ error: error.message }); return; }
    fail(res);
  }
});
export default router;
