import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Eye, Loader2, Moon, Pause, Send, Skull, Users } from 'lucide-react';
import { toast } from 'sonner';
import { api, ApiError } from '@/lib/api';
import { useLive } from '@/hooks/useLive';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { GameRulesButton } from '@/components/game/GameRules';
import { PlayerBar, playerPage } from '@/components/game/PlayerBar';
import { Countdown, FinalResults, NightBackdrop, PlayerPicker, RoleBadge, RoleIcon, StatusDot } from './components';
import { MAFIA_EVENTS, ROLE_INFO, mafiaLines, type MafiaResults, type PlayerState, type Role } from './types';
import { GameClosed, forgetGame, lastGame, rememberGame } from '@/components/game/GameClosed';
import { useWakeLock } from '@/hooks/useWakeLock';
import { vibrate } from '@/lib/haptics';
import { MAFIA_NAME_KEY, RECOVERY_KEY } from './MafiaJoin';

const errMsg = (e: unknown) => (e instanceof ApiError ? e.message : 'Something went wrong. Please try again.');

export default function MafiaPlayPage() {
  const nav = useNavigate();
  const [gameId, setGameId] = useState<number | null>(null);
  const [closed, setClosed] = useState<{ name: string | null } | null>(null);
  const titleRef = useRef<string | null>(null);
  const live = useLive<PlayerState>({
    fetcher: () => api.get<PlayerState>('/api/mafia/me'),
    auth: gameId ? { role: 'mafia-player', gameId } : null,
    events: MAFIA_EVENTS,
    pollMs: 15000,
    onEvent: (ev, payload) => {
      if (ev === 'mafia:game-updated' && (payload?.reason === 'deleted' || payload?.reason === 'removed')) setClosed({ name: titleRef.current ?? lastGame('mafia')?.name ?? null });
    },
  });
  const s = live.data;
  titleRef.current = s?.game.title ?? titleRef.current;
  useEffect(() => { if (s && s.game.id !== gameId) setGameId(s.game.id); }, [s, gameId]);
  useEffect(() => {
    if (live.error?.status !== 401) return;
    const last = titleRef.current ? { name: titleRef.current } : lastGame('mafia');
    if (last) setClosed({ name: last.name });
    else nav('/mafia/join', { replace: true });
  }, [live.error, nav]);
  useEffect(() => { if (s?.game.title) rememberGame('mafia', s.game.title); }, [s?.game.title]);
  useWakeLock(!closed && !!s && s.game.phase !== 'ENDED');
  // Buzz when it's my turn at night, and when I'm eliminated (phones that support vibration).
  const prev = useRef<{ turn: boolean; alive: boolean } | null>(null);
  useEffect(() => {
    if (!s) return;
    const now = { turn: !!s.myTurn, alive: !!s.me.alive };
    if (prev.current) {
      if (now.turn && !prev.current.turn) vibrate('turn');
      if (!now.alive && prev.current.alive) vibrate('eliminated');
    }
    prev.current = now;
  }, [s?.myTurn, s?.me.alive]); // eslint-disable-line react-hooks/exhaustive-deps

  if (closed) return <GameClosed tone="mafia" name={closed.name} joinLabel="Join another Mafia game" onJoin={() => {
    void api.post('/api/mafia/leave').catch(() => undefined);
    try { localStorage.removeItem(RECOVERY_KEY); localStorage.removeItem(MAFIA_NAME_KEY); } catch { /* ignore */ }
    forgetGame('mafia');
    nav('/mafia/join', { replace: true });
  }} />;

  if (!s) {
    return <main className="relative grid min-h-dvh place-items-center text-white"><NightBackdrop />
      {live.error && live.error.status !== 401 ? <p className="px-6 text-center text-lg">{live.error.message}</p> : <Loader2 className="size-10 animate-spin text-gold-300" />}</main>;
  }
  const night = s.game.phase === 'NIGHT';
  const ended = s.game.phase === 'ENDED';
  async function leave() {
    await api.post('/api/mafia/leave').catch(() => undefined);
    forgetGame('mafia');
    nav('/', { replace: true });
  }
  const phaseSub = `${s.narration.phaseLabel}${night ? ` · Night ${s.game.night}` : s.game.day > 0 ? ` · Day ${s.game.day}` : ''}`;
  return (
    <main className={cn('relative min-h-dvh text-white', night && !s.myTurn && 'bg-black')}>
      <NightBackdrop day={!night && !ended && s.game.phase !== 'LOBBY' && s.game.phase !== 'ROLES'} className={night && !s.myTurn ? 'opacity-30' : ''} />
      <PlayerBar
        tone="mafia"
        className={night && !s.myTurn ? 'bg-black' : undefined}
        title={s.me.name}
        subtitle={phaseSub}
        connected={live.connected}
        onBack={() => void leave()}
        extra={(
          <>
            {s.me.role && s.me.roleSeen && <HoldToSeeRole role={s.me.role} />}
            <GameRulesButton game="mafia" layout="icon" className="text-white/80 hover:text-gold-300" />
          </>
        )}
      />
      <div className={cn(playerPage, 'flex min-h-0 flex-1 flex-col pt-3')}>
        {s.game.paused && !ended && (
          <div className="mb-3 flex items-center gap-3 rounded-2xl border border-amber-400/40 bg-amber-500/15 p-4 text-lg"><Pause className="size-6 text-amber-300" /> The game is paused. Please wait.</div>
        )}
        <div className="flex flex-1 flex-col"><Body s={s} refresh={live.refresh} /></div>
      </div>
    </main>
  );
}

function Body({ s, refresh }: { s: PlayerState; refresh: () => Promise<void> }) {
  const { phase } = s.game;
  const phoneActions = s.game.phoneActions !== false; // default true only if older servers omit the flag
  if (phase === 'ENDED') return <EndedView key={String(s.game.rolesRevealed)} />;
  if (phase === 'LOBBY') return <LobbyView s={s} />;
  if (s.me.role && !s.me.roleSeen) return <RoleReveal s={s} refresh={refresh} />;
  // In-person mode: after seeing your role, put the phone away — host runs the game.
  if (!phoneActions && s.me.role) {
    if (!s.me.alive) return <EliminatedView s={s} />;
    return <PhonesDown s={s} />;
  }
  if (!s.me.alive) return <EliminatedView s={s} />;
  if (phase === 'ROLES') return <Waiting icon={<Moon className="size-16 text-gold-300" />} title="Get ready" text="Everyone is looking at their secret role. God will start the first night soon. Keep your role secret!" />;
  if (phase === 'NIGHT') {
    if (!s.myTurn) return <Sleeping s={s} />;
    if (s.me.role === 'MAFIA' && s.mafia) return <MafiaTurn s={s} refresh={refresh} />;
    if (s.me.role === 'DOCTOR' && s.doctor) return <DoctorTurn s={s} refresh={refresh} />;
    if (s.me.role === 'DETECTIVE' && s.detective) return <DetectiveTurn s={s} refresh={refresh} />;
    return <Sleeping s={s} />;
  }
  if (phase === 'DAY') return <DayView s={s} />;
  if (phase === 'VOTING') return <VotingView s={s} refresh={refresh} />;
  return <VoteResultView s={s} />;
}

function PhonesDown({ s }: { s: PlayerState }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center text-center">
      <Moon className="size-16 text-gold-300" />
      <h1 className="mt-5 font-display text-4xl font-semibold">Put your phone away</h1>
      <p className="mt-3 max-w-sm text-xl leading-relaxed text-white/75">
        The rest of the game is played in person. Listen to the host — do not open this app during the night, or others may notice.
      </p>
      <p className="mt-4 text-base text-white/55">Hold “my role” at the top if you need a private reminder.</p>
      <div className="glass mt-8 w-full rounded-2xl p-4 text-left text-sm text-white/60">
        <div className="uppercase tracking-[0.2em] text-white/45">Now</div>
        <div className="mt-1 text-lg text-white/85">{s.narration.phaseLabel}{s.game.night > 0 ? ` · Night ${s.game.night}` : ''}{s.game.day > 0 ? ` · Day ${s.game.day}` : ''}</div>
      </div>
    </div>
  );
}

function Waiting({ icon, title, text }: { icon: React.ReactNode; title: string; text: string }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center text-center">
      {icon}<h1 className="mt-5 font-display text-4xl font-semibold">{title}</h1><p className="mt-3 text-xl leading-relaxed text-white/75">{text}</p>
    </div>
  );
}

function LobbyView({ s }: { s: PlayerState }) {
  return (
    <div className="flex flex-1 flex-col">
      <Waiting icon={<Users className="size-16 text-gold-300" />} title="You're in!" text="Wait here. God will start the game when everyone has joined." />
      <div className="glass mt-6 rounded-2xl p-4">
        <div className="text-sm uppercase tracking-[0.2em] text-white/60">{s.game.joinedCount} players joined</div>
        <div className="mt-3 flex flex-wrap gap-2">{s.roster.map((p) => <span key={p.id} className={cn('rounded-full px-3 py-1 text-base', p.isMe ? 'bg-gold-500 text-navy-950 font-semibold' : 'bg-white/10')}>{p.name}</span>)}</div>
      </div>
    </div>
  );
}

/** Private role card: tap to flip (with the cinematic reveal), then "I've seen my role". */
function RoleReveal({ s, refresh }: { s: PlayerState; refresh: () => Promise<void> }) {
  const role = s.me.role!;
  const anim = s.game.settings.roleReveal;
  const [flipped, setFlipped] = useState(!anim);
  const [busy, setBusy] = useState(false);
  const info = ROLE_INFO[role];
  const teammates = s.roster.filter((p) => p.isTeammate);
  async function seen() {
    setBusy(true);
    try { await api.post('/api/mafia/me/role-seen'); await refresh(); } catch (e) { toast.error(errMsg(e)); } finally { setBusy(false); }
  }
  return (
    <div className="flex flex-1 flex-col items-center justify-center py-4 text-center">
      <p className="mb-4 text-lg text-white/70">{flipped ? 'Remember your role. Do not show anyone!' : 'Make sure nobody can see your screen.'}</p>
      <button type="button" className="mafia-card-scene h-[26rem] w-full max-w-xs" onClick={() => setFlipped(true)} aria-label="Reveal my role">
        <div className={cn('mafia-card relative h-full w-full', flipped && 'is-flipped')}>
          <div className="mafia-face absolute inset-0 grid place-items-center overflow-hidden rounded-3xl border-2 border-gold-500/50 bg-[linear-gradient(180deg,#2a0a0c,#0c0204)] shadow-2xl">
            {/* noir card back: venetian-blind light, gold frame and a fedora */}
            <div aria-hidden="true" className="noir-blinds absolute -inset-x-10 -top-10 h-3/4" />
            <div aria-hidden="true" className="absolute inset-3 rounded-2xl border border-gold-500/40" />
            <div className="relative">
              <svg aria-hidden="true" viewBox="0 0 120 70" className="mx-auto h-20 w-auto text-gold-400"><ellipse cx="60" cy="52" rx="56" ry="11" fill="currentColor" /><path d="M22 50 Q24 10 60 12 Q96 10 98 50 Z" fill="currentColor" /><path d="M24 42 L96 42 L96 49 L24 49 Z" fill="#7a0b0b" /></svg>
              <div className="font-show mt-3 text-5xl text-gold-300">?</div>
              <div className="mt-3 text-xl font-semibold">Tap to reveal your role</div>
            </div>
          </div>
          <div className={cn('mafia-face mafia-back absolute inset-0 flex flex-col items-center justify-center rounded-3xl border-2 p-6 shadow-2xl',
            role === 'MAFIA' ? 'border-red-500/70 bg-[radial-gradient(circle_at_50%_30%,#4a0d0d,#0a0204)]' : 'border-gold-400/60 bg-[radial-gradient(circle_at_50%_30%,#1b2a52,#050a18)]', 'overflow-hidden')}>
            {/* spotlight sweep + rubber-stamped role name, played once when the card turns over */}
            {flipped && anim && <div aria-hidden="true" className="spot-sweep pointer-events-none absolute -inset-y-10 left-0 w-1/3 bg-gradient-to-r from-transparent via-white/25 to-transparent" />}
            <RoleIcon role={role} className={cn('size-16', info.color)} />
            <div className={cn('font-show mt-3 text-5xl', info.color, flipped && anim && 'role-stamp')}>{info.label}</div>
            <p className="mt-4 text-xl font-semibold">{info.title}</p>
            {(role === 'MAFIA' ? mafiaLines(teammates.length) : info.lines).map((l) => <p key={l} className="mt-2 text-lg text-white/80">{l}</p>)}
          </div>
        </div>
      </button>
      {flipped && role === 'MAFIA' && (
        <div className="mafia-reveal mt-5 w-full rounded-2xl border border-red-500/40 bg-red-950/50 p-4">
          <div className="text-sm uppercase tracking-[0.2em] text-red-300">{teammates.length === 1 ? 'Your fellow Mafia member' : teammates.length ? 'Your fellow Mafia members' : 'Your team'}</div>
          <div className="mt-2 text-xl font-semibold">{teammates.length ? teammates.map((t) => t.name).join(', ') : 'Just you – you are the only Mafia member.'}</div>
        </div>
      )}
      {flipped && (
        <>
          <Button size="xl" className="mt-6 w-full" disabled={busy} onClick={seen}>{busy && <Loader2 className="animate-spin" />}I've seen my role</Button>
          <p className="mt-3 max-w-sm text-base text-white/55">Then put your phone face-down. The host will guide the night and day out loud.</p>
        </>
      )}
    </div>
  );
}

/** Compact hold-to-peek control — icon-only until held, so the header stays readable on small phones. */
function HoldToSeeRole({ role }: { role: Role }) {
  const [show, setShow] = useState(false);
  return (
    <button
      type="button"
      aria-label="Hold to see my role"
      title="Hold to see my role"
      className={cn(
        'relative inline-flex h-11 shrink-0 items-center justify-center rounded-full bg-white/10 text-sm font-semibold select-none [-webkit-touch-callout:none] transition',
        show ? 'gap-1.5 px-3' : 'w-11',
      )}
      onPointerDown={() => setShow(true)}
      onPointerUp={() => setShow(false)}
      onPointerLeave={() => setShow(false)}
      onPointerCancel={() => setShow(false)}
      onContextMenu={(e) => e.preventDefault()}
    >
      <Eye className="size-4 shrink-0" />
      {show && <span className={cn('whitespace-nowrap', ROLE_INFO[role].color)}>{ROLE_INFO[role].label}</span>}
    </button>
  );
}

function Sleeping({ s }: { s: PlayerState }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center text-center">
      <Moon className="size-20 text-white/30" />
      <h1 className="mt-6 font-display text-5xl font-semibold text-white/80">Close your eyes</h1>
      <p className="mt-3 text-xl text-white/50">It is night {s.game.night}. Listen to God. Your phone will show what to do when it is your turn.</p>
    </div>
  );
}

function useAct(path: string, refresh: () => Promise<void>) {
  const [busy, setBusy] = useState(false);
  const act = async (targetId: number, okMsg?: string) => {
    setBusy(true);
    try { await api.post(path, { targetId }); if (okMsg) toast.success(okMsg); await refresh(); } catch (e) { toast.error(errMsg(e)); await refresh(); } finally { setBusy(false); }
  };
  return { busy, act };
}

function MafiaTurn({ s, refresh }: { s: PlayerState; refresh: () => Promise<void> }) {
  const m = s.mafia!;
  const { busy, act } = useAct('/api/mafia/me/mafia-target', refresh);
  const actStep = s.step?.key === 'MAFIA_ACT';
  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-red-500/40 bg-red-950/50 p-4">
        <div className="text-sm uppercase tracking-[0.2em] text-red-300">Mafia, wake up</div>
        <div className="mt-1 text-lg">{m.teammates.some((t) => t.alive) ? <>Your team: <b>{[s.me.name, ...m.teammates.filter((t) => t.alive).map((t) => t.name)].join(', ')}</b></> : 'You are the only Mafia member awake.'}</div>
      </div>
      {!actStep ? <p className="text-center text-xl text-white/80">{m.teammates.some((t) => t.alive) ? 'Look at your fellow Mafia members. God will now ask you to choose.' : 'God will now ask you to choose who to eliminate.'}</p> : (
        <>
          <h2 className="font-display text-3xl font-semibold">Who do you want to eliminate?</h2>
          <p className="text-base text-white/65">{m.teammates.some((t) => t.alive) ? <>Everyone in the Mafia picks on their own phone. {m.rule === 'UNANIMOUS' ? 'You must all agree.' : `${m.needed} matching vote${m.needed > 1 ? 's' : ''} needed.`}</> : 'Pick the one player you want to eliminate tonight.'}</p>
          <PlayerPicker accent="red" options={m.targets.map((t) => ({ ...t, note: m.picks.filter((p) => p.targetId === t.id).map((p) => p.voter).join(', ') || null }))}
            selected={m.myPick} disabled={busy || m.locked} onPick={(id) => void act(id)} />
          <div className="glass rounded-2xl p-4 text-lg">
            {m.agreedName ? <p className="font-semibold text-red-300">Agreed: {m.agreedName}. You can close your eyes when God says so.</p>
              : <div className="flex items-center justify-between"><span>{m.votes} of {m.needed} needed</span><StatusDot status={m.status} /></div>}
          </div>
        </>
      )}
      {m.chatEnabled && <MafiaChat s={s} refresh={refresh} />}
    </div>
  );
}

function MafiaChat({ s, refresh }: { s: PlayerState; refresh: () => Promise<void> }) {
  const [text, setText] = useState('');
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => { end.current?.scrollIntoView({ block: 'nearest' }); }, [s.mafia?.chat.length]);
  async function send() {
    if (!text.trim()) return;
    try { await api.post('/api/mafia/me/chat', { text }); setText(''); await refresh(); } catch (e) { toast.error(errMsg(e)); }
  }
  return (
    <div className="glass rounded-2xl p-3">
      <div className="text-sm uppercase tracking-[0.2em] text-white/60">Secret Mafia chat</div>
      <div className="mt-2 max-h-48 space-y-1.5 overflow-y-auto">
        {s.mafia!.chat.map((c) => <div key={c.id} className={cn('rounded-xl px-3 py-1.5 text-base', c.mine ? 'ml-8 bg-red-900/50' : 'mr-8 bg-white/10')}><b className="text-red-300">{c.from}: </b>{c.body}</div>)}
        <div ref={end} />
      </div>
      <form className="mt-2 flex gap-2" onSubmit={(e) => { e.preventDefault(); void send(); }}>
        <Input value={text} maxLength={200} aria-label="Message to your team" onChange={(e) => setText(e.target.value)} placeholder="Whisper to your team…" className="h-12 text-lg" />
        <Button type="submit" size="icon" className="size-12 shrink-0" aria-label="Send"><Send /></Button>
      </form>
    </div>
  );
}

function DoctorTurn({ s, refresh }: { s: PlayerState; refresh: () => Promise<void> }) {
  const d = s.doctor!;
  const { busy, act } = useAct('/api/mafia/me/protect', refresh);
  const actStep = s.step?.key === 'DOCTOR_ACT';
  const chosen = d.targets.find((t) => t.id === d.myTarget);
  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-emerald-400/40 bg-emerald-950/40 p-4 text-lg"><b className="text-emerald-300">Doctor, wake up.</b></div>
      {!actStep ? <p className="text-center text-xl text-white/80">God will now ask you to choose who to save.</p> : chosen ? (
        <div className="mafia-reveal rounded-2xl bg-emerald-500/15 p-6 text-center">
          <div className="text-lg text-white/70">You are protecting</div><div className="mt-1 font-display text-4xl font-semibold text-emerald-300">{chosen.name}</div>
          <p className="mt-3 text-base text-white/60">Your choice is saved. Close your eyes when God says so.</p>
        </div>
      ) : (
        <>
          <h2 className="font-display text-3xl font-semibold">Who do you want to save tonight?</h2>
          <PlayerPicker accent="green" options={d.targets.map((t) => ({ id: t.id, name: t.isSelf ? `${t.name} (you)` : t.name, blocked: t.blocked }))}
            selected={d.myTarget} disabled={busy || d.locked} onPick={(id) => void act(id, 'Saved')} />
        </>
      )}
    </div>
  );
}

function DetectiveTurn({ s, refresh }: { s: PlayerState; refresh: () => Promise<void> }) {
  const d = s.detective!;
  const { busy, act } = useAct('/api/mafia/me/investigate', refresh);
  const actStep = s.step?.key === 'DETECTIVE_ACT';
  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-sky-400/40 bg-sky-950/40 p-4 text-lg"><b className="text-sky-300">Detective, wake up.</b></div>
      {d.tonight ? (
        <div className={cn('mafia-reveal rounded-3xl border-2 p-6 text-center', d.tonight.result === 'MAFIA' ? 'border-red-500 bg-red-950/60' : 'border-emerald-400 bg-emerald-950/40')}>
          <div className="text-xl text-white/80">{d.tonight.target} is</div>
          <div className={cn('mt-2 font-display text-6xl font-bold', d.tonight.result === 'MAFIA' ? 'text-red-400' : 'text-emerald-300')}>{d.tonight.result === 'MAFIA' ? 'MAFIA' : 'NOT MAFIA'}</div>
          <p className="mt-3 text-base text-white/60">Keep this to yourself. Close your eyes when God says so.</p>
        </div>
      ) : !actStep ? <p className="text-center text-xl text-white/80">God will now ask you to investigate someone.</p> : (
        <>
          <h2 className="font-display text-3xl font-semibold">Who do you want to investigate?</h2>
          <PlayerPicker accent="blue" options={d.targets} selected={null} disabled={busy || d.locked} onPick={(id) => void act(id)} />
        </>
      )}
      {d.history.length > 0 && (
        <div className="glass rounded-2xl p-4">
          <div className="text-sm uppercase tracking-[0.2em] text-white/60">Your past investigations</div>
          <ul className="mt-2 space-y-1 text-lg">{d.history.map((h) => <li key={h.night}>Night {h.night}: {h.target} – <b className={h.result === 'MAFIA' ? 'text-red-400' : 'text-emerald-300'}>{h.result === 'MAFIA' ? 'Mafia' : 'Not Mafia'}</b></li>)}</ul>
        </div>
      )}
    </div>
  );
}

function Announcement({ text }: { text: string | null }) {
  if (!text) return null;
  return <div className="mafia-reveal rounded-2xl border border-gold-500/40 bg-navy-900/70 p-5 text-center text-2xl font-semibold leading-snug">{text}</div>;
}

function Roster({ s }: { s: PlayerState }) {
  return (
    <div className="glass rounded-2xl p-4">
      <div className="text-sm uppercase tracking-[0.2em] text-white/60">{s.game.aliveCount} alive · {s.game.eliminatedCount} eliminated</div>
      <ul className="mt-2 grid grid-cols-2 gap-1.5">
        {s.roster.map((p) => (
          <li key={p.id} className={cn('flex min-w-0 flex-col justify-center gap-1 rounded-lg px-2 py-1.5 text-base', p.alive ? 'bg-white/5' : 'bg-white/[.02] text-white/45')}>
            <span className={cn('flex min-w-0 items-center gap-1.5', !p.alive && 'line-through')}>{!p.alive && <Skull className="size-4 shrink-0" aria-label="eliminated" />}<span className="min-w-0 truncate" title={p.name}>{p.name}</span>{p.isMe && <span className="shrink-0 text-white/60">(you)</span>}</span>
            {/* Revealed roles sit under the name so a long name never gets squeezed. */}
            {p.role && !p.isMe && <RoleBadge role={p.role} className="self-start" />}
          </li>
        ))}
      </ul>
    </div>
  );
}

function DayView({ s }: { s: PlayerState }) {
  return (
    <div className="space-y-4">
      <Announcement text={s.lastAnnouncement} />
      <div className="py-4 text-center">
        <h1 className="font-display text-4xl font-semibold">Discuss!</h1>
        <p className="mt-2 text-xl text-white/75">Who do you think is in the Mafia? Talk with everyone.</p>
        <div className="mt-4"><Countdown ms={s.game.timerRemainingMs} totalMs={s.game.timerTotalMs} paused={s.game.paused} big label="Time left" /></div>
      </div>
      <Roster s={s} />
    </div>
  );
}

function VotingView({ s, refresh }: { s: PlayerState; refresh: () => Promise<void> }) {
  const v = s.voting;
  const { busy, act } = useAct('/api/mafia/me/vote', refresh);
  if (!v) return <Waiting icon={<Users className="size-14 text-gold-300" />} title="Voting" text="Waiting for voting to open…" />;
  const options = v.candidates.filter((c) => s.game.settings.selfVote || c.id !== s.me.id);
  const voted = v.myVote !== null;
  const locked = voted && !s.game.settings.voteChange;
  return (
    <div className="space-y-4">
      <div className="text-center">
        <h1 className="font-display text-4xl font-semibold">{v.isRevote ? 'Revote!' : 'Vote now'}</h1>
        <p className="mt-1 text-lg text-white/75">{v.isRevote ? 'It was a tie. Vote again between these players.' : 'Who should leave the village? Your vote is secret.'}</p>
        <div className="mt-3"><Countdown ms={v.remainingMs} totalMs={v.totalMs} paused={s.game.paused} /></div>
      </div>
      <PlayerPicker accent="gold" options={options} selected={v.myVote} disabled={busy || !v.canVote || locked} onPick={(id) => void act(id, voted ? 'Vote changed' : 'Vote submitted')} />
      <div className="glass rounded-2xl p-4 text-center text-lg">
        {voted ? <p className="font-semibold text-emerald-300">✓ Your vote is in{s.game.settings.voteChange ? ' – you can still change it.' : '.'}</p> : <p>Tap a name to vote.</p>}
        <p className="mt-1 text-base text-white/60">{v.votedCount} of {v.eligibleCount} have voted</p>
      </div>
    </div>
  );
}

function VoteResults({ s }: { s: PlayerState }) {
  const r = s.voting?.results;
  if (!r) return null;
  const max = Math.max(1, ...r.counts.map((c) => c.votes));
  return (
    <div className="glass rounded-2xl p-4">
      <div className="text-sm uppercase tracking-[0.2em] text-white/60">Votes</div>
      <ul className="mt-2 space-y-2">{r.counts.map((c) => (
        <li key={c.id}><div className="flex justify-between text-lg"><span>{c.name}</span><b className="num">{c.votes}</b></div>
          <div className="mt-1 h-2 rounded-full bg-white/10"><div className="h-2 rounded-full bg-gold-400" style={{ width: `${(c.votes / max) * 100}%` }} /></div></li>
      ))}</ul>
    </div>
  );
}

function VoteResultView({ s }: { s: PlayerState }) {
  const revealed = s.voting?.status === 'REVEALED';
  return (
    <div className="space-y-4">
      {revealed ? <><Announcement text={s.voting?.results?.announcement ?? s.lastAnnouncement} /><VoteResults s={s} /></>
        : <Waiting icon={<Loader2 className="size-14 animate-spin text-gold-300" />} title="Voting closed" text="God will reveal the result in a moment." />}
      <Roster s={s} />
    </div>
  );
}

function EliminatedView({ s }: { s: PlayerState }) {
  return (
    <div className="space-y-4">
      <div className="rounded-3xl border border-white/15 bg-white/5 p-6 text-center">
        <Skull className="mx-auto size-14 text-white/50" />
        <h1 className="mt-3 font-display text-4xl font-semibold">You have been eliminated</h1>
        <p className="mt-2 text-lg text-white/70">You can keep watching, but please stay silent and do not give hints.</p>
        {s.me.role && <div className="mt-3"><RoleBadge role={s.me.role} /></div>}
      </div>
      <div className="text-center text-lg text-white/70">Now: <b className="text-white">{s.narration.phaseLabel}</b></div>
      {s.game.phase !== 'NIGHT' && <Announcement text={s.voting?.results?.announcement ?? s.lastAnnouncement} />}
      <Roster s={s} />
    </div>
  );
}

function EndedView() {
  const [r, setR] = useState<MafiaResults | null>(null);
  useEffect(() => { api.get<MafiaResults>('/api/mafia/me/results').then(setR).catch(() => undefined); }, []);
  if (!r) return <Waiting icon={<Loader2 className="size-12 animate-spin" />} title="Game over" text="Loading the results…" />;
  return (
    <div className="space-y-3 py-2">
      <FinalResults results={r} />
      <p className="text-center text-sm text-white/55">Stay put — host can tap Play again without anyone rejoining.</p>
    </div>
  );
}
