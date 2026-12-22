import { useEffect, useState } from 'react';
import { GameStrip } from '@/components/landing/GameStrip';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { PublicHeader } from '@/components/layout/PublicHeader';
import { api, ApiError } from '@/lib/api';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { PlayBackdrop } from '@/components/brand/Brand';
import { GameRulesPanel } from '@/components/game/GameRules';
import { forgetGame } from '@/components/game/GameClosed';

/** Last-used name on this phone (session cookie keeps you in the game). */
export const NPAT_NAME_KEY = 'krida-npat-name';
/** @deprecated kept so old installs clear cleanly */
export const NPAT_RECOVERY_KEY = 'krida-npat-recovery';

async function clearSession() {
  await api.post('/api/npat/leave').catch(() => undefined);
  forgetGame('npat');
}

export default function NpatJoinPage() {
  const nav = useNavigate();
  const [sp] = useSearchParams();
  const gameCode = sp.get('game')?.toUpperCase() ?? undefined;
  const pinFromUrl = (sp.get('pin') ?? '').replace(/\D/g, '').slice(0, 6);
  const [pin, setPin] = useState(pinFromUrl);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [gameTitle, setGameTitle] = useState<string | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    if (pinFromUrl) setPin(pinFromUrl);
  }, [pinFromUrl]);

  useEffect(() => {
    let alive = true;
    (async () => {
      if (gameCode) api.get<{ title: string }>(`/api/npat/join-info/${gameCode}`).then((r) => { if (alive) setGameTitle(r.title); }).catch(() => undefined);
      try {
        const me = await api.get<{ game: { code: string } }>('/api/npat/me');
        // Only resume when this link is for the same room (or has no game= param).
        const sameGame = !gameCode || me.game.code.toUpperCase() === gameCode;
        if (sameGame) {
          if (alive) nav('/npat/play', { replace: true });
          return;
        }
        await clearSession();
      } catch {
        await clearSession();
      }
      try {
        const savedName = localStorage.getItem(NPAT_NAME_KEY)
          ?? (JSON.parse(localStorage.getItem(NPAT_RECOVERY_KEY) ?? 'null') as { name?: string } | null)?.name
          ?? '';
        if (savedName && alive) setName(savedName);
      } catch { /* ignore */ }
      if (alive) setReady(true);
    })();
    return () => { alive = false; };
  }, [gameCode, nav, pinFromUrl]);

  const pinOk = /^\d{6}$/.test(pin);

  async function join() {
    setErr(null);
    if (!pinOk) return setErr('Please type the 6-digit PIN.');
    if (!name.trim()) return setErr('Please type your name.');
    setBusy(true);
    try {
      await clearSession();
      const r = await api.post<{ name: string }>('/api/npat/join', { pin, name: name.trim(), gameCode });
      localStorage.setItem(NPAT_NAME_KEY, r.name);
      localStorage.removeItem(NPAT_RECOVERY_KEY);
      nav('/npat/play', { replace: true });
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : 'Something went wrong');
    } finally { setBusy(false); }
  }

  if (!ready) return <main className="grid min-h-dvh place-items-center bg-navy-950"><Loader2 className="animate-spin text-gold-400" /></main>;

  return (
    <main className="relative min-h-dvh text-white"><PlayBackdrop />
      <div className="mx-auto w-full max-w-lg sm:max-w-xl md:max-w-2xl px-3 pb-[max(2rem,env(safe-area-inset-bottom))] sm:px-5">
        <PublicHeader back="/" />
        <GameStrip game="npat" title="Join NPAT" className="mt-6" />
        {gameTitle && <p className="mt-2 text-white/70">{gameTitle}</p>}
        <div className="mt-6 space-y-4">
          <div>
            <Label className="text-white">6-digit PIN</Label>
            <Input inputMode="numeric" maxLength={6} value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 6))} className="mt-2 h-12 text-lg tracking-widest" readOnly={!!pinFromUrl && pin === pinFromUrl} />
            {pinFromUrl && pin === pinFromUrl && (
              <p className="mt-1.5 text-sm text-white/55">Filled from the QR code — just add your name.</p>
            )}
          </div>
          <div>
            <Label className="text-white">Your name</Label>
            <Input value={name} maxLength={40} onChange={(e) => setName(e.target.value)} className="mt-2 h-12 text-lg" />
          </div>
          {err && <p className="text-red-300">{err}</p>}
          <Button size="xl" className="w-full" disabled={busy} onClick={() => void join()}>
            {busy && <Loader2 className="animate-spin" />} Join game
          </Button>
        </div>
        <GameRulesPanel game="npat" className="mt-8" />
      </div>
    </main>
  );
}
