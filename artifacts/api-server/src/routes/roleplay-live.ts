import { Router } from "express";
import { transcribeSpeechWithFallback } from "../lib/ai";
import { roleplayFollowup } from "../lib/roleplay-ai";
import {
  isValidBase64Recording,
  MAX_ROLEPLAY_RECORDING_BYTES,
} from "../lib/ai-input";
import {
  synthesizeRoleplaySpeech,
} from "../lib/roleplay-voice";
import { db, roleplayConversationsTable, roleplayTurnsTable } from "@workspace/db";
import { eq } from "drizzle-orm";

const router = Router();

router.get("/roleplay/live/available", (_req, res) => {
  res.json({ available: true, provider: "openai" });
});

router.post("/roleplay/live/start", (_req, res) => {
  res.json({
    available: true,
    provider: "openai",
    note: "Live roleplay uses OpenAI transcription + GPT response + OpenAI TTS over HTTP.",
  });
});

router.post("/roleplay/live/turn", async (req, res) => {
  if (!req.isAuthenticated()) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }

  const { audioBase64, mimeType, conversationId, turnNumber } = req.body ?? {};

  if (
    !audioBase64 ||
    !isValidBase64Recording(audioBase64, MAX_ROLEPLAY_RECORDING_BYTES) ||
    !["audio/webm", "audio/ogg", "audio/mp4", "audio/wav"].includes(mimeType)
  ) {
    res
      .status(400)
      .json({ error: "Use a supported recording smaller than 9 MB." });
    return;
  }

  if (!conversationId || !Number.isInteger(turnNumber)) {
    res.status(400).json({ error: "conversationId and turnNumber are required." });
    return;
  }

  try {
    // 1. Transcribe the user's audio (OpenAI Whisper)
    const transcript = await transcribeSpeechWithFallback(audioBase64, mimeType);

    // 2. Load the conversation + history for context
    const [conversation] = await db
      .select()
      .from(roleplayConversationsTable)
      .where(eq(roleplayConversationsTable.id, conversationId))
      .limit(1);
    if (!conversation) {
      res.status(404).json({ error: "Conversation not found." });
      return;
    }

    const history = await db
      .select()
      .from(roleplayTurnsTable)
      .where(eq(roleplayTurnsTable.conversationId, conversationId))
      .orderBy(roleplayTurnsTable.turnNumber);

    // 3. Generate the coach's follow-up response (OpenAI GPT)
    const followup = await roleplayFollowup(
      {
        mode: conversation.mode,
        scenario: conversation.scenario,
        context: conversation.context,
      },
      history.map((t) => ({
        prompt: t.prompt,
        answer: t.answer,
        source: t.source,
      }))
    );

    // 4. Synthesize the coach's response to audio (OpenAI TTS)
    let audioBuffer: Buffer | null = null;
    let audioProvider = "browser";

    try {
      audioBuffer = await synthesizeRoleplaySpeech(
        "openai",
        followup.followup,
        { environment: { OPENAI_API_KEY: process.env.OPENAI_API_KEY || "" } }
      );
      audioProvider = "openai";
    } catch {
      // OpenAI TTS unavailable; client will use browser TTS
    }

    res.json({
      transcript,
      followup: followup.followup,
      provider: followup.provider,
      audioProvider,
      audio: audioBuffer ? audioBuffer.toString("base64") : null,
      audioMimeType: "audio/mpeg",
      nextTurn: turnNumber + 1,
    });
  } catch (error) {
    res
      .status(503)
      .json({ error: "Live turn processing failed. Retry or type your reply." });
  }
});

export default router;
