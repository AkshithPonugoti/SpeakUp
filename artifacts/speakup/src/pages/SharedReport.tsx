import { useEffect, useState } from "react";
import { Link } from "wouter";
import { Clock3, Loader2, LockKeyhole, Mic } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

const skills = [
  "grammar",
  "vocabulary",
  "fluency",
  "structure",
  "relevance",
  "confidence",
] as const;

type SharedReportDto = {
  expiresAt: string;
  report: {
    topic: string;
    category: string;
    difficulty: string;
    practiceMode: string;
    rubricVersion: string | null;
    duration: number;
    transcript: string;
    wordCount: number;
    sentenceCount: number;
    createdAt: string;
    scores: Record<(typeof skills)[number] | "overall", number>;
    feedback: {
      summary: string;
      strengths: string[];
      weaknesses: string[];
      improvements: string[];
      grammarErrors: string[];
      repeatedWords: string[];
      fillerWords: string[];
      speakingLevel: string;
      practiceRecommendation: string;
    };
  };
};

function fragmentSecret() {
  if (typeof window === "undefined") return "";
  const value = window.location.hash.slice(1);
  try {
    return decodeURIComponent(value);
  } catch {
    return "";
  }
}

function formatDuration(seconds: number) {
  const minutes = Math.floor(seconds / 60);
  const remainder = Math.max(0, seconds % 60);
  return `${minutes}:${String(remainder).padStart(2, "0")}`;
}

export default function SharedReport({ shareId }: { shareId: string }) {
  const [secret] = useState(fragmentSecret);
  const [state, setState] = useState<
    | { status: "loading" }
    | { status: "error" }
    | { status: "ready"; data: SharedReportDto }
  >({ status: "loading" });

  useEffect(() => {
    window.history.replaceState(
      window.history.state,
      "",
      `${window.location.pathname}${window.location.search}`,
    );
    if (!secret) {
      setState({ status: "error" });
      return;
    }
    const controller = new AbortController();
    void fetch(`${import.meta.env.BASE_URL}api/report-shares/resolve`, {
      method: "POST",
      credentials: "omit",
      cache: "no-store",
      referrerPolicy: "no-referrer",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ shareId, secret }),
      signal: controller.signal,
    })
      .then(async (response) => {
        if (!response.ok) throw new Error("Unavailable");
        return (await response.json()) as SharedReportDto;
      })
      .then((data) => setState({ status: "ready", data }))
      .catch((error) => {
        if ((error as { name?: string }).name !== "AbortError")
          setState({ status: "error" });
      });
    return () => controller.abort();
  }, [secret, shareId]);

  if (state.status === "loading")
    return (
      <main className="flex min-h-[100dvh] items-center justify-center bg-background p-6">
        <div role="status" className="flex items-center gap-3">
          <Loader2 className="h-6 w-6 animate-spin text-primary motion-reduce:animate-none" />
          Opening shared report...
        </div>
      </main>
    );

  if (state.status === "error")
    return (
      <main className="flex min-h-[100dvh] items-center justify-center bg-background p-6">
        <Card className="w-full max-w-lg border-dashed text-center shadow-none">
          <CardContent className="p-9">
            <LockKeyhole className="mx-auto h-9 w-9 text-muted-foreground" />
            <h1 className="mt-5 text-2xl font-bold">Shared report unavailable</h1>
            <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
              This link is invalid, expired, or has been revoked. Ask the report
              owner for a new link.
            </p>
            <Link
              href="/"
              className="mt-6 inline-block text-sm font-semibold text-primary hover:underline"
            >
              Learn about SpeakUp
            </Link>
          </CardContent>
        </Card>
      </main>
    );

  const { report, expiresAt } = state.data;
  return (
    <main className="min-h-[100dvh] bg-background">
      <header className="border-b bg-card/80 backdrop-blur-xl">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-5 py-4 md:px-8">
          <Link href="/" className="flex items-center gap-2 font-bold text-primary">
            <Mic className="h-5 w-5" /> SpeakUp
          </Link>
          <span className="flex items-center gap-2 text-xs text-muted-foreground">
            <LockKeyhole className="h-3.5 w-3.5" /> Read-only shared report
          </span>
        </div>
      </header>

      <div className="mx-auto max-w-6xl space-y-7 p-5 md:p-8">
        <section className="relative overflow-hidden rounded-[2rem] bg-foreground p-7 text-background md:p-10">
          <div className="absolute -right-20 -top-20 h-56 w-56 rounded-full border-[32px] border-primary/25" />
          <div className="relative max-w-3xl">
            <p className="font-mono text-xs uppercase tracking-[0.22em] text-primary">
              Shared speaking report
            </p>
            <h1 className="mt-4 text-fluid-page-title font-bold tracking-tight">
              {report.topic}
            </h1>
            <div className="mt-5 flex flex-wrap gap-2 text-xs">
              <Badge variant="secondary">{report.category}</Badge>
              <Badge variant="secondary">{report.practiceMode} mode</Badge>
              <Badge variant="secondary">{report.difficulty}</Badge>
            </div>
          </div>
        </section>

        <div className="grid gap-5 lg:grid-cols-[280px_1fr]">
          <Card className="border-primary/20 bg-primary/5 shadow-none">
            <CardContent className="p-6">
              <p className="text-xs font-bold uppercase tracking-widest text-primary">
                Overall score
              </p>
              <p className="my-4 text-7xl font-bold tracking-tighter">
                {report.scores.overall}
                <span className="ml-2 text-base font-normal text-muted-foreground">
                  /100
                </span>
              </p>
              <Badge variant="outline">{report.feedback.speakingLevel}</Badge>
              <div className="mt-6 flex justify-between border-t pt-4 text-xs text-muted-foreground">
                <span>{formatDuration(report.duration)}</span>
                <span>{report.wordCount} words</span>
              </div>
            </CardContent>
          </Card>
          <Card className="shadow-none">
            <CardHeader>
              <CardTitle>The big picture</CardTitle>
            </CardHeader>
            <CardContent>
              <p className="text-lg leading-relaxed">
                {report.feedback.summary || "No summary was saved for this report."}
              </p>
              <p className="mt-5 text-xs text-muted-foreground">
                Recorded {new Date(report.createdAt).toLocaleDateString()} / {report.sentenceCount} sentences
              </p>
            </CardContent>
          </Card>
        </div>

        <section aria-labelledby="shared-scores">
          <h2 id="shared-scores" className="text-2xl font-bold">
            Skill profile
          </h2>
          <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {skills.map((skill) => (
              <div key={skill} className="rounded-2xl border bg-card p-5">
                <div className="flex items-center justify-between capitalize">
                  <span className="font-semibold">{skill}</span>
                  <span className="text-xl font-bold">{report.scores[skill]}</span>
                </div>
                <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-secondary">
                  <div
                    className="h-full rounded-full bg-primary"
                    style={{
                      width: `${Math.max(0, Math.min(100, report.scores[skill]))}%`,
                    }}
                  />
                </div>
              </div>
            ))}
          </div>
        </section>

        <div className="grid gap-5 md:grid-cols-2">
          <Card className="shadow-none">
            <CardHeader>
              <CardTitle>Strengths</CardTitle>
            </CardHeader>
            <CardContent>
              <ul className="space-y-3 text-sm leading-relaxed">
                {(report.feedback.strengths.length
                  ? report.feedback.strengths
                  : ["No specific strengths were saved."]
                ).map((item, index) => (
                  <li key={index} className="flex gap-3">
                    <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-600" />
                    {item}
                  </li>
                ))}
              </ul>
            </CardContent>
          </Card>
          <Card className="shadow-none">
            <CardHeader>
              <CardTitle>Next steps</CardTitle>
            </CardHeader>
            <CardContent>
              <ul className="space-y-3 text-sm leading-relaxed">
                {(report.feedback.improvements.length
                  ? report.feedback.improvements
                  : report.feedback.weaknesses.length
                    ? report.feedback.weaknesses
                    : ["No specific next steps were saved."]
                ).map((item, index) => (
                  <li key={index} className="flex gap-3">
                    <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-primary" />
                    {item}
                  </li>
                ))}
              </ul>
            </CardContent>
          </Card>
        </div>

        <Card className="shadow-none">
          <CardHeader>
            <CardTitle>Transcript</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="whitespace-pre-wrap break-words text-sm leading-loose">
              {report.transcript || "No transcript was saved."}
            </p>
          </CardContent>
        </Card>

        <footer className="flex flex-col justify-between gap-3 border-t py-5 text-xs text-muted-foreground sm:flex-row sm:items-center">
          <p>
            AI feedback is coaching guidance and may contain transcription or
            scoring errors.
          </p>
          <p className="flex shrink-0 items-center gap-2">
            <Clock3 className="h-3.5 w-3.5" /> Link expires {new Date(expiresAt).toLocaleString()}
          </p>
        </footer>
      </div>
    </main>
  );
}
