export function clearPracticeHandoff(): boolean {
  let cleared = true;
  for (const key of ['speakup_current_topic', 'speakup_practice_goal', 'speakup_retry_session', 'speakup_practice_mode', 'speakup_auth_return_to']) {
    try { window.sessionStorage.removeItem(key); }
    catch { cleared = false; }
  }
  return cleared;
}
