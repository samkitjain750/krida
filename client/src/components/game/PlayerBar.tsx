import type { ReactNode } from 'react';
import { ArrowLeft } from 'lucide-react';
import { ConnectionPill } from '@/components/game/ConnectionPill';
import { pageShell } from '@/lib/layout';
import { cn } from '@/lib/utils';

/** @deprecated Prefer `pageShell` from `@/lib/layout`. */
export const playerShell = pageShell;

/** Sticky player header: back + identity + live. */
export function PlayerBar({
  title,
  subtitle,
  connected,
  onBack,
  backLabel = 'Home',
  extra,
  className,
  tone = 'bingo',
}: {
  title: string;
  subtitle?: string;
  connected?: boolean;
  onBack: () => void;
  backLabel?: string;
  extra?: ReactNode;
  className?: string;
  tone?: 'bingo' | 'mafia';
}) {
  return (
    <header
      className={cn(
        // Solid fill (not /95 + blur): iOS Chrome paints translucent sticky bars under its toolbar.
        'sticky top-0 z-40 border-b border-gold-500/30 pt-[env(safe-area-inset-top,0px)] shadow-[0_2px_12px_rgba(0,0,0,0.45)]',
        tone === 'mafia' ? 'bg-black' : 'bg-navy-950',
        className,
      )}
    >
      <div className={cn(playerShell, 'flex h-14 items-center gap-1 px-2 sm:px-5 lg:px-8')}>
        <button
          type="button"
          aria-label={backLabel}
          title={backLabel}
          onClick={onBack}
          className="grid size-11 shrink-0 place-items-center rounded-full text-white hover:bg-white/10"
        >
          <ArrowLeft className="size-5" />
        </button>
        <div className="min-w-0 flex-1">
          <div className="truncate text-base font-semibold leading-tight text-white">{title}</div>
          {subtitle ? <div className="truncate text-xs text-white/60">{subtitle}</div> : null}
        </div>
        {extra}
        {connected != null ? <ConnectionPill connected={connected} compact className="shrink-0" /> : null}
      </div>
    </header>
  );
}

/** Content column for player screens — full usable width, responsive padding. */
export const playerPage = cn(playerShell, 'pb-[max(1.5rem,env(safe-area-inset-bottom))]');
