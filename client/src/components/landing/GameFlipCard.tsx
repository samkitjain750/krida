import { useState, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Loader2, Plus, RotateCcw, Users } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { GameRulesButton, type RulesGame } from '@/components/game/GameRules';
import { createHostGame } from '@/lib/createHostGame';
import { ApiError } from '@/lib/api';
import { cn } from '@/lib/utils';

export interface GameCardInfo {
  game: RulesGame;
  title: string;
  tagline: string;
  players: string;
  quick: string[];
  joinTo: string;
  /** Host games list (past lobbies / create another). */
  hostTo: string;
}

const THEME: Record<RulesGame, { box: string; btn: string; sub: string; chip: string }> = {
  bingo: { box: 'theme-bingo border-[#ff5f97]/40', btn: 'btn-bingo', sub: 'text-white/75', chip: 'bg-[#ffd23f] text-[#2a0d4d]' },
  mafia: { box: 'theme-mafia border-red-500/35', btn: 'btn-mafia', sub: 'text-[#efe6d2]/70', chip: 'bg-[#e33b3b] text-white' },
  npat: { box: 'theme-npat border-[#d9c48c]', btn: 'btn-npat', sub: 'text-[#1d2b4f]/75', chip: 'bg-[#1d2b4f] text-[#fdf8ea]' },
  ocho: { box: 'theme-ocho border-[#E8BD57]/35', btn: 'btn-ocho', sub: 'text-[#B7C4C1]', chip: 'bg-[#E8BD57] text-[#0e1c1b]' },
};

const CARD_H = 'min-h-[32rem]';

/* ---------- per-game motif art (fixed h-36 slot) ---------- */
function BingoArt() {
  const balls: [number, string][] = [[7, '#ff3d7f'], [23, '#ffd23f'], [42, '#3de0ff'], [61, '#7cff6b']];
  const daub = new Set([0, 6, 12, 18, 24, 4, 8]);
  return (
    <div aria-hidden="true" className="relative h-full">
      <div className="bulbs bulbs-chase absolute inset-x-0 top-0 h-3 opacity-90" />
      <div className="absolute left-2 top-6 flex gap-2">
        {balls.map(([n, c], i) => (
          <span key={n} className="kt-ball2d relative size-12 text-lg" style={{ ['--c' as string]: c, transform: `translateY(${i % 2 ? 10 : 0}px)` } as React.CSSProperties}>{n}</span>
        ))}
      </div>
      <div className="absolute bottom-1 right-1 grid grid-cols-5 gap-0.5 rounded-lg bg-white p-1 shadow-lg rotate-6">
        {Array.from({ length: 25 }, (_, i) => (
          <span key={i} className={cn('grid size-4 place-items-center rounded-[3px] text-[7px] font-bold', i === 12 ? 'bg-[#ffd23f]' : daub.has(i) ? 'bg-[#ff3d7f] text-white' : 'bg-[#f2ecff] text-[#2a0d4d]')}>{i === 12 ? '★' : ''}</span>
        ))}
      </div>
    </div>
  );
}

function MafiaArt() {
  return (
    <div aria-hidden="true" className="relative h-full overflow-hidden">
      <div className="noir-blinds absolute -inset-x-6 -top-6 h-48" />
      <span className="absolute right-6 top-1 size-12 rounded-full bg-[#e33b3b] shadow-[0_0_40px_rgba(227,59,59,.55)]" />
      <svg viewBox="0 0 120 70" className="absolute bottom-0 left-2 h-28 w-auto text-black drop-shadow-[0_6px_12px_rgba(0,0,0,.8)]">
        <ellipse cx="60" cy="52" rx="56" ry="11" fill="currentColor" />
        <path d="M22 50 Q24 10 60 12 Q96 10 98 50 Z" fill="currentColor" />
        <path d="M24 42 L96 42 L96 49 L24 49 Z" fill="#7a0b0b" />
      </svg>
      <div className="absolute bottom-3 right-2 flex">
        {[-10, 4].map((r, i) => (
          <span key={r} className="h-16 w-11 rounded-md border-2 border-[#c9a24a] bg-[linear-gradient(180deg,#2a0a0c,#0c0204)] shadow-xl" style={{ transform: `rotate(${r}deg) translateX(${i * -10}px)` }} />
        ))}
      </div>
    </div>
  );
}

function NpatArt() {
  return (
    <div aria-hidden="true" className="relative h-full overflow-hidden">
      <span className="npat-tile font-show absolute left-3 top-2 z-10 grid size-14 -rotate-6 place-items-center rounded-xl text-4xl">K</span>
      <span className="absolute left-5 top-0.5 z-20 h-3.5 w-9 rotate-3 bg-[#f6e7a7]/80" />
      <div className="font-show absolute left-20 right-2 top-5 grid grid-cols-4 gap-x-2 text-center text-2xl leading-none text-[#1d2b4f]">
        {['N', 'P', 'A', 'T'].map((l) => <span key={l}>{l}</span>)}
      </div>
      <svg viewBox="0 0 160 20" className="absolute bottom-4 right-2 w-36 -rotate-12">
        <rect x="14" y="5" width="124" height="10" fill="#f5b301" /><path d="M138 5 L156 10 L138 15 Z" fill="#e9c89a" /><path d="M150 8.5 L156 10 L150 11.5Z" fill="#333" />
        <rect x="2" y="5" width="12" height="10" fill="#f08a9a" /><rect x="12" y="5" width="4" height="10" fill="#c0c0c0" />
      </svg>
    </div>
  );
}

function OchoArt() {
  const cards: [string, string][] = [['#E34245', '2'], ['#E8BF37', '5'], ['#15915A', '7'], ['#1679D8', '8']];
  return (
    <div aria-hidden="true" className="relative h-full overflow-hidden">
      {/* Pivot at the card bottom so the fan stays inside the art slot (no clipped bottoms). */}
      <div className="absolute bottom-2 left-1/2 h-0 w-0">
        {cards.map(([c, n], i) => (
          <span
            key={n}
            className="absolute bottom-0 grid h-[6.75rem] w-[4.25rem] place-items-center rounded-xl border-[3px] border-white shadow-xl"
            style={{ background: c, transform: `translateX(-50%) rotate(${(i - 1.5) * 12}deg)`, transformOrigin: '50% 100%' }}
          >
            <span className="font-show grid h-14 w-10 place-items-center rounded-[50%] bg-white text-2xl" style={{ color: c }}>{n}</span>
          </span>
        ))}
      </div>
      <span className="font-show absolute right-2 top-2 rotate-6 rounded-full bg-[#E8BD57] px-3 py-1 text-sm text-[#0e1c1b] shadow">OCHO!</span>
    </div>
  );
}

const ART: Record<RulesGame, () => ReactNode> = { bingo: BingoArt, mafia: MafiaArt, npat: NpatArt, ocho: OchoArt };

/**
 * One game on the landing page as a playing card: front = look + Create / Join,
 * back = three quick rules. Layout slots are fixed so every card lines up in a row.
 */
export function GameFlipCard({ info }: { info: GameCardInfo }) {
  const nav = useNavigate();
  const [flipped, setFlipped] = useState(false);
  const [creating, setCreating] = useState(false);
  const t = THEME[info.game];
  const Art = ART[info.game];

  async function onCreate(e: React.MouseEvent) {
    e.preventDefault();
    e.stopPropagation();
    if (creating) return;
    setCreating(true);
    try {
      const path = await createHostGame(info.game);
      nav(path, { replace: true });
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Could not create the game');
      setCreating(false);
    }
  }

  const actions = (
    <div className="space-y-2" onClick={(e) => e.stopPropagation()}>
      <div className="grid grid-cols-2 gap-2">
        <Button type="button" size="lg" className={cn('h-12 w-full px-3 text-base', t.btn)} disabled={creating} onClick={(e) => void onCreate(e)} aria-label={`Create ${info.title}`}>
          {creating ? <Loader2 className="size-4 shrink-0 animate-spin" /> : <Plus className="size-4 shrink-0" />}
          {creating ? 'Opening…' : 'Create'}
        </Button>
        <Button asChild size="lg" variant="outline" className="h-12 w-full border-current/30 bg-black/10 px-3 text-base text-current hover:bg-black/20">
          <Link to={info.joinTo} aria-label={`Join ${info.title}`}>Join</Link>
        </Button>
      </div>
      <Link
        to={info.hostTo}
        className={cn('flex h-10 items-center justify-center text-sm font-semibold underline-offset-4 hover:underline', t.sub)}
        aria-label={`Your ${info.title} games`}
      >
        Your games
      </Link>
    </div>
  );

  const faceShell = cn(
    'gcard-face flex h-full flex-col overflow-hidden rounded-[1.75rem] border-2 p-5',
    CARD_H,
    t.box,
  );

  return (
    <article className={cn('gcard-scene h-full min-w-0', CARD_H)} aria-label={info.title}>
      <div className={cn('gcard-tilt h-full', CARD_H)}>
        <div className={cn('gcard h-full', CARD_H, flipped && 'is-flipped')}>
          {/* FRONT */}
          <div className={cn(faceShell, 'shadow-[0_20px_50px_-20px_rgba(0,0,0,.8)]')} inert={flipped}>
            <div className="h-36 shrink-0"><Art /></div>

            <div className="mt-3 flex h-16 shrink-0 items-start justify-between gap-2">
              <div className="min-w-0">
                <h3 className="font-show truncate text-4xl leading-none">{info.title}</h3>
                <p className={cn('mt-1.5 truncate text-sm leading-none', t.sub)}>{info.tagline}</p>
              </div>
              <span className={cn('inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1 text-xs font-bold', t.chip)}>
                <Users className="size-3.5" />{info.players}
              </span>
            </div>

            <button
              type="button"
              onClick={() => setFlipped(true)}
              className={cn('mt-2 inline-flex h-11 shrink-0 items-center gap-1.5 self-start rounded-full text-sm font-semibold underline-offset-4 hover:underline', t.sub)}
            >
              <RotateCcw className="size-4" /> Quick rules
            </button>

            <div className="mt-auto shrink-0 pt-3">{actions}</div>
          </div>

          {/* BACK — absolute inset:0 via .gcard-back; same slots as front so Create/Join line up */}
          <div className={cn(faceShell, 'gcard-back')} inert={!flipped}>
            <div className="h-14 shrink-0">
              <h3 className="font-show text-3xl leading-none">{info.title}</h3>
              <p className={cn('mt-1 text-sm font-semibold leading-none', t.sub)}>in 30 seconds</p>
            </div>

            <ol className="mt-4 flex min-h-0 flex-1 flex-col justify-start gap-3">
              {info.quick.map((q, i) => (
                <li key={q} className="flex h-[3.75rem] gap-3 text-[0.95rem] leading-snug">
                  <span className={cn('font-show grid size-7 shrink-0 place-items-center rounded-full text-sm', t.chip)}>{i + 1}</span>
                  <span className={cn('line-clamp-3', t.sub)}>{q}</span>
                </li>
              ))}
            </ol>

            <div className="mt-2 flex h-11 shrink-0 items-center gap-1">
              <button
                type="button"
                onClick={() => setFlipped(false)}
                className={cn('inline-flex h-11 items-center gap-1.5 rounded-full text-sm font-semibold hover:underline', t.sub)}
              >
                <RotateCcw className="size-4 -scale-x-100" /> Flip back
              </button>
              <GameRulesButton game={info.game} label="Full rules" variant="ghost" className={cn('ml-auto h-11 text-sm', t.sub)} />
            </div>

            <div className="mt-auto shrink-0 pt-3">{actions}</div>
          </div>
        </div>
      </div>
    </article>
  );
}
