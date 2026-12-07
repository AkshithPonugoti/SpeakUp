import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { test } from "node:test";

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
  const context = {
    module,
    exports: module.exports,
    require: (name) =>
      name in mocks
        ? mocks[name]
        : createRequire(new URL(relative, import.meta.url))(name),
    ...globals,
  };
  new Function(...Object.keys(context), code)(...Object.values(context));
  return module.exports;
}

const catalog = await load(
  "../artifacts/api-server/src/lib/sprint-catalog.ts",
);
const sharing = await load(
  "../artifacts/api-server/src/lib/report-sharing.ts",
);

test("three versioned five-day catalogs use stable, complete item identities", () => {
  assert.deepEqual(
    catalog.SPRINT_CATALOGS.map((item) => item.title),
    [
      "Conquer Filler Words",
      "STAR Interview Bootcamp",
      "Executive Elevator Pitch",
    ],
  );
  const programIds = new Set();
  const itemIds = new Set();
  for (const program of catalog.SPRINT_CATALOGS) {
    assert.match(program.id, /^[a-z0-9-]+$/);
    assert.match(program.version, /^\d+\.\d+\.\d+$/);
    assert.equal(programIds.has(program.id), false);
    programIds.add(program.id);
    assert.equal(program.items.length, 5);
    assert.deepEqual(
      program.items.map((item) => item.day),
      [1, 2, 3, 4, 5],
    );
    for (const item of program.items) {
      assert.equal(itemIds.has(item.id), false, item.id);
      itemIds.add(item.id);
      assert.ok(["drill", "recording", "reflection"].includes(item.taskKind));
      assert.ok(item.goal.length > 20);
      assert.ok(item.prompt.length > 40);
      assert.ok(item.durationMinutes > 0);
      assert.ok(item.durationGuidance.length > 20);
      assert.ok(item.mode.length > 0);
    }
  }
});

test("sprint sequencing is stable and persisted snapshots do not alias catalog items", () => {
  const program = catalog.SPRINT_CATALOGS[0];
  assert.equal(catalog.nextSprintItem(program, [])?.id, "cfw-v1-d1-baseline");
  assert.equal(
    catalog.nextSprintItem(program, ["cfw-v1-d1-baseline"])?.id,
    "cfw-v1-d2-pause",
  );
  assert.equal(
    catalog.nextSprintItem(
      program,
      program.items.map((item) => item.id),
    ),
    null,
  );
  const snapshot = catalog.snapshotSprintCatalog(program);
  assert.notEqual(snapshot, program);
  assert.notEqual(snapshot.items, program.items);
  assert.notEqual(snapshot.items[0], program.items[0]);
});

test("share capabilities are random-shaped, hash-only comparable, and expiry is bounded", () => {
  const first = sharing.createShareCapability();
  const second = sharing.createShareCapability();
  assert.match(first.shareId, /^[0-9a-f-]{36}$/);
  assert.match(first.secret, /^[A-Za-z0-9_-]{43}$/);
  assert.match(first.tokenHash, /^[a-f0-9]{64}$/);
  assert.notEqual(first.secret, second.secret);
  assert.notEqual(first.tokenHash, second.tokenHash);
  assert.equal(first.tokenHash.includes(first.secret), false);
  assert.equal(sharing.shareSecretMatches(first.secret, first.tokenHash), true);
  assert.equal(sharing.shareSecretMatches(second.secret, first.tokenHash), false);
  assert.equal(sharing.shareSecretMatches("not-valid", first.tokenHash), false);
  assert.equal(sharing.shareSecretMatches(first.secret, null), false);
  assert.equal(sharing.parseShareExpiryDays(undefined), 7);
  assert.equal(sharing.parseShareExpiryDays(1), 1);
  assert.equal(sharing.parseShareExpiryDays(30), 30);
  for (const invalid of [0, 2, 31, "7", null])
    assert.equal(sharing.parseShareExpiryDays(invalid), null);
});

function reportFixture() {
  return {
    id: 7,
    userId: "PRIVATE_OWNER",
    clientRequestId: "PRIVATE_REQUEST",
    audioUrl: "/private/audio.webm",
    transcriptionProvider: "PRIVATE_PROVIDER",
    transcriptionSource: "PRIVATE_SOURCE",
    transcriptSegments: [{ start: 0, end: 1, text: "PRIVATE_TIMING" }],
    deliveryMetrics: { privateMetric: "PRIVATE_METRIC" },
    topic: "Quarterly update",
    category: "Work",
    difficulty: "medium",
    practiceMode: "presentation",
    rubricVersion: "v1",
    duration: 75,
    transcript: "Revenue improved after the launch.",
    wordCount: 6,
    sentenceCount: 1,
    createdAt: new Date("2026-11-01T12:00:00.000Z"),
    scores: {
      overall: 80,
      grammar: 81,
      vocabulary: 82,
      fluency: 79,
      structure: 80,
      relevance: 83,
      confidence: 75,
      internalScore: "PRIVATE_SCORE",
    },
    feedback: {
      summary: "Clear and direct.",
      strengths: ["Strong opening"],
      weaknesses: ["Sharpen the close"],
      improvements: ["End with a decision"],
      grammarErrors: [],
      repeatedWords: [],
      fillerWords: [],
      advancedVocabSuggestions: [],
      missingConclusion: false,
      scoreEvidence: [
        {
          skill: "structure",
          quote: "Revenue improved",
          reason: "Direct evidence",
          suggestion: "Add the decision",
          provider: "PRIVATE_NESTED_PROVIDER",
        },
      ],
      grammarCorrections: [],
      improvedSpeech: "Revenue improved; approve the next launch.",
      rewriteChanges: ["Added an ask"],
      assessmentReliability: { level: "strong", reasons: ["Enough text"] },
      speakingLevel: "Advanced",
      practiceRecommendation: "Practice the final ask.",
      internalJob: "PRIVATE_JOB",
    },
  };
}

test("public report DTO is an explicit allowlist with no owner, audio, request, provider, job, or internal data", () => {
  const dto = sharing.toPublicSharedReport(reportFixture());
  assert.deepEqual(Object.keys(dto).sort(), [
    "category",
    "createdAt",
    "difficulty",
    "duration",
    "feedback",
    "practiceMode",
    "rubricVersion",
    "scores",
    "sentenceCount",
    "topic",
    "transcript",
    "wordCount",
  ]);
  const serialized = JSON.stringify(dto);
  for (const privateValue of [
    "PRIVATE_OWNER",
    "PRIVATE_REQUEST",
    "/private/audio.webm",
    "PRIVATE_PROVIDER",
    "PRIVATE_SOURCE",
    "PRIVATE_TIMING",
    "PRIVATE_METRIC",
    "PRIVATE_SCORE",
    "PRIVATE_NESTED_PROVIDER",
    "PRIVATE_JOB",
  ])
    assert.equal(serialized.includes(privateValue), false, privateValue);
});

test("public resolve limiter resets windows and rejects after its bounded allowance", () => {
  let now = 1_000;
  const limit = sharing.createPublicResolveRateLimiter({
    limit: 2,
    windowMs: 1_000,
    maxEntries: 2,
    now: () => now,
  });
  assert.equal(limit("one").allowed, true);
  assert.equal(limit("one").allowed, true);
  assert.equal(limit("one").allowed, false);
  limit("two");
  limit("three");
  now = 2_001;
  assert.equal(limit("one").allowed, true);
});

const express = requireApi("express");

function routeDatabase() {
  const sharesTable = { name: "shares" };
  const sessionsTable = { name: "sessions" };
  const usersTable = { name: "users" };
  let candidate = null;
  let transactions = 0;
  const filters = [];
  const report = reportFixture();
  function rowsFor(table) {
    if (table === sharesTable) return candidate ? [candidate] : [];
    if (table === sessionsTable) return [report];
    return [{ id: "owner-a" }];
  }
  function selectBuilder() {
    return {
      from(table) {
        const rows = rowsFor(table);
        const chain = {
          for: async () => rows,
          limit: async () => rows,
          orderBy() {
            return this;
          },
        };
        return {
          where(filter) {
            filters.push(filter);
            return chain;
          },
        };
      },
    };
  }
  const tx = { select: selectBuilder };
  const db = {
    select: selectBuilder,
    async transaction(run) {
      transactions += 1;
      return run(tx);
    },
  };
  return {
    db,
    report,
    sharesTable,
    sessionsTable,
    usersTable,
    filters,
    setCandidate(value) {
      candidate = value;
    },
    get transactions() {
      return transactions;
    },
  };
}

async function routeFixture() {
  const fixture = routeDatabase();
  const columns = {
    id: "id",
    shareId: "shareId",
    userId: "userId",
    sessionId: "sessionId",
    createdAt: "createdAt",
    expiresAt: "expiresAt",
    revokedAt: "revokedAt",
    tokenHash: "tokenHash",
  };
  Object.assign(fixture.sharesTable, columns);
  Object.assign(fixture.sessionsTable, columns);
  Object.assign(fixture.usersTable, columns);
  const route = await load(
    "../artifacts/api-server/src/routes/report-shares.ts",
    {
      express,
      "@workspace/db": {
        db: fixture.db,
        practiceSessionsTable: fixture.sessionsTable,
        reportSharesTable: fixture.sharesTable,
        usersTable: fixture.usersTable,
      },
      "drizzle-orm": {
        and: (...values) => values,
        desc: (value) => value,
        eq: (column, value) => ({ column, value }),
        isNull: (column) => ({ column, value: null }),
      },
      "../lib/report-sharing": sharing,
    },
  );
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.isAuthenticated = () => true;
    req.user = { id: "owner-a" };
    next();
  });
  app.use("/api", route.default);
  return { ...fixture, app };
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

test("anonymous resolver uses body capabilities, hardened headers, and one generic invalid/revoked/expired response", async () => {
  const fixture = await routeFixture();
  const capability = sharing.createShareCapability();
  const baseShare = {
    shareId: capability.shareId,
    userId: "owner-a",
    sessionId: 7,
    tokenHash: capability.tokenHash,
    createdAt: new Date("2026-11-01T00:00:00Z"),
    expiresAt: new Date(Date.now() + 60_000),
    revokedAt: null,
  };
  await serve(fixture.app, async (base) => {
    const resolve = (body) =>
      fetch(`${base}/api/report-shares/resolve`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
    const invalidId = await resolve({ shareId: "not-an-id", secret: capability.secret });
    assert.equal(invalidId.status, 404);
    assert.equal(fixture.transactions, 0);
    assert.equal(invalidId.headers.get("cache-control"), "no-store, max-age=0");
    assert.equal(invalidId.headers.get("referrer-policy"), "no-referrer");
    assert.equal(invalidId.headers.get("x-robots-tag"), "noindex, nofollow, noarchive");

    const failures = [];
    fixture.setCandidate(baseShare);
    failures.push(await resolve({ shareId: capability.shareId, secret: "x".repeat(43) }));
    fixture.setCandidate({ ...baseShare, revokedAt: new Date() });
    failures.push(await resolve({ shareId: capability.shareId, secret: capability.secret }));
    fixture.setCandidate({ ...baseShare, expiresAt: new Date(Date.now() - 1) });
    failures.push(await resolve({ shareId: capability.shareId, secret: capability.secret }));
    for (const response of failures) {
      assert.equal(response.status, 404);
      assert.deepEqual(await response.json(), {
        error: "This shared report is unavailable.",
      });
    }

    fixture.setCandidate(baseShare);
    const valid = await resolve({
      shareId: capability.shareId,
      secret: capability.secret,
    });
    assert.equal(valid.status, 200);
    const body = await valid.json();
    assert.equal(body.report.topic, fixture.report.topic);
    assert.equal(JSON.stringify(body).includes("PRIVATE_OWNER"), false);
    assert.equal(JSON.stringify(body).includes("/private/audio.webm"), false);
  });
});

test("owner share listing scopes both report and links and never returns token hashes", async () => {
  const fixture = await routeFixture();
  const capability = sharing.createShareCapability();
  fixture.setCandidate({
    shareId: capability.shareId,
    userId: "owner-a",
    sessionId: 7,
    tokenHash: capability.tokenHash,
    createdAt: new Date(),
    expiresAt: new Date(Date.now() + 60_000),
    revokedAt: null,
  });
  await serve(fixture.app, async (base) => {
    const response = await fetch(`${base}/api/sessions/7/shares`);
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.shares.length, 1);
    assert.equal(JSON.stringify(body).includes(capability.tokenHash), false);
    const serializedFilters = JSON.stringify(fixture.filters);
    assert.match(serializedFilters, /owner-a/);
    assert.match(serializedFilters, /7/);
  });
});

test("shared page removes the fragment and posts the secret only in a no-store, no-referrer body", async () => {
  const capability = sharing.createShareCapability();
  const requests = [];
  const replaced = [];
  const states = [];
  let stateIndex = 0;
  const React = {
    useState(initial) {
      const slot = stateIndex++;
      if (!(slot in states)) states[slot] = typeof initial === "function" ? initial() : initial;
      return [states[slot], (value) => { states[slot] = typeof value === "function" ? value(states[slot]) : value; }];
    },
    useEffect(callback) {
      callback();
    },
  };
  const jsx = (type, props) => ({ type, props: props ?? {} });
  const components = (names) => Object.fromEntries(names.map((name) => [name, name]));
  const window = {
    location: {
      hash: `#${capability.secret}`,
      pathname: `/share/${capability.shareId}`,
      search: "",
    },
    history: {
      state: null,
      replaceState(_state, _title, url) {
        replaced.push(url);
      },
    },
  };
  const page = await load(
    "../artifacts/speakup/src/pages/SharedReport.tsx",
    {
      react: React,
      "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "Fragment" },
      wouter: { Link: "Link" },
      "lucide-react": components(["Clock3", "Loader2", "LockKeyhole", "Mic"]),
      "@/components/ui/badge": components(["Badge"]),
      "@/components/ui/card": components(["Card", "CardContent", "CardHeader", "CardTitle"]),
    },
    {
      window,
      fetch: async (url, options) => {
        requests.push({ url, options });
        return { ok: false, json: async () => ({}) };
      },
      AbortController,
      decodeURIComponent,
    },
  );
  page.default({ shareId: capability.shareId });
  assert.deepEqual(replaced, [`/share/${capability.shareId}`]);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].url, "/api/report-shares/resolve");
  assert.equal(requests[0].url.includes(capability.secret), false);
  assert.equal(requests[0].options.credentials, "omit");
  assert.equal(requests[0].options.cache, "no-store");
  assert.equal(requests[0].options.referrerPolicy, "no-referrer");
  assert.deepEqual(JSON.parse(requests[0].options.body), {
    shareId: capability.shareId,
    secret: capability.secret,
  });
});

test("routes, navigation, metadata, exports, UI limitations, and migration constraints stay wired", async () => {
  const [app, sidebar, programs, shared, analysis, accountExport, migration] = await Promise.all([
    readFile(new URL("../artifacts/speakup/src/App.tsx", import.meta.url), "utf8"),
    readFile(new URL("../artifacts/speakup/src/components/layout/SidebarLayout.tsx", import.meta.url), "utf8"),
    readFile(new URL("../artifacts/speakup/src/pages/Programs.tsx", import.meta.url), "utf8"),
    readFile(new URL("../artifacts/speakup/src/pages/SharedReport.tsx", import.meta.url), "utf8"),
    readFile(new URL("../artifacts/speakup/src/pages/Analysis.tsx", import.meta.url), "utf8"),
    readFile(new URL("../artifacts/api-server/src/routes/account-operations.ts", import.meta.url), "utf8"),
    readFile(new URL("./migrations/2026-11-11-programs-and-shares.sql", import.meta.url), "utf8"),
  ]);
  assert.match(app, /path="\/programs"/);
  assert.match(app, /path="\/share\/:shareId"/);
  assert.match(sidebar, /href: '\/programs'/);
  assert.match(programs, /Completion is self-reported/);
  assert.match(programs, /Mark complete/);
  assert.match(programs, /Abandon sprint/);
  assert.doesNotMatch(shared, /<audio\b|AudioTimeline|owner controls/i);
  assert.match(analysis, /Create share link/);
  assert.match(analysis, /Copy link/);
  assert.match(analysis, /Revoke/);
  assert.match(accountExport, /learning_sprint_enrollments/);
  assert.match(accountExport, /learning_sprint_completions/);
  assert.match(accountExport, /report_shares/);
  assert.match(accountExport, /- 'token_hash'/);
  assert.match(migration, /WHERE status = 'active'/);
  assert.match(migration, /FOREIGN KEY \(session_id, user_id\)/);
  assert.match(migration, /ON DELETE CASCADE/);
  assert.match(migration, /token_hash varchar\(64\) NOT NULL/);

  const metadata = await load("../artifacts/speakup/src/lib/route-metadata.ts");
  assert.match(metadata.getRouteMetadata("/programs").title, /Programs/);
  const shareMetadata = metadata.getRouteMetadata("/share/example");
  assert.equal(shareMetadata.robots, "noindex, nofollow");
  assert.equal(shareMetadata.referrer, "no-referrer");
});
