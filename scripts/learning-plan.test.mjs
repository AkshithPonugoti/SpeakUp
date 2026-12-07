import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
const require = createRequire(
  new URL("../artifacts/api-server/package.json", import.meta.url),
);
async function load(path, mocks = {}) {
  const source = await readFile(new URL(path, import.meta.url), "utf8");
  const { code } = await require("esbuild").transform(source, {
    loader: "ts",
    format: "cjs",
  });
  const module = { exports: {} };
  new Function("module", "exports", "require", code)(
    module,
    module.exports,
    (id) => (id in mocks ? mocks[id] : require(id)),
  );
  return module.exports;
}
const plan = await load("../artifacts/api-server/src/lib/learning-plan.ts");
const session = (id, scores = {}, extra = {}) => ({
  id,
  scores: Object.fromEntries(
    plan.learningSkills.map((s) => [s, scores[s] ?? 80]),
  ),
  createdAt: new Date(`2026-10-${String(id).padStart(2, "0")}T12:00:00Z`),
  transcript: "Um, a useful lesson. um uh umbrella",
  wordCount: 8,
  feedback: { fillerWords: ["um", "um"] },
  ...extra,
});
test("empty history offers a starting point without fabricated weak skills", () => {
  const result = plan.buildLearningPlan([]);
  assert.equal(result.basedOnSessions, 0);
  assert.deepEqual(result.focusSkills, []);
  assert.match(result.nextSteps[0], /at least 3/);
});
test("recurring weakness outranks a single bad session and ties are deterministic", () => {
  const result = plan.buildLearningPlan([
    session(1, { grammar: 60, structure: 40 }),
    session(2, { grammar: 65, structure: 90 }),
    session(3, { grammar: 68, structure: 90 }),
  ]);
  assert.deepEqual(
    result.focusSkills.map((s) => s.skill),
    ["grammar"],
  );
  assert.equal(result.focusSkills[0].lowSessionCount, 3);
  assert.equal(result.focusSkills[0].average, 64);
  assert.match(result.focusSkills[0].reason, /3 of your last 3/);
  assert.equal(result.focusSkills[0].exercise.type, "grammar");
});
test("only the latest ten sessions shape the plan and missing scores are not zero", () => {
  const recent = Array.from({ length: 10 }, (_, i) => session(i + 1));
  assert.deepEqual(
    plan.buildLearningPlan([...recent, session(11, { grammar: 1 })])
      .focusSkills,
    [],
  );
  assert.deepEqual(
    plan.buildLearningPlan([
      session(1, {}, { scores: {} }),
      session(2, {}, { scores: {} }),
    ]).focusSkills,
    [],
  );
  assert.match(
    plan.buildLearningPlan([session(1, { fluency: 50 })]).focusSkills[0].reason,
    /Early signal/,
  );
});
test("fillers count whole Unicode word occurrences without duplicate or overlapping labels", () => {
  assert.equal(
    plan.transcriptFillerCount("um UM uh umbrella umé résuméum you know you", [
      "um",
      "you know",
      "you",
    ]),
    5,
  );
  assert.equal(
    plan.transcriptFillerCount("a+b aXb c++ c++17", ["a+b", "c++"]),
    2,
  );
});
test("progress preserves modes, caps history, sorts chronologically and normalizes frequency", () => {
  const result = plan.learningProgress([
    session(2, {}, { practiceMode: "interview" }),
    session(1),
  ]);
  assert.deepEqual(
    result.map((s) => s.id),
    [1, 2],
  );
  assert.equal(result[1].practiceMode, "interview");
  assert.equal(result[0].practiceMode, "general");
  assert.equal(result[0].fillerCount, 3);
  assert.equal(result[0].fillerPer100Words, 37.5);
  assert.equal(
    plan.learningProgress([session(1, {}, { wordCount: 0 })])[0]
      .fillerPer100Words,
    0,
  );
  assert.equal(
    plan.learningProgress(Array.from({ length: 60 }, () => session(1))).length,
    50,
  );
});
test("goals reject coercion, fractional and out of range inputs", () => {
  for (const value of [0, 15, 3.5, "3", null, NaN])
    assert.equal(plan.validWeeklyGoal(value), false);
  assert.equal(plan.validWeeklyGoal(1), true);
  assert.equal(plan.validWeeklyGoal(14), true);
});
const completion = {
  exerciseKey: "exercise-key",
  reflection: "I paused before my main point.",
  durationSeconds: 120,
  elapsedSeconds: 120,
  selfReviewed: true,
};
test("completion requires a finished self-reported timer, explicit self-review and meaningful bounded reflection", () => {
  assert.equal(plan.validCompletion(completion), true);
  for (const changes of [
    { reflection: "short" },
    { reflection: "x".repeat(2001) },
    { exerciseKey: "x".repeat(4097) },
    { elapsedSeconds: 119 },
    { durationSeconds: 3601 },
    { selfReviewed: false },
  ])
    assert.equal(plan.validCompletion({ ...completion, ...changes }), false);
});
test("learning endpoints scope reads and writes to the authenticated owner", async () => {
  const handlers = {};
  const sessions = { userId: "sessions-owner", createdAt: "session-date" };
  const preferences = { userId: "prefs-owner" };
  const completions = {
    userId: "completions-owner",
    exerciseKey: "key",
    completedAt: "completion-date",
  };
  const reads = [];
  const writes = [];
  const stored = new Map();
  const db = {
    select(selection) {
      let table, owner;
      const query = {
        from(t) {
          table = t;
          return this;
        },
        where(filter) {
          reads.push(filter);
          owner = filter.value;
          return this;
        },
        orderBy() {
          return this;
        },
        for() {
          return this;
        },
        limit() {
          return Promise.resolve(
            table === sessions
              ? []
              : table === preferences
                ? []
                : [...stored.values()].filter(
                    (value) => value.userId === owner,
                  ),
          );
        },
        then(resolve) {
          return Promise.resolve(
            selection && table === sessions ? [{ count: 0 }] : [],
          ).then(resolve);
        },
      };
      return query;
    },
    insert(table) {
      return {
        values(value) {
          writes.push({ table, value });
          return {
            onConflictDoUpdate() {
              if (table === completions)
                stored.set(`${value.userId}:${value.exerciseKey}`, value);
              return Promise.resolve();
            },
          };
        },
      };
    },
  };
  db.transaction = async (callback) => callback(db);
  await load("../artifacts/api-server/src/routes/learning.ts", {
    express: {
      Router: () => ({
        get(path, handler) {
          handlers[`GET ${path}`] = handler;
        },
        post(path, handler) {
          handlers[`POST ${path}`] = handler;
        },
        patch(path, handler) {
          handlers[`PATCH ${path}`] = handler;
        },
      }),
    },
    "@workspace/db": {
      db,
      practiceSessionsTable: sessions,
      learningPreferencesTable: preferences,
      coachingCompletionsTable: completions,
      learningProgressTable: { userId: "progress-owner" },
      usersTable: { id: "account-owner" },
    },
    "drizzle-orm": {
      eq: (column, value) => ({ column, value }),
      desc: (value) => value,
      and: (...filters) => filters,
      gte: () => ({}),
      sql: () => "count",
    },
    "../lib/learning-plan": plan,
    "../lib/adaptive-progress": await load(
      "../artifacts/api-server/src/lib/adaptive-progress.ts",
    ),
    "../lib/rubrics": {
      modeIds: [
        "general",
        "interview",
        "presentation",
        "storytelling",
        "debate",
        "conversation",
      ],
      RUBRIC_VERSION: "v1",
    },
    "../lib/micro-drills": { generateMicroDrills: () => [] },
    "../lib/personal-coach": {
      buildPersonalCoaching: () => ({}),
      averageScore: () => 0,
      exerciseForSkill: () => null,
      exerciseKey: () => "",
      skillTitle: (value) => value,
      ALL_SKILLS: [],
    },
  });
  const req = {
    isAuthenticated: () => true,
    user: { id: "owner-a" },
    body: completion,
  };
  const res = {
    statusCode: 200,
    status(value) {
      this.statusCode = value;
      return this;
    },
    json(value) {
      this.body = value;
    },
  };
  await handlers["GET /learning"](req, res);
  assert.ok(reads.slice(0, 3).every((filter) => filter.value === "owner-a"));
  assert.equal(reads[3][0].value, "owner-a");
  await handlers["POST /learning/completions"](req, res);
  assert.equal(writes[0].value.userId, "owner-a");
  await handlers["POST /learning/goal"](
    { ...req, body: { weeklyGoal: 4, userId: "owner-b" } },
    res,
  );
  assert.equal(writes[1].value.userId, "owner-a");
  await handlers["POST /learning/goal"](
    { ...req, body: { weeklyGoal: 99 } },
    res,
  );
  assert.equal(res.statusCode, 400);
  assert.equal(writes.length, 2);
  await handlers["GET /learning"](req, res);
  assert.equal(
    res.body.completions[completion.exerciseKey].reflection,
    completion.reflection,
  );
  await handlers["GET /learning"]({ ...req, user: { id: "owner-b" } }, res);
  assert.deepEqual(res.body.completions, {});
  await handlers["GET /learning"](
    { ...req, isAuthenticated: () => false },
    res,
  );
  assert.equal(res.statusCode, 401);
});
