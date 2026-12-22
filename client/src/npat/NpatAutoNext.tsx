import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

/** 3s pause then 5s countdown before auto next round. */
export function autoNextSecsLeft(nextRoundAt: string | null | undefined, nowMs: number) {
  if (!nextRoundAt) return null;
  return Math.max(0, Math.ceil((new Date(nextRoundAt).getTime() - nowMs) / 1000));
}

export function NpatAutoNextPanel({
  nextRoundAt,
  autoNextRound,
  countdownSec = 5,
  nowMs,
  canControl,
  busy,
  onStartNow,
  onToggleAuto,
  className,
}: {
  nextRoundAt: string | null | undefined;
  autoNextRound: boolean;
  countdownSec?: number;
  nowMs: number;
  canControl: boolean;
  busy?: boolean;
  onStartNow: () => void;
  onToggleAuto: (enabled: boolean) => void;
  className?: string;
}) {
  const left = autoNextSecsLeft(nextRoundAt, nowMs);
  const inCountdown = left != null && left > 0 && left <= countdownSec;
  const inPause = left != null && left > countdownSec;

  return (
    <div className={cn('space-y-3', className)}>
      {inPause && (
        <p className="text-center text-sm text-white/70">
          Next round starts after a short pause…
        </p>
      )}
      {inCountdown && (
        <div className="rounded-2xl bg-gold-500/15 px-4 py-4 text-center ring-1 ring-gold-400/35">
          <div className="text-xs font-semibold uppercase tracking-[0.25em] text-gold-300/80">Next round in</div>
          <div className="mt-1 font-display text-5xl font-bold tabular text-gold-300">{left}</div>
        </div>
      )}
      {left === 0 && nextRoundAt && (
        <p className="flex items-center justify-center gap-2 text-sm text-white/60">
          <Loader2 className="size-4 animate-spin" /> Starting next round…
        </p>
      )}
      {!nextRoundAt && autoNextRound && (
        <p className="text-center text-sm text-white/55">
          Auto-start is on — next round will begin shortly…
        </p>
      )}
      {!autoNextRound && (
        <p className="text-center text-sm text-white/55">Auto-start is off — host will start the next round.</p>
      )}

      {canControl && (
        <div className="grid gap-2">
          {!autoNextRound && (
            <Button size="lg" className="w-full" disabled={busy} onClick={onStartNow}>
              {busy ? <Loader2 className="animate-spin" /> : null}
              Next round
            </Button>
          )}
          <Button
            size="lg"
            variant="outline"
            className="w-full border-white/20"
            disabled={busy}
            onClick={() => onToggleAuto(!autoNextRound)}
          >
            {autoNextRound ? 'Turn off auto-start' : 'Turn on auto-start'}
          </Button>
        </div>
      )}
    </div>
  );
}
