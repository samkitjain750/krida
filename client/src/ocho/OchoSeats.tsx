import { cn } from '@/lib/utils';

export type OppFlash = 'skip' | 'reverse' | 'stack' | 'play' | null;

export interface OppPlayer {
  id: number;
  name: string;
  handCount: number;
  calledLast: boolean;
  isTurn: boolean;
  isMe: boolean;
}

type Slot = 'top' | 'top-left' | 'top-right' | 'left' | 'right' | 'mid-left' | 'mid-right';

/** Plato-style seat map: current player always stays at the bottom. */
function slotsFor(count: number): Slot[] {
  if (count <= 1) return ['top'];
  if (count === 2) return ['top-left', 'top-right'];
  if (count === 3) return ['left', 'top', 'right'];
  if (count === 4) return ['left', 'top-left', 'top-right', 'right'];
  if (count === 5) return ['left', 'top-left', 'top', 'top-right', 'right'];
  return ['mid-left', 'top-left', 'top', 'top-right', 'mid-right', 'right'].slice(0, count) as Slot[];
}

const SLOT_CLASS: Record<Slot, string> = {
  top: 'left-1/2 top-0 -translate-x-1/2',
  'top-left': 'left-[12%] top-0 sm:left-[16%]',
  'top-right': 'right-[12%] top-0 sm:right-[16%]',
  left: 'left-[1%] top-[42%] -translate-y-1/2 sm:left-[3%]',
  right: 'right-[1%] top-[42%] -translate-y-1/2 sm:right-[3%]',
  'mid-left': 'left-[2%] top-[18%] sm:left-[5%]',
  'mid-right': 'right-[2%] top-[18%] sm:right-[5%]',
};

function initials(name: string) {
  const parts = name.trim().split(/\s+/).slice(0, 2);
  return parts.map((p) => p[0]?.toUpperCase() ?? '').join('') || '?';
}

/** Compact fanned card-backs above / beside a seat. */
function EdgeHand({ count, side }: { count: number; side: Slot }) {
  if (count <= 0) return null;
  const n = Math.min(count, 7);
  const vertical = side === 'left' || side === 'right' || side === 'mid-left' || side === 'mid-right';
  return (
    <div
      className={cn(
        'pointer-events-none relative',
        vertical ? 'h-[4.75rem] w-8 sm:h-[5.5rem] sm:w-9' : 'mb-0.5 h-8 w-[4.75rem] sm:h-9 sm:w-[5.75rem]',
      )}
      aria-hidden
    >
      {Array.from({ length: n }).map((_, i) => {
        const mid = (n - 1) / 2;
        const spread = (i - mid) * (vertical ? 4 : 6);
        const rot = vertical
          ? (side === 'left' || side === 'mid-left' ? 90 : -90) + (i - mid) * 3
          : (i - mid) * 3.5;
        return (
          <div
            key={i}
            className="absolute rounded-[0.3rem] border border-[#E8BD57]/80 bg-[#0B1B3A] shadow-md"
            style={{
              width: '1.3rem',
              height: '1.85rem',
              left: vertical ? '50%' : `calc(50% + ${spread}px)`,
              top: vertical ? `calc(50% + ${spread}px)` : '50%',
              transform: `translate(-50%, -50%) rotate(${rot}deg)`,
              zIndex: i + 1,
              backgroundImage: 'linear-gradient(145deg, #1a2744 0%, #0B1B3A 100%)',
            }}
          />
        );
      })}
    </div>
  );
}

export function SeatChip({ p, flash, slot = 'top', compact }: {
  p: OppPlayer; flash?: OppFlash; slot?: Slot; compact?: boolean;
}) {
  const skipHit = flash === 'skip' && p.isTurn;
  const topish = slot === 'top' || slot === 'top-left' || slot === 'top-right';
  return (
    <div
      className={cn(
        'flex items-center gap-1.5 transition duration-300',
        topish ? 'flex-col' : slot === 'left' || slot === 'mid-left' ? 'flex-row' : 'flex-row-reverse',
        p.isTurn && 'scale-[1.03]',
        skipHit && 'brightness-125',
      )}
    >
      <EdgeHand count={p.handCount} side={slot} />
      <div className={cn('flex items-center gap-1.5', topish && 'flex-col gap-0.5')}>
        <div className="relative">
          <div
            className={cn(
              'grid place-items-center rounded-full border-[2.5px] font-display font-bold text-[#1a1f26]',
              compact ? 'size-9 text-xs' : 'size-10 text-sm sm:size-11 sm:text-base',
              p.isTurn
                ? 'ocho-turn-ring border-[#F0C14A] bg-[#F0C14A]'
                : 'border-white/35 bg-[#A8B0BA]',
              skipHit && 'ring-2 ring-white/80',
            )}
          >
            {initials(p.name)}
          </div>
          <span className="absolute -bottom-0.5 -right-0.5 size-2.5 rounded-full bg-[#34D399] ring-2 ring-[#2A3038]" title="Online" />
        </div>
        <div className={cn('flex items-center gap-1.5', topish && 'flex-col gap-0')}>
          <div className={cn(
            'max-w-[5.25rem] truncate text-center text-[0.7rem] font-semibold sm:max-w-[6.5rem] sm:text-xs',
            p.isTurn ? 'text-[#F0C14A]' : 'text-white/95',
          )}>
            {p.name}
          </div>
          <span className="font-display text-lg font-black tabular-nums leading-none text-[#F0C14A] sm:text-xl">
            {p.handCount}
          </span>
        </div>
      </div>
    </div>
  );
}

/** Opponents around the table. 1–2 opponents use a balanced top row; more use absolute seats. */
export function OchoSeats({ players, flash }: { players: OppPlayer[]; flash?: OppFlash }) {
  const others = players.filter((p) => !p.isMe);
  if (!others.length) {
    return (
      <div className="pointer-events-none absolute inset-x-0 top-2 text-center text-xs text-white/45">
        Waiting for opponents…
      </div>
    );
  }

  // 1–2 opponents: even top row (fixes the uneven left/right absolute placement).
  if (others.length <= 2) {
    return (
      <div className="pointer-events-none absolute inset-x-0 top-0 z-10 flex justify-evenly px-8 sm:px-14">
        {others.map((p) => (
          <SeatChip key={p.id} p={p} flash={flash} slot="top" />
        ))}
      </div>
    );
  }

  const slots = slotsFor(others.length);
  return (
    <>
      {others.map((p, i) => (
        <div key={p.id} className={cn('pointer-events-none absolute z-10', SLOT_CLASS[slots[i] ?? 'top'])}>
          <SeatChip p={p} flash={flash} slot={slots[i] ?? 'top'} />
        </div>
      ))}
    </>
  );
}

/** Compact strip used in lobby waiting state. */
export function OchoOpponents({
  players,
  lastAction,
}: {
  players: OppPlayer[];
  lastAction?: string | null;
  flash?: OppFlash;
}) {
  const others = players.filter((p) => !p.isMe);
  if (!others.length) {
    return <div className="py-1 text-center text-xs text-white/50">Waiting for opponents…</div>;
  }
  return (
    <section className="relative w-full px-1">
      <div className="flex flex-wrap items-start justify-center gap-x-6 gap-y-3">
        {others.map((p) => <SeatChip key={p.id} p={p} slot="top" />)}
      </div>
      {lastAction && (
        <div className="mt-3 flex justify-center">
          <span className="max-w-full truncate px-3 text-center text-sm text-white/80">
            {lastAction}
          </span>
        </div>
      )}
    </section>
  );
}
