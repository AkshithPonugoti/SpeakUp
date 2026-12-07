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

async function load(relative, modules = {}) {
  const source = await readFile(new URL(relative, import.meta.url), "utf8");
  const { code } = await transform(source, {
    loader: relative.endsWith(".tsx") ? "tsx" : "ts",
    format: "cjs",
    jsx: "automatic",
  });
  const module = { exports: {} };
  const context = {
    module,
    exports: module.exports,
    require: (name) => (name in modules ? modules[name] : requireFront(name)),
  };
  new Function(...Object.keys(context), code)(...Object.values(context));
  return module.exports;
}

const jsx = (type, props) => ({ type, props });
const React = {
  useState(initial) {
    let value = typeof initial === "function" ? initial() : initial;
    return [
      value,
      (next) => {
        value = typeof next === "function" ? next(value) : next;
      },
    ];
  },
};
const icons = Object.fromEntries(
  [
    "AlertTriangle",
    "Award",
    "Calendar",
    "ChevronLeft",
    "ChevronRight",
    "Clock",
    "Flame",
    "Lock",
    "Medal",
    "Mic",
    "PlayCircle",
    "Star",
    "Target",
    "Trophy",
    "UserCircle",
  ].map((name) => [name, name]),
);
const charts = Object.fromEntries(
  [
    "CartesianGrid",
    "Line",
    "LineChart",
    "PolarAngleAxis",
    "PolarGrid",
    "PolarRadiusAxis",
    "Radar",
    "RadarChart",
    "ResponsiveContainer",
    "Tooltip",
    "XAxis",
    "YAxis",
  ].map((name) => [name, name]),
);

function commonModules(api, learning = {}) {
  return {
    react: React,
    "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "Fragment" },
    "@workspace/api-client-react": api,
    "@workspace/auth-web": {
      useAuth: () => ({ user: { id: "owner", email: "speaker@example.com" } }),
    },
    "@/components/AccountControls": {
      __esModule: true,
      default: "AccountControls",
    },
    "@/components/DataErrorState": { DataErrorState: "DataErrorState" },
    "@/components/ui/badge": { Badge: "Badge" },
    "@/components/ui/button": { Button: "Button" },
    "@/components/ui/card": Object.fromEntries(
      ["Card", "CardContent", "CardDescription", "CardHeader"].map((name) => [
        name,
        name,
      ]),
    ),
    "@/components/ui/skeleton": { Skeleton: "Skeleton" },
    "@/lib/learning-client": {
      practiceModes: [],
      useLearning: () => ({ isPending: true }),
      useSaveLearning: () => ({ goal: async () => {} }),
      ...learning,
    },
    "@/lib/report-tools": { skillNames: [] },
    "date-fns": { format: () => "Nov 10, 2026" },
    "framer-motion": {
      motion: new Proxy(
        {},
        { get: (_target, property) => `motion.${String(property)}` },
      ),
      useReducedMotion: () => false,
    },
    "lucide-react": icons,
    recharts: charts,
    sonner: { toast: { error() {}, success() {} } },
    wouter: { Link: "Link" },
  };
}

async function renderPage(relative, api, learning) {
  const page = await load(relative, commonModules(api, learning));
  return page.default();
}

function nodes(node) {
  if (Array.isArray(node)) return node.flatMap(nodes);
  if (!node || typeof node !== "object") return [];
  return [node, ...nodes(node.props?.children)];
}

function text(node) {
  if (Array.isArray(node)) return node.map(text).join("");
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (!node || typeof node !== "object") return "";
  return text(node.props?.children);
}

function failedQuery(onRetry) {
  return {
    data: undefined,
    isLoading: false,
    isError: true,
    isFetching: false,
    refetch: onRetry,
  };
}

test("dashboard, history and achievements expose retryable request failures", async () => {
  let dashboardRetries = 0;
  const dashboard = await renderPage(
    "../artifacts/speakup/src/pages/Dashboard.tsx",
    { useGetDashboard: () => failedQuery(() => dashboardRetries++) },
  );
  const dashboardError = nodes(dashboard).find(
    (node) => node.type === "DataErrorState",
  );
  assert.equal(dashboardError.props.title, "Dashboard couldn't load");
  assert.equal(text(dashboard).includes("0 Days"), false);
  dashboardError.props.onRetry();
  assert.equal(dashboardRetries, 1);

  let historyRetries = 0;
  const history = await renderPage(
    "../artifacts/speakup/src/pages/History.tsx",
    { useListSessions: () => failedQuery(() => historyRetries++) },
  );
  const historyError = nodes(history).find(
    (node) => node.type === "DataErrorState",
  );
  assert.equal(historyError.props.title, "Practice history couldn't load");
  assert.equal(text(history).includes("No sessions yet"), false);
  historyError.props.onRetry();
  assert.equal(historyRetries, 1);

  let achievementRetries = 0;
  const achievements = await renderPage(
    "../artifacts/speakup/src/pages/Achievements.tsx",
    { useListAchievements: () => failedQuery(() => achievementRetries++) },
  );
  const achievementsError = nodes(achievements).find(
    (node) => node.type === "DataErrorState",
  );
  assert.equal(achievementsError.props.title, "Achievements couldn't load");
  achievementsError.props.onRetry();
  assert.equal(achievementRetries, 1);
});

test("profile reports independent profile and progress failures", async () => {
  let profileRetries = 0;
  let progressRetries = 0;
  const profile = await renderPage(
    "../artifacts/speakup/src/pages/Profile.tsx",
    {
      useGetProfile: () => failedQuery(() => profileRetries++),
      useGetProgressChart: () => failedQuery(() => progressRetries++),
    },
  );
  const errors = nodes(profile).filter(
    (node) => node.type === "DataErrorState",
  );
  assert.deepEqual(
    errors.map((node) => node.props.title),
    ["Career stats couldn't load", "Skill breakdown couldn't load"],
  );
  errors.forEach((error) => error.props.onRetry());
  assert.equal(profileRetries, 1);
  assert.equal(progressRetries, 1);
});

test("dashboard learning failures never masquerade as a zero weekly goal", async () => {
  let retries = 0;
  const dashboard = await renderPage(
    "../artifacts/speakup/src/pages/Dashboard.tsx",
    {
      useGetDashboard: () => ({
        data: {
          totalSessions: 0,
          currentStreak: 0,
          bestScore: 0,
          totalMinutes: 0,
          level: 1,
          xp: 0,
          recentSessions: [],
        },
        isLoading: false,
        isError: false,
      }),
    },
    {
      useLearning: () => ({
        ...failedQuery(() => retries++),
        isPending: false,
      }),
    },
  );
  const learning = nodes(dashboard).find(
    (node) =>
      typeof node.type === "function" && node.type.name === "LearningProgress",
  );
  const learningTree = learning.type();
  const error = nodes(learningTree).find(
    (node) => node.type === "DataErrorState",
  );
  assert.equal(error.props.title, "Learning progress couldn't load");
  assert.equal(text(learningTree).includes("0 of 3"), false);
  error.props.onRetry();
  assert.equal(retries, 1);
});

test("achievement progress uses total XP between current and next thresholds", async () => {
  const achievements = await renderPage(
    "../artifacts/speakup/src/pages/Achievements.tsx",
    {
      useListAchievements: () => ({
        data: {
          achievements: [],
          totalXp: 550,
          level: 3,
          currentLevelXp: 400,
          nextLevelXp: 900,
        },
        isLoading: false,
        isError: false,
        isFetching: false,
      }),
    },
  );
  const progress = nodes(achievements).find(
    (node) => node.props?.role === "progressbar",
  );
  assert.equal(progress.props["aria-label"], "Progress to level 4: 550 / 900 XP");
  assert.equal(progress.props["aria-valuemin"], 400);
  assert.equal(progress.props["aria-valuemax"], 900);
  assert.equal(progress.props["aria-valuenow"], 550);
  assert.equal(
    nodes(progress).find((node) => node.props?.style?.width).props.style.width,
    "30%",
  );
  assert.match(text(achievements), /No achievements are available yet/);
});

test("shared data error state is an accessible, disabled-while-retrying alert", async () => {
  const component = await load(
    "../artifacts/speakup/src/components/DataErrorState.tsx",
    {
      "react/jsx-runtime": { jsx, jsxs: jsx },
      "@/components/ui/button": { Button: "button" },
      "@/lib/utils": {
        cn: (...values) => values.filter(Boolean).join(" "),
      },
      "lucide-react": icons,
    },
  );
  const tree = component.DataErrorState({
    title: "History couldn't load",
    description: "Try again.",
    headingLevel: "h3",
    isRetrying: true,
    onRetry() {},
  });
  assert.equal(tree.props.role, "alert");
  assert.equal(tree.props["aria-busy"], true);
  assert.ok(nodes(tree).some((node) => node.type === "h3"));
  const button = nodes(tree).find((node) => node.type === "button");
  assert.equal(button.props.type, "button");
  assert.equal(button.props.disabled, true);
  assert.match(text(button), /Trying again/);
});
