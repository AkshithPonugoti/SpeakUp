import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { test } from "node:test";

const requireApi = createRequire(
  new URL("../artifacts/api-server/package.json", import.meta.url),
);
const { transform } = requireApi("esbuild");

async function load(relativePath, modules = {}, globals = {}) {
  const source = await readFile(new URL(relativePath, import.meta.url), "utf8");
  const { code } = await transform(source, { loader: "ts", format: "cjs" });
  const module = { exports: {} };
  const context = {
    module,
    exports: module.exports,
    require: (name) =>
      name in modules
        ? modules[name]
        : createRequire(new URL(relativePath, import.meta.url))(name),
    process,
    ...globals,
  };
  new Function(...Object.keys(context), code)(...Object.values(context));
  return module.exports;
}

const models = await load(
  "../artifacts/api-server/src/lib/ai-models.ts",
  {},
  { process: { env: {} } },
);

test("Gemini model defaults and configured order are explicit and stable", () => {
  assert.deepEqual([...models.parseGeminiModelChain()], [
    "gemini-2.0-flash",
    "gemini-1.5-flash",
  ]);
  assert.deepEqual(
    [...models.parseGeminiModelChain("gemini-2.5-pro, gemini-2.0-flash-001")],
    ["gemini-2.5-pro", "gemini-2.0-flash-001"],
  );
});

test("Gemini model configuration rejects empty, duplicate, floating, and unsafe chains", () => {
  for (const configured of [
    " ",
    "gemini-2.0-flash,",
    "gemini-2.0-flash,gemini-2.0-flash",
    "gemini-flash-latest",
    "gemini-2.0-flash-latest",
    "gemini-2.0-flash/../../secret",
    "gemini-1.0-a,gemini-1.1-b,gemini-1.2-c,gemini-1.3-d,gemini-1.4-e",
  ]) {
    assert.throws(() => models.parseGeminiModelChain(configured));
  }
});

test("Gemini operations try configured models in order and report the winner", async () => {
  const calls = [];
  const result = await models.withGeminiModelFallback(
    async (model) => {
      calls.push(model);
      if (model === "gemini-2.0-flash") throw new Error("quota");
      return "response";
    },
    ["gemini-2.0-flash", "gemini-1.5-flash"],
  );
  assert.deepEqual(calls, ["gemini-2.0-flash", "gemini-1.5-flash"]);
  assert.deepEqual(result, { value: "response", model: "gemini-1.5-flash" });
});

test("roleplay uses the shared Gemini chain before local/provider fallback", async () => {
  const calls = [];
  const configuredModels = await load(
    "../artifacts/api-server/src/lib/ai-models.ts",
    {},
    {
      process: {
        env: {
          GEMINI_MODEL_CHAIN: "gemini-2.0-flash,gemini-1.5-flash",
        },
      },
    },
  );
  const roleplay = await load(
    "../artifacts/api-server/src/lib/roleplay-ai.ts",
    {
      "./ai": {
        openaiClient: null,
        geminiClient: {
          models: {
            async generateContent(request) {
              calls.push(request.model);
              if (request.model === "gemini-2.0-flash")
                return { text: " " };
              return { text: "What happened next?" };
            },
          },
        },
      },
      "./ai-models": configuredModels,
    },
    { process: { env: { AI_PROVIDER: "gemini" } } },
  );
  const result = await roleplay.roleplayFollowup(
    { mode: "interview", scenario: "Interview", context: {} },
    [{ prompt: "Tell me more.", answer: "I led the launch.", source: "typed" }],
  );
  assert.deepEqual(calls, ["gemini-2.0-flash", "gemini-1.5-flash"]);
  assert.equal(result.provider, "gemini");
});

test("grading provenance records the Gemini model that succeeded", async () => {
  const calls = [];
  const environment = {
    GEMINI_API_KEY: "test-key",
    GEMINI_MODEL_CHAIN: "gemini-2.0-flash,gemini-1.5-flash",
    AI_PROVIDER: "gemini",
  };
  const configuredModels = await load(
    "../artifacts/api-server/src/lib/ai-models.ts",
    {},
    { process: { env: environment } },
  );
  const feedback = {
    summary: "A clear response.",
    strengths: [],
    weaknesses: [],
    improvements: [],
    grammarErrors: [],
    repeatedWords: [],
    fillerWords: [],
    missingConclusion: false,
    speakingLevel: "Intermediate",
    practiceRecommendation: "Keep practising.",
  };
  const ai = await load(
    "../artifacts/api-server/src/lib/ai.ts",
    {
      "@workspace/api-zod": {
        AnalyzeSessionResponse: {
          shape: {
            scores: { parse: (value) => value },
            feedback: { parse: (value) => value },
          },
        },
      },
      "./adaptive-progress": {},
      "./ai-models": configuredModels,
      "./logger": { logger: { info() {}, warn() {} } },
      "./rubrics": {
        getRubric: () => ({
          title: "General",
          criteria: "Clear communication",
          weights: {},
        }),
        weightedScore: () => 70,
        assessmentReliability: () => ({ level: "moderate", reasons: [] }),
      },
      "./transcription-timing": { selectProviderTiming: () => [] },
      openai: {
        __esModule: true,
        default: class {},
        toFile: async () => ({}),
      },
      "@google/genai": {
        GoogleGenAI: class {
          models = {
            generateContent: async (request) => {
              calls.push(request.model);
              if (request.model === "gemini-2.0-flash")
                return { text: "not valid JSON" };
              return {
                text: JSON.stringify({
                  scores: {
                    grammar: 70,
                    vocabulary: 70,
                    fluency: 70,
                    structure: 70,
                    relevance: 70,
                    confidence: 70,
                    overall: 70,
                  },
                  feedback,
                }),
              };
            },
          };
        },
      },
      "@anthropic-ai/sdk": class {},
    },
    { process: { env: environment } },
  );

  const result = await ai.analyzeSpeechWithFallback({
    topic: "Team communication",
    category: "General",
    difficulty: "medium",
    transcript:
      "Clear communication helps a team understand decisions and deliver useful work together every day.",
    durationSeconds: 20,
  });
  assert.deepEqual(calls, ["gemini-2.0-flash", "gemini-1.5-flash"]);
  assert.equal(result.gradingProvider, "gemini");
  assert.equal(result.gradingModel, "gemini-1.5-flash");
});
