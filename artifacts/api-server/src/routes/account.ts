import { Router, type Request, type Response } from 'express';
import { unlink } from 'node:fs/promises';
import { db, analysisJobsTable, accountActionsTable, usersTable, sessionsTable, practiceSessionsTable, userStatsTable, userAchievementsTable, learningPreferencesTable, coachingCompletionsTable } from '@workspace/db';
import { eq, sql } from 'drizzle-orm';
import { resetAccountPassword, verifyAccountEmail, issueAccountAction } from '../lib/account-actions';
import { DUMMY_PASSWORD_HASH, validateCredentials, verifyPassword } from '../lib/passwords';
import { deleteAccountEmailPreviews, isEmailAvailable, isEmailPreviewMode, writeAccountEmail } from '../lib/email-preview';
import { clearSession } from '../lib/auth';
import { getRecordingPath } from '../lib/session-maintenance';
import { removeJobInput } from '../lib/analysis-jobs';
import { getRoleplayVoiceSettings, parseRoleplayVoicePreferenceBody } from '../lib/roleplay-voice';

const router = Router();
const forgotMessage = 'If an account uses that email, a password reset has been requested. In development, open the latest reset email in .local/email-previews on this computer.';
const attempts = new Map<string, { count: number; resetAt: number }>();
function allowAction(req: Request, res: Response): boolean {
  res.set('Cache-Control', 'no-store');
  let allowed = req.get('sec-fetch-site') !== 'cross-site';
  const origin = req.get('origin');
  if (origin) {
    try {
      const url = new URL(origin);
      allowed &&= url.host === (req.get('x-forwarded-host') || req.get('host')) ||
        (process.env.NODE_ENV !== 'production' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) && ['localhost', '127.0.0.1', '::1'].includes(req.hostname));
    } catch { allowed = false; }
  }
  if (!allowed) { res.status(403).json({ error: 'Open this action from the SpeakUp website.' }); return false; }
  const now = Date.now();
  for (const [key, entry] of attempts) if (entry.resetAt <= now) attempts.delete(key);
  const key = `${req.ip || req.socket.remoteAddress}:${req.path}`;
  if (attempts.size >= 10000 && !attempts.has(key)) { res.status(429).json({ error: 'Too many requests. Try again later.' }); return false; }
  const entry = attempts.get(key) || { count: 0, resetAt: now + 15 * 60000 };
  entry.count++; attempts.set(key, entry);
  if (entry.count > 10) { res.set('Retry-After', String(Math.ceil((entry.resetAt - now) / 1000))).status(429).json({ error: 'Too many requests. Try again later.' }); return false; }
  return true;
}
function requireUser(req: Request, res: Response): boolean {
  res.set('Cache-Control', 'private, no-store');
  if (!req.isAuthenticated()) { res.status(401).json({ error: 'Sign in to manage your account.' }); return false; }
  return true;
}
function failed(req: Request, res: Response, message: string) {
  req.log?.error({ operation: req.path }, 'Account action failed');
  res.status(503).json({ error: message });
}

router.get('/account/status', async (req, res) => {
  if (!requireUser(req, res)) return;
  try {
    const [user] = await db.select().from(usersTable).where(eq(usersTable.id, req.user!.id)).limit(1);
    if (!user) { res.status(401).json({ error: 'Sign in again.' }); return; }
    res.json({ emailVerified: Boolean(user.emailVerifiedAt), localAccount: Boolean(user.passwordHash), previewMode: isEmailPreviewMode(), emailAvailable: isEmailAvailable() });
  } catch { failed(req, res, 'Unable to load your account settings.'); }
});
router.get('/account/roleplay-voice', async (req, res) => {
  if (!requireUser(req, res)) return;
  try {
    const [preference] = await db
      .select({ provider: learningPreferencesTable.roleplayVoiceProvider })
      .from(learningPreferencesTable)
      .where(eq(learningPreferencesTable.userId, req.user!.id))
      .limit(1);
    res.json(getRoleplayVoiceSettings(preference?.provider));
  } catch { failed(req, res, 'Unable to load your Roleplay voice setting.'); }
});
router.patch('/account/roleplay-voice', async (req, res) => {
  if (!requireUser(req, res) || !allowAction(req, res)) return;
  const provider = parseRoleplayVoicePreferenceBody(req.body);
  if (!provider) { res.status(400).json({ error: 'Choose browser, OpenAI, or ElevenLabs without extra settings.' }); return; }
  const settings = getRoleplayVoiceSettings(provider);
  if (!settings.availableProviders.includes(provider)) {
    res.status(400).json({ error: 'That cloud voice is not configured on this server.' });
    return;
  }
  try {
    const saved = await db.transaction(async tx => {
      const [owner] = await tx
        .select({ id: usersTable.id })
        .from(usersTable)
        .where(eq(usersTable.id, req.user!.id))
        .for('update');
      if (!owner) return false;
      await tx
        .insert(learningPreferencesTable)
        .values({ userId: owner.id, roleplayVoiceProvider: provider })
        .onConflictDoUpdate({
          target: learningPreferencesTable.userId,
          set: { roleplayVoiceProvider: provider },
        });
      return true;
    });
    if (!saved) { res.status(401).json({ error: 'Sign in again.' }); return; }
    res.json(getRoleplayVoiceSettings(provider));
  } catch { failed(req, res, 'Unable to save your Roleplay voice setting.'); }
});
router.post('/auth/forgot-password', async (req, res) => {
  if (!allowAction(req, res)) return;
  const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { res.status(400).json({ error: 'Enter a valid email address.' }); return; }
  if (!isEmailAvailable()) { res.status(503).json({ error: 'Email delivery is not configured on this server.' }); return; }
  try {
    const [user] = await db.select().from(usersTable).where(eq(usersTable.email, email)).limit(1);
    await verifyPassword('account recovery timing padding', DUMMY_PASSWORD_HASH);
    if (user?.email) {
      const token = await issueAccountAction(user.id, 'reset');
      await writeAccountEmail(email, 'reset', token, user.id);
    }
  } catch { req.log?.error({ operation: 'forgot-password' }, 'Password reset preview could not be created'); }
  res.json({ message: forgotMessage });
});
router.post('/auth/reset-password', async (req, res) => {
  if (!allowAction(req, res)) return;
  let password: string;
  try { password = validateCredentials({ email: 'validation@example.com', password: req.body?.password }).password; }
  catch (error) { res.status(400).json({ error: (error as Error).message }); return; }
  const token = typeof req.body?.token === 'string' ? req.body.token : '';
  try {
    if (!await resetAccountPassword(token, password)) { res.status(400).json({ error: 'This reset link is invalid or expired. Request a new one.' }); return; }
    // The reset revoked every session; sign in again with the new password.
    await clearSession(res);
    res.json({ message: 'Password updated. Sign in with your new password.' });
  } catch { failed(req, res, 'Unable to reset your password right now.'); }
});
router.post('/auth/verify-email', async (req, res) => {
  if (!allowAction(req, res)) return;
  const token = typeof req.body?.token === 'string' ? req.body.token : '';
  try {
    if (!await verifyAccountEmail(token)) { res.status(400).json({ error: 'This verification link is invalid or expired. Request a new one from your profile.' }); return; }
    res.json({ message: 'Email verified. You can continue practicing.' });
  } catch { failed(req, res, 'Unable to verify your email right now.'); }
});
router.post('/account/resend-verification', async (req, res) => {
  if (!requireUser(req, res) || !allowAction(req, res)) return;
  if (!isEmailAvailable()) { res.status(503).json({ error: 'Email delivery is not configured on this server.' }); return; }
  try {
    const [user] = await db.select().from(usersTable).where(eq(usersTable.id, req.user!.id)).limit(1);
    if (!user?.email) { res.status(400).json({ error: 'This account has no email address.' }); return; }
    if (user.emailVerifiedAt) { res.json({ message: 'Your email is already verified.' }); return; }
    const token = await issueAccountAction(user.id, 'verify');
    await writeAccountEmail(user.email, 'verify', token, user.id);
    res.json({ message: isEmailPreviewMode() ? 'Open the latest verification email in .local/email-previews on this computer. The link expires in 24 hours.' : 'A verification link has been sent. The link expires in 24 hours.' });
  } catch { failed(req, res, 'Unable to create a verification preview right now.'); }
});
router.delete('/account', async (req, res) => {
  if (!requireUser(req, res) || !allowAction(req, res)) return;
  try {
    const [user] = await db.select().from(usersTable).where(eq(usersTable.id, req.user!.id)).limit(1);
    if (!user) { res.status(401).json({ error: 'Sign in again.' }); return; }
    if (!user.passwordHash) { res.status(409).json({ error: 'Set a password using the password reset page before deleting this account.' }); return; }
    if (req.body?.confirmation !== user.email) { res.status(400).json({ error: 'Type your complete email address to confirm deletion.' }); return; }
    const password = req.body?.password;
    if (typeof password !== 'string' || password.length > 128 || !await verifyPassword(password, user.passwordHash)) { res.status(401).json({ error: 'Your current password is incorrect.' }); return; }
    const recordings = await db.transaction(async tx => {
      const [current] = await tx.select().from(usersTable).where(eq(usersTable.id, user.id)).for('update');
      if (!current || current.passwordHash !== user.passwordHash) throw new Error('Account changed; sign in again.');
      const jobs = await tx.delete(analysisJobsTable).where(eq(analysisJobsTable.userId, user.id)).returning({ inputPath: analysisJobsTable.inputPath });
      const reports = await tx.delete(practiceSessionsTable).where(eq(practiceSessionsTable.userId, user.id)).returning();
      await tx.delete(userStatsTable).where(eq(userStatsTable.userId, user.id));
      await tx.delete(userAchievementsTable).where(eq(userAchievementsTable.userId, user.id));
      await tx.delete(learningPreferencesTable).where(eq(learningPreferencesTable.userId, user.id));
      await tx.delete(coachingCompletionsTable).where(eq(coachingCompletionsTable.userId, user.id));
      await tx.delete(accountActionsTable).where(eq(accountActionsTable.userId, user.id));
      await tx.delete(sessionsTable).where(sql`${sessionsTable.sess}->'user'->>'id' = ${user.id}`);
      await tx.delete(usersTable).where(eq(usersTable.id, user.id));
      return { reports, jobs };
    });
    let cleanupPending = false;
    for (const report of recordings.reports) {
      const filename = getRecordingPath(report.audioUrl);
      if (filename) await unlink(filename).catch(error => { if (error.code !== 'ENOENT') cleanupPending = true; });
    }
    if (recordings.jobs.length) {
      for (const job of recordings.jobs) await removeJobInput(job.inputPath).catch(() => { cleanupPending = true; });
    }
    await deleteAccountEmailPreviews(user.id).catch(() => { cleanupPending = true; });
    await clearSession(res);
    res.json({ message: 'Your account and saved practice data have been deleted.', cleanupPending });
  } catch { failed(req, res, 'Unable to delete your account right now. Please sign in and try again.'); }
});
export default router;
