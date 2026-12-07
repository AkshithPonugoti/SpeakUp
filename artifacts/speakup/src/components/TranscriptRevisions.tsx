import { useState, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Input } from '@/components/ui/input';
import { useAuth } from '@workspace/auth-web';

type Revision = { id: number; transcript: string; reason: string; scores: Record<string, number>; feedback: { summary: string; improvements: string[] }; createdAt: string };
async function request(path: string, body?: unknown) {
  const response = await fetch(`${import.meta.env.BASE_URL}api/${path}`, { credentials: 'include', ...(body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}) });
  const result = await response.json(); if (!response.ok) throw new Error(result.error || 'Could not save your changes.'); return result;
}
export default function TranscriptRevisions({ sessionId, original, renderPdfPreview }: { sessionId: number; original: string; renderPdfPreview: (revisionId: number) => ReactNode }) {
  const { user } = useAuth();
  const [editing, setEditing] = useState(false), [text, setText] = useState(original), [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false), [message, setMessage] = useState(''), [error, setError] = useState('');
  const [issueKind, setIssueKind] = useState('recognition'), [comment, setComment] = useState('');
  const client = useQueryClient();
  const key = ['report-revisions', user?.id, sessionId];
  const query = useQuery<{ revisions: Revision[] }>({ queryKey: key, queryFn: () => request(`sessions/${sessionId}/revisions`), enabled: Boolean(user?.id) });
  const evaluate = async () => {
    setBusy(true); setMessage(''); setError('');
    try { await request(`sessions/${sessionId}/revisions`, { transcript: text, reason }); await client.invalidateQueries({ queryKey: key }); setEditing(false); setMessage('Edited text evaluated. Your original speech scores remain unchanged.'); }
    catch (error) { setError(error instanceof Error ? error.message : 'Evaluation failed.'); }
    finally { setBusy(false); }
  };
  const report = async () => {
    setBusy(true); setError(''); setMessage('');
    try { await request(`sessions/${sessionId}/feedback-events`, { kind: issueKind, comment }); setComment(''); setMessage('Your feedback was saved to your account.'); }
    catch (error) { setError(error instanceof Error ? error.message : 'Could not save feedback.'); }
    finally { setBusy(false); }
  };
  return <section className="space-y-5 rounded-2xl border bg-card p-5 md:p-6" aria-labelledby="revision-title">
    <div className="flex flex-wrap items-start justify-between gap-3"><div><h3 id="revision-title" className="text-lg font-semibold">Was your speech recognized correctly?</h3><p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted-foreground">Correct recognition mistakes and evaluate the edited language. Revisions are saved separately and do not change speaking scores, progress, or achievements.</p></div><Button variant="outline" onClick={() => { setText(original); setEditing(!editing); }} disabled={busy}>{editing ? 'Close editor' : 'Correct transcript'}</Button></div>
    {editing && <div className="space-y-3"><label htmlFor="edited-transcript" className="text-sm font-medium">Edited transcript</label><Textarea id="edited-transcript" value={text} onChange={event => setText(event.target.value)} maxLength={20000} rows={8} disabled={busy} /><label htmlFor="revision-reason" className="block text-sm font-medium">What was recognized incorrectly? (optional)</label><Input id="revision-reason" value={reason} onChange={event => setReason(event.target.value)} maxLength={500} disabled={busy} /><Button onClick={evaluate} disabled={busy || !text.trim() || text.trim() === original.trim()}>{busy ? 'Evaluating edited text…' : 'Evaluate edited text'}</Button></div>}
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}{message && <p role="status" className="text-sm text-primary">{message}</p>}
    {query.isError && <div role="alert" className="text-sm"><p>Saved text evaluations could not be loaded.</p><Button size="sm" variant="outline" onClick={() => query.refetch()}>Retry</Button></div>}
    {query.data?.revisions.map((revision, index) => <details key={revision.id} className="rounded-xl border p-4"><summary className="cursor-pointer text-sm font-semibold">Edited-text evaluation #{query.data!.revisions.length - index} · {new Date(revision.createdAt).toLocaleDateString()}</summary><div className="mt-4 space-y-4"><p className="text-xs text-muted-foreground">Language feedback only · excluded from speaking progress</p><div className="grid grid-cols-2 gap-3 sm:grid-cols-4">{Object.entries(revision.scores).map(([skill, score]) => <div key={skill} className="rounded-lg bg-secondary/50 p-3"><p className="text-xs capitalize">{skill}</p><p className="mt-1 font-semibold">{score}/100</p></div>)}</div><p className="text-sm leading-relaxed">{revision.feedback.summary}</p><p className="whitespace-pre-wrap break-words text-sm leading-loose">{revision.transcript}</p><ul className="space-y-2 text-sm">{revision.feedback.improvements?.map((item, index) => <li key={index}>{item}</li>)}</ul>{renderPdfPreview(revision.id)}</div></details>)}
    <details className="border-t pt-4"><summary className="cursor-pointer text-sm font-medium">Report a recognition mistake or unhelpful feedback</summary><div className="mt-4 space-y-3"><label htmlFor="feedback-kind" className="block text-sm">What went wrong?</label><select id="feedback-kind" value={issueKind} onChange={event => setIssueKind(event.target.value)} className="w-full rounded-lg border bg-background p-2 text-sm"><option value="recognition">Recognition mistake</option><option value="unhelpful">Feedback unhelpful</option></select><label htmlFor="feedback-comment" className="block text-sm">Details (optional)</label><Textarea id="feedback-comment" value={comment} maxLength={1000} onChange={event => setComment(event.target.value)} /><Button onClick={report} disabled={busy}>Save feedback</Button></div></details>
  </section>;
}
