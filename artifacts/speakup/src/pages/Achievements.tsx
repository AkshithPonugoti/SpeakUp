import React from 'react';
import { useListAchievements } from '@workspace/api-client-react';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { Trophy, Lock, Star, Award } from 'lucide-react';
import { motion, useReducedMotion } from 'framer-motion';
import { DataErrorState } from '@/components/DataErrorState';

export default function Achievements() {
  const { data, isLoading, isError, isFetching, refetch } = useListAchievements();
  const shouldReduceMotion = useReducedMotion();
  const xpInLevel = data ? Math.max(0, data.totalXp - data.currentLevelXp) : 0;
  const xpRange = data ? Math.max(0, data.nextLevelXp - data.currentLevelXp) : 0;
  const levelProgress = xpRange ? Math.min(100, (xpInLevel / xpRange) * 100) : 0;

  return (
    <div className="p-6 md:p-8 max-w-6xl mx-auto space-y-8 animate-in fade-in duration-500">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <h1 className="text-fluid-page-title font-extrabold tracking-tight">Achievements</h1>
          <p className="text-muted-foreground mt-1">Unlock badges by pushing your limits.</p>
        </div>
      </div>

      {isLoading ? (
        <div role="status" aria-label="Loading achievements" className="space-y-8">
          <Skeleton className="h-32 w-full rounded-2xl bg-card border border-border/50" />
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            {[...Array(8)].map((_, i) => (
              <Skeleton key={i} className="h-48 rounded-xl bg-card border border-border/50" />
            ))}
          </div>
        </div>
      ) : isError || !data ? (
        <DataErrorState
          title="Achievements couldn't load"
          description="Your XP and badges couldn't be retrieved. Check your connection and try again."
          isRetrying={isFetching}
          onRetry={() => void refetch()}
        />
      ) : (
        <div className="space-y-10">
          {/* Level Progress Banner */}
          <Card className="border-none bg-gradient-to-r from-primary to-amber-500 text-primary-foreground shadow-xl overflow-hidden relative">
            <div className="absolute top-0 right-0 w-64 h-64 bg-white/10 rounded-full blur-3xl pointer-events-none transform translate-x-1/2 -translate-y-1/2" />
            <CardContent className="p-8 md:p-10 relative z-10 flex flex-col md:flex-row items-center gap-8">
              <motion.div
                key={`level-${data.level}`}
                initial={shouldReduceMotion ? false : { opacity: 0.7, scale: 0.7 }}
                animate={shouldReduceMotion ? { opacity: 1 } : { opacity: 1, scale: [0.7, 1.18, 1] }}
                transition={shouldReduceMotion ? { duration: 0 } : { duration: 0.55, times: [0, 0.65, 1], ease: 'easeOut' }}
                className="w-24 h-24 rounded-full bg-white/20 backdrop-blur-md border-4 border-white/30 flex items-center justify-center shrink-0 shadow-inner"
              >
                <Trophy aria-hidden="true" className="w-10 h-10 text-white" />
              </motion.div>
              <div className="flex-1 w-full text-center md:text-left">
                <h2 className="text-2xl md:text-3xl font-black mb-2">Level {data.level} Speaker</h2>
                <div className="flex justify-between text-sm font-semibold text-primary-foreground/90 mb-2">
                  <span>{Math.min(xpInLevel, xpRange)} of {xpRange} XP</span>
                  <span>{Math.max(0, data.nextLevelXp - data.totalXp)} XP to Level {data.level + 1}</span>
                </div>
                <div
                  role="progressbar"
                  aria-label={`Progress to level ${data.level + 1}: ${data.totalXp} / ${data.nextLevelXp} XP`}
                  aria-valuemin={data.currentLevelXp}
                  aria-valuemax={data.nextLevelXp}
                  aria-valuenow={Math.min(data.nextLevelXp, Math.max(data.currentLevelXp, data.totalXp))}
                  aria-valuetext={`${Math.min(xpInLevel, xpRange)} of ${xpRange} XP earned in Level ${data.level}`}
                  className="h-3 w-full bg-black/20 rounded-full overflow-hidden shadow-inner"
                >
                  <div
                    className="h-full bg-white rounded-full transition-all duration-1000 ease-out motion-reduce:transition-none relative overflow-hidden"
                    style={{ width: `${levelProgress}%` }}
                  >
                    {!shouldReduceMotion && (
                      <div className="absolute inset-0 bg-gradient-to-r from-transparent via-white/50 to-transparent w-[200%] animate-[shimmer_2s_infinite]" />
                    )}
                  </div>
                </div>
                <p className="mt-3 text-sm font-medium text-primary-foreground/80 flex items-center justify-center md:justify-start gap-1">
                  <Star aria-hidden="true" className="w-4 h-4" /> Total XP Earned: {data.totalXp}
                </p>
              </div>
            </CardContent>
          </Card>

          {/* Badges Grid */}
          <div>
            <h2 className="text-xl font-bold mb-6 flex items-center gap-2">
              <Award aria-hidden="true" className="w-5 h-5 text-primary" /> Badge Collection
            </h2>
            {data.achievements.length === 0 ? (
              <Card className="border-dashed border-2 border-border/50 bg-card/20 shadow-none">
                <CardContent className="p-8 text-center">
                  <p className="font-medium">No achievements are available yet.</p>
                  <p className="mt-2 text-sm text-muted-foreground">
                    New badges will appear here when they become available.
                  </p>
                </CardContent>
              </Card>
            ) : (
              <div className="grid grid-cols-2 md:grid-cols-4 gap-4 md:gap-6">
                {data.achievements.map((achievement, i) => (
                  <motion.div
                    key={achievement.id}
                    initial={{ opacity: 0, scale: 0.9 }}
                    animate={{ opacity: 1, scale: 1 }}
                    transition={{ delay: i * 0.05 }}
                    className={`relative p-6 rounded-2xl border-2 transition-all ${
                      achievement.unlocked
                        ? 'bg-card border-primary/20 shadow-md hover:border-primary/50'
                        : 'bg-muted/60 border-dashed border-border/80 grayscale-[0.5]'
                    }`}
                  >
                    {!achievement.unlocked && (
                      <div className="absolute top-3 right-3 text-muted-foreground">
                        <span className="sr-only">Locked</span>
                        <Lock aria-hidden="true" className="w-4 h-4" />
                      </div>
                    )}

                    <div className="flex flex-col items-center text-center h-full">
                      <div className={`text-5xl mb-4 drop-shadow-md ${!achievement.unlocked && 'opacity-50'}`}>
                        {achievement.icon}
                      </div>
                      <h3 className={`font-bold leading-tight mb-2 ${achievement.unlocked ? 'text-foreground' : 'text-foreground/80'}`}>
                        {achievement.name}
                      </h3>
                      <p className="text-xs text-muted-foreground mb-4 line-clamp-2">
                        {achievement.description}
                      </p>
                      <div className="mt-auto">
                        <Badge variant={achievement.unlocked ? 'default' : 'outline'} className={`font-bold ${achievement.unlocked ? 'shadow-sm shadow-primary/20' : 'border-border bg-background/80 text-foreground'}`}>
                          {achievement.unlocked ? 'Unlocked' : `+${achievement.xpReward} XP`}
                        </Badge>
                      </div>
                    </div>
                  </motion.div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
