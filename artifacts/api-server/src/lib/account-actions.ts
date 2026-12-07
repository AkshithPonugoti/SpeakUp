import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { db, accountActionsTable, sessionsTable, usersTable } from '@workspace/db';
import { and, eq, gt, isNull, sql } from 'drizzle-orm';
import { hashPassword } from './passwords';

export type AccountActionKind = 'verify' | 'reset';
function tokenHash(token: string) { return createHash('sha256').update(token).digest('hex'); }

export async function issueAccountAction(userId: string, kind: AccountActionKind): Promise<string> {
  const token = randomBytes(32).toString('hex');
  await db.transaction(async tx => {
    // Serialize requests for one user so a newer email always revokes the previous link.
    const [user] = await tx.select({ id: usersTable.id }).from(usersTable).where(eq(usersTable.id, userId)).for('update');
    if (!user) throw new Error('Account no longer exists.');
    await tx.update(accountActionsTable).set({ usedAt: new Date() })
      .where(and(eq(accountActionsTable.userId, userId), eq(accountActionsTable.kind, kind), isNull(accountActionsTable.usedAt)));
    await tx.insert(accountActionsTable).values({
      id: randomUUID(), userId, kind, tokenHash: tokenHash(token),
      expiresAt: new Date(Date.now() + (kind === 'reset' ? 30 * 60000 : 24 * 3600000)),
    });
  });
  return token;
}

async function consumeAction(token: string, kind: AccountActionKind, passwordHash?: string): Promise<boolean> {
  if (!/^[a-f0-9]{64}$/.test(token)) return false;
  return db.transaction(async tx => {
    const [candidate] = await tx.select().from(accountActionsTable)
      .where(and(eq(accountActionsTable.tokenHash, tokenHash(token)), eq(accountActionsTable.kind, kind))).limit(1);
    if (!candidate) return false;
    const [user] = await tx.select().from(usersTable).where(eq(usersTable.id, candidate.userId)).for('update');
    if (!user) return false;
    const now = new Date();
    const [action] = await tx.update(accountActionsTable).set({ usedAt: now }).where(and(
      eq(accountActionsTable.id, candidate.id), isNull(accountActionsTable.usedAt), gt(accountActionsTable.expiresAt, now),
    )).returning();
    if (!action) return false;
    await tx.update(usersTable).set(kind === 'verify'
      ? { emailVerifiedAt: now, updatedAt: now }
      : { passwordHash: passwordHash!, updatedAt: now }).where(eq(usersTable.id, action.userId));
    if (kind === 'reset') {
      await tx.delete(sessionsTable).where(sql`${sessionsTable.sess}->'user'->>'id' = ${action.userId}`);
      await tx.update(accountActionsTable).set({ usedAt: now }).where(and(
        eq(accountActionsTable.userId, action.userId), eq(accountActionsTable.kind, 'reset'), isNull(accountActionsTable.usedAt),
      ));
    }
    return true;
  });
}

export async function resetAccountPassword(token: string, password: string): Promise<boolean> {
  if (!/^[a-f0-9]{64}$/.test(token)) return false;
  return consumeAction(token, 'reset', await hashPassword(password));
}
export async function verifyAccountEmail(token: string): Promise<boolean> { return consumeAction(token, 'verify'); }
