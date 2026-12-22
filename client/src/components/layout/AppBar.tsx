import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, MoreHorizontal } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

type Variant = 'default' | 'navy' | 'outline' | 'ghost' | 'destructive' | 'success' | 'light';

export interface BarAction {
  key: string;
  label: string;
  icon?: ReactNode;
  onClick?: () => void;
  href?: string;
  external?: boolean;
  variant?: Variant;
  disabled?: boolean;
  /** Phones: 'bar' = always visible in the second row (keep to 1–3), 'sheet' = inside the ⋯ menu. */
  mobile?: 'bar' | 'sheet';
  /** Custom control (e.g. a switch row) shown instead of a button. */
  node?: ReactNode;
}

/**
 * Sticky header for host and God screens.
 *   Phones and tablets (< 1024 px): row 1 = back · one-line title + status pill · live dot · ⋯ ; row 2 = the 1–3 most
 *   important actions as full-width 44 px buttons; everything else sits in a popup under ⋯.
 *   Desktop (1024 px and up): one row with every action inline.
 */
export function AppBar({ back, backLabel = 'Back', title, status, live, actions = [], tone = 'bingo', children }: {
  back?: string; backLabel?: string; title: string; status?: ReactNode; live?: ReactNode; actions?: BarAction[]; tone?: 'bingo' | 'mafia'; children?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const bar = actions.filter((a) => a.mobile === 'bar');
  const sheet = actions.filter((a) => a.mobile !== 'bar');
  useEffect(() => {
    if (!open) return;
    const onPointer = (e: MouseEvent | TouchEvent) => {
      if (!menuRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', onPointer);
    document.addEventListener('touchstart', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onPointer);
      document.removeEventListener('touchstart', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);
  const btn = (a: BarAction, cls?: string, onDone?: () => void) => {
    if (a.node) return <div key={a.key} className={cls}>{a.node}</div>;
    const content = <>{a.icon}<span className="truncate">{a.label}</span></>;
    const click = () => { onDone?.(); a.onClick?.(); };
    return a.href
      ? <Button key={a.key} variant={a.variant ?? 'navy'} size="sm" asChild className={cls}>{a.external ? <a href={a.href} target="_blank" rel="noreferrer" onClick={onDone}>{content}</a> : <Link to={a.href} onClick={onDone}>{content}</Link>}</Button>
      : <Button key={a.key} variant={a.variant ?? 'navy'} size="sm" disabled={a.disabled} onClick={click} className={cls}>{content}</Button>;
  };
  return (
    <header className={cn('sticky top-0 z-40 border-b border-gold-500/40 pt-[env(safe-area-inset-top)] shadow-[0_2px_12px_rgba(0,0,0,0.55)]', tone === 'mafia' ? 'bg-black' : 'bg-navy-950')}>
      <div className="mx-auto flex h-14 w-full max-w-7xl items-center gap-1 px-2 sm:px-4">
        {back ? (
          <Link to={back} aria-label={backLabel} title={backLabel} className="grid size-11 shrink-0 place-items-center rounded-full text-white hover:bg-white/10"><ArrowLeft className="size-5" /></Link>
        ) : (
          <span className="size-2 shrink-0" aria-hidden />
        )}
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-base font-semibold leading-tight text-white sm:text-lg" title={title}>{title}</h1>
          {status && <div className="mt-0.5 flex min-w-0 items-center gap-1.5 text-xs text-gold-300 sm:text-sm">{status}</div>}
        </div>
        {live && <div className="shrink-0">{live}</div>}
        {/* desktop / tablet: everything inline */}
        <div className="hidden shrink-0 items-center gap-2 lg:flex">{actions.map((a) => btn(a))}</div>
        {/* phones: compact popup under ⋯ */}
        {sheet.length > 0 && (
          <div ref={menuRef} className="relative shrink-0 lg:hidden">
            <button
              type="button"
              aria-label="More actions"
              aria-expanded={open}
              aria-haspopup="menu"
              className="grid size-11 place-items-center rounded-full text-white/85 hover:bg-white/10"
              onClick={() => setOpen((v) => !v)}
            >
              <MoreHorizontal className="size-6" />
            </button>
            {open && (
              <div
                role="menu"
                aria-label="More actions"
                className="absolute right-0 top-full z-50 mt-1 w-56 origin-top-right rounded-2xl border border-gold-500/30 bg-navy-900 p-2 text-white shadow-2xl"
              >
                <div className="grid gap-1.5">{sheet.map((a) => btn(a, 'h-11 w-full justify-start text-base', () => setOpen(false)))}</div>
              </div>
            )}
          </div>
        )}
      </div>
      {bar.length > 0 && (
        <div className={cn('mx-auto grid w-full max-w-7xl gap-2 px-3 pb-2 lg:hidden', bar.length === 1 ? 'grid-cols-1' : bar.length === 2 ? 'grid-cols-2' : 'grid-cols-3')}>
          {bar.map((a) => btn(a, 'w-full min-w-0 px-2'))}
        </div>
      )}
      {children}
    </header>
  );
}

/** Small rounded status chip for the AppBar's second line. */
export function StatusPill({ children, tone = 'gold' }: { children: ReactNode; tone?: 'gold' | 'red' | 'green' | 'muted' }) {
  return (
    <span className={cn('inline-flex max-w-full shrink-0 items-center whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-semibold uppercase tracking-wide',
      tone === 'red' ? 'bg-red-500/20 text-red-200' : tone === 'green' ? 'bg-emerald-500/15 text-emerald-300' : tone === 'muted' ? 'bg-white/10 text-white/70' : 'bg-gold-400/15 text-gold-200')}>
      {children}
    </span>
  );
}
