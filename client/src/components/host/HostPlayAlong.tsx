import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { CheckCircle2, Hourglass, Loader2, Pause, Play, Trophy, Volume2, VolumeX, Wrench, XCircle } from 'lucide-react';
import { api, ApiError } from '@/lib/api';
import { useLive } from '@/hooks/useLive';
import { vibrate } from '@/lib/haptics';
import { announceCall, callSoundEnabled, setCallSoundEnabled, unlockAudio } from '@/lib/sound';
import { CalledBall } from '@/components/game/Ball';
import { Ticket } from '@/components/game/Ticket';
import { AnnounceBanner, DrawOverlay } from '@/components/game/Overlays';
import { Celebration } from '@/components/game/Celebration';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { cn } from '@/lib/utils';
import type { Announcement, BannerInfo, ClaimStatus, DrawInfo, HostState, PatternCode, PlayerState } from '@/lib/types';
import { PATTERN_META } from '@/lib/types';
import { PatternIcon } from '@/pages/Play';

type ClaimResult = { id: number; status: ClaimStatus | 'ERROR'; message: string; pattern?: PatternCode; patternName?: string };

/**
 * Fair “I play too” view for the host: same constraints as other players
 * (current number only — no board / history / remaining) plus Pause / Resume.
 */
export function HostPlayAlongView({
  host, busy, onPause, onResume, onOpenHostTools,
}: {
  host: HostState;
  gameId?: number;
  busy: string | null;
  onPause: () => void;
  onResume: () => void;
  onOpenHostTools: () => void;
}) {
  const [optimistic, setOptimistic] = useState<Map<number, boolean>>(new Map());
  const [pending, setPending] = useState<Set<number>>(new Set());
  const [claiming, setClaiming] = useState(false);
  const [confirmPattern, setConfirmPattern] = useState<{ code: PatternCode; name: string } | null>(null);
  const [claimResult, setClaimResult] = useState<ClaimResult | null>(null);
  const [announcement, setAnnouncement] = useState<Announcement | null>(null);
  const [banner, setBanner] = useState<BannerInfo | null>(null);
  const [draw, setDraw] = useState<DrawInfo | null>(null);
  const [repeatFlash, setRepeatFlash] = useState(0);
  const [soundOn, setSoundOn] = useState(() => callSoundEnabled());
  const lastSeq = useRef<number | null>(null);
  const soundOnRef = useRef(soundOn);
  soundOnRef.current = soundOn;

  const onEvent = useCallback((ev: string, payload: any) => {
    if (ev === 'winner:announced') setAnnouncement(payload as Announcement);
    if (ev === 'claim:announce') setBanner({ id: Date.now(), kind: 'claim', playerName: payload.playerName, patternName: payload.patternName });
    if (ev === 'claim:wrong') setBanner({ id: Date.now(), kind: 'wrong', playerName: payload.playerName, patternName: payload.patternName });
    if (ev === 'draw:start') setDraw(payload as DrawInfo);
    if (ev === 'number:repeat') setRepeatFlash((x) => x + 1);
    if (ev === 'claim:result') {
      const p = payload as ClaimResult;
      if (p.status === 'CONFIRMED' || p.status === 'DISMISSED' || p.status === 'REJECTED') setClaimResult(p);
    }
  }, []);

  const live = useLive<PlayerState>({
    fetcher: () => api.get<PlayerState>('/api/player/state'),
    auth: { role: 'player' },
    events: ['number:called', 'number:repeat', 'game:update', 'winner:announced', 'claim:result', 'marks:update', 'players:count', 'claim:announce', 'claim:wrong', 'draw:start'],
    onEvent,
  });
  const s = live.data;
  const g = host.game;

  useEffect(() => {
    const seq = s?.current?.sequence ?? null;
    const cur = s?.current;
    if (seq !== null && lastSeq.current !== null && seq > lastSeq.current && cur) {
      vibrate('call');
      if (soundOnRef.current) announceCall(cur.letter, cur.number);
    }
    lastSeq.current = seq;
  }, [s?.current?.sequence]);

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
    unlockAudio();
    if (s.game.status === 'LOBBY') return toast.info('The game has not started yet.');
    const want = !marks.has(n);
    setOptimistic((m) => new Map(m).set(n, want));
    setPending((p) => new Set(p).add(n));
    try {
      const r = await api.post<{ marks: number[] }>('/api/player/marks', { number: n, marked: want });
      live.setData((d) => (d ? { ...d, marks: r.marks } : d));
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : 'Could not save mark');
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
      setClaimResult({ id: 0, status: 'ERROR', message: e instanceof ApiError ? e.message : 'Could not send your claim.' });
    } finally {
      setClaiming(false);
      setConfirmPattern(null);
    }
  }

  if (live.error?.status === 401) {
    return (
      <div className="glass mx-auto max-w-lg rounded-3xl p-6 text-center text-white">
        <p className="text-lg">Your ticket session needs a refresh.</p>
        <Button className="mt-4" onClick={onOpenHostTools}>Open host tools</Button>
      </div>
    );
  }

  if (!s) {
    return <div className="grid place-items-center py-16"><Loader2 className="size-8 animate-spin text-gold-400" /></div>;
  }

  const status = s.game.status;
  const playable = status === 'IN_PROGRESS' || status === 'PAUSED';
  const claimFor = (code: PatternCode) => s.claims.find((c) => c.pattern === code && (c.status === 'PENDING' || c.status === 'CONFIRMED' || c.status === 'REJECTED'));

  return (
    <div className="mx-auto w-full max-w-3xl space-y-4 pb-8 sm:max-w-5xl md:max-w-6xl lg:max-w-7xl">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-emerald-400/30 bg-emerald-500/10 px-4 py-3 text-emerald-50">
        <div className="min-w-0">
          <div className="text-xs font-semibold uppercase tracking-wide text-emerald-200/80">Fair play mode</div>
          <div className="text-sm">Same view as other players — no number board or remaining list.</div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            className="grid size-9 place-items-center rounded-full text-white/80 hover:bg-white/10 hover:text-gold-300"
            onClick={toggleSound}
            aria-label={soundOn ? 'Mute call sound' : 'Unmute call sound'}
            aria-pressed={soundOn}
          >
            {soundOn ? <Volume2 className="size-5" /> : <VolumeX className="size-5" />}
          </button>
          <Button size="sm" variant="outline" className="border-white/25 bg-white/5 text-white" onClick={onOpenHostTools}>
            <Wrench className="size-4" /> Host tools
          </Button>
        </div>
      </div>

      <div className="flex items-end justify-between gap-3">
        <div className="min-w-0">
          <div className="text-xs uppercase tracking-[0.25em] text-gold-300/80">Playing as</div>
          <div className="truncate font-display text-2xl font-semibold text-white">{s.me.name}</div>
        </div>
        <div className="shrink-0 text-right">
          <div className="text-xs uppercase tracking-[0.25em] text-gold-300/80">Ticket</div>
          <div className="num text-2xl font-bold text-white">No. {String(s.me.ticketNumber).padStart(2, '0')}</div>
        </div>
      </div>

      {status !== 'LOBBY' && status !== 'COMPLETED' && status !== 'CANCELLED' && (
        <section className="glass rounded-3xl p-3.5" aria-live="polite">
          <div className="flex items-center gap-4">
            <CalledBall number={s.current?.number ?? null} size="sm" animKey={`${s.current?.sequence}-${repeatFlash}`} />
            <div className="min-w-0 flex-1">
              <div className="text-xs uppercase tracking-[0.25em] text-gold-300/80">Current number</div>
              <div className="num text-4xl font-extrabold text-white">{s.current ? `${s.current.letter} ${s.current.number}` : '—'}</div>
              <div className="text-base text-white/70"><span className="num">{s.game.callsMade}</span> of 75 called</div>
            </div>
          </div>
        </section>
      )}

      {(status === 'IN_PROGRESS' || status === 'PAUSED') && (
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {g.status === 'IN_PROGRESS'
            ? <Button size="lg" className="h-14" disabled={!!busy} onClick={onPause}><Pause /> Pause auto-call</Button>
            : <Button size="lg" variant="success" className="h-14" disabled={!!busy} onClick={onResume}><Play /> Resume auto-call</Button>}
          {status === 'PAUSED' && <p className="sm:col-span-2 text-center text-sm text-amber-100">Paused — you can still mark and claim.</p>}
        </div>
      )}

      <section aria-label="Your Bingo ticket">
        <Ticket grid={s.ticket.grid} marks={marks} onToggle={toggle} disabled={!playable && status !== 'LOBBY'} ticketNumber={s.ticket.number} pending={pending} />
        <p className="mt-3 text-center text-base text-white/70">
          {status === 'LOBBY'
            ? 'Your ticket is ready. Start the game from Host tools when everyone has joined.'
            : 'Tap numbers to mark. Only the current call is shown — same as every other player.'}
        </p>
      </section>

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
                      <div className="text-base text-white/70">{p.description ?? PATTERN_META[p.code].description}</div>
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
                        : mine.status === 'REJECTED' ? <><XCircle /> Wrong claim — locked</>
                          : <><Hourglass /> {host.game.autoClaims ? 'Checking…' : 'Sent — waiting for review'}</>}
                    </div>
                  ) : (
                    <Button size="lg" variant={locked ? 'outline' : 'default'} className="mt-3 h-auto min-h-12 w-full whitespace-normal text-xl" disabled={disabled} onClick={() => setConfirmPattern({ code: p.code, name: p.name })}>
                      {p.won ? `${p.name} is already won` : p.inReview ? 'Someone claimed this' : `Claim ${p.name}`}
                    </Button>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}

      <Dialog open={!!confirmPattern} onOpenChange={(o) => !o && setConfirmPattern(null)}>
        <DialogContent>
          <DialogTitle>Claim {confirmPattern?.name}?</DialogTitle>
          <DialogDescription>
            {host.game.autoClaims
              ? 'The server will check your ticket against called numbers. A wrong claim locks this prize for you.'
              : 'Your claim will be reviewed. A wrong claim locks this prize for you.'}
          </DialogDescription>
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
            {claimResult?.status === 'PENDING' ? <Hourglass className="size-20 text-gold-500" />
              : claimResult?.status === 'CONFIRMED' ? <CheckCircle2 className="size-20 text-jade" />
                : <XCircle className="size-20 text-red-600" />}
            <DialogTitle className="mt-3 pr-0">
              {claimResult?.status === 'PENDING' ? 'Claim sent!' : claimResult?.status === 'CONFIRMED' ? 'Winner confirmed!' : 'Claim not accepted'}
            </DialogTitle>
            <DialogDescription className="text-xl">{claimResult?.message}</DialogDescription>
            <Button size="xl" className="mt-6 w-full" onClick={() => setClaimResult(null)}>OK</Button>
          </div>
        </DialogContent>
      </Dialog>

      <AnnounceBanner banner={banner} onClose={() => setBanner(null)} />
      <DrawOverlay draw={draw} onDone={() => setDraw(null)} myName={s.me.name} />
      <Celebration announcement={announcement} isMe={!!announcement && announcement.playerName === s.me.name} onClose={() => setAnnouncement(null)} />
    </div>
  );
}
