import type {
  LearningSprintCatalogSnapshot,
  LearningSprintItemSnapshot,
} from "@workspace/db";

const catalogVersion = "1.0.0";

export const SPRINT_CATALOGS: LearningSprintCatalogSnapshot[] = [
  {
    id: "conquer-filler-words",
    version: catalogVersion,
    title: "Conquer Filler Words",
    summary: "Replace automatic fillers with deliberate, confident pauses.",
    outcome: "Deliver a focused two-minute answer with intentional silence.",
    items: [
      {
        id: "cfw-v1-d1-baseline",
        day: 1,
        order: 1,
        taskKind: "recording",
        title: "Hear the habit",
        goal: "Notice which fillers appear and what triggers them.",
        prompt: "Explain a recent decision you made and why you made it. Speak naturally, then note every filler you remember using.",
        durationMinutes: 4,
        durationGuidance: "Record for 90 seconds, then review for 2 minutes.",
        mode: "general",
      },
      {
        id: "cfw-v1-d2-pause",
        day: 2,
        order: 2,
        taskKind: "drill",
        title: "Trade fillers for silence",
        goal: "Use a full beat of silence before each new idea.",
        prompt: "Describe three qualities of a great teammate. Pause, breathe, and count one beat before each quality.",
        durationMinutes: 5,
        durationGuidance: "Three 60-second rounds with a short reset between rounds.",
        mode: "general",
      },
      {
        id: "cfw-v1-d3-signposts",
        day: 3,
        order: 3,
        taskKind: "drill",
        title: "Lead with signposts",
        goal: "Start ideas with useful transitions instead of filler sounds.",
        prompt: "Recommend a change at work or school using: first, the reason is, for example, and finally.",
        durationMinutes: 6,
        durationGuidance: "Plan for 2 minutes and speak for 2 minutes twice.",
        mode: "presentation",
      },
      {
        id: "cfw-v1-d4-pressure",
        day: 4,
        order: 4,
        taskKind: "recording",
        title: "Pause under pressure",
        goal: "Begin an unprepared answer without filling the thinking space.",
        prompt: "Answer: What is one belief you changed recently? Take three silent seconds before speaking and pause whenever you need to think.",
        durationMinutes: 5,
        durationGuidance: "One 2-minute answer, followed by one improved retry.",
        mode: "interview",
      },
      {
        id: "cfw-v1-d5-capstone",
        day: 5,
        order: 5,
        taskKind: "reflection",
        title: "Set your pause standard",
        goal: "Combine preparation, signposts, and intentional pauses in one answer.",
        prompt: "Teach a useful idea in two minutes. Afterward, name the pause technique you will keep using next week.",
        durationMinutes: 7,
        durationGuidance: "Prepare for 2 minutes, speak for 2 minutes, and reflect for 3 minutes.",
        mode: "presentation",
      },
    ],
  },
  {
    id: "star-interview-bootcamp",
    version: catalogVersion,
    title: "STAR Interview Bootcamp",
    summary: "Turn real experience into concise, evidence-led interview stories.",
    outcome: "Deliver a complete STAR answer with a specific, measurable result.",
    items: [
      {
        id: "star-v1-d1-story-bank",
        day: 1,
        order: 1,
        taskKind: "reflection",
        title: "Build a story bank",
        goal: "Choose one real example with a clear challenge and outcome.",
        prompt: "List three moments when you solved a problem, influenced someone, or recovered from a setback. Select the story with the clearest result.",
        durationMinutes: 8,
        durationGuidance: "Brainstorm for 6 minutes and choose one story in 2 minutes.",
        mode: "interview",
      },
      {
        id: "star-v1-d2-situation-task",
        day: 2,
        order: 2,
        taskKind: "drill",
        title: "Frame the stakes",
        goal: "Explain the situation and your responsibility in 30 seconds.",
        prompt: "Set up yesterday's chosen story. Include only the context the interviewer needs and state what you personally had to achieve.",
        durationMinutes: 6,
        durationGuidance: "Draft for 2 minutes, then practice three 30-second openings.",
        mode: "interview",
      },
      {
        id: "star-v1-d3-action",
        day: 3,
        order: 3,
        taskKind: "recording",
        title: "Own the action",
        goal: "Make your decisions and contribution the center of the answer.",
        prompt: "Describe the two or three actions you took. For each action, explain your reasoning and avoid hiding behind 'we'.",
        durationMinutes: 7,
        durationGuidance: "Record a 90-second action section, review, and retry once.",
        mode: "interview",
      },
      {
        id: "star-v1-d4-result",
        day: 4,
        order: 4,
        taskKind: "drill",
        title: "Land the result",
        goal: "Close with evidence and a relevant lesson.",
        prompt: "State what changed because of your actions, quantify it if possible, and finish with one lesson you would apply again.",
        durationMinutes: 5,
        durationGuidance: "Practice four result-and-learning endings of 30 to 45 seconds.",
        mode: "interview",
      },
      {
        id: "star-v1-d5-mock-answer",
        day: 5,
        order: 5,
        taskKind: "recording",
        title: "Deliver the full story",
        goal: "Give a balanced STAR answer without losing the question.",
        prompt: "Tell me about a time you handled a difficult challenge. Use your prepared story and keep the action section longer than the setup.",
        durationMinutes: 10,
        durationGuidance: "Prepare for 2 minutes, record a 2-minute answer, review, and retry.",
        mode: "interview",
      },
    ],
  },
  {
    id: "executive-elevator-pitch",
    version: catalogVersion,
    title: "Executive Elevator Pitch",
    summary: "Shape a short strategic message for busy decision-makers.",
    outcome: "Deliver a credible 60-second pitch with one clear next step.",
    items: [
      {
        id: "eep-v1-d1-audience",
        day: 1,
        order: 1,
        taskKind: "reflection",
        title: "Choose the listener",
        goal: "Define one audience, one need, and one desired decision.",
        prompt: "Write one sentence for each: who is listening, what matters to them now, and what you want them to do after your pitch.",
        durationMinutes: 6,
        durationGuidance: "Spend 2 minutes on each of the three sentences.",
        mode: "presentation",
      },
      {
        id: "eep-v1-d2-thesis",
        day: 2,
        order: 2,
        taskKind: "drill",
        title: "State the point first",
        goal: "Open with the recommendation, not background.",
        prompt: "Complete and say: We should ___ because ___. Make the recommendation concrete enough to accept or reject.",
        durationMinutes: 5,
        durationGuidance: "Write three versions and speak each in under 15 seconds.",
        mode: "presentation",
      },
      {
        id: "eep-v1-d3-proof",
        day: 3,
        order: 3,
        taskKind: "recording",
        title: "Add one proof point",
        goal: "Support the pitch with the strongest relevant evidence.",
        prompt: "Give your recommendation, then support it with one number, customer signal, or concrete example. Explain why that evidence matters.",
        durationMinutes: 6,
        durationGuidance: "Record two versions of 30 to 40 seconds and keep the clearer proof point.",
        mode: "presentation",
      },
      {
        id: "eep-v1-d4-ask",
        day: 4,
        order: 4,
        taskKind: "drill",
        title: "Make the next step easy",
        goal: "End with a specific, proportionate request.",
        prompt: "Close your pitch by naming who should do what and by when. Practice one approval ask and one lower-commitment next step.",
        durationMinutes: 5,
        durationGuidance: "Practice six concise closing lines, each under 15 seconds.",
        mode: "presentation",
      },
      {
        id: "eep-v1-d5-boardroom",
        day: 5,
        order: 5,
        taskKind: "recording",
        title: "The 60-second boardroom test",
        goal: "Combine point, relevance, proof, and ask without rushing.",
        prompt: "Pitch your recommendation to a senior leader who has one minute. Lead with the decision, prove its value, and finish with the next step.",
        durationMinutes: 9,
        durationGuidance: "Prepare for 2 minutes, record for 60 seconds, review, and retry twice.",
        mode: "presentation",
      },
    ],
  },
];

export function findSprintCatalog(programId: string, version?: string) {
  return SPRINT_CATALOGS.find(
    (catalog) =>
      catalog.id === programId && (!version || catalog.version === version),
  );
}

export function snapshotSprintCatalog(
  catalog: LearningSprintCatalogSnapshot,
): LearningSprintCatalogSnapshot {
  return {
    ...catalog,
    items: catalog.items.map((item) => ({ ...item })),
  };
}

export function orderedSprintItems(
  catalog: LearningSprintCatalogSnapshot,
): LearningSprintItemSnapshot[] {
  return [...catalog.items].sort(
    (left, right) => left.day - right.day || left.order - right.order,
  );
}

export function nextSprintItem(
  catalog: LearningSprintCatalogSnapshot,
  completedItemIds: Iterable<string>,
) {
  const completed = new Set(completedItemIds);
  return orderedSprintItems(catalog).find((item) => !completed.has(item.id)) ?? null;
}
