import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowLeft, Loader2, UserPlus } from 'lucide-react';
import { api, ApiError } from '@/lib/api';
import { BrandLockup, PlayBackdrop } from '@/components/brand/Brand';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { PasswordInput } from '@/components/ui/password-input';
import { Label } from '@/components/ui/label';

export default function HostSignupPage() {
  const nav = useNavigate();
  const [open, setOpen] = useState<boolean | null>(null);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.get<{ open: boolean }>('/api/host/signup-open').then((r) => setOpen(r.open)).catch(() => setOpen(false));
  }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.post('/api/host/signup', { name, email, password });
      nav('/admin', { replace: true });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not create your account');
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="relative min-h-dvh px-3 py-6 sm:px-5 sm:py-10">
      <PlayBackdrop />
      <div className="mx-auto w-full max-w-lg sm:max-w-xl">
        <Link to="/" className="mb-6 inline-flex min-h-11 items-center gap-2 text-white/80 hover:text-white" aria-label="Back to home">
          <ArrowLeft className="size-5" /> Back
        </Link>
        <Link to="/" aria-label="Krida home" className="flex justify-center"><BrandLockup size="lg" subtitle="Host" /></Link>
        <Card className="mt-10">
          <CardContent className="p-7">
            <div className="flex items-center gap-3">
              <span className="grid size-11 place-items-center rounded-full bg-navy-900 text-gold-400"><UserPlus className="size-5" /></span>
              <div>
                <h1 className="font-display text-3xl font-semibold text-navy-900">Create a host account</h1>
                <p className="text-base text-slate-500">Host Bingo or Mafia for your own group. Players still join with a PIN — no account needed.</p>
              </div>
            </div>
            {open === null ? (
              <div className="mt-8 grid place-items-center py-8"><Loader2 className="size-8 animate-spin text-gold-500" /></div>
            ) : !open ? (
              <div className="mt-6 rounded-xl border border-amber-200 bg-amber-50 p-4 text-base text-amber-950">
                Host sign-up is closed right now. If you already have an account, <Link to="/admin/login" className="font-semibold underline">sign in</Link>.
              </div>
            ) : (
              <form className="mt-6 space-y-5" onSubmit={submit}>
                <div className="space-y-2">
                  <Label htmlFor="name">Your name</Label>
                  <Input id="name" autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} required />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="email">Email</Label>
                  <Input id="email" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="password">Password</Label>
                  <PasswordInput id="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} minLength={12} required />
                  <p className="text-sm text-slate-500">At least 12 characters. You can sign in on a second device with the same account to co-host.</p>
                </div>
                {error && <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-base font-medium text-red-800">{error}</div>}
                <Button size="lg" type="submit" className="w-full" disabled={busy}>{busy ? <><Loader2 className="animate-spin" /> Creating…</> : 'Create account'}</Button>
              </form>
            )}
            <p className="mt-5 text-center text-base text-slate-500">Already have an account? <Link to="/admin/login" className="font-semibold text-navy-900 underline-offset-4 hover:underline">Sign in</Link></p>
          </CardContent>
        </Card>
      </div>
    </main>
  );
}
