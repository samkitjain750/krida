import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams, useParams } from 'react-router-dom';
import { ArrowLeft, Loader2, Play, RotateCcw, Settings2, Square, Trash2, UserPlus, Users } from 'lucide-react';
import { toast } from 'sonner';
import { api, ApiError, apiUrl } from '@/lib/api';
import { useLive } from '@/hooks/useLive';
import { useHostGuard } from '@/pages/HostHome';
import { PlayBackdrop } from '@/components/brand/Brand';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { NumberStepper } from '@/components/ui/number-stepper';
import { ConnectionPill } from '@/components/game/ConnectionPill';
import { NPAT_NAME_KEY, NPAT_RECOVERY_KEY } from '@/npat/NpatJoin';
import { pageShell } from '@/lib/layout';
import { cn } from '@/lib/utils';
import { NpatAutoNextPanel } from './NpatAutoNext';
import { NpatResults } from './NpatResults';

interface HostState {
  game: {
    id: number; title: string; code: string; status: string; phase: string;
    currentRound: number; totalRounds: number; letter: string | null;
    roundEndsAt: string | null; roundSeconds: number; maxPlayers: number; joiningOpen: boolean;
    autoNextRound?: boolean; nextRoundAt?: string | null; autoNextCountdownSec?: number;
  };
  pin: string | null;
  joinUrl: string;
  players: { id: number; name: string; score: number; submitted?: boolean; reviewed?: boolean }[];
  reviewProgress: null | { done: number; total: number };
  reveal: null | {
    letter: string | null; round: number;
    rows: {
      playerId: number; name: string; score: number; checkedBy: string | null;
      answers: Record<string, string>; points: Record<string, number> & { total: number };
    }[];
  };
  serverNow: number;
}

export default function NpatHostGamePage() {
  const admin = useHostGuard();
  const nav = useNavigate();
  const [sp] = useSearchParams();
  const params = useParams();
  const gameId = Number(params.id || sp.get('id'));
  const [busy, setBusy] = useState<string | null>(null);
  const [titleDraft, setTitleDraft] = useState('');
  /** Host has joined as a player on this device (same tab — open play after Start). */
  const [hostSeat, setHostSeat] = useState<string | null>(null);

  const live = useLive<HostState>({
    fetcher: () => api.get<HostState>(`/api/npat/host/games/${gameId}`),
    auth: admin && gameId ? { role: 'npat-host', gameId } : null,
    events: ['npat:update'],
    pollMs: 5000,
  });
  const s = live.data;
  const [now, setNow] = useState(Date.now());
  const tickPhases = s?.game.phase === 'ANSWERING' || (s?.game.phase === 'REVEAL' && !!s.game.nextRoundAt);
  useEffect(() => {
    if (!tickPhases) return;
    const t = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(t);
  }, [tickPhases, s?.game.roundEndsAt, s?.game.nextRoundAt]);
  useEffect(() => {
    if (s?.game.phase !== 'REVEAL' || !s.game.nextRoundAt) return;
    if (new Date(s.game.nextRoundAt).getTime() <= now) void live.refresh();
  }, [now, s?.game.phase, s?.game.nextRoundAt]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (s?.game.title) setTitleDraft(s.game.title);
  }, [s?.game.title]);

  useEffect(() => {
    if (!gameId || s?.game.status !== 'LOBBY') return;
    let alive = true;
    api.get<{ game: { id: number }; me: { name: string }; isHostPlayer?: boolean }>('/api/npat/me')
      .then((me) => {
        if (!alive) return;
        if (me.game.id === gameId && me.isHostPlayer) setHostSeat(me.me.name);
      })
      .catch(() => { if (alive) setHostSeat(null); });
    return () => { alive = false; };
  }, [gameId, s?.game.status, s?.players.length]);

  const remain = s?.game.roundEndsAt
    ? Math.max(0, Math.ceil((new Date(s.game.roundEndsAt).getTime() - now) / 1000))
    : null;

  async function act(key: string, fn: () => Promise<unknown>) {
    setBusy(key);
    try { await fn(); await live.refresh(); }
    catch (e) { toast.error(e instanceof ApiError ? e.message : 'Something went wrong'); }
    finally { setBusy(null); }
  }

  function patchSettings(body: Record<string, unknown>) {
    return act('settings', () => api.patch(`/api/npat/host/games/${gameId}/settings`, body));
  }

  async function startGame() {
    setBusy('start');
    try {
      await api.post(`/api/npat/host/games/${gameId}/start`);
      if (hostSeat) nav('/npat/play', { replace: true });
      else await live.refresh();
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : 'Something went wrong');
    } finally { setBusy(null); }
  }

  if (!admin || !gameId) return <main className="grid min-h-dvh place-items-center bg-navy-950 text-white"><Loader2 className="animate-spin" /></main>;
  if (!s) return <main className="grid min-h-dvh place-items-center bg-navy-950 text-white">{live.error ? live.error.message : <Loader2 className="animate-spin" />}</main>;

  const g = s.game;
  return (
    <main className="relative min-h-dvh text-white">
      <PlayBackdrop />
      <header className="sticky top-0 z-20 border-b border-white/10 bg-navy-950 pt-[env(safe-area-inset-top,0px)]">
        <div className={cn(pageShell, 'flex h-14 items-center gap-1 px-2 sm:px-5 lg:px-8')}>
          <Button variant="ghost" size="icon" className="size-11 shrink-0 text-white" asChild>
            <Link to="/host/npat" aria-label="Back to NPAT games"><ArrowLeft className="size-5" /></Link>
          </Button>
          <div className="min-w-0 flex-1">
            <div className="truncate font-display text-lg font-semibold sm:text-xl">{g.title}</div>
            <div className="text-xs text-white/60 sm:text-sm">{
              g.status === 'LOBBY' ? 'Lobby'
                : g.phase === 'ANSWERING' ? `Round ${g.currentRound} · answering`
                  : g.phase === 'REVIEW' ? `Round ${g.currentRound} · checking`
                    : g.phase === 'REVEAL' ? `Round ${g.currentRound} · scores`
                      : 'Ended'
            }</div>
          </div>
          <ConnectionPill connected={live.connected} compact />
        </div>
      </header>

      <div className={cn(pageShell, 'space-y-4 py-3 sm:py-5')}>
        {g.status === 'LOBBY' && (
          <section className="glass rounded-3xl p-3 text-center sm:p-5">
            <div className="text-xs uppercase tracking-[0.25em] text-gold-300/80">PIN</div>
            <div className="num mt-1 text-5xl font-extrabold tracking-widest text-white sm:text-6xl">{s.pin}</div>
            <img src={apiUrl(`/api/npat/host/games/${gameId}/qr.svg`)} alt="Join QR" className="mx-auto mt-4 w-full max-w-[20rem] rounded-2xl bg-white p-2 sm:max-w-[18rem]" />
            <p className="mt-3 break-all text-sm text-white/60">{s.joinUrl}</p>
            <Button size="xl" className="mt-5 w-full" disabled={!!busy || s.players.length < 2}
              onClick={() => void startGame()}>
              {busy === 'start' ? <Loader2 className="animate-spin" /> : <Play />} Start game ({s.players.length} players)
            </Button>
            {hostSeat ? (
              <div className="mt-3 rounded-2xl border border-emerald-400/30 bg-emerald-500/10 px-4 py-3 text-left text-emerald-50">
                <div className="font-semibold">You’re playing too</div>
                <p className="mt-1 text-sm text-emerald-100/80">Seated as {hostSeat}. When you start, this tab opens your player sheet.</p>
              </div>
            ) : (
              <Button size="lg" variant="outline" className="mt-3 w-full border-white/20" disabled={!!busy || !g.joiningOpen}
                onClick={() => act('play-too', async () => {
                  const r = await api.post<{ name: string; resumed?: boolean }>(
                    `/api/npat/host/games/${gameId}/join-as-player`,
                    { name: admin?.name === 'Host' ? 'Host' : (admin?.name ?? 'Host') },
                  );
                  localStorage.setItem(NPAT_NAME_KEY, r.name);
                  localStorage.removeItem(NPAT_RECOVERY_KEY);
                  setHostSeat(r.name);
                })}>
                {busy === 'play-too' ? <Loader2 className="animate-spin" /> : <UserPlus />}
                I play too
              </Button>
            )}
            <p className="mt-2 text-sm text-white/55">Or share the QR — PIN fills in on the other phone.</p>
          </section>
        )}

        {g.status === 'LOBBY' && (
          <section className="glass space-y-4 rounded-3xl p-4 sm:p-5">
            <h2 className="flex items-center gap-2 font-display text-2xl font-semibold"><Settings2 className="size-5 text-gold-300" /> Settings</h2>
            <div>
              <Label className="text-white">Game name</Label>
              <div className="mt-2 flex gap-2">
                <Input value={titleDraft} maxLength={80} onChange={(e) => setTitleDraft(e.target.value)} className="h-12 text-lg" />
                <Button variant="outline" className="h-12 shrink-0 border-white/20" disabled={!!busy || titleDraft.trim() === g.title || titleDraft.trim().length < 2}
                  onClick={() => void patchSettings({ title: titleDraft.trim() })}>Save</Button>
              </div>
            </div>
            <NumberStepper label="Players" value={g.maxPlayers} min={Math.max(2, s.players.length)} max={40}
              onChange={(n) => void patchSettings({ maxPlayers: n })} />
            <NumberStepper label="Seconds per round" value={g.roundSeconds} min={15} max={180} step={5} suffix="s"
              onChange={(n) => void patchSettings({ roundSeconds: n })} />
            <NumberStepper label="Rounds" value={g.totalRounds} min={1} max={20}
              onChange={(n) => void patchSettings({ totalRounds: n })} />
            <label className="flex items-center justify-between gap-3 rounded-xl bg-white/5 px-3 py-3">
              <span>
                <span className="block font-medium text-white">Joining open</span>
                <span className="text-sm text-white/55">{g.joiningOpen ? 'New players can join' : 'Nobody new can join'}</span>
              </span>
              <Switch checked={g.joiningOpen} disabled={!!busy}
                onCheckedChange={(v) => void patchSettings({ joiningOpen: v })} />
            </label>
            <label className="flex items-center justify-between gap-3 rounded-xl bg-white/5 px-3 py-3">
              <span>
                <span className="block font-medium text-white">Auto-start next round</span>
                <span className="text-sm text-white/55">After scores, count down and begin the next round</span>
              </span>
              <Switch checked={g.autoNextRound !== false} disabled={!!busy}
                onCheckedChange={(v) => void patchSettings({ autoNextRound: v })} />
            </label>
          </section>
        )}

        {g.phase === 'ANSWERING' && (
          <section className="glass rounded-3xl p-5 text-center">
            <div className="text-xs uppercase tracking-[0.25em] text-gold-300/80">Letter</div>
            <div className="mt-2 font-display text-7xl font-bold text-gold-300">{g.letter}</div>
            <div className="mt-3 text-2xl tabular text-white">{remain != null ? `${remain}s left` : '…'}</div>
            <div className="mt-2 text-white/70">{s.players.filter((p) => p.submitted).length}/{s.players.length} submitted · first full submit locks the round</div>
          </section>
        )}

        {g.phase === 'REVIEW' && (
          <section className="glass rounded-3xl p-5 text-center">
            <div className="text-xs uppercase tracking-[0.25em] text-gold-300/80">Peer check</div>
            <div className="mt-2 font-display text-4xl font-semibold text-white">Letter {g.letter}</div>
            <p className="mt-3 text-white/70">Each player checks the next player’s answers (1→2→3→1).</p>
            <div className="mt-4 text-2xl tabular text-gold-300">
              {s.reviewProgress ? `${s.reviewProgress.done}/${s.reviewProgress.total} checked` : '…'}
            </div>
          </section>
        )}

        {g.phase === 'REVEAL' && s.reveal && (
          <section className="glass space-y-3 rounded-3xl p-5">
            <h2 className="font-display text-2xl font-semibold">Round {s.reveal.round} · {s.reveal.letter}</h2>
            {s.reveal.rows.map((r) => (
              <div key={r.playerId} className="rounded-2xl border border-white/10 bg-white/5 p-3">
                <div className="flex justify-between font-semibold"><span>{r.name}</span><span className="text-gold-300">+{r.points.total} · {r.score} total</span></div>
                {r.checkedBy && <div className="mt-0.5 text-xs text-white/45">Checked by {r.checkedBy}</div>}
                <div className="mt-1 grid grid-cols-2 gap-1 text-sm text-white/75 sm:grid-cols-4">
                  {(['name', 'place', 'animal', 'thing'] as const).map((k) => (
                    <div key={k}><span className="capitalize text-white/45">{k}: </span>{r.answers[k] || '—'} <span className="text-gold-300/80">({r.points[k]})</span></div>
                  ))}
                </div>
              </div>
            ))}
            <NpatAutoNextPanel
              nextRoundAt={g.nextRoundAt}
              autoNextRound={g.autoNextRound !== false}
              countdownSec={g.autoNextCountdownSec ?? 5}
              nowMs={now}
              canControl
              busy={!!busy}
              onStartNow={() => act('next', () => api.post(`/api/npat/host/games/${gameId}/next-round`))}
              onToggleAuto={(enabled) => act('auto', () => api.patch(`/api/npat/host/games/${gameId}/settings`, { autoNextRound: enabled }))}
            />
          </section>
        )}

        {g.phase === 'ENDED' && s.reveal && (
          <NpatResults rows={s.reveal.rows} host />
        )}

        <section className="glass rounded-3xl p-5">
          <h2 className="flex items-center gap-2 font-display text-2xl font-semibold"><Users className="size-5 text-gold-300" /> Players</h2>
          <ul className="mt-3 space-y-2">
            {[...s.players].sort((a, b) => b.score - a.score).map((p) => (
              <li key={p.id} className="flex items-center gap-2 rounded-xl bg-white/5 px-3 py-2">
                <span className="min-w-0 flex-1 truncate">{p.name}</span>
                {p.submitted != null && <span className="text-xs text-white/50">{p.submitted ? 'in' : '…'}</span>}
                {p.reviewed != null && <span className="text-xs text-white/50">{p.reviewed ? 'checked' : 'checking…'}</span>}
                <span className="tabular text-gold-300">{p.score}</span>
                {g.status === 'LOBBY' && (
                  <Button size="icon" variant="ghost" aria-label="Remove"
                    onClick={() => act(`rm-${p.id}`, () => api.delete(`/api/npat/host/games/${gameId}/players/${p.id}`))}>
                    <Trash2 className="size-4" />
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </section>

        {g.status === 'IN_PROGRESS' && (
          <Button variant="outline" className="w-full border-white/20" disabled={!!busy}
            onClick={() => act('end', () => api.post(`/api/npat/host/games/${gameId}/end`))}>
            <Square className="size-4" /> End game
          </Button>
        )}
        {g.status === 'ENDED' && (
          <div className="space-y-3">
            <Button size="xl" className="w-full" disabled={!!busy || s.players.length < 2}
              onClick={() => act('again', () => api.post(`/api/npat/host/games/${gameId}/play-again`))}>
              {busy === 'again' ? <Loader2 className="animate-spin" /> : <RotateCcw />}
              Play again
            </Button>
            <p className="text-center text-sm text-white/55">Same players stay seated — no need to rejoin. Scores reset for a new lobby.</p>
            <Button variant="outline" className="w-full" onClick={() => nav('/host/npat')}>Back to games</Button>
          </div>
        )}
      </div>
    </main>
  );
}
