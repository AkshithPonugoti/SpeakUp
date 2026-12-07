export const RUBRIC_VERSION = "2026-10-v1";
export const skills = ["grammar", "vocabulary", "fluency", "structure", "relevance", "confidence"] as const;
export type Skill = typeof skills[number];
export const modeIds = ["general", "interview", "presentation", "storytelling", "debate", "conversation"] as const;
export type PracticeMode = typeof modeIds[number];
type Rubric = { id: PracticeMode; title: string; description: string; weights: Record<Skill, number>; criteria: string };
const weights = (grammar: number, vocabulary: number, fluency: number, structure: number, relevance: number, confidence: number) => ({grammar, vocabulary, fluency, structure, relevance, confidence});
export const rubrics: Rubric[] = [
  {id:"general", title:"Everyday speaking", description:"Explain a topic clearly and naturally.", weights:weights(.15,.15,.20,.20,.15,.15), criteria:"Clear main point, supporting example, logical flow and a memorable takeaway."},
  {id:"interview", title:"Interview answers", description:"Give specific, relevant answers under pressure.", weights:weights(.10,.10,.15,.25,.25,.15), criteria:"Answer the question directly. For experience questions, use situation, task, action and result. Never invent achievements."},
  {id:"presentation", title:"Presentations", description:"Guide an audience through a clear message.", weights:weights(.10,.10,.20,.30,.20,.10), criteria:"State the purpose, signpost supporting points, use concrete examples and close with a takeaway or action."},
  {id:"storytelling", title:"Storytelling", description:"Tell a story that is easy to follow.", weights:weights(.10,.15,.15,.35,.15,.10), criteria:"Establish context, sequence events, explain a challenge and resolution, and connect the story to the topic. Never add invented events."},
  {id:"debate", title:"Debate & persuasion", description:"Support a position with reasons and fair counterarguments.", weights:weights(.10,.15,.15,.20,.30,.10), criteria:"Present a clear claim, support it with reasons or examples, address a counterargument fairly, and conclude. Do not reward unsupported facts."},
  {id:"conversation", title:"Conversations", description:"Share ideas in concise, friendly language.", weights:weights(.20,.15,.25,.10,.20,.10), criteria:"Use clear natural language, explain the point concisely, acknowledge a listener's perspective where relevant, and invite a response. This solo sample cannot assess listening or turn-taking."},
];
export const scoreBands = [
  {minimum:0,label:"Building a foundation",description:"Insufficient or frequently unclear content; focus on one clear point."},
  {minimum:40,label:"Developing",description:"An understandable idea with frequent errors or missing organization."},
  {minimum:60,label:"Capable",description:"Mostly clear and relevant with specific areas to improve."},
  {minimum:75,label:"Strong",description:"Clear, organized and supported; occasional weaknesses remain."},
  {minimum:90,label:"Excellent",description:"Consistently precise, relevant and well organized with convincing examples."},
];
export const assessmentLimitations = [
  "AI scores can vary and are coaching guidance, not a certified proficiency assessment.",
  "Fluency and confidence describe transcript patterns; vocal tone, pronunciation, emotion and body language are not graded.",
  "Transcription can normalize fillers or grammar. Audio activity and filler frequency are estimates.",
];
export function getRubric(mode: string = "general"): Rubric {
  return rubrics.find(rubric => rubric.id === mode) ?? rubrics[0];
}
export function weightedScore(scores: Record<Skill, number>, mode: string = "general"): number {
  const rubric = getRubric(mode);
  return Math.round(skills.reduce((total, skill) => total + scores[skill] * rubric.weights[skill], 0));
}
export function assessmentReliability(transcript: string): {level:"limited"|"moderate"|"strong";reasons:string[]} {
  const words = transcript.trim().split(/\s+/).filter(Boolean).length;
  return {
    level: words < 30 ? "limited" : words < 80 ? "moderate" : "strong",
    reasons: [
      words < 30 ? "A short sample provides limited evidence. Try a longer answer with a supporting example." :
        words < 80 ? "There is some text evidence. A longer sample can show how consistently you communicate." :
          "This sample contains enough text to inspect several communication patterns.",
      "Evidence coverage reflects sample length, not statistical certainty or vocal confidence.",
    ],
  };
}
