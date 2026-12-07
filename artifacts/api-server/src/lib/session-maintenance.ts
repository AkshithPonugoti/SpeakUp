import path from "node:path";
import { recordingsDirectory } from "./storage";

function utcDayNumber(date: Date) {
  return Math.floor(date.getTime() / 86400000);
}

export function activeDailyStreak(
  lastSessionAt: Date | null,
  currentStreak: number,
  now = new Date(),
) {
  if (!lastSessionAt || currentStreak <= 0) return 0;
  const elapsedDays = utcDayNumber(now) - utcDayNumber(lastSessionAt);
  return elapsedDays >= 0 && elapsedDays <= 1 ? currentStreak : 0;
}

export function nextDailyStreak(
  lastSessionAt: Date | null,
  currentStreak: number,
  now = new Date(),
) {
  if (!lastSessionAt) return 1;
  const elapsedDays = utcDayNumber(now) - utcDayNumber(lastSessionAt);
  if (elapsedDays === 0) return Math.max(1, currentStreak);
  if (elapsedDays === 1) return Math.max(0, currentStreak) + 1;
  return 1;
}

export function getRecordingPath(url: string | null): string | null {
  if (!url || !/^\/uploads\/[a-zA-Z0-9_-]+\.(webm|wav|mp4|ogg)$/.test(url)) return null;
  return path.join(recordingsDirectory, path.basename(url));
}

export function summarizeSessions(
  sessions: Array<{ duration: number; scores: { overall: number }; createdAt: Date }>,
  now = new Date(),
) {
  const days = [...new Set(sessions.map(session => utcDayNumber(session.createdAt)))].sort((a, b) => a - b);
  let longestStreak = 0;
  let streak = 0;
  for (let index = 0; index < days.length; index++) {
    streak = index > 0 && days[index] === days[index - 1] + 1 ? streak + 1 : 1;
    longestStreak = Math.max(longestStreak, streak);
  }
  const today = utcDayNumber(now);
  const currentStreak = days.length && today - days[days.length - 1] <= 1 ? streak : 0;
  return {
    totalSessions: sessions.length,
    averageScore: sessions.length ? sessions.reduce((sum, session) => sum + session.scores.overall, 0) / sessions.length : 0,
    bestScore: sessions.reduce((best, session) => Math.max(best, session.scores.overall), 0),
    totalMinutes: Math.round(sessions.reduce((sum, session) => sum + session.duration, 0) / 60),
    currentStreak,
    longestStreak,
    lastSessionAt: sessions.length ? new Date(Math.max(...sessions.map(session => session.createdAt.getTime()))) : null,
  };
}
