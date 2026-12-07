import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
const requireApi = createRequire(
  new URL("../artifacts/api-server/package.json", import.meta.url),
);
const { transform } = requireApi("esbuild");
async function load(path, modules = {}, globals = {}) {
  const source = await readFile(new URL(path, import.meta.url), "utf8");
  const { code } = await transform(source, {
    loader: path.endsWith(".tsx") ? "tsx" : "ts",
    format: "cjs",
    jsx: "automatic",
  });
  const module = { exports: {} };
  const context = {
    module,
    exports: module.exports,
    require: (name) =>
      name in modules
        ? modules[name]
        : createRequire(new URL(path, import.meta.url))(name),
    ...globals,
  };
  new Function(...Object.keys(context), code)(...Object.values(context));
  return module.exports;
}
const tools = await load("../artifacts/speakup/src/lib/report-tools.ts");

test("highlights escaped phrases at whole Unicode word boundaries, preserving all text", () => {
  const transcript =
    "<script>alert(1)</script> um umbrella résuméum umé UM c++ c++17 a+b aXb";
  const segments = tools.highlightTranscript(transcript, {
    fillerWords: ["um", "c++", "a+b"],
  });
  assert.equal(segments.map((item) => item.text).join(""), transcript);
  assert.deepEqual(
    segments.filter((item) => item.kind).map((item) => item.text),
    ["um", "UM", "c++", "a+b"],
  );
  assert.equal(segments[0].text, "<script>alert(1)</script> ");
});
test("exact grammar originals win overlapping filler and repeated matches", () => {
  const transcript = "I um goes home. I UM goes home. um";
  const segments = tools.highlightTranscript(transcript, {
    fillerWords: ["um"],
    repeatedWords: ["goes"],
    grammarCorrections: [{ original: "I um goes home." }],
  });
  assert.equal(segments.map((item) => item.text).join(""), transcript);
  assert.deepEqual(
    segments.filter((item) => item.kind).map((item) => [item.kind, item.text]),
    [
      ["grammar", "I um goes home."],
      ["filler", "UM"],
      ["repeated", "goes"],
      ["filler", "um"],
    ],
  );
});
test("older reports and unmatched grammar descriptions keep transcript unchanged", () => {
  const transcript = "She goes home.";
  assert.deepEqual(
    tools.highlightTranscript(transcript, {
      grammarCorrections: [{ original: "Subject verb agreement issue" }],
      fillerWords: [""],
    }),
    [{ text: transcript }],
  );
  assert.deepEqual(tools.highlightTranscript("", {}), []);
});
test("comparison normalizes spacing, Unicode and casing but rejects different or empty topics", () => {
  assert.equal(tools.sameTopic("  My  Next\nLesson ", "my next lesson"), true);
  assert.equal(tools.sameTopic("Ｅducation", "education"), true);
  assert.equal(tools.sameTopic("Education", "Education today"), false);
  assert.equal(tools.sameTopic(" ", ""), false);
});
test("retry carries the same topic and provides every required Topic field", () => {
  const topic = tools.retryTopic({
    id: 12,
    topic: "Education",
    category: "Education",
    difficulty: "unknown",
    duration: 90,
  });
  assert.deepEqual(topic, {
    id: "retry-12",
    title: "Education",
    category: "Education",
    difficulty: "medium",
    estimatedMinutes: 2,
    tips: [
      "Use your feedback to improve this attempt.",
      "Finish with a clear takeaway.",
    ],
  });
});
test("timer pauses without charging paused time and resumes remaining duration", () => {
  let timer = { elapsedMs: 0, startedAt: 1000 };
  assert.equal(tools.timerElapsed(timer, 11000, 60000), 10000);
  timer = tools.pauseTimer(timer, 11000, 60000);
  assert.equal(tools.timerElapsed(timer, 31000, 60000), 10000);
  timer = { ...timer, startedAt: 31000 };
  assert.equal(tools.timerElapsed(timer, 71000, 60000), 50000);
  assert.equal(tools.timerElapsed(timer, 100000, 60000), 60000);
  assert.equal(
    tools.timerElapsed({ elapsedMs: 0, startedAt: 100 }, 0, 60000),
    0,
  );
});
test("completion needs full elapsed duration, every checklist item, and a real reflection", () => {
  assert.equal(
    tools.canCompleteExercise(59999, 60000, "Clear conclusion", [true, true]),
    false,
  );
  assert.equal(
    tools.canCompleteExercise(60000, 60000, "   ", [true, true]),
    false,
  );
  assert.equal(
    tools.canCompleteExercise(60000, 60000, "Clear conclusion", [true, false]),
    false,
  );
  assert.equal(
    tools.canCompleteExercise(60000, 60000, "Clear conclusion", []),
    false,
  );
  assert.equal(
    tools.canCompleteExercise(60000, 60000, "Clear conclusion", [true, true]),
    true,
  );
});
test("completion persistence tolerates invalid data and roundtrips reflection", () => {
  const completion = {
    completedAt: "2026-10-08T12:00:00Z",
    reflection: "<b>Try pausing</b>",
    checklist: ["Followed the exercise"],
  };
  const key = tools.exerciseKey({
    type: "fluency",
    title: "Pause",
    description: "Speak slowly",
    duration: 1,
  });
  assert.deepEqual(
    tools.readCompletions(JSON.stringify({ [key]: completion })),
    { [key]: completion },
  );
  for (const raw of [
    "not json",
    "null",
    "[]",
    "42",
    '{"bad":{"completedAt":"yesterday","reflection":"x","checklist":[]}}',
  ])
    assert.deepEqual(tools.readCompletions(raw), {});
  assert.deepEqual(
    tools.readCompletions(
      JSON.stringify({
        good: completion,
        bad: { ...completion, checklist: [3] },
      }),
    ),
    { good: completion },
  );
});

function walk(node, predicate) {
  if (!node || typeof node !== "object") return [];
  const children = Array.isArray(node) ? node : [node.props?.children];
  return [
    ...(!Array.isArray(node) && predicate(node) ? [node] : []),
    ...children.flatMap((child) => walk(child, predicate)),
  ];
}
function hooks() {
  const states = [],
    effects = [];
  let index = 0,
    effectIndex = 0;
  return {
    React: {
      useState(initial) {
        const slot = index++;
        if (!(slot in states))
          states[slot] = typeof initial === "function" ? initial() : initial;
        return [
          states[slot],
          (value) => {
            states[slot] =
              typeof value === "function" ? value(states[slot]) : value;
          },
        ];
      },
      useEffect(callback, deps) {
        const slot = effectIndex++;
        const old = effects[slot];
        if (!old || deps.some((value, i) => value !== old.deps[i])) {
          old?.cleanup?.();
          effects[slot] = { deps, cleanup: callback() };
        }
      },
    },
    render(component, props) {
      index = 0;
      effectIndex = 0;
      return component(props);
    },
    cleanup() {
      effects.forEach((effect) => effect.cleanup?.());
    },
  };
}
test("exercise UI blocks early completion, pauses its timer, saves only self-reviewed elapsed practice", async () => {
  const parent = hooks();
  let time = 1000;
  let intervalId = 0;
  const intervals = new Map();
  const stored = new Map();
  const saveErrors = [];
  let failSync = false;
  let holdSave = false;
  let finishPendingSave;
  const exercise = {
    type: "fluency",
    title: "Pause practice",
    description: "Practice pauses.",
    duration: 1,
  };
  const jsx = (type, props) => ({ type, props });
  const ui = ["button", "card", "dialog"].map(() => ({}));
  for (const name of ["Button"]) ui[0][name] = name;
  for (const name of ["Card", "CardContent", "CardHeader", "CardTitle"])
    ui[1][name] = name;
  for (const name of [
    "Dialog",
    "DialogContent",
    "DialogDescription",
    "DialogHeader",
    "DialogTitle",
  ])
    ui[2][name] = name;
  const module = await load(
    "../artifacts/speakup/src/pages/Coaching.tsx",
    {
      react: parent.React,
      "react/jsx-runtime": { jsx, jsxs: jsx },
      "@workspace/api-client-react": {
        useGetRecommendations: () => ({
          data: {
            dailyPlan: "Practise",
            weeklyGoal: "Improve",
            skillSuggestions: [],
            exercises: [exercise],
          },
        }),
      },
      "@workspace/auth-web": {
        useAuth: () => ({ user: { id: "owner-a" } }),
      },
      wouter: { useLocation: () => ["", () => {}], Link: "Link" },
      "lucide-react": {},
      sonner: {
        toast: {
          error(message) {
            saveErrors.push(message);
          },
        },
      },
      "@/components/ui/button": ui[0],
      "@/components/LearningContext": { __esModule:true, default:()=>null },
      "@/components/AdaptiveTarget": { __esModule:true, default:()=>null },
      "@/components/ui/card": ui[1],
      "@/components/ui/dialog": ui[2],
      "@/components/ui/badge": { Badge: "Badge" },
      "@/lib/report-tools": tools,
      "@/lib/learning-client": {
        useLearning: () => ({ data: undefined }),
        useSaveLearning: () => ({ completion: async (_key, reflection, elapsedSeconds) => {
          if (failSync) throw new Error("Server unavailable");
          if (holdSave) await new Promise((resolve) => { finishPendingSave = resolve; });
          return { completedAt: new Date().toISOString(), reflection, elapsedSeconds };
        } }),
      },
    },
    {
      Date: class extends Date {
        static now() {
          return time;
        }
      },
      window: {
        setInterval(callback) {
          intervals.set(++intervalId, callback);
          return intervalId;
        },
        clearInterval(id) {
          intervals.delete(id);
        },
      },
      localStorage: {
        getItem(key) {
          return stored.get(key) ?? null;
        },
        setItem(key, value) {
          stored.set(key, value);
        },
      },
    },
  );
  const page = parent.render(module.default);
  walk(
    page,
    (node) => node.type === "Button" && node.props.onClick,
  )[0].props.onClick();
  const opened = parent.render(module.default);
  const runnerNode = walk(
    opened,
    (node) =>
      typeof node.type === "function" && node.type.name === "ExerciseRunner",
  )[0];
  assert.ok(runnerNode);
  const runner = hooks();
  Object.assign(parent.React, runner.React);
  let tree = runner.render(runnerNode.type, runnerNode.props);
  const buttons = () => walk(tree, (node) => node.type === "Button");
  assert.equal(
    buttons().find((node) => node.props.onClick?.name === "save").props.disabled,
    true,
  );
  buttons()[0].props.onClick();
  tree = runner.render(runnerNode.type, runnerNode.props);
  time += 30000;
  [...intervals.values()].forEach((callback) => callback());
  tree = runner.render(runnerNode.type, runnerNode.props);
  buttons()[0].props.onClick();
  tree = runner.render(runnerNode.type, runnerNode.props);
  time += 60000;
  tree = runner.render(runnerNode.type, runnerNode.props);
  assert.equal(
    walk(tree, (node) => node.props.role === "progressbar")[0].props[
      "aria-valuenow"
    ],
    50,
  );
  buttons()[0].props.onClick();
  tree = runner.render(runnerNode.type, runnerNode.props);
  time += 30000;
  [...intervals.values()].forEach((callback) => callback());
  tree = runner.render(runnerNode.type, runnerNode.props);
  assert.equal(intervals.size, 0);
  walk(tree, (node) => node.type === "input").forEach((node) =>
    node.props.onChange({ target: { checked: true } }),
  );
  walk(tree, (node) => node.type === "textarea")[0].props.onChange({
    target: {
      value: "I paused clearly. Next time I will finish with a takeaway.",
    },
  });
  tree = runner.render(runnerNode.type, runnerNode.props);
  const save = buttons().find((node) => node.props.onClick?.name === "save");
  assert.equal(save.props.disabled, false);
  holdSave = true;
  const pendingSave = save.props.onClick();
  tree = runner.render(runnerNode.type, runnerNode.props);
  assert.equal(buttons().find((node) => node.props.onClick?.name === "reset").props.disabled, true);
  assert.equal(buttons().find((node) => node.props.onClick === runnerNode.props.onRecord).props.disabled, true);
  assert.equal(walk(tree, (node) => node.type === "fieldset")[0].props.disabled, true);
  assert.equal(walk(tree, (node) => node.type === "textarea")[0].props.disabled, true);
  assert.equal(walk(tree, (node) => node.props.role === "status").length, 0);
  holdSave = false;
  finishPendingSave();
  await pendingSave;
  tree = runner.render(runnerNode.type, runnerNode.props);
  const saved = tools.readCompletions(
    stored.get("speakup_completed_exercises:owner-a"),
  );
  assert.equal(
    saved[tools.exerciseKey(exercise)].reflection,
    "I paused clearly. Next time I will finish with a takeaway.",
  );
  assert.equal(stored.has("speakup_completed_exercises:owner-b"), false);
  assert.equal(walk(tree, (node) => node.props.role === "status").length, 1);
  // A failed account save keeps the user's reflection and never reports success.
  buttons()[0].props.onClick();
  tree = runner.render(runnerNode.type, runnerNode.props);
  buttons()[0].props.onClick();
  time += 60000;
  [...intervals.values()].forEach((callback) => callback());
  tree = runner.render(runnerNode.type, runnerNode.props);
  walk(tree, (node) => node.type === "input").forEach((node) => node.props.onChange({ target: { checked: true } }));
  const retryReflection = "I will use a calm pause before my next example.";
  walk(tree, (node) => node.type === "textarea")[0].props.onChange({ target: { value: retryReflection } });
  tree = runner.render(runnerNode.type, runnerNode.props);
  failSync = true;
  await buttons().find((node) => node.props.onClick?.name === "save").props.onClick();
  tree = runner.render(runnerNode.type, runnerNode.props);
  assert.equal(walk(tree, (node) => node.props.role === "status").length, 0);
  assert.equal(walk(tree, (node) => node.type === "textarea")[0].props.value, retryReflection);
  assert.equal(saveErrors.length, 1);
  assert.equal(tools.readCompletions(stored.get("speakup_completed_exercises:owner-a"))[tools.exerciseKey(exercise)].reflection, saved[tools.exerciseKey(exercise)].reflection);
  runner.cleanup();
  parent.cleanup();
});

const requireFront = createRequire(
  new URL("../artifacts/speakup/package.json", import.meta.url),
);
const React = requireFront("react");
const { renderToStaticMarkup } = requireFront("react-dom/server");
async function analysisFixture(
  previousTopic = "Education",
  previousOwner = "owner-a",
  previousRubricVersion = "2026-10-v1",
) {
  const scores = Object.fromEntries(
    ["overall", ...tools.skillNames].map((skill) => [skill, 70]),
  );
  const session = {
    id: 2,
    userId: "owner-a",
    topic: "Education",
    category: "Education",
    difficulty: "medium",
    duration: 60,
    wordCount: 5,
    sentenceCount: 1,
    createdAt: "2026-10-08T12:00:00Z",
    practiceMode: "general",
    rubricVersion: "2026-10-v1",
    transcript: "<script>alert(1)</script> um good",
    scores,
    feedback: {
      speakingLevel: "Intermediate",
      summary: "<img src=x onerror=alert(1)>",
      strengths: [],
      weaknesses: [],
      improvements: [],
      fillerWords: ["um"],
      repeatedWords: [],
      grammarErrors: [],
      grammarCorrections: [],
      practiceRecommendation: "",
    },
  };
  const previous = {
    ...session,
    id: 1,
    topic: previousTopic,
    userId: previousOwner,
    rubricVersion: previousRubricVersion,
    scores: Object.fromEntries(
      ["overall", ...tools.skillNames].map((skill) => [skill, 60]),
    ),
  };
  const components = (names) =>
    Object.fromEntries(
      names.map((name) => [
        name,
        ({ asChild, onOpenChange, onValueChange, ...props }) =>
          React.createElement(name === "Button" ? "button" : "div", props),
      ]),
    );
  const module = await load("../artifacts/speakup/src/pages/Analysis.tsx", {
    react: React,
    "@/components/AudioTimeline": { __esModule: true, default: () => null, EvidencePlayback: () => null },
    "@/components/SynchronizedTranscript": { __esModule: true, default: () => null },
    "@/components/TranscriptRevisions": { __esModule: true, default: () => null },
    "@/components/ReviewPanel": { ReviewPanel: () => null },
    "react/jsx-runtime": requireFront("react/jsx-runtime"),
    "@workspace/api-client-react": {
      useGetSession: (id) => ({
        data: id === 2 ? session : previous,
        refetch() {},
      }),
      useDeleteSession: () => ({ mutate() {} }),
      getGetSessionQueryKey: (id) => [`/api/sessions/${id}`],
    },
    "@tanstack/react-query": { useQueryClient: () => ({}) },
    wouter: {
      Link: "a",
      useLocation: () => ["", () => {}],
      useSearch: () => "?compare=1",
    },
    "lucide-react": Object.fromEntries(
      [
        "ArrowLeft",
        "ArrowUpRight",
        "ChevronDown",
        "Loader2",
        "RotateCcw",
        "Trash2",
      ].map((name) => [name, () => null]),
    ),
    sonner: { toast: {} },
    "@/components/ui/button": components(["Button"]),
    "@/components/ui/card": components([
      "Card",
      "CardContent",
      "CardHeader",
      "CardTitle",
    ]),
    "@/components/ui/badge": components(["Badge"]),
    "@/components/ui/tabs": components([
      "Tabs",
      "TabsContent",
      "TabsList",
      "TabsTrigger",
    ]),
    "@/components/ui/dialog": components([
      "Dialog",
      "DialogContent",
      "DialogDescription",
      "DialogHeader",
      "DialogTitle",
    ]),
    "@/lib/report-tools": tools,
    "@/lib/audio-timeline": { alignTranscriptTiming: () => null },
    "@/lib/learning-client": { useRubrics: () => ({ data: undefined }), practiceModes: [] },
    "@/lib/route-metadata": { applyRouteMetadata() {}, getSessionRouteMetadata() { return {}; } },
  });
  return renderToStaticMarkup(React.createElement(module.default, { id: "2" }));
}
test("analysis renders transcript and AI content as escaped text, with accessible skill disclosures", async () => {
  const html = await analysisFixture();
  assert.equal(html.includes("<script>"), false);
  assert.equal(html.includes("<img src=x"), false);
  assert.ok(html.includes("&lt;script&gt;alert(1)&lt;/script&gt;"));
  assert.ok(html.includes("<mark"));
  assert.equal((html.match(/<details /g) ?? []).length, 6);
  assert.ok(html.includes("Download PDF"));
  assert.ok(html.includes("Grading guide"));
  assert.ok(html.includes("A rewrite isn’t available"));
  assert.ok(html.includes("Progress on the same topic"));
  assert.equal((html.match(/>\+10<\/td>/g) ?? []).length, 7);
});
test("analysis rejects comparisons for different topics or owners", async () => {
  for (const html of [
    await analysisFixture("Technology"),
    await analysisFixture("Education", "owner-b"),
  ]) {
    assert.equal(html.includes("Progress on the same topic"), false);
    assert.ok(html.includes("aren’t directly comparable"));
  }
});

test("analysis shows a neutral side-by-side without deltas when rubric versions differ", async () => {
  const html = await analysisFixture("Education", "owner-a", "2026-01-v0");
  assert.equal(html.includes("Progress on the same topic"), false);
  assert.ok(html.includes("Side-by-side results"));
  assert.ok(html.includes("Scores may not be directly comparable"));
  assert.ok(html.includes("Rubric 2026-01-v0"));
  assert.ok(html.includes("Rubric 2026-10-v1"));
  assert.equal((html.match(/>\+10<\/td>/g) ?? []).length, 0);
  assert.equal(html.includes(">Change<"), false);
});

test("analysis treats a legacy attempt without a version as non-comparable for score deltas", async () => {
  const html = await analysisFixture("Education", "owner-a", null);
  assert.equal(html.includes("Progress on the same topic"), false);
  assert.ok(html.includes("Side-by-side results"));
  assert.ok(html.includes("Unversioned (earlier standard)"));
  assert.equal(html.includes(">Change<"), false);
});
