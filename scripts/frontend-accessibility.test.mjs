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
const React = requireFront("react");
const { renderToStaticMarkup } = requireFront("react-dom/server");
const jsxRuntime = requireFront("react/jsx-runtime");

async function source(relative) {
  return readFile(new URL(relative, import.meta.url), "utf8");
}

async function load(relative, modules) {
  const input = await source(relative);
  const { code } = await transform(input, {
    loader: relative.endsWith(".tsx") ? "tsx" : "ts",
    format: "cjs",
    jsx: "automatic",
  });
  const module = { exports: {} };
  const context = {
    module,
    exports: module.exports,
    require: (name) =>
      name in modules
        ? modules[name]
        : createRequire(new URL(relative, import.meta.url))(name),
  };
  new Function(...Object.keys(context), code)(...Object.values(context));
  return module.exports;
}

const iconNames = [
  "Activity",
  "Award",
  "Calendar",
  "Clock",
  "Flame",
  "History",
  "LayoutDashboard",
  "LogOut",
  "Medal",
  "MessagesSquare",
  "Mic",
  "PlayCircle",
  "Target",
  "Trophy",
  "UserCircle",
];
const icons = Object.fromEntries(
  iconNames.map((name) => [
    name,
    (props) => React.createElement("span", { "aria-hidden": "true", ...props }),
  ]),
);
const container = (tag = "div") =>
  function Container({ children }) {
    return React.createElement(tag, null, children);
  };

test("viewport, skip link, mobile close control, and narrow dashboard rule stay accessible", async () => {
  const [html, css, sidebar, dashboard] = await Promise.all([
    source("../artifacts/speakup/index.html"),
    source("../artifacts/speakup/src/index.css"),
    source("../artifacts/speakup/src/components/ui/sidebar.tsx"),
    source("../artifacts/speakup/src/pages/Dashboard.tsx"),
  ]);
  const body = html.match(/<body>([\s\S]*?)<\/body>/)?.[1] ?? "";
  assert.match(body, /^\s*<a class="skip-link" href="#main-content">/);
  assert.doesNotMatch(html, /maximum-scale|user-scalable\s*=\s*no/i);
  assert.match(sidebar, /<SheetClose asChild>/);
  assert.match(sidebar, /aria-label="Close navigation"/);
  assert.match(sidebar, /<span>Close<\/span>/);
  assert.match(sidebar, /<Sheet open=\{openMobile\} onOpenChange=\{setOpenMobile\}/);
  assert.match(css, /@media \(max-width: 360px\)[\s\S]*\.dashboard-stats/);
  assert.equal((dashboard.match(/dashboard-stats/g) ?? []).length, 2);
});

test("protected shell renders landmark navigation, a current page, and a stable focus target", async () => {
  const SidebarProvider = ({ children }) =>
    React.createElement(React.Fragment, null, children);
  const module = await load(
    "../artifacts/speakup/src/components/layout/SidebarLayout.tsx",
    {
      react: React,
      "react/jsx-runtime": jsxRuntime,
      wouter: {
        Link: ({ href, children, ...props }) =>
          React.createElement("a", { href, ...props }, children),
        useLocation: () => ["/dashboard", () => {}],
      },
      "@workspace/auth-web": {
        useAuth: () => ({
          logout() {},
          user: { firstName: "Sam", email: "sam@example.com" },
        }),
      },
      "@/components/ui/sidebar": {
        Sidebar: container("aside"),
        SidebarContent: container(),
        SidebarGroup: container(),
        SidebarGroupContent: container(),
        SidebarMenu: container("ul"),
        SidebarMenuItem: container("li"),
        SidebarMenuButton: ({ children }) => children,
        SidebarHeader: container(),
        SidebarFooter: container(),
        SidebarProvider,
        SidebarTrigger: ({ "aria-label": label }) =>
          React.createElement("button", { "aria-label": label }),
        useSidebar: () => ({ isMobile: false, setOpenMobile() {} }),
      },
      "@/components/ui/button": {
        Button: ({ children, variant, size, ...props }) =>
          React.createElement("button", props, children),
      },
      "lucide-react": icons,
    },
  );
  const html = renderToStaticMarkup(
    React.createElement(
      module.SidebarLayout,
      null,
      React.createElement("h1", null, "Dashboard"),
    ),
  );
  assert.match(html, /<nav aria-label="Primary navigation"/);
  assert.equal((html.match(/aria-current="page"/g) ?? []).length, 1);
  assert.match(html, /href="\/dashboard" aria-current="page"/);
  assert.match(html, /<main id="main-content" tabindex="-1"/);
});

test("profile renders six all-session averages and an accessible skill drill-down", async () => {
  const chartNames = [
    "PolarGrid",
    "PolarAngleAxis",
    "PolarRadiusAxis",
    "Radar",
    "Tooltip",
  ];
  const charts = Object.fromEntries(
    chartNames.map((name) => [name, () => null]),
  );
  charts.ResponsiveContainer = container();
  charts.RadarChart = container();
  const module = await load("../artifacts/speakup/src/pages/Profile.tsx", {
    react: React,
    "react/jsx-runtime": jsxRuntime,
    "@/components/AccountControls": { __esModule: true, default: () => null },
    "@workspace/api-client-react": {
      useGetProfile: () => ({
        data: {
          level: 3,
          xp: 520,
          createdAt: "2026-01-01T00:00:00.000Z",
          totalSessions: 8,
          totalMinutes: 34,
          bestScore: 91,
          longestStreak: 4,
        },
        isLoading: false,
        isError: false,
      }),
      useGetProgressChart: () => ({
        data: {
          points: [
            {
              date: "2026-01-02",
              grammar: 81,
              vocabulary: 82,
              fluency: 83,
              structure: 84,
              relevance: 85,
              confidence: 86,
            },
            {
              date: "2026-01-01",
              grammar: 61,
              vocabulary: 62,
              fluency: 63,
              structure: 64,
              relevance: 65,
              confidence: 66,
            },
          ],
        },
        isLoading: false,
        isError: false,
      }),
    },
    "@workspace/auth-web": {
      useAuth: () => ({ user: { firstName: "Sam", email: "sam@example.com" } }),
    },
    "@/components/ui/card": {
      Card: container(),
      CardContent: container(),
      CardHeader: container(),
      CardDescription: container(),
    },
    "@/components/ui/skeleton": { Skeleton: container() },
    "@/components/DataErrorState": { DataErrorState: container() },
    recharts: charts,
    "lucide-react": icons,
    "date-fns": { format: () => "Jan 2026" },
  });
  const html = renderToStaticMarkup(React.createElement(module.default));
  assert.equal((html.match(/<h1/g) ?? []).length, 1);
  assert.match(html, /<caption[^>]*>Average skill scores across 2 sessions<\/caption>/);
  assert.equal((html.match(/<th scope="row"/g) ?? []).length, 6);
  assert.equal((html.match(/<button type="button" aria-pressed=/g) ?? []).length, 6);
  assert.equal((html.match(/aria-controls="selected-skill-trend"/g) ?? []).length, 6);
  assert.match(html, /id="selected-skill-trend"[^>]*aria-live="polite"/);
  assert.match(html, /Grammar session trend/);
  assert.match(html, /Chronological scores, oldest to newest/);
  for (const [skill, score] of [
    ["Grammar", 71],
    ["Vocabulary", 72],
    ["Fluency", 73],
    ["Structure", 74],
    ["Relevance", 75],
    ["Confidence", 76],
  ]) {
    assert.match(html, new RegExp(`${skill}[\\s\\S]*?${score}`));
  }
});

test("Sonner wrapper receives the app theme and keeps readable dark classes", async () => {
  const module = await load(
    "../artifacts/speakup/src/components/ui/sonner.tsx",
    {
      react: React,
      "react/jsx-runtime": jsxRuntime,
      "@/components/ThemeProvider": { useTheme: () => ({ theme: "dark" }) },
      sonner: {
        Toaster: ({ theme, toastOptions }) =>
          React.createElement("div", {
            "data-theme": theme,
            "data-description-class": toastOptions.classNames.description,
            "data-cancel-class": toastOptions.classNames.cancelButton,
          }),
      },
    },
  );
  const html = renderToStaticMarkup(React.createElement(module.Toaster));
  assert.match(html, /data-theme="dark"/);
  assert.match(html, /dark:group-\[\.toast\]:text-foreground\/80/);
  assert.match(html, /group-\[\.toast\]:text-foreground/);
});

test("owned pages keep one h1, logical subsections, American Practice wording, retries, and XP thresholds", async () => {
  const pages = [
    "Dashboard",
    "Profile",
    "History",
    "Achievements",
    "Practice",
    "Coaching",
  ];
  const entries = await Promise.all(
    pages.map(async (page) => [
      page,
      await source(`../artifacts/speakup/src/pages/${page}.tsx`),
    ]),
  );
  for (const [page, input] of entries) {
    assert.equal((input.match(/<h1\b/g) ?? []).length, 1, `${page} h1 count`);
    assert.match(input, /<h2\b/, `${page} has an h2 subsection`);
    assert.doesNotMatch(
      input,
      /\bpractis(?:e|ed|ing)\b/i,
      `${page} uses American Practice wording`,
    );
  }
  const dashboard = entries.find(([page]) => page === "Dashboard")[1];
  assert.match(
    dashboard,
    /\(dashboard\.level - 1\) \* \(dashboard\.level - 1\) \* 100/,
  );
  assert.match(dashboard, /dashboard\.level \* dashboard\.level \* 100/);
  assert.match(dashboard, /onRetry=\{\(\) => void dashboardQuery\.refetch\(\)\}/);
  assert.match(dashboard, /onRetry=\{\(\) => void learning\.refetch\(\)\}/);
});
