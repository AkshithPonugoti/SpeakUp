import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { test } from "node:test";

const require = createRequire(
  new URL("../artifacts/api-server/package.json", import.meta.url),
);

async function compile(file, loader, mocks) {
  const source = await readFile(new URL(file, import.meta.url), "utf8");
  const { code } = await require("esbuild").transform(source, {
    loader,
    format: "cjs",
    jsx: "automatic",
    define: { "import.meta.env.BASE_URL": '"/"' },
  });
  const mod = { exports: {} };
  new Function("module", "exports", "require", code)(mod, mod.exports, (id) =>
    id in mocks ? mocks[id] : require(id),
  );
  return mod.exports;
}

async function speechSynthesisHarness({ available = true } = {}) {
  let stateIndex = 0;
  let effectIndex = 0;
  let currentUtterance;
  let speakRequests = 0;
  let cancellations = 0;
  const states = [];
  const effects = [];
  const react = {
    useState(initial) {
      const slot = stateIndex++;
      if (!(slot in states))
        states[slot] = typeof initial === "function" ? initial() : initial;
      return [
        states[slot],
        (next) => {
          states[slot] = typeof next === "function" ? next(states[slot]) : next;
        },
      ];
    },
    useRef(initial) {
      const slot = stateIndex++;
      return (states[slot] ??= { current: initial });
    },
    useCallback(callback) {
      return callback;
    },
    useEffect(callback, dependencies) {
      const slot = effectIndex++;
      const previous = effects[slot];
      if (
        !previous ||
        dependencies.some(
          (dependency, index) =>
            !Object.is(dependency, previous.dependencies[index]),
        )
      ) {
        previous?.cleanup?.();
        effects[slot] = { dependencies, cleanup: callback() };
      }
    },
  };
  class Utterance {
    constructor(text) {
      this.text = text;
    }
  }
  const synthesis = {
    speak(utterance) {
      speakRequests++;
      currentUtterance = utterance;
    },
    cancel() {
      cancellations++;
    },
  };
  const source = await readFile(
    new URL(
      "../artifacts/speakup/src/hooks/use-speech-synthesis.ts",
      import.meta.url,
    ),
    "utf8",
  );
  const { code } = await require("esbuild").transform(source, {
    loader: "ts",
    format: "cjs",
  });
  const mod = { exports: {} };
  new Function(
    "module",
    "exports",
    "require",
    "window",
    "SpeechSynthesisUtterance",
    code,
  )(
    mod,
    mod.exports,
    (name) => {
      if (name === "react") return react;
      throw Error(name);
    },
    available ? { speechSynthesis: synthesis } : {},
    available ? Utterance : undefined,
  );
  function render() {
    stateIndex = 0;
    effectIndex = 0;
    return mod.exports.useSpeechSynthesis();
  }
  return {
    render,
    end() {
      currentUtterance?.onend?.();
    },
    unmount() {
      effects.forEach((effect) => effect.cleanup?.());
    },
    counts: () => ({ speakRequests, cancellations }),
  };
}

test("native speech synthesis is optional and cancels safely on unmount", async () => {
  const unavailable = await speechSynthesisHarness({ available: false });
  const unsupported = unavailable.render();
  assert.equal(unsupported.supported, false);
  assert.equal(unsupported.speak("Prompt"), false);
  unsupported.cancel();
  unavailable.unmount();

  const available = await speechSynthesisHarness();
  let speech = available.render();
  let ended = 0;
  assert.equal(speech.supported, true);
  assert.equal(
    speech.speak("Prompt", () => ended++),
    true,
  );
  speech = available.render();
  assert.equal(speech.speaking, true);
  available.end();
  speech = available.render();
  assert.equal(speech.speaking, false);
  assert.equal(ended, 1);
  assert.equal(
    speech.speak("Another prompt", () => ended++),
    true,
  );
  available.unmount();
  available.end();
  assert.equal(ended, 1);
  assert.deepEqual(available.counts(), { speakRequests: 2, cancellations: 3 });
});

function backendRows() {
  const date = (day) => new Date(`2026-10-${day}T12:00:00.000Z`);
  return {
    users: [{ id: "alice" }, { id: "bob" }],
    preferences: [],
    conversations: [
      {
        id: "alice-tie-z",
        userId: "alice",
        mode: "interview",
        scenario: "Newest Z",
        maxTurns: 3,
        status: "active",
        openingPrompt: "Start Z",
        updatedAt: date("04"),
        createdAt: date("01"),
      },
      {
        id: "alice-tie-a",
        userId: "alice",
        mode: "conversation",
        scenario: "Newest A",
        maxTurns: 3,
        status: "active",
        openingPrompt: "Start A",
        updatedAt: date("04"),
        createdAt: date("01"),
      },
      {
        id: "alice-old",
        userId: "alice",
        mode: "interview",
        scenario: "Older",
        maxTurns: 3,
        status: "finished",
        openingPrompt: "Start old",
        summary: { summary: "Saved summary" },
        updatedAt: date("03"),
        createdAt: date("01"),
      },
      {
        id: "bob-new",
        userId: "bob",
        mode: "interview",
        scenario: "Bob only",
        maxTurns: 3,
        status: "active",
        openingPrompt: "Private",
        updatedAt: date("05"),
        createdAt: date("01"),
      },
    ],
    turns: [
      {
        id: "turn-2",
        conversationId: "alice-old",
        turnNumber: 2,
        clientKey: "second",
        prompt: "Saved follow-up",
        answer: "Second persisted answer",
        source: "typed",
        status: "complete",
        followup: "Final question",
      },
      {
        id: "turn-1",
        conversationId: "alice-old",
        turnNumber: 1,
        clientKey: "first",
        prompt: "Start old",
        answer: "First persisted answer",
        source: "typed",
        status: "complete",
        followup: "Saved follow-up",
      },
    ],
  };
}

async function backendHarness() {
  const rows = backendRows();
  let followupRequests = 0;
  const table = (name) =>
    new Proxy(
      { name },
      {
        get(target, key) {
          return key === "name"
            ? target.name
            : { table: target.name, name: key };
        },
      },
    );
  const tables = {
    usersTable: table("users"),
    learningPreferencesTable: table("preferences"),
    roleplayConversationsTable: table("conversations"),
    roleplayTurnsTable: table("turns"),
  };
  const value = (item) => (item instanceof Date ? item.getTime() : item);
  const eq = (column, expected) => (row) =>
    value(row[column.name]) === value(expected);
  const and =
    (...conditions) =>
    (row) =>
      conditions.filter(Boolean).every((condition) => condition(row));
  const direction = (order, a, b) => {
    const left = value(a[order.column.name]);
    const right = value(b[order.column.name]);
    if (left === right) return 0;
    const comparison = left < right ? -1 : 1;
    return order.direction === "desc" ? -comparison : comparison;
  };
  function query(kind, initialTable) {
    let tableName = initialTable?.name;
    let predicate = () => true;
    let orders = [];
    let maximum = Infinity;
    let startingAt = 0;
    let changes;
    let inserted;
    const chain = {
      from(nextTable) {
        tableName = nextTable.name;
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
      offset(nextOffset) {
        startingAt = nextOffset;
        return chain;
      },
      for() {
        return chain;
      },
      returning() {
        return chain;
      },
      set(nextChanges) {
        changes = nextChanges;
        return chain;
      },
      values(nextInserted) {
        inserted = nextInserted;
        return chain;
      },
      onConflictDoNothing() {
        return chain;
      },
      then(resolve, reject) {
        try {
          const all = rows[tableName];
          let result;
          if (kind === "insert") {
            const values = Array.isArray(inserted) ? inserted : [inserted];
            result = values.map((item) => ({
              ...(tableName === "turns"
                ? {
                    status: "pending",
                    followup: null,
                    provider: null,
                    createdAt: new Date(),
                  }
                : {}),
              ...item,
            }));
            all.push(...result);
          } else {
            result = all.filter(predicate);
          }
          if (orders.length) {
            result = [...result].sort((a, b) => {
              for (const order of orders) {
                const compared = direction(order, a, b);
                if (compared) return compared;
              }
              return 0;
            });
          }
          result = result.slice(startingAt, startingAt + maximum);
          if (kind === "delete") {
            const deletedIds = new Set(result.map((row) => row.id));
            rows[tableName] = all.filter((row) => !predicate(row));
            if (tableName === "conversations") {
              rows.turns = rows.turns.filter(
                (turn) => !deletedIds.has(turn.conversationId),
              );
            }
          }
          if (kind === "update")
            result.forEach((row) => Object.assign(row, changes));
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
    select: () => query("select"),
    insert: (selectedTable) => query("insert", selectedTable),
    update: (selectedTable) => query("update", selectedTable),
    delete: (selectedTable) => query("delete", selectedTable),
    transaction: (run) => run(db),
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
  const policy = await compile(
    "../artifacts/api-server/src/lib/roleplay-policy.ts",
    "ts",
    {},
  );
  const voice = await compile(
    "../artifacts/api-server/src/lib/roleplay-voice.ts",
    "ts",
    { "./ai": { openaiClient: null } },
  );
  await compile("../artifacts/api-server/src/routes/roleplay.ts", "ts", {
    express: { Router: () => router },
    "@workspace/db": { db, ...tables },
    "drizzle-orm": {
      and,
      eq,
      asc: (column) => ({ column, direction: "asc" }),
      desc: (column) => ({ column, direction: "desc" }),
    },
    "../lib/adaptive-progress": { parseLearningContext: () => ({}) },
    "../lib/roleplay-policy": policy,
    "../lib/roleplay-ai": {
      openingPrompt: () => "Opening",
      roleplayFollowup: async () => {
        followupRequests++;
        return { followup: "What happened next?", provider: "test" };
      },
      roleplaySummary: async () => ({}),
    },
    "../lib/ai": { transcribeSpeechWithFallback: async () => "text" },
    "../lib/ai-input": {
      isValidBase64Recording: () => true,
      MAX_ROLEPLAY_RECORDING_BYTES: 1,
    },
    "../lib/roleplay-voice": voice,
    "../lib/roleplay-brief": {
      ROLEPLAY_AUDIO_NOTICE: "Audio is not retained.",
      projectRoleplayBrief: () => ({}),
      serializeRoleplayBriefMarkdown: () => "brief",
    },
    "../lib/roleplay-brief-pdf": {
      createRoleplayBriefPdf: async () => Buffer.from("%PDF-1.7\n%%EOF"),
    },
  });
  async function call(
    method,
    path,
    user,
    { query = {}, id = "", body = {} } = {},
  ) {
    const response = {
      statusCode: 200,
      status(code) {
        this.statusCode = code;
        return this;
      },
      json(body) {
        this.body = body;
        return this;
      },
    };
    await routes[`${method} ${path}`](
      {
        user: { id: user },
        query,
        params: { id },
        body,
        isAuthenticated: () => true,
      },
      response,
    );
    return response;
  }
  return { call, rows, followupRequests: () => followupRequests };
}

test("roleplay list is owner scoped and offset pages are deterministic without duplicates", async () => {
  const harness = await backendHarness();
  const first = await harness.call("GET", "/roleplay", "alice", {
    query: { limit: "2" },
  });
  assert.equal(first.statusCode, 200);
  assert.deepEqual(
    first.body.items.map((item) => item.id),
    ["alice-tie-z", "alice-tie-a"],
  );
  assert.equal(first.body.hasMore, true);
  assert.equal(first.body.nextOffset, 2);
  const second = await harness.call("GET", "/roleplay", "alice", {
    query: { limit: "2", offset: String(first.body.nextOffset) },
  });
  assert.deepEqual(
    second.body.items.map((item) => item.id),
    ["alice-old"],
  );
  assert.equal(second.body.hasMore, false);
  assert.equal(second.body.nextOffset, null);
  const allIds = [...first.body.items, ...second.body.items].map(
    (item) => item.id,
  );
  assert.equal(new Set(allIds).size, allIds.length);
  assert.equal(
    allIds.some((item) => item.startsWith("bob")),
    false,
  );
});

test("roleplay pagination rejects unbounded or malformed input", async () => {
  const harness = await backendHarness();
  for (const query of [
    { limit: "0" },
    { limit: "31" },
    { limit: "1.5" },
    { limit: ["2"] },
    { offset: "-1" },
    { offset: "1.5" },
    { offset: "1000001" },
    { offset: ["2"] },
  ]) {
    const response = await harness.call("GET", "/roleplay", "alice", {
      query,
    });
    assert.equal(response.statusCode, 400);
  }
});

test("resuming returns persisted turns and delete remains owner scoped", async () => {
  const harness = await backendHarness();
  const denied = await harness.call("GET", "/roleplay/:id", "bob", {
    id: "alice-old",
  });
  assert.equal(denied.statusCode, 404);
  const resumed = await harness.call("GET", "/roleplay/:id", "alice", {
    id: "alice-old",
  });
  assert.equal(resumed.statusCode, 200);
  assert.equal(resumed.body.status, "finished");
  assert.deepEqual(
    resumed.body.turns.map((turn) => [turn.turnNumber, turn.answer]),
    [
      [1, "First persisted answer"],
      [2, "Second persisted answer"],
    ],
  );
  const wrongOwnerDelete = await harness.call(
    "DELETE",
    "/roleplay/:id",
    "bob",
    { id: "alice-old" },
  );
  assert.equal(wrongOwnerDelete.statusCode, 404);
  assert.equal(
    harness.rows.conversations.some((item) => item.id === "alice-old"),
    true,
  );
  const deleted = await harness.call("DELETE", "/roleplay/:id", "alice", {
    id: "alice-old",
  });
  assert.equal(deleted.statusCode, 200);
  assert.deepEqual(deleted.body, { deleted: true });
  assert.equal(
    (
      await harness.call("GET", "/roleplay/:id", "alice", {
        id: "alice-old",
      })
    ).statusCode,
    404,
  );
});

test("turn latency is capped, returned, and unchanged by idempotent retries", async () => {
  const harness = await backendHarness();
  const first = await harness.call("POST", "/roleplay/:id/turns", "alice", {
    id: "alice-tie-z",
    body: {
      clientKey: "latency-key",
      answer: "I led the recovery and documented the result.",
      source: "typed",
      responseLatencyMs: 99_000_000,
      latencyOrigin: "prompt_display",
    },
  });
  assert.equal(first.statusCode, 200);
  assert.equal(first.body.turns[0].responseLatencyMs, 1_800_000);
  assert.equal(first.body.turns[0].latencyOrigin, "prompt_display");

  const retry = await harness.call("POST", "/roleplay/:id/turns", "alice", {
    id: "alice-tie-z",
    body: {
      clientKey: "latency-key",
      answer: "I led the recovery and documented the result.",
      source: "typed",
      responseLatencyMs: 5,
      latencyOrigin: "speech_end",
    },
  });
  assert.equal(retry.statusCode, 200);
  assert.equal(retry.body.turns[0].responseLatencyMs, 1_800_000);
  assert.equal(retry.body.turns[0].latencyOrigin, "prompt_display");
  assert.equal(harness.followupRequests(), 1);

  const invalid = await harness.call("POST", "/roleplay/:id/turns", "alice", {
    id: "alice-tie-z",
    body: {
      clientKey: "invalid-latency",
      answer: "Another answer",
      source: "typed",
      responseLatencyMs: -1,
      latencyOrigin: "speech_end",
    },
  });
  assert.equal(invalid.statusCode, 400);
});

function walk(node, predicate) {
  if (node === null || node === undefined || typeof node === "boolean")
    return [];
  if (Array.isArray(node))
    return node.flatMap((child) => walk(child, predicate));
  if (typeof node !== "object") return [];
  return [
    ...(predicate(node) ? [node] : []),
    ...walk(node.props?.children, predicate),
  ];
}

function text(node) {
  if (node === null || node === undefined || typeof node === "boolean")
    return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(text).join("");
  return text(node.props?.children);
}

const saved = (id, scenario, updatedAt) => ({
  id,
  scenario,
  updatedAt,
  mode: "interview",
  maxTurns: 3,
  status: "active",
});

async function frontendHarness({
  active = "",
  confirmations = [],
  failedDeletes = [],
  failLoadMoreOnce = false,
  speechSupported = false,
  finishSpeechImmediately = false,
  acceptTurnSubmissions = false,
  voiceProvider = "browser",
} = {}) {
  const firstPage = [
    saved("first", "First conversation", "2026-10-05T12:00:00.000Z"),
    saved("second", "Second conversation", "2026-10-04T12:00:00.000Z"),
  ];
  const olderPage = [
    saved("second", "Second conversation", "2026-10-04T12:00:00.000Z"),
    saved("persisted", "Persisted conversation", "2026-10-03T12:00:00.000Z"),
  ];
  const snapshots = {
    first: {
      ...firstPage[0],
      openingPrompt: "First opening prompt",
      turns: [],
      summary: null,
    },
    persisted: {
      ...olderPage[1],
      openingPrompt: "Persisted opening prompt",
      turns: [
        {
          id: "saved-turn",
          clientKey: "saved-key",
          turnNumber: 1,
          prompt: "Persisted opening prompt",
          answer: "Persisted answer from the API",
          source: "typed",
          status: "complete",
          followup: "What did you learn?",
          provider: "Gemini",
          responseLatencyMs: 2400,
          latencyOrigin: "speech_end",
        },
      ],
      summary: null,
    },
  };
  let pages = [{ items: firstPage, hasMore: true, nextOffset: 10 }];
  let hasNextPage = true;
  let loadMoreError = false;
  let remainingLoadFailures = failLoadMoreOnce ? 1 : 0;
  let stateIndex = 0;
  let effectIndex = 0;
  let key = 0;
  let deletedId = "";
  const states = [];
  const effects = [];
  const calls = {
    confirmations: 0,
    deletes: 0,
    fetchNextPage: 0,
    invalidations: 0,
    removals: 0,
    queriedIds: [],
    speechCancellations: 0,
    speechRequests: [],
    remoteSpeechRequests: [],
    remoteCancellations: 0,
    turnSubmissions: [],
  };
  const speech = {
    supported: speechSupported,
    speaking: false,
    speak(prompt, onEnd) {
      calls.speechRequests.push(prompt);
      if (finishSpeechImmediately) onEnd?.();
      return true;
    },
    cancel() {
      calls.speechCancellations++;
    },
  };
  const react = {
    useState(initial) {
      const slot = stateIndex++;
      if (!(slot in states))
        states[slot] = typeof initial === "function" ? initial() : initial;
      return [
        states[slot],
        (next) => {
          states[slot] = typeof next === "function" ? next(states[slot]) : next;
        },
      ];
    },
    useRef(initial) {
      const slot = stateIndex++;
      return (states[slot] ??= { current: initial });
    },
    useEffect(run, dependencies) {
      const slot = effectIndex++;
      const previous = effects[slot];
      if (
        !previous ||
        dependencies.some(
          (dependency, index) =>
            !Object.is(dependency, previous.dependencies[index]),
        )
      ) {
        previous?.cleanup?.();
        effects[slot] = { dependencies, cleanup: run() };
      }
    },
  };
  const queryClient = {
    setQueryData() {},
    removeQueries() {
      calls.removals++;
    },
    async invalidateQueries() {
      calls.invalidations++;
      if (deletedId) {
        pages = pages.map((page) => ({
          ...page,
          items: page.items.filter((item) => item.id !== deletedId),
        }));
      }
    },
  };
  const jsx = (type, props) => ({ type, props: props ?? {} });
  const modules = {
    react,
    "react/jsx-runtime": { jsx, jsxs: jsx },
    "@workspace/auth-web": { useAuth: () => ({ user: { id: "alice" } }) },
    "@tanstack/react-query": {
      useQueryClient: () => queryClient,
      useInfiniteQuery: () => ({
        data: { pages },
        isLoading: false,
        isError: loadMoreError,
        isFetchNextPageError: loadMoreError,
        isFetchingNextPage: false,
        hasNextPage,
        async fetchNextPage() {
          calls.fetchNextPage++;
          if (remainingLoadFailures) {
            remainingLoadFailures--;
            loadMoreError = true;
            return;
          }
          loadMoreError = false;
          pages = [
            ...pages,
            { items: olderPage, hasMore: false, nextOffset: null },
          ];
          hasNextPage = false;
        },
        async refetch() {},
      }),
      useQuery: ({ queryKey }) => {
        if (queryKey[0] === "account-roleplay-voice")
          return {
            data: {
              savedProvider: voiceProvider,
              effectiveProvider: voiceProvider,
              availableProviders:
                voiceProvider === "browser"
                  ? ["browser"]
                  : ["browser", voiceProvider],
            },
            isLoading: false,
            isError: false,
            async refetch() {},
          };
        const id = queryKey[2];
        if (id) calls.queriedIds.push(id);
        return {
          data: id ? snapshots[id] : undefined,
          isLoading: false,
          isError: Boolean(id && !snapshots[id]),
          async refetch() {},
        };
      },
    },
    "@/components/ui/button": { Button: "Button" },
    "@/components/LearningContext": { __esModule: true, default: () => null },
    "@/components/RoleplayBriefExports": {
      __esModule: true,
      default: "RoleplayBriefExports",
      ROLEPLAY_AUDIO_EXPORT_NOTICE: "Audio is not retained.",
    },
    "@/hooks/use-speech-synthesis": {
      useSpeechSynthesis: () => speech,
    },
    "@/lib/roleplay-voice-playback": {
      createRoleplayVoicePlayback: (dependencies) => ({
        cancel() {
          calls.remoteCancellations++;
        },
        dispose() {},
        async play(request) {
          calls.remoteSpeechRequests.push(request);
          dependencies.onStarted(request.promptKey);
          return true;
        },
        setPrompt() {},
      }),
    },
  };
  const query = active ? `?conversation=${active}` : "";
  const location = {
    href: `https://speakup.test/roleplay${query}`,
    search: query,
  };
  const context = {
    window: {
      location,
      history: {
        replaceState(_state, _unused, nextUrl) {
          location.href = String(nextUrl);
          location.search = new URL(location.href).search;
        },
      },
      confirm() {
        calls.confirmations++;
        return confirmations.length ? confirmations.shift() : true;
      },
    },
    fetch: async (url, options = {}) => {
      if (acceptTurnSubmissions && String(url).endsWith("/turns")) {
        assert.equal(options.method, "POST");
        const submitted = JSON.parse(options.body);
        calls.turnSubmissions.push(submitted);
        return {
          ok: true,
          async json() {
            return {
              ...snapshots.first,
              updatedAt: new Date().toISOString(),
              turns: [
                {
                  id: "submitted-turn",
                  turnNumber: 1,
                  prompt: snapshots.first.openingPrompt,
                  answer: submitted.answer,
                  source: submitted.source,
                  status: "complete",
                  followup: "What happened next?",
                  provider: "test",
                  ...submitted,
                },
              ],
            };
          },
        };
      }
      assert.equal(options.method, "DELETE");
      calls.deletes++;
      const id = decodeURIComponent(String(url).split("/").at(-1));
      if (failedDeletes.includes(id)) {
        return {
          ok: false,
          async json() {
            return { error: "Server kept the conversation." };
          },
        };
      }
      deletedId = id;
      return {
        ok: true,
        async json() {
          return { deleted: true };
        },
      };
    },
    crypto: { randomUUID: () => `key-${++key}` },
    navigator: { mediaDevices: {} },
    MediaRecorder: class {},
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
  };
  const source = await readFile(
    new URL("../artifacts/speakup/src/pages/Roleplay.tsx", import.meta.url),
    "utf8",
  );
  const { code } = await require("esbuild").transform(source, {
    loader: "tsx",
    format: "cjs",
    jsx: "automatic",
    define: { "import.meta.env.BASE_URL": '"/"' },
  });
  const mod = { exports: {} };
  new Function("module", "exports", "require", ...Object.keys(context), code)(
    mod,
    mod.exports,
    (name) => {
      if (name in modules) return modules[name];
      throw Error(name);
    },
    ...Object.values(context),
  );
  function render() {
    stateIndex = 0;
    effectIndex = 0;
    return mod.exports.default();
  }
  return { render, calls, location };
}

function button(root, label) {
  return walk(
    root,
    (node) =>
      node.type === "Button" &&
      (node.props["aria-label"] === label || text(node) === label),
  )[0];
}

test("saved conversation load-more retries and deduplicates pages", async () => {
  const harness = await frontendHarness({ failLoadMoreOnce: true });
  let root = harness.render();
  assert.equal(walk(root, (node) => node.type === "h1").length, 1);
  assert.ok(
    walk(root, (node) => node.type === "h2").some(
      (heading) => text(heading) === "Saved conversations",
    ),
  );
  assert.equal(
    walk(root, (node) => node.props?.["aria-label"]?.startsWith("Resume "))
      .length,
    2,
  );
  await button(root, "Load older conversations").props.onClick();
  root = harness.render();
  assert.equal(
    walk(root, (node) => node.props?.["aria-label"]?.startsWith("Resume "))
      .length,
    2,
  );
  assert.ok(button(root, "Retry loading older conversations"));
  await button(root, "Retry loading older conversations").props.onClick();
  root = harness.render();
  const resumeLabels = walk(root, (node) =>
    node.props?.["aria-label"]?.startsWith("Resume "),
  ).map((node) => node.props["aria-label"]);
  assert.deepEqual(resumeLabels, [
    "Resume First conversation",
    "Resume Second conversation",
    "Resume Persisted conversation",
  ]);
  assert.equal(harness.calls.fetchNextPage, 2);
});

test("resume loads persisted turns and uses the Follow-up label without provider names", async () => {
  const harness = await frontendHarness();
  let root = harness.render();
  await button(root, "Load older conversations").props.onClick();
  root = harness.render();
  button(root, "Resume Persisted conversation").props.onClick();
  root = harness.render();
  const content = text(root);
  assert.match(content, /Persisted answer from the API/);
  assert.match(content, /What did you learn\?/);
  assert.match(content, /Follow-up/);
  assert.match(content, /Interaction timing estimate: 2\.4 s/);
  assert.match(content, /not a performance score/);
  assert.doesNotMatch(content, /Gemini/);
  assert.ok(harness.calls.queriedIds.includes("persisted"));
  assert.equal(
    new URL(harness.location.href).searchParams.get("conversation"),
    "persisted",
  );
});

test("auto-speech runs once per active prompt and leaves replay available", async () => {
  const harness = await frontendHarness({
    active: "first",
    speechSupported: true,
  });
  harness.render();
  let root = harness.render();
  root = harness.render();
  assert.deepEqual(harness.calls.speechRequests, ["First opening prompt"]);
  assert.ok(button(root, "Replay prompt"));
  button(root, "Replay prompt").props.onClick();
  assert.deepEqual(harness.calls.speechRequests, [
    "First opening prompt",
    "First opening prompt",
  ]);
});

test("cloud speech waits for a manual first play and sends only the active prompt reference", async () => {
  const harness = await frontendHarness({
    active: "first",
    speechSupported: true,
    voiceProvider: "openai",
  });
  harness.render();
  let root = harness.render();
  root = harness.render();
  assert.deepEqual(harness.calls.speechRequests, []);
  assert.deepEqual(harness.calls.remoteSpeechRequests, []);
  await button(root, "Speak prompt").props.onClick();
  assert.deepEqual(harness.calls.remoteSpeechRequests, [
    {
      promptKey: "first:1",
      conversationId: "first",
      promptNumber: 1,
    },
  ]);
  assert.deepEqual(harness.calls.speechRequests, []);
  assert.ok(button(harness.render(), "Replay prompt"));
});

test("the first typed interaction submits latency from speech end", async () => {
  const harness = await frontendHarness({
    active: "first",
    speechSupported: true,
    finishSpeechImmediately: true,
    acceptTurnSubmissions: true,
  });
  let root = harness.render();
  root = harness.render();
  const reply = walk(root, (node) => node.type === "textarea")[0];
  reply.props.onChange({ target: { value: "A useful answer" } });
  root = harness.render();
  await button(root, "Submit reply").props.onClick();
  assert.equal(harness.calls.turnSubmissions.length, 1);
  const submitted = harness.calls.turnSubmissions[0];
  assert.equal(submitted.answer, "A useful answer");
  assert.equal(submitted.latencyOrigin, "speech_end");
  assert.equal(Number.isInteger(submitted.responseLatencyMs), true);
  assert.ok(submitted.responseLatencyMs >= 0);
});

test("delete requires confirmation before making a request", async () => {
  const harness = await frontendHarness({ confirmations: [false] });
  const root = harness.render();
  await button(root, "Delete First conversation").props.onClick();
  assert.equal(harness.calls.confirmations, 1);
  assert.equal(harness.calls.deletes, 0);
  assert.ok(button(harness.render(), "Resume First conversation"));
});

test("failed delete keeps the conversation visible and reports the server error", async () => {
  const harness = await frontendHarness({
    active: "first",
    confirmations: [true],
    failedDeletes: ["first"],
  });
  await button(harness.render(), "Delete First conversation").props.onClick();
  const root = harness.render();
  assert.ok(button(root, "Resume First conversation"));
  assert.match(text(root), /Server kept the conversation/);
  assert.equal(harness.calls.invalidations, 0);
  assert.equal(
    new URL(harness.location.href).searchParams.get("conversation"),
    "first",
  );
});

test("successful delete refetches the list and clears the active conversation", async () => {
  const harness = await frontendHarness({
    active: "first",
    confirmations: [true],
  });
  await button(harness.render(), "Delete First conversation").props.onClick();
  const root = harness.render();
  assert.equal(button(root, "Resume First conversation"), undefined);
  assert.ok(
    walk(root, (node) => node.type === "h2").some(
      (heading) => text(heading) === "Start a conversation",
    ),
  );
  assert.equal(harness.calls.invalidations, 1);
  assert.equal(harness.calls.removals, 1);
  assert.equal(
    new URL(harness.location.href).searchParams.has("conversation"),
    false,
  );
});
