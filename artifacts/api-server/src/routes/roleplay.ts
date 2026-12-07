import { Router } from "express";
import { randomUUID } from "node:crypto";
import {
  db,
  usersTable,
  learningPreferencesTable,
  roleplayConversationsTable as conversations,
  roleplayTurnsTable as turns,
  userAchievementsTable,
  userStatsTable,
} from "@workspace/db";
import { and, eq, desc, asc } from "drizzle-orm";
import { parseLearningContext } from "../lib/adaptive-progress";
import {
  validRoleplayStart,
  validTurn,
  turnDisposition,
  normalizeResponseTiming,
} from "../lib/roleplay-policy";
import {
  openingPrompt,
  roleplayFollowup,
  roleplaySummary,
} from "../lib/roleplay-ai";
import { transcribeSpeechWithFallback } from "../lib/ai";
import {
  isValidBase64Recording,
  MAX_ROLEPLAY_RECORDING_BYTES,
} from "../lib/ai-input";
import {
  deriveActiveRoleplayPrompt,
  getRoleplayVoiceSettings,
  parseRoleplaySpeechRequest,
  RoleplayVoiceError,
  synthesizeRoleplaySpeech,
} from "../lib/roleplay-voice";
import {
  projectRoleplayBrief,
  ROLEPLAY_AUDIO_NOTICE,
  serializeRoleplayBriefMarkdown,
} from "../lib/roleplay-brief";
import { createRoleplayBriefPdf } from "../lib/roleplay-brief-pdf";
const router = Router();
const DEFAULT_PAGE_SIZE = 10;
const MAX_PAGE_SIZE = 30;
const MAX_PAGE_OFFSET = 1_000_000;
export const FIRST_ROLEPLAY_ACHIEVEMENT_ID = "first_roleplay";
export const FIRST_ROLEPLAY_XP = 200;

function calculateLevel(xp: number) {
  return Math.floor(Math.sqrt(xp / 100)) + 1;
}

type DbTransaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

export async function awardFirstRoleplay(tx: DbTransaction, userId: string) {
  const [unlocked] = await tx
    .insert(userAchievementsTable)
    .values({ userId, achievementId: FIRST_ROLEPLAY_ACHIEVEMENT_ID })
    .onConflictDoNothing()
    .returning({ achievementId: userAchievementsTable.achievementId });
  if (!unlocked) return false;

  const [stats] = await tx
    .select()
    .from(userStatsTable)
    .where(eq(userStatsTable.userId, userId))
    .for("update");
  if (stats) {
    const xp = stats.xp + FIRST_ROLEPLAY_XP;
    await tx
      .update(userStatsTable)
      .set({ xp, level: calculateLevel(xp), updatedAt: new Date() })
      .where(eq(userStatsTable.userId, userId));
  } else {
    await tx.insert(userStatsTable).values({
      userId,
      xp: FIRST_ROLEPLAY_XP,
      level: calculateLevel(FIRST_ROLEPLAY_XP),
    });
  }
  return true;
}

function parsePageLimit(value: unknown) {
  if (value === undefined) return DEFAULT_PAGE_SIZE;
  if (typeof value !== "string" || !/^[1-9]\d*$/.test(value)) return null;
  const limit = Number(value);
  return Number.isSafeInteger(limit) && limit <= MAX_PAGE_SIZE ? limit : null;
}

function parsePageOffset(value: unknown) {
  if (value === undefined) return 0;
  if (typeof value !== "string" || !/^(0|[1-9]\d*)$/.test(value)) return null;
  const offset = Number(value);
  return Number.isSafeInteger(offset) && offset <= MAX_PAGE_OFFSET
    ? offset
    : null;
}

function setRoleplayBriefHeaders(res: import("express").Response) {
  res.set({
    "Cache-Control": "private, no-store",
    Pragma: "no-cache",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "Cross-Origin-Resource-Policy": "same-origin",
    "Content-Security-Policy": "sandbox; default-src 'none'",
  });
}

router.use("/roleplay/:id/brief.md", (_req, res, next) => {
  setRoleplayBriefHeaders(res);
  next();
});
router.use("/roleplay/:id/brief.pdf", (_req, res, next) => {
  setRoleplayBriefHeaders(res);
  next();
});
router.use("/roleplay", (req, res, next) => {
  res.set("Cache-Control", "private, no-store");
  if (!req.isAuthenticated()) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }
  next();
});
const owned = (id: string, userId: string) =>
  and(eq(conversations.id, id), eq(conversations.userId, userId));
async function snapshot(id: string, userId: string) {
  const [conversation] = await db
    .select()
    .from(conversations)
    .where(owned(id, userId));
  if (!conversation) return null;
  const history = await db
    .select()
    .from(turns)
    .where(eq(turns.conversationId, id))
    .orderBy(asc(turns.turnNumber));
  return { ...conversation, turns: history };
}
async function roleplayBrief(id: string, userId: string) {
  const [conversation] = await db
    .select({
      scenario: conversations.scenario,
      mode: conversations.mode,
      status: conversations.status,
      context: conversations.context,
      summary: conversations.summary,
      updatedAt: conversations.updatedAt,
    })
    .from(conversations)
    .where(owned(id, userId))
    .limit(1);
  if (!conversation) return { status: 404 as const };
  if (conversation.status !== "finished" || conversation.summary == null)
    return { status: 409 as const };

  // The parent is owner-scoped before any child row is read.
  const history = await db
    .select({
      turnNumber: turns.turnNumber,
      prompt: turns.prompt,
      answer: turns.answer,
      source: turns.source,
      responseLatencyMs: turns.responseLatencyMs,
      latencyOrigin: turns.latencyOrigin,
    })
    .from(turns)
    .where(eq(turns.conversationId, id))
    .orderBy(asc(turns.turnNumber));
  return {
    status: 200 as const,
    brief: projectRoleplayBrief(conversation, history),
  };
}
router.get("/roleplay", async (req, res) => {
  const limit = parsePageLimit(req.query.limit);
  const offset = parsePageOffset(req.query.offset);
  if (limit === null || offset === null) {
    res.status(400).json({
      error: `Use a page size from 1 to ${MAX_PAGE_SIZE} and an offset from 0 to ${MAX_PAGE_OFFSET}.`,
    });
    return;
  }
  const rows = await db
    .select()
    .from(conversations)
    .where(eq(conversations.userId, req.user!.id))
    .orderBy(desc(conversations.updatedAt), desc(conversations.id))
    .limit(limit + 1)
    .offset(offset);
  const items = rows.slice(0, limit);
  const nextOffset = offset + items.length;
  const hasMore = rows.length > limit && nextOffset < MAX_PAGE_OFFSET;
  res.json({
    items,
    hasMore,
    nextOffset: hasMore ? nextOffset : null,
  });
});
router.post("/roleplay", async (req, res) => {
  if (!validRoleplayStart(req.body)) {
    res.status(400).json({
      error:
        "Choose interview or conversation, a scenario of 3–500 characters, and 3–5 turns.",
    });
    return;
  }
  const { mode, scenario, maxTurns } = req.body;
  const clientKey = req.body.clientKey;
  if (
    clientKey !== undefined &&
    (typeof clientKey !== "string" || !/^[a-zA-Z0-9_-]{1,100}$/.test(clientKey))
  ) {
    res.status(400).json({ error: "Invalid request key" });
    return;
  }
  // Owner prefix makes creation retries idempotent without collisions between accounts.
  const id = clientKey ? `${req.user!.id}:${clientKey}` : randomUUID();
  await db.transaction(async (tx) => {
    const [owner] = await tx
      .select({ id: usersTable.id })
      .from(usersTable)
      .where(eq(usersTable.id, req.user!.id))
      .for("update");
    if (!owner) return;
    const [preference] = await tx
      .select()
      .from(learningPreferencesTable)
      .where(eq(learningPreferencesTable.userId, req.user!.id));
    await tx
      .insert(conversations)
      .values({
        id,
        userId: req.user!.id,
        mode,
        scenario: scenario.trim(),
        maxTurns,
        openingPrompt: openingPrompt(mode, scenario.trim()),
        context: parseLearningContext(preference ?? {})!,
      })
      .onConflictDoNothing();
  });
  const result = await snapshot(id, req.user!.id);
  res
    .status(result ? 201 : 404)
    .json(result ?? { error: "Account unavailable" });
});
router.get("/roleplay/:id", async (req, res) => {
  const result = await snapshot(String(req.params.id), req.user!.id);
  res
    .status(result ? 200 : 404)
    .json(result ?? { error: "Conversation not found" });
});
router.get("/roleplay/:id/brief.md", async (req, res) => {
  setRoleplayBriefHeaders(res);
  const result = await roleplayBrief(String(req.params.id), req.user!.id);
  if (result.status === 404) {
    res.status(404).json({ error: "Conversation not found" });
    return;
  }
  if (result.status === 409) {
    res.status(409).json({
      error: "Finish this conversation before exporting its brief.",
    });
    return;
  }
  try {
    const markdown = Buffer.from(
      serializeRoleplayBriefMarkdown(result.brief),
      "utf8",
    );
    res
      .set({
        "Content-Type": "text/markdown; charset=utf-8",
        "Content-Disposition":
          'attachment; filename="speakup-roleplay-brief.md"',
        "Content-Length": String(markdown.length),
      })
      .send(markdown);
  } catch {
    res.status(503).json({
      error: "The Roleplay brief could not be generated. Please try again.",
    });
  }
});
router.get("/roleplay/:id/brief.pdf", async (req, res) => {
  setRoleplayBriefHeaders(res);
  const result = await roleplayBrief(String(req.params.id), req.user!.id);
  if (result.status === 404) {
    res.status(404).json({ error: "Conversation not found" });
    return;
  }
  if (result.status === 409) {
    res.status(409).json({
      error: "Finish this conversation before exporting its brief.",
    });
    return;
  }
  try {
    const pdf = await createRoleplayBriefPdf(result.brief);
    res
      .set({
        "Content-Type": "application/pdf",
        "Content-Disposition":
          'attachment; filename="speakup-roleplay-brief.pdf"',
        "Content-Length": String(pdf.length),
      })
      .send(pdf);
  } catch {
    res.status(503).json({
      error: "The Roleplay brief could not be generated. Please try again.",
    });
  }
});
router.post("/roleplay/:id/speech", async (req, res) => {
  res.set("Cache-Control", "private, no-store");
  const requestedPrompt = parseRoleplaySpeechRequest(req.body);
  if (requestedPrompt === null) {
    res.status(400).json({
      error: "Send only the current promptNumber, from 1 to 5.",
    });
    return;
  }

  const id = String(req.params.id);
  const userId = req.user!.id;
  const [conversation] = await db
    .select()
    .from(conversations)
    .where(owned(id, userId))
    .limit(1);
  if (!conversation) {
    res.status(404).json({ error: "Conversation not found" });
    return;
  }

  // Resolve turns only after the conversation has been scoped to its owner.
  const history = await db
    .select()
    .from(turns)
    .where(eq(turns.conversationId, conversation.id))
    .orderBy(asc(turns.turnNumber));
  const activePrompt = deriveActiveRoleplayPrompt(conversation, history);
  if (!activePrompt || activePrompt.promptNumber !== requestedPrompt) {
    res.status(409).json({
      error:
        "That prompt is no longer the active Roleplay prompt. Refresh and try again.",
    });
    return;
  }

  const [preference] = await db
    .select({ provider: learningPreferencesTable.roleplayVoiceProvider })
    .from(learningPreferencesTable)
    .where(eq(learningPreferencesTable.userId, userId))
    .limit(1);
  const voice = getRoleplayVoiceSettings(preference?.provider);
  if (voice.effectiveProvider === "browser") {
    res.status(409).json({
      error:
        voice.savedProvider === "browser"
          ? "Cloud Roleplay voice is not enabled. Choose one in Profile settings."
          : `Your saved ${voice.savedProvider} voice is unavailable on this server. Choose an available provider in Profile settings.`,
    });
    return;
  }

  const controller = new AbortController();
  const abort = () => controller.abort();
  const abortIfOpen = () => {
    if (!res.writableEnded) abort();
  };
  req.once("aborted", abort);
  res.once("close", abortIfOpen);
  try {
    const audio = await synthesizeRoleplaySpeech(
      voice.effectiveProvider,
      activePrompt.text,
      { signal: controller.signal },
    );
    if (controller.signal.aborted || res.destroyed) return;
    res
      .set({
        "Cache-Control": "private, no-store",
        "Content-Type": "audio/mpeg",
        "Content-Length": String(audio.length),
        "Content-Disposition": "inline",
        "X-Content-Type-Options": "nosniff",
        "X-Roleplay-Voice-Provider": voice.effectiveProvider,
      })
      .send(audio);
  } catch (error) {
    if (controller.signal.aborted || res.destroyed) return;
    const voiceError =
      error instanceof RoleplayVoiceError
        ? error
        : new RoleplayVoiceError(
            "Roleplay voice is temporarily unavailable. Try again.",
            502,
          );
    res.status(voiceError.statusCode).json({ error: voiceError.message });
  } finally {
    req.off("aborted", abort);
    res.off("close", abortIfOpen);
  }
});
router.post("/roleplay/transcribe", async (req, res) => {
  const { audioBase64, mimeType } = req.body ?? {};
  if (
    typeof audioBase64 !== "string" ||
    !isValidBase64Recording(audioBase64, MAX_ROLEPLAY_RECORDING_BYTES) ||
    !["audio/webm", "audio/ogg", "audio/mp4", "audio/wav"].includes(mimeType)
  ) {
    res
      .status(400)
      .json({ error: "Use a supported recording smaller than 9 MB." });
    return;
  }
  try {
    const answer = await transcribeSpeechWithFallback(audioBase64, mimeType);
    res.json({
      answer,
      source: "recorded",
      note: ROLEPLAY_AUDIO_NOTICE,
    });
  } catch {
    res
      .status(503)
      .json({ error: "Transcription unavailable. Retry or type your reply." });
  }
});
router.post("/roleplay/:id/turns", async (req, res) => {
  if (!validTurn(req.body)) {
    res.status(400).json({
      error:
        "Use a unique reply key, a reply of 1–8000 characters, and valid interaction timing.",
    });
    return;
  }
  const id = String(req.params.id),
    userId = req.user!.id,
    { clientKey, source = "typed" } = req.body,
    answer = req.body.answer.trim(),
    responseTiming = normalizeResponseTiming(req.body)!,
    generationKey = randomUUID();
  const claim = await db.transaction(async (tx) => {
    const [owner] = await tx
      .select({ id: usersTable.id })
      .from(usersTable)
      .where(eq(usersTable.id, userId))
      .for("update");
    if (!owner) return { error: 404 };
    const [conversation] = await tx
      .select()
      .from(conversations)
      .where(owned(id, userId))
      .for("update");
    if (!conversation) return { error: 404 };
    const history = await tx
      .select()
      .from(turns)
      .where(eq(turns.conversationId, id))
      .orderBy(asc(turns.turnNumber));
    const existing = history.find((t) => t.clientKey === clientKey);
    if (existing) {
      const disposition = turnDisposition(existing, clientKey, answer);
      if (disposition === "conflict" || existing.source !== source)
        return { error: 409 };
      if (existing.status === "complete") return { existing: true };
      if (conversation.status !== "active") return { error: 409 };
      if (
        existing.status === "pending" &&
        Date.now() - conversation.updatedAt.getTime() < 120000
      )
        return { pending: true };
      await tx
        .update(turns)
        .set({ status: "pending", generationKey })
        .where(eq(turns.id, existing.id));
      await tx
        .update(conversations)
        .set({ updatedAt: new Date() })
        .where(owned(id, userId));
      return { conversation, history, turnId: existing.id };
    }
    if (
      conversation.status !== "active" ||
      history.length >= conversation.maxTurns ||
      history.some((t) => t.status !== "complete")
    )
      return { error: 409 };
    const turnId = randomUUID(),
      prompt = history.at(-1)?.followup ?? conversation.openingPrompt;
    await tx.insert(turns).values({
      id: turnId,
      conversationId: id,
      turnNumber: history.length + 1,
      clientKey,
      generationKey,
      prompt,
      answer,
      source,
      ...responseTiming,
    });
    await tx
      .update(conversations)
      .set({ updatedAt: new Date() })
      .where(owned(id, userId));
    return {
      conversation,
      history: [...history, { prompt, answer, source }],
      turnId,
    };
  });
  if ("error" in claim) {
    res.status(claim.error!).json({
      error:
        claim.error === 404
          ? "Conversation not found"
          : "A reply is already pending, the reply changed, or this conversation is finished.",
    });
    return;
  }
  if ("existing" in claim || "pending" in claim) {
    res.status("pending" in claim ? 202 : 200).json(await snapshot(id, userId));
    return;
  }
  try {
    const response = await roleplayFollowup(claim.conversation, claim.history);
    await db.transaction(async (tx) => {
      const [owner] = await tx
        .select({ id: usersTable.id })
        .from(usersTable)
        .where(eq(usersTable.id, userId))
        .for("update");
      if (!owner) return;
      const [conversation] = await tx
        .select()
        .from(conversations)
        .where(owned(id, userId))
        .for("update");
      if (!conversation || conversation.status !== "active") return;
      await tx
        .update(turns)
        .set({ ...response, status: "complete" })
        .where(
          and(
            eq(turns.id, claim.turnId),
            eq(turns.generationKey, generationKey),
          ),
        );
      await tx
        .update(conversations)
        .set({ updatedAt: new Date() })
        .where(owned(id, userId));
    });
    const result = await snapshot(id, userId);
    res
      .status(result ? 200 : 404)
      .json(result ?? { error: "Conversation deleted" });
  } catch {
    await db
      .update(turns)
      .set({ status: "failed" })
      .where(
        and(eq(turns.id, claim.turnId), eq(turns.generationKey, generationKey)),
      );
    res.status(503).json({
      error: "Reply saved. Retry this same reply to generate the follow-up.",
    });
  }
});
router.post("/roleplay/:id/finish", async (req, res) => {
  const id = String(req.params.id),
    userId = req.user!.id;
  // Serialize finishing with reply creation and account deletion. AI requests have bounded provider timeouts.
  const result = await db.transaction(async (tx) => {
    const [owner] = await tx
      .select({ id: usersTable.id })
      .from(usersTable)
      .where(eq(usersTable.id, userId))
      .for("update");
    if (!owner) return { error: 404 };
    const [conversation] = await tx
      .select()
      .from(conversations)
      .where(owned(id, userId))
      .for("update");
    if (!conversation) return { error: 404 };
    if (conversation.status === "finished") {
      await awardFirstRoleplay(tx, userId);
      return { finished: true };
    }
    const history = await tx
      .select()
      .from(turns)
      .where(eq(turns.conversationId, id))
      .orderBy(asc(turns.turnNumber));
    if (history.length < 3 || history.some((t) => t.status !== "complete"))
      return { error: 409 };
    const summary = await roleplaySummary(conversation, history);
    await tx
      .update(conversations)
      .set({ status: "finished", summary, updatedAt: new Date() })
      .where(owned(id, userId));
    await awardFirstRoleplay(tx, userId);
    return { finished: true };
  });
  if ("error" in result) {
    res.status(result.error!).json({
      error:
        result.error === 404
          ? "Conversation not found"
          : "Complete at least three replies before finishing.",
    });
    return;
  }
  res.json(await snapshot(id, userId));
});
router.delete("/roleplay/:id", async (req, res) => {
  const result = await db.transaction(async (tx) => {
    await tx
      .select({ id: usersTable.id })
      .from(usersTable)
      .where(eq(usersTable.id, req.user!.id))
      .for("update");
    return tx
      .delete(conversations)
      .where(owned(String(req.params.id), req.user!.id))
      .returning({ id: conversations.id });
  });
  res
    .status(result.length ? 200 : 404)
    .json(
      result.length ? { deleted: true } : { error: "Conversation not found" },
    );
});
export default router;
