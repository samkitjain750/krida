import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useWakeLock } from '@/hooks/useWakeLock';
import { useParams, useSearchParams } from 'react-router-dom';
import { Maximize, PauseCircle, Trophy, Users, Volume2, VolumeX, Smartphone, Hash, UserRound } from 'lucide-react';
import { api, apiUrl } from '@/lib/api';
import { useLive } from '@/hooks/useLive';
import type { Announcement, BannerInfo, DrawInfo, PublicState, Results } from '@/lib/types';
import { STATUS_LABEL } from '@/lib/types';
import { BrandLockup, GoldDivider, KridaMark } from '@/components/brand/Brand';
import { CalledBall } from '@/components/game/Ball';
import { NumberBoard } from '@/components/game/NumberBoard';
import { Celebration } from '@/components/game/Celebration';
import { AnnounceBanner, DrawOverlay } from '@/components/game/Overlays';
import { ResultsView } from '@/components/game/ResultsView';
import { speakNumber } from '@/lib/sound';
import { cn } from '@/lib/utils';

/** Scales a fixed stage to fit the screen. Landscape uses 1920×1080; portrait uses 1080×1920. */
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

export default function TvPage() {
  useWakeLock(true); // a TV / laptop showing the game shouldn't go to sleep
  const [qs] = useSearchParams();
  const token = useParams().token ?? qs.get('t') ?? ''; // /tv?t=… (static hosting) or /tv/:token
  const stage = useStageScale();
  const [announcement, setAnnouncement] = useState<Announcement | null>(null);
  const [banner, setBanner] = useState<BannerInfo | null>(null);
  const [draw, setDraw] = useState<DrawInfo | null>(null);
  const [voice, setVoice] = useState(false);
  const [flash, setFlash] = useState(0);
  const [results, setResults] = useState<Results | null>(null);
  const voiceRef = useRef(voice);
  voiceRef.current = voice;

  const onEvent = useCallback((ev: string, p: any) => {
    if (ev === 'winner:announced') setAnnouncement(p as Announcement);
    if (ev === 'claim:announce') setBanner({ id: Date.now(), kind: 'claim', playerName: p.playerName, patternName: p.patternName });
    if (ev === 'claim:wrong') setBanner({ id: Date.now(), kind: 'wrong', playerName: p.playerName, patternName: p.patternName });
    if (ev === 'draw:start') setDraw(p as DrawInfo);
    if (ev === 'number:called' || ev === 'number:repeat') {
      if (ev === 'number:repeat') setFlash((x) => x + 1);
      if (voiceRef.current) speakNumber(p.letter, p.number);
    }
  }, []);

  const live = useLive<PublicState>({
    fetcher: () => api.get<PublicState>(`/api/tv/${token}/state`),
    auth: { role: 'tv', token },
    events: ['number:called', 'number:repeat', 'game:update', 'players:count', 'winner:announced', 'claim:announce', 'claim:wrong', 'draw:start'],
    onEvent,
    pollMs: 15000,
  });
  const s = live.data;
  const calledSet = useMemo(() => new Set(s?.called.map((c) => c.number) ?? []), [s?.called]);

  useEffect(() => {
    if (s && (s.game.status === 'COMPLETED' || s.game.status === 'CANCELLED')) api.get<Results>(`/api/tv/${token}/results`).then(setResults).catch(() => undefined);
  }, [s?.game.status, token]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="fixed inset-0 overflow-hidden bg-navy-950">
      <div
        className="absolute left-1/2 top-1/2 origin-center overflow-hidden"
        style={{ width: stage.w, height: stage.h, transform: `translate(-50%, -50%) scale(${stage.scale})` }}
      >
        <TvBackdrop />
        {!s ? (
          <div className="grid h-full place-items-center">
            <div className="text-center">
              <KridaMark className="mx-auto size-40 animate-float text-gold-400" />
              <div className="mt-6 font-display text-5xl text-white/80">{live.error ? live.error.message : 'Connecting to the game…'}</div>
            </div>
          </div>
        ) : (
          <div className={cn('relative flex h-full flex-col pb-10 pt-10', stage.portrait ? 'px-10' : 'px-16')}>
            <header className={cn('flex', stage.portrait ? 'flex-col items-start gap-4' : 'items-center justify-between')}>
              <BrandLockup size="lg" />
              <div className={stage.portrait ? 'text-left' : 'text-right'}>
                <div className="font-display text-4xl font-semibold text-white">{s.game.name}</div>
                <div className={cn('mt-2 flex items-center gap-6 text-2xl text-white/75', !stage.portrait && 'justify-end')}>
                  <span className="inline-flex items-center gap-2"><Users className="size-7 text-gold-300" /> {s.playerCount} players</span>
                  <span className={cn('rounded-full px-5 py-1.5 font-semibold', s.game.status === 'PAUSED' ? 'bg-amber-400/20 text-amber-200' : 'bg-gold-500/15 text-gold-200')}>{STATUS_LABEL[s.game.status]}</span>
                </div>
              </div>
            </header>
            <GoldDivider className="my-7" />

            {s.game.status === 'LOBBY' && <TvLobby s={s} token={token} portrait={stage.portrait} />}
            {(s.game.status === 'IN_PROGRESS' || s.game.status === 'PAUSED') && <TvGame s={s} calledSet={calledSet} flash={flash} portrait={stage.portrait} />}
            {(s.game.status === 'COMPLETED' || s.game.status === 'CANCELLED') && (
              <div className="flex flex-1 items-center">{results && <ResultsView results={results} tv />}</div>
            )}
          </div>
        )}
        <div className="absolute bottom-4 right-6 flex gap-2 opacity-30 transition hover:opacity-100">
          <button className="grid size-[max(4.5rem,44px)] place-items-center rounded-full bg-white/10 text-white" onClick={() => { setVoice((v) => !v); if (!voice && s?.current) speakNumber(s.current.letter, s.current.number); }} aria-label="Toggle voice">
            {voice ? <Volume2 className="size-8" /> : <VolumeX className="size-8" />}
          </button>
          <button className="grid size-[max(4.5rem,44px)] place-items-center rounded-full bg-white/10 text-white" onClick={() => void document.documentElement.requestFullscreen?.()} aria-label="Full screen"><Maximize className="size-8" /></button>
        </div>
        {!live.connected && s && <div className="absolute left-1/2 top-4 -translate-x-1/2 rounded-full bg-amber-400/25 px-6 py-2 text-xl text-amber-100 animate-pulse">Reconnecting…</div>}
      </div>
      <AnnounceBanner banner={banner} onClose={() => setBanner(null)} tv />
      <DrawOverlay draw={draw} onDone={() => setDraw(null)} tv />
      <Celebration announcement={announcement} onClose={() => setAnnouncement(null)} tv />
    </div>
  );
}

export function TvBackdrop() {
  return (
    <div aria-hidden="true" className="absolute inset-0">
      <div className="absolute inset-0" style={{ background: 'radial-gradient(1200px 700px at 15% 0%, rgba(201,162,74,.18), transparent 60%), radial-gradient(1000px 600px at 100% 100%, rgba(47,143,122,.16), transparent 60%), linear-gradient(180deg,#0b1b3a,#060f24)' }} />
      <div className="absolute inset-0 dot-pattern opacity-60" />
      <svg className="absolute bottom-0 left-0 h-[260px] w-full" viewBox="0 0 1920 260" preserveAspectRatio="none">
        <path fill="#163265" fillOpacity=".35" d="M0 190 C80 90 120 80 160 170 C200 60 250 40 300 160 C340 120 380 120 420 180 C500 50 560 40 620 170 C690 130 740 140 790 190 C870 80 920 70 1000 180 C1080 120 1130 125 1180 170 C1260 40 1320 50 1390 170 C1460 120 1510 125 1560 180 C1640 80 1700 75 1770 170 C1820 140 1870 150 1920 170 L1920 260 L0 260Z" />
      </svg>
    </div>
  );
}

function TvLobby({ s, token, portrait }: { s: PublicState; token: string; portrait?: boolean }) {
  return (
    <div className={cn('grid flex-1 items-center', portrait ? 'grid-cols-1 gap-10 content-start' : 'grid-cols-[640px_1fr] gap-20')}>
      <div className="flex flex-col items-center">
        {s.pin ? (
          <div className="rounded-[2rem] bg-white p-6 shadow-[0_40px_80px_-30px_rgba(0,0,0,.8)] ring-8 ring-gold-500/40">
            <img src={apiUrl(`/api/tv/${token}/qr.svg?v=${s.game.code}`)} alt="Scan to join" className={portrait ? 'size-[420px]' : 'size-[520px]'} />
          </div>
        ) : (
          <div className={cn('grid place-items-center rounded-[2rem] border-4 border-dashed border-white/20 text-center font-display text-5xl text-white/70', portrait ? 'size-[420px]' : 'size-[560px]')}>Joining is closed</div>
        )}
        <div className="mt-6 inline-flex items-center gap-3 text-3xl text-white/80"><Smartphone className="size-9 text-gold-300" /> Scan with your phone camera</div>
      </div>
      <div>
        <div className="text-3xl uppercase tracking-[0.4em] text-gold-300">Game PIN</div>
        <div className={cn('mt-2 flex', portrait ? 'justify-center gap-2' : 'gap-4')}>
          {(s.pin ?? '------').split('').map((d, i) => (
            <div key={i} className={cn('num grid place-items-center rounded-3xl bg-white/[0.08] font-bold text-white ring-2 ring-gold-500/40', portrait ? 'h-28 w-20 text-[4.5rem]' : 'h-44 w-32 text-[7rem]')}>{d}</div>
          ))}
        </div>
        <ol className={cn('space-y-5 text-white/90', portrait ? 'mt-8 text-3xl' : 'mt-12 text-4xl')}>
          <li className="flex items-center gap-5"><span className="grid size-16 place-items-center rounded-full bg-gold-500 font-bold text-navy-950">1</span> Scan the QR code</li>
          <li className="flex items-center gap-5"><span className="grid size-16 place-items-center rounded-full bg-gold-500 font-bold text-navy-950">2</span> Type the PIN and your name</li>
          <li className="flex items-center gap-5"><span className="grid size-16 place-items-center rounded-full bg-gold-500 font-bold text-navy-950">3</span> Get your ticket — wait for the first number!</li>
        </ol>
        <div className={cn('mt-10 flex gap-8', portrait ? 'flex-col items-stretch' : 'items-center gap-10')}>
          <div className="glass rounded-3xl px-10 py-6">
            <div className="text-2xl uppercase tracking-[0.3em] text-gold-300">Players</div>
            <div className="num whitespace-nowrap text-8xl font-bold text-white">{s.playerCount}<span className="text-4xl text-white/50"> / {s.game.maxPlayers}</span></div>
          </div>
          <div>
            <div className="text-2xl uppercase tracking-[0.3em] text-gold-300">Prizes tonight</div>
            <div className="mt-3 flex flex-wrap gap-3">
              {s.patterns.map((p) => <span key={p.code} className="rounded-full border-2 border-gold-500/50 px-6 py-2 text-3xl text-white">{p.name}</span>)}
            </div>
            {s.patterns.some((p) => p.code === 'ONE_LINE' || p.code === 'TWO_LINES') && <div className="mt-4 text-2xl text-white/70">A line is a full row or column. Diagonals don’t count.</div>}
          </div>
        </div>
      </div>
    </div>
  );
}

export function TvGame({ s, calledSet, flash, portrait }: { s: PublicState; calledSet: Set<number>; flash: number; portrait?: boolean }) {
  return (
    <div className={cn('grid flex-1', portrait ? 'grid-cols-1 gap-8 content-start' : 'grid-cols-[620px_1fr] gap-14')}>
      <div className="flex flex-col items-center justify-center">
        <div className="relative">
          <CalledBall number={s.current?.number ?? null} size="tv" animKey={`${s.current?.sequence}-${flash}`} />
          {s.game.status === 'PAUSED' && (
            <div className="absolute inset-0 grid place-items-center rounded-full bg-navy-950/70 backdrop-blur-sm">
              <div className="flex flex-col items-center text-amber-200"><PauseCircle className="size-28" /><span className="mt-2 font-display text-6xl">Paused</span></div>
            </div>
          )}
        </div>
        <div className="num mt-6 text-7xl font-extrabold text-white">{s.current ? `${s.current.letter} – ${s.current.number}` : 'Get ready…'}</div>
        <div className="mt-2 inline-flex items-center gap-2 text-3xl text-white/70"><Hash className="size-8" /> {s.game.callsMade} of 75 called</div>
      </div>
      <div className="flex flex-col">
        <NumberBoard called={calledSet} current={s.current?.number} size="tv" />
        <div className={cn('mt-auto items-end gap-8 pt-6', portrait ? 'flex flex-col' : 'grid grid-cols-[1fr_auto]')}>
          <div className="flex flex-wrap gap-4">
            {s.patterns.map((p) => (
              <span key={p.code} className={cn('inline-flex items-center gap-3 rounded-full px-7 py-3 text-3xl font-semibold', p.won ? 'bg-gold-500 text-navy-950' : 'border-2 border-gold-500/50 text-white')}>
                {p.won && <Trophy className="size-8" />}{p.name}
              </span>
            ))}
          </div>
          {s.winners.length > 0 && (
            <div className="glass max-w-[620px] rounded-3xl px-7 py-4">
              <div className="text-xl uppercase tracking-[0.3em] text-gold-300">Winners</div>
              <div className="mt-1 space-y-1">
                {s.winners.slice(-3).map((w) => (
                  <div key={w.id} className="flex items-center gap-3 text-3xl text-white"><UserRound className="size-7 text-gold-300" /><span className="truncate font-semibold">{w.playerName}</span><span className="text-gold-300">· {w.patternName}</span></div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
