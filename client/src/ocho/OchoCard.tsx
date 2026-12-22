import type { CSSProperties } from 'react';
import { cn } from '@/lib/utils';
import { KridaMark } from '@/components/brand/Brand';

/** Official Krida Ocho suit colours. */
export const OCHO_COLOR = {
  R: '#E34245',
  Y: '#E8BF37',
  G: '#15915A',
  B: '#1679D8',
} as const;

export type OchoColor = keyof typeof OCHO_COLOR;

/** Corner marks stay readable; centre glyphs stay compact so +2/+4 never fill the oval. */
const SIZE = {
  sm: { w: 'w-[3.35rem]', h: 'h-[5rem]', corner: 'text-[0.65rem]', center: 'text-sm', radius: 'rounded-[0.65rem]' },
  md: { w: 'w-[5rem]', h: 'h-[7.5rem]', corner: 'text-sm', center: 'text-lg', radius: 'rounded-xl' },
  lg: { w: 'w-[5.75rem]', h: 'h-[8.625rem]', corner: 'text-sm', center: 'text-xl', radius: 'rounded-2xl' },
  xl: { w: 'w-[6.75rem]', h: 'h-[10.125rem]', corner: 'text-base', center: 'text-2xl', radius: 'rounded-2xl' },
} as const;

export type OchoCardSize = keyof typeof SIZE;

type MarkKind = 'num' | 'skip' | 'rev' | 'draw' | 'wild' | 'wild4';

function faceMark(rank: string): { main: string; kind: MarkKind } {
  if (rank === 'SKIP') return { main: '⊘', kind: 'skip' };
  if (rank === 'REVERSE') return { main: '⇄', kind: 'rev' };
  if (rank === 'DRAW2') return { main: '+2', kind: 'draw' };
  if (rank === 'WILD') return { main: '', kind: 'wild' };
  if (rank === 'WILD4') return { main: '+4', kind: 'wild4' };
  return { main: rank, kind: 'num' };
}

function WildEmblem({ withFour }: { withFour?: boolean }) {
  return (
    <div className="relative grid size-[46%] place-items-center">
      <div className="absolute inset-0 rotate-45 overflow-hidden rounded-[26%] shadow-md ring-2 ring-white/80">
        <div className="absolute inset-0 grid grid-cols-2 grid-rows-2">
          <span style={{ background: OCHO_COLOR.R }} />
          <span style={{ background: OCHO_COLOR.B }} />
          <span style={{ background: OCHO_COLOR.Y }} />
          <span style={{ background: OCHO_COLOR.G }} />
        </div>
      </div>
      {withFour && (
        <span className="relative z-10 font-display text-[0.7em] font-black leading-none text-white drop-shadow-[0_2px_3px_rgba(0,0,0,0.65)]">+4</span>
      )}
    </div>
  );
}

function ActionGlyph({ kind, ink }: { kind: 'skip' | 'rev' | 'draw'; ink: string }) {
  if (kind === 'skip') {
    return (
      <svg viewBox="0 0 64 64" className="size-[42%]" aria-hidden style={{ color: ink }}>
        <circle cx="32" cy="32" r="20" fill="none" stroke="currentColor" strokeWidth="8" />
        <line x1="17" y1="47" x2="47" y2="17" stroke="currentColor" strokeWidth="8" strokeLinecap="round" />
      </svg>
    );
  }
  if (kind === 'rev') {
    return (
      <svg viewBox="0 0 64 64" className="size-[44%]" aria-hidden style={{ color: ink }}>
        <path d="M16 30c5-12 28-16 36-3" fill="none" stroke="currentColor" strokeWidth="7" strokeLinecap="round" />
        <path d="M48 16l5 14-14-3" fill="currentColor" />
        <path d="M48 34c-5 12-28 16-36 3" fill="none" stroke="currentColor" strokeWidth="7" strokeLinecap="round" />
        <path d="M16 48l-5-14 14 3" fill="currentColor" />
      </svg>
    );
  }
  return (
    <div className="flex flex-col items-center leading-none" style={{ color: ink }}>
      <span className="font-display text-[0.72em] font-black tracking-tight">+2</span>
      <span className="mt-0.5 flex gap-0.5">
        <span className="block h-2 w-1.5 rounded-[2px] bg-current/45 ring-1 ring-current/70" />
        <span className="block h-2 w-1.5 -translate-y-0.5 rounded-[2px] bg-current/70 ring-1 ring-current/80" />
      </span>
    </div>
  );
}

/** Solid navy card back — opaque gold frame + Krida mark (no glass / translucent layers). */
export function OchoCardBack({
  size = 'md', className, stacked, interactive, onClick, disabled,
}: {
  size?: OchoCardSize; className?: string; stacked?: boolean;
  interactive?: boolean; onClick?: () => void; disabled?: boolean;
}) {
  const s = SIZE[size];
  const Comp = onClick ? 'button' : 'div';
  const markSize = size === 'sm' ? 'size-7' : size === 'md' ? 'size-9' : size === 'lg' ? 'size-10' : 'size-12';
  return (
    <Comp
      type={onClick ? 'button' : undefined}
      aria-hidden={!onClick}
      aria-label={onClick ? 'Draw a card' : undefined}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        'relative shrink-0 overflow-hidden border-[2.5px] border-[#E5BF61] shadow-[0_8px_18px_rgba(0,0,0,0.5)]',
        s.w, s.h, s.radius, className,
        stacked && 'ring-1 ring-black/50',
        interactive && !disabled && 'cursor-pointer transition hover:-translate-y-1 hover:brightness-110 active:scale-[0.98]',
        // Keep the face fully opaque when disabled — opacity made the back look glass/transparent.
        interactive && disabled && 'cursor-not-allowed',
      )}
      style={{ backgroundColor: '#0B1B3A' }}
    >
      {/* Solid inner gold frame — no translucent layers */}
      <div className="pointer-events-none absolute inset-[8%] rounded-[inherit] border-2 border-[#E5BF61]" />
      <div className="absolute inset-0 grid place-items-center">
        <KridaMark className={markSize} title="Krida" />
      </div>
    </Comp>
  );
}

export function OchoCardFace({
  color, rank, label, playable, selected, size = 'md',
  onClick, disabled, className, style, shake,
}: {
  color: string | null;
  rank: string;
  label: string;
  playable?: boolean;
  selected?: boolean;
  size?: OchoCardSize;
  onClick?: () => void;
  disabled?: boolean;
  className?: string;
  style?: CSSProperties;
  shake?: boolean;
}) {
  const s = SIZE[size];
  const mark = faceMark(rank);
  const wild = mark.kind === 'wild' || mark.kind === 'wild4';
  const suit = (!wild && color && OCHO_COLOR[color as OchoColor]) ? OCHO_COLOR[color as OchoColor] : '#1a2744';
  const ink = color === 'Y' && !wild ? '#071329' : '#FFFFFF';
  // Yellow-on-yellow disappears — centre glyph always uses a dark, readable ink on the white plate.
  const centreInk = wild ? '#E5BF61' : '#071329';
  const Comp = onClick ? 'button' : 'div';
  const corner = mark.kind === 'num' || mark.kind === 'draw' ? mark.main
    : mark.kind === 'wild4' ? '+4' : mark.kind === 'wild' ? '★' : mark.main;

  return (
    <Comp
      type={onClick ? 'button' : undefined}
      disabled={disabled}
      onClick={onClick}
      aria-label={label}
      aria-pressed={selected || undefined}
      style={{ ...style, backgroundColor: wild ? '#121c33' : suit, color: ink }}
      className={cn(
        'ocho-card relative flex shrink-0 flex-col justify-between overflow-hidden border-[2.5px] border-white/90 p-[7%] shadow-[0_10px_24px_rgba(0,0,0,0.55)] touch-manipulation isolate',
        s.w, s.h, s.radius,
        playable && !selected && 'ring-2 ring-[#E5BF61]/70 ring-offset-1 ring-offset-[#2A3038]',
        selected && 'z-30 -translate-y-[25px] scale-[1.05] ring-[3px] ring-[#E5BF61] ring-offset-2 ring-offset-[#2A3038]',
        onClick && !disabled && 'cursor-pointer transition-transform duration-200 ease-out hover:-translate-y-2 active:scale-[0.98]',
        disabled && onClick && !playable && 'opacity-80',
        shake && 'animate-[ocho-shake_420ms_ease-in-out]',
        className,
      )}
    >
      {/* Plato-style eye/leaf plate for centre marks */}
      <div
        className="pointer-events-none absolute left-1/2 top-1/2 z-0 h-[46%] w-[58%] -translate-x-1/2 -translate-y-1/2 shadow-inner"
        style={{
          borderRadius: '50% 50% 50% 50% / 42% 42% 58% 58%',
          background: wild ? 'rgba(255,255,255,0.1)' : 'rgba(255,255,255,0.95)',
        }}
      />
      <span
        className={cn('relative z-[1] font-display font-black leading-none drop-shadow-sm', s.corner)}
        style={{ color: ink, textShadow: color === 'Y' && !wild ? 'none' : '0 1px 2px rgba(0,0,0,0.35)' }}
      >
        {corner}
      </span>
      <div className={cn('relative z-[1] flex flex-1 items-center justify-center', s.center)}>
        {mark.kind === 'wild' && <WildEmblem />}
        {mark.kind === 'wild4' && <WildEmblem withFour />}
        {mark.kind === 'num' && (
          <span className="font-display text-[0.92em] font-black leading-none" style={{ color: centreInk }}>
            {mark.main}
          </span>
        )}
        {(mark.kind === 'skip' || mark.kind === 'rev' || mark.kind === 'draw') && (
          <ActionGlyph kind={mark.kind} ink={centreInk} />
        )}
      </div>
      <span
        className={cn('relative z-[1] self-end font-display font-black leading-none rotate-180', s.corner)}
        style={{ color: ink, textShadow: color === 'Y' && !wild ? 'none' : '0 1px 2px rgba(0,0,0,0.35)' }}
      >
        {corner}
      </span>
    </Comp>
  );
}
