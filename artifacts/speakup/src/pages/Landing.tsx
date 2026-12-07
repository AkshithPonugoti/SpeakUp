import { useAuth } from '@workspace/auth-web';
import { Redirect } from 'wouter';
import { Button } from '@/components/ui/button';
import { Mic, Target, Zap, ArrowRight } from 'lucide-react';

export default function Landing() {
  const { isAuthenticated, isUnavailable, isRefreshing, login, refresh } = useAuth();
  
  if (isAuthenticated) {
    return <Redirect to="/dashboard" />;
  }

  return (
    <div className="min-h-[100dvh] bg-background text-foreground flex flex-col">
      <header className="h-20 border-b border-border/40 flex items-center justify-between px-6 md:px-12">
        <div className="flex items-center gap-2 text-primary font-bold text-2xl tracking-tight">
          <Mic className="w-8 h-8" />
          <span>SpeakUp</span>
        </div>
        <Button onClick={() => login()} variant="outline" className="font-semibold">
          Sign In
        </Button>
      </header>

      <main id="main-content" tabIndex={-1} className="flex-1 flex flex-col focus:outline-none">
        {/* Hero Section */}
        <section className="flex-1 flex items-center justify-center px-6 py-24 md:py-32 relative overflow-hidden">
          <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_center,var(--tw-gradient-stops))] from-primary/10 via-background to-background pointer-events-none" />
          
          <div className="max-w-4xl mx-auto text-center relative z-10">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-primary/10 text-primary text-sm font-medium mb-8 border border-primary/20">
              <Zap className="w-4 h-4" />
              <span>AI-Powered Public Speaking Coach</span>
            </div>
            
            <h1 className="text-fluid-display font-extrabold tracking-tight mb-8">
              Master the room before <br className="hidden md:block" />
              <span className="text-transparent bg-clip-text bg-gradient-to-r from-primary to-amber-500">you ever step inside.</span>
            </h1>
            
            <p className="text-xl md:text-2xl text-muted-foreground max-w-2xl mx-auto mb-12 leading-relaxed">
              SpeakUp listens, analyzes, and guides you to speak with clarity, structure, and unshakeable confidence. Your personal coach in your pocket.
            </p>
            
            <div className="flex flex-col sm:flex-row items-center justify-center gap-4">
              <Button onClick={() => login()} size="lg" className="h-14 px-8 text-lg font-bold w-full sm:w-auto shadow-xl shadow-primary/20">
                Start Practicing Free
                <ArrowRight className="ml-2 w-5 h-5" />
              </Button>
            </div>
            <div className="mt-6 flex min-h-10 items-center justify-center" aria-live="polite">
              {isUnavailable && (
                <div role="status" className="flex flex-wrap items-center justify-center gap-x-2 text-sm text-muted-foreground">
                  <span>We couldn&apos;t check your session. You can still explore SpeakUp.</span>
                  <Button variant="link" size="sm" className="h-auto p-0" disabled={isRefreshing} onClick={() => void refresh()}>
                    {isRefreshing ? 'Trying again…' : 'Try again'}
                  </Button>
                </div>
              )}
            </div>
          </div>
        </section>

        {/* Features Section */}
        <section className="bg-card border-t border-border/40 py-24 px-6">
          <div className="max-w-6xl mx-auto">
            <div className="grid md:grid-cols-3 gap-12">
              <div className="space-y-4">
                <div className="w-12 h-12 rounded-xl bg-primary/10 flex items-center justify-center text-primary">
                  <Mic className="w-6 h-6" />
                </div>
                <h3 className="text-xl font-bold">Real-time Practice</h3>
                <p className="text-muted-foreground leading-relaxed">Generate realistic topics on the fly, simulate the pressure of the podium, and record your sessions directly in the browser.</p>
              </div>
              
              <div className="space-y-4">
                <div className="w-12 h-12 rounded-xl bg-primary/10 flex items-center justify-center text-primary">
                  <Target className="w-6 h-6" />
                </div>
                <h3 className="text-xl font-bold">Granular AI Analysis</h3>
                <p className="text-muted-foreground leading-relaxed">Get immediate feedback on grammar, vocabulary, fluency, and structure. Discover your crutch words before your audience does.</p>
              </div>

              <div className="space-y-4">
                <div className="w-12 h-12 rounded-xl bg-primary/10 flex items-center justify-center text-primary">
                  <Zap className="w-6 h-6" />
                </div>
                <h3 className="text-xl font-bold">Personalized Coaching</h3>
                <p className="text-muted-foreground leading-relaxed">Level up through guided exercises tailored to your weak points. Build streaks, earn achievements, and track your true progress.</p>
              </div>
            </div>
          </div>
        </section>
      </main>
    </div>
  );
}
