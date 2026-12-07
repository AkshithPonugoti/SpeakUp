export type MicroDrillSkill = 'grammar' | 'vocabulary' | 'fluency' | 'structure' | 'relevance' | 'confidence';

export interface MicroDrill {
  id: string;
  skill: MicroDrillSkill;
  title: string;
  description: string;
  durationSeconds: number;
  targetConstraint?: string;
  exampleTopic?: string;
}

const fillerDrills: Record<string, MicroDrill[]> = {
  grammar: [
    {
      id: 'drill-grammar-subject-verb',
      skill: 'grammar',
      title: 'Subject-Verb Agreement',
      description: 'Speak for 60 seconds using only simple present-tense sentences. Watch that every subject matches its verb.',
      durationSeconds: 60,
      targetConstraint: 'Present tense only, subject-verb agreement',
      exampleTopic: 'Describe your typical workday.',
    },
    {
      id: 'drill-grammar-past-tense',
      skill: 'grammar',
      title: 'Past Tense Story',
      description: 'Tell a 60-second story about something that happened last week. Use past tense verbs correctly.',
      durationSeconds: 60,
      targetConstraint: 'Past tense verbs',
      exampleTopic: 'A challenge you overcame.',
    },
  ],
  vocabulary: [
    {
      id: 'drill-vocab-precise-words',
      skill: 'vocabulary',
      title: 'Replace Vague Words',
      description: 'Speak for 60 seconds about your favorite place. Replace three vague words (good, bad, nice) with precise alternatives.',
      durationSeconds: 60,
      targetConstraint: 'No vague adjectives',
      exampleTopic: 'Your favorite restaurant or park.',
    },
  ],
  fluency: [
    {
      id: 'drill-fluency-no-fillers',
      skill: 'fluency',
      title: 'Filler-Free 45 Seconds',
      description: 'Speak for 45 seconds on a familiar topic without using filler words like um, like, or actually.',
      durationSeconds: 45,
      targetConstraint: 'Zero filler words',
      exampleTopic: 'Your favorite movie and why you like it.',
    },
    {
      id: 'drill-fluency-pacing',
      skill: 'fluency',
      title: 'Steady Pace',
      description: 'Speak for 60 seconds keeping a steady, conversational pace. Pause between ideas instead of rushing.',
      durationSeconds: 60,
      targetConstraint: '120-150 WPM target pace',
      exampleTopic: 'How to make your favorite meal.',
    },
  ],
  structure: [
    {
      id: 'drill-structure-star',
      skill: 'structure',
      title: 'STAR: Action and Result',
      description: 'Summarize just the Action and Result of a recent challenge in 30 seconds.',
      durationSeconds: 30,
      targetConstraint: 'Action + Result only',
      exampleTopic: 'A time you solved a difficult problem.',
    },
    {
      id: 'drill-structure-point-example-takeaway',
      skill: 'structure',
      title: 'Point, Example, Takeaway',
      description: 'State one main point, support it with a concrete example, and end with a takeaway. 60 seconds.',
      durationSeconds: 60,
      targetConstraint: 'Point → Example → Takeaway',
      exampleTopic: 'One habit that improves your work.',
    },
  ],
  relevance: [
    {
      id: 'drill-relevance-answer-first',
      skill: 'relevance',
      title: 'Answer the Question First',
      description: 'Pick a question. Answer it in one sentence, add only directly relevant details, then return to your answer.',
      durationSeconds: 60,
      targetConstraint: 'Direct answer first',
      exampleTopic: 'What is your greatest strength?',
    },
  ],
  confidence: [
    {
      id: 'drill-confidence-opening',
      skill: 'confidence',
      title: 'Commit to Your Opening',
      description: 'Deliver a clear opening without hedging. Support it with one reason, take a calm pause, finish with a takeaway.',
      durationSeconds: 60,
      targetConstraint: 'No hedging words (maybe, I think)',
      exampleTopic: 'A change you would make at work.',
    },
  ],
};

const DRILL_COOLDOWN_SECONDS = 300;

export function generateMicroDrills(
  sessions: Array<{ scores: Record<string, number>; feedback: { fillerWords?: string[] }; transcript: string; createdAt: Date }>,
  focusSkill?: MicroDrillSkill,
): MicroDrill[] {
  const recent = sessions.slice(0, 10);
  const skillScores: Record<MicroDrillSkill, number[]> = {
    grammar: [], vocabulary: [], fluency: [], structure: [], relevance: [], confidence: [],
  };
  for (const s of recent) {
    for (const skill of Object.keys(skillScores) as MicroDrillSkill[]) {
      const v = s.scores[skill];
      if (typeof v === 'number') skillScores[skill].push(v);
    }
  }

  const averages: Record<MicroDrillSkill, number> = {} as Record<MicroDrillSkill, number>;
  for (const skill of Object.keys(skillScores) as MicroDrillSkill[]) {
    const vals = skillScores[skill];
    averages[skill] = vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : 100;
  }

  const targetSkill = focusSkill || (Object.entries(averages) as [MicroDrillSkill, number][])
    .sort((a, b) => a[1] - b[1])[0]?.[0];

  if (!targetSkill) return [];

  const recentFillerWords = recent.flatMap((s) => s.feedback.fillerWords ?? []);
  const fillerCounts: Record<string, number> = {};
  for (const w of recentFillerWords) fillerCounts[w] = (fillerCounts[w] ?? 0) + 1;
  const topFiller = Object.entries(fillerCounts).sort((a, b) => b[1] - a[1])[0];

  const drills = fillerDrills[targetSkill] ?? [];
  const selected: MicroDrill[] = [];

  if (targetSkill === 'fluency' && topFiller && topFiller[1] >= 3) {
    selected.push({
      id: 'drill-fluency-filler-ban',
      skill: 'fluency',
      title: `Ban the word "${topFiller[0]}"`,
      description: `You used "${topFiller[0]}" ${topFiller[1]} times recently. Speak for 45 seconds on your favorite movie without using it once.`,
      durationSeconds: 45,
      targetConstraint: `Do not say "${topFiller[0]}"`,
      exampleTopic: 'Your favorite movie.',
    });
  }

  for (const d of drills) {
    if (selected.length >= 3) break;
    selected.push(d);
  }

  return selected;
}

export function getDrillCooldown(): number {
  return DRILL_COOLDOWN_SECONDS;
}
