import { useEffect, useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { accountDeletionDestination, deleteLocalAccountData } from '@/lib/account-local-data';
import { useAuth } from '@workspace/auth-web';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import StorageControls from './StorageControls';
import RoleplayVoiceControls from './RoleplayVoiceControls';
import { CheckCircle2, Mail, Loader2, ShieldCheck, Trash2 } from 'lucide-react';

type AccountStatus = { emailVerified: boolean; localAccount: boolean; previewMode: boolean; emailAvailable: boolean };
export default function AccountControls() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [status, setStatus] = useState<AccountStatus | null>(null);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [pending, setPending] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirmed, setConfirmed] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    fetch('/api/account/status', { credentials: 'same-origin', signal: controller.signal })
      .then(async response => { const body = await response.json(); if (!response.ok) throw new Error(body.error); setStatus(body); })
      .catch(error => { if (error.name !== 'AbortError') setError('Unable to load account settings. Refresh to try again.'); });
    return () => controller.abort();
  }, []);
  async function resend() {
    setPending(true); setError(''); setMessage('');
    try {
      const response = await fetch('/api/account/resend-verification', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: '{}' });
      const body = await response.json(); if (!response.ok) throw new Error(body.error);
      setMessage(body.message);
    } catch (error) { setError(error instanceof Error ? error.message : 'Unable to request a verification link.'); }
    finally { setPending(false); }
  }
  async function deleteAccount(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (pending || !confirmed) return;
    const data = new FormData(event.currentTarget);
    setPending(true); setError(''); setMessage('');
    try {
      const response = await fetch('/api/account', { method: 'DELETE', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: data.get('password'), confirmation: data.get('confirmation') }) });
      const body = await response.json(); if (!response.ok) throw new Error(body.error);
      const browserCleanupPending = await deleteLocalAccountData(user!.id, queryClient);
      window.location.assign(accountDeletionDestination(Boolean(body.cleanupPending), browserCleanupPending));
    } catch (error) { setError(error instanceof Error ? error.message : 'Unable to delete your account.'); }
    finally { setPending(false); }
  }
  return <div className="space-y-6">
    <Card className="border-border/50 bg-card/80">
      <CardHeader><CardTitle className="flex items-center gap-2"><ShieldCheck className="h-5 w-5 text-primary" />Account &amp; security</CardTitle><CardDescription>Manage your email and the data saved to your account.</CardDescription></CardHeader>
      <CardContent className="space-y-5">
        {!status && !error && <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Loading account settings…</p>}
        {status && <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 rounded-xl border border-border/60 p-5"><div><p className="text-sm font-medium mb-2">{user?.email}</p><Badge variant={status.emailVerified ? 'secondary' : 'outline'} className="gap-1.5">{status.emailVerified ? <CheckCircle2 className="h-3.5 w-3.5" /> : <Mail className="h-3.5 w-3.5" />}{status.emailVerified ? 'Email verified' : 'Email not yet verified'}</Badge>{!status.emailVerified && <p className="mt-3 text-sm text-muted-foreground">You can keep practicing while you verify your email.</p>}</div>{!status.emailVerified && <Button type="button" variant="outline" className="shrink-0" disabled={pending || !status.emailAvailable} onClick={resend}>{pending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Mail className="mr-2 h-4 w-4" />}Resend verification</Button>}</div>}
        {status?.previewMode && <p className="rounded-xl bg-primary/5 p-4 text-sm text-muted-foreground leading-relaxed">Development email previews stay on this computer. Open the newest HTML file in <code className="text-foreground">.local/email-previews</code> inside the project folder to verify your email or reset a password. No email is sent.</p>}
        {status && !status.emailAvailable && !status.emailVerified && <p className="text-sm text-muted-foreground">Email delivery needs to be configured on this server before verification links can be sent.</p>}
        {message && <p role="status" className="rounded-xl bg-emerald-500/10 p-4 text-sm leading-relaxed">{message}</p>}
        {error && <p role="alert" className="rounded-xl bg-destructive/10 p-4 text-sm text-destructive">{error}</p>}
      </CardContent>
    </Card>
    <RoleplayVoiceControls />
    <StorageControls />
    {status && <Card className="border-destructive/20 bg-card/80">
      <CardHeader><CardTitle className="flex items-center gap-2 text-lg"><Trash2 className="h-5 w-5 text-destructive" />Delete account</CardTitle><CardDescription>Permanently remove your account, recordings, reports, progress, achievements, and learning preferences.</CardDescription></CardHeader>
      <CardContent>
        {!status.localAccount ? <p className="text-sm text-muted-foreground">Set a password from the password reset page, then sign in again to delete this account.</p> : !deleting ? <Button type="button" variant="outline" className="border-destructive/30 text-destructive hover:bg-destructive/10" onClick={() => { setDeleting(true); setMessage(''); setError(''); }}>Delete my account</Button> : <form onSubmit={deleteAccount}>
          <fieldset disabled={pending} className="space-y-5 max-w-lg">
            <p className="rounded-lg bg-destructive/10 p-4 text-sm font-medium text-destructive">This cannot be undone. All your saved practice will be permanently deleted.</p>
            <div className="space-y-2"><Label htmlFor="delete-confirmation">Type {user?.email} to confirm</Label><Input id="delete-confirmation" name="confirmation" type="email" autoComplete="off" required maxLength={254} /></div>
            <div className="space-y-2"><Label htmlFor="delete-password">Current password</Label><Input id="delete-password" name="password" type="password" autoComplete="current-password" required maxLength={128} /></div>
            <label className="flex items-start gap-3 text-sm leading-relaxed"><input type="checkbox" required checked={confirmed} onChange={event => setConfirmed(event.target.checked)} className="mt-1 accent-destructive" />I understand my account and all saved practice will be permanently deleted.</label>
            <div className="flex flex-wrap gap-3"><Button type="submit" variant="destructive" disabled={pending || !confirmed}>{pending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Permanently delete account</Button><Button type="button" variant="ghost" disabled={pending} onClick={() => { setDeleting(false); setConfirmed(false); }}>Cancel</Button></div>
          </fieldset>
        </form>}
      </CardContent>
    </Card>}
  </div>;
}
