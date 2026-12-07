import type { QueryClient } from '@tanstack/react-query';
import { clearPracticeHandoff } from '@workspace/auth-web';
import { createRecordingDraftStore } from './recording-drafts';

export async function deleteLocalAccountData(userId: string, queryClient: Pick<QueryClient, 'cancelQueries' | 'clear'>): Promise<boolean> {
  let cleanupPending = !clearPracticeHandoff();
  try { window.localStorage.removeItem(`speakup_completed_exercises:${userId}`); }
  catch { cleanupPending = true; }
  // Clear caches even when one of the browser storage APIs is unavailable.
  try { await queryClient.cancelQueries(); }
  catch { cleanupPending = true; }
  queryClient.clear();
  try { await createRecordingDraftStore(userId).delete(); }
  catch { cleanupPending = true; }
  return cleanupPending;
}

export function accountDeletionDestination(serverPending: boolean, browserPending: boolean): string {
  const cleanup = serverPending ? (browserPending ? 'server-and-browser' : 'server') : browserPending ? 'browser' : '';
  return '/login?account=deleted' + (cleanup ? '&cleanup=' + cleanup : '');
}
export function accountDeletionNotice(cleanup: string | null): string {
  let notice = 'Your account and saved practice data have been deleted.';
  if (cleanup === 'server' || cleanup === 'server-and-browser') notice = 'Your account was deleted. Some recording or email preview files could not be removed from the server. Check server file permissions and remove the remaining files.';
  if (cleanup === 'browser' || cleanup === 'server-and-browser') notice += ' Some saved practice could not be removed from this browser. Clear SpeakUp site data in your browser settings to remove it.';
  return notice;
}
