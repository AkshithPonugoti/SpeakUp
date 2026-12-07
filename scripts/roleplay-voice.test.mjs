import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { test } from "node:test";

const requireApi = createRequire(
  new URL("../artifacts/api-server/package.json", import.meta.url),
);

async function load(relativePath, mocks = {}, loader = "ts") {
  const source = await readFile(new URL(relativePath, import.meta.url), "utf8");
  const { code } = await requireApi("esbuild").transform(source, {
    loader,
    format: "cjs",
  });
  const module = { exports: {} };
  new Function("module", "exports", "require", code)(
    module,
    module.exports,
    (name) => (name in mocks ? mocks[name] : requireApi(name)),
  );
  return module.exports;
}

const voice = await load("../artifacts/api-server/src/lib/roleplay-voice.ts", {
  "./ai": { openaiClient: null },
});

test("Roleplay voice parsers reject overrides and configuration falls back without erasing the saved provider", () => {
  assert.equal(voice.parseRoleplayVoiceProvider("browser"), "browser");
  assert.equal(voice.parseRoleplayVoiceProvider("OpenAI"), null);
  assert.equal(
    voice.parseRoleplayVoicePreferenceBody({ provider: "elevenlabs" }),
    "elevenlabs",
  );
  assert.equal(
    voice.parseRoleplayVoicePreferenceBody({
      provider: "openai",
      voice: "attacker-choice",
    }),
    null,
  );
  assert.equal(voice.parseRoleplaySpeechRequest({ promptNumber: 1 }), 1);
  assert.equal(voice.parseRoleplaySpeechRequest({ promptNumber: 6 }), null);
  for (const body of [
    { promptNumber: 1, text: "arbitrary speech" },
    { promptNumber: 1, provider: "elevenlabs" },
    { promptNumber: 1, model: "other-model" },
    { promptNumber: 1, voice: "other-voice" },
    { text: "arbitrary speech" },
  ])
    assert.equal(voice.parseRoleplaySpeechRequest(body), null);

  assert.deepEqual(voice.availableRoleplayVoiceProviders({}), ["browser"]);
  assert.deepEqual(
    voice.availableRoleplayVoiceProviders({ OPENAI_API_KEY: "key" }),
    ["browser", "openai"],
  );
  assert.deepEqual(
    voice.availableRoleplayVoiceProviders({
      ELEVENLABS_API_KEY: "key",
    }),
    ["browser"],
  );
  assert.deepEqual(
    voice.availableRoleplayVoiceProviders({
      ELEVENLABS_API_KEY: "key",
      ELEVENLABS_VOICE_ID: "voice-id",
    }),
    ["browser", "elevenlabs"],
  );
  assert.deepEqual(voice.getRoleplayVoiceSettings("openai", {}), {
    savedProvider: "openai",
    effectiveProvider: "browser",
    availableProviders: ["browser"],
  });
});

test("active prompt derivation uses only the stored opening or latest completed follow-up", () => {
  const conversation = {
    status: "active",
    maxTurns: 3,
    openingPrompt: "Stored opening",
  };
  assert.deepEqual(voice.deriveActiveRoleplayPrompt(conversation, []), {
    promptNumber: 1,
    text: "Stored opening",
  });
  assert.deepEqual(
    voice.deriveActiveRoleplayPrompt(conversation, [
      {
        turnNumber: 1,
        status: "complete",
        followup: "Stored follow-up",
      },
    ]),
    { promptNumber: 2, text: "Stored follow-up" },
  );
  assert.equal(
    voice.deriveActiveRoleplayPrompt(conversation, [
      { turnNumber: 1, status: "pending", followup: "Not active" },
    ]),
    null,
  );
  assert.equal(
    voice.deriveActiveRoleplayPrompt(conversation, [
      { turnNumber: 2, status: "complete", followup: "Out of order" },
    ]),
    null,
  );
  assert.equal(
    voice.deriveActiveRoleplayPrompt(
      { ...conversation, status: "finished" },
      [],
    ),
    null,
  );
});

test("OpenAI Roleplay speech is fixed to tts-1, alloy, MP3, bounded, and never falls through to another vendor", async () => {
  const calls = [];
  let fetchCalls = 0;
  const openai = {
    audio: {
      speech: {
        async create(body, options) {
          calls.push({ body, options });
          return new Response(Uint8Array.from([1, 2, 3]), {
            headers: { "Content-Type": "audio/mpeg" },
          });
        },
      },
    },
  };
  const audio = await voice.synthesizeRoleplaySpeech(
    "openai",
    "  Stored coach prompt  ",
    {
      environment: { OPENAI_API_KEY: "test-key" },
      openai,
      fetchImpl: async () => {
        fetchCalls++;
        throw new Error("must not switch vendors");
      },
    },
  );
  assert.deepEqual([...audio], [1, 2, 3]);
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].body, {
    input: "Stored coach prompt",
    model: "tts-1",
    voice: "alloy",
    response_format: "mp3",
  });
  assert.equal(calls[0].options.maxRetries, 0);
  assert.equal(calls[0].options.timeout, 20_000);
  assert.ok(calls[0].options.signal instanceof AbortSignal);
  assert.equal(fetchCalls, 0);

  await assert.rejects(
    voice.synthesizeRoleplaySpeech("openai", "Stored prompt", {
      environment: { OPENAI_API_KEY: "test-key" },
      openai: {
        audio: {
          speech: {
            async create() {
              throw new Error("secret upstream response and key");
            },
          },
        },
      },
    }),
    (error) => {
      assert.equal(
        error.message,
        "Roleplay voice is temporarily unavailable. Try again.",
      );
      assert.doesNotMatch(error.message, /secret|key/i);
      return true;
    },
  );
  await assert.rejects(
    voice.synthesizeRoleplaySpeech("openai", "x".repeat(2_001), {
      environment: { OPENAI_API_KEY: "test-key" },
      openai,
    }),
    (error) => error.statusCode === 413,
  );
});

test("ElevenLabs uses one fixed-host request with a fixed model, redirect errors, and sanitized failures", async () => {
  const calls = [];
  const environment = {
    ELEVENLABS_API_KEY: "eleven-test-key",
    ELEVENLABS_VOICE_ID: "server voice/id",
  };
  const result = await voice.synthesizeRoleplaySpeech(
    "elevenlabs",
    "Stored follow-up",
    {
      environment,
      fetchImpl: async (url, options) => {
        calls.push({ url: String(url), options });
        return new Response(Uint8Array.from([9, 8]), {
          headers: { "Content-Type": "audio/mpeg" },
        });
      },
    },
  );
  assert.deepEqual([...result], [9, 8]);
  assert.equal(calls.length, 1);
  const endpoint = new URL(calls[0].url);
  assert.equal(endpoint.protocol, "https:");
  assert.equal(endpoint.host, "api.elevenlabs.io");
  assert.equal(endpoint.pathname, "/v1/text-to-speech/server%20voice%2Fid");
  assert.equal(endpoint.searchParams.get("output_format"), "mp3_44100_128");
  assert.equal(calls[0].options.redirect, "error");
  assert.equal(calls[0].options.method, "POST");
  assert.deepEqual(JSON.parse(calls[0].options.body), {
    text: "Stored follow-up",
    model_id: "eleven_multilingual_v2",
  });

  await assert.rejects(
    voice.synthesizeRoleplaySpeech("elevenlabs", "Stored follow-up", {
      environment,
      fetchImpl: async () =>
        new Response("private upstream diagnostic", { status: 401 }),
    }),
    (error) => {
      assert.equal(error.statusCode, 502);
      assert.doesNotMatch(error.message, /private|diagnostic|401/);
      return true;
    },
  );
  await assert.rejects(
    voice.synthesizeRoleplaySpeech("elevenlabs", "Stored follow-up", {
      environment,
      fetchImpl: async () =>
        new Response(Uint8Array.of(1), {
          headers: {
            "Content-Type": "audio/mpeg",
            "Content-Length": String(
              voice.MAX_ROLEPLAY_SPEECH_RESPONSE_BYTES + 1,
            ),
          },
        }),
    }),
    (error) => error.statusCode === 502,
  );
});

test("Roleplay speech is classified as paid AI only for the authenticated POST shape", async () => {
  const admission = await load(
    "../artifacts/api-server/src/middlewares/paidAiAdmission.ts",
  );
  assert.equal(
    admission.isPaidAiRequest("POST", "/api/roleplay/conversation-id/speech"),
    true,
  );
  assert.equal(
    admission.isPaidAiRequest("GET", "/api/roleplay/conversation-id/speech"),
    false,
  );
  assert.equal(
    admission.isPaidAiRequest(
      "POST",
      "/api/roleplay/conversation-id/speech/extra",
    ),
    false,
  );
});

async function speechRouteHarness() {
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
    userAchievementsTable: table("achievements"),
    userStatsTable: table("stats"),
  };
  const rows = {
    users: [{ id: "alice" }, { id: "bob" }],
    preferences: [{ userId: "alice", roleplayVoiceProvider: "openai" }],
    conversations: [
      {
        id: "alice-conversation",
        userId: "alice",
        status: "active",
        maxTurns: 3,
        openingPrompt: "Stored opening",
      },
      {
        id: "bob-conversation",
        userId: "bob",
        status: "active",
        maxTurns: 3,
        openingPrompt: "Bob private opening",
      },
    ],
    turns: [
      {
        id: "turn-1",
        conversationId: "alice-conversation",
        turnNumber: 1,
        status: "complete",
        followup: "Stored current follow-up",
      },
    ],
    achievements: [],
    stats: [],
  };
  const eq = (column, expected) => (row) => row[column.name] === expected;
  const and =
    (...conditions) =>
    (row) =>
      conditions.every((condition) => condition(row));
  let turnReads = 0;
  function query(selection) {
    let tableName;
    let predicate = () => true;
    let orders = [];
    let maximum = Infinity;
    const chain = {
      from(selected) {
        tableName = selected.name;
        if (tableName === "turns") turnReads++;
        return chain;
      },
      where(next) {
        predicate = next;
        return chain;
      },
      orderBy(...next) {
        orders = next;
        return chain;
      },
      limit(next) {
        maximum = next;
        return chain;
      },
      then(resolve, reject) {
        try {
          let result = rows[tableName].filter(predicate);
          for (const order of orders.reverse())
            result = [...result].sort(
              (left, right) =>
                left[order.column.name] - right[order.column.name],
            );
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
          return Promise.resolve(result).then(resolve, reject);
        } catch (error) {
          return Promise.reject(error).then(resolve, reject);
        }
      },
    };
    return chain;
  }
  const db = {
    select: (selection) => query(selection),
    transaction: async (run) => run(db),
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
  const synthesized = [];
  const routeVoice = {
    ...voice,
    getRoleplayVoiceSettings(savedProvider) {
      return savedProvider === "openai"
        ? {
            savedProvider,
            effectiveProvider: "openai",
            availableProviders: ["browser", "openai"],
          }
        : {
            savedProvider: "browser",
            effectiveProvider: "browser",
            availableProviders: ["browser"],
          };
    },
    async synthesizeRoleplaySpeech(provider, text) {
      synthesized.push({ provider, text });
      return Buffer.from([7, 7, 7]);
    },
  };
  await load("../artifacts/api-server/src/routes/roleplay.ts", {
    express: { Router: () => router },
    "@workspace/db": { db, ...tables },
    "drizzle-orm": {
      and,
      eq,
      asc: (column) => ({ column, direction: "asc" }),
      desc: (column) => ({ column, direction: "desc" }),
    },
    "../lib/adaptive-progress": { parseLearningContext: () => ({}) },
    "../lib/roleplay-policy": {
      validRoleplayStart: () => true,
      validTurn: () => true,
      turnDisposition: () => "existing",
      normalizeResponseTiming: () => ({}),
    },
    "../lib/roleplay-ai": {
      openingPrompt: () => "Opening",
      roleplayFollowup: async () => ({}),
      roleplaySummary: async () => ({}),
    },
    "../lib/ai": { transcribeSpeechWithFallback: async () => "text" },
    "../lib/ai-input": {
      isValidBase64Recording: () => true,
      MAX_ROLEPLAY_RECORDING_BYTES: 1,
    },
    "../lib/roleplay-voice": routeVoice,
    "../lib/roleplay-brief": {
      ROLEPLAY_AUDIO_NOTICE: "Audio is not retained.",
      projectRoleplayBrief: () => ({}),
      serializeRoleplayBriefMarkdown: () => "brief",
    },
    "../lib/roleplay-brief-pdf": {
      createRoleplayBriefPdf: async () => Buffer.from("%PDF-1.7\n%%EOF"),
    },
  });

  async function call(userId, conversationId, body) {
    const response = {
      statusCode: 200,
      headers: {},
      destroyed: false,
      writableEnded: false,
      status(code) {
        this.statusCode = code;
        return this;
      },
      set(headers) {
        Object.assign(this.headers, headers);
        return this;
      },
      json(value) {
        this.body = value;
        this.writableEnded = true;
        return this;
      },
      send(value) {
        this.body = value;
        this.writableEnded = true;
        return this;
      },
      once() {
        return this;
      },
      off() {
        return this;
      },
    };
    const request = {
      user: { id: userId },
      params: { id: conversationId },
      body,
      once() {},
      off() {},
    };
    await routes["POST /roleplay/:id/speech"](request, response);
    return response;
  }
  return {
    call,
    rows,
    synthesized,
    turnReads: () => turnReads,
  };
}

test("speech route owner-scopes before turns and speaks only the current stored prompt", async () => {
  const harness = await speechRouteHarness();
  const readsBefore = harness.turnReads();
  const hidden = await harness.call("bob", "alice-conversation", {
    promptNumber: 2,
  });
  assert.equal(hidden.statusCode, 404);
  assert.equal(harness.turnReads(), readsBefore);

  const override = await harness.call("alice", "alice-conversation", {
    promptNumber: 2,
    text: "Charge the account for attacker-controlled text",
  });
  assert.equal(override.statusCode, 400);
  assert.equal(harness.synthesized.length, 0);

  const stale = await harness.call("alice", "alice-conversation", {
    promptNumber: 1,
  });
  assert.equal(stale.statusCode, 409);
  assert.equal(harness.synthesized.length, 0);

  const response = await harness.call("alice", "alice-conversation", {
    promptNumber: 2,
  });
  assert.equal(response.statusCode, 200);
  assert.deepEqual(harness.synthesized, [
    { provider: "openai", text: "Stored current follow-up" },
  ]);
  assert.deepEqual([...response.body], [7, 7, 7]);
  assert.equal(response.headers["Content-Type"], "audio/mpeg");
  assert.equal(response.headers["Cache-Control"], "private, no-store");

  harness.rows.preferences[0].roleplayVoiceProvider = "browser";
  const browser = await harness.call("alice", "alice-conversation", {
    promptNumber: 2,
  });
  assert.equal(browser.statusCode, 409);
  assert.match(browser.body.error, /not enabled/i);
  assert.equal(harness.synthesized.length, 1);
});

test("remote playback coalesces fetches, aborts stale work, caches replay, and revokes object URLs", async () => {
  const playback = await load(
    "../artifacts/speakup/src/lib/roleplay-voice-playback.ts",
  );
  const requests = [];
  const audios = [];
  const states = [];
  const started = [];
  const ended = [];
  const errors = [];
  const revoked = [];
  let nextUrl = 0;
  const controller = playback.createRoleplayVoicePlayback({
    requestAudio(conversationId, promptNumber, signal) {
      let resolve;
      let reject;
      const promise = new Promise((resolvePromise, rejectPromise) => {
        resolve = resolvePromise;
        reject = rejectPromise;
      });
      requests.push({ conversationId, promptNumber, signal, resolve, reject });
      return promise;
    },
    createObjectUrl() {
      return `blob:voice-${++nextUrl}`;
    },
    revokeObjectUrl(url) {
      revoked.push(url);
    },
    createAudio(url) {
      const audio = {
        src: url,
        currentTime: -1,
        onended: null,
        onerror: null,
        playCalls: 0,
        pauseCalls: 0,
        async play() {
          this.playCalls++;
        },
        pause() {
          this.pauseCalls++;
        },
        load() {},
      };
      audios.push(audio);
      return audio;
    },
    onStateChange: (state) => states.push(state),
    onStarted: (key) => started.push(key),
    onEnded: (key) => ended.push(key),
    onError: (message) => errors.push(message),
  });

  controller.setPrompt("conversation:1");
  const first = controller.play({
    promptKey: "conversation:1",
    conversationId: "conversation",
    promptNumber: 1,
  });
  const duplicate = controller.play({
    promptKey: "conversation:1",
    conversationId: "conversation",
    promptNumber: 1,
  });
  assert.equal(first, duplicate);
  assert.equal(requests.length, 1);
  controller.setPrompt("conversation:2");
  assert.equal(requests[0].signal.aborted, true);
  requests[0].resolve(new Blob([Uint8Array.of(1)]));
  assert.equal(await first, false);
  assert.equal(audios.length, 0);

  const second = controller.play({
    promptKey: "conversation:2",
    conversationId: "conversation",
    promptNumber: 2,
  });
  assert.equal(requests.length, 2);
  requests[1].resolve(new Blob([Uint8Array.of(2)]));
  assert.equal(await second, true);
  assert.equal(audios.length, 1);
  assert.equal(audios[0].playCalls, 1);
  assert.deepEqual(started, ["conversation:2"]);
  audios[0].onended();
  assert.deepEqual(ended, ["conversation:2"]);

  assert.equal(
    await controller.play({
      promptKey: "conversation:2",
      conversationId: "conversation",
      promptNumber: 2,
    }),
    true,
  );
  assert.equal(requests.length, 2);
  assert.equal(audios[0].playCalls, 2);
  controller.cancel();
  assert.deepEqual(revoked, []);
  controller.setPrompt("conversation:3");
  assert.deepEqual(revoked, ["blob:voice-1"]);
  controller.dispose();
  assert.deepEqual(errors, []);
  assert.ok(states.includes("loading"));
  assert.ok(states.includes("playing"));
  assert.equal(states.at(-1), "idle");
});

test("schema, additive migration, environment, and accessible account control expose only server-side configuration", async () => {
  const [schema, migration, environment, compose, controls] = await Promise.all(
    [
      readFile(
        new URL("../lib/db/src/schema/learning.ts", import.meta.url),
        "utf8",
      ),
      readFile(
        new URL("./migrations/2026-11-11-roleplay-voice.sql", import.meta.url),
        "utf8",
      ),
      readFile(new URL("../.env.example", import.meta.url), "utf8"),
      readFile(new URL("../docker-compose.yml", import.meta.url), "utf8"),
      readFile(
        new URL(
          "../artifacts/speakup/src/components/RoleplayVoiceControls.tsx",
          import.meta.url,
        ),
        "utf8",
      ),
    ],
  );
  assert.match(schema, /roleplayVoiceProvider:[\s\S]*default\("browser"\)/);
  assert.match(schema, /IN \('browser', 'openai', 'elevenlabs'\)/);
  assert.match(migration, /ADD COLUMN IF NOT EXISTS roleplay_voice_provider/);
  assert.match(
    migration,
    /ADD CONSTRAINT learning_preferences_roleplay_voice_provider_check/,
  );
  for (const name of ["ELEVENLABS_API_KEY", "ELEVENLABS_VOICE_ID"]) {
    assert.match(environment, new RegExp(`^${name}=`, "m"));
    assert.ok(compose.includes(name + ": ${" + name + ":-}"));
    assert.doesNotMatch(controls, new RegExp(name));
  }
  assert.match(controls, /<fieldset/);
  assert.match(controls, /type="radio"/);
  assert.match(controls, /Save Roleplay voice/);
  assert.match(controls, /unavailable on this server/);
  assert.match(controls, /Paid cloud synthesis/);
  assert.match(controls, /Free and private by default/);
});
