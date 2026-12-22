import { Trophy, Users, Hash } from 'lucide-react';
import type { Results } from '@/lib/types';
import { GoldDivider } from '@/components/brand/Brand';
import { cn } from '@/lib/utils';

export function ResultsView({ results, tv }: { results: Results; tv?: boolean }) {
  return (
    <div className={cn('mx-auto w-full animate-rise', tv ? 'max-w-[1500px]' : 'max-w-3xl sm:max-w-5xl md:max-w-6xl lg:max-w-7xl')}>
      <div className="text-center">
        <div className={cn('uppercase tracking-[0.35em] text-gold-300', tv ? 'text-2xl' : 'text-sm')}>{results.status === 'CANCELLED' ? 'Game cancelled' : 'Final results'}</div>
        <h1 className={cn('mt-2 font-display font-semibold text-white', tv ? 'text-7xl' : 'text-4xl')}>{results.name}</h1>
        <div className={cn('mt-4 flex flex-wrap items-center justify-center gap-6 text-white/80', tv ? 'text-3xl' : 'text-base')}>
          <span className="inline-flex items-center gap-2"><Users className={tv ? 'size-8' : 'size-5'} /> {results.playerCount} players</span>
          <span className="inline-flex items-center gap-2"><Hash className={tv ? 'size-8' : 'size-5'} /> {results.callsMade} numbers called</span>
        </div>
      </div>
      <GoldDivider className="my-8" />
      <div className={cn('grid gap-4', tv ? 'grid-cols-2 gap-8' : 'sm:grid-cols-2')}>
        {results.patterns.map((p) => (
          <div key={p.code} className={cn('rounded-2xl glass', tv ? 'p-8' : 'p-5')}>
            <div className={cn('flex items-center gap-3 font-display font-semibold text-gold-300', tv ? 'text-5xl' : 'text-2xl')}>
              <Trophy className={tv ? 'size-12' : 'size-6'} /> {p.name}
            </div>
            <div className="mt-3 space-y-2">
              {p.winners.length === 0 && <div className={cn('text-white/55', tv ? 'text-3xl' : 'text-lg')}>No winner</div>}
              {p.winners.map((w, i) => (
                <div key={i} className={cn('flex items-center justify-between rounded-xl bg-white/5 px-4 py-2 text-white', tv ? 'text-4xl py-4' : 'text-xl')}>
                  <span className="font-semibold">{w.playerName}</span>
                  <span className={cn('text-white/60 tabular', tv ? 'text-2xl' : 'text-sm')}>Ticket {String(w.ticketNumber).padStart(2, '0')} · on call {w.callsAtWin}</span>
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
