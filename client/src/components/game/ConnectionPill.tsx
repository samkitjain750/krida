import { Wifi, WifiOff } from 'lucide-react';
import { cn } from '@/lib/utils';

/** `compact`: on phones only the coloured dot/icon shows (the word appears from 400 px up); screen readers always get the text. */
export function ConnectionPill({ connected, className, compact }: { connected: boolean; className?: string; compact?: boolean }) {
  return (
    <span className={cn('inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold',
      connected ? 'bg-emerald-400/15 text-emerald-300' : 'bg-amber-400/20 text-amber-200 animate-pulse', className)} aria-live="polite">
      {connected ? <Wifi className="size-3.5" /> : <WifiOff className="size-3.5" />}
      <span className={compact ? 'sr-only min-[400px]:not-sr-only' : undefined}>{connected ? 'Live' : 'Reconnecting…'}</span>
    </span>
  );
}
