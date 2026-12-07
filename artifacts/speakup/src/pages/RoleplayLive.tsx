import { useCallback, useEffect, useRef, useState } from "react";
import { useAuth } from "@workspace/auth-web";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Mic, MicOff, Square, Volume2, VolumeOff } from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";

type ConnectionStatus = "idle" | "connecting" | "connected" | "error";

export default function RoleplayLive() {
  const { user } = useAuth();
  const [status, setStatus] = useState<ConnectionStatus>("idle");
  const [error, setError] = useState("");
  const [transcript, setTranscript] = useState("");
  const [coachReply, setCoachReply] = useState("");
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [coachSpeaking, setCoachSpeaking] = useState(false);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const conversationIdRef = useRef<string | null>(null);
  const turnNumberRef = useRef(0);

  const api = useCallback(
    async (path: string, body?: unknown, method = body === undefined ? "GET" : "POST") => {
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
        }
      );
      const result = await response.json();
      if (!response.ok)
        throw Error(result.error || "Could not complete live turn.");
      return result;
    },
    []
  );

  const connect = useCallback(async () => {
    if (!user) return;
    setStatus("connecting");
    setError("");
    try {
      const avail = await api("/live/available");
      if (!avail.available) {
        setStatus("error");
        setError("Live roleplay is not available on this server.");
        return;
      }
      const started = await api("/live/start", {});
      conversationIdRef.current = crypto.randomUUID();
      turnNumberRef.current = 1;
      setStatus("connected");
      toast.success("Live roleplay session started.");
    } catch (err) {
      setStatus("error");
      setError(err instanceof Error ? err.message : "Unable to connect.");
      toast.error(error);
    }
  }, [user, api]);

  const disconnect = useCallback(() => {
    try { mediaRecorderRef.current?.stop(); } catch {}
    try { streamRef.current?.getTracks().forEach((t) => t.stop()); } catch {}
    mediaRecorderRef.current = null;
    streamRef.current = null;
    conversationIdRef.current = null;
    turnNumberRef.current = 0;
    setStatus("idle");
    setIsSpeaking(false);
    setCoachSpeaking(false);
    setTranscript("");
    setCoachReply("");
  }, []);

  const playAudio = async (base64: string, mimeType: string): Promise<void> => {
    try {
      if (!audioCtxRef.current) {
        audioCtxRef.current = new (window.AudioContext || (window as any).webkitAudioContext)();
        if (audioCtxRef.current.state === "suspended") await audioCtxRef.current.resume();
      }
      const audioCtx = audioCtxRef.current!;
      const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
      const audioBuffer = await audioCtx.decodeAudioData(bytes.buffer as ArrayBuffer);
      const source = audioCtx.createBufferSource();
      source.buffer = audioBuffer;
      source.connect(audioCtx.destination);
      source.start();
      setCoachSpeaking(true);
      source.onended = () => setCoachSpeaking(false);
    } catch (err) {
      console.error("Audio playback failed", err);
      setCoachSpeaking(false);
    }
  };

  const startRecording = async () => {
    if (mediaRecorderRef.current?.state === "recording") return;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      const mime = ["audio/webm", "audio/mp4", "audio/ogg"].find((t) =>
        MediaRecorder.isTypeSupported(t),
      ) || "audio/webm";
      const recorder = new MediaRecorder(stream, { mimeType: mime });
      mediaRecorderRef.current = recorder;
      const chunks: Blob[] = [];
      recorder.ondataavailable = (event) => {
        if (event.data.size) chunks.push(event.data);
      };
      recorder.onstop = async () => {
        stream.getTracks().forEach((track) => track.stop());
        streamRef.current = null;
        setIsSpeaking(false);
        try {
          const blob = new Blob(chunks, { type: mime });
          const reader = new FileReader();
          reader.onloadend = async () => {
            const base64 = (reader.result as string).split(",")[1];
            try {
              setCoachSpeaking(true);
              const result = await api("/live/turn", {
                audioBase64: base64,
                mimeType: mime,
                conversationId: conversationIdRef.current,
                turnNumber: turnNumberRef.current,
              });
              setTranscript(result.transcript);
              setCoachReply(result.followup);
              turnNumberRef.current = result.nextTurn;
              if (result.audio && result.audioProvider === "openai") {
                await playAudio(result.audio, result.audioMimeType);
              } else if (result.followup) {
                // Fallback to browser TTS
                const utterance = new SpeechSynthesisUtterance(result.followup);
                utterance.onend = () => setCoachSpeaking(false);
                window.speechSynthesis.speak(utterance);
                setCoachSpeaking(true);
              }
              setCoachSpeaking(false);
            } catch (err) {
              setCoachSpeaking(false);
              toast.error(err instanceof Error ? err.message : "Turn failed.");
            }
          };
          reader.readAsDataURL(blob);
        } catch (err) {
          setIsSpeaking(false);
          toast.error(err instanceof Error ? err.message : "Recording failed.");
        }
      };
      recorder.onstart = () => {
        setIsSpeaking(true);
        setTranscript("");
        setCoachReply("");
      };
      recorder.start(1000);
      setTimeout(() => {
        if (recorder.state === "recording") recorder.stop();
      }, 60000);
    } catch (err) {
      setIsSpeaking(false);
      toast.error(err instanceof Error ? err.message : "Microphone unavailable.");
    }
  };

  const toggleRecording = () => {
    if (status !== "connected") {
      connect();
      return;
    }
    if (mediaRecorderRef.current?.state === "recording") {
      mediaRecorderRef.current.stop();
    } else {
      startRecording();
    }
  };

  if (status === "idle") {
    return (
      <div className="mx-auto max-w-2xl space-y-6 p-6 md:p-8">
        <Card>
          <CardContent className="p-8 text-center">
            <h2 className="text-2xl font-bold mb-2">Live Roleplay</h2>
            <p className="text-muted-foreground mb-6">
              Full-duplex voice conversation with your AI coach. Uses OpenAI
              transcription, GPT responses, and OpenAI TTS — no Gemini required.
            </p>
            <Button
              onClick={connect}
              className="w-full lg:w-auto font-semibold shadow-lg shadow-primary/20"
            >
              <Mic className="mr-2 h-4 w-4" /> Start live conversation
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-2xl space-y-6 p-6 md:p-8">
      <div className="flex items-center justify-between gap-4">
        <div>
          <h1 className="text-fluid-page-title font-bold">Live Roleplay</h1>
          <p className="text-muted-foreground">
            Speak naturally. Your coach listens and responds in real time.
          </p>
        </div>
        <div className={`flex items-center gap-2 px-3 py-1 rounded-full border ${status === "connected" ? "bg-emerald-500/10 border-emerald-200 text-emerald-800 dark:bg-emerald-900/30 dark:border-emerald-700 dark:text-emerald-300" : "bg-rose-500/10 border-rose-200 text-rose-800 dark:bg-rose-900/30 dark:border-rose-700 dark:text-rose-300"}`}>
          <span className={`h-2 w-2 rounded-full animate-pulse ${status === "connected" ? "bg-emerald-500" : "bg-rose-500"}`} />
          <span className="text-xs font-semibold">{status}</span>
        </div>
      </div>

      {error && (
        <div className="rounded-xl p-4 bg-destructive/10 border border-destructive/20 text-sm flex items-start gap-2">
          <Square className="h-4 w-4 shrink-0 mt-0.5 text-destructive" />
          <span>{error}</span>
          <Button variant="ghost" size="sm" onClick={() => setError("")} className="ml-auto">
            Dismiss
          </Button>
        </div>
      )}

      <Card className="overflow-hidden">
        <CardContent className="p-8 text-center min-h-[400px] flex flex-col justify-center items-center gap-4">
          {coachSpeaking && (
            <div className="flex flex-col gap-2">
              <Volume2 className="h-6 w-6 text-primary animate-pulse" />
              <span className="text-sm font-medium text-muted-foreground">Coach is speaking…</span>
            </div>
          )}
          {!coachSpeaking && status === "connected" && (
            <div className="flex flex-col gap-2">
              <Mic className={cn("h-6 w-6", isSpeaking ? "text-primary" : "text-muted-foreground")} />
              <span className="text-sm font-medium text-muted-foreground">
                {isSpeaking ? "Listening…" : "Click to start speaking"}
              </span>
            </div>
          )}
          {transcript && (
            <div className="max-w-md p-4 rounded-xl bg-muted/50 text-sm text-muted-foreground">
              <strong>You:</strong> {transcript}
            </div>
          )}
          {coachReply && (
            <div className="max-w-md p-4 rounded-xl border border-primary/20 bg-primary/5 text-sm text-primary-foreground">
              <strong>Coach:</strong> {coachReply}
            </div>
          )}
        </CardContent>
      </Card>

      <div className="flex justify-center gap-3">
        <Button
          onClick={toggleRecording}
          disabled={status !== "connected"}
          variant={isSpeaking ? "destructive" : "default"}
          className="rounded-full px-8 font-semibold shadow-lg"
        >
          {isSpeaking ? <><MicOff className="mr-2 h-4 w-4" /> Stop speaking</> : <><Mic className="mr-2 h-4 w-4" /> Start speaking</>}
        </Button>
        <Button onClick={disconnect} variant="outline" className="rounded-full px-8">
          <VolumeOff className="mr-2 h-4 w-4" /> End conversation
        </Button>
      </div>
    </div>
  );
}
