import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  BookOpen, ChevronLeft, Download, ChevronRight, Copy, Crown, Eye, EyeOff, History, Loader2, Moon, Pause, Play, Power, RefreshCw, RotateCcw,
  Bot, ExternalLink, Settings2, Skull, Smartphone, UserMinus, Undo2, Vote, Wifi, WifiOff, Zap,
} from 'lucide-react';
import { toast } from 'sonner';
import { api, ApiError, apiUrl } from '@/lib/api';
import { useLive } from '@/hooks/useLive';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { AppBar, StatusPill } from '@/components/layout/AppBar';
import { CohostPanel } from '@/components/host/CohostPanel';
import { GameRulesDialog } from '@/components/game/GameRules';
import { ConnectionPill } from '@/components/game/ConnectionPill';
import { useHostGuard } from '@/pages/HostHome';
import { Countdown, FinalResults, NightBackdrop, PlayerPicker, RoleBadge, StatusDot } from './components';
import { ConfigForm, validateConfig } from './ConfigForm';
import { MAFIA_EVENTS, PHASE_LABEL, type GodState, type MafiaConfig, type MafiaResults, type StoryEntry } from './types';

type Run = (path: string, body?: unknown, ok?: string) => Promise<boolean>;
const errMsg = (e: unknown) => (e instanceof ApiError ? e.message : 'Something went wrong');

export default function MafiaGodPage() {
  const admin = useHostGuard();
  const [qs] = useSearchParams();
  const id = useParams().id ?? qs.get('id') ?? undefined; // /host/mafia/game?id=… or /host/mafia/:id
  const gameId = Number(id);
  const nav = useNavigate();
  const live = useLive<GodState>({
    fetcher: () => api.get<GodState>(`/api/mafia/host/games/${gameId}`),
    auth: admin ? { role: 'mafia-god', gameId } : null,
    events: MAFIA_EVENTS,
    pollMs: 10000,
  });
  const [busy, setBusy] = useState(false);
  const [secrets, setSecrets] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [rulesOpen, setRulesOpen] = useState(false);
  const [confirmEnd, setConfirmEnd] = useState(false);
  const [phone, setPhone] = useState<{ id: number; name: string } | null>(null);
  const s = live.data;

  const run: Run = useCallback(async (path, body, ok) => {
    setBusy(true);
    try { await api.post(`/api/mafia/host/games/${gameId}${path}`, body ?? {}); if (ok) toast.success(ok); await live.refresh(); return true; }
    catch (e) { toast.error(errMsg(e)); await live.refresh(); return false; }
    finally { setBusy(false); }
  }, [gameId, live]);

  useEffect(() => { if (live.error?.status === 404) { toast.error('Game not found'); nav('/host/mafia'); } }, [live.error, nav]);
  if (!admin || !s) return <main className="grid min-h-dvh place-items-center bg-black"><Loader2 className="size-8 animate-spin text-gold-400" /></main>;

  const g = s.game;
  const inProgress = g.status === 'IN_PROGRESS';
  const offline = g.phoneActions === false;
  // In-person host needs roles visible; phone-driven play keeps the secrets toggle.
  const showSecrets = offline ? true : secrets;
  return (
    <main className="relative min-h-dvh text-white">
      <NightBackdrop day={g.phase === 'DAY' || g.phase === 'VOTING' || g.phase === 'VOTE_RESULT'} />
      <AppBar
        tone="mafia" back="/host/mafia" backLabel="All Mafia games" title={g.title}
        status={<><StatusPill tone={g.paused ? 'red' : g.status === 'ENDED' ? 'muted' : 'gold'}>{g.paused ? 'Paused' : PHASE_LABEL[g.phase]}</StatusPill>
          <span className="min-w-0 truncate text-white/60">
            <span className="hidden sm:inline">{offline ? 'Host script' : 'God mode'}{g.night > 0 && ` · Night ${g.night}`}{g.day > 0 && ` · Day ${g.day}`}</span>
            <span className="sm:hidden">{[g.night > 0 ? `Night ${g.night}` : null, g.day > 0 ? `Day ${g.day}` : null].filter(Boolean).join(' · ') || (offline ? 'Host' : 'God')}</span>
          </span></>}
        live={<ConnectionPill connected={live.connected} />}
        actions={[
          ...(inProgress ? [g.paused
            ? { key: 'resume', label: 'Resume', icon: <Play />, variant: 'success' as const, disabled: busy, mobile: 'bar' as const, onClick: () => void run('/resume', {}, 'Resumed') }
            : { key: 'pause', label: 'Pause', icon: <Pause />, disabled: busy, mobile: 'bar' as const, onClick: () => void run('/pause', {}, 'Paused') }] : []),
          ...(!offline ? [{ key: 'secrets', label: secrets ? 'Hide secrets' : 'Show secrets', icon: secrets ? <EyeOff /> : <Eye />, variant: (secrets ? 'destructive' : 'navy') as 'destructive' | 'navy', mobile: 'bar' as const, onClick: () => setSecrets((v) => !v) }] : []),
          ...(g.phase !== 'ENDED' ? [{ key: 'history', label: 'History', icon: <History />, onClick: () => setShowHistory((v) => !v) }] : []),
          { key: 'rules', label: 'Rules', icon: <BookOpen />, onClick: () => setRulesOpen(true) },
          ...(g.status !== 'ENDED' ? [{ key: 'end', label: 'End game', icon: <Power />, variant: 'destructive' as const, onClick: () => setConfirmEnd(true) }] : []),
        ]}
      />
      <div className={cn(
        'mx-auto grid w-full gap-4 px-3 py-3 sm:gap-5 sm:px-5 sm:py-5 lg:px-8 [&>*]:min-w-0',
        g.phase === 'ENDED' || g.phase === 'LOBBY'
          ? 'max-w-3xl grid-cols-1 sm:max-w-5xl md:max-w-6xl lg:max-w-7xl'
          : offline
            ? 'max-w-5xl grid-cols-1 md:max-w-6xl lg:max-w-7xl lg:grid-cols-[minmax(0,1fr)_300px]'
            : 'max-w-7xl grid-cols-1 lg:grid-cols-[minmax(0,1fr)_420px]',
      )}>
        <div className="min-w-0 space-y-5">
          {!offline && inProgress && s.players.some((p) => p.practice) && <PracticeBar s={s} refresh={live.refresh} />}
          {g.phase === 'LOBBY' && <LobbyPanel s={s} run={run} busy={busy} refresh={live.refresh} onOpenPhone={setPhone} />}
          {g.phase === 'ROLES' && <RolesPanel s={s} run={run} busy={busy} />}
          {g.phase === 'NIGHT' && <NightPanel s={s} run={run} busy={busy} secrets={showSecrets} offline={offline} />}
          {(g.phase === 'DAY' || g.phase === 'VOTING' || g.phase === 'VOTE_RESULT') && <DayPanel s={s} run={run} busy={busy} secrets={showSecrets} />}
          {g.phase === 'ENDED' && <EndedPanel s={s} run={run} busy={busy} />}
          {!offline && g.status === 'IN_PROGRESS' && <WhatHappened story={s.story} secrets={showSecrets} onShow={() => setSecrets(true)} />}
          {showHistory && g.phase !== 'ENDED' && <HistoryPanel story={s.story} />}
        </div>
        {g.phase !== 'LOBBY' && g.phase !== 'ENDED' && <PlayersPanel s={s} run={run} busy={busy} secrets={showSecrets} offline={offline} onOpenPhone={setPhone} />}
      </div>
      <GameRulesDialog open={rulesOpen} onClose={() => setRulesOpen(false)} game="mafia" />
      <PracticePhoneDialog gameId={gameId} player={phone} onClose={() => setPhone(null)} />
      <ReasonDialog open={confirmEnd} onClose={() => setConfirmEnd(false)} title="End the game now?" optional
        description="The game will end immediately for everyone with no winner. You can then reveal all roles." confirm="Yes, end the game" danger
        onConfirm={async (reason) => { if (await run('/end', { confirm: true, reason }, 'Game ended')) setConfirmEnd(false); }} />
    </main>
  );
}

/* ---------------------------------------------- dialogs ---------------------------------------------- */
function ReasonDialog({ open, onClose, title, description, confirm, onConfirm, danger, optional, children, disabled }: {
  open: boolean; onClose: () => void; title: string; description?: string; confirm: string; onConfirm: (reason: string) => void | Promise<void>; danger?: boolean; optional?: boolean; children?: React.ReactNode; disabled?: boolean;
}) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) setReason(''); }, [open]);
  const ok = optional || reason.trim().length >= 2;
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogTitle>{title}</DialogTitle>
        {description && <DialogDescription>{description}</DialogDescription>}
        {children}
        <label className="mt-3 block text-sm font-semibold text-navy-900">Reason {optional ? '(optional)' : '(required, saved in the history)'}</label>
        <textarea value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} rows={2} className="mt-1 w-full rounded-xl border border-border p-3 text-base text-navy-900" placeholder="e.g. Player left the party" />
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="light" onClick={onClose}>Cancel</Button>
          <Button variant={danger ? 'destructive' : 'default'} disabled={!ok || busy || disabled} onClick={async () => { setBusy(true); try { await onConfirm(reason.trim()); } finally { setBusy(false); } }}>{busy && <Loader2 className="animate-spin" />}{confirm}</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/* ---------------------------------------------- lobby ---------------------------------------------- */
function LobbyPanel({ s, run, busy, refresh, onOpenPhone }: { s: GodState; run: Run; busy: boolean; refresh: () => Promise<void>; onOpenPhone: (p: { id: number; name: string }) => void }) {
  const g = s.game;
  const [editing, setEditing] = useState(false);
  const [cfg, setCfg] = useState<MafiaConfig>(s.config);
  const joined = g.joinedCount, total = s.config.totalPlayers;
  async function patch(body: Partial<MafiaConfig>) {
    try { await api.patch(`/api/mafia/host/games/${g.id}/settings`, body); await refresh(); return true; } catch (e) { toast.error(errMsg(e)); return false; }
  }
  const copy = (t: string) => { void navigator.clipboard?.writeText(t); toast.success('Copied'); };
  return (
    <>
      <section className="glass grid min-w-0 gap-5 rounded-3xl p-5 md:grid-cols-[240px_1fr] [&>*]:min-w-0">
        <img src={apiUrl(`/api/mafia/host/games/${g.id}/qr.svg`)} alt="QR code to join" className="mx-auto w-full max-w-[16rem] rounded-2xl bg-white p-2 sm:max-w-[18rem] md:max-w-xs" />
        <div className="min-w-0">
          <div className="text-sm uppercase tracking-[0.2em] text-white/60">Game PIN</div>
          <div className="num max-w-full whitespace-nowrap text-4xl font-bold tracking-wider text-gold-300 sm:text-5xl sm:tracking-[0.08em] md:text-6xl">{s.pin}</div>
          <button className="mt-1 flex min-h-11 max-w-full items-center gap-2 text-left text-sm text-white/70 hover:text-gold-300" onClick={() => copy(s.joinUrl)} title={s.joinUrl}><Copy className="size-4 shrink-0" /><span className="min-w-0 truncate">{s.joinUrl}</span></button>
          <div className="mt-5 text-3xl font-semibold">{joined} <span className="text-white/50">of {total} joined</span></div>
          <div className="mt-2 h-3 rounded-full bg-white/10"><div className="h-3 rounded-full bg-gold-400 transition-all" style={{ width: `${Math.min(100, (joined / total) * 100)}%` }} /></div>
          <p className="mt-3 text-base text-white/70">{s.distribution.MAFIA} Mafia · {s.distribution.DOCTOR} Doctor · {s.distribution.DETECTIVE} Detective · {s.distribution.CITIZEN} Citizens</p>
          <div className="mt-4 flex flex-wrap gap-2">
            <Button size="xl" disabled={busy || joined !== total} onClick={() => void run('/start', {}, 'Roles assigned!')}><Crown /> Start game</Button>
            {joined !== total && joined >= 6 && <Button variant="outline" size="lg" disabled={busy} onClick={() => void patch({ totalPlayers: joined })}>Set total to {joined}</Button>}
            <Button variant="navy" size="lg" onClick={() => { setCfg(s.config); setEditing(true); }}><Settings2 /> Settings</Button>
          </div>
          {joined !== total && <p className="mt-2 text-sm text-white/55">The game starts when exactly {total} players have joined.{joined >= 6 ? ` Or set the total to ${joined}.` : ''}</p>}
          <div className="mt-4 flex items-center gap-3 text-sm"><Switch checked={g.joiningOpen} onCheckedChange={(v) => void patch({ joiningOpen: v } as any)} /> Joining open</div>
        </div>
      </section>
      <PracticeCard s={s} refresh={refresh} />
      <section className="glass rounded-3xl p-5">
        <h2 className="font-display text-2xl font-semibold">Co-hosts</h2>
        <div className="mt-3"><CohostPanel gameId={g.id} kind="mafia" canManage={g.role !== 'cohost'} initial={s.cohosts ?? []} /></div>
      </section>
      <section className="glass rounded-3xl p-5">
        <h2 className="font-display text-2xl font-semibold">Players in the lobby</h2>
        {s.players.length === 0 ? <p className="mt-2 text-white/60">Nobody yet. Ask everyone to scan the QR code.</p> : (
          <ul className="mt-3 grid gap-2 sm:grid-cols-2">
            {s.players.map((p) => (
              <li key={p.id} className="flex items-center gap-1 rounded-xl bg-white/5 py-1 pl-3 pr-1">
                {p.online ? <Wifi className="size-4 shrink-0 text-emerald-400" /> : <WifiOff className="size-4 shrink-0 text-white/30" />}
                <div className="min-w-0 flex-1">
                  <div className="truncate text-lg leading-snug" title={p.name}>{p.name}</div>
                  {p.practice && <div className="mt-0.5"><PracticeBadge /></div>}
                </div>
                <div className="flex shrink-0 items-center">
                  {p.practice && <Button variant="ghost" size="icon" className="size-11 shrink-0" aria-label={`Open ${p.name}'s phone`} title="Open this player's phone" onClick={() => onOpenPhone({ id: p.id, name: p.name })}><Smartphone /></Button>}
                  <Button variant="ghost" size="icon" className="size-11 shrink-0" aria-label={`Remove ${p.name}`} title="Remove from lobby" disabled={busy} onClick={() => { if (confirm(`Remove ${p.name} from the lobby?`)) void api.delete(`/api/mafia/host/games/${g.id}/players/${p.id}`).then(refresh).catch((e) => toast.error(errMsg(e))); }}><UserMinus /></Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
      <Dialog open={editing} onOpenChange={setEditing}>
        <DialogContent className="max-w-lg bg-navy-950 text-white" bodyClassName="pt-7">
          <DialogTitle className="mb-5 text-white">Game settings</DialogTitle>
          <ConfigForm value={cfg} onChange={setCfg} minTotal={joined} />
          <div className="mt-4 flex justify-end gap-2"><Button variant="ghost" onClick={() => setEditing(false)}>Cancel</Button>
            <Button disabled={validateConfig(cfg).length > 0} onClick={async () => { if (await patch(cfg)) setEditing(false); }}>Save</Button></div>
        </DialogContent>
      </Dialog>
    </>
  );
}

/* ---------------------------------------------- roles ---------------------------------------------- */
function RolesPanel({ s, run, busy }: { s: GodState; run: Run; busy: boolean }) {
  const seen = s.players.filter((p) => p.roleSeen).length;
  const offline = s.game.phoneActions === false;
  return (
    <section className="glass rounded-3xl p-6 text-center sm:p-8">
      <Moon className="mx-auto size-12 text-gold-300" />
      <h1 className="mt-3 font-display text-4xl font-semibold">Everyone looks at their phone</h1>
      <p className="mx-auto mt-3 max-w-xl text-xl text-white/75">
        Say: “Look at your role privately — then put the phone face-down. Do not show anyone!”
      </p>
      <div className="mt-6 text-3xl font-semibold">{seen} <span className="text-white/50">of {s.players.length} ready</span></div>
      <div className="mx-auto mt-3 h-2 max-w-xs overflow-hidden rounded-full bg-white/10">
        <div className="h-full rounded-full bg-gold-400 transition-all" style={{ width: `${s.players.length ? (seen / s.players.length) * 100 : 0}%` }} />
      </div>
      <Button size="xl" className="mt-8 min-h-14 px-10 text-xl" disabled={busy} onClick={() => void run('/night', {}, 'Night 1 begins')}>
        <Moon /> Begin night 1
      </Button>
      <p className="mt-3 text-sm text-white/55">
        {offline
          ? 'You will read the night script out loud from this screen. Roles are assigned at random.'
          : seen < s.players.length ? 'You can start anyway; players who have not looked will see their role first.' : 'Roles are assigned at random.'}
      </p>
    </section>
  );
}

/* ---------------------------------------------- night ---------------------------------------------- */
function NightPanel({ s, run, busy, secrets, offline = false }: { s: GodState; run: Run; busy: boolean; secrets: boolean; offline?: boolean }) {
  const step = s.step!;
  const g = s.game;
  const [override, setOverride] = useState<null | { role: 'MAFIA' | 'DOCTOR' | 'DETECTIVE'; leadingId: number | null; message: string; offline?: boolean }>(null);
  const [mode, setMode] = useState<'SKIP' | 'USE_LEADING' | 'CHOOSE'>('SKIP');
  const [choose, setChoose] = useState<number | null>(null);
  const [reset, setReset] = useState<null | 'MAFIA' | 'DOCTOR' | 'DETECTIVE'>(null);
  const expected = { expectedNight: g.night, expectedIndex: g.instructionIndex };

  async function next() {
    try {
      await api.post(`/api/mafia/host/games/${g.id}/next`, expected);
    } catch (e) {
      if (e instanceof ApiError && e.code === 'ACTION_PENDING') {
        const d = e.details as { role: 'MAFIA' | 'DOCTOR' | 'DETECTIVE'; leadingId: number | null; offline?: boolean };
        // In-person: host records the table's choice (default to picking a target).
        setMode(d.offline || d.role !== 'MAFIA' ? 'CHOOSE' : (d.leadingId ? 'USE_LEADING' : 'SKIP'));
        setChoose(null);
        setOverride({ role: d.role, leadingId: d.leadingId ?? null, message: e.message, offline: !!d.offline });
      } else toast.error(errMsg(e));
    }
  }
  const announce = step.key === 'ANNOUNCE';
  const roleNames = { MAFIA: 'Mafia', DOCTOR: 'Doctor', DETECTIVE: 'Detective' } as const;
  const a = s.actions;
  const leadingName = override?.leadingId ? s.players.find((p) => p.id === override.leadingId)?.name : null;
  const choiceSummary = offline && a ? (
    <div className="mt-4 flex flex-wrap gap-2 text-sm">
      {(['MAFIA', 'DOCTOR', 'DETECTIVE'] as const).map((r) => {
        const st = a[r].status;
        if (st === 'NOT_NEEDED' || st === 'WAITING') return null;
        const detail = r === 'MAFIA'
          ? (a.MAFIA.decided ?? a.MAFIA.targetName ?? (st === 'SKIPPED' ? 'nobody' : '…'))
          : r === 'DOCTOR'
            ? (a.DOCTOR.targets[0]?.target ?? (st === 'SKIPPED' ? 'nobody' : '…'))
            : (a.DETECTIVE.results[0] ? `${a.DETECTIVE.results[0].target} → ${a.DETECTIVE.results[0].result === 'MAFIA' ? 'Mafia' : 'not Mafia'}` : (st === 'SKIPPED' ? 'skipped' : '…'));
        return (
          <span key={r} className={cn('rounded-full px-3 py-1', r === 'MAFIA' ? 'bg-red-600/20 text-red-200' : r === 'DOCTOR' ? 'bg-emerald-500/15 text-emerald-200' : 'bg-sky-500/15 text-sky-200')}>
            {roleNames[r]}: {detail}
          </span>
        );
      })}
    </div>
  ) : null;

  return (
    <>
      <section className={cn('rounded-3xl border-2 p-5 shadow-2xl sm:p-8', step.awake === 'MAFIA' ? 'border-red-500/50 bg-red-950/40' : 'border-gold-500/40 bg-navy-950/80')}>
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-sm uppercase tracking-[0.2em] text-white/55">
          <span>Night {g.night}</span>
          <span>{step.progress.position} / {step.progress.total}</span>
        </div>
        <p className={cn('mafia-reveal mt-4 font-display font-semibold leading-[1.15]', announce ? 'text-3xl sm:text-5xl' : 'text-4xl sm:text-6xl')} key={`${g.narrationSeq}-${step.index}`}>
          “{announce ? (s.night?.announcement ?? s.lastAnnouncement) : step.narration}”
        </p>
        {offline && step.action && (
          <p className="mt-4 text-lg text-white/70">Ask them quietly (others keep their eyes closed), then tap Next to record the choice.</p>
        )}
        {g.paused && <p className="mt-4 rounded-xl bg-amber-500/20 p-3 text-lg text-amber-200">Paused. Press Resume to continue.</p>}
        {choiceSummary}
        <div className={cn('mt-8 grid gap-3', offline ? 'grid-cols-1 sm:grid-cols-[1fr_2fr]' : 'grid-cols-2 sm:grid-cols-[1fr_1fr_2fr]')}>
          {!offline && (
            <>
              <Button variant="navy" size="xl" className="order-2 h-auto min-h-14 sm:order-none" disabled={busy || g.paused || step.progress.position <= 1} onClick={() => void run('/previous', expected)}><ChevronLeft /> Previous</Button>
              <Button variant="navy" size="xl" className="order-3 h-auto min-h-14 sm:order-none" disabled={busy} onClick={() => void run('/repeat')}><RotateCcw /> Repeat</Button>
            </>
          )}
          {offline && (
            <Button variant="navy" size="xl" className="h-auto min-h-14" disabled={busy || g.paused || step.progress.position <= 1} onClick={() => void run('/previous', expected)}><ChevronLeft /> Back</Button>
          )}
          <Button size="xl" className={cn('h-auto min-h-14 text-2xl', !offline && 'order-1 col-span-2 sm:order-none sm:col-span-1')} disabled={busy || g.paused} onClick={() => void next()}>
            {announce ? 'Start the day' : step.index === 10 ? 'Reveal the night' : 'Next'} <ChevronRight />
          </Button>
        </div>
        <div className="mt-6 flex justify-center gap-1.5" aria-label="Night progress">
          {s.plan.filter((p) => !p.skipped).map((p) => (
            <span key={p.index} title={p.title} className={cn('size-2.5 rounded-full', p.index === step.index ? 'bg-gold-400' : p.done ? 'bg-white/40' : 'bg-white/15')} />
          ))}
        </div>
      </section>
      {!offline && a && (
        <section className="grid gap-3 sm:grid-cols-3">
          {(['MAFIA', 'DOCTOR', 'DETECTIVE'] as const).map((r) => {
            const st = a[r].status;
            return (
              <div key={r} className={cn('glass rounded-2xl p-4', step.role === r && 'ring-2 ring-gold-400')}>
                <div className="text-sm uppercase tracking-[0.2em] text-white/60">{roleNames[r]}</div>
                <div className="mt-1 text-lg"><StatusDot status={st} /></div>
                {r === 'MAFIA' && st !== 'NOT_NEEDED' && <div className="mt-1 text-sm text-white/60">{a.MAFIA.votes}/{a.MAFIA.needed} matching votes</div>}
                {secrets && st !== 'NOT_NEEDED' && <ActionDetails role={r} a={a} />}
                {!secrets && st !== 'NOT_NEEDED' && st !== 'WAITING' && <div className="mt-2 text-xs text-white/40">Turn on “Show secrets” to see who chose whom.</div>}
                {!s.night?.resolved && st !== 'NOT_NEEDED' && st !== 'WAITING' && (
                  <button className="-ml-2 mt-1 inline-flex min-h-11 items-center gap-1.5 rounded-lg px-2 text-sm text-white/60 underline hover:bg-white/10 hover:text-white" onClick={() => setReset(r)}><RefreshCw className="size-4" /> Reset</button>
                )}
              </div>
            );
          })}
        </section>
      )}
      <ReasonDialog open={!!override} onClose={() => setOverride(null)}
        title={override ? (override.offline ? `Record the ${roleNames[override.role]}'s choice` : `${roleNames[override.role]} not finished`) : ''}
        description={override?.offline
          ? `${override.message} Ask them quietly (eyes closed for others), then pick the result below.`
          : `${override?.message ?? ''} Continuing without their action is an override and is saved in the history.`}
        confirm={override?.offline ? 'Save and continue' : 'Continue with override'}
        optional={!!override?.offline}
        disabled={mode === 'CHOOSE' && !choose}
        onConfirm={async (reason) => {
          if (!override) return;
          try {
            await api.post(`/api/mafia/host/games/${g.id}/next`, {
              ...expected,
              override: {
                role: override.role,
                mode: override.role === 'MAFIA' ? mode : mode,
                targetId: mode === 'CHOOSE' ? choose ?? undefined : undefined,
                reason: reason || (override.offline ? 'In-person play — host recorded the choice' : reason),
              },
            });
            toast.success(override.offline ? 'Choice saved' : 'Override saved'); setOverride(null);
          } catch (e) { toast.error(errMsg(e)); }
        }}>
        {override && (
          <div className="mt-3 space-y-2 text-navy-900">
            {override.role === 'MAFIA' && (
              <>
                <label className="flex items-center gap-2"><input type="radio" checked={mode === 'SKIP'} onChange={() => setMode('SKIP')} /> Nobody is attacked tonight</label>
                {override.leadingId && !override.offline && <label className="flex items-center gap-2"><input type="radio" checked={mode === 'USE_LEADING'} onChange={() => setMode('USE_LEADING')} /> Use the leading choice ({leadingName})</label>}
                <label className="flex items-center gap-2"><input type="radio" checked={mode === 'CHOOSE'} onChange={() => setMode('CHOOSE')} /> {override.offline ? 'Mafia chose…' : 'I choose the target'}</label>
              </>
            )}
            {override.role === 'DOCTOR' && (
              <>
                <label className="flex items-center gap-2"><input type="radio" checked={mode === 'SKIP'} onChange={() => setMode('SKIP')} /> Doctor did not protect anyone</label>
                <label className="flex items-center gap-2"><input type="radio" checked={mode === 'CHOOSE'} onChange={() => setMode('CHOOSE')} /> Doctor protected…</label>
              </>
            )}
            {override.role === 'DETECTIVE' && (
              <>
                <label className="flex items-center gap-2"><input type="radio" checked={mode === 'SKIP'} onChange={() => setMode('SKIP')} /> Detective did not investigate</label>
                <label className="flex items-center gap-2"><input type="radio" checked={mode === 'CHOOSE'} onChange={() => setMode('CHOOSE')} /> Detective investigated…</label>
              </>
            )}
            {mode === 'CHOOSE' && (
              <div className="rounded-xl bg-navy-950 p-3">
                <PlayerPicker
                  accent={override.role === 'MAFIA' ? 'red' : 'gold'}
                  options={s.players.filter((p) => {
                    if (!p.alive) return false;
                    if (override.role === 'MAFIA') return p.role !== 'MAFIA';
                    if (override.role === 'DETECTIVE') return p.role !== 'DETECTIVE';
                    return true;
                  }).map((p) => ({ id: p.id, name: p.name }))}
                  selected={choose}
                  onPick={setChoose}
                />
              </div>
            )}
          </div>
        )}
      </ReasonDialog>
      <ReasonDialog open={!!reset} onClose={() => setReset(null)} title={`Reset the ${reset ? roleNames[reset] : ''} action?`}
        description="Their choice tonight is cleared and they can choose again while their step is open. This is saved in the history." confirm="Reset" danger
        onConfirm={async (reason) => { if (await run('/actions/reset', { role: reset, reason }, 'Action reset')) setReset(null); }} />
    </>
  );
}

/* ---------------------------------------------- day / voting ---------------------------------------------- */
function DayPanel({ s, run, busy, secrets }: { s: GodState; run: Run; busy: boolean; secrets: boolean }) {
  const g = s.game, v = s.voting;
  const offline = g.phoneActions === false;
  const [tie, setTie] = useState(false);
  const [tieMode, setTieMode] = useState<'ELIMINATE' | 'NO_ELIMINATION'>('NO_ELIMINATION');
  const [tiePick, setTiePick] = useState<number | null>(null);
  const [dayPick, setDayPick] = useState<number | null>(null);
  const [dayNobody, setDayNobody] = useState(false);
  const r = v?.results;
  const revote = v?.status === 'REVEALED' && r?.decision.type === 'REVOTE';
  const aliveOpts = s.players.filter((p) => p.alive).map((p) => ({ id: p.id, name: p.name }));
  return (
    <section className="space-y-4">
      {s.lastAnnouncement && (g.phase === 'DAY' || (offline && g.phase === 'VOTE_RESULT')) && <div className="rounded-3xl border border-gold-500/40 bg-navy-950/80 p-5 text-center text-3xl font-semibold">{s.lastAnnouncement}</div>}
      <div className="glass rounded-3xl p-6 text-center">
        <div className="text-sm uppercase tracking-[0.2em] text-white/60">Day {g.day}{v && ` · vote round ${v.round}${v.isRevote ? ' (revote)' : ''}`}</div>
        {g.phase !== 'VOTE_RESULT' && <p className="mt-2 font-display text-4xl font-semibold">“{s.narration.text}”</p>}
        {offline && g.phase === 'DAY' && (
          <p className="mt-3 text-lg text-white/70">Talk as a group, then record who the village voted out before the next night.</p>
        )}
        {!offline && <div className="mt-4">{g.phase === 'VOTING' ? <Countdown ms={v?.remainingMs} totalMs={v?.totalMs} paused={g.paused} big /> : <Countdown ms={g.timerRemainingMs} totalMs={g.timerTotalMs} paused={g.paused} big />}</div>}
        {g.phase === 'DAY' && offline && (
          <div className="mt-5 space-y-4 text-left">
            <div>
              <div className="mb-2 text-center text-sm font-semibold uppercase tracking-[0.18em] text-gold-300">Village vote</div>
              <PlayerPicker
                options={aliveOpts}
                selected={dayNobody ? null : dayPick}
                onPick={(id) => { setDayNobody(false); setDayPick(id); }}
              />
              <label className="mt-3 flex items-center justify-center gap-2 text-base text-white/80">
                <input type="checkbox" checked={dayNobody} onChange={(e) => { setDayNobody(e.target.checked); if (e.target.checked) setDayPick(null); }} />
                Nobody eliminated today
              </label>
            </div>
            <div className="flex justify-center">
              <Button size="xl" disabled={busy || (!dayNobody && dayPick == null)} onClick={() => void run('/voting/record', { playerId: dayNobody ? null : dayPick }, 'Village vote recorded')}>
                <Vote /> Confirm village vote
              </Button>
            </div>
          </div>
        )}
        {g.phase === 'DAY' && !offline && (
          <div className="mt-5 flex flex-wrap justify-center gap-3">
            <Button variant="navy" size="xl" disabled={busy} onClick={() => void run('/discussion', {}, 'Discussion timer started')}><Play /> {g.timerEndsAt ? 'Restart' : 'Start'} discussion timer ({Math.round(s.config.discussionSeconds / 60 * 10) / 10} min)</Button>
            <Button size="xl" disabled={busy} onClick={() => void run('/voting/start', {}, 'Voting is open')}><Vote /> Start voting</Button>
          </div>
        )}
        {g.phase === 'VOTING' && v && (
          <>
            <div className="mt-4 text-3xl font-semibold">{v.votedCount} <span className="text-white/50">of {v.eligibleCount} voted</span></div>
            {secrets && v.ballots.length > 0 && <Ballots ballots={v.ballots} />}
            <Button size="xl" className="mt-5" disabled={busy} onClick={() => void run('/voting/close', {}, 'Voting closed')}>Close voting</Button>
          </>
        )}
        {g.phase === 'VOTE_RESULT' && v && r && (
          <div className="mt-4 text-left">
            <ul className="space-y-1.5">{r.counts.map((c) => <li key={c.id} className="flex justify-between rounded-xl bg-white/5 px-3 py-2 text-xl"><span>{c.name}</span><b className="num">{c.votes}</b></li>)}</ul>
            {r.counts.length === 0 && <p className="text-center text-lg text-white/60">No votes were cast.</p>}
            {v.status === 'CLOSED' ? (
              <div className="mt-5 text-center">
                {secrets && v.ballots.length > 0 && <Ballots ballots={v.ballots} />}
                <p className="text-lg text-white/75">Result (only you can see this): <b>{r.decision.type === 'ELIMINATE' ? `${s.players.find((p) => p.id === r.decision.playerId)?.name} is eliminated` : r.decision.type === 'REVOTE' ? 'Tie – revote' : 'Nobody is eliminated'}</b></p>
                <Button size="xl" className="mt-3" disabled={busy} onClick={() => void run('/voting/reveal', {}, 'Result revealed')}><Eye /> Reveal result to everyone</Button>
              </div>
            ) : (
              <div className="mt-5 text-center">
                <p className="text-2xl font-semibold">{r.announcement}</p>
                {secrets && v.ballots.length > 0 && <Ballots ballots={v.ballots} />}
                <div className="mt-4 flex flex-wrap justify-center gap-3">
                  {revote ? (<>
                    <Button size="xl" disabled={busy} onClick={() => void run('/voting/revote', {}, 'Revote open')}><Vote /> Start revote</Button>
                    <Button variant="outline" size="xl" onClick={() => { setTieMode('NO_ELIMINATION'); setTiePick(null); setTie(true); }}>Decide the tie myself</Button>
                  </>) : <Button size="xl" disabled={busy} onClick={() => void run('/night', {}, `Night ${g.night + 1} begins`)}><Moon /> Begin night {g.night + 1}</Button>}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
      <ReasonDialog open={tie} onClose={() => setTie(false)} title="Decide the tie" description="This replaces the revote and is saved in the history as an override." confirm="Apply" disabled={tieMode === 'ELIMINATE' && !tiePick}
        onConfirm={async (reason) => { if (await run('/voting/tie-override', { mode: tieMode, playerId: tieMode === 'ELIMINATE' ? tiePick : undefined, reason }, 'Tie decided')) setTie(false); }}>
        <div className="mt-3 space-y-2 text-navy-900">
          <label className="flex items-center gap-2"><input type="radio" checked={tieMode === 'NO_ELIMINATION'} onChange={() => setTieMode('NO_ELIMINATION')} /> Nobody is eliminated</label>
          <label className="flex items-center gap-2"><input type="radio" checked={tieMode === 'ELIMINATE'} onChange={() => setTieMode('ELIMINATE')} /> Eliminate one of the tied players</label>
          {tieMode === 'ELIMINATE' && <div className="rounded-xl bg-navy-950 p-3"><PlayerPicker options={(r?.decision.tied ?? []).map((id) => ({ id, name: s.players.find((p) => p.id === id)?.name ?? '?' }))} selected={tiePick} onPick={setTiePick} /></div>}
        </div>
      </ReasonDialog>
    </section>
  );
}

/* ---------------------------------------------- ended ---------------------------------------------- */
function EndedPanel({ s, run, busy }: { s: GodState; run: Run; busy: boolean }) {
  const [res, setRes] = useState<MafiaResults | null>(null);
  useEffect(() => { api.get<MafiaResults>(`/api/mafia/host/games/${s.game.id}/results`).then(setRes).catch(() => undefined); }, [s.game.id, s.game.rolesRevealed]);
  return (
    <section className="space-y-4">
      {!s.game.rolesRevealed && <div className="glass flex flex-wrap items-center justify-between gap-3 rounded-2xl p-4"><span className="text-lg">Reveal everyone's roles on their phones?</span>
        <Button size="lg" disabled={busy} onClick={() => void run('/reveal-roles', {}, 'Roles revealed')}><Eye /> Reveal all roles</Button></div>}
      {res && <FinalResults results={res} showTimeline={false} />}
      <div className="glass rounded-2xl p-4">
        <p className="text-sm text-white/55">Save a copy of tonight’s results</p>
        <div className="mt-3 grid grid-cols-2 gap-3">
          <Button variant="default" size="lg" asChild className="h-12 w-full justify-center">
            <a href={apiUrl(`/api/mafia/host/games/${s.game.id}/results.pdf`)} download><Download /> PDF</a>
          </Button>
          <Button variant="navy" size="lg" asChild className="h-12 w-full justify-center">
            <a href={apiUrl(`/api/mafia/host/games/${s.game.id}/results.xlsx`)} download><Download /> Excel</a>
          </Button>
        </div>
      </div>
      <WhatHappened story={s.story} secrets title="What happened" />
      <div className="glass space-y-3 rounded-2xl p-4">
        <Button size="xl" className="w-full" disabled={busy || s.players.length < 6}
          onClick={() => void run('/play-again', {}, 'Lobby reopened — same players stay seated')}>
          <RotateCcw /> Play again
        </Button>
        <p className="text-center text-sm text-white/55">Everyone stays seated. Roles and nights reset for a new lobby.</p>
      </div>
    </section>
  );
}

/* ---------------------------------------------- players ---------------------------------------------- */
function PlayersPanel({ s, run, busy, secrets, offline = false, onOpenPhone }: { s: GodState; run: Run; busy: boolean; secrets: boolean; offline?: boolean; onOpenPhone: (p: { id: number; name: string }) => void }) {
  const [act, setAct] = useState<null | { kind: 'eliminate' | 'restore'; id: number; name: string }>(null);
  const g = s.game;
  return (
    <aside className="glass h-fit rounded-3xl p-4 lg:sticky lg:top-20">
      <div className="flex items-baseline justify-between">
        <h2 className="font-display text-2xl font-semibold">Players</h2>
        <span className="text-sm text-white/60">{g.aliveCount} alive</span>
      </div>
      {offline && g.phase === 'DAY' && (
        <p className="mt-2 text-sm text-white/55">Use the village vote on the left to eliminate someone.</p>
      )}
      <ul className="mt-3 space-y-1.5">
        {s.players.map((p) => {
          const status = offline
            ? (g.phase === 'ROLES' ? (p.roleSeen ? 'Seen' : 'Looking…') : null)
            : (secrets ? (g.phase === 'VOTING' || g.phase === 'VOTE_RESULT' ? p.voteDetail : p.nightDetail) : null)
              ?? (g.phase === 'ROLES' ? (p.roleSeen ? 'Seen' : 'Waiting') : null)
              ?? (p.voted !== null && p.alive ? (p.voted ? 'Voted' : 'Not yet') : null)
              ?? p.nightAction
              ?? null;
          const showHostEliminate = g.status === 'IN_PROGRESS' && !(offline && g.phase === 'DAY');
          return (
          <li key={p.id} className={cn('flex items-center gap-1 rounded-xl py-1.5 pl-2.5 pr-1', p.alive ? 'bg-white/5' : 'bg-black/30 text-white/45')}>
            <div className="min-w-0 flex-1">
              <div className={cn('truncate text-base leading-snug', !p.alive && 'line-through')} title={p.name}>{p.name}</div>
              <div className="mt-0.5 flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1">
                {p.practice && <PracticeBadge />}
                {(secrets || offline || g.phase === 'ENDED') && <RoleBadge role={p.role} />}
                {status && <span className="min-w-0 truncate text-sm text-white/50" title={status}>{status}</span>}
              </div>
            </div>
            <div className="flex shrink-0 items-center">
              {!offline && p.practice && g.status === 'IN_PROGRESS' && <button aria-label={`Open ${p.name}'s phone`} title="Open this player's phone" className="grid size-11 shrink-0 place-items-center rounded-lg text-white/55 hover:bg-white/10 hover:text-white" onClick={() => onOpenPhone({ id: p.id, name: p.name })}><Smartphone className="size-5" /></button>}
              {showHostEliminate && (p.alive
                ? <button aria-label={`Eliminate ${p.name}`} className="grid size-11 shrink-0 place-items-center rounded-lg text-white/45 hover:bg-red-600/30 hover:text-red-300" onClick={() => setAct({ kind: 'eliminate', id: p.id, name: p.name })}><Skull className="size-5" /></button>
                : <button aria-label={`Restore ${p.name}`} className="grid size-11 shrink-0 place-items-center rounded-lg text-white/45 hover:bg-emerald-600/30 hover:text-emerald-300" onClick={() => setAct({ kind: 'restore', id: p.id, name: p.name })}><Undo2 className="size-5" /></button>)}
              {offline && g.phase === 'DAY' && !p.alive && (
                <button aria-label={`Restore ${p.name}`} className="grid size-11 shrink-0 place-items-center rounded-lg text-white/45 hover:bg-emerald-600/30 hover:text-emerald-300" onClick={() => setAct({ kind: 'restore', id: p.id, name: p.name })}><Undo2 className="size-5" /></button>
              )}
            </div>
          </li>
          );
        })}
      </ul>
      {!offline && secrets && s.investigations.length > 0 && <div className="mt-4 text-sm text-white/60"><b className="text-sky-300">Investigations:</b> {s.investigations.map((i) => `N${i.night} ${i.target}: ${i.result === 'MAFIA' ? 'Mafia' : 'not Mafia'}`).join(' · ')}</div>}
      {offline && s.investigations.length > 0 && (
        <div className="mt-4 rounded-xl bg-sky-500/10 p-3 text-sm text-sky-100">
          <b className="text-sky-300">Detective checks</b>
          <ul className="mt-1 space-y-0.5">{s.investigations.map((i) => <li key={`${i.night}-${i.target}`}>Night {i.night}: {i.target} → {i.result === 'MAFIA' ? 'Mafia' : 'not Mafia'}</li>)}</ul>
        </div>
      )}
      <ReasonDialog open={!!act} onClose={() => setAct(null)} danger={act?.kind === 'eliminate'}
        title={act?.kind === 'eliminate' ? `Eliminate ${act?.name}?` : `Restore ${act?.name}?`}
        description={act?.kind === 'eliminate' ? (offline ? 'Record the village vote. The win check runs straight after.' : 'Use this if someone leaves or breaks the rules. The win check runs straight after.') : 'Bring this player back into the game (e.g. a mistake). The win check runs straight after.'}
        confirm={act?.kind === 'eliminate' ? 'Eliminate' : 'Restore'}
        onConfirm={async (reason) => { if (act && await run(`/players/${act.id}/${act.kind}`, { reason }, act.kind === 'eliminate' ? 'Player eliminated' : 'Player restored')) setAct(null); }} />
      {busy && <Loader2 className="mt-2 size-4 animate-spin text-white/50" />}
    </aside>
  );
}

/* ---------------------------------------------- history ---------------------------------------------- */
/** Host-facing highlights only — skips step noise (“step next”, narration repeats, etc.). */
function HistoryPanel({ story }: { story: StoryEntry[] }) {
  const items = story.filter((e) => e.important);
  const groups: { label: string; kind: StoryEntry['kind']; items: StoryEntry[] }[] = [];
  for (const e of items) {
    const label = e.kind === 'NIGHT' ? `Night ${e.night}` : e.kind === 'DAY' ? `Day ${e.day}` : 'Game';
    const last = groups[groups.length - 1];
    if (last && last.label === label) last.items.push(e);
    else groups.push({ label, kind: e.kind, items: [e] });
  }
  return (
    <section className="glass rounded-3xl p-5">
      <h2 className="font-display text-2xl font-semibold">What happened</h2>
      <p className="mt-1 text-sm text-white/55">Key moments only — night results, choices, votes, and eliminations.</p>
      {items.length === 0 ? (
        <p className="mt-4 text-white/60">Nothing important yet. Start the night to build the story.</p>
      ) : (
        <div className="mt-4 max-h-[28rem] space-y-4 overflow-y-auto pr-1">
          {groups.map((g, i) => (
            <div key={`${g.label}-${i}`}>
              <div className={cn('mb-1.5 text-xs font-bold uppercase tracking-[0.2em]', g.kind === 'NIGHT' ? 'text-sky-300' : g.kind === 'DAY' ? 'text-gold-300' : 'text-white/50')}>{g.label}</div>
              <ol className="space-y-2 border-l border-white/10 pl-3">
                {g.items.map((e) => (
                  <li key={e.id} className="text-base leading-snug text-white/90">
                    <span className="num mr-2 text-xs text-white/40">{new Date(e.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                    {e.text}
                  </li>
                ))}
              </ol>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

/* ---------------------------------------------- practice mode ---------------------------------------------- */
function PracticeBadge() {
  return <span className="shrink-0 rounded-full bg-sky-500/20 px-2 py-0.5 text-xs font-bold uppercase tracking-wider text-sky-300">Practice</span>;
}

/** Lobby: add practice players so one person can test the whole game. */
function PracticeCard({ s, refresh }: { s: GodState; refresh: () => Promise<void> }) {
  const free = s.config.totalPlayers - s.game.joinedCount;
  // Default to 1 so “Add” is a small step; “Fill remaining” is the one-shot to capacity.
  const [count, setCount] = useState('1');
  const [busy, setBusy] = useState(false);
  const n = parseInt(count, 10);
  const addN = Number.isInteger(n) && n >= 1 ? Math.min(n, Math.max(0, free)) : 0;
  async function add(howMany: number) {
    if (!Number.isInteger(howMany) || howMany < 1) return toast.error('Type how many practice players to add.');
    setBusy(true);
    try {
      const r = await api.post<{ added: number }>(`/api/mafia/host/games/${s.game.id}/practice-players`, { count: howMany });
      toast.success(`${r.added} practice player${r.added === 1 ? '' : 's'} added`);
      setCount('1');
      await refresh();
    } catch (e) { toast.error(errMsg(e)); } finally { setBusy(false); }
  }
  return (
    <section className="glass rounded-3xl border border-sky-400/25 p-5">
      <div className="flex items-center gap-2"><Bot className="size-6 text-sky-300" /><h2 className="font-display text-2xl font-semibold">Practice players</h2></div>
      <p className="mt-1 text-base text-white/70">Testing alone? Add a few practice players, or fill every empty seat in one go. In God Mode you can make them act, and open any of their phones to see what that player sees.</p>
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <input type="text" inputMode="numeric" aria-label="How many practice players" value={count} onFocus={(e) => e.currentTarget.select()}
          onChange={(e) => setCount(e.target.value.replace(/\D/g, '').slice(0, 2))}
          className="num h-12 w-20 rounded-xl border border-white/15 bg-white/5 text-center text-2xl font-bold text-gold-300 outline-none focus:border-gold-400" />
        <Button variant="navy" size="lg" disabled={busy || free <= 0 || addN < 1} onClick={() => void add(addN)}>
          <Bot /> Add {addN > 0 ? addN : ''}
        </Button>
        {free > 1 && addN !== free && (
          <Button size="lg" disabled={busy} onClick={() => void add(free)}>Fill remaining (+{free})</Button>
        )}
      </div>
      {free <= 0
        ? <p className="mt-2 text-sm text-white/55">The game is full. Remove someone or raise the total in Settings to add more.</p>
        : <p className="mt-2 text-sm text-white/55">{free} seat{free === 1 ? '' : 's'} left before the game is full.</p>}
    </section>
  );
}

/** During the game: make practice players act now, or automatically whenever a step needs them. */
function PracticeBar({ s, refresh }: { s: GodState; refresh: () => Promise<void> }) {
  const key = `krida-mafia-autoact-${s.game.id}`;
  const [auto, setAuto] = useState(() => localStorage.getItem(key) === '1');
  const [busy, setBusy] = useState(false);
  const fired = useRef<string | null>(null);
  const g = s.game;
  const practiceAlive = s.players.filter((p) => p.practice && p.alive);
  // What (if anything) practice players need to do right now – derived from God's view.
  let need: string | null = null;
  if (s.players.some((p) => p.practice && !p.roleSeen)) need = `roles-${g.narrationSeq}`;
  else if (g.phase === 'NIGHT' && s.step?.action && s.step.role && s.actions) {
    const role = s.step.role as 'MAFIA' | 'DOCTOR' | 'DETECTIVE';
    const st = s.actions[role].status;
    if ((st === 'WAITING' || st === 'PENDING') && practiceAlive.some((p) => p.role === role)) {
      need = `night-${g.night}-${s.step.index}-${role === 'MAFIA' ? JSON.stringify(s.actions.MAFIA.picks) : ''}`;
    }
  } else if (g.phase === 'VOTING' && s.voting?.status === 'OPEN' && practiceAlive.some((p) => p.voted === false)) need = `vote-${s.voting.round}-${g.day}`;

  const actNow = useCallback(async (quiet = false) => {
    setBusy(true);
    try { const r = await api.post<{ acted: number }>(`/api/mafia/host/games/${s.game.id}/practice-act`); if (!quiet) toast.success(`${r.acted} practice action${r.acted === 1 ? '' : 's'} done`); await refresh(); }
    catch (e) { if (!quiet || !(e instanceof ApiError && e.code === 'NOTHING_TO_DO')) toast.error(errMsg(e)); }
    finally { setBusy(false); }
  }, [s.game.id, refresh]);

  useEffect(() => {
    if (!auto || !need || g.paused || fired.current === need) return;
    fired.current = need;
    const t = setTimeout(() => void actNow(true), 700); // small delay so God sees the step first
    return () => clearTimeout(t);
  }, [auto, need, g.paused, actNow]);

  return (
    <section className="glass flex flex-col gap-3 rounded-2xl border border-sky-400/25 px-4 py-3 sm:flex-row sm:flex-wrap sm:items-center">
      <Bot className="hidden size-6 shrink-0 text-sky-300 sm:block" />
      <div className="flex min-w-0 items-start gap-2 sm:flex-1">
        <Bot className="mt-0.5 size-6 shrink-0 text-sky-300 sm:hidden" />
        <div className="min-w-0 flex-1">
          <div className="font-semibold">Practice players ({practiceAlive.length} alive)</div>
          <div className="text-sm text-white/60">{need ? 'They have something to do on this step.' : 'Nothing for them to do right now.'}</div>
        </div>
        <label className="flex shrink-0 items-center gap-2 self-center text-sm"><Switch checked={auto} onCheckedChange={(v) => { setAuto(v); localStorage.setItem(key, v ? '1' : '0'); fired.current = null; }} /> Auto-act</label>
      </div>
      <Button variant="navy" size="lg" className="w-full min-w-0 sm:w-auto" disabled={busy || g.paused} onClick={() => void actNow(false)}><Zap /> <span className="sm:hidden">Act now</span><span className="hidden sm:inline">Practice players act now</span></Button>
    </section>
  );
}

/** Single-use link that opens a practice player's phone (the session token is never in the URL). */
function PracticePhoneDialog({ gameId, player, onClose }: { gameId: number; player: { id: number; name: string } | null; onClose: () => void }) {
  const [url, setUrl] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    setUrl(null); setErr(null);
    if (!player) return;
    api.post<{ url: string }>(`/api/mafia/host/games/${gameId}/players/${player.id}/practice-session`).then((r) => { const u = new URL(r.url, window.location.origin); setUrl(`${window.location.origin}${u.pathname}${u.search}`); }).catch((e) => setErr(errMsg(e)));
  }, [gameId, player]);
  return (
    <Dialog open={!!player} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogTitle>Open {player?.name}'s phone</DialogTitle>
        <DialogDescription>
          See exactly what this player sees. Tip: open it in a private/incognito window so you stay logged in as God and can open several players side by side
          (one player per browser window type: e.g. one in a private window, another in a different browser). The link works once and expires in 2 minutes.
        </DialogDescription>
        {err && <p className="mt-3 rounded-xl bg-red-100 p-3 text-red-800">{err}</p>}
        {!url && !err && <Loader2 className="mt-4 animate-spin text-navy-900" />}
        {url && (
          <div className="mt-4 space-y-3">
            <div className="break-all rounded-xl bg-sand p-3 text-sm text-navy-900">{url}</div>
            <div className="flex flex-wrap gap-2">
              <Button onClick={() => { void navigator.clipboard?.writeText(url); toast.success('Link copied – paste it into a private window'); }}><Copy /> Copy link</Button>
              <Button variant="light" asChild><a href={url} target="_blank" rel="noreferrer" onClick={() => setTimeout(onClose, 300)}><ExternalLink /> Open in a new tab</a></Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

/* ---------------------------------------------- who did what (God only) ---------------------------------------------- */
function ActionDetails({ role, a }: { role: 'MAFIA' | 'DOCTOR' | 'DETECTIVE'; a: NonNullable<GodState['actions']> }) {
  if (role === 'MAFIA') {
    const m = a.MAFIA;
    return (
      <div className="mt-2 space-y-0.5 text-sm">
        {m.members.map((x) => <div key={x.name}><b className="text-red-300">{x.name}</b> {x.pick ? <>chose <b>{x.pick}</b></> : <span className="text-white/40">has not chosen</span>}</div>)}
        <div className="pt-1 text-white/80">{m.mafiaStatus === 'SKIPPED' ? 'Target: nobody (skipped by God)' : m.decided ? <>Target: <b className="text-red-300">{m.decided}</b> (locked)</> : m.targetName ? <>Agreed: <b className="text-red-300">{m.targetName}</b></> : m.leadingName ? `Leading: ${m.leadingName}` : 'No target yet'}</div>
      </div>
    );
  }
  if (role === 'DOCTOR') {
    return <div className="mt-2 space-y-0.5 text-sm">{a.DOCTOR.targets.length ? a.DOCTOR.targets.map((t) => <div key={t.doctor}><b className="text-emerald-300">{t.doctor}</b> protected <b>{t.target}</b></div>) : <div className="text-white/40">No one protected yet</div>}</div>;
  }
  return <div className="mt-2 space-y-0.5 text-sm">{a.DETECTIVE.results.length ? a.DETECTIVE.results.map((t) => <div key={t.detective}><b className="text-sky-300">{t.detective}</b> investigated <b>{t.target}</b> → <b className={t.result === 'MAFIA' ? 'text-red-400' : 'text-emerald-300'}>{t.result === 'MAFIA' ? 'MAFIA' : 'NOT MAFIA'}</b></div>) : <div className="text-white/40">No one investigated yet</div>}</div>;
}

function Ballots({ ballots }: { ballots: { voter: string; target: string }[] }) {
  return (
    <div className="mt-4 rounded-2xl bg-black/30 p-3 text-left">
      <div className="text-xs uppercase tracking-[0.2em] text-white/50">Who voted for whom (only you see this)</div>
      <ul className="mt-2 grid gap-1 sm:grid-cols-2">{ballots.map((b) => <li key={b.voter} className="text-base"><b>{b.voter}</b> → {b.target}</li>)}</ul>
    </div>
  );
}

function WhatHappened({ story, secrets, onShow, title = 'What happened' }: { story: StoryEntry[]; secrets: boolean; onShow?: () => void; title?: string }) {
  const items = story.filter((e) => e.important);
  const groups: { label: string; kind: StoryEntry['kind']; items: StoryEntry[] }[] = [];
  for (const e of items) {
    const label = e.kind === 'NIGHT' ? `Night ${e.night}` : e.kind === 'DAY' ? `Day ${e.day}` : 'Game';
    const last = groups[groups.length - 1];
    if (last && last.label === label) last.items.push(e); else groups.push({ label, kind: e.kind, items: [e] });
  }
  return (
    <section className="glass rounded-3xl p-5">
      <div className="flex flex-col gap-0.5 sm:flex-row sm:items-baseline sm:justify-between sm:gap-2"><h2 className="min-w-0 font-display text-2xl font-semibold">{title}</h2><span className="shrink-0 text-xs text-white/50">only you (God) can see this</span></div>
      <p className="mt-1 text-sm text-white/55">Key moments only — night results, choices, votes, and eliminations.</p>
      {!secrets ? (
        <div className="mt-3 flex flex-wrap items-center gap-3 text-white/70">Night results, host choices, and eliminations. <Button variant="navy" size="sm" onClick={onShow}><Eye /> Show secrets</Button></div>
      ) : items.length === 0 ? <p className="mt-3 text-white/60">Nothing important yet.</p> : (
        <div className="mt-3 max-h-[32rem] space-y-4 overflow-y-auto pr-1">
          {groups.map((g, i) => (
            <div key={`${g.label}-${i}`}>
              <div className={cn('mb-1 text-sm font-bold uppercase tracking-[0.2em]', g.kind === 'NIGHT' ? 'text-sky-300' : g.kind === 'DAY' ? 'text-gold-300' : 'text-white/50')}>{g.label}</div>
              <ol className="space-y-2 border-l border-white/10 pl-3">
                {g.items.map((e) => (
                  <li key={e.id} className="text-base leading-snug text-white/90">
                    <span className="num mr-2 text-xs text-white/40">{new Date(e.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                    {e.text}{e.reason && <span className="text-white/55"> — “{e.reason}”</span>}
                  </li>
                ))}
              </ol>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
