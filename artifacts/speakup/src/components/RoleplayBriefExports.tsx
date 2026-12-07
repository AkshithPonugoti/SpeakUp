import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";

export const ROLEPLAY_AUDIO_EXPORT_NOTICE =
  "SpeakUp retains no learner reply audio for Roleplay, so exports contain text only; recorded replies were transiently sent to configured transcription provider(s), whose terms apply.";

type ExportFormat = "pdf" | "markdown";
type ExportState =
  | { kind: "idle"; message: "" }
  | { kind: "busy"; message: string }
  | { kind: "success"; message: string }
  | { kind: "error"; message: string };

const formats = {
  pdf: {
    extension: "pdf",
    filename: "speakup-roleplay-brief.pdf",
    label: "PDF",
    maximumBytes: 10 * 1024 * 1024,
    mime: "application/pdf",
  },
  markdown: {
    extension: "md",
    filename: "speakup-roleplay-brief.md",
    label: "Markdown",
    maximumBytes: 256 * 1024,
    mime: "text/markdown",
  },
} as const;

function mimeType(value: string | null) {
  return (value ?? "").split(";", 1)[0].trim().toLowerCase();
}

async function responseError(response: Response) {
  try {
    if (mimeType(response.headers.get("Content-Type")) === "application/json") {
      const result = (await response.json()) as { error?: unknown };
      if (typeof result.error === "string" && result.error.length <= 300)
        return result.error;
    }
  } catch {
    // Keep the fixed fallback for proxy and malformed responses.
  }
  return "The Roleplay brief could not be downloaded. Please try again.";
}

export default function RoleplayBriefExports({
  conversationId,
}: {
  conversationId: string;
}) {
  const [state, setState] = useState<ExportState>({
    kind: "idle",
    message: "",
  });
  const mounted = useRef(false);
  const request = useRef<AbortController | null>(null);
  const objectUrls = useRef(new Set<string>());

  const releaseUrl = (url: string) => {
    if (!objectUrls.current.delete(url)) return;
    URL.revokeObjectURL(url);
  };

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      request.current?.abort();
      request.current = null;
      for (const url of objectUrls.current) URL.revokeObjectURL(url);
      objectUrls.current.clear();
    };
  }, []);

  async function download(format: ExportFormat) {
    if (request.current) return;
    const details = formats[format];
    const controller = new AbortController();
    request.current = controller;
    setState({
      kind: "busy",
      message: `Preparing the ${details.label} Roleplay brief...`,
    });
    try {
      const response = await fetch(
        `${import.meta.env.BASE_URL}api/roleplay/${encodeURIComponent(conversationId)}/brief.${details.extension}`,
        {
          cache: "no-store",
          credentials: "include",
          headers: { Accept: details.mime },
          signal: controller.signal,
        },
      );
      if (!response.ok) throw new Error(await responseError(response));
      if (mimeType(response.headers.get("Content-Type")) !== details.mime)
        throw new Error(
          `The server did not return a valid ${details.label} Roleplay brief.`,
        );
      const declaredLength = response.headers.get("Content-Length");
      if (declaredLength !== null) {
        const normalizedLength = declaredLength.trim();
        if (!/^\d+$/.test(normalizedLength))
          throw new Error("The Roleplay brief size was invalid.");
        const bytes = Number(normalizedLength);
        if (!bytes || bytes > details.maximumBytes)
          throw new Error("The Roleplay brief was empty or too large.");
      }
      const blob = await response.blob();
      if (!blob.size || blob.size > details.maximumBytes)
        throw new Error("The Roleplay brief was empty or too large.");
      if (blob.type && mimeType(blob.type) !== details.mime)
        throw new Error(
          `The server did not return a valid ${details.label} Roleplay brief.`,
        );
      if (!mounted.current || request.current !== controller) return;

      const url = URL.createObjectURL(blob);
      objectUrls.current.add(url);
      if (!mounted.current || request.current !== controller) {
        releaseUrl(url);
        return;
      }
      const link = document.createElement("a");
      link.href = url;
      link.download = details.filename;
      link.hidden = true;
      document.body.append(link);
      try {
        link.click();
      } finally {
        link.remove();
        window.setTimeout(() => releaseUrl(url), 1_000);
      }
      setState({
        kind: "success",
        message: `${details.label} Roleplay brief downloaded. Store it privately.`,
      });
    } catch (error) {
      if (
        mounted.current &&
        request.current === controller &&
        (error as { name?: string }).name !== "AbortError"
      ) {
        setState({
          kind: "error",
          message:
            error instanceof Error
              ? error.message
              : "The Roleplay brief could not be downloaded. Please try again.",
        });
      }
    } finally {
      if (request.current === controller) request.current = null;
    }
  }

  const busy = state.kind === "busy";
  return (
    <section
      aria-busy={busy}
      aria-labelledby="roleplay-brief-export-heading"
      className="mt-5 space-y-3 border-t pt-4"
    >
      <h4 id="roleplay-brief-export-heading" className="font-semibold">
        Export Roleplay Brief
      </h4>
      <p className="text-sm text-muted-foreground">
        Audio is not included because SpeakUp does not retain learner reply
        audio for Roleplay. Exports contain saved transcript text only.
      </p>
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant="outline"
          disabled={busy}
          onClick={() => void download("pdf")}
        >
          {state.kind === "busy" && state.message.includes("PDF")
            ? "Preparing PDF..."
            : "Download PDF"}
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={busy}
          onClick={() => void download("markdown")}
        >
          {state.kind === "busy" && state.message.includes("Markdown")
            ? "Preparing Markdown..."
            : "Download Markdown"}
        </Button>
      </div>
      {state.message && (
        <p
          role={state.kind === "error" ? "alert" : "status"}
          aria-live="polite"
          className="text-sm"
        >
          {state.message}
        </p>
      )}
    </section>
  );
}
