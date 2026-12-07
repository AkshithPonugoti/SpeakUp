export type RoleplayVoicePlaybackState = "idle" | "loading" | "playing";

type PlaybackAudio = {
  currentTime: number;
  src: string;
  onended: HTMLAudioElement["onended"];
  onerror: HTMLAudioElement["onerror"];
  play(): Promise<void> | void;
  pause(): void;
  load?(): void;
};

type PlaybackRequest = {
  promptKey: string;
  conversationId: string;
  promptNumber: number;
};

type PlaybackDependencies = {
  requestAudio(
    conversationId: string,
    promptNumber: number,
    signal: AbortSignal,
  ): Promise<Blob>;
  createObjectUrl(blob: Blob): string;
  revokeObjectUrl(url: string): void;
  createAudio(url: string): PlaybackAudio;
  onStateChange(state: RoleplayVoicePlaybackState): void;
  onStarted(promptKey: string): void;
  onEnded(promptKey: string): void;
  onError(message: string): void;
};

function aborted(error: unknown) {
  return error instanceof DOMException
    ? error.name === "AbortError"
    : (error as { name?: unknown } | null)?.name === "AbortError";
}

export function createRoleplayVoicePlayback(
  dependencies: PlaybackDependencies,
) {
  let activePromptKey = "";
  let generation = 0;
  let disposed = false;
  let state: RoleplayVoicePlaybackState = "idle";
  let pending: {
    promptKey: string;
    generation: number;
    controller: AbortController;
    promise: Promise<boolean>;
  } | null = null;
  let cached: {
    promptKey: string;
    url: string;
    audio: PlaybackAudio;
  } | null = null;

  function setState(next: RoleplayVoicePlaybackState) {
    if (state === next) return;
    state = next;
    dependencies.onStateChange(next);
  }

  function releaseCache() {
    if (!cached) return;
    cached.audio.onended = null;
    cached.audio.onerror = null;
    cached.audio.pause();
    cached.audio.src = "";
    cached.audio.load?.();
    dependencies.revokeObjectUrl(cached.url);
    cached = null;
  }

  function cancel(clearCache = false) {
    generation += 1;
    pending?.controller.abort();
    pending = null;
    if (cached) {
      cached.audio.onended = null;
      cached.audio.onerror = null;
      cached.audio.pause();
    }
    setState("idle");
    if (clearCache) releaseCache();
  }

  function setPrompt(promptKey: string) {
    if (activePromptKey === promptKey) return;
    cancel(true);
    activePromptKey = promptKey;
  }

  function play(request: PlaybackRequest): Promise<boolean> {
    if (disposed || !request.promptKey || request.promptKey !== activePromptKey)
      return Promise.resolve(false);
    if (pending?.promptKey === request.promptKey) return pending.promise;
    if (state === "playing") return Promise.resolve(false);

    const currentGeneration = ++generation;
    const controller = new AbortController();
    setState("loading");
    const promise = (async () => {
      try {
        let entry = cached;
        if (!entry || entry.promptKey !== request.promptKey) {
          const blob = await dependencies.requestAudio(
            request.conversationId,
            request.promptNumber,
            controller.signal,
          );
          if (
            disposed ||
            controller.signal.aborted ||
            currentGeneration !== generation ||
            request.promptKey !== activePromptKey
          )
            return false;
          const url = dependencies.createObjectUrl(blob);
          entry = {
            promptKey: request.promptKey,
            url,
            audio: dependencies.createAudio(url),
          };
          cached = entry;
        }

        const currentEntry = entry;
        currentEntry.audio.onended = () => {
          if (
            disposed ||
            currentGeneration !== generation ||
            cached !== currentEntry ||
            activePromptKey !== request.promptKey
          )
            return;
          setState("idle");
          dependencies.onEnded(request.promptKey);
        };
        currentEntry.audio.onerror = () => {
          if (
            disposed ||
            currentGeneration !== generation ||
            cached !== currentEntry
          )
            return;
          setState("idle");
          dependencies.onError("Roleplay voice audio could not play.");
        };
        currentEntry.audio.currentTime = 0;
        await currentEntry.audio.play();
        if (
          disposed ||
          controller.signal.aborted ||
          currentGeneration !== generation ||
          request.promptKey !== activePromptKey
        ) {
          currentEntry.audio.pause();
          return false;
        }
        setState("playing");
        dependencies.onStarted(request.promptKey);
        return true;
      } catch (error) {
        if (
          !disposed &&
          !controller.signal.aborted &&
          currentGeneration === generation &&
          !aborted(error)
        ) {
          setState("idle");
          dependencies.onError(
            error instanceof Error
              ? error.message
              : "Roleplay voice could not play.",
          );
        }
        return false;
      } finally {
        if (pending?.generation === currentGeneration) pending = null;
      }
    })();
    pending = {
      promptKey: request.promptKey,
      generation: currentGeneration,
      controller,
      promise,
    };
    return promise;
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    activePromptKey = "";
    cancel(true);
  }

  return { cancel, dispose, play, setPrompt };
}
