import { useEffect, useState } from 'react';
import { useWakeLock } from '@/hooks/useWakeLock';
import { useParams, useSearchParams } from 'react-router-dom';
import { Loader2, Moon, Pause, Skull, Sun } from 'lucide-react';
import { api, apiUrl } from '@/lib/api';
import { useLive } from '@/hooks/useLive';
import { cn } from '@/lib/utils';
import { ConnectionPill } from '@/components/game/ConnectionPill';
import { Countdown, MafiaLogo, NightBackdrop, RoleBadge, WinnerBanner } from './components';
import { MAFIA_EVENTS, type MafiaResults, type TvState } from './types';

/** Scales a fixed stage to fit the screen. Landscape 1920×1080; portrait 1080×1920. */
function useStageScale() {
  const [stage, setStage] = useState({ scale: 1, w: 1920, h: 1080, portrait: false });
  useEffect(() => {
    const fit = () => {
      const portrait = window.innerHeight > window.innerWidth;
      const w = portrait ? 1080 : 1920;
      const h = portrait ? 1920 : 1080;
      setStage({ portrait, w, h, scale: Math.min(window.innerWidth / w, window.innerHeight / h) });
    };
    fit();
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, []);
  return stage;
}

export default function MafiaTvPage() {
  useWakeLock(true); // a TV / laptop showing the game shouldn't go to sleep
  const [qs] = useSearchParams();
  const token = useParams().token ?? qs.get('t') ?? ''; // /tv?t=… (static hosting) or /tv/:token
  const stage = useStageScale();
  const live = useLive<TvState>({
    fetcher: () => api.get<TvState>(`/api/mafia/tv/${token}/state`),
    auth: { role: 'mafia-tv', token },
    events: MAFIA_EVENTS,
    pollMs: 10000,
  });
  const s = live.data;
  if (!s) return <main className="grid h-dvh place-items-center bg-black text-white">{live.error ? <p className="text-2xl">{live.error.message}</p> : <Loader2 className="size-12 animate-spin text-gold-300" />}</main>;
  const g = s.game;
  const night = g.phase === 'NIGHT' || g.phase === 'LOBBY' || g.phase === 'ROLES';
  return (
    <main className="relative h-dvh w-screen overflow-hidden text-white">
      <NightBackdrop day={!night && g.phase !== 'ENDED'} />
      <div
        className="absolute left-1/2 top-1/2 origin-center overflow-hidden"
        style={{ width: stage.w, height: stage.h, transform: `translate(-50%, -50%) scale(${stage.scale})` }}
      >
        <header className={cn('flex px-10 pt-10', stage.portrait ? 'flex-col items-start gap-4' : 'items-start justify-between px-16 pt-12')}>
          <MafiaLogo className="origin-top-left scale-[1.4]" />
          <div className={stage.portrait ? 'text-left' : 'text-center'}>
            <div className="flex items-center gap-3 text-2xl uppercase tracking-[0.3em] text-gold-300">{night ? <Moon className="size-8" /> : <Sun className="size-8" />}{s.narration.phaseLabel}</div>
            {g.night > 0 && <div className="mt-2 text-xl text-white/60">{g.phase === 'NIGHT' ? `Night ${g.night}` : g.day > 0 ? `Day ${g.day}` : ''}</div>}
          </div>
          <div className={cn('flex flex-col gap-3', stage.portrait ? 'items-start' : 'items-end')}>
            <ConnectionPill connected={live.connected} />
            {g.status !== 'LOBBY' && <div className="text-2xl"><b className="num text-gold-300">{g.aliveCount}</b> alive · <b className="num text-red-400">{g.eliminatedCount}</b> eliminated</div>}
          </div>
        </header>
        {g.paused && g.phase !== 'ENDED' && <div className="absolute left-1/2 top-40 flex -translate-x-1/2 items-center gap-3 rounded-full bg-amber-500/20 px-8 py-3 text-3xl text-amber-200"><Pause className="size-8" /> Paused</div>}
        <div className={cn('absolute bottom-12', stage.portrait ? 'inset-x-10 top-64' : 'inset-x-16 top-56')}>
          <Stage s={s} token={token} portrait={stage.portrait} />
        </div>
      </div>
    </main>
  );
}

function Stage({ s, token, portrait }: { s: TvState; token: string; portrait?: boolean }) {
  const g = s.game;
  if (g.phase === 'LOBBY') return <Lobby s={s} token={token} portrait={portrait} />;
  if (g.phase === 'ENDED') return <Ended token={token} rolesRevealed={g.rolesRevealed} portrait={portrait} />;
  return (
    <div className={cn('grid h-full gap-12', portrait ? 'grid-rows-[1fr_auto]' : s.roster.length > 20 ? 'grid-cols-[minmax(0,1fr)_640px]' : 'grid-cols-[minmax(0,1fr)_520px]')}>
      <div className="flex min-w-0 flex-col items-center justify-center text-center"><Main s={s} /></div>
      <Roster s={s} />
    </div>
  );
}

function Lobby({ s, token, portrait }: { s: TvState; token: string; portrait?: boolean }) {
  const g = s.game;
  return (
    <div className={cn('grid h-full gap-10', portrait ? 'grid-cols-1 content-start' : 'grid-cols-[560px_1fr] gap-16')}>
      <div className="flex flex-col items-center justify-center">
        {s.joinUrl ? <img src={apiUrl(`/api/mafia/tv/${token}/qr.svg`)} alt="Scan to join" className={cn('rounded-3xl bg-white p-4 shadow-2xl', portrait ? 'w-[400px]' : 'w-[480px]')} /> : <div className="text-3xl text-white/60">Joining is closed</div>}
        {s.pin && <><div className="mt-8 text-2xl uppercase tracking-[0.3em] text-white/60">PIN</div><div className={cn('num font-bold tracking-[0.15em] text-gold-300', portrait ? 'text-7xl' : 'text-9xl')}>{s.pin}</div></>}
      </div>
      <div className="flex flex-col">
        <h1 className={cn('font-display font-semibold leading-none', portrait ? 'text-6xl' : 'text-8xl')}>Scan to join<br /><span className="text-red-500">the village</span></h1>
        <div className={cn('mt-8', portrait ? 'text-4xl' : 'text-5xl')}><b className="num text-gold-300">{g.joinedCount}</b> <span className="text-white/60">of {g.totalPlayers} players</span></div>
        <div className="mt-8 flex flex-wrap gap-3">
          {s.roster.map((p) => <span key={p.id} className={cn('mafia-reveal max-w-full truncate rounded-full bg-white/10', s.roster.length > 16 ? 'px-4 py-2 text-2xl' : 'px-6 py-3 text-3xl')}>{p.name}</span>)}
        </div>
      </div>
    </div>
  );
}

function Main({ s }: { s: TvState }) {
  const g = s.game, v = s.voting;
  if (g.phase === 'ROLES') return <><Moon className="size-32 text-gold-300" /><h1 className="mt-8 font-display text-8xl font-semibold">Your secret roles</h1><p className="mt-6 max-w-4xl text-4xl text-white/80">Look at your phone privately to see your secret role. Do not show anyone!</p></>;
  if (g.phase === 'NIGHT') {
    if (s.nightAnnouncement) return <Announce text={s.nightAnnouncement} />;
    return (
      <>
        <Moon className="size-40 text-white/40" />
        <h1 className="mt-8 font-display text-8xl font-semibold">{s.narration.phaseLabel}</h1>
        {s.narration.text ? <p key={g.narrationSeq} className="mafia-reveal mt-8 max-w-5xl font-display text-6xl text-gold-300">“{s.narration.text}”</p>
          : <p className="mt-8 text-4xl text-white/50">Everyone, keep your eyes closed and listen to God.</p>}
      </>
    );
  }
  if (g.phase === 'DAY') return (
    <>
      {s.nightAnnouncement && <Announce text={s.nightAnnouncement} small />}
      <h1 className="mt-10 font-display text-8xl font-semibold">Discussion</h1>
      <p className="mt-4 text-4xl text-white/80">Find the Mafia among you!</p>
      <div className="mt-8"><Countdown ms={g.timerRemainingMs} totalMs={g.timerTotalMs} paused={g.paused} big /></div>
    </>
  );
  if (g.phase === 'VOTING' && v) return (
    <>
      <h1 className="font-display text-8xl font-semibold">{v.isRevote ? 'Revote' : 'Vote now'}</h1>
      <p className="mt-4 text-4xl text-white/80">{v.isRevote ? `Tie! Vote again: ${v.candidates.map((c) => c.name).join(' or ')}` : 'Everyone, vote on your phones.'}</p>
      <div className="mt-8"><Countdown ms={v.remainingMs} totalMs={v.totalMs} paused={g.paused} big /></div>
      <div className="mt-8 text-5xl"><b className="num text-gold-300">{v.votedCount}</b> <span className="text-white/60">of {v.eligibleCount} have voted</span></div>
    </>
  );
  if (g.phase === 'VOTE_RESULT' && v) {
    if (v.status !== 'REVEALED' || !v.results) return <><Loader2 className="size-24 animate-spin text-gold-300" /><h1 className="mt-8 font-display text-8xl font-semibold">Counting the votes…</h1></>;
    const max = Math.max(1, ...v.results.counts.map((c) => c.votes));
    return (
      <div className="w-full max-w-5xl">
        <Announce text={v.results.announcement ?? ''} small />
        <ul className="mt-10 space-y-4 text-left">
          {v.results.counts.slice(0, 8).map((c) => (
            <li key={c.id} className="flex items-center gap-6 text-4xl">
              <span className="w-72 truncate">{c.name}</span>
              <div className="h-10 flex-1 rounded-full bg-white/10"><div className="mafia-reveal h-10 rounded-full bg-gradient-to-r from-gold-500 to-red-500" style={{ width: `${(c.votes / max) * 100}%` }} /></div>
              <b className="num w-16 text-right text-gold-300">{c.votes}</b>
            </li>
          ))}
        </ul>
      </div>
    );
  }
  return null;
}

function Announce({ text, small }: { text: string; small?: boolean }) {
  return <div className={cn('mafia-reveal max-w-6xl rounded-[2rem] border-2 border-gold-500/40 bg-navy-950/80 px-12 py-10 font-display font-semibold leading-tight', small ? 'text-6xl' : 'text-7xl')}>{text}</div>;
}

/** Up to 30 names must fit the 1080px stage: one column, then two, then three smaller columns above 20. */
function rosterDensity(n: number) {
  if (n > 20) return { list: 'grid-cols-3 gap-2.5', item: 'gap-2 px-3 py-2 text-2xl' };
  if (n > 12) return { list: 'grid-cols-2 gap-2', item: 'gap-3 px-4 py-2 text-2xl' };
  return { list: 'grid-cols-1 gap-2.5', item: 'gap-3 px-4 py-2 text-2xl' };
}

function Roster({ s }: { s: TvState }) {
  return (
    <div className="glass h-full overflow-hidden rounded-[2rem] p-8">
      <div className="text-xl uppercase tracking-[0.3em] text-white/60">The village</div>
      <ul className={cn('mt-5 grid', rosterDensity(s.roster.length).list)}>
        {s.roster.map((p) => (
          <li key={p.id} className={cn('flex min-w-0 items-center rounded-xl', rosterDensity(s.roster.length).item, p.alive ? 'bg-white/8' : 'text-white/35')}>
            {!p.alive && <Skull className="size-6 shrink-0 text-red-400/70" />}<span className={cn('min-w-0 truncate', !p.alive && 'line-through')}>{p.name}</span>
            {p.role && <RoleBadge role={p.role} className="ml-auto" />}
          </li>
        ))}
      </ul>
    </div>
  );
}

function Ended({ token, rolesRevealed, portrait }: { token: string; rolesRevealed: boolean; portrait?: boolean }) {
  const [r, setR] = useState<MafiaResults | null>(null);
  useEffect(() => { api.get<MafiaResults>(`/api/mafia/tv/${token}/results`).then(setR).catch(() => undefined); }, [token, rolesRevealed]);
  if (!r) return null;
  return (
    <div className={cn('grid h-full gap-12', portrait ? 'grid-cols-1 content-start' : 'grid-cols-[1fr_1fr]')}>
      <div className="flex items-center [&_.font-display]:text-7xl [&_p]:text-3xl"><div className="w-full"><WinnerBanner team={r.winningTeam ?? 'NONE'} mafiaCount={r.players.filter((p) => p.role === 'MAFIA').length} /></div></div>
      <div className="glass overflow-hidden rounded-[2rem] p-8">
        <div className="text-xl uppercase tracking-[0.3em] text-white/60">{rolesRevealed ? 'Who was who' : 'Final roster'}</div>
        <ul className={cn('mt-5 grid', rosterDensity(r.players.length).list)}>
          {r.players.map((p) => (
            <li key={p.name} className={cn('flex min-w-0 items-center rounded-xl bg-white/5', rosterDensity(r.players.length).item)}>
              <span className={cn('min-w-0 truncate', !p.alive && 'text-white/45 line-through')}>{p.name}</span><RoleBadge role={p.role} className="ml-auto" />
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
