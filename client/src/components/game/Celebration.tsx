import { useEffect } from 'react';
import { useBodyScrollLock } from '@/hooks/useBodyScrollLock';
import { vibrate } from '@/lib/haptics';
import { Trophy } from 'lucide-react';
import { KridaMark } from '@/components/brand/Brand';
import type { Announcement } from '@/lib/types';
import { cn } from '@/lib/utils';

/** Confetti burst. The library is downloaded only the first time someone actually wins. */
export async function fireConfetti(intense = false, palette?: string[]) {
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
  const confetti = (await import('canvas-confetti')).default;
  const colors = palette ?? ['#E6C877', '#C9A24A', '#FFFFFF', '#FF7A59', '#F1DC9E'];
  // Phones get a lighter burst (fewer particles, shorter) so the celebration never stutters.
  const small = window.matchMedia?.('(max-width: 640px)').matches;
  const end = Date.now() + (intense ? 2600 : 1400) * (small ? 0.7 : 1);
  (function frame() {
    confetti({ particleCount: (intense ? 7 : 4) - (small ? 2 : 0), angle: 60, spread: 70, origin: { x: 0, y: 0.7 }, colors, scalar: intense ? 1.3 : 1, disableForReducedMotion: true });
    confetti({ particleCount: (intense ? 7 : 4) - (small ? 2 : 0), angle: 120, spread: 70, origin: { x: 1, y: 0.7 }, colors, scalar: intense ? 1.3 : 1, disableForReducedMotion: true });
    if (Date.now() < end) requestAnimationFrame(frame);
  })();
}

/** Full-screen winner celebration overlay. */
export function Celebration({ announcement, isMe, onClose, tv, contained }: { announcement: Announcement | null; isMe?: boolean; onClose: () => void; tv?: boolean; contained?: boolean }) {
  useBodyScrollLock(!!announcement && !contained);
  useEffect(() => {
    if (!announcement) return;
    void fireConfetti(tv || isMe);
    if (isMe && !tv && !contained) vibrate('win');
    const t = setTimeout(onClose, tv ? 12000 : 9000);
    return () => clearTimeout(t);
  }, [announcement, isMe, onClose, tv, contained]);
  if (!announcement) return null;
  return (
    <div className="krida-scroll fixed inset-0 z-[60] grid place-items-center overflow-y-auto overscroll-contain bg-navy-950/85 backdrop-blur-md p-6 animate-in fade-in duration-500" onClick={onClose} role="alertdialog" aria-live="assertive">
      <div className={cn('relative w-full text-center animate-rise', tv ? 'max-w-6xl' : 'max-w-md')}>
        <KridaMark className={cn('mx-auto text-gold-400 animate-float', tv ? 'size-40' : 'size-20')} />
        <div className={cn('relative mx-auto mt-4 inline-block px-6 py-2', tv && 'px-10 py-4')}>
          {/* arcade marquee: a ring of bulbs around the word (decorative layer, masked to a border) */}
          <span aria-hidden="true" className="marquee-ring bulbs-chase pointer-events-none absolute inset-0" />
          <div className={cn('font-show gold-text tracking-wide', tv ? 'text-[10rem] leading-none' : 'text-7xl leading-tight')}>BINGO!</div>
        </div>
        <div className={cn('mx-auto mt-4 inline-flex items-center gap-3 rounded-full border border-gold-500/50 bg-gold-500/10 px-6 py-2 font-semibold uppercase tracking-[0.25em] text-gold-300', tv ? 'text-4xl px-10 py-4' : 'text-base')}>
          <Trophy className={tv ? 'size-10' : 'size-5'} /> {announcement.patternName}
        </div>
        <div className={cn('mt-6 font-display font-semibold text-white truncate', tv ? 'text-[7rem] leading-tight' : 'text-5xl')}>
          {isMe ? 'You won!' : announcement.playerName}
        </div>
        <p className={cn('mt-4 text-white/80', tv ? 'text-4xl' : 'text-xl')}>
          {isMe ? `Congratulations, ${announcement.playerName}! Please see the host.` : 'Congratulations to our winner!'}
        </p>
        {!tv && <p className="mt-8 text-base text-white/60">Tap anywhere to continue</p>}
      </div>
    </div>
  );
}
