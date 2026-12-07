export const MAX_JOB_ATTEMPTS = 3;
export const CLAIM_SQL = `WITH next AS (
 SELECT id FROM analysis_jobs WHERE attempts < 3 AND next_attempt_at <= now() AND expires_at > now() AND
 (status = 'queued' OR (status = 'running' AND lease_until < now()))
 ORDER BY created_at FOR UPDATE SKIP LOCKED LIMIT 1
) UPDATE analysis_jobs j SET status='running', stage='transcribing', attempts=j.attempts+1,
 lease_token=$1, lease_until=now()+interval '2 minutes', updated_at=now()
 FROM next WHERE j.id=next.id RETURNING j.*`;

export function isTransientAnalysisError(error: unknown): boolean {
  const messages: string[] = [];
  let current: any = error;
  for (let depth = 0; current && depth < 5; depth++, current = current.cause) {
    messages.push(String(current.message || current));
    if ([400, 401, 402, 403, 404, 413, 415, 422].includes(Number(current.status)) || current.code === 'ENOENT') return false;
  }
  return !/insufficient.quota|quota.*(exceed|unavailable|exhaust)|billing|api.?key.*(invalid|not configured)|authentication|unsupported audio|no speech|no longer exists|invalid input|request was deleted/i.test(messages.join(' '));
}
