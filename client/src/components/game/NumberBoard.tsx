import { cn, LETTERS } from '@/lib/utils';

/** 1–75 board laid out as five B/I/N/G/O bands of fifteen round balls. */
export function NumberBoard({ called, current, size = 'md', className }: { called: Set<number>; current?: number | null; size?: 'sm' | 'md' | 'tv'; className?: string }) {
  const s = {
    sm: { band: 'gap-1.5 rounded-xl p-1', letter: 'size-7 text-sm', grid: 'gap-[2px]', ball: 'text-xs tracking-tighter' },
    md: { band: 'gap-1.5 rounded-xl p-1 sm:gap-2 sm:rounded-2xl sm:p-1.5', letter: 'size-7 text-base sm:size-9 sm:text-lg', grid: 'gap-[2px] sm:gap-1', ball: 'text-xs tracking-tighter sm:text-sm sm:tracking-tight' },
    tv: { band: 'gap-5 rounded-3xl p-3', letter: 'size-24 text-6xl', grid: 'gap-2.5', ball: 'text-[2.1rem]' },
  }[size];
  return (
    <div className={cn('flex min-w-0 flex-col', size === 'tv' ? 'gap-3' : 'gap-1.5', className)} role="table" aria-label="Called numbers board">
      {LETTERS.map((L, row) => (
        <div key={L} className={cn('flex items-center border border-white/[0.07] bg-white/[0.03]', s.band)} role="row">
          <div className={cn('grid shrink-0 place-items-center rounded-full border border-gold-500/50 bg-navy-950/60 font-display font-bold gold-text', s.letter)}>{L}</div>
          <div className={cn('grid min-w-0 flex-1', s.grid)} style={{ gridTemplateColumns: 'repeat(15, minmax(0, 1fr))' }}>
            {Array.from({ length: 15 }, (_, i) => row * 15 + i + 1).map((n) => {
              const isCalled = called.has(n);
              const isCurrent = current === n;
              return (
                <div
                  key={n}
                  role="cell"
                  aria-label={`${n}${isCurrent ? ' current' : isCalled ? ' called' : ''}`}
                  className={cn('num grid aspect-square place-items-center rounded-full font-semibold leading-none tracking-tight transition-all duration-500', s.ball,
                    isCurrent ? 'ball z-10 scale-125 font-extrabold text-navy-900 ring-2 ring-gold-300 shadow-[0_0_22px_rgba(230,200,119,.85)]'
                      : isCalled ? 'bg-gradient-to-b from-gold-300 to-gold-500 text-navy-950 shadow-[inset_0_1px_0_rgba(255,255,255,.45),0_1px_3px_rgba(0,0,0,.35)]'
                        : 'bg-navy-950/40 text-white/30 ring-1 ring-inset ring-white/10')}
                >
                  {n}
                </div>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}
