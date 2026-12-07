import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
const require = createRequire(
  new URL("../artifacts/api-server/package.json", import.meta.url),
);
async function load(file, mocks = {}) {
  const source = await readFile(new URL(file, import.meta.url), "utf8");
  const { code } = await require("esbuild").transform(source, {
    loader: "ts",
    format: "cjs",
  });
  const mod = { exports: {} };
  new Function("module", "exports", "require", code)(mod, mod.exports, (id) =>
    id in mocks ? mocks[id] : require(id),
  );
  return mod.exports;
}
const adaptive = await load(
  "../artifacts/api-server/src/lib/adaptive-progress.ts",
);
const aiModels = await load(
  "../artifacts/api-server/src/lib/ai-models.ts",
);
const roleplay = await load(
  "../artifacts/api-server/src/lib/roleplay-policy.ts",
);
const sample = (id, score = 60, extra = {}) => ({
  id,
  practiceMode: "interview",
  rubricVersion: "v1",
  wordCount: 40,
  audioUrl: "/audio",
  scores: {
    grammar: 90,
    vocabulary: 90,
    fluency: 90,
    structure: score,
    relevance: 90,
    confidence: 90,
  },
  ...extra,
});
test("baseline requires three same-mode original audio samples of the same rubric and minimum length", () => {
  const rows = [
    sample(1),
    sample(2),
    sample(3, 60, { wordCount: 29 }),
    sample(4, 60, { practiceMode: "general" }),
    sample(5, 60, { rubricVersion: "v0" }),
    sample(6, 60, { audioUrl: null }),
    sample(7, 60, { evaluationSource: "edited_text" }),
  ];
  assert.equal(
    adaptive.adaptiveProgress(rows, "interview", "v1").baselineReady,
    false,
  );
  const result = adaptive.adaptiveProgress(
    [...rows, sample(8)],
    "interview",
    "v1",
  );
  assert.equal(result.baselineReady, true);
  assert.equal(result.targetSkill, "structure");
  assert.equal(result.sampleCount, 3);
  assert.equal(
    adaptive.adaptiveProgress(
      [
        sample(1),
        sample(2),
      sample(3, 60, { audioUrl: null, transcriptionSource: "whisper-1" }),
      ],
      "interview",
      "v1",
    ).baselineReady,
    true,
  );
});
test("promotion and demotion need three consecutive post-baseline target scores with inclusive 75/exclusive 50", () => {
  const baseline = [sample(1), sample(2), sample(3)];
  assert.equal(
    adaptive.adaptiveProgress(
      [...baseline, sample(4, 75), sample(5, 75)],
      "interview",
      "v1",
    ).recommendedLevel,
    "medium",
  );
  assert.equal(
    adaptive.adaptiveProgress(
      [...baseline, sample(4, 75), sample(5, 75), sample(6, 75)],
      "interview",
      "v1",
    ).recommendedLevel,
    "hard",
  );
  assert.equal(
    adaptive.adaptiveProgress(
      [...baseline, sample(4, 49), sample(5, 49), sample(6, 49)],
      "interview",
      "v1",
    ).recommendedLevel,
    "easy",
  );
  assert.equal(
    adaptive.adaptiveProgress(
      [...baseline, sample(4, 49), sample(5, 50), sample(6, 49)],
      "interview",
      "v1",
    ).recommendedLevel,
    "medium",
  );
  assert.equal(
    adaptive.adaptiveProgress(
      [...baseline, sample(4, 75), sample(5, 75), sample(6, 75)],
      "interview",
      "v1",
      { overrideLevel: "easy" },
    ).level,
    "easy",
  );
});
test('provided, floating, or typed transcript sources cannot unlock audio progression even with attached audio',()=>{
 for(const transcriptionSource of ['typed','provided-text','unknown-provider','gemini-2.0-flash-latest']){
 const samples=[sample(1),sample(2),sample(3,60,{transcriptionSource})];
 assert.equal(adaptive.adaptiveProgress(samples,'interview','v1').baselineReady,false);
 }
 for(const transcriptionSource of ['whisper-1','gemini-2.0-flash','gemini-1.5-flash','gemini-2.5-flash']){
  assert.equal(adaptive.adaptiveProgress([sample(1),sample(2),sample(3,60,{audioUrl:null,transcriptionSource})],'interview','v1').baselineReady,true);
 }
});
test("context rejects oversized strings and unsupported times and allows clear", () => {
  assert.deepEqual(
    adaptive.parseLearningContext({
      audience: " Team ",
      jobRole: "",
      purpose: "Explain a decision",
      timeLimitSeconds: 90,
    }),
    {
      audience: "Team",
      jobRole: "",
      purpose: "Explain a decision",
      timeLimitSeconds: 90,
      formalityLevel: "professional",
      tone: "confident",
    },
  );
  assert.equal(
    adaptive.parseLearningContext({ audience: "x".repeat(161) }),
    null,
  );
  assert.equal(adaptive.parseLearningContext({ timeLimitSeconds: 91 }), null);
  assert.deepEqual(adaptive.parseLearningContext({}), {
    audience: "",
    jobRole: "",
    purpose: "",
    timeLimitSeconds: null,
    formalityLevel: "professional",
    tone: "confident",
  });
});
test("roleplay validates bounded turns, keys, answers and retries the same saved answer only", () => {
  assert.equal(
    roleplay.validRoleplayStart({
      mode: "interview",
      scenario: "Job interview",
      maxTurns: 3,
    }),
    true,
  );
  assert.equal(
    roleplay.validRoleplayStart({
      mode: "debate",
      scenario: "Job interview",
      maxTurns: 3,
    }),
    false,
  );
  assert.equal(
    roleplay.validRoleplayStart({
      mode: "interview",
      scenario: "Job interview",
      maxTurns: 6,
    }),
    false,
  );
  assert.equal(
    roleplay.turnDisposition(
      { clientKey: "abc", answer: "Hello", status: "failed" },
      "abc",
      "Hello",
    ),
    "retry",
  );
  assert.equal(
    roleplay.turnDisposition(
      { clientKey: "abc", answer: "Hello", status: "complete" },
      "abc",
      "Hello",
    ),
    "existing",
  );
  assert.equal(
    roleplay.turnDisposition(
      { clientKey: "abc", answer: "Hello", status: "failed" },
      "abc",
      "Changed",
    ),
    "conflict",
  );
  assert.equal(
    roleplay.validTurn({ clientKey: "key", answer: "x".repeat(8001) }),
    false,
  );
});
test('roleplay provider fallback preserves context and never invents grades when unavailable',async()=>{
 const ai=await load('../artifacts/api-server/src/lib/roleplay-ai.ts',{'../ai':{},'./ai':{openaiClient:null,geminiClient:null},'./ai-models':aiModels});
 const conversation={mode:'interview',scenario:'Team lead interview',context:{audience:'Hiring panel'}};
 const history=[{prompt:'Tell me about a challenge.',answer:'I helped the team recover a delayed launch.',source:'typed'}];
 const response=await ai.roleplayFollowup(conversation,history);
 assert.match(response.followup,/delayed launch/);assert.equal(response.provider,'local fallback');
 const summary=await ai.roleplaySummary(conversation,history);
 assert.equal(summary.scores,null);assert.match(summary.limitation,/cannot assess acoustic listening/i);
});
async function routeHarness(
  generate = async () => ({
    followup: "What happened next?",
    provider: "fixture",
  }),
) {
  const rows = {
    users: [{ id: "alice" }, { id: "bob" }],
    preferences: [],
    conversations: [],
    turns: [],
  };
  const table = (name) =>
    new Proxy(
      { name },
      {
        get: (target, key) =>
          key === "name" ? name : { table: name, name: key },
      },
    );
  const tables = {
    usersTable: table("users"),
    learningPreferencesTable: table("preferences"),
    roleplayConversationsTable: table("conversations"),
    roleplayTurnsTable: table("turns"),
  };
  const eq = (column, value) => (row) => row[column.name] === value,
    and =
      (...conditions) =>
      (row) =>
        conditions.every((c) => c(row));
  let lock = Promise.resolve(),
    locks = 0;
  function query(kind, tableName, values) {
    let predicate = () => true,
      selectedTable = tableName,
      order;
    const q = {
      from(t) {
        selectedTable = t.name;
        return q;
      },
      where(p) {
        predicate = p;
        return q;
      },
      orderBy(column) {
        order = column;
        return q;
      },
      for() {
        locks++;
        return q;
      },
      limit() {
        return q;
      },
      values(v) {
        values = v;
        return q;
      },
      set(v) {
        values = v;
        return q;
      },
      onConflictDoNothing() {
        return q;
      },
      returning() {
        return q;
      },
      then(resolve, reject) {
        try {
          const list = rows[selectedTable];
          let result = list.filter(predicate);
          if (kind === "insert") {
            if (!list.some((r) => r.id === values.id)) {
              const row = {
                createdAt: new Date(),
                updatedAt: new Date(),
                status: selectedTable === "turns" ? "pending" : "active",
                ...values,
              };
              list.push(row);
              result = [row];
            }
          }
          if (kind === "update")
            result.forEach((row) => Object.assign(row, values));
          if (kind === "delete")
            rows[selectedTable] = list.filter((r) => !predicate(r));
          if (order)
            result.sort((a, b) =>
              order.direction === "desc"
                ? b[order.column.name] - a[order.column.name]
                : a[order.column.name] - b[order.column.name],
            );
          return Promise.resolve(result.map((r) => ({ ...r }))).then(
            resolve,
            reject,
          );
        } catch (error) {
          return Promise.reject(error).then(resolve, reject);
        }
      },
    };
    return q;
  }
  const db = {
    select: () => query("select"),
    insert: (t) => query("insert", t.name),
    update: (t) => query("update", t.name),
    delete: (t) => query("delete", t.name),
    transaction: async (fn) => {
      let release;
      const prior = lock;
      lock = new Promise((resolve) => {
        release = resolve;
      });
      await prior;
      try {
        return await fn(db);
      } finally {
        release();
      }
    },
  };
  const routes = {};
  const router = {
    use() {},
    get(path, handler) {
      routes[`GET ${path}`] = handler;
    },
    post(path, handler) {
      routes[`POST ${path}`] = handler;
    },
    delete(path, handler) {
      routes[`DELETE ${path}`] = handler;
    },
  };
  const roleplayVoice = await load(
    "../artifacts/api-server/src/lib/roleplay-voice.ts",
    { "./ai": { openaiClient: null } },
  );
  await load("../artifacts/api-server/src/routes/roleplay.ts", {
    express: { Router: () => router },
    "@workspace/db": { db, ...tables },
    "drizzle-orm": {
      and,
      eq,
      asc: (column) => ({ column, direction: "asc" }),
      desc: (column) => ({ column, direction: "desc" }),
    },
    "../lib/adaptive-progress": adaptive,
    "../lib/roleplay-policy": roleplay,
    "../lib/roleplay-ai": {
      openingPrompt: () => "Tell me about yourself.",
      roleplayFollowup: generate,
      roleplaySummary: async () => ({ summary: "fixture" }),
    },
    "../lib/ai": { transcribeSpeechWithFallback: async () => "transcript" },
    "../lib/ai-input": { isValidBase64Recording: () => true, MAX_ROLEPLAY_RECORDING_BYTES: 9 * 1024 * 1024 },
    "../lib/roleplay-voice": roleplayVoice,
    "../lib/roleplay-brief": {
      ROLEPLAY_AUDIO_NOTICE: "Audio is not retained.",
      projectRoleplayBrief: () => ({}),
      serializeRoleplayBriefMarkdown: () => "brief",
    },
    "../lib/roleplay-brief-pdf": {
      createRoleplayBriefPdf: async () => Buffer.from("%PDF-1.7\n%%EOF"),
    },
  });
  async function call(method, path, user = "alice", body = {}, id = "") {
    const res = {
      statusCode: 200,
      status(n) {
        this.statusCode = n;
        return this;
      },
      json(value) {
        this.body = value;
        return this;
      },
    };
    await routes[`${method} ${path}`](
      { user: { id: user }, isAuthenticated: () => true, body, params: { id } },
      res,
    );
    return res;
  }
  return { rows, call, locks: () => locks };
}
test("saved roleplay is owner scoped and retries never duplicate a completed turn", async () => {
  let generations = 0;
  const h = await routeHarness(async () => {
    generations++;
    return { followup: "Describe the result.", provider: "fixture" };
  });
  const start = await h.call("POST", "/roleplay", "alice", {
    mode: "interview",
    scenario: "A developer interview",
    maxTurns: 3,
    clientKey: "start",
  });
  assert.equal(start.statusCode, 201);
  const id = start.body.id;
  await h.call("POST", "/roleplay", "alice", {
    mode: "interview",
    scenario: "A developer interview",
    maxTurns: 3,
    clientKey: "start",
  });
  assert.equal(h.rows.conversations.length, 1);
  assert.equal(
    (await h.call("GET", "/roleplay/:id", "bob", {}, id)).statusCode,
    404,
  );
  const turn = {
    clientKey: "first",
    answer: "I delivered a useful project.",
    source: "typed",
  };
  assert.equal(
    (await h.call("POST", "/roleplay/:id/turns", "alice", turn, id)).statusCode,
    200,
  );
  assert.equal(
    (await h.call("POST", "/roleplay/:id/turns", "alice", turn, id)).statusCode,
    200,
  );
  assert.equal(generations, 1);
  assert.equal(h.rows.turns.length, 1);
  assert.equal(
    (
      await h.call(
        "POST",
        "/roleplay/:id/turns",
        "alice",
        { ...turn, answer: "Different answer" },
        id,
      )
    ).statusCode,
    409,
  );
  assert.equal(
    (await h.call("POST", "/roleplay/:id/finish", "alice", {}, id)).statusCode,
    409,
  );
  assert.ok(h.locks() >= 4);
});
test("one outstanding response blocks another turn and deletion prevents in-flight resurrection", async () => {
  let release;
  const wait = new Promise((resolve) => {
    release = resolve;
  });
  const h = await routeHarness(async () => {
    await wait;
    return { followup: "next", provider: "fixture" };
  });
  const created = await h.call("POST", "/roleplay", "alice", {
    mode: "conversation",
    scenario: "Meet a colleague",
    maxTurns: 3,
  });
  const id = created.body.id;
  const first = h.call(
    "POST",
    "/roleplay/:id/turns",
    "alice",
    { clientKey: "one", answer: "Hello there." },
    id,
  );
  await new Promise((resolve) => setTimeout(resolve, 5));
  const duplicate = await h.call(
    "POST",
    "/roleplay/:id/turns",
    "alice",
    { clientKey: "one", answer: "Hello there." },
    id,
  );
  assert.equal(duplicate.statusCode, 202);
  assert.equal(
    (
      await h.call(
        "POST",
        "/roleplay/:id/turns",
        "alice",
        { clientKey: "two", answer: "Another answer." },
        id,
      )
    ).statusCode,
    409,
  );
  await h.call("DELETE", "/roleplay/:id", "alice", {}, id);
  h.rows.turns = [];
  release();
  assert.equal((await first).statusCode, 404);
  assert.equal(h.rows.conversations.length, 0);
  assert.equal(h.rows.turns.length, 0);
});
