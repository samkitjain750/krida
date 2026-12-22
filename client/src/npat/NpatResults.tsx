import { useEffect } from 'react';
import { Crown, Equal, Medal } from 'lucide-react';
import { fireConfetti } from '@/components/game/Celebration';
import { cn } from '@/lib/utils';

export type ResultRow = { playerId: number; name: string; score: number };

/** Dense ranking: 1,1,3 when the top two are tied. */
export function placeRanks(rows: { score: number }[]) {
  const ranks: number[] = [];
  for (let i = 0; i < rows.length; i++) {
    if (i === 0 || rows[i]!.score !== rows[i - 1]!.score) ranks.push(i + 1);
    else ranks.push(ranks[i - 1]!);
  }
  return ranks;
}

export function topTied(rows: ResultRow[]) {
  if (!rows.length) return [] as ResultRow[];
  const top = rows[0]!.score;
  return rows.filter((r) => r.score === top);
}

function joinNames(names: string[]) {
  if (names.length <= 1) return names[0] ?? '';
  if (names.length === 2) return `${names[0]} & ${names[1]}`;
  return `${names.slice(0, -1).join(', ')} & ${names[names.length - 1]}`;
}

/**
 * Final NPAT board. Equal top scores are a draw — never a silent alphabetical “winner”.
 * Rematch/bonus is the host’s Play again, not a forced extra round.
 */
export function NpatResults({
  rows,
  meId,
  host = false,
}: {
  rows: ResultRow[];
  meId?: number;
  host?: boolean;
}) {
  const ranks = placeRanks(rows);
  // Signature moment: a burst of notebook-coloured confetti (pencil yellow, ink blue, margin red) once.
  useEffect(() => { if (rows.length) void fireConfetti(false, ['#f5b301', '#2b4aa8', '#e5484d', '#fdf8ea', '#9cc3e6']); }, [rows.length]);
  const tied = topTied(rows);
  const isDraw = tied.length > 1;
  const topScore = tied[0]?.score ?? 0;
  const iTied = meId != null && tied.some((t) => t.playerId === meId);
  const iWonAlone = !isDraw && meId != null && tied[0]?.playerId === meId;
  const myRank = meId != null ? ranks[rows.findIndex((r) => r.playerId === meId)] ?? 0 : 0;

  const headline = isDraw
    ? (iTied ? 'You tied!' : 'It’s a tie!')
    : (iWonAlone ? 'You win!' : `${tied[0]?.name ?? 'Winner'} wins`);

  const sub = isDraw
    ? (tied.length === 2
      ? joinNames(tied.map((t) => (t.playerId === meId ? `${t.name} (you)` : t.name)))
      : `${tied.length} players share first`)
    : (!iWonAlone && myRank > 0 ? `You finished #${myRank}` : null);

  return (
    <section className="relative w-full overflow-hidden rounded-[1.75rem] border border-gold-400/25 bg-gradient-to-b from-gold-500/20 via-navy-800/80 to-navy-950/90 p-4 shadow-[0_0_80px_-20px_rgba(230,200,119,0.55)] sm:rounded-[2rem] sm:p-6 lg:p-8">
      <div className="pointer-events-none absolute -left-16 -top-20 size-56 rounded-full bg-gold-400/20 blur-3xl animate-[npat-glow-pulse_4s_ease-in-out_infinite]" />
      <div className="pointer-events-none absolute -bottom-24 -right-10 size-48 rounded-full bg-coral/15 blur-3xl animate-[npat-glow-pulse_5s_ease-in-out_infinite_reverse]" />

      <div className="relative grid gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)] lg:items-start lg:gap-10">
        <div className="text-center animate-rise lg:text-left">
          <div className={cn(
            'mb-3 grid size-14 place-items-center rounded-full ring-2 animate-[npat-crown-bob_2.8s_ease-in-out_infinite] mx-auto lg:mx-0',
            isDraw ? 'bg-white/10 text-gold-300 ring-gold-400/35' : 'bg-gold-400/20 text-gold-300 ring-gold-400/40',
          )}>
            {isDraw ? <Equal className="size-7" strokeWidth={1.75} /> : <Crown className="size-7" strokeWidth={1.75} />}
          </div>
          <p className="text-xs font-semibold uppercase tracking-[0.35em] text-gold-300/90">
            {host ? 'Final results' : 'Game over'}
          </p>
          <h2 className="mt-2 font-display text-4xl font-semibold leading-tight text-white sm:text-5xl lg:text-6xl">
            {headline}
          </h2>
          {sub && (
            <p className="mt-2 text-base text-white/65 sm:text-lg">{sub}</p>
          )}

          <div className="mt-6 w-full animate-[npat-score-pop_700ms_cubic-bezier(0.2,0.9,0.25,1.15)_both]">
            <div className="rounded-3xl border border-gold-400/35 bg-navy-950/50 px-4 py-5 backdrop-blur-sm sm:px-6 sm:py-6">
              {isDraw ? (
                <ul className="space-y-1.5">
                  {tied.map((t) => (
                    <li key={t.playerId} className={cn(
                      'truncate font-display text-xl font-semibold sm:text-2xl',
                      t.playerId === meId ? 'text-gold-300' : 'text-white',
                    )}>
                      {t.name}{t.playerId === meId ? ' · you' : ''}
                    </li>
                  ))}
                </ul>
              ) : (
                <div className="truncate font-display text-2xl font-semibold text-gold-300 sm:text-3xl">{tied[0]?.name}</div>
              )}
              <div className="mt-2 font-display text-6xl font-bold tabular tracking-tight text-white sm:text-7xl">{topScore}</div>
              <div className="mt-1 text-sm uppercase tracking-[0.2em] text-white/45">
                {isDraw ? 'points each' : 'points'}
              </div>
            </div>
          </div>
        </div>

        <div className="relative min-w-0">
          <p className="mb-3 text-xs font-semibold uppercase tracking-[0.25em] text-white/45 lg:mt-1">Standings</p>
          <ol className="space-y-2">
            {rows.map((r, i) => {
              const mine = r.playerId === meId;
              const rank = ranks[i]!;
              const first = rank === 1;
              return (
                <li
                  key={r.playerId}
                  className={cn(
                    'flex items-center gap-3 rounded-2xl px-3.5 py-3 animate-rise sm:px-4 sm:py-3.5',
                    first ? 'bg-gold-500/20 ring-1 ring-gold-400/30' : mine ? 'bg-white/10' : 'bg-white/[0.04]',
                  )}
                  style={{ animationDelay: `${120 + i * 90}ms` }}
                >
                  <span className={cn(
                    'grid size-9 shrink-0 place-items-center rounded-full text-sm font-bold sm:size-10',
                    first ? 'bg-gold-400 text-navy-950'
                      : rank === 2 ? 'bg-white/20 text-white'
                        : rank === 3 ? 'bg-coral/30 text-coral'
                          : 'bg-white/10 text-white/50',
                  )}>
                    {first ? (isDraw ? <Equal className="size-4" /> : <Crown className="size-4" />)
                      : rank <= 3 ? <Medal className="size-4" /> : rank}
                  </span>
                  <span className={cn('min-w-0 flex-1 truncate font-semibold sm:text-lg', mine && 'text-gold-300')}>
                    {r.name}{mine ? ' · you' : ''}
                  </span>
                  {isDraw && first && (
                    <span className="text-xs font-semibold uppercase tracking-wider text-gold-300/80">tied</span>
                  )}
                  <span className="tabular text-xl font-bold text-white sm:text-2xl">{r.score}</span>
                </li>
              );
            })}
          </ol>

          <p className="mt-5 text-center text-sm text-white/55 lg:text-left">
            {isDraw
              ? (host
                ? 'Draw at the top — tap Play again for a rematch if you want a decider.'
                : 'Draw at the top — stay put; host can Play again for a rematch.')
              : (host
                ? 'Same players stay seated for Play again.'
                : 'Stay put — host can tap Play again without anyone rejoining.')}
          </p>
        </div>
      </div>
    </section>
  );
}
