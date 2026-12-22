import { useEffect, useState } from 'react';
import { GameStrip } from '@/components/landing/GameStrip';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { api, ApiError } from '@/lib/api';
import { PlayBackdrop } from '@/components/brand/Brand';
import { PublicHeader } from '@/components/layout/PublicHeader';
import { GameRulesPanel } from '@/components/game/GameRules';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import type { PlayerState } from '@/lib/types';

export const BINGO_NAME_KEY = 'krida_bingo_name';
/** @deprecated kept so old installs clear cleanly */
export const RECOVERY_KEY = 'krida_recovery';

export default function JoinPage() {
  const [params] = useSearchParams();
  const gameCode = params.get('game')?.toUpperCase() ?? undefined;
  const pinFromUrl = (params.get('pin') ?? '').replace(/\D/g, '').slice(0, 6);
  const nav = useNavigate();
  const [pin, setPin] = useState(pinFromUrl);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [gameName, setGameName] = useState<string | null>(null);
  const [existing, setExisting] = useState<PlayerState | null>(null);

  useEffect(() => {
    if (pinFromUrl) setPin(pinFromUrl);
  }, [pinFromUrl]);

  useEffect(() => {
    try {
      const saved = localStorage.getItem(BINGO_NAME_KEY)
        ?? (JSON.parse(localStorage.getItem(RECOVERY_KEY) ?? 'null') as { name?: string } | null)?.name
        ?? '';
      if (saved) setName(saved);
    } catch { /* ignore */ }
    api.get<{ session: PlayerState | null }>('/api/player/session').then((r) => {
      const s = r.session;
      if (s && s.game.status !== 'COMPLETED' && s.game.status !== 'CANCELLED') setExisting(s);
    }).catch(() => undefined);
    if (gameCode) api.get<{ name: string }>(`/api/join-info/${gameCode}`).then((g) => setGameName(g.name)).catch(() => undefined);
    // Fetch the ticket screen in the background while the player types, so "Join" opens it instantly.
    const idle = (window as any).requestIdleCallback ?? ((f: () => void) => setTimeout(f, 1200));
    idle(() => { void import('./Play'); });
  }, [gameCode]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!/^\d{6}$/.test(pin)) return setError('Please enter the 6-digit PIN your host shared.');
    if (!name.trim()) return setError('Please enter your name.');
    setBusy(true);
    try {
      const r = await api.post<{ ticketNumber: number; name?: string }>('/api/player/join', { pin, name: name.trim(), gameCode });
      localStorage.setItem(BINGO_NAME_KEY, r.name ?? name.trim());
      localStorage.removeItem(RECOVERY_KEY);
      nav('/play', { replace: true });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Something went wrong. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  async function leave() {
    await api.post('/api/player/leave').catch(() => undefined);
    setExisting(null);
  }

  return (
    <main className="relative min-h-dvh">
      <PlayBackdrop />
      <div className="mx-auto w-full max-w-lg sm:max-w-xl md:max-w-2xl px-3 pb-[max(3rem,env(safe-area-inset-bottom))] sm:px-5">
        <PublicHeader back="/" />
        <GameStrip game="bingo" title="Join Bingo" className="mt-6" />
        {gameName && <p className="mt-2 text-center text-xl text-gold-300">{gameName}</p>}
        <GameRulesPanel game="bingo" className="mt-6" />

        {existing ? (
          <Card className="mt-8 animate-rise">
            <CardContent className="p-6 text-center">
              <p className="text-xl text-navy-900">You are already playing as</p>
              <p className="mt-1 font-display text-4xl font-semibold text-navy-900">{existing.me.name}</p>
              <p className="mt-1 text-lg text-slate-600">Ticket No. {String(existing.me.ticketNumber).padStart(2, '0')} · {existing.game.name}</p>
              <Button size="xl" className="mt-6 w-full" onClick={() => nav('/play')}>Go to my ticket</Button>
              <button onClick={leave} className="mt-4 text-base font-medium text-slate-500 underline underline-offset-4">Not you? Join as someone else</button>
            </CardContent>
          </Card>
        ) : (
          <Card className="mt-8 animate-rise">
            <CardContent className="p-6">
              <form onSubmit={submit} className="space-y-6" noValidate>
                <div className="space-y-2">
                  <Label htmlFor="pin" className="text-xl">1. Game PIN</Label>
                  <p className="text-base text-slate-500">
                    {pinFromUrl && pin === pinFromUrl ? 'Filled from the QR code' : 'The 6 numbers your host shows on the screen'}
                  </p>
                  <Input id="pin" inputMode="numeric" autoComplete="one-time-code" pattern="\d*" maxLength={6} autoFocus={!pinFromUrl}
                    value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    readOnly={!!pinFromUrl && pin === pinFromUrl}
                    placeholder="••••••" className="num h-20 text-center text-[2.6rem] font-bold tracking-[0.28em]" aria-describedby="join-error" />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="name" className="text-xl">2. Your name</Label>
                  <p className="text-base text-slate-500">This is how the host and other players will see you</p>
                  <Input id="name" autoComplete="given-name" maxLength={40} autoFocus={!!pinFromUrl} value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Priya" className="h-16 text-2xl" />
                </div>
                {error && <div id="join-error" role="alert" className="rounded-xl bg-red-50 p-4 text-lg font-medium text-red-800 border border-red-200">{error}</div>}
                <Button type="submit" size="xl" className="w-full text-2xl" disabled={busy}>
                  {busy ? <><Loader2 className="animate-spin" /> Joining…</> : 'Join the game'}
                </Button>
              </form>
            </CardContent>
          </Card>
        )}
      </div>
    </main>
  );
}
