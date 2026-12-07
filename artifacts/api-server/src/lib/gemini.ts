import { GoogleGenAI } from "@google/genai";

export const ai = process.env.GEMINI_API_KEY
  ? new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY })
  : null as any;

export async function generateTopicWithGemini(category: string, difficulty: string): Promise<{
  title: string;
  tips: string[];
}> {
  const prompt = `Generate a public speaking topic for the following:
Category: ${category}
Difficulty: ${difficulty}

Respond with JSON in this exact format:
{
  "title": "The speaking topic as a question or statement",
  "tips": ["tip1", "tip2", "tip3"]
}

The title should be thought-provoking and suitable for ${difficulty} level speakers.
Tips should help the speaker structure their response.
Return ONLY valid JSON, no markdown.`;

  const response = await ai.models.generateContent({
    model: "gemini-2.5-flash",
    contents: [{ role: "user", parts: [{ text: prompt }] }],
    config: { maxOutputTokens: 8192, responseMimeType: "application/json" },
  });

  const text = response.text ?? "{}";
  const parsed = JSON.parse(text);
  return {
    title: parsed.title ?? "What is the most important skill for success in the modern world?",
    tips: parsed.tips ?? ["Start with a strong opening statement", "Use specific examples", "Conclude with a clear message"],
  };
}

export async function analyzeSpeechWithGemini(params: {
  topic: string;
  category: string;
  difficulty: string;
  transcript?: string;
  audioBase64?: string;
  wordCount?: number;
  sentenceCount?: number;
  durationSeconds: number;
}): Promise<{
  transcript: string;
  wordCount: number;
  sentenceCount: number;
  scores: {
    grammar: number;
    vocabulary: number;
    fluency: number;
    structure: number;
    relevance: number;
    confidence: number;
    overall: number;
  };
  feedback: {
    summary: string;
    strengths: string[];
    weaknesses: string[];
    improvements: string[];
    grammarErrors: string[];
    repeatedWords: string[];
    fillerWords: string[];
    advancedVocabSuggestions: string[];
    missingConclusion: boolean;
    speakingLevel: string;
    practiceRecommendation: string;
  };
}> {
  let prompt = "";
  let parts: any[] = [];

  if (params.audioBase64) {
    prompt = `You are a professional public speaking coach. Analyze the provided speech audio.

TOPIC: "${params.topic}"
CATEGORY: ${params.category}
DIFFICULTY: ${params.difficulty}
DURATION: ${params.durationSeconds} seconds

Perform the following tasks and respond with JSON in this EXACT format (all scores 0-100):
{
  "transcript": "<verbatim, verbatim transcription of the audio, preserving grammar errors and filler words like 'um', 'like', 'ah', etc.>",
  "wordCount": <number, total word count of transcript>,
  "sentenceCount": <number, total sentence count of transcript>,
  "scores": {
    "grammar": <number 0-100>,
    "vocabulary": <number 0-100>,
    "fluency": <number 0-100>,
    "structure": <number 0-100>,
    "relevance": <number 0-100>,
    "confidence": <number 0-100>,
    "overall": <number 0-100>
  },
  "feedback": {
    "summary": "<2-3 sentence overall assessment>",
    "strengths": ["<strength1>", "<strength2>", "<strength3>"],
    "weaknesses": ["<weakness1>", "<weakness2>"],
    "improvements": ["<actionable improvement1>", "<actionable improvement2>", "<actionable improvement3>"],
    "grammarErrors": ["<error1>", "<error2>"],
    "repeatedWords": ["<word1>", "<word2>"],
    "fillerWords": ["<filler1>", "<filler2>"],
    "advancedVocabSuggestions": ["<suggestion1>", "<suggestion2>"],
    "missingConclusion": <true|false>,
    "speakingLevel": "<Beginner|Intermediate|Advanced|Expert>",
    "practiceRecommendation": "<specific next practice suggestion>"
  }
}

SCORING GUIDE:
- Grammar: correctness of sentence structure and word usage
- Vocabulary: richness, variety, and appropriateness of words used
- Fluency: smoothness, pace, coherence (infer from filler words and sentence completeness)
- Structure: logical organization with clear intro, body, conclusion
- Relevance: how well speech stayed on topic
- Confidence: observable communication behaviors (speech continuity, hesitations, filler words, sentence completeness, topic consistency) — NOT psychological traits
- Overall: weighted average (grammar 15%, vocabulary 15%, fluency 20%, structure 20%, relevance 15%, confidence 15%)

IMPORTANT: Base confidence ONLY on observable communication behaviors, not psychological traits. Never justify scores without evidence from the audio. Return ONLY valid JSON.`;

    parts = [
      {
        inlineData: {
          mimeType: "audio/webm",
          data: params.audioBase64,
        },
      },
      { text: prompt },
    ];
  } else {
    const wpm = (params.wordCount ?? 0) > 0 && params.durationSeconds > 0
      ? Math.round(((params.wordCount ?? 0) / params.durationSeconds) * 60)
      : 0;

    prompt = `You are a professional public speaking coach. Analyze this speech transcript and provide detailed, constructive feedback.

TOPIC: "${params.topic}"
CATEGORY: ${params.category}
DIFFICULTY: ${params.difficulty}
DURATION: ${params.durationSeconds} seconds
WORD COUNT: ${params.wordCount ?? 0} words
SENTENCE COUNT: ${params.sentenceCount ?? 0} sentences
WORDS PER MINUTE: ${wpm}

TRANSCRIPT:
"${params.transcript ?? ""}"

Analyze the speech and respond with JSON in this EXACT format (all scores 0-100):
{
  "scores": {
    "grammar": <number 0-100>,
    "vocabulary": <number 0-100>,
    "fluency": <number 0-100>,
    "structure": <number 0-100>,
    "relevance": <number 0-100>,
    "confidence": <number 0-100>,
    "overall": <number 0-100>
  },
  "feedback": {
    "summary": "<2-3 sentence overall assessment>",
    "strengths": ["<strength1>", "<strength2>", "<strength3>"],
    "weaknesses": ["<weakness1>", "<weakness2>"],
    "improvements": ["<actionable improvement1>", "<actionable improvement2>", "<actionable improvement3>"],
    "grammarErrors": ["<error1>", "<error2>"],
    "repeatedWords": ["<word1>", "<word2>"],
    "fillerWords": ["<filler1>", "<filler2>"],
    "advancedVocabSuggestions": ["<suggestion1>", "<suggestion2>"],
    "missingConclusion": <true|false>,
    "speakingLevel": "<Beginner|Intermediate|Advanced|Expert>",
    "practiceRecommendation": "<specific next practice suggestion>"
  }
}

SCORING GUIDE:
- Grammar: correctness of sentence structure and word usage
- Vocabulary: richness, variety, and appropriateness of words used
- Fluency: smoothness, pace, coherence (infer from filler words and sentence completeness)
- Structure: logical organization with clear intro, body, conclusion
- Relevance: how well speech stayed on topic
- Confidence: observable communication behaviors (speech continuity, hesitations, filler words, sentence completeness, topic consistency) — NOT psychological traits
- Overall: weighted average (grammar 15%, vocabulary 15%, fluency 20%, structure 20%, relevance 15%, confidence 15%)

IMPORTANT: Base confidence ONLY on observable communication behaviors, not psychological traits. Never justify scores without evidence from the transcript. Return ONLY valid JSON.`;

    parts = [{ text: prompt }];
  }

  const response = await ai.models.generateContent({
    model: "gemini-2.5-flash",
    contents: [{ role: "user", parts }],
    config: { maxOutputTokens: 8192, responseMimeType: "application/json" },
  });

  const text = response.text ?? "{}";
  const parsed = JSON.parse(text);

  const resolvedTranscript = parsed.transcript ?? params.transcript ?? "No transcript generated.";
  const resolvedWordCount = parsed.wordCount ?? params.wordCount ?? resolvedTranscript.split(/\s+/).filter(Boolean).length;
  const resolvedSentenceCount = parsed.sentenceCount ?? params.sentenceCount ?? resolvedTranscript.split(/[.!?]+/).filter(Boolean).length;

  return {
    transcript: resolvedTranscript,
    wordCount: resolvedWordCount,
    sentenceCount: resolvedSentenceCount,
    scores: {
      grammar: parsed.scores?.grammar ?? 50,
      vocabulary: parsed.scores?.vocabulary ?? 50,
      fluency: parsed.scores?.fluency ?? 50,
      structure: parsed.scores?.structure ?? 50,
      relevance: parsed.scores?.relevance ?? 50,
      confidence: parsed.scores?.confidence ?? 50,
      overall: parsed.scores?.overall ?? 50,
    },
    feedback: {
      summary: parsed.feedback?.summary ?? "Analysis completed.",
      strengths: parsed.feedback?.strengths ?? [],
      weaknesses: parsed.feedback?.weaknesses ?? [],
      improvements: parsed.feedback?.improvements ?? [],
      grammarErrors: parsed.feedback?.grammarErrors ?? [],
      repeatedWords: parsed.feedback?.repeatedWords ?? [],
      fillerWords: parsed.feedback?.fillerWords ?? [],
      advancedVocabSuggestions: parsed.feedback?.advancedVocabSuggestions ?? [],
      missingConclusion: parsed.feedback?.missingConclusion ?? false,
      speakingLevel: parsed.feedback?.speakingLevel ?? "Intermediate",
      practiceRecommendation: parsed.feedback?.practiceRecommendation ?? "Keep practicing regularly.",
    },
  };
}

export async function generateRecommendationsWithGemini(stats: {
  averageGrammar: number;
  averageVocabulary: number;
  averageFluency: number;
  averageStructure: number;
  averageConfidence: number;
  totalSessions: number;
  recentFillerWords: string[];
}): Promise<{
  dailyPlan: string;
  weeklyGoal: string;
  skillSuggestions: string[];
  exercises: Array<{ type: string; title: string; description: string; duration: number }>;
  focusSkill: string;
  targetFillerWordCount: number | null;
}> {
  const weakestScore = Math.min(
    stats.averageGrammar,
    stats.averageVocabulary,
    stats.averageFluency,
    stats.averageStructure,
    stats.averageConfidence
  );

  const focusSkill =
    stats.averageGrammar === weakestScore ? "Grammar" :
    stats.averageVocabulary === weakestScore ? "Vocabulary" :
    stats.averageFluency === weakestScore ? "Fluency" :
    stats.averageStructure === weakestScore ? "Structure" : "Confidence";

  const prompt = `You are a personalized public speaking coach. Generate a coaching plan based on these performance stats:

Average Grammar Score: ${stats.averageGrammar}/100
Average Vocabulary Score: ${stats.averageVocabulary}/100
Average Fluency Score: ${stats.averageFluency}/100
Average Structure Score: ${stats.averageStructure}/100
Average Confidence Score: ${stats.averageConfidence}/100
Total Sessions Completed: ${stats.totalSessions}
Recent Filler Words Used: ${stats.recentFillerWords.join(", ") || "none identified"}
Focus Skill (weakest): ${focusSkill}

Generate a personalized coaching plan. Respond with JSON in this EXACT format:
{
  "dailyPlan": "<specific daily practice plan for today>",
  "weeklyGoal": "<specific measurable weekly goal>",
  "skillSuggestions": ["<suggestion1>", "<suggestion2>", "<suggestion3>", "<suggestion4>"],
  "exercises": [
    { "type": "vocabulary|grammar|fluency|structure|confidence", "title": "<exercise title>", "description": "<clear exercise description>", "duration": <minutes as integer> },
    { "type": "...", "title": "...", "description": "...", "duration": <integer> },
    { "type": "...", "title": "...", "description": "...", "duration": <integer> }
  ],
  "focusSkill": "${focusSkill}",
  "targetFillerWordCount": <target number or null>
}

Make suggestions specific, actionable, and encouraging. Return ONLY valid JSON.`;

  const response = await ai.models.generateContent({
    model: "gemini-2.5-flash",
    contents: [{ role: "user", parts: [{ text: prompt }] }],
    config: { maxOutputTokens: 8192, responseMimeType: "application/json" },
  });

  const text = response.text ?? "{}";
  const parsed = JSON.parse(text);

  return {
    dailyPlan: parsed.dailyPlan ?? "Practice a 2-minute speech on any topic today.",
    weeklyGoal: parsed.weeklyGoal ?? "Complete 3 practice sessions this week.",
    skillSuggestions: parsed.skillSuggestions ?? ["Practice daily", "Record yourself", "Read widely"],
    exercises: parsed.exercises ?? [
      { type: "fluency", title: "Mirror Practice", description: "Speak in front of a mirror for 5 minutes.", duration: 5 },
    ],
    focusSkill: parsed.focusSkill ?? focusSkill,
    targetFillerWordCount: parsed.targetFillerWordCount ?? null,
  };
}
