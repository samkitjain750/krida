import { cn } from '@/lib/utils';
import { OchoCardBack, OchoCardFace, OCHO_COLOR, type OchoCardSize, type OchoColor } from './OchoCard';

export function OchoTableCenter({
  top,
  currentColor,
  direction,
  isMyTurn,
  status,
  waitingName,
  onDraw,
  canDraw,
  drawBusy,
  pendingDraw,
  lastAction,
  pileSize = 'lg',
  discardSize = 'xl',
}: {
  top: { id: string; color: string | null; rank: string; label: string } | null;
  currentColor: string | null;
  direction: number;
  isMyTurn: boolean;
  status: string;
  waitingName?: string | null;
  onDraw?: () => void;
  canDraw?: boolean;
  drawBusy?: boolean;
  pendingDraw?: number;
  lastAction?: string | null;
  pileSize?: OchoCardSize;
  discardSize?: OchoCardSize;
}) {
  const suit = currentColor && OCHO_COLOR[currentColor as OchoColor];
  const playing = status === 'IN_PROGRESS';
  const pending = pendingDraw && pendingDraw > 0 ? pendingDraw : 0;
  const cw = direction >= 0;

  // Prefer a short turn line over a long "Game started · …" once play is underway.
  let statusLine: string | null = null;
  if (playing) {
    if (isMyTurn) {
      statusLine = pending > 0 ? `Your turn · draw ${pending} or stack` : 'Your turn';
    } else if (lastAction && !/^game started/i.test(lastAction)) {
      statusLine = lastAction;
    } else if (waitingName) {
      statusLine = `${waitingName}'s turn`;
    } else {
      statusLine = lastAction ?? null;
    }
  }

  return (
    <div className="relative mx-auto flex w-full max-w-[19rem] flex-col items-center sm:max-w-[23rem]">
      {suit && (
        <div
          aria-hidden
          className="pointer-events-none absolute left-1/2 top-[42%] h-32 w-52 -translate-x-1/2 -translate-y-1/2 rounded-[3rem] opacity-30 blur-2xl sm:h-40 sm:w-60"
          style={{ background: suit }}
        />
      )}

      <div className="relative flex items-center justify-center gap-5 px-6 py-2 sm:gap-8 sm:px-8 sm:py-3">
        <svg
          className="pointer-events-none absolute inset-0 h-full w-full text-white/30"
          viewBox="0 0 220 140"
          aria-hidden
        >
          <defs>
            <marker id="ocho-arrow" markerWidth="7" markerHeight="7" refX="5" refY="3.5" orient="auto">
              <path d="M0,0 L7,3.5 L0,7 Z" fill="currentColor" />
            </marker>
          </defs>
          {cw ? (
            <>
              <path d="M42 34 C78 10, 142 10, 178 34" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" markerEnd="url(#ocho-arrow)" />
              <path d="M178 106 C142 130, 78 130, 42 106" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" markerEnd="url(#ocho-arrow)" />
            </>
          ) : (
            <>
              <path d="M178 34 C142 10, 78 10, 42 34" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" markerEnd="url(#ocho-arrow)" />
              <path d="M42 106 C78 130, 142 130, 178 106" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" markerEnd="url(#ocho-arrow)" />
            </>
          )}
        </svg>

        <div className="relative z-[1]">
          <div className="relative">
            <OchoCardBack size={pileSize} stacked className="pointer-events-none absolute -left-1.5 -top-1.5 opacity-90" />
            <OchoCardBack
              size={pileSize}
              interactive={playing}
              disabled={!canDraw || drawBusy}
              onClick={canDraw && !drawBusy ? onDraw : undefined}
            />
          </div>
        </div>

        <div className="relative z-[1]">
          {top ? (
            <div key={top.id} className="ocho-fly-in">
              <OchoCardFace color={top.color} rank={top.rank} label={top.label} size={discardSize} />
            </div>
          ) : (
            <div className="grid h-[7.5rem] w-[5rem] place-items-center rounded-xl border border-dashed border-white/20 text-sm text-white/40 sm:h-[10.125rem] sm:w-[6.75rem]">
              —
            </div>
          )}
        </div>

        {pending > 0 && (
          <span className="absolute -top-0.5 right-1 z-[2] rounded-full bg-[#F0C14A] px-2.5 py-0.5 text-xs font-black text-[#1a1f26] shadow-lg sm:right-2">
            +{pending}
          </span>
        )}
      </div>

      {statusLine && (
        <p
          className={cn(
            'mt-2 max-w-[18rem] truncate px-3 text-center text-sm font-medium sm:max-w-[22rem] sm:text-[0.95rem]',
            isMyTurn ? 'text-[#F0C14A]' : 'text-white/80',
          )}
        >
          {statusLine}
        </p>
      )}
    </div>
  );
}
