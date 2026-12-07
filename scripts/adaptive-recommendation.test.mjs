import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
const require = createRequire(new URL("../artifacts/api-server/package.json", import.meta.url));
async function load(path, mocks = {}) {
  const source = await readFile(new URL(path, import.meta.url), "utf8");
  const { code } = await require("esbuild").transform(source, { loader: "ts", format: "cjs" });
  const module = { exports: {} };
  new Function("module", "exports", "require", code)(module, module.exports, (id) => (id in mocks ? mocks[id] : require(id)));
  return module.exports;
}
const plan = await load("../artifacts/api-server/src/lib/learning-plan.ts");
const session = (id, scores = {}, extra = {}) => ({
  id,
  scores: Object.fromEntries(plan.learningSkills.map((s) => [s, scores[s] ?? 80])),
  createdAt: new Date(`2026-10-${String(id).padStart(2, "0")}T12:00:00Z`),
  transcript: "Um, a useful lesson. um uh umbrella",
  wordCount: 40,
  feedback: { fillerWords: ["um"] },
  ...extra,
});
test("recommendation is provisional when history is insufficient and includes evidence", () => {
  const result = plan.buildLearningPlan([session(1, { fluency: 50 })]);
  assert.equal(result.focusSkills[0].provisional, true);
  assert.equal(result.focusSkills[0].evidence.basedOnSessions, 1);
  assert.equal(result.focusSkills[0].evidence.lowSessionCount, 1);
  assert.equal(result.recommendation.provisional, true);
  assert.match(result.recommendation.reason, /1 session/);
});
test("recommendation uses compatible recent history and does not repeat a completed exercise", () => {
  const base = plan.buildLearningPlan([
    session(1, { structure: 55 }),
    session(2, { structure: 60 }),
    session(3, { structure: 62 }),
  ]);
  const first = base.focusSkills[0];
  assert.equal(first.provisional, false);
  assert.equal(first.skill, "structure");
  const completed = { [first.exerciseKey]: { completedAt: "2026-10-03T00:00:00Z" } };
  const rotated = plan.buildLearningPlan([
    session(1, { structure: 55 }),
    session(2, { structure: 60 }),
    session(3, { structure: 62 }),
  ], { completions: completed });
  const next = rotated.focusSkills[0];
  assert.equal(next.skill, "structure");
  assert.notEqual(next.exercise.title, first.exercise.title);
  assert.equal(next.progressionLevel, 2);
  assert.equal(next.completedBefore, false);
  assert.match(next.reason, /Structure scored below 70/);
});
test("mixed rubric versions do not create a false improvement claim in plan reason", () => {
  const result = plan.buildLearningPlan([
    session(1, { grammar: 60 }, { rubricVersion: "v1" }),
    session(2, { grammar: 62 }, { rubricVersion: "v2" }),
    session(3, { grammar: 64 }, { rubricVersion: "v2" }),
  ]);
  assert.equal(result.focusSkills[0].skill, "grammar");
  assert.doesNotMatch(result.focusSkills[0].reason, /improved|caused/i);
  assert.equal(result.focusSkills[0].measurement.status, "not_yet_measurable");
  assert.match(result.focusSkills[0].measurement.note, /Not yet measurable/);
});

test("comparable history yields honest observed change without causal claim", () => {
  const result = plan.buildLearningPlan([
    session(4, { relevance: 55 }, { rubricVersion: "v1" }),
    session(3, { relevance: 60 }, { rubricVersion: "v1" }),
    session(2, { relevance: 62 }, { rubricVersion: "v1" }),
  ]);
  const focus = result.focusSkills.find((s) => s.skill === "relevance");
  assert.ok(focus);
  assert.equal(focus.measurement.status, "observed_decline");
  assert.equal(focus.measurement.latest, 55);
  assert.equal(focus.measurement.previous, 60);
  assert.match(focus.measurement.note, /Observed change/);
  assert.doesNotMatch(focus.measurement.note, /caused|because of the exercise/i);
});
