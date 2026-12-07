import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";

const requireApi = createRequire(
  new URL("../artifacts/api-server/package.json", import.meta.url),
);
const requireFront = createRequire(
  new URL("../artifacts/speakup/package.json", import.meta.url),
);
const { transform } = requireApi("esbuild");

async function load(relative, mocks = {}) {
  const input = await readFile(new URL(relative, import.meta.url), "utf8");
  const { code } = await transform(input, {
    loader: relative.endsWith(".tsx") ? "tsx" : "ts",
    format: "cjs",
    jsx: "automatic",
  });
  const module = { exports: {} };
  const localRequire = createRequire(new URL(relative, import.meta.url));
  new Function("module", "exports", "require", code)(
    module,
    module.exports,
    (name) => (name in mocks ? mocks[name] : localRequire(name)),
  );
  return module.exports;
}

const React = requireFront("react");
const jsxRuntime = requireFront("react/jsx-runtime");
const container = (tag = "div") =>
  function Container({ children, ...props }) {
    return React.createElement(tag, props, children);
  };
const icon = (props) => React.createElement("span", props);

const dashboard = await load("../artifacts/speakup/src/pages/Dashboard.tsx", {
  react: React,
  "react/jsx-runtime": jsxRuntime,
  "@workspace/api-client-react": { useGetDashboard: () => ({}) },
  "@/components/ui/card": {
    Card: container(),
    CardContent: container(),
    CardHeader: container(),
    CardDescription: container(),
  },
  "@/components/ui/skeleton": { Skeleton: container() },
  "@/components/ui/button": { Button: container() },
  "@/components/ui/badge": { Badge: container("span") },
  "@/components/DataErrorState": { DataErrorState: container() },
  "@/lib/learning-client": {
    practiceModes: [],
    useLearning: () => ({}),
    useSaveLearning: () => ({}),
  },
  "@/lib/report-tools": { skillNames: [] },
  "lucide-react": {
    Flame: icon,
    Trophy: icon,
    Clock: icon,
    Target: icon,
    PlayCircle: icon,
    Medal: icon,
  },
  wouter: { Link: container("a") },
  recharts: Object.fromEntries(
    [
      "LineChart",
      "Line",
      "XAxis",
      "YAxis",
      "CartesianGrid",
      "Tooltip",
      "ResponsiveContainer",
    ].map((name) => [name, container()]),
  ),
  "date-fns": { format: () => "" },
  "framer-motion": { motion: { div: container() } },
  sonner: { toast: { error() {}, success() {} } },
});

const plan = await load("../artifacts/api-server/src/lib/learning-plan.ts");

test("performance summary averages present overall scores and ignores missing ones", () => {
  const summary = dashboard.summarizePerformance([
    { date: "2026-10-01", scores: { overall: 60 } },
    { date: "2026-10-02", scores: { overall: 70 } },
    { date: "2026-10-03", scores: {} },
    { date: "2026-10-04", overall: 80 },
  ]);
  assert.equal(summary.sessions, 4);
  assert.equal(summary.average, 70);
  assert.equal(summary.best, 80);
  assert.equal(dashboard.formatPracticeTime(0), "0 min");
  assert.equal(dashboard.formatPracticeTime(120), "2 min");
  assert.equal(dashboard.formatPracticeTime(3600), "1h");
  assert.equal(dashboard.formatPracticeTime(3900), "1h 5m");
});

test("trend only compares sessions sharing the latest rubric version", () => {
  const sameVersion = dashboard.summarizePerformance([
    { date: "1", rubricVersion: "v1", scores: { overall: 50 } },
    { date: "2", rubricVersion: "v1", scores: { overall: 50 } },
    { date: "3", rubricVersion: "v1", scores: { overall: 60 } },
    { date: "4", rubricVersion: "v1", scores: { overall: 60 } },
  ]);
  assert.equal(sameVersion.trendDelta, 10);
  assert.equal(sameVersion.trendSessions, 4);
  assert.equal(sameVersion.spansMultipleRubrics, false);

  const mixed = dashboard.summarizePerformance([
    { date: "1", rubricVersion: "v1", scores: { overall: 40 } },
    { date: "2", rubricVersion: "v1", scores: { overall: 50 } },
    { date: "3", rubricVersion: "v1", scores: { overall: 60 } },
    { date: "4", rubricVersion: "v2", scores: { overall: 90 } },
  ]);
  assert.equal(mixed.latestRubricVersion, "v2");
  assert.equal(mixed.spansMultipleRubrics, true);
  assert.equal(mixed.trendDelta, null);
  assert.equal(mixed.trendSessions, 1);

  const legacy = dashboard.summarizePerformance(
    Array.from({ length: 4 }, (_, i) => ({
      date: String(i),
      scores: { overall: 50 + i * 5 },
    })),
  );
  assert.equal(legacy.latestRubricVersion, null);
  assert.equal(legacy.trendDelta, null);
  assert.equal(legacy.spansMultipleRubrics, false);
});

test("filler summary hides short transcripts instead of plotting noisy zeros", () => {
  const points = [
    { date: "1", wordCount: 100, fillerPer100Words: 4 },
    { date: "2", wordCount: 10, fillerPer100Words: 0 },
    { date: "3", wordCount: 80, fillerPer100Words: 2, transcriptSufficient: true },
    { date: "4", wordCount: 50, fillerPer100Words: 3, transcriptSufficient: false },
  ];
  const summary = dashboard.summarizeFillers(points);
  assert.equal(summary.sufficientCount, 2);
  assert.equal(summary.excludedCount, 2);
  assert.equal(summary.averagePer100, 3);
  assert.equal(summary.latestPer100, 2);
  assert.equal(
    dashboard.isFillerSufficient({
      date: "5",
      wordCount: 29,
      fillerPer100Words: 1,
    }),
    false,
  );
  assert.equal(
    dashboard.isFillerSufficient({
      date: "6",
      wordCount: 30,
      fillerPer100Words: 1,
    }),
    true,
  );
});

test("progress points expose rubric version, duration and transcript sufficiency", () => {
  const progress = plan.learningProgress([
    {
      id: 1,
      scores: { grammar: 80 },
      createdAt: new Date("2026-10-01T12:00:00Z"),
      transcript: "A reasonably long spoken answer about a familiar topic",
      wordCount: 40,
      practiceMode: "interview",
      rubricVersion: "2026-10-v1",
      duration: 125,
      feedback: { fillerWords: [] },
    },
    {
      id: 2,
      scores: { grammar: 80 },
      createdAt: new Date("2026-10-02T12:00:00Z"),
      transcript: "short",
      wordCount: 5,
      rubricVersion: null,
      feedback: { fillerWords: [] },
    },
  ]);
  const byId = Object.fromEntries(progress.map((point) => [point.id, point]));
  assert.equal(byId[1].rubricVersion, "2026-10-v1");
  assert.equal(byId[1].duration, 125);
  assert.equal(byId[1].hasTranscript, true);
  assert.equal(byId[1].transcriptSufficient, true);
  assert.equal(byId[2].rubricVersion, null);
  assert.equal(byId[2].duration, 0);
  assert.equal(byId[2].hasTranscript, true);
  assert.equal(byId[2].transcriptSufficient, false);
});
