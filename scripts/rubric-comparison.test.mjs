import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";

const requireApi = createRequire(
  new URL("../artifacts/api-server/package.json", import.meta.url),
);
const { transform } = requireApi("esbuild");

const source = await readFile(
  new URL("../artifacts/speakup/src/lib/report-tools.ts", import.meta.url),
  "utf8",
);
const { code } = await transform(source, { loader: "ts", format: "cjs" });
const module = { exports: {} };
new Function("module", "exports", code)(module, module.exports);
const { compareAttempts, rubricVersionLabel, LEGACY_RUBRIC_LABEL } =
  module.exports;

const attempt = (overrides = {}) => ({
  topic: "Tell me about a teamwork challenge",
  practiceMode: "interview",
  rubricVersion: "2026-10-v1",
  ...overrides,
});

test("same topic, mode and explicit rubric version allow score deltas", () => {
  const current = attempt();
  const previous = attempt();
  const result = compareAttempts(current, previous);
  assert.equal(result.topicMatches, true);
  assert.equal(result.modeMatches, true);
  assert.equal(result.rubricMatches, true);
  assert.equal(result.canShowScores, true);
  assert.equal(result.canShowDeltas, true);
  assert.equal(result.currentRubricLabel, "Rubric 2026-10-v1");
  assert.equal(result.previousRubricLabel, "Rubric 2026-10-v1");
});

test("different explicit rubric versions suppress deltas but allow a neutral side-by-side", () => {
  const current = attempt({ rubricVersion: "2026-10-v1" });
  const previous = attempt({ rubricVersion: "2026-01-v0" });
  const result = compareAttempts(current, previous);
  assert.equal(result.topicMatches, true);
  assert.equal(result.modeMatches, true);
  assert.equal(result.rubricMatches, false);
  assert.equal(result.canShowScores, true);
  assert.equal(result.canShowDeltas, false);
  assert.equal(result.currentRubricLabel, "Rubric 2026-10-v1");
  assert.equal(result.previousRubricLabel, "Rubric 2026-01-v0");
});

test("legacy reports without a version never claim comparable deltas", () => {
  const legacy = attempt({ rubricVersion: null });
  const current = attempt({ rubricVersion: "2026-10-v1" });
  const mixed = compareAttempts(current, legacy);
  assert.equal(mixed.rubricMatches, false);
  assert.equal(mixed.canShowScores, true);
  assert.equal(mixed.canShowDeltas, false);
  assert.equal(mixed.previousRubricLabel, LEGACY_RUBRIC_LABEL);

  const bothLegacy = compareAttempts(legacy, attempt({ rubricVersion: null }));
  assert.equal(bothLegacy.rubricMatches, false);
  assert.equal(bothLegacy.canShowScores, true);
  assert.equal(bothLegacy.canShowDeltas, false);
});

test("different topics are not shown as a score comparison", () => {
  const result = compareAttempts(
    attempt({ topic: "Explain a useful study method" }),
    attempt({ topic: "Tell me about a teamwork challenge" }),
  );
  assert.equal(result.topicMatches, false);
  assert.equal(result.canShowScores, false);
  assert.equal(result.canShowDeltas, false);
});

test("different practice modes are not shown as a score comparison", () => {
  const result = compareAttempts(
    attempt({ practiceMode: "presentation" }),
    attempt({ practiceMode: "interview" }),
  );
  assert.equal(result.modeMatches, false);
  assert.equal(result.canShowScores, false);
  assert.equal(result.canShowDeltas, false);
});

test("topic matching ignores case and surrounding whitespace", () => {
  const result = compareAttempts(
    attempt({ topic: "  teamwork   challenge " }),
    attempt({ topic: "Teamwork Challenge" }),
  );
  assert.equal(result.topicMatches, true);
});

test("version labels distinguish versioned and legacy reports", () => {
  assert.equal(rubricVersionLabel("2026-10-v1"), "Rubric 2026-10-v1");
  assert.equal(rubricVersionLabel(null), LEGACY_RUBRIC_LABEL);
  assert.equal(rubricVersionLabel(undefined), LEGACY_RUBRIC_LABEL);
});
