import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { PublicHeader } from '@/components/layout/PublicHeader';
import { api, ApiError } from '@/lib/api';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { GameRulesPanel } from '@/components/game/GameRules';
import { forgetGame } from '@/components/game/GameClosed';
import { MafiaLogo, NightBackdrop } from './components';

export const MAFIA_NAME_KEY = 'krida-mafia-name';
/** @deprecated kept so old installs clear cleanly */
export const RECOVERY_KEY = 'krida-mafia-recovery';

async function clearMafiaSession() {
  await api.post('/api/mafia/leave').catch(() => undefined);
  forgetGame('mafia');
}

export default function MafiaJoinPage() {
  const nav = useNavigate();
  const [sp] = useSearchParams();
  const gameCode = sp.get('game')?.toUpperCase() ?? undefined;
  const pinFromUrl = (sp.get('pin') ?? '').replace(/\D/g, '').slice(0, 6);
  const [pin, setPin] = useState(pinFromUrl);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [bingoName, setBingoName] = useState<string | null>(null);
  const [gameTitle, setGameTitle] = useState<string | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    if (pinFromUrl) setPin(pinFromUrl);
  }, [pinFromUrl]);

  useEffect(() => {
    let alive = true;
    (async () => {
      api.get<{ bingo: { name: string } | null }>('/api/mafia/identity').then((r) => { if (alive) setBingoName(r.bingo?.name ?? null); }).catch(() => undefined);
      if (gameCode) api.get<{ title: string }>(`/api/mafia/join-info/${gameCode}`).then((r) => { if (alive) setGameTitle(r.title); }).catch(() => undefined);

      try {
        const me = await api.get<{ game: { code: string } }>('/api/mafia/me');
        const sameGame = !gameCode || me.game.code.toUpperCase() === gameCode;
        if (sameGame) {
          if (alive) nav('/mafia/play', { replace: true });
          return;
        }
        await clearMafiaSession();
      } catch {
        await clearMafiaSession();
      }

      try {
        const savedName = localStorage.getItem(MAFIA_NAME_KEY)
          ?? (JSON.parse(localStorage.getItem(RECOVERY_KEY) ?? 'null') as { name?: string } | null)?.name
          ?? '';
        if (savedName && alive) setName(savedName);
      } catch { /* ignore */ }
      if (alive) setReady(true);
    })();
    return () => { alive = false; };
  }, [gameCode, nav, pinFromUrl]);

  const pinOk = /^\d{6}$/.test(pin);

  async function join(useBingo: boolean) {
    setErr(null);
    if (!pinOk) return setErr('Please type the 6-digit PIN your host shared.');
    if (!useBingo && !name.trim()) return setErr('Please type your name.');
    setBusy(true);
    try {
      await clearMafiaSession();
      const r = await api.post<{ name: string }>('/api/mafia/join', { pin, gameCode, ...(useBingo ? { useBingoIdentity: true } : { name: name.trim() }) });
      localStorage.setItem(MAFIA_NAME_KEY, r.name);
      localStorage.removeItem(RECOVERY_KEY);
      nav('/mafia/play', { replace: true });
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : 'Something went wrong. Please try again.');
    } finally { setBusy(false); }
  }

  if (!ready) {
    return <main className="relative grid min-h-dvh place-items-center text-white"><NightBackdrop moon /><Loader2 className="size-10 animate-spin text-gold-300" /></main>;
  }

  return (
    <main className="relative min-h-dvh text-white">
      <NightBackdrop moon />
      <div className="mx-auto flex min-h-dvh w-full max-w-lg sm:max-w-xl md:max-w-2xl flex-col px-3 pb-10 sm:px-5">
        <PublicHeader back="/" />
        <div className="mt-4 text-center"><MafiaLogo /></div>
        {gameTitle && <p className="mt-4 text-center text-lg text-gold-300">{gameTitle}</p>}
        <GameRulesPanel game="mafia" className="mt-6 !border-red-500/20 !bg-black/25" />
        <form className="glass mt-5 space-y-5 rounded-2xl p-5" onSubmit={(e) => { e.preventDefault(); void join(false); }}>
          <div>
            <Label htmlFor="pin" className="text-lg text-white">Game PIN (6 digits)</Label>
            <Input id="pin" inputMode="numeric" autoComplete="off" maxLength={6} value={pin}
              onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
              readOnly={!!pinFromUrl && pin === pinFromUrl}
              className="num mt-2 h-16 text-center text-3xl tracking-[0.4em]" placeholder="••••••" />
            {pinFromUrl && pin === pinFromUrl && (
              <p className="mt-1.5 text-sm text-white/55">Filled from the QR code — just add your name.</p>
            )}
          </div>
          {bingoName && (
            <div className="rounded-xl border border-gold-500/40 bg-gold-500/10 p-4">
              <p className="text-base text-white/80">We know you from Bingo on this phone.</p>
              <Button type="button" size="lg" className="mt-3 w-full" disabled={busy} onClick={() => void join(true)}>Join as {bingoName}</Button>
              <p className="mt-3 text-center text-sm text-white/50">or type a different name below</p>
            </div>
          )}
          <div>
            <Label htmlFor="name" className="text-lg text-white">Your name</Label>
            <Input id="name" autoComplete="given-name" maxLength={40} value={name} onChange={(e) => setName(e.target.value)} className="mt-2 h-14 text-xl" placeholder="e.g. Linh" />
          </div>
          {err && <p role="alert" className="rounded-xl bg-red-600/20 p-3 text-base font-medium text-red-200">{err}</p>}
          <Button type="submit" size="xl" className="w-full" disabled={busy}>{busy && <Loader2 className="animate-spin" />}Join the game</Button>
        </form>
      </div>
    </main>
  );
}
