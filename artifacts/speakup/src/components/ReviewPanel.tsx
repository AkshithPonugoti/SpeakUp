import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Plus, Clock, User } from "lucide-react";
import { toast } from "sonner";

type Review = {
  id: number;
  reviewerName: string;
  timestampSeconds: number;
  type: string;
  content: string;
  createdAt: string;
};

export function ReviewPanel({ sessionId }: { sessionId: number }) {
  const [reviews, setReviews] = useState<Review[]>([]);
  const [loading, setLoading] = useState(true);
  const [content, setContent] = useState("");
  const [timestampSeconds, setTimestampSeconds] = useState(0);
  const [type, setType] = useState<"text" | "audio">("text");
  const errorRef = useRef<string>("");

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/sessions/${sessionId}/reviews`, { credentials: "include" })
      .then(async (r) => {
        if (!r.ok) throw new Error("Unable to load reviews.");
        return r.json();
      })
      .then((data) => {
        if (!cancelled) setReviews(data.reviews ?? []);
      })
      .catch(() => {})
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [sessionId]);

  const addReview = async () => {
    const c = content.trim();
    if (!c) { errorRef.current = "Review content is required."; return; }
    try {
      const res = await fetch(`/api/sessions/${sessionId}/reviews`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ timestampSeconds, type, content: c }),
      });
      if (!res.ok) throw new Error("Unable to add review.");
      const review = await res.json();
      setReviews((prev) => [review, ...prev]);
      setContent("");
      setTimestampSeconds(0);
      errorRef.current = "";
      toast.success("Review added.");
    } catch {
      toast.error("Unable to add review.");
    }
  };

  const formatTime = (seconds: number) =>
    `${Math.floor(seconds / 60).toString().padStart(2, '0')}:${(seconds % 60).toString().padStart(2, '0')}`;

  if (loading) return <div className="p-4 text-center text-muted-foreground">Loading reviews…</div>;

  return (
    <Card>
      <CardContent className="p-5">
        <div className="flex items-center justify-between mb-4">
          <h3 className="font-semibold flex items-center gap-2">
            <User className="w-4 h-4" /> Mentor & Peer Reviews
          </h3>
          <p className="text-xs text-muted-foreground">{reviews.length} review(s)</p>
        </div>

        <div className="space-y-4 mb-6">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="flex flex-col gap-1">
              <label className="text-xs font-medium text-muted-foreground">Timestamp</label>
              <input
                type="number"
                min={0}
                value={timestampSeconds}
                onChange={(e) => setTimestampSeconds(Number(e.target.value))}
                className="rounded-lg border bg-background px-3 py-2 text-sm"
                placeholder="seconds"
              />
            </div>
            <div className="flex flex-col gap-1">
              <label className="text-xs font-medium text-muted-foreground">Type</label>
              <select
                value={type}
                onChange={(e) => setType(e.target.value as "text" | "audio")}
                className="rounded-lg border bg-background px-3 py-2 text-sm"
              >
                <option value="text">Text</option>
                <option value="audio">Audio</option>
              </select>
            </div>
            <div className="flex flex-col gap-1">
              <label className="text-xs font-medium text-muted-foreground">Content</label>
              <textarea
                value={content}
                onChange={(e) => setContent(e.target.value)}
                rows={2}
                className="rounded-lg border bg-background px-3 py-2 text-sm"
                placeholder="Your feedback…"
              />
            </div>
          </div>
          {errorRef.current && <p className="text-xs text-destructive">{errorRef.current}</p>}
          <Button
            onClick={addReview}
            disabled={!content.trim()}
            className="w-full sm:w-auto"
          >
            <Plus className="mr-2 h-4 w-4" /> Add review
          </Button>
        </div>

        <div>
          <h4 className="text-sm font-semibold mb-3">Reviews</h4>
          {reviews.length === 0 ? (
            <p className="text-sm text-muted-foreground">No reviews yet. Add the first one.</p>
          ) : (
            <div className="space-y-3">
              {reviews.map((r) => (
                <div key={r.id} className="rounded-xl border p-3 bg-muted/40">
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <span className="text-xs font-semibold">{r.reviewerName}</span>
                    <span className="text-xs text-muted-foreground">{formatTime(r.timestampSeconds)}</span>
                    <span className="text-xs text-muted-foreground">{r.type}</span>
                  </div>
                  <p className="text-sm">{r.content}</p>
                  <p className="text-xs text-muted-foreground mt-1">
                    {new Date(r.createdAt).toLocaleDateString()}
                  </p>
                </div>
              ))}
            </div>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
