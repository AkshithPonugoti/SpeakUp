import { Router } from "express";
import { db, learningPreferencesTable } from "@workspace/db";
import { usersTable, practiceSessionsTable, userStatsTable, userAchievementsTable, insertPracticeSessionSchema } from "@workspace/db";
import { analyzeSpeechWithFallback, transcribeSpeechWithMetadata } from "../lib/ai";
import { logger } from "../lib/logger";
import { and, eq, desc, count, sql } from "drizzle-orm";
import fs from "fs";
import path from "path";
import { randomUUID } from "node:crypto";
import { RUBRIC_VERSION } from "../lib/rubrics";
import { createReportPdf } from "../lib/report-pdf";
import { AnalyzeSessionBody } from "@workspace/api-zod";
import { parseLearningContext } from "../lib/adaptive-progress";
import {
  analysisInputsDirectory,
  ensureStorageDirectories,
  recordingsDirectory,
} from "../lib/storage";
import {
  getRecordingPath, nextDailyStreak, summarizeSessions,
} from "../lib/session-maintenance";
import {
  isPracticalAnalysisInput,
  isValidBase64Recording,
} from "../lib/ai-input";

const router = Router();

export const ACHIEVEMENTS = [
  { id: "first_speech", name: "First Transcript", description: "Complete your first analyzed transcript", icon: "🎤", xpReward: 100, condition: (sessions: number, _streak: number, _best: number) => sessions >= 1 },
  { id: "first_roleplay", name: "First Roleplay", description: "Finish your first roleplay conversation", icon: "🎭", xpReward: 200, condition: null },
  { id: "ten_sessions", name: "Dedicated Speaker", description: "Complete 10 practice sessions", icon: "🏆", xpReward: 500, condition: (sessions: number, _streak: number, _best: number) => sessions >= 10 },
  { id: "twenty_five_sessions", name: "Speech Warrior", description: "Complete 25 practice sessions", icon: "⚔️", xpReward: 1000, condition: (sessions: number, _streak: number, _best: number) => sessions >= 25 },
  { id: "fifty_sessions", name: "Orator", description: "Complete 50 practice sessions", icon: "👑", xpReward: 2500, condition: (sessions: number, _streak: number, _best: number) => sessions >= 50 },
  { id: "streak_7", name: "7-Day Streak", description: "Practice for 7 days in a row", icon: "🔥", xpReward: 700, condition: (_sessions: number, streak: number, _best: number) => streak >= 7 },
  { id: "streak_10", name: "10-Day Streak", description: "Practice for 10 days in a row", icon: "⚡", xpReward: 1000, condition: (_sessions: number, streak: number, _best: number) => streak >= 10 },
  { id: "streak_30", name: "Monthly Champion", description: "Practice for 30 days in a row", icon: "🌟", xpReward: 3000, condition: (_sessions: number, streak: number, _best: number) => streak >= 30 },
  { id: "high_score_80", name: "Strong Communicator", description: "Score 80+ overall in a session", icon: "🥇", xpReward: 250, condition: (_sessions: number, _streak: number, best: number) => best >= 80 },
  { id: "high_score_90", name: "Excellence Award", description: "Score 90+ overall in a session", icon: "💎", xpReward: 500, condition: (_sessions: number, _streak: number, best: number) => best >= 90 },
];

function calculateLevel(xp: number): number {
  return Math.floor(Math.sqrt(xp / 100)) + 1;
}

export function firstPracticeStats(
  existingXp: number,
  overall: number,
  durationSeconds: number,
  now = new Date(),
) {
  const xp = existingXp + 100 + Math.round(overall);
  return {
    totalSessions: 1,
    averageScore: overall,
    bestScore: overall,
    currentStreak: 1,
    longestStreak: 1,
    totalMinutes: Math.round(durationSeconds / 60),
    xp,
    level: calculateLevel(xp),
    lastSessionAt: now,
  };
}

export async function updateUserStats(userId: string, overall: number, durationSeconds: number, transaction?: Parameters<Parameters<typeof db.transaction>[0]>[0]) {
  const update = async (tx: Parameters<Parameters<typeof db.transaction>[0]>[0]) => {
    const [owner] = await tx.select().from(usersTable).where(eq(usersTable.id, userId)).for("update");
    if (!owner) return;
  const existing = await tx.select().from(userStatsTable).where(eq(userStatsTable.userId, userId)).for("update").limit(1);

  if (existing.length === 0) {
    await tx.insert(userStatsTable).values({
      userId,
      ...firstPracticeStats(0, overall, durationSeconds),
    });
  } else {
    const stats = existing[0];
    if (stats.totalSessions === 0) {
      await tx.update(userStatsTable).set({
        ...firstPracticeStats(stats.xp, overall, durationSeconds),
        updatedAt: new Date(),
      }).where(eq(userStatsTable.userId, userId));
    } else {
    const newStreak = nextDailyStreak(stats.lastSessionAt, stats.currentStreak);
    const newLongestStreak = Math.max(newStreak, stats.longestStreak);
    const newTotalSessions = stats.totalSessions + 1;
    const newAverageScore = ((stats.averageScore * stats.totalSessions) + overall) / newTotalSessions;
    const newBestScore = Math.max(stats.bestScore, overall);
    const newTotalMinutes = stats.totalMinutes + Math.round(durationSeconds / 60);
    const newXp = stats.xp + 50 + Math.round(overall * 0.5) + (newStreak > stats.currentStreak ? 25 : 0);
    const newLevel = calculateLevel(newXp);

    await tx.update(userStatsTable).set({
      totalSessions: newTotalSessions,
      averageScore: newAverageScore,
      bestScore: newBestScore,
      currentStreak: newStreak,
      longestStreak: newLongestStreak,
      totalMinutes: newTotalMinutes,
      xp: newXp,
      level: newLevel,
      lastSessionAt: new Date(),
      updatedAt: new Date(),
    }).where(eq(userStatsTable.userId, userId));
    }
  }

  // Check and unlock achievements
  const statsAfter = await tx.select().from(userStatsTable).where(eq(userStatsTable.userId, userId)).limit(1);
  if (statsAfter.length > 0) {
    const s = statsAfter[0];
    const unlocked = await tx.select().from(userAchievementsTable).where(eq(userAchievementsTable.userId, userId));
    const unlockedIds = new Set(unlocked.map(a => a.achievementId));

    let bonusXp = 0;
    for (const achievement of ACHIEVEMENTS) {
      if (!unlockedIds.has(achievement.id) && achievement.condition?.(s.totalSessions, s.currentStreak, s.bestScore)) {
        const [insertedAchievement] = await tx.insert(userAchievementsTable).values({ userId, achievementId: achievement.id }).onConflictDoNothing().returning({ achievementId: userAchievementsTable.achievementId });
        if (insertedAchievement) bonusXp += achievement.xpReward;
      }
    }
    if (bonusXp > 0) {
      const newXpTotal = s.xp + bonusXp;
      await tx.update(userStatsTable).set({ xp: newXpTotal, level: calculateLevel(newXpTotal) }).where(eq(userStatsTable.userId, userId));
    }
  }
  };
  return transaction ? update(transaction) : db.transaction(update);
}

router.get("/sessions", async (req, res) => {
  if (!req.isAuthenticated()) { res.status(401).json({ error: "Unauthorized" }); return; }
  const userId = req.user.id;
  const page = Math.max(1, parseInt(req.query.page as string) || 1);
  const limit = Math.min(50, parseInt(req.query.limit as string) || 20);
  const offset = (page - 1) * limit;

  const [sessions, totalResult] = await Promise.all([
    db.select().from(practiceSessionsTable).where(eq(practiceSessionsTable.userId, userId)).orderBy(desc(practiceSessionsTable.createdAt)).limit(limit).offset(offset),
    db.select({ count: count() }).from(practiceSessionsTable).where(eq(practiceSessionsTable.userId, userId)),
  ]);

  res.json({
    sessions: sessions.map(({ transcriptSegments: _timing, ...session }) => session),
    total: Number(totalResult[0].count),
    page,
    limit,
  });
});

router.post("/sessions", async (req, res) => {
  if (!req.isAuthenticated()) { res.status(401).json({ error: "Unauthorized" }); return; }
  const userId = req.user.id;
  const parsed = insertPracticeSessionSchema.safeParse({
    ...req.body,
    userId,
    audioUrl: null,
    deliveryMetrics: null,
    visualPresenceMetrics: null,
    transcriptionSource: 'provided-text', transcriptionProvider: null, timingQuality: 'unavailable', transcriptSegments: [],
    practiceMode: "general", rubricVersion: null, clientRequestId: null,
    scores: { grammar: 0, vocabulary: 0, fluency: 0, structure: 0, relevance: 0, confidence: 0, overall: 0 },
    feedback: { summary: "", strengths: [], weaknesses: [], improvements: [], grammarErrors: [], repeatedWords: [], fillerWords: [], advancedVocabSuggestions: [], missingConclusion: false, speakingLevel: "Intermediate", practiceRecommendation: "" },
  });
  if (!parsed.success) { res.status(400).json({ error: "Invalid input" }); return; }
  const [session] = await db.insert(practiceSessionsTable).values(parsed.data).returning();
  res.status(201).json(session);
});

function hasOnlyKeys(value: unknown, keys: readonly string[]) {
  return typeof value === 'object' && value !== null && !Array.isArray(value) && Object.keys(value).every(key => keys.includes(key));
}

export function hasStrictClientMetricShape(body: unknown) {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return false;
  const input = body as Record<string, unknown>;
  const delivery = input.deliveryMetrics as Record<string, unknown> | undefined;
  if (delivery !== undefined) {
    if (!hasOnlyKeys(delivery, ['audioDuration', 'speakingSeconds', 'pauseCount', 'longestPause', 'pauseDetection', 'pitch', 'vocalStability', 'prosody', 'pauses'])) return false;
    if (delivery.pauseDetection !== undefined && !hasOnlyKeys(delivery.pauseDetection, ['method', 'thresholdRms'])) return false;
    if (delivery.pitch !== undefined && !hasOnlyKeys(delivery.pitch, ['method', 'sourceSampleRate', 'sampleCount', 'analyzedSeconds', 'medianHz', 'lowHz', 'highHz', 'rangeHz', 'variationSemitones'])) return false;
    if (delivery.vocalStability !== undefined && !hasOnlyKeys(delivery.vocalStability, ['method', 'sampleCount', 'estimatedJitterPercent', 'estimatedShimmerPercent'])) return false;
  }
  if (input.visualPresenceMetrics !== undefined && !hasOnlyKeys(input.visualPresenceMetrics, ['method', 'sampleCount', 'faceSampleCount', 'gazeSampleCount', 'stabilitySampleCount', 'analyzedDurationSeconds', 'facePresencePercent', 'estimatedCameraGazePercent', 'estimatedFramingPercent', 'estimatedHeadStabilityPercent'])) return false;
  return true;
}

export function hasConsistentClientMetrics(input: ReturnType<typeof AnalyzeSessionBody.parse>) {
  const { audio, duration, deliveryMetrics: metrics, visualPresenceMetrics: visual } = input;
  if (metrics) {
    if (!audio || !Number.isInteger(metrics.pauseCount) || metrics.speakingSeconds > metrics.audioDuration || metrics.longestPause > metrics.audioDuration - metrics.speakingSeconds + 0.1 || Math.abs(metrics.audioDuration - duration) > 3) return false;
    if (metrics.pauseDetection) {
      const { method, thresholdRms } = metrics.pauseDetection;
      const quantized = Math.abs(thresholdRms * 1000 - Math.round(thresholdRms * 1000)) < 1e-9;
      if (!quantized || (method === 'fixed-rms-v1'
        ? thresholdRms !== 0.015
        : method !== 'ambient-rms-p90-2s-v1' || thresholdRms < 0.008 || thresholdRms > 0.05)) return false;
    }
    if (metrics.pitch && (!Number.isInteger(metrics.pitch.sourceSampleRate) || !Number.isInteger(metrics.pitch.sampleCount) || metrics.pitch.lowHz > metrics.pitch.medianHz || metrics.pitch.medianHz > metrics.pitch.highHz || Math.abs(metrics.pitch.rangeHz - (metrics.pitch.highHz - metrics.pitch.lowHz)) > 0.2)) return false;
    if (metrics.vocalStability && (!Number.isInteger(metrics.vocalStability.sampleCount) || !metrics.pitch || metrics.vocalStability.sampleCount >= metrics.pitch.sampleCount)) return false;
  }
  if (visual) {
    const expectedFacePresence = visual.faceSampleCount / visual.sampleCount * 100;
    if (!audio || ![visual.sampleCount, visual.faceSampleCount, visual.gazeSampleCount, visual.stabilitySampleCount].every(Number.isInteger) || visual.faceSampleCount > visual.sampleCount || visual.gazeSampleCount > visual.faceSampleCount || visual.stabilitySampleCount > Math.max(0, visual.faceSampleCount - 1) ||
      visual.analyzedDurationSeconds > duration + 1 || visual.sampleCount > Math.ceil(duration * 10) + 10 || Math.abs(visual.facePresencePercent - expectedFacePresence) > 0.2 ||
      (!visual.faceSampleCount && visual.estimatedFramingPercent !== 0) || (!visual.gazeSampleCount && visual.estimatedCameraGazePercent !== 0) || (!visual.stabilitySampleCount && visual.estimatedHeadStabilityPercent !== 0)) return false;
  }
  return true;
}

export async function performSessionAnalysis(
  userId: string,
  input: ReturnType<typeof AnalyzeSessionBody.parse>,
  hooks: {
    signal?: AbortSignal;
    stage?: (stage: string) => Promise<void>;
    commit?: (tx: Parameters<Parameters<typeof db.transaction>[0]>[0], sessionId: number) => Promise<void>;
  } = {},
  context?: { audience?: string; formalityLevel?: string; tone?: string },
  language?: string,
) {
  const { topic, category, difficulty, duration, audio, deliveryMetrics, visualPresenceMetrics, clientRequestId, practiceMode = 'general', audioMimeType = 'audio/webm' } = input;
  let transcript = input.transcript?.trim() || '';
  let transcription: Awaited<ReturnType<typeof transcribeSpeechWithMetadata>> | null = null;
  const assertActive = () => { if (hooks.signal?.aborted) throw new Error('Analysis attempt timed out.'); };

  // Resolve audience/tone context from learning preferences if not provided.
  let resolvedContext = context;
  if (!resolvedContext) {
    const [pref] = await db.select().from(learningPreferencesTable).where(eq(learningPreferencesTable.userId, userId)).limit(1);
    if (pref) {
      resolvedContext = {
        audience: pref.audience ?? '',
        formalityLevel: pref.formalityLevel ?? 'professional',
        tone: pref.tone ?? 'confident',
      };
    }
  }
  const assertNotDeleted = async (tx: Parameters<Parameters<typeof db.transaction>[0]>[0]) => {
    assertActive();
    if (!clientRequestId) return;
    const tombstone = await tx.execute(sql`SELECT 1 FROM deleted_analysis_requests WHERE user_id=${userId} AND client_request_id=${clientRequestId}`);
    if (tombstone.rowCount) throw new Error('This analysis request was deleted.');
    assertActive();
  };
    if (clientRequestId) {
      const [existing] = await db.select().from(practiceSessionsTable).where(and(
        eq(practiceSessionsTable.userId, userId), eq(practiceSessionsTable.clientRequestId, clientRequestId),
      )).limit(1);
      if (existing) {
        return await db.transaction(async tx => {
          assertActive();
          if (hooks.signal) await tx.execute(sql`SET LOCAL statement_timeout = '15s'`);
          const [owner] = await tx.select().from(usersTable).where(eq(usersTable.id, userId)).for("update");
          if (!owner) throw new Error("This account no longer exists.");
          await assertNotDeleted(tx);
          const [current] = await tx.select().from(practiceSessionsTable).where(and(eq(practiceSessionsTable.id, existing.id), eq(practiceSessionsTable.userId, userId))).for('update');
          if (!current) throw new Error('This analysis request was deleted.');
          await hooks.commit?.(tx, current.id);
          assertActive();
          return current;
        });
      }
    }
    if (audio) {
      await ensureStorageDirectories();
      await hooks.stage?.('transcribing');
      transcription = await transcribeSpeechWithMetadata(audio, audioMimeType, deliveryMetrics?.audioDuration ?? duration, language);
      transcript = transcription.text;
    }
    await hooks.stage?.('grading');
    if (!transcript.trim()) throw new Error("No speech was detected. Please record again.");
    // Local delivery metrics are descriptive and never enter the grading prompt.
    const result = await analyzeSpeechWithFallback({
      topic, category: category || "General", difficulty: difficulty || "medium", practiceMode,
      transcript, wordCount: transcript.split(/\s+/).filter(Boolean).length,
      sentenceCount: transcript.split(/[.!?]+/).filter(part => part.trim()).length, durationSeconds: duration,
      context: resolvedContext,
      language,
    });
    assertActive();
    let savedAudioUrl: string | null = null;
    let newAudioPath: string | null = null;
    let created = false;
    let insertedInTransaction = false;
    try {
      if (audio) {
        const extension = { "audio/webm": "webm", "audio/wav": "wav", "audio/mp4": "mp4", "audio/ogg": "ogg" }[audioMimeType];
        const filename = `session-${Date.now()}-${randomUUID().replaceAll("-", "")}.${extension}`;
        newAudioPath = path.join(recordingsDirectory, filename);
        await fs.promises.writeFile(newAudioPath, Buffer.from(audio, "base64"), { flag: "wx", mode: 0o600 });
        savedAudioUrl = `/uploads/${filename}`;
      }
      const session = await db.transaction(async tx => {
        assertActive();
        if (hooks.signal) await tx.execute(sql`SET LOCAL statement_timeout = '15s'`);
        // Serialize saves against account deletion, which takes the same owner lock.
        const [owner] = await tx.select().from(usersTable).where(eq(usersTable.id, userId)).for("update");
        if (!owner) throw new Error("This account no longer exists.");
        await assertNotDeleted(tx);
        const [inserted] = await tx.insert(practiceSessionsTable).values({
          userId, topic, category: category || "General", difficulty: difficulty || "medium", duration,
          practiceMode, rubricVersion: RUBRIC_VERSION, clientRequestId: clientRequestId ?? null,
          transcriptionSource: transcription?.source ?? 'provided-text', transcriptionProvider: transcription?.provider ?? null,
          timingQuality: transcription?.timingQuality ?? 'unavailable', transcriptSegments: transcription?.segments ?? [],
          transcript: result.transcript, wordCount: result.wordCount, sentenceCount: result.sentenceCount,
          audioUrl: savedAudioUrl, deliveryMetrics: deliveryMetrics ?? null, visualPresenceMetrics: visualPresenceMetrics ?? null, scores: result.scores, feedback: result.feedback,
        }).onConflictDoNothing().returning();
        if (inserted) {
          if (hooks.commit) await updateUserStats(userId, result.scores.overall, duration, tx);
          else {
            await tx.execute(sql`SAVEPOINT analysis_stats`);
            try { await updateUserStats(userId, result.scores.overall, duration, tx); }
            catch {
              await tx.execute(sql`ROLLBACK TO SAVEPOINT analysis_stats`);
              logger.warn({ userId, sessionId: inserted.id }, 'Report saved; statistics update needs retry');
            }
            await tx.execute(sql`RELEASE SAVEPOINT analysis_stats`);
          }
          await hooks.commit?.(tx, inserted.id);
          assertActive();
          insertedInTransaction = true; return inserted;
        }
        if (!clientRequestId) throw new Error("Report could not be saved.");
        const [existing] = await tx.select().from(practiceSessionsTable).where(and(
          eq(practiceSessionsTable.userId, userId), eq(practiceSessionsTable.clientRequestId, clientRequestId),
        )).limit(1);
        if (!existing) throw new Error("Report could not be saved.");
        await hooks.commit?.(tx, existing.id);
        assertActive();
        return existing;
      });
      created = insertedInTransaction;
      if (!created && newAudioPath) await fs.promises.unlink(newAudioPath).catch(() => {});
      return session;
    } catch (error) {
      if (newAudioPath && !created) await fs.promises.unlink(newAudioPath).catch(() => {});
      throw error;
    }
}

const analysesInFlight = new Map<string, Promise<unknown>>();
router.post("/sessions/analyze", async (req, res) => {
  if (!req.isAuthenticated()) { res.status(401).json({ error: "Unauthorized" }); return; }
  const userId = req.user.id;
  const parsed = AnalyzeSessionBody.safeParse(req.body);
  if (!parsed.success || !hasStrictClientMetricShape(req.body) || !isPracticalAnalysisInput(parsed.data)) {
    res.status(400).json({ error: "Provide a topic and category within their limits, a supported difficulty, and a duration from 5 to 1,800 seconds." }); return;
  }
  const { topic, category, difficulty, duration, audio, clientRequestId, practiceMode = "general", audioMimeType = "audio/webm" } = parsed.data;
  const language = (req.body as { language?: string })?.language;
  if (!hasConsistentClientMetrics(parsed.data)) {
    res.status(400).json({ error: "Audio and visual aggregate estimates must match the recording and their sample counts." }); return;
  }
  let transcript = parsed.data.transcript?.trim() || "";
  if (!transcript && !audio) { res.status(422).json({ error: "Record some speech or provide a transcript before submitting." }); return; }
  if (audio && !isValidBase64Recording(audio)) {
    res.status(400).json({ error: "Recording must be valid audio smaller than 25 MB." }); return;
  }
  const key = clientRequestId ? JSON.stringify([userId, clientRequestId]) : null;
  const perform = () => performSessionAnalysis(userId, parsed.data, {}, undefined, language);
  let work = key ? analysesInFlight.get(key) : undefined;
  if (!work) {
    work = perform();
    if (key) analysesInFlight.set(key, work);
  }
  try { res.json(await work); }
  catch (error) {
    logger.error({ error, cause: error instanceof Error ? error.cause : undefined }, "Failed to analyze speech");
    res.status(503).json({ error: "Speech analysis is temporarily unavailable. Please retry shortly." });
  } finally {
    if (key && analysesInFlight.get(key) === work) analysesInFlight.delete(key);
  }
});

router.get("/sessions/:id/report.pdf", async (req, res) => {
  if (!req.isAuthenticated()) { res.status(401).json({ error: "Unauthorized" }); return; }
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1) { res.status(400).json({ error: "Invalid session id" }); return; }
  const [session] = await db.select().from(practiceSessionsTable).where(and(
    eq(practiceSessionsTable.id, id), eq(practiceSessionsTable.userId, req.user.id),
  )).limit(1);
  if (!session || session.userId !== req.user.id) { res.status(404).json({ error: "Session not found" }); return; }
  try {
    const pdf = await createReportPdf(session);
    res.set({ "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="speakup-report-${id}.pdf"`,
      "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" }).send(pdf);
  } catch { res.status(503).json({ error: "Your PDF could not be generated. Please try again." }); }
});

router.get("/sessions/:id", async (req, res) => {
  if (!req.isAuthenticated()) { res.status(401).json({ error: "Unauthorized" }); return; }
  const id = parseInt(req.params.id);
  if (isNaN(id)) { res.status(400).json({ error: "Invalid session id" }); return; }
  const [session] = await db.select().from(practiceSessionsTable).where(eq(practiceSessionsTable.id, id)).limit(1);
  if (!session || session.userId !== req.user.id) { res.status(404).json({ error: "Session not found" }); return; }
  res.json(session);
});

router.get("/sessions/:id/pronunciation", async (req, res) => {
  if (!req.isAuthenticated()) { res.status(401).json({ error: "Unauthorized" }); return; }
  const id = parseInt(req.params.id);
  if (isNaN(id)) { res.status(400).json({ error: "Invalid session id" }); return; }
  const [session] = await db.select().from(practiceSessionsTable).where(eq(practiceSessionsTable.id, id)).limit(1);
  if (!session || session.userId !== req.user.id) { res.status(404).json({ error: "Session not found" }); return; }

  const segments: Array<{ start: number; end: number; text: string }> = Array.isArray(session.transcriptSegments)
    ? session.transcriptSegments
    : [];
  const words = segments.flatMap((seg) =>
    seg.text.split(/\s+/).map((w, i, arr) => ({
      word: w.replace(/[.,!?;:"'()\[\]]/g, ""),
      start: seg.start + (seg.end - seg.start) * (i / Math.max(1, arr.length)),
      end: seg.start + (seg.end - seg.start) * ((i + 1) / Math.max(1, arr.length)),
      confidence: null,
    })),
  );

  res.json({
    sessionId: id,
    transcriptionProvider: session.transcriptionProvider,
    timingQuality: session.timingQuality,
    wordCount: words.length,
    words,
    note: "Word-level timing from Whisper verbose_json. Phoneme-level alignment requires wav2vec2/forced alignment integration.",
  });
});

export async function deletePracticeSession(userId: string, id: number): Promise<boolean> {
  return db.transaction(async tx => {
    const [owner] = await tx.select().from(usersTable).where(eq(usersTable.id, userId)).for('update');
    if (!owner) return false;
    const [session] = await tx.select().from(practiceSessionsTable).where(and(eq(practiceSessionsTable.id, id), eq(practiceSessionsTable.userId, userId))).for('update');
    if (!session) return false;
    if (session.clientRequestId) await tx.execute(sql`INSERT INTO deleted_analysis_requests(user_id,client_request_id) VALUES(${userId},${session.clientRequestId}) ON CONFLICT DO NOTHING`);
    const cancelled = await tx.execute(sql`WITH matching AS (
      SELECT id,input_path FROM analysis_jobs WHERE user_id=${userId} AND (session_id=${id} OR client_request_id=${session.clientRequestId}) FOR UPDATE
    ) UPDATE analysis_jobs j SET status='failed',stage='deleted',session_id=NULL,error='This analysis request was deleted.',payload='{}'::jsonb,input_path=NULL,lease_token=NULL,lease_until=NULL,updated_at=now()
      FROM matching m WHERE j.id=m.id RETURNING m.input_path`);
    await tx.delete(practiceSessionsTable).where(eq(practiceSessionsTable.id, id));
    const remaining = await tx.select().from(practiceSessionsTable).where(eq(practiceSessionsTable.userId, userId));
    // Earned XP and achievements are retained; history aggregates reflect remaining reports.
    await tx.update(userStatsTable).set({ ...summarizeSessions(remaining), updatedAt: new Date() }).where(eq(userStatsTable.userId, userId));
    const audioPath = getRecordingPath(session.audioUrl);
    const inputPaths = cancelled.rows.map(row => row.input_path).filter((value): value is string => typeof value === 'string' && path.dirname(path.resolve(value)) === analysisInputsDirectory);
    for (const file of [...(audioPath ? [audioPath] : []), ...inputPaths]) {
      try { await fs.promises.unlink(file); }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
    }
    return true;
  });
}

router.delete('/sessions/:id', async (req, res) => {
  if (!req.isAuthenticated()) { res.status(401).json({ error: 'Unauthorized' }); return; }
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) { res.status(400).json({ error: 'Invalid session id' }); return; }
  try {
    if (!await deletePracticeSession(req.user.id, id)) { res.status(404).json({ error: 'Session not found' }); return; }
    res.json({ success: true });
  } catch (error) { logger.error({ error, sessionId: id }, 'Failed to delete report'); res.status(503).json({ error: 'Recording could not be deleted. Please try again.' }); }
});

export default router;
