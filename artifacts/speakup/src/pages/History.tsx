import React, { useState } from 'react';
import { useListSessions } from '@workspace/api-client-react';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { format } from 'date-fns';
import { Link } from 'wouter';
import { ChevronLeft, ChevronRight, Mic, Calendar, Clock, ChevronRight as ChevronRightIcon } from 'lucide-react';
import { Skeleton } from '@/components/ui/skeleton';
import { motion } from 'framer-motion';
import { DataErrorState } from '@/components/DataErrorState';

export default function HistoryPage() {
  const [page, setPage] = useState(1);
  const limit = 10;

  const { data, isLoading, isError, isFetching, refetch } = useListSessions(
    { page, limit },
    { query: { queryKey: ['listSessions', page, limit] } },
  );

  const formatDuration = (secs: number) => {
    const m = Math.floor(secs / 60);
    const s = secs % 60;
    return `${m}:${s.toString().padStart(2, '0')}`;
  };

  return (
    <div className="p-6 md:p-8 max-w-5xl mx-auto space-y-8 animate-in fade-in duration-500">
      <div>
        <h1 className="text-fluid-page-title font-extrabold tracking-tight">Practice history</h1>
        <p className="text-muted-foreground mt-1">Review past sessions and track your improvement over time.</p>
      </div>

      {isLoading ? (
        <div role="status" aria-label="Loading practice history" className="space-y-4">
          {[...Array(5)].map((_, i) => (
            <Skeleton key={i} className="h-24 w-full rounded-xl bg-card border border-border/50" />
          ))}
        </div>
      ) : isError || !data ? (
        <DataErrorState
          title="Practice history couldn't load"
          description="Your sessions are still saved. Check your connection and try again."
          isRetrying={isFetching}
          onRetry={() => void refetch()}
        />
      ) : data.sessions.length === 0 ? (
        <Card className="border-dashed border-2 border-border/50 bg-card/20">
          <CardContent className="flex flex-col items-center justify-center p-12 text-center">
            <div className="w-16 h-16 rounded-full bg-primary/10 flex items-center justify-center text-primary mb-4">
              <Mic aria-hidden="true" className="w-8 h-8" />
            </div>
            <h2 className="text-xl font-bold mb-2">No sessions yet</h2>
            <p className="text-muted-foreground mb-6 max-w-sm">
              Your recording history will appear here once you complete your first practice session.
            </p>
            <Button asChild className="font-bold">
              <Link href="/practice">Start Practicing</Link>
            </Button>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-4">
          {data.sessions.map((session, i) => (
            <motion.div
              key={session.id}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: i * 0.05 }}
            >
              <Link href={`/analysis/${session.id}`} aria-label={`View analysis for ${session.topic}`}>
                <Card className="border-border/50 bg-card hover:border-primary/40 hover:bg-card/80 transition-all cursor-pointer group shadow-sm hover:shadow-md">
                  <CardContent className="p-4 md:p-6 flex flex-col md:flex-row md:items-center gap-4">
                    <div
                      role="img"
                      aria-label={`Overall score ${session.scores.overall} out of 100`}
                      className="flex-shrink-0 flex items-center justify-center w-14 h-14 rounded-xl bg-gradient-to-br from-primary/20 to-primary/5 text-primary border border-primary/20 relative"
                    >
                      <svg aria-hidden="true" className="absolute inset-0 w-full h-full transform -rotate-90 p-1">
                        <circle cx="24" cy="24" r="22" className="stroke-primary/20" strokeWidth="3" fill="none" />
                        <circle
                          cx="24" cy="24" r="22"
                          className="stroke-primary"
                          strokeWidth="3"
                          fill="none"
                          strokeLinecap="round"
                          strokeDasharray={`${(session.scores.overall / 100) * 138} 138`}
                        />
                      </svg>
                      <span aria-hidden="true" className="font-black text-lg">{session.scores.overall}</span>
                    </div>

                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 mb-1">
                        <Badge variant="outline" className="bg-background text-xs capitalize border-border/80 text-foreground">
                          {session.category}
                        </Badge>
                        <Badge variant="secondary" className="bg-primary/10 text-primary border-primary/30 text-xs dark:bg-primary/20">
                          {session.difficulty}
                        </Badge>
                      </div>
                      <h2 className="font-bold text-lg truncate group-hover:text-primary transition-colors">
                        {session.topic}
                      </h2>
                    </div>

                    <div className="flex flex-row md:flex-col items-center md:items-end justify-between md:justify-center gap-2 md:gap-1 text-sm text-muted-foreground shrink-0">
                      <div className="flex items-center gap-1.5">
                        <Calendar aria-hidden="true" className="w-4 h-4" />
                        {format(new Date(session.createdAt), 'MMM d, yyyy')}
                      </div>
                      <div className="flex items-center gap-1.5">
                        <Clock aria-hidden="true" className="w-4 h-4" />
                        {formatDuration(session.duration)}
                      </div>
                    </div>

                    <div className="hidden md:flex items-center justify-center w-8 h-8 rounded-full bg-background border border-border/50 group-hover:bg-primary group-hover:border-primary group-hover:text-primary-foreground transition-colors">
                      <ChevronRightIcon aria-hidden="true" className="w-4 h-4" />
                    </div>
                  </CardContent>
                </Card>
              </Link>
            </motion.div>
          ))}

          {data.total > limit && (
            <nav aria-label="Session history pages" className="flex items-center justify-between pt-6 border-t border-border/50">
              <Button
                variant="outline"
                onClick={() => setPage(p => Math.max(1, p - 1))}
                disabled={page === 1}
              >
                <ChevronLeft aria-hidden="true" className="w-4 h-4 mr-2" /> Previous
              </Button>
              <span aria-live="polite" className="text-sm text-muted-foreground font-medium">
                Page {page} of {Math.ceil(data.total / limit)}
              </span>
              <Button
                variant="outline"
                onClick={() => setPage(p => p + 1)}
                disabled={page >= Math.ceil(data.total / limit)}
              >
                Next <ChevronRight aria-hidden="true" className="w-4 h-4 ml-2" />
              </Button>
            </nav>
          )}
        </div>
      )}
    </div>
  );
}
