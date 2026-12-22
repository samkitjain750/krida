import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import {
  Ban, CheckCircle2, Flag, Loader2, LogOut, Megaphone, MonitorPlay, Pause, Play, Repeat2, RotateCcw,
  ShieldCheck, Sparkles, Dices, Trophy, Users, XCircle, Copy, Download, AlertTriangle, ListChecks, Radio, Ticket as TicketIcon,
} from 'lucide-react';
import { api, ApiError, apiUrl } from '@/lib/api';
import { useLive } from '@/hooks/useLive';
import { chime } from '@/lib/sound';
import type { BannerInfo, DrawInfo, HostClaim, HostState, PatternCode, Results } from '@/lib/types';
import { PATTERN_META, STATUS_LABEL } from '@/lib/types';
import { PlayBackdrop } from '@/components/brand/Brand';
import { CalledBall, MiniBall } from '@/components/game/Ball';
import { NumberBoard } from '@/components/game/NumberBoard';
import { Ticket } from '@/components/game/Ticket';
import { AnnounceBanner, DrawOverlay } from '@/components/game/Overlays';
import { AppBar, StatusPill } from '@/components/layout/AppBar';
import { CohostPanel } from '@/components/host/CohostPanel';
import { HostPlayAlongView } from '@/components/host/HostPlayAlong';
import { ConnectionPill } from '@/components/game/ConnectionPill';
import { ResultsView } from '@/components/game/ResultsView';
import { GameRulesButton } from '@/components/game/GameRules';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Switch } from '@/components/ui/switch';
import { Input } from '@/components/ui/input';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { cn, formatTime } from '@/lib/utils';
import { hostLogout, useHostGuard } from './HostHome';
import { BINGO_NAME_KEY, RECOVERY_KEY } from './Join';

type Confirmable = { title: string; body: string; action: (announce: boolean) => Promise<void>; danger?: boolean; cta: string; announceOption?: string };
type MobileTab = 'call' | 'claims' | 'players';

// Short status words for the phone header, so the PIN next to them is never cut off.
const STATUS_SHORT: Record<string, string> = { LOBBY: 'Lobby', IN_PROGRESS: 'Playing', PAUSED: 'Paused', COMPLETED: 'Finished', CANCELLED: 'Cancelled' };

export default function HostGamePage() {
  const admin = useHostGuard();
  const [qs] = useSearchParams();
  const id = useParams().id ?? qs.get('id') ?? undefined; // /host/bingo/game?id=… (static hosting) or /host/bingo/:id
  const gameId = Number(id);
  const nav = useNavigate();
  const [busy, setBusy] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<Confirmable | null>(null);
  const [results, setResults] = useState<Results | null>(null);
  const [tab, setTab] = useState<'players' | 'history' | 'remaining' | 'claims'>('players');
  const [banner, setBanner] = useState<BannerInfo | null>(null);
  const [draw, setDraw] = useState<DrawInfo | null>(null);
  const [announce, setAnnounce] = useState(false);
  // Phones/tablets: one section at a time (Call / Claims / Players) instead of one very long page.
  const [mobileTab, setMobileTab] = useState<MobileTab>('call');
  /** Fair ticket view vs full host dashboard (only when the host also has a ticket). */
  const [viewMode, setViewMode] = useState<'ticket' | 'host'>('host');

  const onEvent = useCallback((ev: string, p: any) => {
    if (ev === 'claim:new') {
      chime();
      toast(`${p.playerName} claimed ${PATTERN_META[p.pattern as PatternCode].name} — please check it`, { duration: 8000 });
    }
    if (ev === 'claim:wrong') setBanner({ id: Date.now(), kind: 'wrong', playerName: p.playerName, patternName: p.patternName });
    if (ev === 'draw:start') setDraw(p as DrawInfo);
  }, []);

  const live = useLive<HostState>({
    fetcher: async () => {
      const s = await api.get<HostState>(`/api/host/games/${gameId}`);
      if (s.game.status === 'COMPLETED' || s.game.status === 'CANCELLED') api.get<Results>(`/api/host/games/${gameId}/results`).then(setResults).catch(() => undefined);
      return s;
    },
    auth: admin ? { role: 'host', gameId } : null,
    events: ['number:called', 'number:repeat', 'game:update', 'players:update', 'presence', 'claim:new', 'claim:updated', 'winner:announced', 'claim:wrong', 'draw:start'],
    onEvent,
  });
  const s = live.data;
  const calledSet = useMemo(() => new Set(s?.called.map((c) => c.number) ?? []), [s?.called]);

  useEffect(() => {
    if (!s?.playAlong) return;
    if (s.game.status === 'IN_PROGRESS' || s.game.status === 'PAUSED') {
      if (!sessionStorage.getItem(`krida_host_tools_${gameId}`)) setViewMode('ticket');
    }
  }, [s?.playAlong?.playerId, s?.game.status, gameId]);

  // Keep the player cookie alive for this host’s ticket (resume after reload).
  useEffect(() => {
    if (!admin || !s?.playAlong) return;
    let alive = true;
    api.post<{ name: string }>(`/api/host/games/${gameId}/play-along`, { name: s.playAlong.name })
      .then((r) => {
        if (!alive) return;
        localStorage.setItem(BINGO_NAME_KEY, r.name);
        localStorage.removeItem(RECOVERY_KEY);
      })
      .catch(() => undefined);
    return () => { alive = false; };
  }, [admin, s?.playAlong?.playerId, gameId]); // eslint-disable-line react-hooks/exhaustive-deps

  async function run(key: string, fn: () => Promise<unknown>, ok?: string) {
    if (busy) return;
    setBusy(key);
    try {
      await fn();
      if (ok) toast.success(ok);
      await live.refresh();
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : 'Action failed');
      await live.refresh();
    } finally {
      // Small cool-down protects against accidental double taps on the big buttons.
      setTimeout(() => setBusy(null), key === 'call' ? 700 : 250);
    }
  }

  const callNext = () => s && run('call', () => api.post(`/api/host/games/${gameId}/call`, { expectedCalls: s.game.callsMade }));
  const status = (action: string, ok: string) => run(action, () => api.post(`/api/host/games/${gameId}/status/${action}`), ok);
  const settings = (body: object, ok?: string) => run('settings', () => api.patch(`/api/host/games/${gameId}/settings`, body), ok);

  async function playAlong() {
    if (!admin) return;
    await run('play-along', async () => {
      const r = await api.post<{ name: string; ticketNumber: number; resumed: boolean }>(
        `/api/host/games/${gameId}/play-along`,
        { name: admin.name === 'Host' ? 'Host' : admin.name },
      );
      localStorage.setItem(BINGO_NAME_KEY, r.name);
      localStorage.removeItem(RECOVERY_KEY);
      setViewMode('ticket');
      sessionStorage.removeItem(`krida_host_tools_${gameId}`);
      toast.success(r.resumed ? `Ticket No. ${String(r.ticketNumber).padStart(2, '0')} ready` : `You're in as ${r.name} · Ticket ${String(r.ticketNumber).padStart(2, '0')}`);
    });
  }

  function openHostTools() {
    sessionStorage.setItem(`krida_host_tools_${gameId}`, '1');
    setViewMode('host');
    if (s?.game.status === 'IN_PROGRESS' && s.game.autoCall) {
      void status('pause', 'Paused while you use host tools');
    }
  }

  function openTicket() {
    sessionStorage.removeItem(`krida_host_tools_${gameId}`);
    setViewMode('ticket');
  }

  if (!admin || !s) {
    return <main className="grid min-h-dvh place-items-center"><PlayBackdrop />
      {live.error ? <div className="text-center text-white"><p className="text-xl">{live.error.message}</p><Button asChild className="mt-4"><Link to="/host/bingo">Back to games</Link></Button></div>
        : <Loader2 className="size-8 animate-spin text-gold-400" />}
    </main>;
  }

  const g = s.game;
  const running = g.status === 'IN_PROGRESS' || g.status === 'PAUSED';
  const pendingClaims = s.claims.filter((c) => c.status === 'PENDING').sort((a, b) => a.callsAtClaim - b.callsAtClaim || +new Date(a.createdAt) - +new Date(b.createdAt));
  // Correct claims that arrived between the same two number calls, when fewer places are left than claimants → random draw.
  const ties = (['ONE_LINE', 'TWO_LINES', 'FOUR_CORNERS', 'FULL_HOUSE'] as PatternCode[]).flatMap((code) => {
    const valid = pendingClaims.filter((c) => c.pattern === code && c.detail.valid);
    if (!valid.length) return [];
    const group = valid.filter((c) => c.callsAtClaim === valid[0].callsAtClaim);
    const pat = s.patterns.find((p) => p.code === code);
    const places = Math.max(0, (pat?.maxWinners ?? 1) - (pat?.winnerCount ?? 0));
    return group.length > places && places > 0 ? [{ code, name: PATTERN_META[code].name, ids: new Set(group.map((c) => c.id)), count: group.length, places }] : [];
  });
  const tiedIds = new Set(ties.flatMap((t) => [...t.ids]));
  const enabledPatterns = s.patterns.filter((p) => p.enabled);
  const allWon = enabledPatterns.length > 0 && enabledPatterns.every((p) => p.won);
  const correctWaiting = pendingClaims.some((c) => c.detail.valid);
  const finished = g.status === 'COMPLETED' || g.status === 'CANCELLED';
  const playingAlong = !!s.playAlong;
  const fairTicket = playingAlong && viewMode === 'ticket' && !finished;
  const showTabs = g.status !== 'LOBBY' && !fairTicket;
  /** Hide a section on small screens unless its tab is selected (xl shows everything side by side). */
  const onTab = (t: MobileTab) => (showTabs && mobileTab !== t ? 'hidden xl:block' : '');

  return (
    <main className="relative min-h-dvh pb-16">
      <PlayBackdrop />
      <AppBar
        back="/host/bingo" backLabel="All Bingo games" title={g.name}
        status={(
          <>
            <StatusPill tone={g.status === 'IN_PROGRESS' ? 'green' : g.status === 'LOBBY' ? 'gold' : 'muted'}>
              <span className="sm:hidden">{STATUS_SHORT[g.status]}</span>
              <span className="hidden sm:inline">{STATUS_LABEL[g.status]}</span>
            </StatusPill>
            {fairTicket
              ? <span className="truncate text-white/60">Playing as {s.playAlong!.name}</span>
              : s.pin ? <span className="shrink-0 whitespace-nowrap text-white/60">PIN <span className="font-bold tracking-wider text-gold-300 tabular">{s.pin}</span></span> : null}
          </>
        )}
        live={<ConnectionPill connected={live.connected} />}
        actions={[
          ...(playingAlong && !finished && viewMode === 'host'
            ? [{ key: 'ticket', label: 'My ticket', icon: <TicketIcon />, variant: 'default' as const, mobile: 'bar' as const, onClick: openTicket }]
            : []),
          ...(!fairTicket ? [{ key: 'tv', label: 'TV display', icon: <MonitorPlay />, variant: 'outline' as const, mobile: 'bar' as const, onClick: () => window.open(s.tvUrl, '_blank', 'noopener') }] : []),
          { key: 'out', label: admin?.guest ? 'Leave host' : 'Sign out', icon: <LogOut />, variant: 'ghost', onClick: () => hostLogout(nav, !!admin?.guest) },
        ]}
      >
        {showTabs && (
          <nav className="mx-auto grid w-full max-w-[1600px] grid-cols-3 gap-1 px-3 pb-2 xl:hidden" aria-label="Sections">
            {([['call', 'Call', Radio], ['claims', 'Claims', ListChecks], ['players', 'Players', Users]] as const).map(([k, label, Icon]) => (
              <button key={k} type="button" onClick={() => { setMobileTab(k); window.scrollTo({ top: 0 }); }} aria-pressed={mobileTab === k}
                className={cn('relative flex h-11 min-w-0 items-center justify-center gap-1 rounded-xl px-1 text-base font-semibold transition min-[380px]:gap-1.5',
                  mobileTab === k ? 'bg-gold-500 text-navy-950' : 'bg-white/5 text-white/80 hover:bg-white/10')}>
                <Icon className="hidden size-4 shrink-0 min-[380px]:block" /><span className="truncate">{label}</span>
                {k === 'claims' && pendingClaims.length > 0 && <span className={cn('grid min-w-6 shrink-0 place-items-center rounded-full px-1.5 text-sm font-bold', mobileTab === k ? 'bg-navy-950 text-gold-300' : 'animate-pulse bg-amber-400 text-navy-950')}>{pendingClaims.length}</span>}
                {k === 'players' && <span className="shrink-0 text-sm opacity-70 tabular">{s.playerCount}</span>}
              </button>
            ))}
          </nav>
        )}
      </AppBar>

      <div className="mx-auto w-full max-w-[1600px] space-y-5 px-3 pt-3 sm:space-y-6 sm:px-5 sm:pt-6">
        {!fairTicket && <GameRulesButton game="bingo" variant="outline" className="border-white/20 bg-white/5 text-white hover:bg-white/10" />}

        {fairTicket ? (
          <HostPlayAlongView
            host={s}
            gameId={gameId}
            busy={busy}
            onPause={() => status('pause', 'Paused — auto-call stopped')}
            onResume={() => status('resume', 'Resumed — auto-call running')}
            onOpenHostTools={openHostTools}
          />
        ) : (
          <>
        {(g.status === 'COMPLETED' || g.status === 'CANCELLED') && results && (
          <section className={cn('glass rounded-3xl p-4 sm:p-8', onTab('call'))}>
            <ResultsView results={results} />
            <div className="mt-6 flex flex-wrap justify-center gap-3">
              <Button size="lg" disabled={!!busy || s.playerCount < 1}
                onClick={() => void run('again', () => api.post(`/api/host/games/${gameId}/play-again`), 'Lobby reopened — same players stay seated')}>
                {busy === 'again' ? <Loader2 className="animate-spin" /> : <RotateCcw />} Play again
              </Button>
              <Button variant="outline" asChild><a href={apiUrl(`/api/host/games/${gameId}/results.csv`)} download><Download /> Download results (CSV)</a></Button>
            </div>
            <p className="mt-3 text-center text-sm text-white/55">Same tickets stay — marks and calls reset for a new lobby.</p>
          </section>
        )}

        {playingAlong && !finished && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-400/30 bg-amber-500/10 px-4 py-3 text-amber-50">
            <p className="text-sm">Host tools show the full board — you can’t claim from here. Switch to <b>My ticket</b> for fair play.</p>
            <Button size="sm" onClick={openTicket}><TicketIcon /> My ticket</Button>
          </div>
        )}

        {g.status === 'LOBBY' && (
          <LobbyPanel s={s} busy={busy}
            onPlayAlong={() => void playAlong()}
            onToggleJoin={(v) => settings({ joiningOpen: v })}
            onLimit={(n) => settings({ maxPlayers: n })}
            onPatterns={(p) => settings({ patterns: p })}
            onUnique={(v) => settings({ uniqueWinners: v })}
            onAuto={(body) => settings(body)}
            onStart={() => setConfirm({ title: 'Start the game?', body: `${s.playerCount} player(s) have joined. Joining will close and you can start calling numbers.`, cta: 'Start game', action: async () => { await status('start', 'Game started — good luck everyone!'); } })} />
        )}

        {g.status !== 'LOBBY' && (
          <>
          <div className="grid grid-cols-1 gap-6 xl:grid-cols-[380px_minmax(0,1fr)_420px] [&>*]:min-w-0">
            {/* Controls */}
            <section className={cn('glass rounded-3xl p-4 sm:p-6', onTab('call'), finished && 'hidden xl:block')}>
              <div className="flex flex-col items-center text-center">
                <CalledBall number={s.current?.number ?? null} size="lg" animKey={s.current?.sequence} />
                <div className="num mt-4 text-4xl font-extrabold text-white">{s.current ? `${s.current.letter} ${s.current.number}` : 'No calls yet'}</div>
                <div className="mt-1 text-lg text-white/70 tabular">{g.callsMade} called · {75 - g.callsMade} remaining</div>
              </div>
              {running && (
                <div className="mt-6 space-y-3">
                  {correctWaiting && !g.autoClaims && (
                    <button type="button" onClick={() => setMobileTab('claims')} className="flex w-full items-start gap-2 rounded-xl bg-amber-400/15 p-3 text-left text-amber-100">
                      <AlertTriangle className="mt-0.5 size-5 shrink-0" /> <span>A correct-looking claim is waiting. Check it before calling the next number.</span>
                    </button>
                  )}
                  {g.autoCall ? (
                    <>
                      {g.status === 'IN_PROGRESS'
                        ? <Button size="xl" className="h-20 w-full text-2xl" onClick={() => status('pause', 'Paused — auto-call stopped')} disabled={!!busy}><Pause /> Pause auto-call</Button>
                        : <Button size="xl" variant="success" className="h-20 w-full text-2xl" onClick={() => status('resume', 'Resumed — auto-call running')} disabled={!!busy}><Play /> Resume auto-call</Button>}
                      <p className="text-center text-sm text-white/65">
                        Auto-calling every {g.autoCallSeconds}s
                        {g.autoClaims ? ' · claims checked automatically' : ''}
                        {g.status === 'PAUSED' ? ' · paused' : ''}
                      </p>
                      <div className="grid grid-cols-2 gap-3">
                        <Button variant="navy" size="lg" onClick={callNext} disabled={g.status !== 'IN_PROGRESS' || !!busy || g.callsMade >= 75}>
                          {busy === 'call' ? <Loader2 className="animate-spin" /> : <Sparkles />} Call now
                        </Button>
                        <Button variant="navy" size="lg" onClick={() => run('repeat', () => api.post(`/api/host/games/${gameId}/repeat`), 'Repeated on all screens')} disabled={!s.current || !!busy}><Repeat2 /> Repeat</Button>
                      </div>
                    </>
                  ) : (
                    <>
                      <Button size="xl" className="h-20 w-full text-2xl" onClick={callNext} disabled={g.status !== 'IN_PROGRESS' || !!busy || g.callsMade >= 75}>
                        {busy === 'call' ? <Loader2 className="animate-spin" /> : <Sparkles />} Call next number
                      </Button>
                      <div className="grid grid-cols-2 gap-3">
                        <Button variant="navy" size="lg" onClick={() => run('repeat', () => api.post(`/api/host/games/${gameId}/repeat`), 'Repeated on all screens')} disabled={!s.current || !!busy}><Repeat2 /> Repeat</Button>
                        {g.status === 'IN_PROGRESS'
                          ? <Button variant="navy" size="lg" onClick={() => status('pause', 'Game paused')} disabled={!!busy}><Pause /> Pause</Button>
                          : <Button variant="success" size="lg" onClick={() => status('resume', 'Game resumed')} disabled={!!busy}><Play /> Resume</Button>}
                      </div>
                    </>
                  )}
                  <div className="rounded-2xl bg-white/5 p-3 text-white">
                    <div className="flex items-center justify-between gap-3">
                      <span>
                        <span className="block font-semibold">Auto-call</span>
                        <span className="text-sm text-white/60">Server calls numbers for you</span>
                      </span>
                      <Switch checked={!!g.autoCall} disabled={!!busy} onCheckedChange={(v) => settings({ autoCall: v })} />
                    </div>
                    {g.autoCall && (
                      <div className="mt-3 flex flex-wrap gap-2">
                        {([4, 6, 8, 12] as const).map((sec) => (
                          <Button key={sec} size="sm" variant={g.autoCallSeconds === sec ? 'default' : 'outline'} disabled={!!busy}
                            onClick={() => settings({ autoCallSeconds: sec })}>{sec}s</Button>
                        ))}
                      </div>
                    )}
                    <label className="mt-3 flex items-center justify-between gap-3 border-t border-white/10 pt-3">
                      <span>
                        <span className="block font-semibold">Auto-check claims</span>
                        <span className="text-sm text-white/60">Confirm valid wins, reject wrong ones</span>
                      </span>
                      <Switch checked={!!g.autoClaims} disabled={!!busy} onCheckedChange={(v) => settings({ autoClaims: v })} />
                    </label>
                  </div>
                  <div className="grid grid-cols-2 gap-3 pt-2">
                    <Button variant="outline" size="lg" onClick={() => setConfirm({ title: 'Finish the game?', body: 'No more numbers or claims will be accepted. Final results will be shown on every screen.', cta: 'Complete game', action: async () => { await status('complete', 'Game completed'); } })}><Flag /> Complete</Button>
                    <Button variant="ghost" size="lg" className="text-red-300 hover:bg-red-500/10 hover:text-red-200" onClick={() => setConfirm({ title: 'Cancel this game?', body: 'The game stops for everyone and cannot be restarted.', danger: true, cta: 'Cancel game', action: async () => { await status('cancel', 'Game cancelled'); } })}><Ban /> Cancel</Button>
                  </div>
                  {g.status === 'PAUSED' && <p className="rounded-xl bg-amber-400/15 p-3 text-center text-amber-100">Paused — players can still mark and claim. Resume to call numbers.</p>}
                  {g.autoClaims && <p className="rounded-xl bg-emerald-500/10 p-3 text-center text-emerald-100">Claims are checked by the server. You can still review them in Claims.</p>}
                  {allWon && <p className="rounded-xl bg-gold-500/15 p-3 text-center text-gold-100">All prizes have been won. You can complete the game.</p>}
                  {g.callsMade >= 75 && <p className="rounded-xl bg-white/10 p-3 text-center text-white/80">All 75 numbers have been called.</p>}
                </div>
              )}
              <div className="mt-6 flex items-center justify-between rounded-2xl bg-white/5 px-4 py-3 text-white">
                <span className="inline-flex items-center gap-2 text-lg"><Users className="text-gold-300" /> Participants</span>
                <span className="text-2xl font-bold tabular">{s.playerCount}<span className="text-base text-white/50">/{g.maxPlayers}</span></span>
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                {enabledPatterns.map((p) => (
                  <Badge key={p.code} variant={p.won ? 'successDark' : 'default'}>{p.won && <Trophy className="size-3.5" />}{p.name}{typeof p.maxWinners === 'number' ? ` · ${p.winnerCount ?? 0}/${p.maxWinners}` : ''}</Badge>
                ))}
              </div>
            </section>

            {/* Board */}
            <section className={cn('glass rounded-3xl p-4 sm:p-6', onTab('call'), finished && 'hidden xl:block')}>
              <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-display text-3xl font-semibold text-white">Number board</h2>
                <span className="rounded-full border border-gold-500/40 bg-gold-500/10 px-3 py-1 text-sm text-gold-300"><span className="num font-semibold">{s.called.length}</span> of 75 called</span>
              </div>
              <div className="krida-scroll overflow-x-auto"><NumberBoard called={calledSet} current={s.current?.number} /></div>
              <div className="mt-6">
                <div className="mb-2 text-sm uppercase tracking-[0.2em] text-white/55">Called history (latest first)</div>
                <div className="flex flex-wrap gap-2">
                  {[...s.called].reverse().map((c, i) => <MiniBall key={c.sequence} number={c.number} highlight={i === 0} className="size-12 text-base" />)}
                  {!s.called.length && <span className="text-white/50">Nothing called yet</span>}
                </div>
              </div>
            </section>

            {/* Claims & winners */}
            <section className={cn('space-y-6', onTab('claims'))}>
              <div className="glass rounded-3xl p-4 sm:p-5">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="font-display text-3xl font-semibold text-white">Claims to review</h2>
                  <Badge variant={pendingClaims.length ? 'warning' : 'default'}>{pendingClaims.length}</Badge>
                </div>
                <p className="mt-1 text-sm text-white/65">Players can claim any prize at any time. The server shows whether the official called numbers complete the prize, but you decide. A wrong claim locks that prize for that player only — it never blocks other players.</p>
                <div className="mt-4 space-y-4">
                  {ties.map((t) => (
                    <div key={t.code} className="rounded-2xl border-2 border-gold-400 bg-gold-500/15 p-4 animate-rise">
                      <div className="flex items-center gap-2 text-lg font-semibold text-gold-100"><Dices className="size-6" /> {t.count} players claimed {t.name} at the same time</div>
                      <p className="mt-1 text-sm text-white/75">There {t.places === 1 ? 'is only 1 place' : `are only ${t.places} places`} left. Press the button to pick {t.places === 1 ? 'the winner' : 'the winners'} at random. Everyone sees the animated draw on their phone and the TV.</p>
                      <Button size="lg" className="mt-3 w-full" disabled={!!busy} onClick={() => run(`draw-${t.code}`, () => api.post(`/api/host/games/${gameId}/draw`, { pattern: t.code }))}><Dices /> Start the random draw</Button>
                    </div>
                  ))}
                  {pendingClaims.length === 0 && <div className="rounded-2xl border border-dashed border-white/15 p-6 text-center text-white/55">No claims waiting</div>}
                  {pendingClaims.map((c) => (
                    <ClaimCard key={c.id} c={c} called={calledSet} busy={!!busy} tied={tiedIds.has(c.id)}
                      onConfirm={() => run(`confirm-${c.id}`, () => api.post(`/api/host/games/${gameId}/claims/${c.id}/confirm`), `${c.playerName} confirmed as ${c.patternName} winner`)}
                      onDismiss={() => { setAnnounce(false); setConfirm({
                        title: `Reject ${c.playerName}'s claim?`,
                        body: `This marks the ${c.patternName} claim as wrong. ${c.playerName} will be told and cannot claim ${c.patternName} again in this game.`,
                        announceOption: `Also tell everyone (all phones and the TV show that this ${c.patternName} claim was not correct and the prize is still open)`,
                        cta: 'Reject wrong claim', danger: true,
                        action: async (tell) => { await run(`dismiss-${c.id}`, () => api.post(`/api/host/games/${gameId}/claims/${c.id}/dismiss`, tell ? { announce: true } : {}), tell ? 'Rejected and announced to everyone' : 'Claim rejected'); },
                      }); }} />
                  ))}
                </div>
              </div>
              <div className="glass rounded-3xl p-4 sm:p-5">
                <h2 className="font-display text-3xl font-semibold text-white">Confirmed winners</h2>
                <div className="mt-3 space-y-2">
                  {s.winners.length === 0 && <div className="text-white/55">No winners yet</div>}
                  {s.winners.map((w) => (
                    <div key={w.id} className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-white/5 px-4 py-3">
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-lg font-semibold text-white">{w.playerName} <span className="text-white/50">· Ticket {String(w.ticketNumber).padStart(2, '0')}</span></div>
                        <div className="text-sm text-gold-300">{w.patternName} · on call {w.callsAtWin}{w.winningNumber ? ` (${w.winningNumber})` : ''}</div>
                      </div>
                      {running && <Button size="sm" variant="outline" onClick={() => run(`ann-${w.id}`, () => api.post(`/api/host/games/${gameId}/winners/${w.id}/announce`), 'Announced on all screens')}><Megaphone /> Announce</Button>}
                    </div>
                  ))}
                </div>
              </div>
            </section>
          </div>

        <section className={cn('glass rounded-3xl p-4 sm:p-5', onTab('players'))}>
          <h2 className="font-display text-2xl font-semibold text-white">Co-hosts</h2>
          <div className="mt-3">
            <CohostPanel gameId={gameId} kind="bingo" canManage={g.role !== 'cohost'} initial={s.cohosts ?? []} />
          </div>
        </section>

        {/* Lower tabs */}
        <section className={cn('glass rounded-3xl p-4 sm:p-5', onTab('players'))}>
          <div className="flex flex-wrap gap-2">
            {([['players', `Participants (${s.playerCount})`], ['history', `Called numbers (${s.called.length})`], ['remaining', `Remaining (${s.remaining.length})`], ['claims', `All claims (${s.claims.length})`]] as const).map(([k, label]) => (
              <Button key={k} variant={tab === k ? 'default' : 'ghost'} size="sm" onClick={() => setTab(k)}>{label}</Button>
            ))}
          </div>
          <div className="mt-4">
            {tab === 'players' && (
              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                {s.players.length === 0 && <div className="text-white/55">No one has joined yet.</div>}
                {s.players.map((p) => (
                  <div key={p.id} className="flex items-center gap-2 rounded-xl bg-white/5 py-1 pl-3 pr-1">
                    <span className={cn('size-2.5 shrink-0 rounded-full', p.online ? 'bg-emerald-400' : 'bg-white/25')} title={p.online ? 'Online' : 'Offline'} aria-label={p.online ? 'Online' : 'Offline'} role="img" />
                    <span className="w-9 shrink-0 text-sm text-white/55 tabular">#{String(p.ticketNumber).padStart(2, '0')}</span>
                    <div className="min-w-0 flex-1">
                      <div className="truncate leading-snug text-white" title={p.name}>{p.name}</div>
                      <div className="text-sm text-white/50 tabular">{p.marks} marked</div>
                    </div>
                  </div>
                ))}
              </div>
            )}
            {tab === 'history' && (
              <div className="grid gap-2 sm:grid-cols-3 lg:grid-cols-6">
                {s.called.length === 0 && <div className="text-white/55">Nothing called yet.</div>}
                {s.called.map((c) => (
                  <div key={c.sequence} className="flex items-center justify-between rounded-xl bg-white/5 px-3 py-2 text-white">
                    <span className="text-white/50 tabular">#{c.sequence}</span>
                    <span className="font-bold tabular">{c.letter} {c.number}</span>
                    <span className="text-sm text-white/50 tabular">{formatTime(c.calledAt)}</span>
                  </div>
                ))}
              </div>
            )}
            {tab === 'remaining' && (
              <div className="flex flex-wrap gap-2">
                {s.remaining.map((n) => <span key={n} className="grid size-11 place-items-center rounded-lg bg-white/5 font-semibold text-white/80 tabular">{n}</span>)}
              </div>
            )}
            {tab === 'claims' && (
              <div className="space-y-2">
                {s.claims.length === 0 && <div className="text-white/55">No claims yet.</div>}
                {s.claims.map((c) => (
                  <div key={c.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-white/5 px-4 py-2.5 text-white">
                    <span className="min-w-0 truncate font-semibold" title={c.playerName}>{c.playerName} <span className="text-white/45">#{String(c.ticketNumber).padStart(2, '0')}</span></span>
                    <span className="text-gold-300">{c.patternName}</span>
                    <span className="text-sm text-white/55">{c.detail?.message}</span>
                    <Badge variant={c.status === 'CONFIRMED' ? 'successDark' : c.status === 'PENDING' || c.status === 'VERIFIED' ? 'warning' : 'danger'}>{c.status === 'PENDING' || c.status === 'VERIFIED' ? (c.detail?.valid ? 'Awaiting review' : 'Awaiting review (not complete)') : c.status === 'REJECTED' ? 'Rejected – wrong claim' : c.status === 'DISMISSED' ? 'Closed – prize taken' : 'Confirmed'}</Badge>
                    <span className="text-sm text-white/50 tabular">{formatTime(c.createdAt)}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>
          </>
        )}
          </>
        )}
      </div>

      <Dialog open={!!confirm} onOpenChange={(o) => !o && setConfirm(null)}>
        <DialogContent>
          <DialogTitle>{confirm?.title}</DialogTitle>
          <DialogDescription>{confirm?.body}</DialogDescription>
          {confirm?.announceOption && (
            <label className="mt-4 flex cursor-pointer items-start gap-3 rounded-xl bg-sand p-3 text-base text-navy-900">
              <input type="checkbox" className="mt-1 size-5 shrink-0 accent-[#b42318]" checked={announce} onChange={(e) => setAnnounce(e.target.checked)} />
              <span><Megaphone className="mr-1 inline size-4" /> {confirm.announceOption}</span>
            </label>
          )}
          <div className="mt-6 flex flex-col-reverse gap-3 sm:flex-row sm:[&>button]:flex-1">
            <Button variant="light" size="lg" className="whitespace-normal h-auto min-h-12 min-w-0" onClick={() => setConfirm(null)}>Go back</Button>
            <Button variant={confirm?.danger ? 'destructive' : 'default'} size="lg" className="whitespace-normal h-auto min-h-12 min-w-0 text-center" onClick={async () => { const c = confirm; const tell = announce; setConfirm(null); await c?.action(tell); }}>{confirm?.announceOption && announce ? 'Reject and tell everyone' : confirm?.cta}</Button>
          </div>
        </DialogContent>
      </Dialog>

      <AnnounceBanner banner={banner} onClose={() => setBanner(null)} />
      <DrawOverlay draw={draw} onDone={() => setDraw(null)} />
    </main>
  );
}

export function ClaimCard({ c, onConfirm, onDismiss, busy, tied, called }: { called?: Set<number>; c: HostClaim; onConfirm: () => void; onDismiss: () => void; busy: boolean; tied?: boolean }) {
  return (
    <div className={cn('rounded-2xl border bg-white/[0.06] p-4 animate-rise', c.detail.valid ? 'border-gold-500/40' : 'border-red-400/50')}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="truncate text-xl font-semibold text-white" title={c.playerName}>{c.playerName}</div>
          <div className="text-sm text-white/60">Ticket {String(c.ticketNumber).padStart(2, '0')} · claimed on call {c.callsAtClaim} · {formatTime(c.createdAt)}</div>
        </div>
        <Badge variant="default">{c.patternName}</Badge>
      </div>
      {c.detail.valid ? (
        <div className="mt-3 flex items-center gap-2 rounded-xl bg-jade/20 px-3 py-2 text-emerald-200"><ShieldCheck className="size-5" /> Looks correct: {c.detail.message}</div>
      ) : (
        <div className="mt-3 flex items-start gap-2 rounded-xl bg-red-500/15 px-3 py-2 text-red-200"><XCircle className="mt-0.5 size-5 shrink-0" /> <span><b>WRONG</b> — not complete: {c.detail.message}.{c.detail.missingNumbers.length ? ` Still not called: ${c.detail.missingNumbers.join(', ')}.` : ''}</span></div>
      )}
      {(() => {
        const marks = new Set(c.marks ?? []);
        const notCalled = called ? [...marks].filter((n) => !called.has(n)).sort((x, y) => x - y) : [];
        const missing = new Set(c.detail.valid ? [] : c.detail.missingNumbers);
        return (
          <div className="mt-3">
            <div className="mb-1 text-sm font-semibold text-white/80">What {c.playerName} has filled in ({marks.size} {marks.size === 1 ? 'number' : 'numbers'})</div>
            <div className="max-w-[300px]">
              <Ticket grid={c.grid} marks={marks} highlight={missing} compact />
            </div>
            <div className="mt-1.5 space-y-0.5 text-sm text-white/65">
              <div>Dark squares are the ones they filled. {missing.size ? 'Green rings are numbers the prize still needs that have not been called.' : ''}</div>
              {notCalled.length > 0 && <div className="text-amber-200">Filled but not called yet: {notCalled.join(', ')}</div>}
            </div>
          </div>
        );
      })()}
      <div className="mt-4 space-y-2">
        <Button variant="success" size="lg" className="h-auto min-h-12 w-full whitespace-normal py-2" onClick={onConfirm} disabled={busy || !c.detail.valid || tied}>{tied ? <><Dices /> Tied: use the draw</> : <><CheckCircle2 /> Confirm & announce</>}</Button>
        <Button variant={c.detail.valid ? 'outline' : 'destructive'} className="h-auto min-h-11 w-full min-w-0 whitespace-normal px-3 py-2 text-base" onClick={onDismiss} disabled={busy} aria-label="Reject wrong claim"><XCircle /> Reject…</Button>
      </div>
    </div>
  );
}

function emitPatterns(patterns: HostState['patterns'], enabled: PatternCode[], limits: Record<PatternCode, number>) {
  return enabled.map((code) => ({ code, maxWinners: Math.max(1, limits[code] ?? patterns.find((p) => p.code === code)?.maxWinners ?? 1) }));
}

function LobbyPanel({ s, busy, onPlayAlong, onToggleJoin, onLimit, onPatterns, onUnique, onAuto, onStart }: {
  s: HostState; busy: string | null; onPlayAlong: () => void;
  onToggleJoin: (v: boolean) => void; onLimit: (n: number) => void;
  onPatterns: (p: { code: PatternCode; maxWinners: number }[]) => void; onUnique: (v: boolean) => void;
  onAuto: (body: object) => void; onStart: () => void;
}) {
  const [limit, setLimit] = useState(s.game.maxPlayers);
  const [limits, setLimits] = useState<Record<PatternCode, number>>(() =>
    Object.fromEntries(s.patterns.map((p) => [p.code, p.maxWinners ?? 1])) as Record<PatternCode, number>);
  const enabled = s.patterns.filter((p) => p.enabled).map((p) => p.code);
  return (
    <div className="grid w-full grid-cols-1 gap-4 sm:gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
      <section className="glass min-w-0 w-full rounded-3xl p-3 sm:p-6">
        <h2 className="font-display text-2xl font-semibold text-white sm:text-3xl">Players join here</h2>
        <div className="mt-4 flex w-full flex-col items-center gap-4 sm:mt-5 sm:flex-row sm:gap-6">
          <div className="w-full max-w-[20rem] rounded-2xl bg-white p-3 shadow-xl sm:max-w-[18rem]"><img src={apiUrl(`/api/host/games/${s.game.id}/qr.svg`)} alt="QR code to join the game" className="aspect-square w-full" /></div>
          <div className="min-w-0 w-full text-center sm:text-left">
            <div className="text-sm uppercase tracking-[0.3em] text-gold-300">Game PIN</div>
            <div className="num max-w-full whitespace-nowrap text-5xl font-bold tracking-wider text-white sm:text-6xl sm:tracking-[0.08em] md:text-7xl">{s.pin}</div>
            <button className="mt-2 inline-flex min-h-11 max-w-full items-center gap-1.5 text-left text-sm text-white/65 hover:text-gold-300" title={s.joinUrl} onClick={() => { void navigator.clipboard?.writeText(s.joinUrl); toast.success('Join link copied'); }}>
              <Copy className="size-4 shrink-0" /><span className="min-w-0 truncate">{s.joinUrl}</span>
            </button>
            <p className="mt-3 text-white/70">Open the <b>TV display</b> (top right) on the projector so everyone can scan.</p>
          </div>
        </div>
        <div className="mt-5 grid w-full gap-3 sm:mt-6 sm:grid-cols-2 sm:gap-4">
          <label className="flex items-center justify-between gap-3 rounded-2xl bg-white/5 p-4 text-white">
            <span><span className="block text-lg font-semibold">Joining open</span><span className="text-sm text-white/60">{s.game.joiningOpen ? 'New players can join' : 'Nobody new can join'}</span></span>
            <Switch checked={s.game.joiningOpen} onCheckedChange={onToggleJoin} disabled={!!busy} />
          </label>
          <div className="rounded-2xl bg-white/5 p-4 text-white">
            <span className="block text-lg font-semibold">Participant limit</span>
            <div className="mt-2 flex gap-2">
              <Input type="number" min={2} max={200} value={limit} aria-label="Participant limit" onChange={(e) => setLimit(Number(e.target.value))} className="h-11 w-24 text-base" />
              <Button size="sm" variant="outline" className="h-11" disabled={limit === s.game.maxPlayers || !!busy} onClick={() => onLimit(limit)}>Save</Button>
            </div>
          </div>
        </div>
        <div className="mt-4 rounded-2xl bg-white/5 p-4">
          <div className="text-lg font-semibold text-white">Winning patterns</div>
          <div className="mt-3 grid gap-2">
            {s.patterns.map((p) => (
              <label key={p.code} className="flex items-center justify-between gap-3 rounded-xl bg-white/5 px-3 py-2.5 text-white">
                <span className="min-w-0 flex-1"><span className="block font-semibold">{p.name}</span><span className="text-sm text-white/60">{PATTERN_META[p.code].description}</span></span>
                {p.enabled && (
                  <div className="shrink-0 text-right" onClick={(e) => e.preventDefault()}>
                    <div className="text-xs uppercase tracking-wide text-white/55">Winners</div>
                    <Input type="number" min={1} max={100} aria-label={`Number of ${p.name} winners`} className="mt-1 h-11 w-16 text-center" value={limits[p.code] ?? 1}
                      disabled={!!busy}
                      onChange={(e) => {
                        const n = Math.max(1, Number(e.target.value) || 1);
                        const nextLimits = { ...limits, [p.code]: n };
                        setLimits(nextLimits);
                        onPatterns(emitPatterns(s.patterns, enabled, nextLimits));
                      }} />
                  </div>
                )}
                <Switch checked={p.enabled} disabled={!!busy} onCheckedChange={(v) => {
                  const next = v ? [...enabled, p.code] : enabled.filter((c) => c !== p.code);
                  if (!next.length) { toast.error('Keep at least one pattern'); return; }
                  onPatterns(emitPatterns(s.patterns, next, limits));
                }} />
              </label>
            ))}
          </div>
          <label className="mt-3 flex items-start justify-between gap-4 rounded-xl bg-white/5 px-3 py-3 text-white">
            <span>
              <span className="block font-semibold">Unique winners only</span>
              <span className="text-sm text-white/60">When on, each player can win only one prize. When off, the same person can win more than one type, like One Line and Full House.</span>
            </span>
            <Switch checked={!!s.game.uniqueWinners} disabled={!!busy} onCheckedChange={onUnique} className="mt-1" />
          </label>
          <div className="mt-3 rounded-xl bg-white/5 px-3 py-3 text-white">
            <div className="font-semibold">Hands-free (play along)</div>
            <p className="mt-1 text-sm text-white/60">Let the server call numbers and check claims so you can play on your phone too. Pause anytime.</p>
            <label className="mt-3 flex items-center justify-between gap-3">
              <span className="text-sm">Auto-call numbers</span>
              <Switch checked={!!s.game.autoCall} disabled={!!busy} onCheckedChange={(v) => onAuto({ autoCall: v })} />
            </label>
            {s.game.autoCall && (
              <div className="mt-2 flex flex-wrap gap-2">
                {([4, 6, 8, 12] as const).map((sec) => (
                  <Button key={sec} size="sm" variant={s.game.autoCallSeconds === sec ? 'default' : 'outline'} disabled={!!busy}
                    onClick={() => onAuto({ autoCallSeconds: sec })}>{sec}s</Button>
                ))}
              </div>
            )}
            <label className="mt-3 flex items-center justify-between gap-3 border-t border-white/10 pt-3">
              <span className="text-sm">Auto-check claims</span>
              <Switch checked={!!s.game.autoClaims} disabled={!!busy} onCheckedChange={(v) => onAuto({ autoClaims: v })} />
            </label>
          </div>
        </div>
      </section>
      <section className="glass flex min-w-0 w-full flex-col rounded-3xl p-3 sm:p-6">
        <div className="flex items-end justify-between gap-2">
          <h2 className="font-display text-2xl font-semibold text-white sm:text-3xl">Lobby</h2>
          <div className="text-right text-white"><span className="text-5xl font-bold tabular">{s.playerCount}</span><span className="text-xl text-white/50">/{s.game.maxPlayers}</span><div className="text-sm text-white/60">players joined</div></div>
        </div>
        <div className="mt-4 grid flex-1 content-start gap-2 sm:grid-cols-2">
          {s.players.length === 0 && <div className="rounded-2xl border border-dashed border-white/15 p-8 text-center text-white/55 sm:col-span-2">Waiting for players to scan the QR code…</div>}
          {s.players.map((p) => (
            <div key={p.id} className="flex items-center gap-3 rounded-xl bg-white/5 px-3 py-2.5 text-white animate-rise">
              <span className={cn('size-2.5 shrink-0 rounded-full', p.online ? 'bg-emerald-400' : 'bg-white/25')} role="img" aria-label={p.online ? 'Online' : 'Offline'} />
              <span className="text-sm text-white/50 tabular">#{String(p.ticketNumber).padStart(2, '0')}</span>
              <span className="min-w-0 truncate leading-snug" title={p.name}>{p.name}{p.isHost ? ' · you' : ''}</span>
            </div>
          ))}
        </div>
        {s.playAlong ? (
          <div className="mt-6 rounded-2xl border border-emerald-400/30 bg-emerald-500/10 p-4 text-emerald-50">
            <div className="font-semibold">You’re playing too</div>
            <p className="mt-1 text-sm text-emerald-100/80">
              Ticket No. {String(s.playAlong.ticketNumber).padStart(2, '0')} · {s.playAlong.name}. After you start, this tab shows your ticket.
            </p>
          </div>
        ) : (
          <Button type="button" size="lg" variant="outline" className="mt-6 h-14 w-full border-white/25 bg-white/5 text-white hover:bg-white/10" disabled={!!busy || !s.game.joiningOpen} onClick={onPlayAlong}>
            <TicketIcon /> I play too
          </Button>
        )}
        <Button size="xl" className="mt-3 h-20 w-full text-2xl" onClick={onStart} disabled={!!busy || s.playerCount < 1}><Play /> Start game</Button>
        {s.playerCount < 1 && <p className="mt-2 text-center text-white/55">At least one player must join first (you can tap “I play too”).</p>}
      </section>
    </div>
  );
}
