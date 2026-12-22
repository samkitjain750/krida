import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

type StripGame = 'bingo' | 'npat' | 'ocho';

const MOTIF: Record<StripGame, ReactNode> = {
  bingo: (
    <span className="flex gap-1.5">
      {(['#ff3d7f', '#ffd23f', '#3de0ff'] as const).map((c, i) => (
        <span key={c} className="kt-ball2d relative size-9 text-sm" style={{ ['--c' as string]: c }}>{[7, 23, 42][i]}</span>
      ))}
    </span>
  ),
  npat: <span className="npat-tile font-show grid size-12 -rotate-6 place-items-center rounded-xl text-3xl">K</span>,
  ocho: (
    <span className="relative block h-12 w-16">
      {(['#E34245', '#E8BF37', '#1679D8'] as const).map((c, i) => (
        <span key={c} className="absolute bottom-0 left-1/2 -ml-4 h-11 w-8 rounded-md border-2 border-white shadow" style={{ background: c, transform: `rotate(${(i - 1) * 16}deg)`, transformOrigin: '50% 120%' }} />
      ))}
    </span>
  ),
};

/** Join-page title banner in each game's own look (arcade Bingo, notebook NPAT, card-room Ocho). */
export function GameStrip({ game, title, className }: { game: StripGame; title: string; className?: string }) {
  return (
    <div className={cn('flex items-center justify-between gap-3 overflow-hidden rounded-3xl border-2 px-5 py-4 shadow-[0_16px_40px_-18px_rgba(0,0,0,.8)]',
      game === 'bingo' && 'theme-bingo border-[#ff5f97]/40', game === 'npat' && 'theme-npat border-[#d9c48c]', game === 'ocho' && 'theme-ocho border-[#E8BD57]/35', className)}>
      <h1 className="font-show min-w-0 text-4xl leading-none sm:text-5xl">{title}</h1>
      <span aria-hidden="true" className="shrink-0">{MOTIF[game]}</span>
    </div>
  );
}
