import { Crown, Equal, Medal } from 'lucide-react';
import { cn } from '@/lib/utils';

export type NpatEndedRow = {
  playerId: number;
  name: string;
  score: number;
};

/** Competition rank: 1 + how many players scored strictly higher. */
export function npatPlace(rows: NpatEndedRow[], playerId: number) {
  const mine = rows.find((r) => r.playerId === playerId);
  if (!mine) return 0;
  return 1 + rows.filter((r) => r.score > mine.score).length;
}

export function NpatEndedPanel({
  rows,
  meId,
  footer,
}: {
  rows: NpatEndedRow[];
  meId?: number;
  footer?: string;
}) {
  const topScore = rows[0]?.score ?? 0;
  const winners = rows.filter((r) => r.score === topScore);
  const isTie = winners.length > 1;
  const iTied = meId != null && isTie && winners.some((w) => w.playerId === meId);
  const iWon = meId != null && !isTie && winners[0]?.playerId === meId;
  const myPlace = meId != null ? npatPlace(rows, meId) : 0;

  const headline = isTie
    ? (iTied ? 'You tied!' : "It's a tie!")
    : iWon
      ? 'You win!'
      : `${winners[0]?.name ?? 'Winner'} wins`;

  const winnerLabel = isTie
    ? winners.map((w) => w.name).join(' & ')
    : winners[0]?.name ?? '';

  return (
    <section className="relative w-full overflow-hidden rounded-[1.75rem] bg-gradient-to-b from-gold-500/15 to-navy-950/80 px-4 py-6 ring-1 ring-gold-400/20 sm:rounded-[2rem] sm:px-6 sm:py-8">
      <div className="pointer-events-none absolute inset-x-0 top-0 h-32 bg-[radial-gradient(ellipse_at_top,rgba(230,200,119,0.18),transparent_70%)]" />

      <div className="relative text-center">
        <div
          className={cn(
            'mx-auto mb-4 grid size-12 place-items-center rounded-full ring-1 sm:size-14',
            isTie ? 'bg-white/10 text-white ring-white/20' : 'bg-gold-400/20 text-gold-300 ring-gold-400/35',
          )}
        >
          {isTie
            ? <Equal className="size-6 sm:size-7" strokeWidth={2} />
            : <Crown className="size-6 sm:size-7" strokeWidth={1.75} />}
        </div>

        <p className="text-[0.7rem] font-semibold uppercase tracking-[0.35em] text-gold-300/85">
          Game over
        </p>
        <h2 className="mt-2 font-display text-4xl font-semibold leading-tight text-white sm:text-5xl">
          {headline}
        </h2>

        {!iWon && !iTied && myPlace > 0 && (
          <p className="mt-2 text-base text-white/60">
            You finished <span className="font-semibold text-gold-300">#{myPlace}</span>
          </p>
        )}

        <div className="mt-6">
          <p className="truncate text-sm font-medium text-gold-300/90 sm:text-base">
            {winnerLabel}
          </p>
          <p className="mt-1 font-display text-6xl font-bold tabular tracking-tight text-white sm:text-7xl">
            {topScore}
          </p>
          <p className="mt-1 text-xs uppercase tracking-[0.22em] text-white/40">
            {isTie ? 'points each' : 'points'}
          </p>
        </div>
      </div>

      <ol className="relative mt-8 space-y-1.5">
        {rows.map((r, i) => {
          const mine = meId != null && r.playerId === meId;
          const place = npatPlace(rows, r.playerId);
          const tiedFirst = isTie && r.score === topScore;
          return (
            <li
              key={r.playerId}
              className={cn(
                'flex items-center gap-3 rounded-2xl px-3.5 py-3',
                tiedFirst || place === 1
                  ? 'bg-gold-500/15'
                  : mine
                    ? 'bg-white/10'
                    : 'bg-white/[0.04]',
              )}
              style={{ animationDelay: `${80 + i * 70}ms` }}
            >
              <span
                className={cn(
                  'grid size-9 shrink-0 place-items-center rounded-full text-sm font-bold',
                  tiedFirst || place === 1
                    ? 'bg-gold-400 text-navy-950'
                    : place === 2
                      ? 'bg-white/20 text-white'
                      : place === 3
                        ? 'bg-coral/30 text-coral'
                        : 'bg-white/10 text-white/50',
                )}
              >
                {tiedFirst || place === 1
                  ? (isTie ? <Equal className="size-4" /> : <Crown className="size-4" />)
                  : place <= 3
                    ? <Medal className="size-4" />
                    : place}
              </span>
              <span className={cn('min-w-0 flex-1 truncate font-semibold', mine && 'text-gold-300')}>
                {r.name}{mine ? ' · you' : ''}
                {tiedFirst && isTie ? (
                  <span className="ml-2 text-xs font-medium uppercase tracking-wider text-gold-300/70">tie</span>
                ) : null}
              </span>
              <span className="tabular text-xl font-bold text-white">{r.score}</span>
            </li>
          );
        })}
      </ol>

      {footer ? (
        <p className="relative mt-5 text-center text-sm text-white/50">{footer}</p>
      ) : null}
    </section>
  );
}
