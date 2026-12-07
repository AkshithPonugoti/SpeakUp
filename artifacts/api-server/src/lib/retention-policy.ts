export type RetentionDays = 0 | 30 | 90;
export function parseRetentionDays(value: unknown): RetentionDays {
  if (value !== 0 && value !== 30 && value !== 90) throw new Error("Choose keep until deleted, 30 days, or 90 days.");
  return value;
}
export function expiredRecordings<T extends { createdAt: Date; audioUrl: string | null }>(rows: T[], days: RetentionDays, now = new Date()): T[] {
  if (!days) return [];
  const cutoff = now.getTime() - days * 86400000;
  return rows.filter(row => row.audioUrl !== null && row.createdAt.getTime() < cutoff);
}
