import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowLeft, Loader2, Lock } from 'lucide-react';
import { api, ApiError } from '@/lib/api';
import { BrandLockup, PlayBackdrop } from '@/components/brand/Brand';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { PasswordInput } from '@/components/ui/password-input';
import { Label } from '@/components/ui/label';

export default function HostLoginPage() {
  const nav = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.post('/api/host/login', { email, password });
      nav('/admin', { replace: true });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Login failed');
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
              <span className="grid size-11 place-items-center rounded-full bg-navy-900 text-gold-400"><Lock className="size-5" /></span>
              <div>
                <h1 className="font-display text-3xl font-semibold text-navy-900">Admin sign in</h1>
                <p className="text-base text-slate-500">Site admin only. To host a game night without an account, go home and tap Create.</p>
              </div>
            </div>
            <form className="mt-6 space-y-5" onSubmit={submit}>
              <div className="space-y-2">
                <Label htmlFor="email">Email</Label>
                <Input id="email" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required />
              </div>
              <div className="space-y-2">
                <Label htmlFor="password">Password</Label>
                <PasswordInput id="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
              </div>
              {error && <div role="alert" className="rounded-xl bg-red-50 p-3 text-base font-medium text-red-800 border border-red-200">{error}</div>}
              <Button size="lg" type="submit" className="w-full" disabled={busy}>{busy ? <><Loader2 className="animate-spin" /> Signing in…</> : 'Sign in'}</Button>
            </form>
            <p className="mt-5 text-center text-base text-slate-500"><Link to="/" className="font-semibold text-navy-900 underline-offset-4 hover:underline">Back to home</Link> · host without signing in</p>
          </CardContent>
        </Card>
      </div>
    </main>
  );
}
