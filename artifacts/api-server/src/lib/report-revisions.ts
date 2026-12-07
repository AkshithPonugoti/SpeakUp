export function validateRevision(value: unknown, original: string): { transcript: string; reason: string } | null {
  if (!value || typeof value !== 'object') return null;
  const body = value as Record<string, unknown>;
  if (typeof body.transcript !== 'string' || (body.reason !== undefined && typeof body.reason !== 'string')) return null;
  const transcript = body.transcript.trim();
  const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
  if (!transcript || transcript.length > 20000 || transcript === original.trim() || reason.length > 500) return null;
  return { transcript, reason };
}

export function validateFeedbackEvent(value: unknown): { kind: 'recognition' | 'unhelpful'; comment: string } | null {
  if (!value || typeof value !== 'object') return null;
  const body = value as Record<string, unknown>;
  if (!['recognition', 'unhelpful'].includes(String(body.kind)) || (body.comment !== undefined && typeof body.comment !== 'string')) return null;
  const comment = typeof body.comment === 'string' ? body.comment.trim() : '';
  return comment.length > 1000 ? null : { kind: body.kind as 'recognition' | 'unhelpful', comment };
}
