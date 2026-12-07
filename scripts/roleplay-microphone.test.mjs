import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
const require = createRequire(
  new URL("../artifacts/api-server/package.json", import.meta.url),
);
function walk(node, predicate) {
  if (!node || typeof node !== "object") return [];
  const children = Array.isArray(node) ? node : [node.props?.children];
  return [
    ...(!Array.isArray(node) && predicate(node) ? [node] : []),
    ...children.flatMap((child) => walk(child, predicate)),
  ];
}
async function fixture() {
  let settle,
    rejectPermission,
    requests = 0,
    constructed = 0,
    stopped = 0,
    speechCancellations = 0,
    unmounted = false,
    lateUpdates = 0,
    index = 0,
    effectIndex = 0;
  const permission = new Promise((resolve, reject) => {
    settle = resolve;
    rejectPermission = reject;
  });
  const states = [],
    effects = [],
    events = [];
  const speech = {
    supported: false,
    speaking: false,
    speak: () => false,
    cancel() {
      speechCancellations++;
      events.push("speech-cancel");
    },
  };
  const react = {
    useState(initial) {
      const slot = index++;
      if (!(slot in states))
        states[slot] = typeof initial === "function" ? initial() : initial;
      return [
        states[slot],
        (value) => {
          if (unmounted) lateUpdates++;
          states[slot] =
            typeof value === "function" ? value(states[slot]) : value;
        },
      ];
    },
    useRef(initial) {
      const slot = index++;
      return (states[slot] ??= { current: initial });
    },
    useEffect(callback, deps) {
      const slot = effectIndex++,
        old = effects[slot];
      if (!old || deps.some((value, i) => value !== old.deps[i])) {
        old?.cleanup?.();
        effects[slot] = { deps, cleanup: callback() };
      }
    },
  };
  const jsx = (type, props) => ({ type, props });
  const modules = {
    react: react,
    "react/jsx-runtime": { jsx, jsxs: jsx },
    "@workspace/auth-web": { useAuth: () => ({ user: { id: "owner" } }) },
    "@tanstack/react-query": {
      useQueryClient: () => ({}),
      useInfiniteQuery: () => ({
        data: { pages: [] },
        isLoading: false,
        isError: false,
        isFetchNextPageError: false,
        isFetchingNextPage: false,
        hasNextPage: false,
      }),
      useQuery: ({ queryKey }) => ({
        data:
          queryKey.length === 2
            ? []
            : {
                id: "conversation",
                scenario: "Interview",
                mode: "interview",
                maxTurns: 3,
                status: "active",
                openingPrompt: "Tell me about yourself.",
                turns: [],
              },
      }),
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
      createRoleplayVoicePlayback: () => ({
        cancel() {},
        dispose() {},
        play: async () => false,
        setPrompt() {},
      }),
    },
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
  class Recorder {
    static isTypeSupported() {
      return true;
    }
    constructor() {
      constructed++;
      this.state = "inactive";
    }
    start() {
      this.state = "recording";
    }
    stop() {
      this.state = "inactive";
    }
  }
  const mod = { exports: {} };
  const context = {
    module: mod,
    exports: mod.exports,
    require: (name) => {
      if (name in modules) return modules[name];
      throw Error(name);
    },
    window: { location: { search: "?conversation=conversation" } },
    navigator: {
      mediaDevices: {
        getUserMedia() {
          requests++;
          events.push("microphone");
          return permission;
        },
      },
    },
    MediaRecorder: Recorder,
    setTimeout: () => 1,
    clearTimeout() {},
  };
  new Function(...Object.keys(context), code)(...Object.values(context));
  function render() {
    index = 0;
    effectIndex = 0;
    return mod.exports.default();
  }
  const record = () =>
    walk(
      render(),
      (node) =>
        node.type === "Button" && node.props.children === "Record a reply",
    )[0];
  return {
    record,
    resolve() {
      settle({
        getTracks: () => [
          {
            stop() {
              stopped++;
            },
          },
        ],
      });
    },
    reject() {
      rejectPermission(Error("Permission denied"));
    },
    unmount() {
      unmounted = true;
      effects.forEach((effect) => effect.cleanup?.());
    },
    counts: () => ({
      requests,
      constructed,
      stopped,
      lateUpdates,
      speechCancellations,
    }),
    events: () => events,
  };
}
test("roleplay synchronously guards repeated microphone requests while permission is pending", async () => {
  const f = await fixture(),
    button = f.record();
  const first = button.props.onClick(),
    second = button.props.onClick();
  assert.equal(f.counts().requests, 1);
  assert.deepEqual(f.events().slice(-2), ["speech-cancel", "microphone"]);
  assert.equal(f.record().props.disabled, true);
  f.resolve();
  await Promise.all([first, second]);
  f.unmount();
});
test("roleplay stops a permission stream resolving after unmount without starting recording or updating state", async () => {
  const f = await fixture();
  const pending = f.record().props.onClick();
  f.unmount();
  f.resolve();
  await pending;
  assert.deepEqual(f.counts(), {
    requests: 1,
    constructed: 0,
    stopped: 1,
    lateUpdates: 0,
    speechCancellations: 2,
  });
});
test("roleplay ignores permission rejection after unmount", async () => {
  const f = await fixture();
  const pending = f.record().props.onClick();
  f.unmount();
  f.reject();
  await pending;
  assert.equal(f.counts().lateUpdates, 0);
});
