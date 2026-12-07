import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { test } from "node:test";
import { inflateSync } from "node:zlib";

const requireApi = createRequire(
  new URL("../artifacts/api-server/package.json", import.meta.url),
);
const { transform } = requireApi("esbuild");

async function load(relative, mocks = {}, globals = {}) {
  const source = await readFile(new URL(relative, import.meta.url), "utf8");
  const { code } = await transform(source, {
    loader: relative.endsWith(".tsx") ? "tsx" : "ts",
    format: "cjs",
    jsx: "automatic",
    define: { "import.meta.env.BASE_URL": '"/"' },
  });
  const module = { exports: {} };
  const localRequire = createRequire(new URL(relative, import.meta.url));
  const context = {
    module,
    exports: module.exports,
    require: (name) => (name in mocks ? mocks[name] : localRequire(name)),
    ...globals,
  };
  new Function(...Object.keys(context), code)(...Object.values(context));
  return module.exports;
}

const briefModule = await load(
  "../artifacts/api-server/src/lib/roleplay-brief.ts",
);
const pdfModule = await load(
  "../artifacts/api-server/src/lib/roleplay-brief-pdf.ts",
  { "./roleplay-brief": briefModule },
);

const maliciousScenario = [
  "SCENARIO_MARKER",
  "---",
  "title: ATTACK_FRONT_MATTER",
  "<script>ATTACK_HTML</script>",
  "[ATTACK_LINK](https://attacker.invalid/collect)",
  "````ATTACK_FENCE````",
  "~~~~ATTACK_TILDE~~~~",
  "direction\u202EATTACK_BIDI",
].join("\n");

function fixtureConversation(overrides = {}) {
  return {
    id: "CONVERSATION_ID_SECRET",
    userId: "OWNER_SECRET",
    scenario: maliciousScenario,
    mode: "interview",
    status: "finished",
    openingPrompt: "UNUSED_OPENING_SECRET",
    context: {
      audience: "Hiring panel",
      jobRole: "Engineer",
      purpose: "Explain a project",
      timeLimitSeconds: 120,
      account: "CONTEXT_ACCOUNT_SECRET",
    },
    summary: {
      summary: "SUMMARY_MARKER",
      scores: { relevance: 91, structure: 82, responsiveness: 73 },
      strengths: ["STRENGTH_MARKER"],
      improvements: ["IMPROVEMENT_MARKER"],
      limitation: "LIMITATION_MARKER",
      provider: "SUMMARY_PROVIDER_SECRET",
    },
    createdAt: new Date("2026-11-01T10:00:00.000Z"),
    updatedAt: new Date("2026-11-02T11:12:13.000Z"),
    audio: "CONVERSATION_AUDIO_SECRET",
    ...overrides,
  };
}

function fixtureTurns(conversationId = "finished") {
  return [
    {
      id: "TURN_ID_2_SECRET",
      conversationId,
      turnNumber: 2,
      clientKey: "CLIENT_KEY_2_SECRET",
      generationKey: "GENERATION_KEY_2_SECRET",
      prompt: "PROMPT_TWO_MARKER",
      answer: "ANSWER_TWO_MARKER",
      source: "recorded",
      status: "complete",
      followup: "UNPRESENTED_FINAL_FOLLOWUP_SECRET",
      provider: "TURN_PROVIDER_2_SECRET",
      responseLatencyMs: null,
      latencyOrigin: null,
      audioBase64: "TURN_AUDIO_2_SECRET",
    },
    {
      id: "TURN_ID_1_SECRET",
      conversationId,
      turnNumber: 1,
      clientKey: "CLIENT_KEY_1_SECRET",
      generationKey: "GENERATION_KEY_1_SECRET",
      prompt: "PROMPT_ONE_MARKER",
      answer: "ANSWER_ONE_MARKER",
      source: "typed",
      status: "complete",
      followup: "PROMPT_TWO_MARKER",
      provider: "TURN_PROVIDER_1_SECRET",
      responseLatencyMs: 1_500,
      latencyOrigin: "speech_end",
      voiceBlob: "TURN_VOICE_1_SECRET",
    },
  ];
}

function markdownOutsideFences(markdown) {
  let fence = null;
  const outside = [];
  for (const line of markdown.split("\n")) {
    if (fence) {
      let run = 0;
      while (line[run] === fence.character) run += 1;
      if (run >= fence.length && !line.slice(run).trim()) fence = null;
      continue;
    }
    const opening = line.match(/^(`{3,}|~{3,})text$/);
    if (opening) {
      fence = { character: opening[1][0], length: opening[1].length };
      continue;
    }
    outside.push(line);
  }
  assert.equal(fence, null, "every generated code fence must be closed");
  return outside.join("\n");
}

function inspectPdf(buffer) {
  const raw = buffer.toString("latin1");
  const pageCount = (raw.match(/\/Type \/Page\b/g) || []).length;
  const text = [];
  for (const match of raw.matchAll(
    /<<(.*?)>>\s*stream\r?\n([\s\S]*?)\r?\nendstream/gs,
  )) {
    let stream = Buffer.from(match[2], "latin1");
    if (match[1].includes("/FlateDecode")) stream = inflateSync(stream);
    for (const item of stream.toString("latin1").matchAll(/<([a-f\d]+)>/gi))
      text.push(Buffer.from(item[1], "hex").toString("latin1"));
  }
  return { raw, pageCount, text: text.join("") };
}

test("Roleplay brief projection is ordered, explicit, bounded, and handles null timing and scores", () => {
  const projected = briefModule.projectRoleplayBrief(
    fixtureConversation(),
    fixtureTurns(),
  );
  assert.deepEqual(Object.keys(projected), [
    "scenario",
    "mode",
    "savedAt",
    "context",
    "turns",
    "finalSummary",
    "notice",
  ]);
  assert.deepEqual(Object.keys(projected.context), [
    "audience",
    "jobRole",
    "purpose",
    "timeLimitSeconds",
  ]);
  assert.deepEqual(Object.keys(projected.turns[0]), [
    "prompt",
    "learnerAnswer",
    "sourceLabel",
    "responseLatencyMs",
    "latencyOrigin",
  ]);
  assert.deepEqual(
    projected.turns.map((turn) => turn.prompt),
    ["PROMPT_ONE_MARKER", "PROMPT_TWO_MARKER"],
  );
  assert.equal(projected.turns[0].sourceLabel, "Typed reply");
  assert.equal(projected.turns[0].responseLatencyMs, 1_500);
  assert.equal(projected.turns[0].latencyOrigin, "speech_end");
  assert.equal(projected.turns[1].sourceLabel, "Recorded reply transcript");
  assert.equal(projected.turns[1].responseLatencyMs, null);
  assert.equal(projected.turns[1].latencyOrigin, null);
  assert.deepEqual(projected.finalSummary.scores, {
    relevance: 91,
    structure: 82,
    responsiveness: 73,
  });
  assert.equal(projected.savedAt, "2026-11-02T11:12:13.000Z");
  assert.equal(projected.notice, briefModule.ROLEPLAY_AUDIO_NOTICE);
  assert.equal(projected.scenario.includes("\u202e"), false);

  const serializedProjection = JSON.stringify(projected);
  for (const forbidden of [
    "OWNER_SECRET",
    "CONVERSATION_ID_SECRET",
    "CLIENT_KEY",
    "GENERATION_KEY",
    "PROVIDER_SECRET",
    "UNPRESENTED_FINAL_FOLLOWUP_SECRET",
    "AUDIO_SECRET",
    "VOICE_1_SECRET",
    "CONTEXT_ACCOUNT_SECRET",
    "UNUSED_OPENING_SECRET",
  ])
    assert.equal(
      serializedProjection.includes(forbidden),
      false,
      `${forbidden} must not enter the export projection`,
    );

  const unavailable = briefModule.projectRoleplayBrief(
    fixtureConversation({
      summary: {
        summary: "No scoring was available.",
        scores: null,
        strengths: [],
        improvements: [],
        limitation: "Text only.",
      },
    }),
    [
      {
        turnNumber: 1,
        prompt: "Prompt",
        answer: "Answer",
        source: "typed",
        responseLatencyMs: 200,
        latencyOrigin: null,
      },
    ],
  );
  assert.equal(unavailable.finalSummary.scores, null);
  assert.equal(unavailable.turns[0].responseLatencyMs, null);
  assert.equal(unavailable.turns[0].latencyOrigin, null);
  const markdown = briefModule.serializeRoleplayBriefMarkdown(unavailable);
  assert.match(markdown, /Scores unavailable\./);
  assert.match(markdown, /Response latency:\*\* Unavailable/);

  const bounded = briefModule.projectRoleplayBrief(
    fixtureConversation(),
    Array.from({ length: 20 }, (_, index) => ({
      turnNumber: index + 1,
      prompt: "p".repeat(100_000),
      answer: "a".repeat(100_000),
      source: "typed",
      responseLatencyMs: null,
      latencyOrigin: null,
    })),
  );
  assert.equal(bounded.turns.length, 5);
  assert.ok(Buffer.byteLength(bounded.turns[0].prompt) <= 4_000);
  assert.ok(Buffer.byteLength(bounded.turns[0].learnerAnswer) <= 8_000);
  assert.ok(
    Buffer.byteLength(
      briefModule.serializeRoleplayBriefMarkdown(bounded),
      "utf8",
    ) <= briefModule.MAX_ROLEPLAY_BRIEF_MARKDOWN_BYTES,
  );
});

test("Markdown keeps malicious text inert with adaptive fences and includes the fixed audio notice", () => {
  const projected = briefModule.projectRoleplayBrief(
    fixtureConversation(),
    fixtureTurns(),
  );
  const markdown = briefModule.serializeRoleplayBriefMarkdown(projected);
  assert.ok(markdown.startsWith("# SpeakUp Roleplay Brief\n"));
  assert.equal(markdown.startsWith("---"), false);
  assert.ok(markdown.includes("ATTACK_HTML"), "content should not be dropped");
  assert.ok(markdown.includes("ATTACK_LINK"), "content should not be dropped");
  assert.equal(/[\u202a-\u202e\u2066-\u2069]/u.test(markdown), false);
  const outside = markdownOutsideFences(markdown);
  for (const active of [
    "ATTACK_FRONT_MATTER",
    "ATTACK_HTML",
    "ATTACK_LINK",
    "attacker.invalid",
    "ATTACK_FENCE",
    "ATTACK_TILDE",
  ])
    assert.equal(
      outside.includes(active),
      false,
      `${active} must remain inside a code fence`,
    );
  assert.ok(markdown.includes(briefModule.ROLEPLAY_AUDIO_NOTICE));
  assert.ok(
    markdown.indexOf("PROMPT_ONE_MARKER") <
      markdown.indexOf("PROMPT_TWO_MARKER"),
  );
  for (const forbidden of [
    "SUMMARY_PROVIDER_SECRET",
    "TURN_PROVIDER",
    "UNPRESENTED_FINAL_FOLLOWUP_SECRET",
    "CLIENT_KEY",
    "TURN_AUDIO",
    "TURN_VOICE",
  ])
    assert.equal(markdown.includes(forbidden), false);
});

test("Roleplay PDF uses A4 pages, fixed metadata, text-only markers, and pagination", async () => {
  const previousFont = process.env.REPORT_FONT_PATH;
  delete process.env.REPORT_FONT_PATH;
  try {
    const turns = Array.from({ length: 5 }, (_, index) => ({
      turnNumber: index + 1,
      prompt: `PDF_PROMPT_${index + 1}_MARKER`,
      answer: `${`PDF_ANSWER_${index + 1}_MARKER `.repeat(150)} PDF_ANSWER_${index + 1}_END`,
      source: index === 1 ? "recorded" : "typed",
      responseLatencyMs: index === 0 ? 1_500 : null,
      latencyOrigin: index === 0 ? "speech_end" : null,
      provider: "PDF_PROVIDER_SECRET",
      audio: "PDF_AUDIO_SECRET",
      followup: "PDF_UNPRESENTED_FOLLOWUP_SECRET",
    }));
    const projected = briefModule.projectRoleplayBrief(
      fixtureConversation({ scenario: "PDF_SCENARIO_MARKER" }),
      turns,
    );
    const pdf = await pdfModule.createRoleplayBriefPdf(projected);
    assert.ok(Buffer.isBuffer(pdf));
    assert.match(pdf.toString("latin1", 0, 16), /^%PDF-1\./);
    assert.match(pdf.toString("latin1"), /%%EOF\s*$/);
    const inspected = inspectPdf(pdf);
    assert.match(inspected.raw, /\/MediaBox \[0 0 595\.28 841\.89\]/);
    assert.ok(inspected.pageCount > 1, "long briefs must paginate");
    for (const marker of [
      "PDF_SCENARIO_MARKER",
      "PDF_PROMPT_1_MARKER",
      "PDF_ANSWER_5_END",
      "SUMMARY_MARKER",
      "STRENGTH_MARKER",
      "IMPROVEMENT_MARKER",
      "LIMITATION_MARKER",
      briefModule.ROLEPLAY_AUDIO_NOTICE,
      `Page ${inspected.pageCount} of ${inspected.pageCount}`,
    ])
      assert.ok(
        inspected.text.includes(marker),
        `missing PDF marker: ${marker}`,
      );
    for (const forbidden of [
      "OWNER_SECRET",
      "SUMMARY_PROVIDER_SECRET",
      "PDF_PROVIDER_SECRET",
      "PDF_AUDIO_SECRET",
      "PDF_UNPRESENTED_FOLLOWUP_SECRET",
    ])
      assert.equal(inspected.text.includes(forbidden), false);

    const infoReference = inspected.raw.match(/\/Info (\d+) 0 R/);
    assert.ok(infoReference, "PDF must have a metadata object");
    const infoObject = inspected.raw.match(
      new RegExp(`${infoReference[1]} 0 obj([\\s\\S]*?)endobj`),
    )?.[1];
    assert.ok(infoObject);
    const metadataObjects = [
      infoObject,
      ...[
        ...infoObject.matchAll(
          /\/(?:Title|Author|Subject|Creator|Producer|CreationDate|ModDate) (\d+) 0 R/g,
        ),
      ].map(
        (match) =>
          inspected.raw.match(
            new RegExp(`${match[1]} 0 obj([\\s\\S]*?)endobj`),
          )?.[1] ?? "",
      ),
    ].join("\n");
    assert.ok(metadataObjects.includes("SpeakUp Roleplay Brief"));
    assert.equal(metadataObjects.includes("PDF_SCENARIO_MARKER"), false);
    assert.equal(metadataObjects.includes("OWNER_SECRET"), false);
  } finally {
    if (previousFont === undefined) delete process.env.REPORT_FONT_PATH;
    else process.env.REPORT_FONT_PATH = previousFont;
  }
});

const table = (name) =>
  new Proxy(
    { name },
    {
      get(target, key) {
        if (key === "name") return target.name;
        if (typeof key !== "string") return Reflect.get(target, key);
        return { table: target.name, name: key };
      },
    },
  );

async function routeFixture() {
  const tables = {
    usersTable: table("users"),
    learningPreferencesTable: table("preferences"),
    roleplayConversationsTable: table("conversations"),
    roleplayTurnsTable: table("turns"),
    userAchievementsTable: table("achievements"),
    userStatsTable: table("stats"),
  };
  const rows = {
    users: [{ id: "alice" }, { id: "bob" }],
    preferences: [],
    conversations: [
      { ...fixtureConversation(), id: "finished", userId: "alice" },
      {
        ...fixtureConversation({ scenario: "Other owner" }),
        id: "other-finished",
        userId: "bob",
      },
      {
        ...fixtureConversation({ status: "active", summary: null }),
        id: "active",
        userId: "alice",
      },
      {
        ...fixtureConversation({ summary: null }),
        id: "summary-missing",
        userId: "alice",
      },
    ],
    turns: [
      ...fixtureTurns("finished"),
      ...fixtureTurns("other-finished").map((turn) => ({
        ...turn,
        prompt: `OTHER_${turn.prompt}`,
      })),
    ],
    achievements: [],
    stats: [],
  };
  let turnReads = 0;
  const value = (item) => (item instanceof Date ? item.getTime() : item);
  const eq = (column, expected) => (row) =>
    value(row[column.name]) === value(expected);
  const and =
    (...predicates) =>
    (row) =>
      predicates.every((predicate) => predicate(row));
  const order = (direction) => (column) => ({ column, direction });
  function query(selection) {
    let tableName;
    let predicate = () => true;
    let orders = [];
    let maximum = Infinity;
    const chain = {
      from(selectedTable) {
        tableName = selectedTable.name;
        return chain;
      },
      where(nextPredicate) {
        predicate = nextPredicate;
        return chain;
      },
      orderBy(...nextOrders) {
        orders = nextOrders;
        return chain;
      },
      limit(nextMaximum) {
        maximum = nextMaximum;
        return chain;
      },
      for() {
        return chain;
      },
      then(resolve, reject) {
        try {
          if (tableName === "turns") turnReads += 1;
          let result = (rows[tableName] ?? []).filter(predicate);
          if (orders.length)
            result = [...result].sort((left, right) => {
              for (const item of orders) {
                const leftValue = value(left[item.column.name]);
                const rightValue = value(right[item.column.name]);
                if (leftValue === rightValue) continue;
                const compared = leftValue < rightValue ? -1 : 1;
                return item.direction === "desc" ? -compared : compared;
              }
              return 0;
            });
          result = result.slice(0, maximum);
          if (selection)
            result = result.map((row) =>
              Object.fromEntries(
                Object.entries(selection).map(([key, column]) => [
                  key,
                  row[column.name],
                ]),
              ),
            );
          return Promise.resolve(result.map((row) => ({ ...row }))).then(
            resolve,
            reject,
          );
        } catch (error) {
          return Promise.reject(error).then(resolve, reject);
        }
      },
    };
    return chain;
  }
  const db = {
    select: (selection) => query(selection),
    insert() {
      throw new Error("No writes are allowed during export tests.");
    },
    update() {
      throw new Error("No writes are allowed during export tests.");
    },
    delete() {
      throw new Error("No writes are allowed during export tests.");
    },
    transaction() {
      throw new Error("No transactions are allowed during export tests.");
    },
  };
  let providerCalls = 0;
  const providerCall = async () => {
    providerCalls += 1;
    throw new Error("Export must not call a provider.");
  };
  const express = requireApi("express");
  const route = await load("../artifacts/api-server/src/routes/roleplay.ts", {
    express,
    "@workspace/db": { db, ...tables },
    "drizzle-orm": { and, eq, asc: order("asc"), desc: order("desc") },
    "../lib/adaptive-progress": { parseLearningContext: () => ({}) },
    "../lib/roleplay-policy": {
      validRoleplayStart: () => true,
      validTurn: () => true,
      turnDisposition: () => "existing",
      normalizeResponseTiming: () => ({}),
    },
    "../lib/roleplay-ai": {
      openingPrompt: providerCall,
      roleplayFollowup: providerCall,
      roleplaySummary: providerCall,
    },
    "../lib/ai": { transcribeSpeechWithFallback: providerCall },
    "../lib/ai-input": {
      isValidBase64Recording: () => true,
      MAX_ROLEPLAY_RECORDING_BYTES: 1,
    },
    "../lib/roleplay-voice": {
      deriveActiveRoleplayPrompt: () => null,
      getRoleplayVoiceSettings: () => ({
        savedProvider: "browser",
        effectiveProvider: "browser",
        availableProviders: ["browser"],
      }),
      parseRoleplaySpeechRequest: () => null,
      RoleplayVoiceError: class RoleplayVoiceError extends Error {},
      synthesizeRoleplaySpeech: providerCall,
    },
    "../lib/roleplay-brief": briefModule,
    "../lib/roleplay-brief-pdf": pdfModule,
  });
  function app(userId) {
    const application = express();
    application.use((req, _res, next) => {
      req.isAuthenticated = () => Boolean(userId);
      req.user = userId ? { id: userId } : undefined;
      next();
    });
    application.use("/api", route.default);
    return application;
  }
  return {
    app,
    providerCalls: () => providerCalls,
    turnReads: () => turnReads,
  };
}

async function serve(app, run) {
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  try {
    return await run(`http://127.0.0.1:${server.address().port}`);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

function assertHardened(response) {
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  assert.equal(response.headers.get("pragma"), "no-cache");
  assert.equal(response.headers.get("x-content-type-options"), "nosniff");
  assert.equal(response.headers.get("referrer-policy"), "no-referrer");
  assert.equal(
    response.headers.get("cross-origin-resource-policy"),
    "same-origin",
  );
  assert.equal(
    response.headers.get("content-security-policy"),
    "sandbox; default-src 'none'",
  );
}

test("Roleplay brief routes authenticate, owner-scope before turn reads, reject unfinished exports, and never call AI", async () => {
  const fixture = await routeFixture();
  await serve(fixture.app(undefined), async (base) => {
    const response = await fetch(`${base}/api/roleplay/finished/brief.md`);
    assert.equal(response.status, 401);
    assertHardened(response);
  });

  await serve(fixture.app("alice"), async (base) => {
    const initialReads = fixture.turnReads();
    for (const id of ["other-finished", "absent"]) {
      const response = await fetch(`${base}/api/roleplay/${id}/brief.md`);
      assert.equal(response.status, 404);
      assertHardened(response);
      assert.equal(fixture.turnReads(), initialReads);
    }
    for (const id of ["active", "summary-missing"]) {
      const response = await fetch(`${base}/api/roleplay/${id}/brief.md`);
      assert.equal(response.status, 409);
      assertHardened(response);
      assert.equal(fixture.turnReads(), initialReads);
    }

    const markdownResponse = await fetch(
      `${base}/api/roleplay/finished/brief.md`,
    );
    assert.equal(markdownResponse.status, 200);
    assertHardened(markdownResponse);
    assert.equal(
      markdownResponse.headers.get("content-type"),
      "text/markdown; charset=utf-8",
    );
    assert.equal(
      markdownResponse.headers.get("content-disposition"),
      'attachment; filename="speakup-roleplay-brief.md"',
    );
    const markdown = await markdownResponse.text();
    assert.ok(
      markdown.indexOf("PROMPT_ONE_MARKER") <
        markdown.indexOf("PROMPT_TWO_MARKER"),
    );
    assert.ok(markdown.includes(briefModule.ROLEPLAY_AUDIO_NOTICE));
    for (const forbidden of [
      "OWNER_SECRET",
      "CLIENT_KEY",
      "GENERATION_KEY",
      "PROVIDER_SECRET",
      "UNPRESENTED_FINAL_FOLLOWUP_SECRET",
      "AUDIO_SECRET",
      "VOICE_1_SECRET",
    ])
      assert.equal(markdown.includes(forbidden), false);

    const pdfResponse = await fetch(`${base}/api/roleplay/finished/brief.pdf`);
    assert.equal(pdfResponse.status, 200);
    assertHardened(pdfResponse);
    assert.equal(pdfResponse.headers.get("content-type"), "application/pdf");
    assert.equal(
      pdfResponse.headers.get("content-disposition"),
      'attachment; filename="speakup-roleplay-brief.pdf"',
    );
    const pdf = Buffer.from(await pdfResponse.arrayBuffer());
    assert.match(pdf.toString("latin1", 0, 16), /^%PDF-1\./);
    assert.match(pdf.toString("latin1"), /%%EOF\s*$/);
    assert.ok(inspectPdf(pdf).text.includes(briefModule.ROLEPLAY_AUDIO_NOTICE));

    const snapshotResponse = await fetch(`${base}/api/roleplay/finished`);
    assert.equal(snapshotResponse.status, 200);
    assert.equal(
      snapshotResponse.headers.get("cache-control"),
      "private, no-store",
    );
  });
  assert.equal(fixture.providerCalls(), 0);
});

function walk(node, predicate) {
  if (!node || typeof node !== "object") return [];
  const children = Array.isArray(node) ? node : [node.props?.children];
  return [
    ...(!Array.isArray(node) && predicate(node) ? [node] : []),
    ...children.flatMap((child) => walk(child, predicate)),
  ];
}

function text(node) {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (!node || typeof node !== "object") return "";
  const children = Array.isArray(node) ? node : [node.props?.children];
  return children.map(text).join("");
}

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

const flush = () => new Promise((resolve) => setImmediate(resolve));

async function frontendFixture(fetchImpl) {
  const states = [];
  const refs = [];
  const effects = [];
  let stateIndex = 0;
  let refIndex = 0;
  let effectIndex = 0;
  let disposed = false;
  let updatesAfterCleanup = 0;
  const created = [];
  const revoked = [];
  const links = [];
  const timers = [];
  const React = {
    useState(initial) {
      const slot = stateIndex++;
      if (!(slot in states))
        states[slot] = typeof initial === "function" ? initial() : initial;
      return [
        states[slot],
        (next) => {
          if (disposed) updatesAfterCleanup += 1;
          states[slot] = typeof next === "function" ? next(states[slot]) : next;
        },
      ];
    },
    useRef(initial) {
      const slot = refIndex++;
      if (!(slot in refs)) refs[slot] = { current: initial };
      return refs[slot];
    },
    useEffect(callback, dependencies) {
      const slot = effectIndex++;
      const previous = effects[slot];
      const changed =
        !previous ||
        dependencies.some(
          (value, index) => value !== previous.dependencies[index],
        );
      if (changed) {
        previous?.cleanup?.();
        effects[slot] = { dependencies, cleanup: callback() };
      }
    },
  };
  const URL = {
    createObjectURL(blob) {
      created.push(blob);
      return `blob:roleplay-${created.length}`;
    },
    revokeObjectURL(url) {
      revoked.push(url);
    },
  };
  const document = {
    createElement(type) {
      assert.equal(type, "a");
      return {
        href: "",
        download: "",
        hidden: false,
        clicked: false,
        removed: false,
        click() {
          this.clicked = true;
        },
        remove() {
          this.removed = true;
        },
      };
    },
    body: {
      append(link) {
        links.push(link);
      },
    },
  };
  const window = {
    setTimeout(callback) {
      timers.push(callback);
      return timers.length;
    },
  };
  const jsx = (type, props) => ({ type, props: props ?? {} });
  const component = await load(
    "../artifacts/speakup/src/components/RoleplayBriefExports.tsx",
    {
      react: React,
      "react/jsx-runtime": { jsx, jsxs: jsx },
      "@/components/ui/button": { Button: "Button" },
    },
    { fetch: fetchImpl, URL, document, window, AbortController, Blob },
  );
  return {
    Component: component.default,
    created,
    links,
    revoked,
    render() {
      stateIndex = 0;
      refIndex = 0;
      effectIndex = 0;
      return component.default({ conversationId: "conversation/id" });
    },
    runTimers() {
      timers.splice(0).forEach((callback) => callback());
    },
    cleanup() {
      disposed = true;
      effects.forEach((effect) => effect.cleanup?.());
    },
    get updatesAfterCleanup() {
      return updatesAfterCleanup;
    },
  };
}

function exportResponse(format, body, overrides = {}) {
  const mime = format === "pdf" ? "application/pdf" : "text/markdown";
  const blob = new Blob([body], { type: overrides.blobType ?? mime });
  const headers = {
    "content-type": overrides.contentType ?? mime,
    "content-length": String(overrides.contentLength ?? blob.size),
  };
  return {
    ok: overrides.ok ?? true,
    headers: {
      get(name) {
        return headers[name.toLowerCase()] ?? null;
      },
    },
    blob: async () => blob,
    json: async () => ({ error: overrides.error }),
  };
}

function button(root, label) {
  return walk(
    root,
    (node) => node.type === "Button" && text(node) === label,
  )[0];
}

test("Roleplay brief controls serialize authenticated downloads and clean up fixed-filename object URLs", async () => {
  const first = deferred();
  const requests = [];
  const fixture = await frontendFixture((url, options) => {
    requests.push({ url, options });
    if (requests.length === 1) return first.promise;
    return Promise.resolve(
      exportResponse("markdown", "# SpeakUp Roleplay Brief\n"),
    );
  });
  let root = fixture.render();
  assert.ok(text(root).includes("Export Roleplay Brief"));
  assert.ok(text(root).includes("Audio is not included"));
  const pdf = button(root, "Download PDF");
  pdf.props.onClick();
  pdf.props.onClick();
  button(root, "Download Markdown").props.onClick();
  assert.equal(requests.length, 1, "only one export may run at a time");
  assert.equal(requests[0].url, "/api/roleplay/conversation%2Fid/brief.pdf");
  assert.equal(requests[0].options.credentials, "include");
  assert.equal(requests[0].options.cache, "no-store");
  assert.equal(requests[0].options.headers.Accept, "application/pdf");
  root = fixture.render();
  assert.ok(
    walk(root, (node) => node.type === "Button").every(
      (node) => node.props.disabled,
    ),
  );
  assert.equal(walk(root, (node) => node.props?.role === "status").length, 1);

  first.resolve(exportResponse("pdf", "%PDF-1.7\n%%EOF"));
  await flush();
  await flush();
  root = fixture.render();
  assert.equal(fixture.created.length, 1);
  assert.equal(fixture.links[0].download, "speakup-roleplay-brief.pdf");
  assert.equal(fixture.links[0].clicked, true);
  assert.equal(fixture.links[0].removed, true);
  assert.ok(text(root).includes("PDF Roleplay brief downloaded"));
  assert.deepEqual(fixture.revoked, []);
  fixture.runTimers();
  assert.deepEqual(fixture.revoked, ["blob:roleplay-1"]);

  button(root, "Download Markdown").props.onClick();
  await flush();
  await flush();
  root = fixture.render();
  assert.equal(requests.length, 2);
  assert.equal(requests[1].url, "/api/roleplay/conversation%2Fid/brief.md");
  assert.equal(requests[1].options.headers.Accept, "text/markdown");
  assert.equal(fixture.links[1].download, "speakup-roleplay-brief.md");
  fixture.cleanup();
  assert.deepEqual(fixture.revoked, ["blob:roleplay-1", "blob:roleplay-2"]);
  fixture.runTimers();
  assert.deepEqual(fixture.revoked, ["blob:roleplay-1", "blob:roleplay-2"]);
});

test("Roleplay brief controls reject invalid MIME and oversized responses", async () => {
  for (const response of [
    exportResponse("pdf", "%PDF-1.7", { contentType: "text/html" }),
    exportResponse("pdf", "%PDF-1.7", { contentLength: 20 * 1024 * 1024 }),
  ]) {
    const fixture = await frontendFixture(async () => response);
    button(fixture.render(), "Download PDF").props.onClick();
    await flush();
    await flush();
    const root = fixture.render();
    assert.equal(fixture.created.length, 0);
    assert.equal(walk(root, (node) => node.props?.role === "alert").length, 1);
    fixture.cleanup();
  }
});

test("Roleplay brief controls abort on unmount without creating URLs or late state updates", async () => {
  const pending = deferred();
  let signal;
  const fixture = await frontendFixture((_url, options) => {
    signal = options.signal;
    return pending.promise;
  });
  button(fixture.render(), "Download PDF").props.onClick();
  fixture.cleanup();
  assert.equal(signal.aborted, true);
  pending.resolve(exportResponse("pdf", "%PDF-1.7\n%%EOF"));
  await flush();
  await flush();
  assert.equal(fixture.created.length, 0);
  assert.equal(fixture.updatesAfterCleanup, 0);
});
