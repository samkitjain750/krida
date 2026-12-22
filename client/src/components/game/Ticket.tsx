import { Check, Star } from 'lucide-react';
import { cn, LETTERS } from '@/lib/utils';

interface TicketProps {
  grid: number[][];
  marks: Set<number>;
  onToggle?: (n: number) => void;
  disabled?: boolean;
  ticketNumber?: number;
  highlight?: Set<number>;
  compact?: boolean;
  pending?: Set<number>;
}

/** The player's 5×5 ticket. Marking is entirely manual — the ticket never marks itself. */
export function Ticket({ grid, marks, onToggle, disabled, ticketNumber, highlight, compact, pending }: TicketProps) {
  return (
    <div className={cn('rounded-3xl bg-ivory shadow-[0_30px_60px_-30px_rgba(0,0,0,.8)] border border-gold-500/40', compact ? 'p-2' : 'p-3 sm:p-4 phone-land:p-2')}>
      {ticketNumber !== undefined && !compact && (
        <div className="mb-2 flex items-center justify-between px-1 text-navy-900 phone-land:hidden">
          <span className="font-display text-xl font-semibold">Your Bingo Ticket</span>
          <span className="num rounded-full bg-navy-900 px-3 py-1 text-sm font-bold text-gold-300">No. {String(ticketNumber).padStart(2, '0')}</span>
        </div>
      )}
      <div className={cn('grid grid-cols-5', compact ? 'gap-1' : 'gap-1.5 sm:gap-2 phone-land:gap-1')}>
        {LETTERS.map((L) => (
          <div key={L} className={cn('grid place-items-center rounded-xl bg-navy-900 font-display font-bold text-gold-400', compact ? 'h-6 text-sm rounded-md' : 'h-11 text-3xl phone-land:h-8 phone-land:text-2xl')}>{L}</div>
        ))}
        {grid.flatMap((row, r) => row.map((n, c) => {
          const free = n === 0;
          const marked = free || marks.has(n);
          const hl = highlight?.has(n);
          const isPending = pending?.has(n);
          if (free) {
            return (
              <div key={`${r}-${c}`} className={cn('relative grid place-items-center rounded-xl bg-gradient-to-br from-gold-400 to-gold-600 text-navy-950', compact ? 'aspect-square rounded-md' : 'aspect-square')} aria-label="Free space, always marked">
                <div className="flex flex-col items-center leading-none">
                  <Star className={compact ? 'size-3' : 'size-6'} fill="currentColor" />
                  {!compact && <span className="mt-0.5 text-sm font-extrabold tracking-wider">FREE</span>}
                </div>
              </div>
            );
          }
          return (
            <button
              type="button"
              key={`${r}-${c}`}
              disabled={disabled || !onToggle}
              onClick={() => onToggle?.(n)}
              aria-pressed={marked}
              aria-label={`${n}${marked ? ', marked' : ''}`}
              className={cn(
                'num relative grid aspect-square place-items-center font-bold transition-all duration-200 disabled:cursor-default',
                compact ? 'rounded-md text-sm' : 'rounded-xl text-[1.65rem] sm:text-3xl',
                marked
                  ? 'bg-navy-900 text-white shadow-inner ring-2 ring-gold-500'
                  : 'bg-white text-navy-900 border-2 border-sand shadow-sm enabled:active:scale-95 enabled:hover:border-gold-400',
                hl && 'ring-4 ring-jade',
                isPending && 'opacity-60',
              )}
            >
              <span className="relative z-10">{n}</span>
              {marked && !compact && (
                <>
                  <span className="absolute inset-1.5 rounded-full border-[3px] border-gold-400/90 animate-in zoom-in-50 duration-200" />
                  <Check className="absolute right-1 top-1 size-4 text-gold-400" strokeWidth={3} />
                </>
              )}
            </button>
          );
        }))}
      </div>
    </div>
  );
}
