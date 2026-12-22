import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { KridaMark, KridaWordmark } from '@/components/brand/Brand';
import { pageShell } from '@/lib/layout';
import { cn } from '@/lib/utils';

/**
 * Compact sticky header for player-facing pages: optional back arrow, the Krida logo (links home) and a
 * right-hand slot. 56 px tall, respects the notch (safe-area), every target is at least 44 px.
 * Parent should use px-3 (sm:px-5) so the negative margins cancel to a full-bleed bar.
 */
export function PublicHeader({ back, right, className }: { back?: string; right?: ReactNode; className?: string }) {
  return (
    <header className={cn('sticky top-0 z-40 -mx-3 border-b border-gold-500/30 bg-navy-950 px-2 pt-[env(safe-area-inset-top,0px)] shadow-[0_2px_12px_rgba(0,0,0,0.45)] sm:-mx-5 sm:px-3', className)}>
      <div className={cn(pageShell, 'flex h-14 items-center gap-1 !px-0')}>
        {back && (
          <Link to={back} aria-label="Back" className="grid size-11 shrink-0 place-items-center rounded-full text-white/80 hover:bg-white/5 hover:text-white">
            <ArrowLeft className="size-5" />
          </Link>
        )}
        <Link to="/" aria-label="Krida home" className={cn('flex min-h-11 min-w-0 items-center gap-2 rounded-lg pr-2', !back && 'pl-2')}>
          <KridaMark className="size-8 shrink-0" />
          <KridaWordmark className="h-6 text-white" />
        </Link>
        <div className="ml-auto flex shrink-0 items-center gap-1">{right}</div>
      </div>
    </header>
  );
}
