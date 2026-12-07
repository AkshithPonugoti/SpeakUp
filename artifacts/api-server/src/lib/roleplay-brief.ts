export const ROLEPLAY_AUDIO_NOTICE =
  "SpeakUp retains no learner reply audio for Roleplay, so exports contain text only; recorded replies were transiently sent to configured transcription provider(s), whose terms apply.";

export const ROLEPLAY_BRIEF_LIMITS = {
  answerBytes: 8_000,
  contextBytes: 1_000,
  listItemBytes: 2_000,
  listItems: 8,
  limitationBytes: 4_000,
  modeBytes: 100,
  promptBytes: 4_000,
  scenarioBytes: 1_000,
  summaryBytes: 6_000,
  textBytes: 112 * 1024,
  turns: 5,
} as const;

export const MAX_ROLEPLAY_BRIEF_MARKDOWN_BYTES = 256 * 1024;

type LatencyOrigin = "prompt_display" | "speech_end";

export type RoleplayBrief = {
  scenario: string;
  mode: string;
  savedAt: string;
  context: {
    audience: string;
    jobRole: string;
    purpose: string;
    timeLimitSeconds: number | null;
  };
  turns: Array<{
    prompt: string;
    learnerAnswer: string;
    sourceLabel: "Typed reply" | "Recorded reply transcript";
    responseLatencyMs: number | null;
    latencyOrigin: LatencyOrigin | null;
  }>;
  finalSummary: {
    summary: string;
    scores: {
      relevance: number;
      structure: number;
      responsiveness: number;
    } | null;
    strengths: string[];
    improvements: string[];
    limitation: string;
  };
  notice: typeof ROLEPLAY_AUDIO_NOTICE;
};

type ConversationInput = {
  scenario: unknown;
  mode: unknown;
  context: unknown;
  summary: unknown;
  updatedAt: unknown;
};

type TurnInput = {
  turnNumber: unknown;
  prompt: unknown;
  answer: unknown;
  source: unknown;
  responseLatencyMs: unknown;
  latencyOrigin: unknown;
};

const unsafeFormatting =
  /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u061c\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g;

function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object"
    ? (value as Record<string, unknown>)
    : {};
}

export function sanitizeRoleplayBriefText(value: unknown) {
  if (typeof value !== "string") return "";
  return value
    .replace(/\r\n?/g, "\n")
    .replace(/[\u2028\u2029]/g, "\n")
    .replace(unsafeFormatting, "")
    .replace(/\t/g, "  ")
    .normalize("NFC");
}

export function boundRoleplayBriefText(value: unknown, maximumBytes: number) {
  const clean = sanitizeRoleplayBriefText(value);
  if (Buffer.byteLength(clean, "utf8") <= maximumBytes) return clean;
  const output: string[] = [];
  let bytes = 0;
  for (const character of clean) {
    const characterBytes = Buffer.byteLength(character, "utf8");
    if (bytes + characterBytes > maximumBytes) break;
    output.push(character);
    bytes += characterBytes;
  }
  return output.join("");
}

function isoDate(value: unknown) {
  const date =
    value instanceof Date
      ? value
      : typeof value === "string" || typeof value === "number"
        ? new Date(value)
        : null;
  return date && Number.isFinite(date.getTime())
    ? date.toISOString()
    : "Unavailable";
}

function finiteScore(value: unknown) {
  return typeof value === "number" &&
    Number.isFinite(value) &&
    value >= 0 &&
    value <= 100
    ? value
    : null;
}

export function projectRoleplayBrief(
  conversation: ConversationInput,
  history: readonly TurnInput[],
): RoleplayBrief {
  let remainingBytes = ROLEPLAY_BRIEF_LIMITS.textBytes;
  const take = (value: unknown, maximumBytes: number) => {
    const text = boundRoleplayBriefText(
      value,
      Math.min(maximumBytes, remainingBytes),
    );
    remainingBytes -= Buffer.byteLength(text, "utf8");
    return text;
  };
  const context = record(conversation.context);
  const summary = record(conversation.summary);
  const rawScores = record(summary.scores);
  const relevance = finiteScore(rawScores.relevance);
  const structure = finiteScore(rawScores.structure);
  const responsiveness = finiteScore(rawScores.responsiveness);
  const scores =
    relevance !== null && structure !== null && responsiveness !== null
      ? { relevance, structure, responsiveness }
      : null;
  const timeLimit = context.timeLimitSeconds;
  const timeLimitSeconds =
    typeof timeLimit === "number" &&
    Number.isFinite(timeLimit) &&
    timeLimit >= 0 &&
    timeLimit <= 86_400
      ? Math.round(timeLimit)
      : null;
  const list = (value: unknown) =>
    Array.isArray(value)
      ? value
          .slice(0, ROLEPLAY_BRIEF_LIMITS.listItems)
          .map((item) => take(item, ROLEPLAY_BRIEF_LIMITS.listItemBytes))
      : [];
  const orderedTurns = history
    .map((turn, index) => ({ turn, index }))
    .sort((left, right) => {
      const leftNumber = left.turn.turnNumber;
      const rightNumber = right.turn.turnNumber;
      if (typeof leftNumber !== "number" || !Number.isFinite(leftNumber))
        return typeof rightNumber === "number" && Number.isFinite(rightNumber)
          ? 1
          : left.index - right.index;
      if (typeof rightNumber !== "number" || !Number.isFinite(rightNumber))
        return -1;
      return leftNumber - rightNumber || left.index - right.index;
    })
    .slice(0, ROLEPLAY_BRIEF_LIMITS.turns)
    .map(({ turn }) => {
      const validOrigin: LatencyOrigin | null =
        turn.latencyOrigin === "prompt_display" ||
        turn.latencyOrigin === "speech_end"
          ? turn.latencyOrigin
          : null;
      const validLatency =
        typeof turn.responseLatencyMs === "number" &&
        Number.isFinite(turn.responseLatencyMs) &&
        turn.responseLatencyMs >= 0 &&
        turn.responseLatencyMs <= 1_800_000
          ? Math.round(turn.responseLatencyMs)
          : null;
      const hasTiming = validLatency !== null && validOrigin !== null;
      return {
        prompt: take(turn.prompt, ROLEPLAY_BRIEF_LIMITS.promptBytes),
        learnerAnswer: take(turn.answer, ROLEPLAY_BRIEF_LIMITS.answerBytes),
        sourceLabel:
          turn.source === "recorded"
            ? ("Recorded reply transcript" as const)
            : ("Typed reply" as const),
        responseLatencyMs: hasTiming ? validLatency : null,
        latencyOrigin: hasTiming ? validOrigin : null,
      };
    });

  return {
    scenario: take(conversation.scenario, ROLEPLAY_BRIEF_LIMITS.scenarioBytes),
    mode: take(conversation.mode, ROLEPLAY_BRIEF_LIMITS.modeBytes),
    savedAt: isoDate(conversation.updatedAt),
    context: {
      audience: take(context.audience, ROLEPLAY_BRIEF_LIMITS.contextBytes),
      jobRole: take(context.jobRole, ROLEPLAY_BRIEF_LIMITS.contextBytes),
      purpose: take(context.purpose, ROLEPLAY_BRIEF_LIMITS.contextBytes),
      timeLimitSeconds,
    },
    turns: orderedTurns,
    finalSummary: {
      summary: take(summary.summary, ROLEPLAY_BRIEF_LIMITS.summaryBytes),
      scores,
      strengths: list(summary.strengths),
      improvements: list(summary.improvements),
      limitation: take(
        summary.limitation,
        ROLEPLAY_BRIEF_LIMITS.limitationBytes,
      ),
    },
    notice: ROLEPLAY_AUDIO_NOTICE,
  };
}

function longestRun(value: string, character: "`" | "~") {
  let longest = 0;
  let current = 0;
  for (const item of value) {
    if (item === character) {
      current += 1;
      longest = Math.max(longest, current);
    } else {
      current = 0;
    }
  }
  return longest;
}

function fenced(value: unknown, maximumBytes: number) {
  const text = boundRoleplayBriefText(value, maximumBytes) || "Unavailable";
  const backticks = longestRun(text, "`");
  const tildes = longestRun(text, "~");
  const character = backticks <= tildes ? "`" : "~";
  const fence = character.repeat(
    Math.max(3, (character === "`" ? backticks : tildes) + 1),
  );
  return `${fence}text\n${text}\n${fence}`;
}

function latencyText(
  milliseconds: number | null,
  origin: LatencyOrigin | null,
) {
  if (milliseconds === null || origin === null) return "Unavailable";
  const duration =
    milliseconds < 1_000
      ? `${milliseconds} ms`
      : `${Number((milliseconds / 1_000).toFixed(1))} seconds`;
  return `${duration} from ${origin === "speech_end" ? "coach speech ending" : "prompt display"}`;
}

export function serializeRoleplayBriefMarkdown(brief: RoleplayBrief) {
  const lines = [
    "# SpeakUp Roleplay Brief",
    "",
    "> **Audio and transcription notice**",
    ">",
    `> ${ROLEPLAY_AUDIO_NOTICE}`,
    "",
    "## Practice details",
    "",
    "### Scenario",
    fenced(brief.scenario, ROLEPLAY_BRIEF_LIMITS.scenarioBytes),
    "",
    "### Mode",
    fenced(brief.mode, ROLEPLAY_BRIEF_LIMITS.modeBytes),
    "",
    "### Saved date",
    fenced(brief.savedAt, 100),
    "",
    "### Saved context",
    "",
    "**Audience**",
    fenced(brief.context?.audience, ROLEPLAY_BRIEF_LIMITS.contextBytes),
    "",
    "**Job role**",
    fenced(brief.context?.jobRole, ROLEPLAY_BRIEF_LIMITS.contextBytes),
    "",
    "**Purpose**",
    fenced(brief.context?.purpose, ROLEPLAY_BRIEF_LIMITS.contextBytes),
    "",
    `**Time limit:** ${typeof brief.context?.timeLimitSeconds === "number" ? `${Math.max(0, Math.min(86_400, Math.round(brief.context.timeLimitSeconds)))} seconds` : "Unavailable"}`,
    "",
    "## Conversation",
  ];
  for (const [index, turn] of (brief.turns ?? [])
    .slice(0, ROLEPLAY_BRIEF_LIMITS.turns)
    .entries()) {
    const source =
      turn.sourceLabel === "Recorded reply transcript"
        ? "Recorded reply transcript"
        : "Typed reply";
    lines.push(
      "",
      `### Prompt ${index + 1}`,
      fenced(turn.prompt, ROLEPLAY_BRIEF_LIMITS.promptBytes),
      "",
      `**Learner answer source:** ${source}`,
      fenced(turn.learnerAnswer, ROLEPLAY_BRIEF_LIMITS.answerBytes),
      "",
      `**Response latency:** ${latencyText(turn.responseLatencyMs, turn.latencyOrigin)}`,
      "",
      "_Interaction timing is an estimate, not a performance score._",
    );
  }
  lines.push(
    "",
    "## Final summary",
    "",
    fenced(brief.finalSummary?.summary, ROLEPLAY_BRIEF_LIMITS.summaryBytes),
    "",
    "### Scores",
  );
  const scores = brief.finalSummary?.scores;
  if (scores) {
    for (const [label, score] of [
      ["Relevance", scores.relevance],
      ["Structure", scores.structure],
      ["Responsiveness", scores.responsiveness],
    ] as const) {
      lines.push(
        `- ${label}: ${typeof score === "number" && Number.isFinite(score) && score >= 0 && score <= 100 ? score : "Unavailable"}/100`,
      );
    }
  } else {
    lines.push("Scores unavailable.");
  }
  lines.push("", "### Strengths");
  const strengths = (brief.finalSummary?.strengths ?? []).slice(
    0,
    ROLEPLAY_BRIEF_LIMITS.listItems,
  );
  if (!strengths.length) lines.push("None saved.");
  for (const [index, strength] of strengths.entries())
    lines.push(
      "",
      `**Strength ${index + 1}**`,
      fenced(strength, ROLEPLAY_BRIEF_LIMITS.listItemBytes),
    );
  lines.push("", "### Improvements");
  const improvements = (brief.finalSummary?.improvements ?? []).slice(
    0,
    ROLEPLAY_BRIEF_LIMITS.listItems,
  );
  if (!improvements.length) lines.push("None saved.");
  for (const [index, improvement] of improvements.entries())
    lines.push(
      "",
      `**Improvement ${index + 1}**`,
      fenced(improvement, ROLEPLAY_BRIEF_LIMITS.listItemBytes),
    );
  lines.push(
    "",
    "### Assessment limitation",
    fenced(
      brief.finalSummary?.limitation,
      ROLEPLAY_BRIEF_LIMITS.limitationBytes,
    ),
    "",
  );
  const markdown = lines.join("\n");
  if (Buffer.byteLength(markdown, "utf8") > MAX_ROLEPLAY_BRIEF_MARKDOWN_BYTES)
    throw new RangeError("Roleplay brief exceeds the export limit.");
  return markdown;
}
