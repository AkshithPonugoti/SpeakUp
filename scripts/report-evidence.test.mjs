import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";

const requireApi = createRequire(
  new URL("../artifacts/api-server/package.json", import.meta.url),
);
const { transform } = requireApi("esbuild");

async function load(path) {
  const source = await readFile(new URL(path, import.meta.url), "utf8");
  const { code } = await transform(source, { loader: "ts", format: "cjs" });
  const module = { exports: {} };
  const localRequire = createRequire(new URL(path, import.meta.url));
  new Function("module", "exports", "require", code)(
    module,
    module.exports,
    localRequire,
  );
  return module.exports;
}

const tools = await load("../artifacts/speakup/src/lib/report-tools.ts");

test("evidence quotes must be exact transcript substrings", () => {
  const transcript = "I think, like, we should probably do this. Then we did it.";
  assert.equal(tools.isExactTranscriptQuote(transcript, "like, we should probably"), true);
  assert.equal(tools.isExactTranscriptQuote(transcript, "we should probably do this"), true);
  assert.equal(tools.isExactTranscriptQuote(transcript, "we should do this"), false);
  assert.equal(tools.isExactTranscriptQuote(transcript, ""), false);
  assert.deepEqual(tools.findEvidenceOccurrences(transcript, "not present"), []);
  assert.deepEqual(tools.evidenceForDisplay(transcript, "fabricated quote"), {
    quote: "fabricated quote",
    occurrences: 0,
    valid: false,
  });
  assert.deepEqual(tools.evidenceForDisplay("", "quote"), {
    quote: "quote",
    occurrences: 0,
    valid: false,
  });
});

test("repeated evidence occurrences are located without guessing the wrong one", () => {
  const transcript = "I was ready. I was ready. I was calm.";
  const occ = tools.findEvidenceOccurrences(transcript, "I was ready.");
  assert.equal(occ.length, 2);
  assert.deepEqual(occ[0], { quote: "I was ready.", start: 0, end: 12 });
  assert.deepEqual(occ[1], { quote: "I was ready.", start: 13, end: 25 });
  assert.deepEqual(tools.resolveEvidenceLocation(transcript, "I was ready.", 0), occ[0]);
  assert.deepEqual(tools.resolveEvidenceLocation(transcript, "I was ready.", 1), occ[1]);
  assert.deepEqual(tools.resolveEvidenceLocation(transcript, "I was ready.", 99), occ[1]);
  assert.equal(tools.resolveEvidenceLocation(transcript, "missing", 0), null);
});

test("unicode evidence matching preserves exact text", () => {
  const transcript = "Naïve résumé — café costs ₹500.";
  assert.equal(tools.isExactTranscriptQuote(transcript, "résumé — café"), true);
  assert.deepEqual(tools.findEvidenceOccurrences(transcript, "₹500")[0].quote, "₹500");
});
