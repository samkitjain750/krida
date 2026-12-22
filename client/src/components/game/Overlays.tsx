import { useEffect, useRef, useState } from 'react';
import { useBodyScrollLock } from '@/hooks/useBodyScrollLock';
import { Dices, Hand, Trophy, XCircle } from 'lucide-react';
import { KridaMark } from '@/components/brand/Brand';
import type { BannerInfo, DrawInfo } from '@/lib/types';
import { cn } from '@/lib/utils';
import { fireConfetti } from './Celebration';

/** A banner that slides in at the top of every screen when someone calls a prize, or the host calls a claim wrong. */
export function AnnounceBanner({ banner, onClose, tv }: { banner: BannerInfo | null; onClose: () => void; tv?: boolean }) {
  useEffect(() => {
    if (!banner) return;
    const t = setTimeout(onClose, tv ? 9000 : 7000);
    return () => clearTimeout(t);
  }, [banner, onClose, tv]);
  if (!banner) return null;
  const wrong = banner.kind === 'wrong';
  return (
    <div key={banner.id} className={cn('pointer-events-none fixed inset-x-0 top-0 z-[55] flex justify-center px-4', tv ? 'pt-10' : 'pt-[calc(env(safe-area-inset-top)+4.5rem)]')} role="status" aria-live="assertive">
      <div className={cn('animate-rise flex items-center gap-4 rounded-full border-2 shadow-2xl backdrop-blur-md',
        tv ? 'px-12 py-6' : 'px-5 py-3',
        wrong ? 'border-red-400/70 bg-red-950/90 text-red-50' : 'border-gold-400/80 bg-navy-950/92 text-white')}>
        {wrong ? <XCircle className={cn('shrink-0 text-red-400', tv ? 'size-16' : 'size-7')} /> : <Hand className={cn('shrink-0 animate-bounce text-gold-400', tv ? 'size-16' : 'size-7')} />}
        <div className={cn('leading-tight', tv ? 'text-5xl' : 'text-lg')}>
          {wrong ? (
            <><b className="text-red-300">{banner.playerName}</b>'s <b>{banner.patternName}</b> claim was not correct. <span className="opacity-80">The prize is still open!</span></>
          ) : (
            <><b className="text-gold-300">{banner.playerName}</b> is calling <b>{banner.patternName}</b>! <span className="opacity-80">The host is checking…</span></>
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * The random draw. Every screen receives the same result from the server and plays the same
 * animation: names flicker faster, then slow down and lock in, one winner at a time.
 */
export function DrawOverlay({ draw, onDone, tv, myName, contained }: { draw: DrawInfo | null; onDone: () => void; tv?: boolean; myName?: string; contained?: boolean }) {
  useBodyScrollLock(!!draw && !contained);
  const [slots, setSlots] = useState<string[]>([]);
  const [locked, setLocked] = useState(0);
  const [revealed, setRevealed] = useState(false);
  const doneRef = useRef(onDone);
  doneRef.current = onDone;

  useEffect(() => {
    if (!draw) return;
    const { candidates, winners } = draw;
    const k = winners.length;
    const total = draw.durationMs;
    const lockAt = winners.map((_, i) => total * (0.5 + 0.5 * ((i + 1) / k)));
    const start = Date.now();
    let alive = true;
    let timer: ReturnType<typeof setTimeout>;
    const pick = (prev: string | undefined) => {
      if (candidates.length < 2) return candidates[0] ?? '';
      let n = prev;
      while (n === prev) n = candidates[Math.floor(Math.random() * candidates.length)];
      return n!;
    };
    setSlots(winners.map(() => pick(undefined)));
    setLocked(0);
    setRevealed(false);
    const tick = () => {
      if (!alive) return;
      const t = Date.now() - start;
      const nowLocked = lockAt.filter((x) => t >= x).length;
      setLocked(nowLocked);
      setSlots((prev) => winners.map((w, i) => (i < nowLocked ? w : pick(prev[i]))));
      if (nowLocked >= k) {
        setRevealed(true);
        fireConfetti(true);
        timer = setTimeout(() => doneRef.current(), tv ? 11000 : 8000);
        return;
      }
      const f = Math.min(1, t / total);
      timer = setTimeout(tick, 60 + 420 * f * f);
    };
    tick();
    return () => { alive = false; clearTimeout(timer); };
  }, [draw, tv]);

  if (!draw) return null;
  const iWon = !!myName && draw.winners.includes(myName);
  const iLost = !!myName && draw.candidates.includes(myName) && !iWon;
  return (
    <div className="krida-scroll fixed inset-0 z-[65] grid place-items-center overflow-y-auto overflow-x-hidden overscroll-contain bg-navy-950/92 p-6 backdrop-blur-md animate-in fade-in duration-500" role="alertdialog" aria-live="assertive" onClick={revealed && !tv ? onDone : undefined}>
      <div className={cn('relative w-full text-center', tv ? 'max-w-6xl' : 'max-w-md')}>
        <KridaMark className={cn('mx-auto text-gold-400', revealed ? 'animate-float' : 'animate-pulse', tv ? 'size-32' : 'size-14')} />
        <div className={cn('mt-3 inline-flex items-center gap-3 rounded-full border border-gold-500/50 bg-gold-500/10 px-6 py-2 font-semibold uppercase tracking-[0.25em] text-gold-300', tv ? 'text-4xl px-10 py-4' : 'text-sm')}>
          <Dices className={cn(!revealed && 'animate-spin', tv ? 'size-10' : 'size-5')} /> Random draw · {draw.patternName}
        </div>
        <p className={cn('mt-5 text-white/85', tv ? 'text-5xl' : 'text-lg')}>
          {revealed ? 'And the winner is…' : `${draw.candidates.length} players claimed at the same moment. Picking ${draw.winners.length === 1 ? 'one winner' : `${draw.winners.length} winners`} at random…`}
        </p>
        <div className={cn('mt-6 space-y-4')}>
          {slots.map((name, i) => {
            const done = i < locked;
            return (
              <div key={i} className={cn('rounded-3xl border-4 px-6 font-display font-bold transition-all duration-300',
                tv ? 'py-8 text-[6.5rem] leading-none' : 'py-5 text-4xl',
                done ? 'scale-105 border-gold-400 bg-gold-500/20 text-white shadow-[0_0_80px_rgba(230,200,119,.55)]' : 'border-white/20 bg-white/[0.06] text-white/70 blur-[0.5px]')}>
                <span className="block truncate">{name}</span>
              </div>
            );
          })}
        </div>
        <div className={cn('mt-6 flex flex-wrap justify-center gap-2', tv && 'gap-4')}>
          {draw.candidates.map((c) => {
            const w = draw.winners.includes(c);
            return (
              <span key={c} className={cn('rounded-full border px-4 py-1 transition-all duration-500', tv ? 'text-3xl px-7 py-2' : 'text-sm',
                revealed ? (w ? 'border-gold-400 bg-gold-500 text-navy-950 font-bold' : 'border-white/15 text-white/35') : 'border-white/25 text-white/80')}>
                {w && revealed && <Trophy className={cn('mr-1 inline', tv ? 'size-8' : 'size-4')} />}{c}
              </span>
            );
          })}
        </div>
        {revealed && (
          <p className={cn('mt-6 animate-rise font-semibold', tv ? 'text-5xl' : 'text-xl', iWon ? 'text-gold-300' : 'text-white/80')}>
            {iWon ? '🎉 You won! Please see the host.' : iLost ? 'Not picked this time. Better luck with the next prize!' : 'Congratulations to the winner!'}
          </p>
        )}
        {revealed && !tv && <p className="mt-6 text-sm text-white/55">Tap anywhere to continue</p>}
      </div>
    </div>
  );
}
