import {
  createHash,
  randomBytes,
  randomUUID,
  timingSafeEqual,
} from "node:crypto";
import type { PracticeSession } from "@workspace/db";

export const SHARE_EXPIRY_DAYS = [1, 7, 30] as const;
export const DEFAULT_SHARE_EXPIRY_DAYS = 7;
const DUMMY_TOKEN_HASH = "0".repeat(64);
const SHARE_SECRET_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export function parseShareExpiryDays(value: unknown): number | null {
  const days = value === undefined ? DEFAULT_SHARE_EXPIRY_DAYS : value;
  return typeof days === "number" &&
    (SHARE_EXPIRY_DAYS as readonly number[]).includes(days)
    ? days
    : null;
}

export function hashShareSecret(secret: string): string {
  return createHash("sha256").update(secret, "utf8").digest("hex");
}

export function shareSecretMatches(
  secret: unknown,
  storedHash: string | null | undefined,
): boolean {
  const usableSecret =
    typeof secret === "string" && SHARE_SECRET_PATTERN.test(secret)
      ? secret
      : "invalid-share-secret";
  const expected = /^[a-f0-9]{64}$/.test(storedHash ?? "")
    ? storedHash!
    : DUMMY_TOKEN_HASH;
  const actualBytes = Buffer.from(hashShareSecret(usableSecret), "hex");
  const expectedBytes = Buffer.from(expected, "hex");
  const equal = timingSafeEqual(actualBytes, expectedBytes);
  return equal && usableSecret === secret && expected === storedHash;
}

export function createShareCapability() {
  const secret = randomBytes(32).toString("base64url");
  return {
    shareId: randomUUID(),
    secret,
    tokenHash: hashShareSecret(secret),
  };
}

export type PublicSharedReport = ReturnType<typeof toPublicSharedReport>;

export function toPublicSharedReport(report: PracticeSession) {
  const feedback = report.feedback;
  return {
    topic: report.topic,
    category: report.category,
    difficulty: report.difficulty,
    practiceMode: report.practiceMode,
    rubricVersion: report.rubricVersion,
    duration: report.duration,
    transcript: report.transcript,
    wordCount: report.wordCount,
    sentenceCount: report.sentenceCount,
    createdAt: report.createdAt.toISOString(),
    scores: {
      overall: report.scores.overall,
      grammar: report.scores.grammar,
      vocabulary: report.scores.vocabulary,
      fluency: report.scores.fluency,
      structure: report.scores.structure,
      relevance: report.scores.relevance,
      confidence: report.scores.confidence,
    },
    feedback: {
      summary: feedback.summary,
      strengths: feedback.strengths,
      weaknesses: feedback.weaknesses,
      improvements: feedback.improvements,
      grammarErrors: feedback.grammarErrors,
      repeatedWords: feedback.repeatedWords,
      fillerWords: feedback.fillerWords,
      advancedVocabSuggestions: feedback.advancedVocabSuggestions,
      missingConclusion: feedback.missingConclusion,
      scoreEvidence: feedback.scoreEvidence?.map((item) => ({
        skill: item.skill,
        quote: item.quote,
        reason: item.reason,
        suggestion: item.suggestion,
      })),
      grammarCorrections: feedback.grammarCorrections?.map((item) => ({
        original: item.original,
        corrected: item.corrected,
        explanation: item.explanation,
      })),
      improvedSpeech: feedback.improvedSpeech,
      rewriteChanges: feedback.rewriteChanges,
      assessmentReliability: feedback.assessmentReliability
        ? {
            level: feedback.assessmentReliability.level,
            reasons: feedback.assessmentReliability.reasons,
          }
        : undefined,
      speakingLevel: feedback.speakingLevel,
      practiceRecommendation: feedback.practiceRecommendation,
    },
  };
}

type ResolveLimitResult = {
  allowed: boolean;
  retryAfterSeconds: number;
};

export function createPublicResolveRateLimiter({
  limit = 30,
  windowMs = 60_000,
  maxEntries = 5_000,
  now = () => Date.now(),
} = {}) {
  const attempts = new Map<string, { count: number; resetAt: number }>();

  return (key: string): ResolveLimitResult => {
    const currentTime = now();
    const existing = attempts.get(key);
    if (existing && existing.resetAt > currentTime) {
      existing.count += 1;
      return {
        allowed: existing.count <= limit,
        retryAfterSeconds: Math.max(
          1,
          Math.ceil((existing.resetAt - currentTime) / 1000),
        ),
      };
    }
    if (existing) attempts.delete(key);
    if (attempts.size >= maxEntries) {
      const oldest = attempts.keys().next().value as string | undefined;
      if (oldest !== undefined) attempts.delete(oldest);
    }
    attempts.set(key, { count: 1, resetAt: currentTime + windowMs });
    return { allowed: true, retryAfterSeconds: Math.ceil(windowMs / 1000) };
  };
}
