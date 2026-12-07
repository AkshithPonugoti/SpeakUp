import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { test } from "node:test";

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

const table = (name) =>
  new Proxy(
    { name },
    {
      get(target, key) {
        return key === "name" ? target.name : { table: target.name, name: key };
      },
    },
  );

function routeTables() {
  return {
    usersTable: table("users"),
    learningPreferencesTable: table("preferences"),
    practiceSessionsTable: table("sessions"),
    roleplayConversationsTable: table("conversations"),
    roleplayTurnsTable: table("turns"),
    userAchievementsTable: table("achievements"),
    userStatsTable: table("stats"),
  };
}

async function loadCatalog() {
  const router = { get() {}, post() {}, delete() {} };
  return load("../artifacts/api-server/src/routes/sessions.ts", {
    express: { Router: () => router },
    "@workspace/db": {
      db: {},
      ...routeTables(),
      insertPracticeSessionSchema: {},
    },
    "@workspace/api-zod": { AnalyzeSessionBody: {} },
    "drizzle-orm": {
      and() {},
      eq() {},
      desc() {},
      count() {},
      sql() {},
    },
    "../lib/ai": {},
    "../lib/logger": { logger: {} },
    "../lib/rubrics": { RUBRIC_VERSION: "fixture" },
    "../lib/report-pdf": {},
    "../lib/session-maintenance": {},
    "../lib/storage": {},
    "../lib/ai-input": {},
  });
}

test("dashboard uses active backend streaks and honest rolling-seven-day momentum", async () => {
  const React = requireFront("react");
  const { renderToStaticMarkup } = requireFront("react-dom/server");
  const jsxRuntime = requireFront("react/jsx-runtime");
  const container = (tag = "div") =>
    function Container({ children, ...props }) {
      return React.createElement(tag, props, children);
    };
  const icon = (props) => React.createElement("span", props);
  const now = new Date();
  const dashboard = await load(
    "../artifacts/speakup/src/pages/Dashboard.tsx",
    {
      react: React,
      "react/jsx-runtime": jsxRuntime,
      "@workspace/api-client-react": {
        useGetDashboard: () => ({
          data: {
            totalSessions: 12,
            averageScore: 75,
            bestScore: 92,
            currentStreak: 12,
            longestStreak: 12,
            totalMinutes: 48,
            weeklySessionCount: 3,
            weakestSkill: "Fluency",
            strongestSkill: "Grammar",
            recentSessions: [
              {
                id: 1,
                topic: "Clear updates",
                createdAt: now.toISOString(),
                scores: { overall: 82 },
              },
            ],
            xp: 800,
            level: 3,
          },
          isLoading: false,
          isError: false,
        }),
      },
      "@/components/ui/card": {
        Card: container(),
        CardContent: container(),
        CardHeader: container(),
        CardDescription: container(),
      },
      "@/components/ui/skeleton": { Skeleton: container() },
      "@/components/ui/button": {
        Button: ({ children, asChild: _asChild, ...props }) =>
          React.createElement("div", props, children),
      },
      "@/components/ui/badge": {
        Badge: ({ children, variant: _variant, ...props }) =>
          React.createElement("span", props, children),
      },
      "@/components/DataErrorState": { DataErrorState: container() },
      "@/lib/learning-client": {
        practiceModes: [],
        useLearning: () => ({
          data: {
            weeklyGoal: 4,
            weeklyCompleted: 1,
            progress: [],
          },
          isPending: false,
          isError: false,
        }),
        useSaveLearning: () => ({ goal: async () => {} }),
      },
      "@/lib/report-tools": {
        skillNames: [
          "grammar",
          "vocabulary",
          "fluency",
          "structure",
          "relevance",
          "confidence",
        ],
      },
      "lucide-react": {
        Flame: icon,
        Trophy: icon,
        Clock: icon,
        Target: icon,
        PlayCircle: icon,
        Medal: icon,
      },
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
      "date-fns": { format: () => "Nov 10, 2026" },
      "framer-motion": {
        motion: {
          div: ({
            children,
            initial: _initial,
            animate: _animate,
            transition: _transition,
            ...props
          }) => React.createElement("div", props, children),
        },
      },
      sonner: { toast: { error() {}, success() {} } },
      wouter: {
        Link: ({ children, href, ...props }) =>
          React.createElement("a", { href, ...props }, children),
      },
    },
  );

  const html = renderToStaticMarkup(React.createElement(dashboard.default));
  assert.match(html, /Rolling 7-day momentum/);
  assert.match(html, /3 recordings in the last 7 days/);
  assert.match(html, /3 of 4 recordings in the rolling 7-day window/);
  assert.match(html, /7-Day Streak/);
  assert.match(html, /Current daily streak: 12 days/);
  assert.equal(
    dashboard.getActiveStreak(
      8,
      new Date(2026, 10, 9, 8),
      new Date(2026, 10, 10, 20),
    ),
    8,
  );
  assert.equal(
    dashboard.getActiveStreak(
      8,
      new Date(2026, 10, 8, 23),
      new Date(2026, 10, 10, 1),
    ),
    0,
  );
  assert.equal(dashboard.getActiveStreak(8, null, new Date()), 0);
  assert.equal(dashboard.getStreakMilestoneLabel(30), "30-Day Streak");
  const source = await readFile(
    new URL("../artifacts/speakup/src/pages/Dashboard.tsx", import.meta.url),
    "utf8",
  );
  assert.doesNotMatch(source, /sessionStorage/);
});

test("profile skill buttons switch the existing per-session drill-down", async () => {
  const states = [];
  let stateIndex = 0;
  const React = {
    useState(initial) {
      const index = stateIndex++;
      if (!(index in states))
        states[index] = typeof initial === "function" ? initial() : initial;
      return [
        states[index],
        (next) => {
          states[index] =
            typeof next === "function" ? next(states[index]) : next;
        },
      ];
    },
  };
  const jsx = (type, props, key) => ({ type, props, key });
  const points = [
    {
      date: "2026-01-02",
      grammar: 80,
      vocabulary: 60,
      fluency: 70,
      structure: 72,
      relevance: 74,
      confidence: 76,
    },
    {
      date: "2026-01-01",
      grammar: 60,
      vocabulary: 40,
      fluency: 50,
      structure: 52,
      relevance: 54,
      confidence: 56,
    },
  ];
  const profile = await load("../artifacts/speakup/src/pages/Profile.tsx", {
    react: React,
    "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "fragment" },
    "@/components/AccountControls": {
      __esModule: true,
      default: "AccountControls",
    },
    "@workspace/api-client-react": {
      useGetProfile: () => ({
        data: {
          level: 1,
          xp: 0,
          createdAt: "2026-01-01",
          totalSessions: 2,
          totalMinutes: 2,
          bestScore: 80,
          longestStreak: 1,
        },
        isLoading: false,
        isError: false,
      }),
      useGetProgressChart: () => ({
        data: { points },
        isLoading: false,
        isError: false,
      }),
    },
    "@workspace/auth-web": {
      useAuth: () => ({ user: { firstName: "Sam", email: "sam@example.com" } }),
    },
    "@/components/ui/card": {
      Card: "Card",
      CardContent: "CardContent",
      CardHeader: "CardHeader",
      CardDescription: "CardDescription",
    },
    "@/components/ui/skeleton": { Skeleton: "Skeleton" },
    "@/components/DataErrorState": { DataErrorState: "DataErrorState" },
    recharts: {
      Radar: "Radar",
      RadarChart: "RadarChart",
      PolarGrid: "PolarGrid",
      PolarAngleAxis: "PolarAngleAxis",
      PolarRadiusAxis: "PolarRadiusAxis",
      ResponsiveContainer: "ResponsiveContainer",
      Tooltip: "Tooltip",
    },
    "lucide-react": {
      UserCircle: "UserCircle",
      Calendar: "Calendar",
      Trophy: "Trophy",
      PlayCircle: "PlayCircle",
      Clock: "Clock",
      Flame: "Flame",
      Award: "Award",
    },
    "date-fns": {
      format: (date) => date.toISOString().slice(0, 10),
    },
  });
  const render = () => {
    stateIndex = 0;
    return profile.default();
  };
  let tree = render();
  const skillButtons = walk(tree).filter(
    (node) => node.type === "button" && node.props["aria-controls"] === "selected-skill-trend",
  );
  assert.equal(skillButtons.length, 6);
  assert.ok(skillButtons.every((button) => button.props.type === "button"));
  assert.deepEqual(profile.getSkillAverages(points), {
    grammar: 70,
    vocabulary: 50,
    fluency: 60,
    structure: 62,
    relevance: 64,
    confidence: 66,
  });

  skillButtons.find((button) => text(button) === "Vocabulary").props.onClick();
  tree = render();
  const trend = walk(tree).find(
    (node) => node.props?.id === "selected-skill-trend",
  );
  assert.equal(trend.props["aria-live"], "polite");
  assert.match(text(trend), /Vocabulary session trend/);
  assert.match(text(trend), /2026-01-01[\s\S]*40[\s\S]*2026-01-02[\s\S]*60/);
});

test("achievement catalog preserves existing rewards and adds roleplay and 10-day entries", async () => {
  const { ACHIEVEMENTS, firstPracticeStats } = await loadCatalog();
  const byId = new Map(ACHIEVEMENTS.map((achievement) => [achievement.id, achievement]));
  assert.deepEqual(
    Object.fromEntries(
      [
        "first_speech",
        "ten_sessions",
        "twenty_five_sessions",
        "fifty_sessions",
        "streak_7",
        "streak_30",
        "high_score_80",
        "high_score_90",
      ].map((id) => [id, byId.get(id).xpReward]),
    ),
    {
      first_speech: 100,
      ten_sessions: 500,
      twenty_five_sessions: 1000,
      fifty_sessions: 2500,
      streak_7: 700,
      streak_30: 3000,
      high_score_80: 250,
      high_score_90: 500,
    },
  );
  assert.equal(byId.get("first_speech").name, "First Transcript");
  assert.equal(byId.get("first_roleplay").name, "First Roleplay");
  assert.equal(byId.get("first_roleplay").condition, null);
  assert.equal(byId.get("ten_sessions").id, "ten_sessions");
  assert.equal(byId.get("streak_10").name, "10-Day Streak");
  assert.equal(byId.get("streak_10").condition(0, 9, 0), false);
  assert.equal(byId.get("streak_10").condition(0, 10, 0), true);
  assert.equal(new Set(ACHIEVEMENTS.map(({ id }) => id)).size, ACHIEVEMENTS.length);
  const afterRoleplay = firstPracticeStats(200, 80, 90, new Date("2026-11-10T12:00:00Z"));
  assert.equal(afterRoleplay.totalSessions, 1);
  assert.equal(afterRoleplay.xp, 380);
  assert.equal(afterRoleplay.level, 2);
  assert.equal(afterRoleplay.currentStreak, 1);
  assert.equal(afterRoleplay.totalMinutes, 2);
});

function walk(node) {
  if (!node || typeof node !== "object") return [];
  if (Array.isArray(node)) return node.flatMap(walk);
  return [node, ...walk(node.props?.children)];
}

function text(node) {
  if (node === null || node === undefined || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(text).join("");
  return text(node.props?.children);
}

async function renderAchievementAnimation(reducedMotion) {
  const jsx = (type, props, key) => ({ type, props, key });
  const component = await load(
    "../artifacts/speakup/src/pages/Achievements.tsx",
    {
      react: {},
      "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "fragment" },
      "@workspace/api-client-react": {
        useListAchievements: () => ({
          data: {
            achievements: [],
            totalXp: 500,
            level: 3,
            currentLevelXp: 400,
            nextLevelXp: 900,
          },
          isLoading: false,
          isError: false,
        }),
      },
      "@/components/ui/card": { Card: "Card", CardContent: "CardContent" },
      "@/components/ui/badge": { Badge: "Badge" },
      "@/components/ui/skeleton": { Skeleton: "Skeleton" },
      "@/components/DataErrorState": { DataErrorState: "DataErrorState" },
      "lucide-react": {
        Trophy: "Trophy",
        Lock: "Lock",
        Star: "Star",
        Award: "Award",
      },
      "framer-motion": {
        motion: { div: "motion.div" },
        useReducedMotion: () => reducedMotion,
      },
    },
  );
  return walk(component.default()).find(
    (node) =>
      node.type === "motion.div" && node.props.className?.includes("w-24 h-24"),
  );
}

test("level pop is keyed by level and disabled for reduced motion", async () => {
  const animated = await renderAchievementAnimation(false);
  assert.equal(animated.key, "level-3");
  assert.deepEqual(animated.props.animate.scale, [0.7, 1.18, 1]);
  assert.equal(animated.props.transition.duration, 0.55);

  const reduced = await renderAchievementAnimation(true);
  assert.equal(reduced.key, "level-3");
  assert.equal(reduced.props.initial, false);
  assert.equal(reduced.props.animate.scale, undefined);
  assert.equal(reduced.props.transition.duration, 0);
});

async function roleplayHarness() {
  const tables = routeTables();
  const rows = {
    users: [{ id: "alice" }],
    preferences: [],
    sessions: [],
    conversations: [],
    turns: [],
    achievements: [],
    stats: [],
  };
  const value = (item) => (item instanceof Date ? item.getTime() : item);
  const eq = (column, expected) => (row) =>
    value(row[column.name]) === value(expected);
  const and = (...conditions) => (row) =>
    conditions.every((condition) => condition(row));
  const order = (direction) => (column) => ({ column, direction });

  function query(kind, initialTable) {
    let tableName = initialTable?.name;
    let predicate = () => true;
    let values;
    let orders = [];
    let maximum = Infinity;
    let ignoreConflict = false;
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
      offset() {
        return chain;
      },
      for() {
        return chain;
      },
      values(nextValues) {
        values = nextValues;
        return chain;
      },
      set(nextValues) {
        values = nextValues;
        return chain;
      },
      onConflictDoNothing() {
        ignoreConflict = true;
        return chain;
      },
      returning() {
        return chain;
      },
      then(resolve, reject) {
        try {
          const list = rows[tableName];
          let result = list.filter(predicate);
          if (kind === "insert") {
            const duplicate = list.some((row) => {
              if (tableName === "achievements")
                return (
                  row.userId === values.userId &&
                  row.achievementId === values.achievementId
                );
              if (tableName === "stats") return row.userId === values.userId;
              return row.id !== undefined && row.id === values.id;
            });
            if (duplicate) {
              if (!ignoreConflict) throw new Error("duplicate fixture row");
              result = [];
            } else {
              const defaults =
                tableName === "conversations"
                  ? { status: "active", createdAt: new Date(), updatedAt: new Date() }
                  : tableName === "achievements"
                    ? { unlockedAt: new Date() }
                    : tableName === "stats"
                      ? {
                          totalSessions: 0,
                          averageScore: 0,
                          bestScore: 0,
                          currentStreak: 0,
                          longestStreak: 0,
                          totalMinutes: 0,
                          xp: 0,
                          level: 1,
                          lastSessionAt: null,
                          updatedAt: new Date(),
                        }
                      : {};
              const inserted = { ...defaults, ...values };
              list.push(inserted);
              result = [inserted];
            }
          } else if (kind === "update") {
            result.forEach((row) => Object.assign(row, values));
          } else if (kind === "delete") {
            rows[tableName] = list.filter((row) => !predicate(row));
          }
          if (orders.length) {
            result = [...result].sort((left, right) => {
              for (const item of orders) {
                const a = value(left[item.column.name]);
                const b = value(right[item.column.name]);
                if (a === b) continue;
                const compared = a < b ? -1 : 1;
                return item.direction === "desc" ? -compared : compared;
              }
              return 0;
            });
          }
          return Promise.resolve(
            result.slice(0, maximum).map((row) => ({ ...row })),
          ).then(resolve, reject);
        } catch (error) {
          return Promise.reject(error).then(resolve, reject);
        }
      },
    };
    return chain;
  }

  let transactions = Promise.resolve();
  const db = {
    select: () => query("select"),
    insert: (selectedTable) => query("insert", selectedTable),
    update: (selectedTable) => query("update", selectedTable),
    delete: (selectedTable) => query("delete", selectedTable),
    transaction(run) {
      const result = transactions.then(() => run(db));
      transactions = result.catch(() => {});
      return result;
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
  const module = await load("../artifacts/api-server/src/routes/roleplay.ts", {
    express: { Router: () => router },
    "@workspace/db": { db, ...tables },
    "drizzle-orm": {
      and,
      eq,
      asc: order("asc"),
      desc: order("desc"),
    },
    "../lib/adaptive-progress": { parseLearningContext: () => ({}) },
    "../lib/roleplay-policy": {
      validRoleplayStart: () => true,
      validTurn: () => true,
      turnDisposition: () => "existing",
    },
    "../lib/roleplay-ai": {
      openingPrompt: () => "Opening question",
      roleplayFollowup: async () => ({}),
      roleplaySummary: async () => ({ summary: "Completed fixture" }),
    },
    "../lib/ai": { transcribeSpeechWithFallback: async () => "text" },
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
      synthesizeRoleplaySpeech: async () => Buffer.alloc(0),
    },
    "../lib/roleplay-brief": {
      ROLEPLAY_AUDIO_NOTICE: "Audio is not retained.",
      projectRoleplayBrief: () => ({}),
      serializeRoleplayBriefMarkdown: () => "brief",
    },
    "../lib/roleplay-brief-pdf": {
      createRoleplayBriefPdf: async () => Buffer.from("%PDF-1.7\n%%EOF"),
    },
  });

  async function call(method, path, body = {}, id = "") {
    const response = {
      statusCode: 200,
      status(code) {
        this.statusCode = code;
        return this;
      },
      json(value) {
        this.body = value;
        return this;
      },
    };
    await routes[`${method} ${path}`](
      {
        user: { id: "alice" },
        isAuthenticated: () => true,
        params: { id },
        query: {},
        body,
      },
      response,
    );
    return response;
  }
  return { call, module, rows };
}

test("first roleplay unlock and XP are atomic and idempotent across finish retries", async () => {
  const harness = await roleplayHarness();
  const created = await harness.call("POST", "/roleplay", {
    mode: "interview",
    scenario: "A product interview",
    maxTurns: 3,
    clientKey: "first",
  });
  assert.equal(created.statusCode, 201);
  assert.equal(harness.rows.achievements.length, 0);
  assert.equal(harness.rows.stats.length, 0);

  for (let turnNumber = 1; turnNumber <= 3; turnNumber++) {
    harness.rows.turns.push({
      id: `turn-${turnNumber}`,
      conversationId: created.body.id,
      turnNumber,
      clientKey: `turn-${turnNumber}`,
      prompt: "Prompt",
      answer: "Answer",
      source: "typed",
      status: "complete",
    });
  }
  const responses = await Promise.all([
    harness.call("POST", "/roleplay/:id/finish", {}, created.body.id),
    harness.call("POST", "/roleplay/:id/finish", {}, created.body.id),
  ]);
  assert.deepEqual(
    responses.map(({ statusCode }) => statusCode),
    [200, 200],
  );
  assert.deepEqual(
    harness.rows.achievements.map(({ achievementId }) => achievementId),
    [harness.module.FIRST_ROLEPLAY_ACHIEVEMENT_ID],
  );
  assert.equal(harness.rows.stats.length, 1);
  assert.equal(harness.rows.stats[0].xp, harness.module.FIRST_ROLEPLAY_XP);
  assert.equal(harness.rows.stats[0].totalSessions, 0);
  assert.equal(harness.rows.stats[0].currentStreak, 0);
  assert.equal(harness.rows.stats[0].totalMinutes, 0);
  assert.equal(harness.rows.sessions.length, 0);

  await harness.call("POST", "/roleplay/:id/finish", {}, created.body.id);
  assert.equal(harness.rows.achievements.length, 1);
  assert.equal(harness.rows.stats[0].xp, harness.module.FIRST_ROLEPLAY_XP);

  const { ACHIEVEMENTS } = await loadCatalog();
  assert.equal(
    ACHIEVEMENTS.find(({ id }) => id === "first_roleplay").xpReward,
    harness.module.FIRST_ROLEPLAY_XP,
  );
});
