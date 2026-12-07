import { createHash } from 'node:crypto';
import {
  GetCurrentAuthUserResponse,
} from '@workspace/api-zod';
import { db, usersTable } from '@workspace/db';
import { Router, type IRouter, type Request, type Response } from 'express';
import { eq } from 'drizzle-orm';
import { DUMMY_PASSWORD_HASH, hashPassword, validateCredentials, verifyPassword } from '../lib/passwords';

import {
  clearSession,
  createSession,
  deleteSession,
  getSessionId,
  SESSION_COOKIE,
  SESSION_TTL,
} from '../lib/auth';

import { issueAccountAction } from '../lib/account-actions';
import { isEmailAvailable, writeAccountEmail } from '../lib/email-preview';


const router: IRouter = Router();

function setSessionCookie(req: Request, res: Response, sid: string) {
  const isProduction = process.env.NODE_ENV === 'production' || req.secure || req.get('x-forwarded-proto') === 'https';
  res.cookie(SESSION_COOKIE, sid, {
    httpOnly: true,
    secure: isProduction,
    sameSite: 'lax',
    path: '/',
    maxAge: SESSION_TTL,
  });
}

function getSafeReturnTo(value: unknown): string {
  if (
    typeof value !== 'string' ||
    !value.startsWith('/') ||
    value.startsWith('//')
  ) {
    return '/';
  }
  return value;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function getErrorStatus(
  value: Record<string, unknown>,
): number | string | undefined {
  if (typeof value.status === 'number' || typeof value.status === 'string') {
    return value.status;
  }
  if (
    typeof value.statusCode === 'number' ||
    typeof value.statusCode === 'string'
  ) {
    return value.statusCode;
  }
  return undefined;
}

function getSafeErrorMetadata(error: unknown) {
  if (!isRecord(error)) {
    return { errorName: typeof error };
  }

  const errorStatus = getErrorStatus(error);
  const causeStatus = isRecord(error.cause)
    ? getErrorStatus(error.cause)
    : undefined;

  return {
    errorName: error instanceof Error ? error.name : 'Error',
    errorStatus: errorStatus ?? causeStatus,
  };
}

const attempts = new Map<string, { count: number; resetAt: number }>();
const ATTEMPT_WINDOW = 15 * 60 * 1000;
function allowAttempt(req: Request, res: Response): boolean {
  const now = Date.now();
  for (const [key, entry] of attempts) if (entry.resetAt <= now) attempts.delete(key);
  const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase().slice(0, 254) : '';
  const keys = [`ip:${req.ip || req.socket.remoteAddress || 'unknown'}`, `email:${email}`];
  if (attempts.size + keys.filter(key => !attempts.has(key)).length > 10000) {
    res.set('Retry-After', '900').status(429).json({ error: 'Too many attempts. Try again in 15 minutes.' });
    return false;
  }
  for (const [index, key] of keys.entries()) {
    const entry = attempts.get(key) || { count: 0, resetAt: now + ATTEMPT_WINDOW };
    entry.count += 1;
    attempts.set(key, entry);
    if (entry.count > (index === 0 ? 30 : 10)) {
      res.set('Retry-After', String(Math.ceil((entry.resetAt - now) / 1000))).status(429).json({ error: 'Too many attempts. Try again later.' });
      return false;
    }
  }
  return true;
}
function allowAuthOrigin(req: Request, res: Response): boolean {
  const origin = req.get('origin');
  let allowed = req.get('sec-fetch-site') !== 'cross-site';
  if (origin) {
    try {
      const url = new URL(origin);
      const host = req.get('x-forwarded-host') || req.get('host');
      const localHost = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
      allowed &&= url.host === host || (process.env.NODE_ENV !== 'production' && localHost && ['localhost', '127.0.0.1', '::1'].includes(req.hostname));
    } catch { allowed = false; }
  }
  if (!allowed) res.status(403).json({ error: 'Sign in from the SpeakUp website.' });
  return allowed;
}
async function startLocalSession(req: Request, res: Response, user: typeof usersTable.$inferSelect) {
  const authUser = { id: user.id, email: user.email, firstName: user.firstName, lastName: user.lastName, profileImageUrl: user.profileImageUrl };
  const sid = await createSession({ user: authUser, access_token: 'local-password', credentialVersion: createHash('sha256').update(user.passwordHash || '').digest('hex') });
  const previousSid = getSessionId(req);
  if (previousSid) await deleteSession(previousSid);
  setSessionCookie(req, res, sid);
  res.json({ user: authUser });
}
router.post('/auth/register', async (req: Request, res: Response) => {
  res.set('Cache-Control', 'no-store');
  if (!allowAuthOrigin(req, res) || !allowAttempt(req, res)) return;
  let credentials;
  try { credentials = validateCredentials(req.body, true); }
  catch (error) { res.status(400).json({ error: (error as Error).message }); return; }
  try {
    const { email, password, firstName } = credentials;
    const passwordHash = await hashPassword(password);
    const [user] = await db.insert(usersTable).values({ email, firstName, passwordHash }).onConflictDoNothing({ target: usersTable.email }).returning();
    if (!user) {
      res.status(409).json({ error: 'Unable to create an account with these details. Try signing in.' });
      return;
    }
    if (isEmailAvailable()) {
      const token = await issueAccountAction(user.id, 'verify');
      await writeAccountEmail(email, 'verify', token, user.id);
    }
    await startLocalSession(req, res, user);
  } catch (error) {
    req.log?.error(getSafeErrorMetadata(error), 'Account registration failed');
    res.status(503).json({ error: 'Unable to create your account right now. Please try again.' });
  }
});
router.post('/auth/login', async (req: Request, res: Response) => {
  res.set('Cache-Control', 'no-store');
  if (!allowAuthOrigin(req, res) || !allowAttempt(req, res)) return;
  let credentials;
  try { credentials = validateCredentials(req.body); }
  catch { res.status(401).json({ error: 'Email or password is incorrect.' }); return; }
  try {
    const [user] = await db.select().from(usersTable).where(eq(usersTable.email, credentials.email)).limit(1);
    const verified = await verifyPassword(credentials.password, user?.passwordHash || DUMMY_PASSWORD_HASH);
    if (!verified || !user?.passwordHash) {
      res.status(401).json({ error: 'Email or password is incorrect.' });
      return;
    }
    await startLocalSession(req, res, user);
  } catch (error) {
    req.log?.error(getSafeErrorMetadata(error), 'Account sign-in failed');
    res.status(503).json({ error: 'Unable to sign in right now. Please try again.' });
  }
});

router.get('/auth/user', (req: Request, res: Response) => {
  res.json(
    GetCurrentAuthUserResponse.parse({
      user: req.isAuthenticated() ? req.user : null,
    }),
  );
});

router.get('/login', (_req, res) => { res.redirect('/login'); });
router.get('/logout', async (req, res) => {
  await clearSession(res, getSessionId(req));
  res.redirect(getSafeReturnTo(req.query.returnTo));
});
export default router;
