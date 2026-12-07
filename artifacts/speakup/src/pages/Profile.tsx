import React from 'react';
import AccountControls from '@/components/AccountControls';
import { useGetProfile, useGetProgressChart } from '@workspace/api-client-react';
import { useAuth } from '@workspace/auth-web';
import { Card, CardContent, CardHeader, CardDescription } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { Radar, RadarChart, PolarGrid, PolarAngleAxis, PolarRadiusAxis, ResponsiveContainer, Tooltip } from 'recharts';
import { UserCircle, Calendar, Trophy, PlayCircle, Clock, Flame, Award } from 'lucide-react';
import { format } from 'date-fns';
import { DataErrorState } from '@/components/DataErrorState';

const skills = [
  { key: 'grammar', label: 'Grammar' },
  { key: 'vocabulary', label: 'Vocabulary' },
  { key: 'fluency', label: 'Fluency' },
  { key: 'structure', label: 'Structure' },
  { key: 'relevance', label: 'Relevance' },
  { key: 'confidence', label: 'Confidence' },
] as const;

type SkillKey = (typeof skills)[number]['key'];
type SkillPoint = { date: string } & Record<SkillKey, number>;

export function getSkillAverages(points: readonly SkillPoint[]) {
  return Object.fromEntries(
    skills.map(({ key }) => [
      key,
      points.length
        ? Math.round((points.reduce((total, point) => total + point[key], 0) / points.length) * 10) / 10
        : 0,
    ]),
  ) as Record<SkillKey, number>;
}

export function getProfileInitials(user?: {
  firstName?: string | null;
  lastName?: string | null;
  email?: string | null;
}) {
  const nameInitials = [user?.firstName, user?.lastName]
    .map((value) => value?.trim().charAt(0) ?? '')
    .filter(Boolean)
    .join('')
    .toUpperCase();
  return nameInitials || user?.email?.trim().charAt(0).toUpperCase() || 'U';
}

export default function Profile() {
  const { user } = useAuth();
  const profileQuery = useGetProfile();
  const progressQuery = useGetProgressChart({ period: 'all' });
  const profile = profileQuery.data;
  const progress = progressQuery.data;
  const [selectedSkill, setSelectedSkill] = React.useState<SkillKey>('grammar');
  const [failedImageUrl, setFailedImageUrl] = React.useState<string | null>(null);

  const averages = getSkillAverages(progress?.points ?? []);
  const radarData = progress?.points?.length
    ? skills.map(({ key, label }) => ({ key, subject: label, A: averages[key], fullMark: 100 }))
    : [];
  const selectedSkillLabel = skills.find(({ key }) => key === selectedSkill)!.label;
  const trendPoints = (progress?.points ?? [])
    .map((point, index) => ({ point, index }))
    .sort((a, b) => Date.parse(a.point.date) - Date.parse(b.point.date) || a.index - b.index);
  const profileImageUrl = user?.profileImageUrl;
  const showProfileImage = Boolean(profileImageUrl && failedImageUrl !== profileImageUrl);
  const initials = getProfileInitials(user ?? undefined);

  return (
    <div className="p-6 md:p-8 max-w-5xl mx-auto space-y-8 animate-in fade-in duration-500">
      {/* Profile Header */}
      <Card className="border-border/50 bg-card/80 backdrop-blur-sm overflow-hidden">
        <CardContent className="p-8 flex flex-col md:flex-row items-center gap-8 text-center md:text-left">
          <div className="w-32 h-32 rounded-full bg-gradient-to-br from-primary to-amber-500 p-1 shrink-0 shadow-xl shadow-primary/20">
            <div className="w-full h-full rounded-full bg-card flex items-center justify-center overflow-hidden border-4 border-card">
              {showProfileImage ? (
                <img
                  src={profileImageUrl!}
                  alt="Profile photo"
                  width={128}
                  height={128}
                  decoding="async"
                  onError={() => setFailedImageUrl(profileImageUrl ?? null)}
                  className="w-full h-full object-cover"
                />
              ) : (
                <span aria-label={`Profile initials: ${initials}`} className="text-4xl font-black text-primary">{initials}</span>
              )}
            </div>
          </div>

          <div className="flex-1">
            <h1 className="text-fluid-page-title font-extrabold tracking-tight mb-2">
              {user?.firstName ? `${user.firstName} ${user.lastName || ''}` : 'Speaker Profile'}
            </h1>
            <p className="text-muted-foreground mb-4 flex items-center justify-center md:justify-start gap-2">
              <UserCircle aria-hidden="true" className="w-4 h-4" /> {user?.email || 'No email provided'}
            </p>
            {profile && !profileQuery.isError && (
              <div className="flex flex-wrap items-center justify-center md:justify-start gap-4">
                <div className="flex items-center gap-1.5 px-3 py-1 bg-background rounded-full border border-border/50 text-sm font-medium">
                  <Award aria-hidden="true" className="w-4 h-4 text-primary" /> Level {profile.level}
                </div>
                <div className="flex items-center gap-1.5 px-3 py-1 bg-background rounded-full border border-border/50 text-sm font-medium">
                  <Trophy aria-hidden="true" className="w-4 h-4 text-amber-500" /> {profile.xp} XP
                </div>
                <div className="flex items-center gap-1.5 px-3 py-1 bg-background rounded-full border border-border/50 text-sm font-medium">
                  <Calendar aria-hidden="true" className="w-4 h-4 text-muted-foreground" />
                  Joined {format(new Date(profile.createdAt), 'MMM yyyy')}
                </div>
              </div>
            )}
          </div>
        </CardContent>
      </Card>

      <div className="grid md:grid-cols-12 gap-8">
        {/* Stats Grid */}
        <div className="md:col-span-5 space-y-6">
          <h2 className="text-xl font-bold flex items-center gap-2">
            <Trophy aria-hidden="true" className="w-5 h-5 text-primary" /> Career Stats
          </h2>

          {profileQuery.isLoading ? (
            <div role="status" aria-label="Loading career stats" className="space-y-4">
              {[...Array(4)].map((_, i) => <Skeleton key={i} className="h-20 w-full rounded-xl" />)}
            </div>
          ) : profileQuery.isError || !profile ? (
            <DataErrorState
              title="Career stats couldn't load"
              description="Your practice totals couldn't be retrieved. Try again to view them."
              headingLevel="h3"
              isRetrying={profileQuery.isFetching}
              onRetry={() => void profileQuery.refetch()}
            />
          ) : (
            <div className="grid grid-cols-2 gap-4">
              <Card className="border-border/50 bg-card/50">
                <CardContent className="p-5 text-center">
                  <PlayCircle aria-hidden="true" className="w-6 h-6 mx-auto mb-2 text-blue-500 opacity-80" />
                  <p className="text-3xl font-black text-foreground">{profile.totalSessions}</p>
                  <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mt-1">Sessions</p>
                </CardContent>
              </Card>

              <Card className="border-border/50 bg-card/50">
                <CardContent className="p-5 text-center">
                  <Clock aria-hidden="true" className="w-6 h-6 mx-auto mb-2 text-emerald-500 opacity-80" />
                  <p className="text-3xl font-black text-foreground">{Math.round(profile.totalMinutes)}</p>
                  <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mt-1">Minutes</p>
                </CardContent>
              </Card>

              <Card className="border-border/50 bg-card/50">
                <CardContent className="p-5 text-center">
                  <Trophy aria-hidden="true" className="w-6 h-6 mx-auto mb-2 text-amber-500 opacity-80" />
                  <p className="text-3xl font-black text-foreground">{profile.bestScore}</p>
                  <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mt-1">Top Score</p>
                </CardContent>
              </Card>

              <Card className="border-border/50 bg-card/50">
                <CardContent className="p-5 text-center">
                  <Flame aria-hidden="true" className="w-6 h-6 mx-auto mb-2 text-orange-500 opacity-80" />
                  <p className="text-3xl font-black text-foreground">{profile.longestStreak}</p>
                  <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mt-1">Best Streak</p>
                </CardContent>
              </Card>
            </div>
          )}
        </div>

        {/* Skill Radar Chart */}
        <div className="md:col-span-7">
          <Card className="border-border/50 bg-card/50 backdrop-blur-sm h-full flex flex-col">
            <CardHeader>
              <h2 className="font-semibold leading-none tracking-tight">Skill Breakdown</h2>
              <CardDescription>Your average scores across all analyzed sessions.</CardDescription>
            </CardHeader>
            <CardContent className="flex-1 flex items-center justify-center min-h-[300px]">
              {progressQuery.isLoading ? (
                <div role="status" aria-label="Loading skill breakdown" className="w-full">
                  <Skeleton className="w-full h-[300px] rounded-full" />
                </div>
              ) : progressQuery.isError || !progress ? (
                <DataErrorState
                  title="Skill breakdown couldn't load"
                  description="Your skill averages couldn't be retrieved. Try again to view them."
                  headingLevel="h3"
                  className="w-full shadow-none"
                  isRetrying={progressQuery.isFetching}
                  onRetry={() => void progressQuery.refetch()}
                />
              ) : progress.points.length === 0 ? (
                <div className="text-center text-muted-foreground">
                  <p>Complete a session to see your skill chart.</p>
                </div>
              ) : (
                <div className="w-full space-y-5">
                  <div aria-hidden="true" className="h-[300px] w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <RadarChart cx="50%" cy="50%" outerRadius="70%" data={radarData}>
                        <PolarGrid stroke="hsl(var(--border))" />
                        <PolarAngleAxis
                          dataKey="subject"
                          tick={{ fill: 'hsl(var(--foreground))', fontSize: 12, fontWeight: 600 }}
                        />
                        <PolarRadiusAxis angle={30} domain={[0, 100]} tick={false} axisLine={false} />
                        <Tooltip
                          contentStyle={{ backgroundColor: 'hsl(var(--card))', borderColor: 'hsl(var(--border))', borderRadius: '8px', color: 'hsl(var(--card-foreground))' }}
                          itemStyle={{ color: 'hsl(var(--primary))', fontWeight: 'bold' }}
                        />
                        <Radar
                          name="Average skill score"
                          dataKey="A"
                          stroke="hsl(var(--primary))"
                          strokeWidth={2}
                          fill="hsl(var(--primary))"
                          fillOpacity={0.4}
                        />
                      </RadarChart>
                    </ResponsiveContainer>
                  </div>
                  <div className="overflow-hidden rounded-xl border border-border/80 bg-muted/60">
                    <table className="w-full text-sm">
                      <caption className="border-b border-border/80 bg-card/80 px-4 py-3 text-left font-semibold text-foreground">
                        Average skill scores across {progress.points.length} {progress.points.length === 1 ? 'session' : 'sessions'}
                      </caption>
                      <thead className="sr-only">
                        <tr>
                          <th scope="col">Skill</th>
                          <th scope="col">Score</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border/80">
                        {radarData.map((skill) => (
                          <tr key={skill.subject}>
                            <th scope="row" className="px-4 py-2.5 text-left font-medium">
                              <button
                                type="button"
                                aria-pressed={selectedSkill === skill.key}
                                aria-controls="selected-skill-trend"
                                onClick={() => setSelectedSkill(skill.key)}
                                className="rounded-md px-1 py-0.5 text-left underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                              >
                                {skill.subject}
                              </button>
                            </th>
                            <td className="px-4 py-2.5 text-right font-bold tabular-nums">
                              {skill.A}<span aria-hidden="true" className="font-normal text-muted-foreground">/100</span>
                              <span className="sr-only"> out of 100</span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <section id="selected-skill-trend" aria-labelledby="selected-skill-trend-heading" aria-live="polite" className="overflow-hidden rounded-xl border border-border/80 bg-card/70">
                    <div className="border-b border-border/80 px-4 py-3">
                      <h3 id="selected-skill-trend-heading" className="font-semibold">{selectedSkillLabel} session trend</h3>
                      <p className="mt-1 text-xs text-muted-foreground">Chronological scores, oldest to newest.</p>
                    </div>
                    <div className="max-h-64 overflow-auto">
                      <table className="w-full text-sm">
                        <caption className="sr-only">{selectedSkillLabel} score for each analyzed session, oldest to newest</caption>
                        <thead className="bg-muted/70 text-left">
                          <tr>
                            <th scope="col" className="px-4 py-2 font-medium">Session date</th>
                            <th scope="col" className="px-4 py-2 text-right font-medium">Score</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-border/80">
                          {trendPoints.map(({ point, index }) => (
                            <tr key={`${point.date}-${index}`}>
                              <td className="px-4 py-2">{format(new Date(point.date), 'MMM d, yyyy')}</td>
                              <td className="px-4 py-2 text-right font-semibold tabular-nums">
                                {point[selectedSkill]}<span aria-hidden="true" className="font-normal text-muted-foreground">/100</span>
                                <span className="sr-only"> out of 100</span>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </section>
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
      <section aria-labelledby="account-settings-heading">
        <h2 id="account-settings-heading" className="sr-only">Account settings</h2>
        <AccountControls />
      </section>
    </div>
  );
}
