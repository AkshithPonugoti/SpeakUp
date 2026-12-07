import React, { useEffect, useRef, useState } from "react";
import AudioTimeline, { EvidencePlayback } from '@/components/AudioTimeline';
import SynchronizedTranscript from '@/components/SynchronizedTranscript';
import TranscriptRevisions from '@/components/TranscriptRevisions';
import { alignTranscriptTiming, type TimedSegment } from '@/lib/audio-timeline';
import { useRubrics, practiceModes } from "@/lib/learning-client";
import {
  getGetSessionQueryKey,
  useDeleteSession,
  useGetSession,
} from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import { Link, useLocation, useSearch } from "wouter";
import {
  ArrowLeft,
  ArrowUpRight,
  ChevronDown,
  Loader2,
  RotateCcw,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  compareAttempts,
  evidenceForDisplay,
  formatSeconds,
  highlightTranscript,
  resolveEvidenceLocation,
  retryTopic,
  rubricVersionLabel,
  skillNames,
} from "@/lib/report-tools";
import { applyRouteMetadata, getSessionRouteMetadata } from "@/lib/route-metadata";
import { ReviewPanel } from "@/components/ReviewPanel";

const highlightStyles = {
  grammar:
    "bg-rose-100 text-rose-950 decoration-rose-400 underline decoration-2",
  filler: "bg-amber-100 text-amber-950",
  repeated: "bg-sky-100 text-sky-950",
};
const titleCase = (value: string) => value[0].toUpperCase() + value.slice(1);

type PdfNavigator = {
  pdfViewerEnabled?: boolean;
  mimeTypes?: { namedItem(name: string): unknown };
  clipboard?: { writeText(value: string): Promise<void> };
};

export function supportsInlinePdf(
  value: PdfNavigator | undefined =
    typeof navigator === "undefined" ? undefined : navigator,
): boolean {
  if (!value) return false;
  if (typeof value.pdfViewerEnabled === "boolean")
    return value.pdfViewerEnabled;
  return Boolean(value.mimeTypes?.namedItem("application/pdf"));
}

async function pdfError(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as { error?: unknown };
    if (typeof body.error === "string" && body.error.trim()) return body.error;
  } catch {
    // The endpoint can return a non-JSON proxy error.
  }
  return "Your PDF could not be generated. Please try again.";
}

export function ReportPdfPreview({
  sessionId,
  revisionId,
}: {
  sessionId: number;
  revisionId?: number;
}) {
  const [status, setStatus] = useState<"idle" | "loading" | "ready" | "error">(
    "idle",
  );
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState("");
  const [copyMessage, setCopyMessage] = useState("");
  const [inlineSupported, setInlineSupported] = useState(supportsInlinePdf);
  const mountedRef = useRef(false);
  const requestRef = useRef<AbortController | null>(null);
  const pdfUrlRef = useRef<string | null>(null);
  const isRevision = revisionId !== undefined;
  const previewId = isRevision ? `${sessionId}-${revisionId}` : String(sessionId);
  const filename = isRevision
    ? `speakup-edited-text-${revisionId}.pdf`
    : `speakup-practice-report-${sessionId}.pdf`;
  const endpoint = isRevision
    ? `/api/sessions/${sessionId}/revisions/${revisionId}/report.pdf`
    : `/api/sessions/${sessionId}/report.pdf`;

  const releasePdf = () => {
    if (!pdfUrlRef.current) return;
    URL.revokeObjectURL(pdfUrlRef.current);
    pdfUrlRef.current = null;
  };

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      requestRef.current?.abort();
      requestRef.current = null;
      releasePdf();
    };
  }, []);

  const closePreview = () => {
    setOpen(false);
    releasePdf();
    setPdfUrl(null);
    setStatus("idle");
    setCopyMessage("");
  };

  async function preparePdf() {
    if (requestRef.current) return;
    if (pdfUrlRef.current) {
      setOpen(true);
      return;
    }

    const controller = new AbortController();
    requestRef.current = controller;
    setStatus("loading");
    setError("");
    setCopyMessage("");
    try {
      const response = await fetch(endpoint, {
        credentials: "same-origin",
        headers: { Accept: "application/pdf" },
        signal: controller.signal,
      });
      if (!response.ok) throw new Error(await pdfError(response));
      const contentType = response.headers.get("content-type") ?? "";
      const blob = await response.blob();
      if (
        !contentType.toLowerCase().startsWith("application/pdf") &&
        !blob.type.toLowerCase().startsWith("application/pdf")
      )
        throw new Error("The server did not return a PDF. Please try again.");
      if (!blob.size)
        throw new Error("The generated PDF was empty. Please try again.");
      if (!mountedRef.current || requestRef.current !== controller) return;

      const url = URL.createObjectURL(blob);
      if (!mountedRef.current || requestRef.current !== controller) {
        URL.revokeObjectURL(url);
        return;
      }
      releasePdf();
      pdfUrlRef.current = url;
      setPdfUrl(url);
      setInlineSupported(supportsInlinePdf());
      setStatus("ready");
      setOpen(true);
    } catch (caught) {
      if (
        mountedRef.current &&
        requestRef.current === controller &&
        (caught as { name?: string }).name !== "AbortError"
      ) {
        setStatus("error");
        setError(
          caught instanceof Error
            ? caught.message
            : "Your PDF could not be generated. Please try again.",
        );
      }
    } finally {
      if (requestRef.current === controller) requestRef.current = null;
    }
  }

  async function copyLink() {
    const url = pdfUrlRef.current;
    if (!url) return;
    try {
      if (typeof navigator === "undefined" || !navigator.clipboard)
        throw new Error("Clipboard unavailable");
      await navigator.clipboard.writeText(url);
      if (mountedRef.current && pdfUrlRef.current === url)
        setCopyMessage("Temporary PDF link copied.");
    } catch {
      if (mountedRef.current && pdfUrlRef.current === url)
        setCopyMessage("Select the temporary link and copy it manually.");
    }
  }

  const fallback = pdfUrl ? (
    <div className="flex min-h-64 flex-col items-center justify-center gap-4 rounded-xl border bg-secondary/30 p-6 text-center">
      <div>
        <h3 className="font-semibold">Inline PDF preview is unavailable</h3>
        <p className="mt-2 text-sm text-muted-foreground">
          Download the report, or copy this temporary link while the dialog is
          open.
        </p>
      </div>
      <div className="w-full max-w-xl space-y-2 text-left">
        <label htmlFor={`pdf-link-${previewId}`} className="text-sm font-medium">
          Temporary PDF link
        </label>
        <div className="flex flex-col gap-2 sm:flex-row">
          <input
            id={`pdf-link-${previewId}`}
            value={pdfUrl}
            readOnly
            onFocus={(event) => event.currentTarget.select()}
            className="min-w-0 flex-1 rounded-md border border-input bg-background px-3 py-2 text-sm"
          />
          <Button type="button" variant="outline" onClick={() => void copyLink()}>
            Copy link
          </Button>
        </div>
        {copyMessage && (
          <p role="status" className="text-xs text-muted-foreground">
            {copyMessage}
          </p>
        )}
      </div>
    </div>
  ) : null;

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          variant="outline"
          className="rounded-full"
          disabled={status === "loading"}
          aria-busy={status === "loading"}
          onClick={() => void preparePdf()}
        >
          {status === "loading" ? (
            <Loader2 className="mr-2 h-4 w-4 animate-spin motion-reduce:animate-none" />
          ) : null}
          {status === "loading"
            ? "Generating PDF…"
            : isRevision
              ? "Preview / Download edited-text PDF"
              : "Preview / Download PDF"}
        </Button>
        {status === "loading" && (
          <Badge role="status" aria-live="polite" variant="secondary">
            Preparing PDF
          </Badge>
        )}
      </div>
      {status === "error" && error && (
        <p role="alert" className="max-w-sm text-sm text-destructive">
          {error}
        </p>
      )}
      <Dialog
        open={open && Boolean(pdfUrl)}
        onOpenChange={(value) => {
          if (value && pdfUrlRef.current) setOpen(true);
          else if (!value) closePreview();
        }}
      >
        {pdfUrl && (
          <DialogContent className="max-h-[95vh] max-w-5xl motion-reduce:animate-none">
            <DialogHeader>
              <DialogTitle>
                {isRevision
                  ? "Edited-text Practice report PDF"
                  : "Practice report PDF"}
              </DialogTitle>
              <DialogDescription>
                Preview your private report, then download a copy if you want to
                keep it.
              </DialogDescription>
            </DialogHeader>
            {inlineSupported ? (
              <object
                data={pdfUrl}
                type="application/pdf"
                aria-label="Practice report PDF preview"
                className="h-[65vh] min-h-96 w-full rounded-xl border bg-secondary/30"
                onError={() => setInlineSupported(false)}
              >
                {fallback}
              </object>
            ) : (
              fallback
            )}
            <div className="flex flex-wrap justify-end gap-3">
              <Button asChild>
                <a href={pdfUrl} download={filename}>
                  Download PDF
                </a>
              </Button>
              <Button type="button" variant="outline" onClick={closePreview}>
                Close preview
              </Button>
            </div>
          </DialogContent>
        )}
      </Dialog>
    </div>
  );
}

type OwnerReportShare = {
  shareId: string;
  sessionId: number;
  createdAt: string;
  expiresAt: string;
  revokedAt: string | null;
  status: "active" | "expired" | "revoked";
};

async function reportShareRequest<T>(
  path: string,
  init?: RequestInit,
): Promise<T> {
  const response = await fetch(`${import.meta.env.BASE_URL}api${path}`, {
    credentials: "same-origin",
    ...init,
    headers: {
      ...(init?.body ? { "Content-Type": "application/json" } : {}),
      ...init?.headers,
    },
  });
  const body = (await response.json().catch(() => ({}))) as T & {
    error?: string;
  };
  if (!response.ok)
    throw new Error(body.error || "Share links are temporarily unavailable.");
  return body;
}

export function ReportShareControls({ sessionId }: { sessionId: number }) {
  const [shares, setShares] = useState<OwnerReportShare[]>([]);
  const [status, setStatus] = useState<"loading" | "ready" | "error">(
    "loading",
  );
  const [expiresInDays, setExpiresInDays] = useState(7);
  const [busy, setBusy] = useState("");
  const [createdLinks, setCreatedLinks] = useState<Record<string, string>>({});

  useEffect(() => {
    const controller = new AbortController();
    setStatus("loading");
    void reportShareRequest<{ shares: OwnerReportShare[] }>(
      `/sessions/${sessionId}/shares`,
      { signal: controller.signal },
    )
      .then((result) => {
        setShares(result.shares);
        setStatus("ready");
      })
      .catch((error) => {
        if ((error as { name?: string }).name !== "AbortError")
          setStatus("error");
      });
    return () => controller.abort();
  }, [sessionId]);

  async function createShare() {
    if (busy) return;
    setBusy("create");
    try {
      const result = await reportShareRequest<{
        share: OwnerReportShare;
        secret: string;
      }>(`/sessions/${sessionId}/shares`, {
        method: "POST",
        body: JSON.stringify({ expiresInDays }),
      });
      const link = new URL(
        `${import.meta.env.BASE_URL}share/${encodeURIComponent(result.share.shareId)}#${encodeURIComponent(result.secret)}`,
        window.location.origin,
      ).toString();
      setShares((current) => [
        result.share,
        ...current.filter((item) => item.shareId !== result.share.shareId),
      ]);
      setCreatedLinks((current) => ({
        ...current,
        [result.share.shareId]: link,
      }));
      setStatus("ready");
      toast.success("Read-only share link created");
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Share link could not be created.",
      );
    } finally {
      setBusy("");
    }
  }

  async function copyShare(shareId: string) {
    const link = createdLinks[shareId];
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link);
      toast.success("Share link copied");
    } catch {
      toast.error("Copy is unavailable. Select the link and copy it manually.");
    }
  }

  async function revokeShare(shareId: string) {
    if (busy) return;
    setBusy(`revoke:${shareId}`);
    try {
      const result = await reportShareRequest<{ share: OwnerReportShare }>(
        `/report-shares/${encodeURIComponent(shareId)}`,
        { method: "DELETE" },
      );
      setShares((current) =>
        current.map((item) =>
          item.shareId === shareId ? result.share : item,
        ),
      );
      setCreatedLinks((current) => {
        const next = { ...current };
        delete next[shareId];
        return next;
      });
      toast.success("Share link revoked");
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Share link could not be revoked.",
      );
    } finally {
      setBusy("");
    }
  }

  return (
    <Card className="border-dashed shadow-none">
      <CardContent className="p-5 md:p-6">
        <details>
          <summary className="cursor-pointer list-none rounded-lg focus-visible:outline focus-visible:outline-2">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-semibold">Share this report</h2>
                <p className="mt-1 text-xs text-muted-foreground">
                  Create an expiring, read-only link. Audio and account details
                  are never included.
                </p>
              </div>
              <span className="text-sm font-semibold text-primary">
                Manage links
              </span>
            </div>
          </summary>
          <div className="mt-5 space-y-5 border-t pt-5">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
              <label className="flex-1 text-sm font-medium">
                Link expires after
                <select
                  value={expiresInDays}
                  disabled={Boolean(busy)}
                  onChange={(event) => setExpiresInDays(Number(event.target.value))}
                  className="mt-2 w-full rounded-lg border bg-background px-3 py-2"
                >
                  <option value={1}>1 day</option>
                  <option value={7}>7 days</option>
                  <option value={30}>30 days</option>
                </select>
              </label>
              <Button
                type="button"
                disabled={Boolean(busy)}
                onClick={() => void createShare()}
              >
                {busy === "create" ? "Creating..." : "Create share link"}
              </Button>
            </div>

            {status === "loading" ? (
              <p role="status" className="flex items-center gap-2 text-sm">
                <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" />
                Loading share links...
              </p>
            ) : status === "error" ? (
              <div role="alert" className="rounded-xl border p-4 text-sm">
                <p>Share links could not be loaded.</p>
                <Button
                  type="button"
                  variant="link"
                  className="mt-1 h-auto p-0"
                  onClick={() => {
                    setStatus("loading");
                    void reportShareRequest<{ shares: OwnerReportShare[] }>(
                      `/sessions/${sessionId}/shares`,
                    )
                      .then((result) => {
                        setShares(result.shares);
                        setStatus("ready");
                      })
                      .catch(() => setStatus("error"));
                  }}
                >
                  Try again
                </Button>
              </div>
            ) : shares.length ? (
              <ul className="space-y-3">
                {shares.map((share) => {
                  const link = createdLinks[share.shareId];
                  return (
                    <li key={share.shareId} className="rounded-xl border p-4">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div>
                          <Badge
                            variant={share.status === "active" ? "default" : "secondary"}
                            className="capitalize"
                          >
                            {share.status}
                          </Badge>
                          <p className="mt-2 text-xs text-muted-foreground">
                            Expires {new Date(share.expiresAt).toLocaleString()}
                          </p>
                        </div>
                        <div className="flex flex-wrap gap-2">
                          {share.status === "active" && link && (
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              onClick={() => void copyShare(share.shareId)}
                            >
                              Copy link
                            </Button>
                          )}
                          {share.status === "active" && (
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              disabled={Boolean(busy)}
                              className="text-destructive"
                              onClick={() => void revokeShare(share.shareId)}
                            >
                              {busy === `revoke:${share.shareId}`
                                ? "Revoking..."
                                : "Revoke"}
                            </Button>
                          )}
                        </div>
                      </div>
                      {link ? (
                        <input
                          aria-label="New share link"
                          readOnly
                          value={link}
                          onFocus={(event) => event.currentTarget.select()}
                          className="mt-3 w-full rounded-lg border bg-background px-3 py-2 font-mono text-xs"
                        />
                      ) : share.status === "active" ? (
                        <p className="mt-3 text-xs text-muted-foreground">
                          The secret is not stored. Create a new link if you no
                          longer have the original.
                        </p>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="rounded-xl border border-dashed p-4 text-sm text-muted-foreground">
                No share links yet. New secrets are shown once, so copy the link
                before leaving this report.
              </p>
            )}
          </div>
        </details>
      </CardContent>
    </Card>
  );
}

function FeedbackList({ title, items }: { title: string; items: string[] }) {
  return (
    <Card className="shadow-none">
      <CardHeader>
        <CardTitle className="text-base">
          <h3>{title}</h3>
        </CardTitle>
      </CardHeader>
      <CardContent>
        <ul className="space-y-3 text-sm leading-relaxed">
          {items.length ? (
            items.map((item, index) => (
              <li key={index} className="flex gap-3">
                <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-primary" />
                {item}
              </li>
            ))
          ) : (
            <li className="text-muted-foreground">
              No specific feedback saved.
            </li>
          )}
        </ul>
      </CardContent>
    </Card>
  );
}

export default function Analysis({ id }: { id: string }) {
  const query = useGetSession(Number(id));
  const rubricQuery = useRubrics();
  const search = useSearch();
  const compareId = Number(new URLSearchParams(search).get("compare"));
  const hasComparison =
    Number.isSafeInteger(compareId) &&
    compareId > 0 &&
    compareId !== Number(id);
  const previousQuery = useGetSession(compareId, {
    query: {
      queryKey: getGetSessionQueryKey(compareId),
      enabled: hasComparison,
    },
  });
  const [tab, setTab] = useState(hasComparison ? "compare" : "overview");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [focusQuote, setFocusQuote] = useState<{ quote: string; occurrence: number } | null>(null);
  const [, navigate] = useLocation();
  const queryClient = useQueryClient();
  const deletion = useDeleteSession();
  const session = query.data;
  const audioRef = useRef<HTMLAudioElement>(null);

  useEffect(() => {
    if (session?.topic) applyRouteMetadata(getSessionRouteMetadata(session.topic));
  }, [session?.topic]);

  useEffect(() => {
    if (!focusQuote || tab !== "transcript") return;
    const target = document.querySelector('[data-evidence-focus="true"]');
    if (target && typeof (target as HTMLElement).scrollIntoView === "function") {
      (target as HTMLElement).scrollIntoView({ block: "center", behavior: "smooth" });
    }
  }, [focusQuote, tab]);

  if (query.isLoading)
    return (
      <div
        role="status"
        className="flex min-h-[60vh] items-center justify-center gap-3"
      >
        <Loader2 className="h-6 w-6 animate-spin motion-reduce:animate-none text-primary" />{" "}
        Loading your report…
      </div>
    );
  if (query.isError || !session)
    return (
      <div className="mx-auto max-w-xl p-8 text-center">
        <h1 className="text-fluid-page-title font-bold">Your report couldn’t be loaded</h1>
        <p className="my-4 text-muted-foreground">
          The practice report may have been removed, or the connection was
          interrupted.
        </p>
        <div className="flex justify-center gap-3">
          <Button onClick={() => query.refetch()}>Try again</Button>
          <Button asChild variant="outline">
            <Link href="/history">Practice history</Link>
          </Button>
        </div>
      </div>
    );

  const { scores, feedback } = session;
  const timing = session as typeof session & { transcriptSegments?: TimedSegment[] | null; transcriptionProvider?: string | null };
  const timingDuration = session.deliveryMetrics?.audioDuration ?? session.duration;
  const transcriptTiming = session.audioUrl
    ? alignTranscriptTiming(session.transcript, timing.transcriptSegments ?? [], timingDuration)
    : null;
  const details = feedback;
  const metrics = session.deliveryMetrics;
  const visualMetrics = session.visualPresenceMetrics;
  const corrections = details.grammarCorrections ?? [];
  const previous = previousQuery.data;
  const comparison =
    previous && previous.userId === session.userId
      ? compareAttempts(session, previous)
      : null;
  const mode = session.practiceMode ?? "general";
  const rubric = rubricQuery.data?.modes.find(item => item.id === mode);
  const modeTitle = practiceModes.find(item => item.id === mode)?.title ?? "Everyday speaking";
  const currentRubric = session.rubricVersion === rubricQuery.data?.version;
  const retry = () => {
    try {
      sessionStorage.setItem(
        "speakup_current_topic",
        JSON.stringify(retryTopic(session)),
      );
      sessionStorage.setItem("speakup_retry_session", String(session.id));
      navigate("/record");
    } catch {
      toast.error(
        "Your browser could not save the practice prompt. Please enable browser storage.",
      );
    }
  };
  const remove = () =>
    deletion.mutate(
      { id: session.id },
      {
        onSuccess: () => {
          queryClient.removeQueries({
            queryKey: [`/api/sessions/${session.id}`],
          });
          void queryClient.invalidateQueries({
            predicate: (query) =>
              typeof query.queryKey[0] === "string" &&
              /^\/api\/(sessions|dashboard|progress|achievements|recommendations|learning)/.test(
                query.queryKey[0],
              ),
          });
          toast.success("Practice report deleted");
          navigate("/history");
        },
        onError: () =>
          toast.error("Could not delete this practice report. Please try again."),
      },
    );

  return (
    <div className="mx-auto max-w-6xl space-y-7 p-5 md:p-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <Button asChild variant="ghost" className="-ml-3 text-muted-foreground">
          <Link href="/history">
            <ArrowLeft className="mr-2 h-4 w-4" /> All practice reports
          </Link>
        </Button>
        <span className="text-sm text-muted-foreground">
          {new Date(session.createdAt).toLocaleDateString(undefined, {
            month: "long",
            day: "numeric",
            year: "numeric",
          })}
        </span>
      </div>
      <header className="flex flex-col justify-between gap-5 sm:flex-row sm:items-end">
        <div className="max-w-3xl">
          <p className="mb-2 text-sm font-semibold text-primary">
            Your speaking report
          </p>
          <h1 className="text-fluid-page-title font-bold tracking-tight">
            One practice report. A clearer next step.
          </h1>
          <p className="mt-3 text-lg text-muted-foreground">{session.topic}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <ReportPdfPreview key={session.id} sessionId={session.id} />
          <Button onClick={retry} className="rounded-full px-6">
            <RotateCcw className="mr-2 h-4 w-4" /> Retry this topic
          </Button>
        </div>
      </header>
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <Badge variant="outline">Practice mode: {modeTitle}</Badge>
        <Badge
          variant="outline"
          title="The rubric version records the exact scoring standard used. A report keeps the version it was graded with, even after the rubric changes."
        >
          {rubricVersionLabel(session.rubricVersion)}
        </Badge>
        <button onClick={() => setTab("standards")} className="rounded-full px-3 py-1.5 font-semibold text-primary hover:bg-primary/10 focus-visible:outline focus-visible:outline-2">How was this graded?</button>
      </div>
      <div className="grid gap-5 lg:grid-cols-[280px_1fr]">
        <Card className="overflow-hidden border-primary/20 bg-primary/5 shadow-none">
          <CardContent className="p-6">
            <p className="text-sm font-semibold text-primary">
              Overall score
            </p>
            <div className="my-5 flex items-baseline gap-2">
              <span className="text-7xl font-bold tracking-tighter">
                {scores.overall}
              </span>
              <span className="text-muted-foreground">/ 100</span>
            </div>
            <Badge className="bg-primary/10 text-primary hover:bg-primary/10">
              {feedback.speakingLevel}
            </Badge>
            <div className="mt-6 flex justify-between border-t border-primary/15 pt-4 text-sm">
              <span>{formatSeconds(session.duration)} recorded</span>
              <span>{session.wordCount} words</span>
            </div>
          </CardContent>
        </Card>
        <Card className="shadow-none">
          <CardContent className="p-6 md:p-8">
            <p className="mb-3 text-sm font-semibold text-muted-foreground">
              The big picture
            </p>
            <p className="text-lg leading-relaxed">
              {feedback.summary ||
                "Detailed feedback is not available for this practice report."}
            </p>
            <div className="mt-5 flex flex-wrap gap-x-7 gap-y-2 text-sm text-muted-foreground">
              <span>
                {session.duration > 0
                  ? Math.round((session.wordCount / session.duration) * 60)
                  : 0}{" "}
                words/min · total recording
              </span>
              <span>{session.sentenceCount} sentences</span>
              {details.assessmentReliability && <span className="font-semibold">{titleCase(details.assessmentReliability.level)} text evidence</span>}
              {metrics && (
                <>
                  <span>{metrics.pauseCount} estimated pauses</span>
                  <span>{metrics.longestPause.toFixed(1)}s longest pause</span>
                  <span>{metrics.pauseDetection?.method === "ambient-rms-p90-2s-v1" ? "Locally calibrated pause detection" : "Standard pause detection"}</span>
                </>
              )}
            </div>
          </CardContent>
        </Card>
      </div>
      {(metrics?.pitch || visualMetrics) && (
        <section aria-labelledby="delivery-observations-heading" className="space-y-4">
          <div>
            <h2 id="delivery-observations-heading" className="text-xl font-semibold">Delivery observations</h2>
            <p className="mt-1 text-sm text-muted-foreground">These browser-computed estimates describe this recording. They are not included in the six AI scores and do not assess emotion, confidence, health, or personality.</p>
          </div>
          <div className="grid gap-4 md:grid-cols-2">
            {metrics?.pitch && (
              <Card className="shadow-none">
                <CardContent className="p-5">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div><p className="text-sm font-semibold text-primary">Voice variation</p><p className="mt-2 text-2xl font-bold">{metrics.pitch.variationSemitones.toFixed(1)} semitones</p></div>
                    <Badge variant="outline">{metrics.pitch.sampleCount} samples</Badge>
                  </div>
                  <p className="mt-4 text-sm leading-relaxed">{metrics.pitch.variationSemitones < 1.5 ? "Pitch changed very little in the sampled voiced frames, which may sound monotone. Try emphasizing one key phrase and varying the final words of important sentences." : metrics.pitch.variationSemitones < 3 ? "Pitch variation was moderate in the sampled voiced frames. Emphasize the contrast between your main point and supporting details." : "Pitch moved across a broad sampled range. Keep that variation connected to meaning rather than changing pitch at random."}</p>
                  <p className="mt-3 text-xs text-muted-foreground">Estimated median {metrics.pitch.medianHz.toFixed(0)} Hz; sampled 10th-90th percentile {metrics.pitch.lowHz.toFixed(0)}-{metrics.pitch.highHz.toFixed(0)} Hz.</p>
                  {metrics.vocalStability && <p className="mt-2 text-xs text-muted-foreground">Adjacent-frame estimates: {metrics.vocalStability.estimatedJitterPercent.toFixed(1)}% period change and {metrics.vocalStability.estimatedShimmerPercent.toFixed(1)}% amplitude change. These are not clinical jitter or shimmer measurements.</p>}
                </CardContent>
              </Card>
            )}
            {visualMetrics && (
              <Card className="shadow-none">
                <CardContent className="p-5">
                  <div className="flex flex-wrap items-start justify-between gap-3"><div><p className="text-sm font-semibold text-primary">Visual presence</p><p className="mt-2 text-2xl font-bold">{visualMetrics.facePresencePercent.toFixed(0)}% face present</p></div><Badge variant="outline">Local processing</Badge></div>
                  <dl className="mt-4 grid grid-cols-3 gap-3 text-center text-sm"><div><dt className="text-xs text-muted-foreground">Camera gaze</dt><dd className="mt-1 font-bold">{visualMetrics.gazeSampleCount ? `${visualMetrics.estimatedCameraGazePercent.toFixed(0)}%` : "N/A"}</dd></div><div><dt className="text-xs text-muted-foreground">Framing</dt><dd className="mt-1 font-bold">{visualMetrics.faceSampleCount ? `${visualMetrics.estimatedFramingPercent.toFixed(0)}%` : "N/A"}</dd></div><div><dt className="text-xs text-muted-foreground">Head stability</dt><dd className="mt-1 font-bold">{visualMetrics.stabilitySampleCount ? `${visualMetrics.estimatedHeadStabilityPercent.toFixed(0)}%` : "N/A"}</dd></div></dl>
                  <p className="mt-4 text-xs leading-relaxed text-muted-foreground">Estimated from {visualMetrics.sampleCount} sampled frames processed on this device. Camera gaze is not proof of eye contact. No video, images, or face landmarks were saved.</p>
                </CardContent>
              </Card>
            )}
          </div>
        </section>
      )}
      {session.audioUrl && (
        <AudioTimeline src={session.audioUrl} duration={session.duration} segments={timing.transcriptSegments} provider={timing.transcriptionProvider} granularity={transcriptTiming?.granularity} pauseThreshold={metrics?.pauseDetection?.thresholdRms} pauseCalibrated={metrics?.pauseDetection?.method === "ambient-rms-p90-2s-v1"} audioRef={audioRef} />
      )}
      <Tabs value={tab} onValueChange={setTab}>
        <TabsList className="mb-5 flex h-auto min-h-12 w-full flex-wrap gap-1 rounded-2xl bg-secondary/70 p-1">
          {[["overview", "Overview"], ["transcript", "Transcript"], ["rewrite", "Improve it"], ["compare", "Compare"], ["standards", "Grading guide"]].map(([value, label]) => (
            <TabsTrigger key={value} value={value} className="flex-1 rounded-xl px-3 py-2">{label}</TabsTrigger>
          ))}
        </TabsList>
        <TabsContent value="overview" className="space-y-6">
          <div>
            <h2 className="mb-1 text-xl font-semibold">
              Six skills, one next step
            </h2>
            <p className="mb-4 text-sm text-muted-foreground">
              Scores describe the language in your transcript. Expand a score to see the evidence behind it.
            </p>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {skillNames.map((skill) => {
                const evidence = details.scoreEvidence?.filter(
                  (item) => item.skill.toLowerCase() === skill,
                );
                return (
                  <details
                    key={skill}
                    className="group rounded-2xl border bg-card"
                  >
                    <summary className="cursor-pointer list-none rounded-2xl p-5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary">
                      <div className="flex items-center justify-between">
                        <span className="font-semibold">
                          {titleCase(skill)}
                        </span>
                        <ChevronDown className="h-4 w-4 text-muted-foreground group-open:rotate-180" />
                      </div>
                      <div className="mb-3 mt-2 text-3xl font-bold">
                        {scores[skill]}
                        <span className="ml-1 text-sm font-normal text-muted-foreground">
                          /100
                        </span>
                      </div>
                      <div className="h-1.5 overflow-hidden rounded-full bg-secondary">
                        <div
                          className="h-full rounded-full bg-primary"
                          style={{
                            width: `${Math.max(0, Math.min(100, scores[skill]))}%`,
                          }}
                        />
                      </div>
                    </summary>
                    <div className="space-y-4 border-t px-5 pb-5 pt-4 text-sm leading-relaxed">
                      {evidence?.length ? (
                        evidence.map((item, index) => {
                          const ev = evidenceForDisplay(session.transcript ?? "", item.quote);
                          const active = focusQuote?.quote === item.quote;
                          return (
                          <div key={index}>
                            {ev.valid ? (
                              <blockquote className="mb-3 border-l-2 border-primary pl-3 italic">
                                ?{ev.quote}?
                              </blockquote>
                            ) : (
                              <p className="mb-2 text-muted-foreground">
                                No exact transcript quote was saved for this point.
                              </p>
                            )}
                            {session.audioUrl && ev.valid && <EvidencePlayback quote={item.quote} segments={timing.transcriptSegments} duration={timingDuration} audioRef={audioRef} />}
                            <p>{item.reason}</p>
                            <p className="mt-3 font-medium text-primary">
                              Try this: {item.suggestion}
                            </p>
                            {ev.valid && <div className="mt-3 flex flex-wrap items-center gap-2">
                              <Button size="sm" variant="outline" onClick={() => { setFocusQuote({ quote: ev.quote, occurrence: active ? ((focusQuote?.occurrence ?? 0) + 1) % Math.max(1, ev.occurrences) : 0 }); setTab("transcript"); }}>
                                {active && ev.occurrences > 1 ? "Show next match" : "Show in transcript"}
                              </Button>
                              {ev.occurrences > 1 && <span className="text-xs text-muted-foreground">{ev.occurrences} matching phrases in transcript.</span>}
                            </div>}
                          </div>
                        );})
                      ) : (
                        <p className="text-muted-foreground">
                          Detailed evidence wasn?t saved for this report. Use
                          the feedback below to plan your next attempt.
                        </p>
                                            )}
                      {skill === "confidence" && (
                        <p className="text-xs text-muted-foreground">
                          Confidence reflects language and structure in the
                          transcript. Vocal tone and body language are not
                          graded.
                        </p>
                      )}
                    </div>
                  </details>
                );
              })}
            </div>
          </div>
          <div className="grid gap-5 md:grid-cols-2 lg:grid-cols-3">
            <FeedbackList
              title="Keep doing this"
              items={feedback.strengths ?? []}
            />
            <FeedbackList
              title="Areas to focus on"
              items={feedback.weaknesses ?? []}
            />
            <FeedbackList
              title="Make your next attempt stronger"
              items={
                feedback.improvements?.length
                  ? feedback.improvements
                  : (feedback.weaknesses ?? [])
              }
            />
          </div>
          <div className="grid gap-5 md:grid-cols-2">
            <FeedbackList
              title="Vocabulary to try"
              items={feedback.advancedVocabSuggestions ?? []}
            />
            <Card className="shadow-none">
              <CardHeader>
                <CardTitle className="text-base">
                  <h3>Your closing line</h3>
                </CardTitle>
              </CardHeader>
              <CardContent className="text-sm leading-relaxed text-muted-foreground">
                {feedback.missingConclusion
                  ? "This report identified a missing conclusion. End your next attempt by restating your main point and offering one takeaway."
                  : feedback.missingConclusion === false
                    ? "This report did not identify a missing conclusion. Keep your final takeaway clear and connected to your opening."
                    : "Conclusion feedback was not saved for this report. Listen for a clear final takeaway."}
              </CardContent>
            </Card>
          </div>
          <div className="flex flex-col justify-between gap-5 rounded-2xl bg-foreground p-6 text-background md:flex-row md:items-center">
            <div>
              <p className="mb-1 text-sm font-semibold text-background/75">
                A little practice goes a long way
              </p>
              <p className="max-w-3xl text-sm leading-relaxed">
                {feedback.practiceRecommendation ||
                  "Choose a focused exercise and bring it into your next recording."}
              </p>
            </div>
            <Button asChild className="shrink-0 rounded-full">
              <Link href="/coaching">
                Open training plan <ArrowUpRight className="ml-2 h-4 w-4" />
              </Link>
            </Button>
          </div>
        </TabsContent>
        <TabsContent value="transcript" className="space-y-5">
          <div>
            <h2 className="text-2xl font-semibold">Your Practice transcript</h2>
            <p className="mt-2 text-sm text-muted-foreground">
              Review the saved words, revisions, and language evidence for this
              attempt.
            </p>
          </div>
          <TranscriptRevisions
            key={session.id}
            sessionId={session.id}
            original={session.transcript}
            renderPdfPreview={(revisionId) => (
              <ReportPdfPreview
                key={revisionId}
                sessionId={session.id}
                revisionId={revisionId}
              />
            )}
          />
          <Card className="shadow-none">
            <CardHeader>
              <CardTitle>
                <h3>Your words, with context</h3>
              </CardTitle>
              <div className="mt-3 flex flex-wrap gap-3 text-xs">
                <span className="rounded bg-amber-100 px-2 py-1 text-amber-950">
                  Filler
                </span>
                <span className="rounded bg-sky-100 px-2 py-1 text-sky-950">
                  Repeated word
                </span>
                <span className="rounded bg-rose-100 px-2 py-1 text-rose-950">
                  Grammar evidence
                </span>
              </div>
            </CardHeader>
            <CardContent>
              {focusQuote && evidenceForDisplay(session.transcript ?? "", focusQuote.quote).valid && <div className="mb-4 flex flex-wrap items-center gap-2 rounded-xl border border-primary/20 bg-primary/5 p-3 text-sm"><span>Showing evidence in transcript: <span className="font-medium">?{focusQuote.quote}?</span></span><Button size="sm" variant="ghost" onClick={() => setFocusQuote(null)}>Clear highlight</Button></div>}
              {transcriptTiming && session.transcript ? (
                <SynchronizedTranscript
                  transcript={session.transcript}
                  alignment={transcriptTiming}
                  highlights={highlightTranscript(session.transcript, details)}
                  audioRef={audioRef}
                  focusRange={focusQuote ? resolveEvidenceLocation(session.transcript, focusQuote.quote, focusQuote.occurrence) : null}
                />
              ) : <>
                {focusQuote && evidenceForDisplay(session.transcript ?? "", focusQuote.quote).valid && <p className="mb-3 text-xs text-muted-foreground">Playback timing is unavailable for this report; the quote is shown below when present.</p>}
                <p className="whitespace-pre-wrap break-words text-base leading-loose">
                  {session.transcript
                    ? (() => {
                        const fr = focusQuote ? resolveEvidenceLocation(session.transcript, focusQuote.quote, focusQuote.occurrence) : null;
                        const segs = highlightTranscript(session.transcript, details);
                        let offset = 0;
                        const out: React.ReactNode[] = [];
                        segs.forEach((segment, index) => {
                          const start = offset; const end = offset + segment.text.length; offset = end;
                          const parts: Array<{ text: string; focused: boolean }> = [];
                          if (fr && end > fr.start && start < fr.end) {
                            const fs0 = Math.max(start, fr.start);
                            const fe0 = Math.min(end, fr.end);
                            if (start < fs0) parts.push({ text: session.transcript.slice(start, fs0), focused: false });
                            parts.push({ text: session.transcript.slice(fs0, fe0), focused: true });
                            if (fe0 < end) parts.push({ text: session.transcript.slice(fe0, end), focused: false });
                          } else {
                            parts.push({ text: session.transcript.slice(start, end), focused: false });
                          }
                          parts.forEach((part, pIndex) => {
                            const key = `${index}-${pIndex}`;
                            const content = segment.kind ? (
                              <mark key={key} title={titleCase(segment.kind)} className={`rounded-sm px-0.5 ${highlightStyles[segment.kind]}`}>{part.text}</mark>
                            ) : <React.Fragment key={key}>{part.text}</React.Fragment>;
                            out.push(part.focused ? <mark key={`${key}-focus`} data-evidence-focus="true" className="rounded-sm bg-primary/20 ring-2 ring-primary/40">{content}</mark> : content);
                          });
                        });
                        return out;
                      })()
                    : "No transcript was saved."}
                </p>
                <p className="mt-5 text-xs text-muted-foreground">
                  Highlights use exact phrases saved in this report. The
                  transcript may contain recognition errors.
                </p>
              </>}
            </CardContent>
          </Card>
          <Card className="shadow-none">
            <CardHeader>
              <CardTitle className="text-lg">
                <h3>Grammar corrections</h3>
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              {corrections.length ? (
                corrections.map((item, index) => (
                  <div
                    key={index}
                    className="rounded-xl border bg-background p-4"
                  >
                    <p className="text-sm">
                      <span className="font-semibold text-muted-foreground">
                        Original:{" "}
                      </span>
                      {item.original}
                    </p>
                    <p className="mt-2 text-sm">
                      <span className="font-semibold text-primary">Try: </span>
                      {item.corrected}
                    </p>
                    <p className="mt-3 text-sm text-muted-foreground">
                      {item.explanation}
                    </p>
                  </div>
                ))
              ) : (
                <p className="text-sm text-muted-foreground">
                  No exact corrections were saved for this report.
                </p>
              )}
              {(feedback.grammarErrors ?? []).length > 0 && (
                <div className="border-t pt-4">
                  <h3 className="mb-2 text-sm font-semibold">
                    Additional grammar feedback
                  </h3>
                  <ul className="list-inside list-disc space-y-2 text-sm text-muted-foreground">
                    {feedback.grammarErrors.map((error, index) => (
                      <li key={index}>{error}</li>
                    ))}
                  </ul>
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>
        <TabsContent value="rewrite" className="space-y-5">
          <div>
            <h2 className="text-2xl font-semibold">Your ideas, expressed more clearly</h2>
            <p className="mt-2 text-sm text-muted-foreground">A suggested rewrite of your speech. Check that it still reflects what you mean before using it.</p>
          </div>
          {details.improvedSpeech ? <>
            <div className="grid gap-5 lg:grid-cols-2">
              <Card className="shadow-none"><CardHeader><CardTitle className="text-base"><h3>What you said</h3></CardTitle></CardHeader><CardContent><p className="whitespace-pre-wrap break-words text-sm leading-loose">{session.transcript}</p></CardContent></Card>
              <Card className="border-primary/20 bg-primary/5 shadow-none"><CardHeader><CardTitle className="text-base"><h3>A clearer version</h3></CardTitle></CardHeader><CardContent><p className="whitespace-pre-wrap break-words text-sm leading-loose">{details.improvedSpeech}</p><Button variant="outline" size="sm" className="mt-5" onClick={async () => { try { await navigator.clipboard.writeText(details.improvedSpeech!); toast.success("Improved speech copied"); } catch { toast.error("Copy isn’t available. Select the text to copy it."); } }}>Copy improved speech</Button></CardContent></Card>
            </div>
            <FeedbackList title="What changed, and why" items={details.rewriteChanges ?? []} />
            <div className="rounded-2xl border bg-card p-5"><p className="mb-3 text-sm leading-relaxed">Notice one change you can bring into your next attempt. Practice it in your own words.</p><Button onClick={retry}><RotateCcw className="mr-2 h-4 w-4" />Try the same topic again</Button></div>
          </> : <Card className="shadow-none"><CardContent className="p-8"><p className="font-semibold">A rewrite isn’t available for this report.</p><p className="mt-2 text-sm text-muted-foreground">Earlier reports may not include one, and very short speeches may not provide enough ideas to rewrite. Record a new attempt with a supporting example.</p></CardContent></Card>}
        </TabsContent>
        <TabsContent value="standards" className="space-y-5">
          <h2 className="text-2xl font-semibold">How this Practice report was graded</h2>
          <Card className="shadow-none"><CardHeader><CardTitle><h3>What your score measures</h3></CardTitle><p className="text-sm text-muted-foreground">{modeTitle} · {session.rubricVersion ?? "Earlier standard"}</p></CardHeader><CardContent className="space-y-5">
            {rubricQuery.isError ? <div role="alert"><p>The grading guide couldn’t be loaded.</p><Button variant="outline" size="sm" onClick={() => rubricQuery.refetch()} className="mt-3">Retry grading guide</Button></div> : rubricQuery.isLoading ? <p role="status">Loading grading criteria…</p> : <>
              {currentRubric && rubric ? <><p className="text-sm leading-relaxed">{rubric.criteria}</p><div className="grid grid-cols-2 gap-3 sm:grid-cols-3">{skillNames.map(skill => <div key={skill} className="rounded-xl bg-secondary/60 p-4"><p className="text-sm font-medium">{titleCase(skill)}</p><p className="mt-1 text-xl font-semibold">{Math.round(rubric.weights[skill] * 100)}<span className="text-sm text-muted-foreground">% weight</span></p></div>)}</div><p className="text-xs text-muted-foreground">The overall score is the rounded weighted average of the six skills.</p></> : <p className="text-sm leading-relaxed">This report uses an earlier grading standard. A new attempt will use the current mode rubric. Compare scores from the same topic, mode, and grading version.</p>}
              <div className="grid gap-3 sm:grid-cols-2">{rubricQuery.data?.bands.map((band, index, bands) => <div key={band.minimum} className="rounded-xl border p-4"><p className="font-semibold">{band.minimum}–{(bands[index + 1]?.minimum ?? 101) - 1} · {band.label}</p><p className="mt-2 text-sm text-muted-foreground">{band.description}</p></div>)}</div>
            </>}
            {details.assessmentReliability && <div className="rounded-xl border border-primary/20 bg-primary/5 p-5"><p className="font-semibold">{titleCase(details.assessmentReliability.level)} text evidence</p><ul className="mt-3 space-y-2 text-sm leading-relaxed">{details.assessmentReliability.reasons.map((reason, index) => <li key={index}>{reason}</li>)}</ul></div>}
            <ul className="space-y-3 border-t pt-5 text-xs leading-relaxed text-muted-foreground">{(rubricQuery.data?.limitations ?? ["AI scores are coaching guidance and can vary.", "Fluency and confidence describe transcript patterns. Vocal tone, pronunciation and body language are not graded.", "Transcription may normalize grammar and filler words."]).map(item => <li key={item}>{item}</li>)}</ul>
          </CardContent></Card>
        </TabsContent>
        <TabsContent value="compare" className="space-y-5">
          <h2 className="text-2xl font-semibold">Compare Practice attempts</h2>
          {!hasComparison ? (
            <Card className="shadow-none">
              <CardContent className="p-8 text-center">
                <h3 className="text-xl font-semibold">
                  See what changes on your next attempt
                </h3>
                <p className="mx-auto my-4 max-w-lg text-sm text-muted-foreground">
                  Retry this topic. Your next report will compare each skill and
                  the full transcript with this attempt.
                </p>
                <Button onClick={retry}>
                  <RotateCcw className="mr-2 h-4 w-4" /> Record another attempt
                </Button>
              </CardContent>
            </Card>
          ) : previousQuery.isLoading ? (
            <p role="status" className="p-8 text-center">
              Loading the previous attempt…
            </p>
          ) : previousQuery.isError || !previous ? (
            <div role="alert" className="rounded-2xl border p-6">
              <p>The earlier attempt couldn’t be loaded.</p>
              <Button
                variant="outline"
                onClick={() => previousQuery.refetch()}
                className="mt-3"
              >
                Retry comparison
              </Button>
            </div>
          ) : previous.userId !== session.userId ? (
            <div role="note" className="rounded-2xl border p-6">
              <p className="font-medium">
                These attempts aren’t directly comparable.
              </p>
              <p className="mt-2 text-sm text-muted-foreground">
                A report can only be compared with an earlier attempt from the
                same account.
              </p>
            </div>
          ) : !comparison?.canShowScores ? (
            <div role="note" className="rounded-2xl border p-6">
              <p className="font-medium">
                These attempts aren’t directly comparable.
              </p>
              <p className="mt-2 text-sm text-muted-foreground">
                {!comparison?.topicMatches
                  ? "The topics differ, so the prompts—and what each answer could demonstrate—are different."
                  : "The practice modes differ, so each attempt was graded against different skill weights and criteria."}{" "}
                Retry with the same topic and mode to compare progress.
              </p>
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <Badge variant="outline">
                  Earlier attempt · {comparison.previousRubricLabel}
                </Badge>
                <Badge variant="outline">
                  This attempt · {comparison.currentRubricLabel}
                </Badge>
                <span className="text-muted-foreground">
                  {comparison.canShowDeltas
                    ? "Same grading standard: score changes are comparable."
                    : "Different grading standards: shown side by side without a progress judgment."}
                </span>
              </div>
              {!comparison.canShowDeltas && (
                <div
                  role="note"
                  className="rounded-2xl border border-amber-300/70 bg-amber-50 p-5 text-sm text-amber-950 dark:border-amber-400/30 dark:bg-amber-400/10 dark:text-amber-100"
                >
                  <p className="font-semibold">
                    Scores may not be directly comparable
                  </p>
                  <p className="mt-1 leading-relaxed">
                    These attempts used different rubric versions, so a score
                    change could reflect the grading standard rather than your
                    speaking. Both results are shown unchanged, with no
                    improvement or decline claim.
                  </p>
                </div>
              )}
              <Card className="overflow-hidden shadow-none">
                <CardHeader>
                  <CardTitle className="text-lg">
                    <h3>
                      {comparison.canShowDeltas
                        ? "Progress on the same topic"
                        : "Side-by-side results"}
                    </h3>
                  </CardTitle>
                  <p className="text-sm text-muted-foreground">
                    {comparison.canShowDeltas
                      ? "Previous attempt → this attempt. Changes are score points."
                      : "Each result is shown as recorded under its own rubric version."}
                  </p>
                </CardHeader>
                <CardContent>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-sm">
                      <thead>
                        <tr className="border-b text-muted-foreground">
                          <th className="py-3 font-medium">Skill</th>
                          <th className="px-3 py-3 font-medium">Previous</th>
                          <th className="px-3 py-3 font-medium">Now</th>
                          {comparison.canShowDeltas && (
                            <th className="py-3 text-right font-medium">
                              Change
                            </th>
                          )}
                        </tr>
                      </thead>
                      <tbody>
                        {(["overall", ...skillNames] as const).map((skill) => {
                          const delta = scores[skill] - previous.scores[skill];
                          return (
                            <tr key={skill} className="border-b last:border-0">
                              <th className="py-3 font-semibold">
                                {titleCase(skill)}
                              </th>
                              <td className="px-3 py-3">
                                {previous.scores[skill]}
                              </td>
                              <td className="px-3 py-3">{scores[skill]}</td>
                              {comparison.canShowDeltas && (
                                <td
                                  className={`py-3 text-right font-semibold ${delta > 0 ? "text-emerald-700 dark:text-emerald-400" : delta < 0 ? "text-destructive" : "text-muted-foreground"}`}
                                >
                                  {delta > 0 ? "+" : ""}
                                  {delta}
                                </td>
                              )}
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </CardContent>
              </Card>
              <div className="grid gap-5 md:grid-cols-2">
                {[
                  { label: "Previous transcript", value: previous },
                  { label: "This transcript", value: session },
                ].map((item) => (
                  <Card key={item.label} className="shadow-none">
                    <CardHeader>
                      <CardTitle className="text-base">
                        <h3>{item.label}</h3>
                      </CardTitle>
                      <p className="text-xs text-muted-foreground">
                        {formatSeconds(item.value.duration)} ·{" "}
                        {item.value.wordCount} words
                      </p>
                    </CardHeader>
                    <CardContent>
                      <p className="whitespace-pre-wrap break-words text-sm leading-relaxed">
                        {item.value.transcript || "No transcript saved."}
                      </p>
                    </CardContent>
                  </Card>
                ))}
              </div>
            </>
          )}
        </TabsContent>
      </Tabs>
      <ReportShareControls key={`shares:${session.id}`} sessionId={session.id} />
      <ReviewPanel sessionId={session.id} />
      <footer className="flex items-center justify-between gap-4 border-t pt-5">
        <p className="text-xs text-muted-foreground">
          Use each report to guide your practice.
        </p>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => setConfirmDelete(true)}
          className="text-destructive"
        >
          <Trash2 className="mr-2 h-4 w-4" /> Delete practice report
        </Button>
      </footer>
      <Dialog
        open={confirmDelete}
        onOpenChange={(value) => {
          if (!deletion.isPending) setConfirmDelete(value);
        }}
      >
        <DialogContent className="motion-reduce:animate-none">
          <DialogHeader>
            <DialogTitle>Delete this Practice report?</DialogTitle>
            <DialogDescription>
              This removes its recording, transcript, and report from your
              history. This action cannot be undone.
            </DialogDescription>
          </DialogHeader>
          <div className="flex justify-end gap-3">
            <Button
              variant="outline"
              disabled={deletion.isPending}
              onClick={() => setConfirmDelete(false)}
            >
              Keep report
            </Button>
            <Button
              variant="destructive"
              disabled={deletion.isPending}
              onClick={remove}
            >
              {deletion.isPending ? "Deleting…" : "Delete practice report"}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
