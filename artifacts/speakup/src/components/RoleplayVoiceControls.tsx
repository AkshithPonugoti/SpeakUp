import { useEffect, useRef, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

type VoiceProvider = "browser" | "openai" | "elevenlabs";
type VoiceSettings = {
  savedProvider: VoiceProvider;
  effectiveProvider: VoiceProvider;
  availableProviders: VoiceProvider[];
};

const options: Array<{
  provider: VoiceProvider;
  name: string;
  description: string;
}> = [
  {
    provider: "browser",
    name: "Browser voice",
    description:
      "Free and private by default. Your device reads prompts without sending them to a speech provider.",
  },
  {
    provider: "openai",
    name: "OpenAI warm voice",
    description:
      "Paid cloud synthesis. The active coach prompt is sent to OpenAI only after you press Speak.",
  },
  {
    provider: "elevenlabs",
    name: "ElevenLabs warm voice",
    description:
      "Paid cloud synthesis. The active coach prompt is sent to ElevenLabs only after you press Speak.",
  },
];

async function responseBody(response: Response) {
  const body = (await response.json()) as Partial<VoiceSettings> & {
    error?: unknown;
  };
  if (!response.ok)
    throw new Error(
      typeof body.error === "string"
        ? body.error
        : "Unable to manage your Roleplay voice setting.",
    );
  return body as VoiceSettings;
}

export default function RoleplayVoiceControls() {
  const [settings, setSettings] = useState<VoiceSettings | null>(null);
  const [selected, setSelected] = useState<VoiceProvider>("browser");
  const [pending, setPending] = useState(false);
  const pendingRef = useRef(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/account/roleplay-voice", {
      credentials: "same-origin",
      signal: controller.signal,
    })
      .then(responseBody)
      .then((loaded) => {
        setSettings(loaded);
        setSelected(loaded.savedProvider);
      })
      .catch((caught) => {
        if ((caught as { name?: string }).name !== "AbortError")
          setError(
            caught instanceof Error
              ? caught.message
              : "Unable to load your Roleplay voice setting.",
          );
      });
    return () => controller.abort();
  }, []);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pendingRef.current || !settings) return;
    pendingRef.current = true;
    setPending(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch("/api/account/roleplay-voice", {
        method: "PATCH",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider: selected }),
      });
      const saved = await responseBody(response);
      setSettings(saved);
      setSelected(saved.savedProvider);
      setMessage("Roleplay voice preference saved.");
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : "Unable to save your Roleplay voice setting.",
      );
    } finally {
      pendingRef.current = false;
      setPending(false);
    }
  }

  const selectedAvailable =
    settings?.availableProviders.includes(selected) ?? false;
  return (
    <Card className="border-border/50 bg-card/80">
      <CardHeader>
        <CardTitle>Roleplay voice</CardTitle>
        <CardDescription>
          Choose how coach prompts are spoken. Cloud voices can incur usage
          charges and are never generated automatically.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {!settings && !error && (
          <p role="status" className="text-sm text-muted-foreground">
            Loading Roleplay voice settings...
          </p>
        )}
        {settings && (
          <form onSubmit={save} className="space-y-5">
            <fieldset disabled={pending} className="space-y-3">
              <legend className="text-sm font-semibold">
                Coach prompt voice provider
              </legend>
              {options.map((option) => {
                const available = settings.availableProviders.includes(
                  option.provider,
                );
                const descriptionId = `roleplay-voice-${option.provider}-description`;
                return (
                  <label
                    key={option.provider}
                    className="flex items-start gap-3 rounded-xl border border-border/60 p-4"
                  >
                    <input
                      type="radio"
                      name="roleplayVoiceProvider"
                      value={option.provider}
                      checked={selected === option.provider}
                      disabled={!available}
                      aria-describedby={descriptionId}
                      onChange={() => {
                        setSelected(option.provider);
                        setMessage("");
                        setError("");
                      }}
                      className="mt-1 accent-primary"
                    />
                    <span>
                      <span className="font-medium">
                        {option.name}
                        {!available && " (unavailable on this server)"}
                      </span>
                      <span
                        id={descriptionId}
                        className="mt-1 block text-sm leading-relaxed text-muted-foreground"
                      >
                        {option.description}
                      </span>
                    </span>
                  </label>
                );
              })}
            </fieldset>
            {settings.savedProvider !== settings.effectiveProvider && (
              <p
                role="status"
                className="rounded-lg bg-amber-500/10 p-3 text-sm"
              >
                Your saved cloud provider is unavailable. Roleplay currently
                uses the Browser voice; choose an available option and save to
                change the preference.
              </p>
            )}
            <Button
              type="submit"
              disabled={
                pending ||
                !selectedAvailable ||
                selected === settings.savedProvider
              }
            >
              {pending ? "Saving..." : "Save Roleplay voice"}
            </Button>
          </form>
        )}
        {message && (
          <p
            role="status"
            className="mt-4 text-sm text-emerald-700 dark:text-emerald-300"
          >
            {message}
          </p>
        )}
        {error && (
          <p role="alert" className="mt-4 text-sm text-destructive">
            {error}
          </p>
        )}
      </CardContent>
    </Card>
  );
}
