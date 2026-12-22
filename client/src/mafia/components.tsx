import { memo, useEffect, useMemo, useState } from 'react';
import { formatClock, secondsLeft } from '@/lib/timer';
import { KridaMark } from '@/components/brand/Brand';
import { Check, Crown, HeartPulse, Home, Search, Skull, Moon, Sun, type LucideIcon } from 'lucide-react';
import { cn } from '@/lib/utils';
import { ROLE_INFO, TEAM_LABEL, type MafiaResults, type Role, type Team } from './types';

export const ROLE_ICONS: Record<Role, LucideIcon> = {
  MAFIA: Skull,
  DOCTOR: HeartPulse,
  DETECTIVE: Search,
  CITIZEN: Home,
};

export function RoleIcon({ role, className }: { role: Role; className?: string }) {
  const Icon = ROLE_ICONS[role];
  return <Icon className={cn('shrink-0', className)} aria-hidden />;
}

/** Night-sky backdrop: moon, stars, drifting fog; deep red glow at the horizon. */
export function NightBackdrop({ day = false, moon = false, className }: { day?: boolean; moon?: boolean; className?: string }) {
  const stars = useMemo(() => Array.from({ length: 40 }, (_, i) => ({ x: (i * 37) % 100, y: (i * 53) % 60, s: (i % 3) + 1, o: 0.2 + ((i * 7) % 10) / 20 })), []);
  return (
    <div aria-hidden="true" className={cn('pointer-events-none fixed inset-0 -z-10 overflow-hidden', day ? 'mafia-day' : 'mafia-night', className)}>
      {!day && stars.map((st, i) => <span key={i} className="absolute rounded-full bg-white" style={{ left: `${st.x}%`, top: `${st.y}%`, width: st.s, height: st.s, opacity: st.o }} />)}
      {moon && <div className={cn('absolute right-[5%] top-[13%] size-14 rounded-full sm:right-[8%] sm:size-36', day ? 'bg-gold-400/30 blur-2xl' : 'bg-[radial-gradient(circle_at_35%_35%,#fff8e1,#e6c877_55%,#a8832e)] shadow-[0_0_80px_20px_rgba(230,200,119,.25)]')} />}
      <div className="mafia-fog absolute -inset-x-1/4 bottom-0 h-1/3 bg-gradient-to-t from-black/60 via-slate-800/20 to-transparent blur-2xl" />
    </div>
  );
}

export function MafiaLogo({ className }: { className?: string }) {
  return (
    <div className={cn('leading-none', className)}>
      <div className="flex items-center justify-center gap-1.5 text-xs font-semibold uppercase tracking-[0.3em] text-gold-300/80"><KridaMark className="size-4" /> Krida presents</div>
      <div className="mt-1 font-display text-4xl font-semibold tracking-wide text-white">MAF<span className="text-red-500">I</span>A</div>
      <div className="mt-1 text-xs uppercase tracking-[0.28em] text-white/45">A game of secret roles</div>
    </div>
  );
}

/**
 * Server-authoritative countdown. `remainingMs` comes from the server (frozen while paused, capped at the
 * configured length); we only add the elapsed time since it arrived, using the monotonic clock.
 */
export function useCountdown(remainingMs: number | null | undefined, paused = false, totalMs?: number | null) {
  // A new server value (or a pause/resume) re-anchors the countdown.
  const receivedAt = useMemo(() => performance.now(), [remainingMs, paused]); // eslint-disable-line react-hooks/exhaustive-deps
  const [now, setNow] = useState(() => performance.now());
  const running = remainingMs != null && !paused;
  useEffect(() => {
    if (!running) return;
    setNow(performance.now());
    const t = setInterval(() => setNow(performance.now()), 250);
    return () => clearInterval(t);
  }, [running, receivedAt]);
  return secondsLeft(remainingMs, receivedAt, Math.max(now, receivedAt), paused, totalMs);
}
export const fmt = formatClock;

/** Self-contained so the 4×/s tick re-renders only this element, never the whole screen. */
export const Countdown = memo(function Countdown({ ms, totalMs, paused, big, label }: { ms: number | null | undefined; totalMs?: number | null; paused?: boolean; big?: boolean; label?: string }) {
  const seconds = useCountdown(ms, !!paused, totalMs);
  if (seconds === null) return null;
  const urgent = seconds <= 10 && !paused;
  return (
    <div className="text-center" role="timer" aria-live="off">
      {label && <div className="text-xs font-semibold uppercase tracking-[0.25em] text-white/60">{label}</div>}
      <div className={cn('num font-bold tabular', big ? 'text-6xl sm:text-7xl' : 'text-4xl', urgent ? 'text-red-400 motion-safe:animate-pulse' : 'text-gold-300')}>{seconds === 0 ? "Time's up" : fmt(seconds)}</div>
      {paused && seconds > 0 && <div className="mt-1 text-sm font-semibold uppercase tracking-[0.2em] text-white/60">Paused</div>}
    </div>
  );
});

export function RoleBadge({ role, className }: { role: Role | null; className?: string }) {
  if (!role) return <span className={cn('shrink-0 whitespace-nowrap rounded-full bg-white/10 px-2.5 py-0.5 text-xs font-semibold text-white/50', className)}>Hidden</span>;
  const styles: Record<Role, string> = {
    MAFIA: 'bg-red-600/20 text-red-300 border-red-500/40', DOCTOR: 'bg-emerald-500/15 text-emerald-300 border-emerald-400/40',
    DETECTIVE: 'bg-sky-500/15 text-sky-300 border-sky-400/40', CITIZEN: 'bg-gold-500/15 text-gold-300 border-gold-500/40',
  };
  return (
    <span className={cn('inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border px-2.5 py-0.5 text-xs font-bold', styles[role], className)}>
      <RoleIcon role={role} className="size-3.5" /> {ROLE_INFO[role].label}
    </span>
  );
}

/** Big tap-friendly list of players to choose from. */
export function PlayerPicker({ options, selected, onPick, disabled, accent = 'gold' }: {
  options: { id: number; name: string; note?: string | null; blocked?: string | null }[]; selected: number | null; onPick: (id: number) => void; disabled?: boolean; accent?: 'gold' | 'red' | 'green' | 'blue';
}) {
  const ring = { gold: 'border-gold-400 bg-gold-500/20', red: 'border-red-500 bg-red-600/25', green: 'border-emerald-400 bg-emerald-500/20', blue: 'border-sky-400 bg-sky-500/20' }[accent];
  return (
    <div className="grid grid-cols-2 gap-2.5">
      {options.map((o) => {
        const sel = selected === o.id;
        return (
          <button key={o.id} type="button" disabled={disabled || !!o.blocked} onClick={() => onPick(o.id)}
            className={cn('relative min-h-16 rounded-2xl border-2 px-3 py-3 text-left text-lg font-semibold text-white transition active:scale-[.98] disabled:opacity-40',
              sel ? ring : 'border-white/15 bg-white/5 hover:bg-white/10')}>
            <span className="block truncate pr-6" title={o.name}>{o.name}</span>
            {(o.note || o.blocked) && <span className="mt-0.5 block text-xs font-medium text-white/60">{o.blocked ?? o.note}</span>}
            {sel && <Check className="absolute right-2 top-2 size-5 text-white" />}
          </button>
        );
      })}
    </div>
  );
}

export function StatusDot({ status }: { status: string }) {
  const map: Record<string, [string, string]> = {
    WAITING: ['bg-amber-400 animate-pulse', 'Waiting'], PENDING: ['bg-amber-400 animate-pulse', 'Deciding…'], SUBMITTED: ['bg-emerald-400', 'Submitted'],
    LOCKED: ['bg-emerald-400', 'Locked'], SKIPPED: ['bg-slate-400', 'Skipped'], NOT_NEEDED: ['bg-slate-500', 'Not in game'],
  };
  const [c, l] = map[status] ?? ['bg-slate-400', status];
  return <span className="inline-flex items-center gap-2 font-semibold"><span className={cn('size-3 rounded-full', c)} />{l}</span>;
}

export function PhaseIcon({ night }: { night: boolean }) {
  return night ? <Moon className="size-5 text-gold-300" /> : <Sun className="size-5 text-gold-300" />;
}

/** Winner screen + final roster (+ public timeline). */
export function FinalResults({ results, showTimeline = true }: { results: MafiaResults; showTimeline?: boolean }) {
  const team = results.winningTeam ?? 'NONE';
  const mafiaCount = results.players.filter((p) => p.role === 'MAFIA').length;
  return (
    <div className="space-y-6">
      <WinnerBanner team={team} mafiaCount={mafiaCount} />
      <div className="glass rounded-2xl p-4">
        <h3 className="font-display text-2xl font-semibold text-white">{results.players.every((p) => p.role) ? 'Who was who' : 'Final roster'}</h3>
        <ul className="mt-3 space-y-2">
          {results.players.map((p) => (
            <li key={p.name} className="flex min-h-12 items-center justify-between gap-3 rounded-xl bg-white/5 px-3 py-2.5">
              <span className={cn('min-w-0 flex-1 text-base font-semibold leading-snug break-words', p.alive ? 'text-white' : 'text-white/55 line-through')}>{p.name}</span>
              <RoleBadge role={p.role} className="shrink-0" />
            </li>
          ))}
        </ul>
      </div>
      {showTimeline && results.timeline.length > 0 && <Timeline events={results.timeline} />}
    </div>
  );
}

function villageWinLine(mafiaCount: number) {
  if (mafiaCount <= 1) return 'The Mafia has been found.';
  return 'Every member of the Mafia has been found.';
}

export function WinnerBanner({ team, mafiaCount = 0 }: { team: Team; mafiaCount?: number }) {
  const mafia = team === 'MAFIA';
  return (
    <div className={cn('mafia-reveal rounded-3xl border-2 p-6 text-center', mafia ? 'border-red-500/60 bg-red-950/50' : team === 'VILLAGE' ? 'border-gold-400/60 bg-navy-800/70' : 'border-white/20 bg-white/5')}>
      <Crown className={cn('mx-auto size-14', mafia ? 'text-red-400' : 'text-gold-300')} />
      <div className={cn('mt-2 font-display text-5xl font-semibold', mafia ? 'text-red-300' : 'gold-text')}>{TEAM_LABEL[team]}</div>
      <p className="mt-2 text-lg text-white/75">{mafia ? 'The Mafia now control the village.' : team === 'VILLAGE' ? villageWinLine(mafiaCount) : 'Thanks for playing!'}</p>
    </div>
  );
}

const EVENT_TEXT: Record<string, (d: any) => string> = {
  PLAYER_JOINED: (d) => `${d?.name ?? 'A player'} joined`,
  GAME_STARTED: () => 'Game started – secret roles handed out',
  NIGHT_STARTED: () => 'Night fell',
  NIGHT_RESOLVED: (d) => d?.announcement ?? 'Night resolved',
  DAY_STARTED: () => 'Day discussion',
  DISCUSSION_STARTED: () => 'Discussion timer started',
  VOTING_STARTED: () => 'Voting opened',
  VOTING_CLOSED: () => 'Voting closed',
  VOTE_ELIMINATION: (d) => d?.announcement ?? 'Vote result',
  VOTE_TIE: (d) => d?.announcement ?? 'Tie',
  VOTE_NO_ELIMINATION: (d) => d?.announcement ?? 'Nobody eliminated',
  OVERRIDE_VOTE_ELIMINATION: (d) => `God decided the tie: ${d?.announcement ?? ''}`,
  OVERRIDE_VOTE_NO_ELIMINATION: (d) => `God decided the tie: ${d?.announcement ?? ''}`,
  REVOTE_STARTED: () => 'Revote between the tied players',
  OVERRIDE_MANUAL_ELIMINATION: (d) => `God eliminated ${d?.name ?? 'a player'}`,
  OVERRIDE_RESTORE_PLAYER: (d) => `God restored ${d?.name ?? 'a player'}`,
  GAME_PAUSED: () => 'Paused', GAME_RESUMED: () => 'Resumed',
  GAME_ENDED: (d) => (d?.winningTeam ? TEAM_LABEL[d.winningTeam as Team] : 'Game over'),
  ROLES_REVEALED: () => 'All roles revealed',
};
export const eventText = (type: string, d: any) => (EVENT_TEXT[type] ? EVENT_TEXT[type](d) : type.replace(/_/g, ' ').toLowerCase());

export function Timeline({ events }: { events: MafiaResults['timeline'] }) {
  const shown = events.filter((e) => e.type !== 'PLAYER_JOINED');
  return (
    <div className="glass rounded-2xl p-4">
      <h3 className="font-display text-2xl font-semibold text-white">Game history</h3>
      <ol className="mt-3 space-y-1.5">
        {shown.map((e) => (
          <li key={e.id} className="flex gap-3 text-base text-white/80">
            <span className="num w-14 shrink-0 text-sm text-white/40">{new Date(e.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
            <span>{e.night ? <b className="text-gold-300">N{e.night} · </b> : e.day ? <b className="text-gold-300">D{e.day} · </b> : null}{eventText(e.type, e.details)}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}
