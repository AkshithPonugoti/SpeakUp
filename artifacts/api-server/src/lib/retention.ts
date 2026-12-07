import { db, accountStoragePreferencesTable, practiceSessionsTable, usersTable } from '@workspace/db';
import { and, eq } from 'drizzle-orm';
import { unlink } from 'node:fs/promises';
import { getRecordingPath } from './session-maintenance';
import { expiredRecordings, type RetentionDays } from './retention-policy';

export async function cleanupUserRecordings(userId: string, days?: RetentionDays) {
  return db.transaction(async tx => {
    // The same owner lock used by account deletion prevents stale cleanup writes.
    const [user] = await tx.select({ id: usersTable.id }).from(usersTable).where(eq(usersTable.id, userId)).for('update');
    if (!user) return { removed: 0, cleanupPending: false };
    const [settings] = await tx.select().from(accountStoragePreferencesTable).where(eq(accountStoragePreferencesTable.userId, userId));
    const retention = days ?? (settings?.retentionDays ?? 0) as RetentionDays;
    const reports = await tx.select().from(practiceSessionsTable).where(eq(practiceSessionsTable.userId, userId));
    let removed = 0, cleanupPending = false;
    for (const report of expiredRecordings(reports, retention)) {
      const filename = getRecordingPath(report.audioUrl);
      if (!filename) { cleanupPending = true; continue; }
      try { await unlink(filename); }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') { cleanupPending = true; continue; } }
      await tx.update(practiceSessionsTable).set({ audioUrl: null }).where(and(eq(practiceSessionsTable.id, report.id), eq(practiceSessionsTable.userId, userId)));
      removed++;
    }
    return { removed, cleanupPending };
  });
}
export function startRetentionCleanup() {
  let running = false;
  let stopped = false;
  let activeRun: Promise<void> | undefined;
  async function run() {
    if (running || stopped) return;
    running = true;
    try {
      const settings = await db.select().from(accountStoragePreferencesTable);
      for (const setting of settings) if (setting.retentionDays === 30 || setting.retentionDays === 90) await cleanupUserRecordings(setting.userId);
    } catch { console.error('Recording retention cleanup failed; it will retry next hour.'); }
    finally { running = false; }
  }
  function trigger() {
    if (activeRun || stopped) return;
    activeRun = run().finally(() => { activeRun = undefined; });
  }
  trigger();
  const timer = setInterval(trigger, 3600000);
  timer.unref();
  return async () => {
    stopped = true;
    clearInterval(timer);
    await activeRun;
  };
}
