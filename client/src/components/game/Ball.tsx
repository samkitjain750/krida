import { cn, letterFor } from '@/lib/utils';

/** Large called-number display: gold ball with B/I/N/G/O letter. Re-animates when `animKey` changes. */
export function CalledBall({ number, size = 'md', animKey, className }: { number: number | null; size?: 'sm' | 'md' | 'lg' | 'xl' | 'tv'; animKey?: string | number; className?: string }) {
  const dims = {
    sm: 'size-24 text-4xl', md: 'size-36 text-6xl', lg: 'size-48 text-7xl', xl: 'size-64 text-8xl', tv: 'size-[26rem] text-[11rem]',
  }[size];
  const letterSize = { sm: 'text-sm', md: 'text-xl', lg: 'text-2xl', xl: 'text-3xl', tv: 'text-6xl' }[size];
  if (number === null) {
    return (
      <div className={cn('rounded-full ball-navy border-4 border-gold-500/40 grid place-items-center text-white/60 shadow-2xl', dims, className)}>
        <span className={cn('font-display', letterSize)}>Ready</span>
      </div>
    );
  }
  return (
    <div key={animKey ?? number} className={cn('relative rounded-full ball grid place-items-center animate-ball-in animate-glow border-4 border-white/70', dims, className)} role="img" aria-label={`${letterFor(number)} ${number}`}>
      <div className="absolute inset-[12%] rounded-full border-2 border-navy-900/15" />
      <div className="flex flex-col items-center leading-none">
        <span className={cn('font-bold tracking-widest text-gold-600', letterSize)}>{letterFor(number)}</span>
        <span className="num font-extrabold text-navy-900 -mt-1">{number}</span>
      </div>
    </div>
  );
}

export function MiniBall({ number, highlight, className }: { number: number; highlight?: boolean; className?: string }) {
  return (
    <div className={cn('num shrink-0 rounded-full grid place-items-center font-bold leading-none',
      highlight ? 'ball text-navy-900' : 'bg-navy-700 text-white border border-gold-500/30', className)}>
      <span className="text-[max(0.6em,12px)] opacity-75 -mb-0.5">{letterFor(number)}</span>
      <span>{number}</span>
    </div>
  );
}
