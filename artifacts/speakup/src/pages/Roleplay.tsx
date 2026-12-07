import { useEffect, useRef, useState } from "react";
import { useAuth } from "@workspace/auth-web";
import {
  useInfiniteQuery,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import LearningContext from "@/components/LearningContext";
import RoleplayBriefExports, {
  ROLEPLAY_AUDIO_EXPORT_NOTICE,
} from "@/components/RoleplayBriefExports";
import { useSpeechSynthesis } from "@/hooks/use-speech-synthesis";
import {
  createRoleplayVoicePlayback,
  type RoleplayVoicePlaybackState,
} from "@/lib/roleplay-voice-playback";
type LatencyOrigin = "prompt_display" | "speech_end";
type Turn = {
  id: string;
  clientKey: string;
  turnNumber: number;
  prompt: string;
  answer: string;
  source: string;
  status: string;
  followup: string | null;
  provider: string | null;
  responseLatencyMs: number | null;
  latencyOrigin: LatencyOrigin | null;
};
type Conversation = {
  id: string;
  mode: string;
  scenario: string;
  maxTurns: number;
  status: string;
  openingPrompt: string;
  updatedAt: string;
  turns: Turn[];
  summary?: {
    summary: string;
    strengths: string[];
    improvements: string[];
    scores: Record<string, number> | null;
    limitation: string;
    provider: string;
  } | null;
};
type SavedConversation = Pick<
  Conversation,
  "id" | "mode" | "scenario" | "maxTurns" | "status" | "updatedAt"
>;
type ConversationPage = {
  items: SavedConversation[];
  nextOffset: number | null;
  hasMore: boolean;
};
type ResponseTiming = {
  responseLatencyMs: number;
  latencyOrigin: LatencyOrigin;
};
type VoiceProvider = "browser" | "openai" | "elevenlabs";
type VoiceSettings = {
  savedProvider: VoiceProvider;
  effectiveProvider: VoiceProvider;
  availableProviders: VoiceProvider[];
};
const MAX_RESPONSE_LATENCY_MS = 30 * 60 * 1000;
const MAX_REMOTE_VOICE_BYTES = 5 * 1024 * 1024;
function browserNow() {
  return typeof performance === "undefined" ? Date.now() : performance.now();
}
function formatLatency(milliseconds: number) {
  return milliseconds < 1000
    ? `${milliseconds} ms`
    : `${(milliseconds / 1000).toFixed(milliseconds < 10000 ? 1 : 0)} s`;
}
async function api<T>(
  path: string,
  body?: unknown,
  method = body === undefined ? "GET" : "POST",
): Promise<T> {
  const response = await fetch(
    `${import.meta.env.BASE_URL}api/roleplay${path}`,
    {
      credentials: "include",
      method,
      ...(body === undefined
        ? {}
        : {
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
          }),
    },
  );
  const result = await response.json();
  if (!response.ok)
    throw Error(result.error || "Could not save your conversation.");
  return result;
}
async function voiceSettings(signal: AbortSignal): Promise<VoiceSettings> {
  const response = await fetch(
    `${import.meta.env.BASE_URL}api/account/roleplay-voice`,
    { credentials: "include", signal },
  );
  const result = await response.json();
  if (!response.ok)
    throw Error(result.error || "Could not load your Roleplay voice setting.");
  return result;
}
async function roleplaySpeech(
  conversationId: string,
  promptNumber: number,
  signal: AbortSignal,
) {
  const response = await fetch(
    `${import.meta.env.BASE_URL}api/roleplay/${encodeURIComponent(conversationId)}/speech`,
    {
      credentials: "include",
      method: "POST",
      signal,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ promptNumber }),
    },
  );
  if (!response.ok) {
    let message = "Could not generate the Roleplay voice.";
    try {
      const result = await response.json();
      if (typeof result.error === "string") message = result.error;
    } catch {
      // Keep the bounded, user-safe fallback for non-JSON failures.
    }
    throw Error(message);
  }
  const declaredLength = Number(response.headers.get("Content-Length"));
  if (
    Number.isFinite(declaredLength) &&
    declaredLength > MAX_REMOTE_VOICE_BYTES
  )
    throw Error("Roleplay voice audio was too large to play.");
  const blob = await response.blob();
  if (!blob.size || blob.size > MAX_REMOTE_VOICE_BYTES)
    throw Error("Roleplay voice audio was invalid.");
  return blob;
}
export default function Roleplay() {
  const { user } = useAuth(),
    client = useQueryClient();
  const [id, setId] = useState(
      () =>
        new URLSearchParams(window.location.search).get("conversation") ?? "",
    ),
    [mode, setMode] = useState("interview"),
    [scenario, setScenario] = useState(
      "Job interview: explain a challenge you solved",
    ),
    [maxTurns, setMaxTurns] = useState(3),
    [answer, setAnswer] = useState(""),
    [source, setSource] = useState<"typed" | "recorded">("typed"),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState(""),
    [recording, setRecording] = useState(false),
    [deletingId, setDeletingId] = useState(""),
    [deleteMessage, setDeleteMessage] = useState(""),
    [muted, setMuted] = useState(false),
    [autoSpeak, setAutoSpeak] = useState(true),
    [spokenPromptKey, setSpokenPromptKey] = useState(""),
    [remotePlaybackState, setRemotePlaybackState] =
      useState<RoleplayVoicePlaybackState>("idle");
  const {
    supported: speechSupported,
    speaking: nativeSpeaking,
    speak,
    cancel: cancelSpeech,
  } = useSpeechSynthesis();
  const turnKey = useRef<string>(crypto.randomUUID()),
    createKey = useRef<string>(crypto.randomUUID()),
    recorder = useRef<MediaRecorder | null>(null),
    stream = useRef<MediaStream | null>(null),
    acquiringMicrophone = useRef(false),
    recordTimer = useRef<ReturnType<typeof setTimeout> | null>(null),
    promptTiming = useRef<{
      key: string;
      startedAt: number;
      origin: LatencyOrigin;
    } | null>(null),
    responseTiming = useRef<ResponseTiming | null>(null),
    submittedTimings = useRef(new Map<string, ResponseTiming>()),
    autoSpeechAttempts = useRef(new Set<string>()),
    alive = useRef(true),
    voiceProviderRef = useRef<VoiceProvider | undefined>(undefined),
    remoteVoice = useRef<ReturnType<typeof createRoleplayVoicePlayback> | null>(
      null,
    );
  if (!remoteVoice.current)
    remoteVoice.current = createRoleplayVoicePlayback({
      requestAudio: roleplaySpeech,
      createObjectUrl: (blob) => URL.createObjectURL(blob),
      revokeObjectUrl: (url) => URL.revokeObjectURL(url),
      createAudio: (url) => new Audio(url),
      onStateChange: (state) => {
        if (alive.current) setRemotePlaybackState(state);
      },
      onStarted: (key) => {
        if (alive.current) setSpokenPromptKey(key);
      },
      onEnded: (key) => markCoachSpeechEnded(key),
      onError: (error) => {
        if (alive.current) setMessage(error);
      },
    });
  const saved = useInfiniteQuery({
    queryKey: ["roleplay", user?.id],
    queryFn: ({ pageParam }) => {
      const query = new URLSearchParams({
        limit: "10",
        offset: String(pageParam),
      });
      return api<ConversationPage>(`?${query}`);
    },
    initialPageParam: 0,
    getNextPageParam: (page) =>
      page.hasMore && page.nextOffset !== null ? page.nextOffset : undefined,
    enabled: !!user,
  });
  const voice = useQuery({
    queryKey: ["account-roleplay-voice", user?.id],
    queryFn: ({ signal }) => voiceSettings(signal),
    enabled: !!user,
  });
  const current = useQuery({
    queryKey: ["roleplay", user?.id, id],
    queryFn: () => api<Conversation>(`/${encodeURIComponent(id)}`),
    enabled: !!user && !!id,
    refetchInterval: (query) =>
      query.state.data?.turns?.some((t) => t.status === "pending")
        ? 3000
        : false,
  });
  const conversation = current.data,
    history = conversation?.turns ?? [],
    last = history.at(-1),
    pending = last && last.status !== "complete",
    count = history.filter((t) => t.status === "complete").length,
    displayedPrompt = conversation
      ? pending
        ? last?.prompt
        : (last?.followup ?? conversation.openingPrompt)
      : undefined,
    activePrompt =
      conversation?.status === "active" &&
      count < conversation.maxTurns &&
      !pending
        ? displayedPrompt
        : undefined,
    promptKey =
      activePrompt && conversation ? `${conversation.id}:${count + 1}` : "";
  const effectiveVoice = voice.data?.effectiveProvider;
  const cloudVoice =
    effectiveVoice === "openai" || effectiveVoice === "elevenlabs";
  const voicePlaybackAvailable =
    effectiveVoice === "browser" ? speechSupported : cloudVoice;
  const coachSpeaking = nativeSpeaking || remotePlaybackState === "playing";
  const coachVoiceActive = coachSpeaking || remotePlaybackState === "loading";
  const savedConversations: SavedConversation[] = [];
  const savedIds = new Set<string>();
  for (const page of saved.data?.pages ?? []) {
    for (const item of page.items) {
      if (!savedIds.has(item.id)) {
        savedIds.add(item.id);
        savedConversations.push(item);
      }
    }
  }
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!pending) return;
    const interval = setInterval(() => setNow(Date.now()), 3000);
    return () => clearInterval(interval);
  }, [pending]);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      remoteVoice.current?.dispose();
      if (recordTimer.current) clearTimeout(recordTimer.current);
      if (recorder.current?.state === "recording") recorder.current.stop();
      stream.current?.getTracks().forEach((track) => track.stop());
    };
  }, []);
  useEffect(() => {
    if (last && last.status !== "complete") {
      setAnswer(last.answer);
      setSource(last.source === "recorded" ? "recorded" : "typed");
      turnKey.current = last.clientKey;
    } else if (last?.clientKey === turnKey.current) {
      setAnswer("");
      setSource("typed");
      turnKey.current = crypto.randomUUID();
    }
  }, [last?.id, last?.status]);
  useEffect(() => {
    cancelSpeech();
    remoteVoice.current?.setPrompt(promptKey);
    responseTiming.current = null;
    promptTiming.current = promptKey
      ? { key: promptKey, startedAt: browserNow(), origin: "prompt_display" }
      : null;
  }, [cancelSpeech, promptKey]);
  useEffect(() => {
    const previous = voiceProviderRef.current;
    voiceProviderRef.current = effectiveVoice;
    if (previous === undefined || previous === effectiveVoice) return;
    cancelSpeech();
    remoteVoice.current?.cancel(true);
  }, [cancelSpeech, effectiveVoice]);
  useEffect(() => {
    if (
      !promptKey ||
      !activePrompt ||
      effectiveVoice !== "browser" ||
      !autoSpeak ||
      muted ||
      !speechSupported ||
      autoSpeechAttempts.current.has(promptKey)
    )
      return;
    autoSpeechAttempts.current.add(promptKey);
    const key = promptKey;
    if (speak(activePrompt, () => markCoachSpeechEnded(key)))
      setSpokenPromptKey(key);
  }, [
    activePrompt,
    autoSpeak,
    effectiveVoice,
    muted,
    promptKey,
    speak,
    speechSupported,
  ]);
  function markCoachSpeechEnded(key: string) {
    if (!responseTiming.current && promptTiming.current?.key === key) {
      promptTiming.current.startedAt = browserNow();
      promptTiming.current.origin = "speech_end";
    }
  }
  function cancelCoachSpeech(clearRemoteCache = false) {
    cancelSpeech();
    remoteVoice.current?.cancel(clearRemoteCache);
  }
  function markResponseStarted() {
    const timing = promptTiming.current;
    if (!timing || responseTiming.current) return;
    responseTiming.current = {
      responseLatencyMs: Math.min(
        MAX_RESPONSE_LATENCY_MS,
        Math.max(0, Math.round(browserNow() - timing.startedAt)),
      ),
      latencyOrigin: timing.origin,
    };
  }
  function playPrompt() {
    if (!activePrompt || !promptKey || muted || !voicePlaybackAvailable) return;
    const key = promptKey;
    autoSpeechAttempts.current.add(key);
    if (cloudVoice && conversation) {
      void remoteVoice.current?.play({
        promptKey: key,
        conversationId: conversation.id,
        promptNumber: count + 1,
      });
      return;
    }
    if (
      effectiveVoice === "browser" &&
      speak(activePrompt, () => markCoachSpeechEnded(key))
    )
      setSpokenPromptKey(key);
  }
  function timingForSubmission(): ResponseTiming | null {
    const stored = submittedTimings.current.get(turnKey.current);
    if (stored) return stored;
    const persisted =
      last?.clientKey === turnKey.current &&
      typeof last.responseLatencyMs === "number" &&
      (last.latencyOrigin === "prompt_display" ||
        last.latencyOrigin === "speech_end")
        ? {
            responseLatencyMs: last.responseLatencyMs,
            latencyOrigin: last.latencyOrigin,
          }
        : null;
    const timing = responseTiming.current ?? persisted;
    if (timing) submittedTimings.current.set(turnKey.current, timing);
    return timing;
  }
  function submitReply() {
    const timing = timingForSubmission();
    return action(
      () =>
        api(`/${encodeURIComponent(id)}/turns`, {
          clientKey: turnKey.current,
          answer,
          source,
          responseLatencyMs: timing?.responseLatencyMs ?? null,
          latencyOrigin: timing?.latencyOrigin ?? null,
        }),
      true,
    );
  }
  function select(next: string) {
    cancelCoachSpeech(true);
    setId(next);
    setAnswer("");
    setSource("typed");
    setMessage("");
    turnKey.current = crypto.randomUUID();
    const url = new URL(window.location.href);
    next
      ? url.searchParams.set("conversation", next)
      : url.searchParams.delete("conversation");
    window.history.replaceState(null, "", url);
  }
  async function action(run: () => Promise<Conversation>, clear = false) {
    setBusy(true);
    setMessage("");
    try {
      const result = await run();
      client.setQueryData(["roleplay", user?.id, result.id], result);
      if (result.id !== id) select(result.id);
      if (clear && result.turns.at(-1)?.status === "complete") {
        setAnswer("");
        setSource("typed");
        turnKey.current = crypto.randomUUID();
      }
      await client.invalidateQueries({
        queryKey: ["roleplay", user?.id],
        exact: true,
      });
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not save.");
      if (id) await current.refetch();
    } finally {
      setBusy(false);
    }
  }
  async function deleteConversation(conversation: SavedConversation) {
    const confirmed = window.confirm(
      `Delete "${conversation.scenario}"? This permanently removes the conversation and its saved replies.`,
    );
    if (!confirmed) return;
    setDeletingId(conversation.id);
    setDeleteMessage("");
    let deleted = false;
    try {
      await api<{ deleted: true }>(
        `/${encodeURIComponent(conversation.id)}`,
        undefined,
        "DELETE",
      );
      deleted = true;
      if (id === conversation.id) {
        select("");
        client.removeQueries({
          queryKey: ["roleplay", user?.id, conversation.id],
          exact: true,
        });
      }
      await client.invalidateQueries({
        queryKey: ["roleplay", user?.id],
        exact: true,
      });
      setMessage("Conversation deleted.");
    } catch (error) {
      setDeleteMessage(
        deleted
          ? "Conversation was deleted, but the saved list could not refresh. Retry loading it."
          : error instanceof Error
            ? error.message
            : "Conversation could not be deleted.",
      );
    } finally {
      setDeletingId("");
    }
  }
  async function startRecording() {
    if (
      !alive.current ||
      acquiringMicrophone.current ||
      busy ||
      Boolean(deletingId) ||
      recorder.current?.state === "recording"
    )
      return;
    cancelCoachSpeech();
    acquiringMicrophone.current = true;
    setBusy(true);
    setMessage("");
    try {
      const input = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (!alive.current) {
        input.getTracks().forEach((track) => track.stop());
        return;
      }
      stream.current = input;
      const mime = ["audio/webm", "audio/mp4", "audio/ogg"].find((type) =>
        MediaRecorder.isTypeSupported(type),
      );
      if (!mime)
        throw Error(
          "This browser cannot record supported audio. Type your reply instead.",
        );
      const media = new MediaRecorder(input, { mimeType: mime }),
        chunks: Blob[] = [];
      recorder.current = media;
      media.ondataavailable = (event) => {
        if (event.data.size) chunks.push(event.data);
      };
      media.onstop = async () => {
        input.getTracks().forEach((track) => track.stop());
        if (recordTimer.current) clearTimeout(recordTimer.current);
        if (!alive.current) return;
        setRecording(false);
        setBusy(true);
        setMessage("Transcribing your recorded reply…");
        try {
          const blob = new Blob(chunks, { type: mime });
          if (blob.size > 9 * 1024 * 1024)
            throw Error("Recording is too large. Record a shorter reply.");
          const audioBase64 = await new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result).split(",")[1]);
            reader.onerror = reject;
            reader.readAsDataURL(blob);
          });
          const result = await api<{ answer: string }>("/transcribe", {
            audioBase64,
            mimeType: mime,
          });
          if (alive.current) {
            setAnswer(result.answer);
            setSource("recorded");
            setMessage(
              `Transcript ready. Review it before submitting. ${ROLEPLAY_AUDIO_EXPORT_NOTICE}`,
            );
          }
        } catch (error) {
          if (alive.current)
            setMessage(
              error instanceof Error
                ? error.message
                : "Transcription failed. Type your reply or try again.",
            );
        } finally {
          if (alive.current) setBusy(false);
        }
      };
      media.start();
      markResponseStarted();
      setRecording(true);
      recordTimer.current = setTimeout(() => {
        if (media.state === "recording") media.stop();
      }, 60000);
    } catch (error) {
      stream.current?.getTracks().forEach((track) => track.stop());
      if (alive.current)
        setMessage(
          error instanceof Error
            ? error.message
            : "Microphone unavailable. Type your reply.",
        );
    } finally {
      acquiringMicrophone.current = false;
      if (alive.current) setBusy(false);
    }
  }
  return (
    <div className="mx-auto max-w-4xl space-y-6 p-5 md:p-8">
      <header>
        <h1 className="text-fluid-page-title font-bold">
          Interactive roleplay
        </h1>
        <p className="mt-2 text-muted-foreground">
          Practice three to five replies. Your private conversation is saved so
          you can resume after refreshing.
        </p>
        <p className="mt-4 rounded-xl border border-primary/30 bg-primary/5 p-4 text-sm">
          <strong>Audio and transcription notice:</strong>{" "}
          {ROLEPLAY_AUDIO_EXPORT_NOTICE}
        </p>
      </header>
      <LearningContext />
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant="outline"
          disabled={busy || recording || Boolean(deletingId)}
          onClick={() => select("")}
        >
          Start another conversation
        </Button>
      </div>
      <section
        aria-labelledby="saved-conversations-heading"
        className="space-y-3"
      >
        <h2 id="saved-conversations-heading" className="text-xl font-semibold">
          Saved conversations
        </h2>
        {saved.isLoading && <p role="status">Loading saved conversations…</p>}
        {saved.isError && !saved.data && (
          <p role="alert">
            Saved conversations could not load.{" "}
            <button
              type="button"
              className="underline"
              onClick={() => saved.refetch()}
            >
              Retry
            </button>
          </p>
        )}
        {!saved.isLoading && !saved.isError && !savedConversations.length && (
          <p className="text-sm text-muted-foreground">
            No saved conversations yet.
          </p>
        )}
        {!!savedConversations.length && (
          <ul className="space-y-3">
            {savedConversations.map((savedConversation) => (
              <li
                key={savedConversation.id}
                className="flex flex-col gap-3 rounded-xl border bg-card p-4 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0">
                  <p className="break-words font-medium">
                    {savedConversation.scenario}
                  </p>
                  <p className="mt-1 text-sm text-muted-foreground">
                    <span className="capitalize">
                      {savedConversation.status}
                    </span>
                    {" · "}
                    <span className="capitalize">{savedConversation.mode}</span>
                    {" · "}
                    <time dateTime={savedConversation.updatedAt}>
                      {new Date(
                        savedConversation.updatedAt,
                      ).toLocaleDateString()}
                    </time>
                  </p>
                </div>
                <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row">
                  <Button
                    type="button"
                    variant="outline"
                    className="w-full sm:w-auto"
                    aria-current={
                      id === savedConversation.id ? "true" : undefined
                    }
                    aria-label={`Resume ${savedConversation.scenario}`}
                    disabled={busy || recording || Boolean(deletingId)}
                    onClick={() => select(savedConversation.id)}
                  >
                    Resume
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    className="w-full text-destructive sm:w-auto"
                    aria-label={`Delete ${savedConversation.scenario}`}
                    disabled={busy || recording || Boolean(deletingId)}
                    onClick={() => deleteConversation(savedConversation)}
                  >
                    {deletingId === savedConversation.id
                      ? "Deleting…"
                      : "Delete"}
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
        {saved.isFetchNextPageError && (
          <p role="alert">
            Older conversations could not load. Use the button below to retry.
          </p>
        )}
        {saved.isRefetchError && !saved.isFetchNextPageError && (
          <p role="alert">
            Saved conversations could not refresh.{" "}
            <button
              type="button"
              className="underline"
              onClick={() => saved.refetch()}
            >
              Retry
            </button>
          </p>
        )}
        {saved.hasNextPage && (
          <Button
            type="button"
            variant="outline"
            disabled={saved.isFetchingNextPage || Boolean(deletingId)}
            onClick={() => saved.fetchNextPage()}
          >
            {saved.isFetchingNextPage
              ? "Loading older conversations…"
              : saved.isFetchNextPageError
                ? "Retry loading older conversations"
                : "Load older conversations"}
          </Button>
        )}
        {deleteMessage && <p role="alert">{deleteMessage}</p>}
      </section>
      {!id ? (
        <section className="rounded-2xl border bg-card p-5 space-y-4">
          <h2 className="text-xl font-semibold">Start a conversation</h2>
          <label className="block text-sm">
            Mode
            <select
              className="mt-1 block w-full rounded-lg border bg-background p-2"
              disabled={busy || recording || Boolean(deletingId)}
              value={mode}
              onChange={(e) => setMode(e.target.value)}
            >
              <option value="interview">Interview</option>
              <option value="conversation">Everyday conversation</option>
            </select>
          </label>
          <label className="block text-sm">
            Scenario
            <textarea
              className="mt-1 block w-full rounded-lg border bg-background p-3"
              rows={3}
              maxLength={500}
              disabled={busy || recording || Boolean(deletingId)}
              value={scenario}
              onChange={(e) => setScenario(e.target.value)}
            />
          </label>
          <label className="block text-sm">
            Number of replies
            <select
              className="mt-1 block w-full rounded-lg border bg-background p-2"
              disabled={busy || recording || Boolean(deletingId)}
              value={maxTurns}
              onChange={(e) => setMaxTurns(Number(e.target.value))}
            >
              {[3, 4, 5].map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </label>
          <Button
            type="button"
            disabled={
              busy ||
              recording ||
              Boolean(deletingId) ||
              scenario.trim().length < 3
            }
            onClick={() =>
              action(() =>
                api("", {
                  mode,
                  scenario,
                  maxTurns,
                  clientKey: createKey.current,
                }).then((c) => {
                  createKey.current = crypto.randomUUID();
                  return c as Conversation;
                }),
              )
            }
          >
            {busy ? "Starting…" : "Start roleplay"}
          </Button>
        </section>
      ) : current.isLoading ? (
        <p role="status">Loading your conversation…</p>
      ) : current.isError ? (
        <p role="alert">
          Conversation could not load.{" "}
          <button
            type="button"
            className="underline"
            onClick={() => current.refetch()}
          >
            Retry
          </button>
        </p>
      ) : (
        conversation && (
          <section className="space-y-5">
            <h2 className="text-xl font-semibold">{conversation.scenario}</h2>
            <p className="text-sm text-muted-foreground">
              {count}/{conversation.maxTurns} replies completed ·{" "}
              {conversation.mode}
            </p>
            <ol className="space-y-4">
              {history.map((turn) => (
                <li
                  key={turn.id}
                  className="rounded-xl border bg-card p-4 space-y-3"
                >
                  <p className="text-xs font-semibold text-primary">
                    Coach · turn {turn.turnNumber}
                  </p>
                  <p>{turn.prompt}</p>
                  <p className="text-xs font-semibold">
                    Your reply ·{" "}
                    {turn.source === "recorded"
                      ? "recorded transcript"
                      : "typed · language only"}
                  </p>
                  <p className="whitespace-pre-wrap break-words text-sm">
                    {turn.answer}
                  </p>
                  {typeof turn.responseLatencyMs === "number" &&
                    (turn.latencyOrigin === "prompt_display" ||
                      turn.latencyOrigin === "speech_end") && (
                      <p className="text-xs text-muted-foreground">
                        Interaction timing estimate:{" "}
                        {formatLatency(turn.responseLatencyMs)} from{" "}
                        {turn.latencyOrigin === "speech_end"
                          ? "coach speech ending"
                          : "prompt display"}
                        . This is not a performance score.
                      </p>
                    )}
                  {turn.status !== "complete" && (
                    <p role="status" className="text-sm">
                      {turn.status === "pending"
                        ? "Generating follow-up…"
                        : "Your reply is saved. Retry generation below."}
                    </p>
                  )}
                </li>
              ))}
            </ol>
            {conversation.status === "finished" && conversation.summary ? (
              <div className="rounded-xl border bg-primary/5 p-5 space-y-3">
                <h3 className="font-semibold">Conversation feedback</h3>
                <p>{conversation.summary.summary}</p>
                {conversation.summary.scores && (
                  <dl className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    {Object.entries(conversation.summary.scores).map(
                      ([skill, score]) => (
                        <div key={skill}>
                          <dt className="capitalize text-sm">{skill}</dt>
                          <dd className="font-bold">{score}/100</dd>
                        </div>
                      ),
                    )}
                  </dl>
                )}
                {conversation.summary.strengths.map((s, i) => (
                  <p key={`s${i}`} className="text-sm">
                    Strength: {s}
                  </p>
                ))}
                {conversation.summary.improvements.map((s, i) => (
                  <p key={`i${i}`} className="text-sm">
                    Try next: {s}
                  </p>
                ))}
                <p className="text-xs text-muted-foreground">
                  {conversation.summary.limitation}
                </p>
                <RoleplayBriefExports conversationId={conversation.id} />
              </div>
            ) : (
              <>
                {count < conversation.maxTurns && (
                  <div className="rounded-xl border bg-card p-5 space-y-4">
                    <h3 className="text-sm font-semibold text-primary">
                      {count ? "Follow-up" : "Opening prompt"}
                    </h3>
                    <p className="font-semibold">{displayedPrompt}</p>
                    <div className="flex flex-wrap gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        disabled={
                          !voicePlaybackAvailable ||
                          muted ||
                          busy ||
                          recording ||
                          Boolean(pending)
                        }
                        onClick={() =>
                          coachVoiceActive ? cancelCoachSpeech() : playPrompt()
                        }
                      >
                        {remotePlaybackState === "loading"
                          ? "Cancel voice"
                          : coachSpeaking
                            ? "Stop speaking"
                            : spokenPromptKey === promptKey
                              ? "Replay prompt"
                              : "Speak prompt"}
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        aria-pressed={muted}
                        disabled={!voicePlaybackAvailable}
                        onClick={() => {
                          const next = !muted;
                          setMuted(next);
                          if (next) cancelCoachSpeech();
                        }}
                      >
                        {muted ? "Unmute coach" : "Mute coach"}
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        aria-pressed={effectiveVoice === "browser" && autoSpeak}
                        disabled={
                          effectiveVoice !== "browser" || !speechSupported
                        }
                        onClick={() => {
                          const next = !autoSpeak;
                          setAutoSpeak(next);
                          if (!next) cancelCoachSpeech();
                        }}
                      >
                        Auto-speak:{" "}
                        {cloudVoice
                          ? "manual for cloud voice"
                          : autoSpeak
                            ? "on"
                            : "off"}
                      </Button>
                    </div>
                    {voice.isLoading && (
                      <p
                        role="status"
                        className="text-xs text-muted-foreground"
                      >
                        Loading your Roleplay voice setting...
                      </p>
                    )}
                    {voice.isError && (
                      <p role="alert" className="text-xs text-muted-foreground">
                        Your voice setting could not load. Read the prompt or{" "}
                        <button
                          type="button"
                          className="underline"
                          onClick={() => voice.refetch()}
                        >
                          retry
                        </button>
                        .
                      </p>
                    )}
                    {effectiveVoice === "browser" && !speechSupported && (
                      <p className="text-xs text-muted-foreground">
                        Speech playback is not supported in this browser. You
                        can continue by reading the prompt.
                      </p>
                    )}
                    {cloudVoice && (
                      <p className="text-xs text-muted-foreground">
                        Cloud voice is generated only when you press Speak and
                        may incur provider charges. Replay uses the cached audio
                        for this prompt.
                      </p>
                    )}
                    <label className="block text-sm">
                      Your reply
                      <textarea
                        className="mt-2 block w-full rounded-lg border bg-background p-3"
                        rows={5}
                        maxLength={8000}
                        value={answer}
                        disabled={
                          busy ||
                          recording ||
                          Boolean(deletingId) ||
                          Boolean(pending)
                        }
                        onChange={(e) => {
                          markResponseStarted();
                          setAnswer(e.target.value);
                          setSource("typed");
                        }}
                      />
                    </label>
                    <p className="text-xs text-muted-foreground">
                      {source === "recorded"
                        ? "Recorded transcript. Editing switches this to a typed language-only reply."
                        : "Typed replies receive language-only feedback."}{" "}
                      Recording stops after 60 seconds. SpeakUp does not retain
                      learner reply audio; recorded replies are sent transiently
                      to configured transcription provider(s), whose terms
                      apply.
                    </p>
                    <div className="flex flex-wrap gap-2">
                      {!pending && (
                        <Button
                          type="button"
                          variant="outline"
                          disabled={busy || Boolean(deletingId)}
                          onClick={() =>
                            recording
                              ? recorder.current?.stop()
                              : startRecording()
                          }
                        >
                          {recording ? "Stop recording" : "Record a reply"}
                        </Button>
                      )}
                      <Button
                        type="button"
                        disabled={
                          busy ||
                          recording ||
                          Boolean(deletingId) ||
                          !answer.trim() ||
                          Boolean(
                            pending &&
                            last?.status === "pending" &&
                            now - new Date(conversation.updatedAt).getTime() <
                              120000,
                          )
                        }
                        onClick={submitReply}
                      >
                        {busy
                          ? "Saving…"
                          : pending
                            ? "Retry saved reply"
                            : "Submit reply"}
                      </Button>
                    </div>
                  </div>
                )}
                <Button
                  type="button"
                  disabled={
                    busy ||
                    recording ||
                    Boolean(deletingId) ||
                    count < 3 ||
                    Boolean(pending)
                  }
                  onClick={() =>
                    action(() => api(`/${encodeURIComponent(id)}/finish`, {}))
                  }
                >
                  {busy
                    ? "Finishing…"
                    : `Finish and review${count < 3 ? " (three replies required)" : ""}`}
                </Button>
                <p className="text-xs text-muted-foreground">
                  Feedback uses the conversation text. It cannot assess acoustic
                  listening, interruptions, pronunciation, or speaking mastery.
                </p>
              </>
            )}
          </section>
        )
      )}
      <p role="status" aria-live="polite" className="text-sm">
        {message}
      </p>
    </div>
  );
}
