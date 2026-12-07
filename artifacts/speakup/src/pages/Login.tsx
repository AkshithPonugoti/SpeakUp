import { useEffect, useRef, useState, type FormEvent } from 'react';
import { accountDeletionNotice } from '@/lib/account-local-data';
import { clearPracticeHandoff, consumeReturnPath, useAuth } from '@workspace/auth-web';
import { Link } from 'wouter';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Mic, Loader2, ArrowLeft, ArrowRight, ShieldCheck, Target, AudioLines, MailCheck } from 'lucide-react';

type AccountMode = 'login' | 'register' | 'forgot-password' | 'reset-password' | 'verify-email';
function accountLink() {
  const url = new URL(window.location.href);
  const notice = url.searchParams.get('account') === 'deleted' ? accountDeletionNotice(url.searchParams.get('cleanup')) : '';
  if (notice) {
    url.searchParams.delete('account'); url.searchParams.delete('cleanup');
    window.history.replaceState(null, '', url.pathname + url.search + url.hash);
  }
  const values = new URLSearchParams(url.hash.slice(1));
  const reset = values.get('reset');
  const verify = values.get('verify');
  if (reset || verify) {
    // Keep email action tokens out of browser history and later referrers.
    window.history.replaceState(null, '', url.pathname + url.search);
    return { mode: (reset ? 'reset-password' : 'verify-email') as AccountMode, token: reset || verify || '', notice };
  }
  return { mode: 'login' as AccountMode, token: '', notice };
}

function loginDestination() {
  return typeof consumeReturnPath === 'function' ? consumeReturnPath() : '/dashboard';
}

function AuthenticatedNavigation() {
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    window.location.assign(loginDestination());
  }, []);
  return <main id="main-content" tabIndex={-1} role="status" aria-live="polite" className="min-h-[100dvh] flex items-center justify-center bg-background focus:outline-none"><Loader2 aria-hidden="true" className="w-8 h-8 animate-spin text-primary" />Returning to your workspace…</main>;
}

export default function Login() {
  const auth = useAuth();
  const { isAuthenticated } = auth;
  const [link] = useState(accountLink);
  const [mode, setMode] = useState<AccountMode>(link.mode);
  const [token, setToken] = useState(link.token);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState(link.notice);
  const registering = mode === 'register';
  const forgot = mode === 'forgot-password';
  const resetting = mode === 'reset-password';
  const verifying = mode === 'verify-email';
  const standard = mode === 'login' || registering;
  const title = registering ? 'Create your account' : forgot ? 'Find your way back' : resetting ? 'Choose a new password' : verifying ? 'Verify your email' : 'Welcome back';
  const subtitle = registering ? 'Make room for your next breakthrough.' : forgot ? 'Enter the email you used to create your account.' : resetting ? 'A fresh password keeps your practice private.' : verifying ? 'Confirm this email address belongs to you.' : 'Pick up where you left off.';
  const buttonText = registering ? 'Create account' : forgot ? 'Request reset link' : resetting ? 'Update password' : verifying ? 'Verify email' : 'Sign in';
  function changeMode(next: AccountMode) { setMode(next); setError(''); setMessage(''); }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const data = new FormData(event.currentTarget);
    if (resetting && data.get('password') !== data.get('confirmPassword')) { setError('Both passwords must match.'); return; }
    setError(''); setMessage(''); setPending(true);
    try {
      const response = await fetch(`/api/auth/${mode}`, {
        method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: data.get('email'), password: data.get('password'), firstName: data.get('firstName'), ...(resetting || verifying ? { token } : {}) }),
      });
      const body = await response.json().catch(() => null);
      if (!response.ok) throw new Error(body?.error || 'Unable to complete this action. Please try again.');
      if (standard) {
        const destination = loginDestination();
        clearPracticeHandoff();
        if (body?.user) auth.setUser?.(body.user);
        window.location.assign(destination);
        return;
      }
      setMessage(body?.message || 'Your account has been updated.');
      if (resetting) { setToken(''); setMode('login'); }
      if (verifying) setToken('');
    } catch (error) { setError(error instanceof Error ? error.message : 'Unable to connect. Please try again.'); }
    finally { setPending(false); }
  }

  if (isAuthenticated && standard && !message) return <AuthenticatedNavigation />;

  return (
    <div className="min-h-[100dvh] bg-background flex flex-col p-5 md:p-10">
      <header className="flex items-center justify-between mx-auto w-full max-w-6xl">
        <Link href="/" className="flex items-center gap-2 text-xl font-bold"><span className="bg-primary text-primary-foreground rounded-xl p-2"><Mic className="h-5 w-5" /></span>SpeakUp Coach</Link>
        <Link href="/" className="flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="h-4 w-4" />Back to home</Link>
      </header>
      <main id="main-content" tabIndex={-1} className="flex-1 flex items-center justify-center py-10 md:py-16 focus:outline-none">
        <div className="w-full max-w-5xl grid lg:grid-cols-2 rounded-3xl border border-border overflow-hidden bg-card shadow-xl">
          <aside className="bg-primary/10 p-8 md:p-12 flex flex-col justify-between gap-10">
            <div>
              <div className="inline-flex items-center gap-2 rounded-full border border-primary/20 bg-primary/10 px-3 py-1 text-xs font-semibold text-primary"><Mic className="h-3.5 w-3.5" />A space to grow</div>
              <h1 className="text-fluid-heading mt-7 font-bold tracking-tight">A stronger voice starts here.</h1>
              <p className="mt-5 text-muted-foreground leading-relaxed">Practice at your own pace, turn feedback into progress, and walk into your next conversation with confidence.</p>
            </div>
            <div className="space-y-5">
              {[
                { icon: AudioLines, title: 'Hear your progress', text: 'Keep your recordings and listen back as you improve.' },
                { icon: Target, title: 'Know what to practice', text: 'Get focused feedback and a clear next step.' },
                { icon: ShieldCheck, title: 'Your practice stays yours', text: 'Only your account can open your saved reports and audio.' },
              ].map(({ icon: Icon, title, text }) => <div key={title} className="flex gap-4"><div className="h-10 w-10 shrink-0 rounded-xl bg-background/70 flex items-center justify-center text-primary"><Icon className="h-5 w-5" /></div><div><h2 className="text-sm font-semibold">{title}</h2><p className="text-sm text-muted-foreground mt-1 leading-relaxed">{text}</p></div></div>)}
            </div>
          </aside>
          <section className="p-8 md:p-12 flex flex-col justify-center">
            <div className="mb-8"><h2 className="text-fluid-page-title font-bold tracking-tight">{title}</h2><p className="mt-2 text-sm text-muted-foreground">{subtitle}</p></div>
            {standard && <div className="flex p-1 rounded-xl bg-muted mb-7" aria-label="Account options">
              <Button type="button" variant={registering ? 'ghost' : 'secondary'} className="flex-1 rounded-lg" disabled={pending} onClick={() => changeMode('login')}>Sign in</Button>
              <Button type="button" variant={registering ? 'secondary' : 'ghost'} className="flex-1 rounded-lg" disabled={pending} onClick={() => changeMode('register')}>Create account</Button>
            </div>}
            {message && <p className="mb-5 rounded-xl border border-emerald-500/20 bg-emerald-500/10 p-4 text-sm leading-relaxed" role="status">{message}</p>}
            <form key={mode} onSubmit={submit}>
              <fieldset disabled={pending} className="space-y-5">
                {registering && <div className="space-y-2"><Label htmlFor="firstName">Your name</Label><Input id="firstName" name="firstName" autoComplete="given-name" placeholder="How should we call you?" required minLength={1} maxLength={80} className="h-11" /></div>}
                {!resetting && !verifying && <div className="space-y-2"><Label htmlFor="email">Email address</Label><Input id="email" name="email" type="email" autoComplete="email" placeholder="you@example.com" required maxLength={254} className="h-11" /></div>}
                {!forgot && !verifying && <div className="space-y-2"><Label htmlFor="password">{resetting ? 'New password' : 'Password'}</Label><Input id="password" name="password" type="password" autoComplete={registering || resetting ? 'new-password' : 'current-password'} placeholder={registering || resetting ? 'Create a strong password' : 'Enter your password'} required minLength={10} maxLength={128} aria-describedby="password-help" className="h-11" /><p id="password-help" className="text-xs text-muted-foreground">Use 10 to 128 characters.</p></div>}
                {resetting && <div className="space-y-2"><Label htmlFor="confirmPassword">Confirm new password</Label><Input id="confirmPassword" name="confirmPassword" type="password" autoComplete="new-password" required minLength={10} maxLength={128} className="h-11" /></div>}
                {verifying && token && <div className="rounded-xl bg-primary/5 p-5 text-sm leading-relaxed"><MailCheck className="h-7 w-7 text-primary mb-3" />Your verification link is ready. Select Verify email to finish. You can practice before verifying.</div>}
                {error && <p className="rounded-lg bg-destructive/10 p-3 text-sm text-destructive" role="alert">{error}</p>}
                {(!verifying || token) && <Button type="submit" className="w-full h-12 font-semibold" disabled={pending}>{pending ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" />Working…</> : <>{buttonText}<ArrowRight className="ml-2 h-4 w-4" /></>}</Button>}
              </fieldset>
            </form>
            {mode === 'login' && <Button type="button" variant="link" className="mt-3 self-center text-sm" disabled={pending} onClick={() => changeMode('forgot-password')}>Forgot your password?</Button>}
            {!standard && <div className="mt-5 flex flex-col gap-2"><Button type="button" variant="ghost" disabled={pending} onClick={() => changeMode('login')}><ArrowLeft className="mr-2 h-4 w-4" />Back to sign in</Button>{isAuthenticated && <Link href="/profile" className="text-center text-sm text-primary hover:underline">Continue to your profile</Link>}</div>}
            <p className="mt-6 flex items-center justify-center gap-2 text-sm text-muted-foreground"><ShieldCheck className="h-4 w-4" />Your sessions are private to your account.</p>
          </section>
        </div>
      </main>
    </div>
  );
}
