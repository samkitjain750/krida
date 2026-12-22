import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { ArrowLeft, CheckCircle2, Clock, Hourglass, Loader2, PauseCircle, Trophy, Users, Volume2, VolumeX, XCircle } from 'lucide-react';
import { api, ApiError } from '@/lib/api';
import { useLive } from '@/hooks/useLive';
import type { Announcement, BannerInfo, DrawInfo, PatternCode, PlayerState, Results } from '@/lib/types';
import { STATUS_LABEL } from '@/lib/types';
import { PlayBackdrop } from '@/components/brand/Brand';
import { CalledBall } from '@/components/game/Ball';
import { Ticket } from '@/components/game/Ticket';
import { Celebration } from '@/components/game/Celebration';
import { AnnounceBanner, DrawOverlay } from '@/components/game/Overlays';
import { ConnectionPill } from '@/components/game/ConnectionPill';
import { ResultsView } from '@/components/game/ResultsView';
import { GameRulesButton } from '@/components/game/GameRules';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { pageShell } from '@/lib/layout';
import { cn } from '@/lib/utils';
import { GameClosed, forgetGame, lastGame, rememberGame } from '@/components/game/GameClosed';
import { useWakeLock } from '@/hooks/useWakeLock';
import { vibrate } from '@/lib/haptics';
import { announceCall, callSoundEnabled, setCallSoundEnabled, unlockAudio } from '@/lib/sound';

interface ClaimResult { id: number; pattern?: PatternCode; patternName?: string; status: string; message: string }

export default function PlayPage() {
  const nav = useNavigate();
  const [announcement, setAnnouncement] = useState<Announcement | null>(null);
  const [banner, setBanner] = useState<BannerInfo | null>(null);
  const [draw, setDraw] = useState<DrawInfo | null>(null);
  const [claimResult, setClaimResult] = useState<ClaimResult | null>(null);
  const [confirmPattern, setConfirmPattern] = useState<{ code: PatternCode; name: string } | null>(null);
  const [claiming, setClaiming] = useState(false);
  const [pending, setPending] = useState<Set<number>>(new Set());
  const [optimistic, setOptimistic] = useState<Map<number, boolean>>(new Map());
  const [results, setResults] = useState<Results | null>(null);
  const [repeatFlash, setRepeatFlash] = useState(0);
  const [closed, setClosed] = useState<{ name: string | null } | null>(null);
  const [soundOn, setSoundOn] = useState(() => callSoundEnabled());
  const stateRef = useRef<PlayerState | null>(null);
  const soundOnRef = useRef(soundOn);
  soundOnRef.current = soundOn;

  const onEvent = useCallback((ev: string, payload: any) => {
    if (ev === 'winner:announced') setAnnouncement(payload as Announcement);
    if (ev === 'claim:announce') setBanner({ id: Date.now(), kind: 'claim', playerName: payload.playerName, patternName: payload.patternName });
    if (ev === 'claim:wrong') setBanner({ id: Date.now(), kind: 'wrong', playerName: payload.playerName, patternName: payload.patternName });
    if (ev === 'draw:start') setDraw(payload as DrawInfo);
    if (ev === 'claim:result') {
      const p = payload as ClaimResult;
      if (p.status === 'CONFIRMED' || p.status === 'DISMISSED' || p.status === 'REJECTED') setClaimResult(p);
    }
    if (ev === 'number:repeat') setRepeatFlash((x) => x + 1);
    if (ev === 'game:update' && payload?.reason === 'deleted') setClosed({ name: stateRef.current?.game.name ?? lastGame('bingo')?.name ?? null });
  }, []);

  const live = useLive<PlayerState>({
    fetcher: () => api.get<PlayerState>('/api/player/state'),
    auth: { role: 'player' },
    events: ['number:called', 'number:repeat', 'game:update', 'winner:announced', 'claim:result', 'marks:update', 'players:count', 'claim:announce', 'claim:wrong', 'draw:start'],
    onEvent,
  });
  const s = live.data;
  stateRef.current = s;

  useEffect(() => {
    if (live.error?.status !== 401) return;
    // A phone that was in a game a moment ago gets a clear "closed" screen instead of a silent jump to Join.
    const last = stateRef.current ? { name: stateRef.current.game.name } : lastGame('bingo');
    if (last) setClosed({ name: last.name });
    else nav('/join', { replace: true });
  }, [live.error, nav]);

  useEffect(() => { if (s) rememberGame('bingo', s.game.name); }, [s?.game.name]); // eslint-disable-line react-hooks/exhaustive-deps
  // Keep the screen on while the game is live; release it once the game is over.
  useWakeLock(!closed && !!s && s.game.status !== 'COMPLETED' && s.game.status !== 'CANCELLED');
  // Buzz + optional spoken call when a new number lands (phones that support it; ignored elsewhere).
  const lastSeq = useRef<number | null>(null);
  useEffect(() => {
    const seq = s?.current?.sequence ?? null;
    const cur = s?.current;
    if (seq !== null && lastSeq.current !== null && seq > lastSeq.current && cur) {
      vibrate('call');
      if (soundOnRef.current) announceCall(cur.letter, cur.number);
    }
    lastSeq.current = seq;
  }, [s?.current?.sequence]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (s && (s.game.status === 'COMPLETED' || s.game.status === 'CANCELLED')) {
      api.get<Results>('/api/player/results').then(setResults).catch(() => undefined);
    }
  }, [s?.game.status]); // eslint-disable-line react-hooks/exhaustive-deps

  const marks = useMemo(() => {
    const m = new Set(s?.marks ?? []);
    for (const [n, v] of optimistic) { if (v) m.add(n); else m.delete(n); }
    return m;
  }, [s?.marks, optimistic]);

  function toggleSound() {
    const next = !soundOn;
    setSoundOn(next);
    setCallSoundEnabled(next);
    if (next && s?.current) announceCall(s.current.letter, s.current.number);
  }

  async function toggle(n: number) {
    if (!s) return;
    unlockAudio(); // first mark unlocks call audio for later numbers
    if (s.game.status === 'LOBBY') return toast.info('The game has not started yet. Please wait for the host.');
    const want = !marks.has(n);
    setOptimistic((m) => new Map(m).set(n, want));
    setPending((p) => new Set(p).add(n));
    try {
      const r = await api.post<{ marks: number[] }>('/api/player/marks', { number: n, marked: want });
      live.setData((d) => (d ? { ...d, marks: r.marks } : d));
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : 'Could not save. Please try again.');
    } finally {
      setOptimistic((m) => { const x = new Map(m); x.delete(n); return x; });
      setPending((p) => { const x = new Set(p); x.delete(n); return x; });
    }
  }

  async function claim(code: PatternCode) {
    setClaiming(true);
    try {
      const r = await api.post<{ claim: ClaimResult }>('/api/player/claims', { pattern: code });
      setClaimResult(r.claim);
      void live.refresh();
    } catch (e) {
      setClaimResult({ id: 0, status: 'ERROR', message: e instanceof ApiError ? e.message : 'Could not send your claim. Please try again.' });
    } finally {
      setClaiming(false);
      setConfirmPattern(null);
    }
  }

  if (closed) return <GameClosed name={closed.name} joinLabel="Join another game" onJoin={() => { forgetGame('bingo'); nav('/join', { replace: true }); }} />;

  if (!s) {
    return (
      <main className="grid min-h-dvh place-items-center">
        <PlayBackdrop />
        <div className="flex items-center gap-3 text-xl text-white/80"><Loader2 className="animate-spin" /> Loading your ticket…</div>
      </main>
    );
  }

  const status = s.game.status;
  const playable = status === 'IN_PROGRESS' || status === 'PAUSED';
  const claimFor = (code: PatternCode) => s.claims.find((c) => c.pattern === code && (c.status === 'PENDING' || c.status === 'CONFIRMED' || c.status === 'REJECTED'));
  const isMeAnnouncement = !!announcement && announcement.playerName === s.me.name; // names are unique within a game

  async function leave() {
    await api.post('/api/player/leave').catch(() => undefined);
    forgetGame('bingo');
    nav('/', { replace: true });
  }

  return (
    <main className="relative min-h-dvh pb-16">
      <PlayBackdrop />
      <header className="sticky top-0 z-40 border-b border-gold-500/40 bg-navy-950 pt-[env(safe-area-inset-top)] shadow-[0_2px_12px_rgba(0,0,0,0.45)]">
        <div className={cn(pageShell, 'flex h-14 items-center gap-1 !px-2 sm:!px-5 lg:!px-8 phone-land:max-w-5xl')}>
          <button
            type="button"
            aria-label="Home"
            title="Home"
            onClick={() => void leave()}
            className="grid size-11 shrink-0 place-items-center rounded-full text-white hover:bg-white/10"
          >
            <ArrowLeft className="size-5" />
          </button>
          <div className="min-w-0 flex-1">
            <div className="truncate text-base font-semibold leading-tight text-white">{s.me.name}</div>
            <div className="truncate text-xs text-white/60">{s.game.name}</div>
          </div>
          <button
            type="button"
            className="grid size-9 shrink-0 place-items-center rounded-full text-white/80 hover:bg-white/10 hover:text-gold-300"
            onClick={toggleSound}
            aria-label={soundOn ? 'Mute call sound' : 'Unmute call sound'}
            aria-pressed={soundOn}
          >
            {soundOn ? <Volume2 className="size-5" /> : <VolumeX className="size-5" />}
          </button>
          <GameRulesButton game="bingo" layout="icon" className="text-white/80 hover:text-gold-300" />
          <ConnectionPill compact connected={live.connected} className="shrink-0" />
        </div>
      </header>

      {/* Portrait: one column. Landscape phone (short screen): info + claims on the left, the ticket pinned on the right. */}
      <div className={cn(pageShell, 'flex flex-col gap-4 pt-3 phone-land:grid phone-land:max-w-5xl phone-land:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] phone-land:items-start phone-land:gap-x-6')}>
        <div className="contents phone-land:col-start-1 phone-land:row-start-1 phone-land:flex phone-land:min-w-0 phone-land:flex-col phone-land:gap-3">
        <section className="flex items-end justify-between gap-3">
          <div className="min-w-0">
            <div className="text-xs uppercase tracking-[0.25em] text-gold-300/80">Player</div>
            <div className="truncate font-display text-[1.7rem] font-semibold leading-tight text-white" title={s.me.name}>{s.me.name}</div>
          </div>
          <div className="shrink-0 text-right">
            <div className="text-xs uppercase tracking-[0.25em] text-gold-300/80">Ticket</div>
            <div className="num text-2xl font-bold text-white">No. {String(s.me.ticketNumber).padStart(2, '0')}</div>
          </div>
        </section>

        {status !== 'IN_PROGRESS' && <StatusBanner status={status} count={s.playerCount} />}

        {(status === 'COMPLETED' || status === 'CANCELLED') && results && (
          <section className="pt-2"><ResultsView results={results} /></section>
        )}

        {status !== 'LOBBY' && status !== 'COMPLETED' && status !== 'CANCELLED' && (
          <section className="glass rounded-3xl p-3.5" aria-live="polite">
            <div className="flex items-center gap-4">
              <CalledBall number={s.current?.number ?? null} size="sm" animKey={`${s.current?.sequence}-${repeatFlash}`} />
              <div className="min-w-0 flex-1">
                <div className="text-xs uppercase tracking-[0.25em] text-gold-300/80">Current number</div>
                <div className="num text-4xl font-extrabold text-white">{s.current ? `${s.current.letter} ${s.current.number}` : '—'}</div>
                <div className="text-base text-white/70"><span className="num">{s.game.callsMade}</span> of 75 called · <span className="num">{s.playerCount}</span> players</div>
              </div>
            </div>

          </section>
        )}

        </div>

        <section aria-label="Your Bingo ticket" className="phone-land:sticky phone-land:top-[calc(4rem+env(safe-area-inset-top))] phone-land:col-start-2 phone-land:row-span-2 phone-land:row-start-1">
          <div className="phone-land:mx-auto phone-land:max-w-[17rem]">
            <Ticket grid={s.ticket.grid} marks={marks} onToggle={toggle} disabled={!playable && status !== 'LOBBY'} ticketNumber={s.ticket.number} pending={pending} />
          </div>
          <p className="mt-3 text-center text-base text-white/70 phone-land:hidden">
            {status === 'LOBBY' ? 'This is your ticket. When the game starts, listen for the current number and tap it on your card.' : 'Tap any number to mark or unmark it. Listen for the current number — marking the wrong ones can lead to a rejected claim.'}
          </p>
        </section>

        <div className="contents phone-land:col-start-1 phone-land:row-start-2 phone-land:flex phone-land:min-w-0 phone-land:flex-col phone-land:gap-4">
        {status !== 'LOBBY' && (
          <section className="space-y-3" aria-label="Claim a win">
            <h2 className="font-display text-3xl font-semibold text-white">Claim a win</h2>
            <div className="grid gap-3">
              {s.patterns.map((p) => {
                const mine = claimFor(p.code);
                const wonBy = s.winners.filter((w) => w.pattern === p.code);
                const locked = p.won || !!p.inReview;
                const disabled = !playable || !!mine || claiming || locked;
                return (
                  <div key={p.code} className={cn('rounded-2xl border p-4', p.won ? 'border-white/15 bg-white/[0.04]' : 'border-gold-500/40 bg-white/[0.07]')}>
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="font-display text-2xl font-semibold text-white">{p.name}</div>
                        <div className="text-base text-white/70">{p.description}</div>
                        {wonBy.length > 0 && (
                          <div className="mt-1 flex items-center gap-1.5 text-base font-semibold text-gold-300"><Trophy className="size-4" /> Won by {wonBy.map((w) => (w.isMe ? 'you' : w.playerName)).join(', ')}</div>
                        )}
                      </div>
                      <PatternIcon code={p.code} />
                    </div>
                    {mine ? (
                      <div className={cn('mt-3 flex items-center gap-2 rounded-xl px-4 py-3 text-lg font-semibold',
                        mine.status === 'CONFIRMED' ? 'bg-jade/20 text-emerald-200' : mine.status === 'REJECTED' ? 'bg-red-500/15 text-red-200' : 'bg-gold-500/15 text-gold-200')}>
                        {mine.status === 'CONFIRMED' ? <><CheckCircle2 /> You won this!</>
                          : mine.status === 'REJECTED' ? <><XCircle /> Wrong claim — you can't claim this again</>
                            : <><Hourglass /> Sent! The host is checking…</>}
                      </div>
                    ) : (
                      <Button size="lg" variant={locked ? 'outline' : 'default'} className="mt-3 h-auto min-h-12 w-full whitespace-normal text-xl" disabled={disabled} onClick={() => setConfirmPattern({ code: p.code, name: p.name })}>
                        {p.won ? `${p.name} is already won` : p.inReview ? 'Someone has claimed this — host is checking' : `Claim ${p.name}`}
                      </Button>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {s.winners.length > 0 && status !== 'COMPLETED' && (
          <section className="glass rounded-2xl p-4">
            <h2 className="font-display text-2xl font-semibold text-white">Winners</h2>
            <ul className="mt-2 space-y-2">
              {s.winners.map((w) => (
                <li key={w.id} className="flex items-center justify-between rounded-xl bg-white/5 px-4 py-2 text-lg text-white">
                  <span className="font-semibold">{w.isMe ? `${w.playerName} (you)` : w.playerName}</span>
                  <span className="text-gold-300">{w.patternName}</span>
                </li>
              ))}
            </ul>
          </section>
        )}

        </div>
      </div>

      <Dialog open={!!confirmPattern} onOpenChange={(o) => !o && setConfirmPattern(null)}>
        <DialogContent>
          <DialogTitle>Claim {confirmPattern?.name}?</DialogTitle>
          <DialogDescription>The host will check your ticket against the numbers called. If the claim is wrong, you can't claim this prize again, so be sure!</DialogDescription>
          <div className="mt-6 grid gap-3">
            <Button size="xl" disabled={claiming} onClick={() => confirmPattern && claim(confirmPattern.code)}>
              {claiming ? <><Loader2 className="animate-spin" /> Sending…</> : 'Yes, claim it'}
            </Button>
            <Button size="lg" variant="light" onClick={() => setConfirmPattern(null)}>Cancel</Button>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={!!claimResult} onOpenChange={(o) => !o && setClaimResult(null)}>
        <DialogContent>
          <div className="flex flex-col items-center text-center">
            {claimResult?.status === 'PENDING'
              ? <Hourglass className="size-20 text-gold-500" />
              : claimResult?.status === 'CONFIRMED'
                ? <CheckCircle2 className="size-20 text-jade" />
                : <XCircle className="size-20 text-red-600" />}
            <DialogTitle className="mt-3 pr-0">
              {claimResult?.status === 'PENDING' ? 'Claim sent!' : claimResult?.status === 'CONFIRMED' ? 'Winner confirmed!' : claimResult?.status === 'REJECTED' || claimResult?.status === 'DISMISSED' ? 'Claim not accepted' : 'Can’t claim right now'}
            </DialogTitle>
            <DialogDescription className="text-xl">{claimResult?.message}</DialogDescription>
            <Button size="xl" className="mt-6 w-full" onClick={() => setClaimResult(null)}>OK</Button>
          </div>
        </DialogContent>
      </Dialog>

      <AnnounceBanner banner={banner} onClose={() => setBanner(null)} />
      <DrawOverlay draw={draw} onDone={() => setDraw(null)} myName={s.me.name} />
      <Celebration announcement={announcement} isMe={isMeAnnouncement} onClose={() => setAnnouncement(null)} />
    </main>
  );
}

function StatusBanner({ status, count }: { status: PlayerState['game']['status']; count: number }) {
  const map = {
    LOBBY: { icon: Clock, cls: 'border-gold-500/40 bg-gold-500/10 text-gold-100', text: "You're in! Waiting for the host to start." },
    IN_PROGRESS: { icon: CheckCircle2, cls: 'border-emerald-400/30 bg-emerald-400/10 text-emerald-100', text: 'Game in progress — listen for the numbers!' },
    PAUSED: { icon: PauseCircle, cls: 'border-amber-400/40 bg-amber-400/15 text-amber-100', text: 'The game is paused for a moment.' },
    COMPLETED: { icon: Trophy, cls: 'border-gold-500/40 bg-gold-500/10 text-gold-100', text: 'Game over — stay put. The host can tap Play again without anyone rejoining.' },
    CANCELLED: { icon: XCircle, cls: 'border-red-400/40 bg-red-500/10 text-red-100', text: 'This game was cancelled by the host.' },
  }[status];
  const Icon = map.icon;
  return (
    <div className={cn('flex items-center gap-3 rounded-2xl border px-4 py-3', map.cls)} role="status">
      <Icon className="size-7 shrink-0" />
      <div className="min-w-0">
        <div className="text-lg font-semibold leading-snug">{map.text}</div>
        <div className="flex items-center gap-1.5 text-base opacity-80"><Users className="size-4" /> <span className="num">{count}</span> {count === 1 ? "player" : "players"} · {STATUS_LABEL[status]}</div>
      </div>
    </div>
  );
}

export function PatternIcon({ code, className }: { code: PatternCode; className?: string }) {
  // 2 = solid (the example line), 1 = faint (the same shape works as a column too), 0 = off
  const level = (r: number, c: number) => {
    if (code === 'ONE_LINE') return r === 2 ? 2 : c === 2 ? 1 : 0;
    if (code === 'TWO_LINES') return r === 1 || r === 3 ? 2 : c === 1 || c === 3 ? 1 : 0;
    if (code === 'FOUR_CORNERS') return (r === 0 || r === 4) && (c === 0 || c === 4) ? 2 : 0;
    return 2;
  };
  return (
    <div className={cn('grid shrink-0 grid-cols-5 gap-0.5 rounded-md bg-white/10 p-1', className)} aria-hidden="true">
      {Array.from({ length: 25 }, (_, i) => {
        const l = level(Math.floor(i / 5), i % 5);
        return <span key={i} className={cn('size-2.5 rounded-[2px]', l === 2 ? 'bg-gold-400' : l === 1 ? 'bg-gold-400/40' : 'bg-white/20')} />;
      })}
    </div>
  );
}
