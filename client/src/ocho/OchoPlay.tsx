import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ArrowLeft, ArrowUpDown, Loader2, MoreHorizontal, RotateCcw, Volume2, VolumeX, X,
} from 'lucide-react';
import { toast } from 'sonner';
import { api, ApiError } from '@/lib/api';
import { useLive } from '@/hooks/useLive';
import { ConnectionPill } from '@/components/game/ConnectionPill';
import { GameRulesButton } from '@/components/game/GameRules';
import { forgetGame, rememberGame } from '@/components/game/GameClosed';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { OCHO_COLOR, type OchoColor } from './OchoCard';
import { fireConfetti } from '@/components/game/Celebration';
import { OchoHand, type HandCard } from './OchoHand';
import { OchoOpponents, OchoSeats, type OppFlash } from './OchoOpponents';
import { OchoTableCenter } from './OchoTable';

type Color = OchoColor;
type OchoFlash = NonNullable<OppFlash>;
interface CardView extends HandCard {}

interface PlayerState {
  game: {
    id: number; title: string; status: string; lastAction: string | null;
    currentColor: Color | null; direction: number; code?: string;
    pendingDraw?: number;
  };
  me: {
    id: number; name: string; seat: number | null; calledLast: boolean;
    hand: CardView[]; isTurn: boolean;
  };
  players: { id: number; name: string; handCount: number; calledLast: boolean; isTurn: boolean; isMe: boolean }[];
  top: { id: string; color: string | null; rank: string; label: string } | null;
  winner: string | null;
}

const WILD_PICK: { c: Color; label: string }[] = [
  { c: 'R', label: 'Red' },
  { c: 'Y', label: 'Yellow' },
  { c: 'G', label: 'Green' },
  { c: 'B', label: 'Blue' },
];

function needsColorChoice(rank: string) {
  return rank === 'WILD' || rank === 'WILD4';
}

const SOUND_KEY = 'krida-ocho-sound';

function rankOrder(rank: string) {
  const map: Record<string, number> = {
    '0': 0, '1': 1, '2': 2, '3': 3, '4': 4, '5': 5, '6': 6, '7': 7, '8': 8, '9': 9,
    SKIP: 10, REVERSE: 11, DRAW2: 12, WILD: 13, WILD4: 14,
  };
  return map[rank] ?? 99;
}

function colorOrder(c: string | null) {
  if (!c) return 4;
  return ({ R: 0, Y: 1, G: 2, B: 3 } as Record<string, number>)[c] ?? 5;
}

function flashFromAction(action: string | null | undefined): OchoFlash | null {
  if (!action) return null;
  const a = action.toLowerCase();
  if (a.includes('stack is now')) return 'stack';
  if (a.includes('skip')) return 'skip';
  if (a.includes('reverse') || a.includes('clockwise')) return 'reverse';
  return 'play';
}

function initials(name: string) {
  const parts = name.trim().split(/\s+/).slice(0, 2);
  return parts.map((p) => p[0]?.toUpperCase() ?? '').join('') || '?';
}

export default function OchoPlayPage() {
  const nav = useNavigate();
  const [busy, setBusy] = useState(false);
  const [pickColorFor, setPickColorFor] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [sorted, setSorted] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [flash, setFlash] = useState<OchoFlash | null>(null);
  const [soundOn, setSoundOn] = useState(() => {
    try { return localStorage.getItem(SOUND_KEY) !== '0'; } catch { return true; }
  });
  const [layout, setLayout] = useState(() => {
    if (typeof window === 'undefined') return { wide: false, short: false, narrow: false };
    return {
      wide: window.matchMedia('(min-width: 640px)').matches,
      short: window.matchMedia('(max-height: 720px)').matches,
      narrow: window.matchMedia('(max-width: 380px)').matches,
    };
  });
  const submitLock = useRef(false);
  const lastActionRef = useRef<string | null>(null);

  const live = useLive<PlayerState>({
    fetcher: () => api.get<PlayerState>('/api/ocho/me'),
    auth: { role: 'ocho-player' },
    events: ['ocho:update'],
  });
  const s = live.data;

  useEffect(() => {
    const wideMq = window.matchMedia('(min-width: 640px)');
    const shortMq = window.matchMedia('(max-height: 720px)');
    const narrowMq = window.matchMedia('(max-width: 380px)');
    const on = () => setLayout({ wide: wideMq.matches, short: shortMq.matches, narrow: narrowMq.matches });
    on();
    wideMq.addEventListener('change', on);
    shortMq.addEventListener('change', on);
    narrowMq.addEventListener('change', on);
    return () => {
      wideMq.removeEventListener('change', on);
      shortMq.removeEventListener('change', on);
      narrowMq.removeEventListener('change', on);
    };
  }, []);

  useEffect(() => {
    if (live.error?.status === 401) nav('/ocho/join', { replace: true });
  }, [live.error, nav]);
  useEffect(() => { if (s) rememberGame('ocho', s.game.title); }, [s?.game.title]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!s) return;
    if (selectedId && !s.me.hand.some((c) => c.id === selectedId)) setSelectedId(null);
    if (pickColorFor && !s.me.hand.some((c) => c.id === pickColorFor)) setPickColorFor(null);
  }, [s?.me.hand, selectedId, pickColorFor]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const action = s?.game.lastAction ?? null;
    if (!action || action === lastActionRef.current) return;
    lastActionRef.current = action;
    const kind = flashFromAction(action);
    setFlash(kind);
    const t = window.setTimeout(() => setFlash(null), 1600);
    return () => window.clearTimeout(t);
  }, [s?.game.lastAction]);

  function toggleSound() {
    setSoundOn((v) => {
      const next = !v;
      try { localStorage.setItem(SOUND_KEY, next ? '1' : '0'); } catch { /* ignore */ }
      return next;
    });
  }

  async function act(fn: () => Promise<unknown>) {
    if (submitLock.current) return;
    submitLock.current = true;
    setBusy(true);
    try {
      await fn();
      await live.refresh();
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : 'Move failed');
    } finally {
      setBusy(false);
      submitLock.current = false;
    }
  }

  async function play(card: CardView, color?: Color) {
    if (needsColorChoice(card.rank)) {
      if (!color) { setPickColorFor(card.id); setSelectedId(card.id); return; }
    }
    setPickColorFor(null);
    setSelectedId(null);
    await act(() => api.post('/api/ocho/play', { cardId: card.id, color }));
  }

  async function leave() {
    await api.post('/api/ocho/leave').catch(() => undefined);
    forgetGame('ocho');
    nav('/', { replace: true });
  }

  const hand = useMemo(() => {
    if (!s) return [] as CardView[];
    if (!sorted) return s.me.hand;
    return [...s.me.hand].sort((a, b) => colorOrder(a.color) - colorOrder(b.color) || rankOrder(a.rank) - rankOrder(b.rank));
  }, [s, sorted]);

  if (!s) {
    return (
      <main className="ocho-table grid min-h-dvh place-items-center text-white">
        {live.error?.message ?? <Loader2 className="size-8 animate-spin text-[#F0C14A]" />}
      </main>
    );
  }

  const g = s.game;
  const inPlay = g.status === 'IN_PROGRESS';
  const pending = g.pendingDraw && g.pendingDraw > 0 ? g.pendingDraw : 0;
  const myTurn = inPlay && s.me.isTurn;
  const iWon = !!s.winner && s.winner === s.me.name;
  const waiting = s.players.find((p) => p.isTurn && !p.isMe);
  const mePlayer = s.players.find((p) => p.isMe);

  const pileSize = layout.wide ? 'lg' : layout.narrow || layout.short ? 'md' : 'md';
  const discardSize = layout.wide ? 'xl' : 'lg';
  const handSize = layout.wide ? 'lg' : layout.narrow ? 'sm' : 'md';

  return (
    <main className="ocho-table relative flex min-h-dvh flex-col overflow-x-hidden text-white">
      {/* Minimal chrome — sits above seats, no overlap with Live/menu on the right seat */}
      <header className="absolute inset-x-0 top-0 z-40 pt-[env(safe-area-inset-top,0px)]">
        <div className="mx-auto flex h-11 w-full max-w-5xl items-center justify-between px-1.5 sm:h-12 sm:px-3 lg:max-w-7xl lg:px-5">
          <button type="button" aria-label="Leave game" onClick={() => void leave()}
            className="grid size-10 place-items-center rounded-full bg-black/25 text-white/90 backdrop-blur-sm hover:bg-white/10">
            <ArrowLeft className="size-5" />
          </button>
          <div className="flex items-center gap-0.5 rounded-full bg-black/25 p-0.5 backdrop-blur-sm">
            <ConnectionPill connected={live.connected} compact className="shrink-0" />
            <div className="relative">
              <button type="button" className="grid size-9 place-items-center rounded-full text-white/80 hover:bg-white/10 sm:size-10"
                aria-label="More" aria-expanded={menuOpen} onClick={() => setMenuOpen((v) => !v)}>
                <MoreHorizontal className="size-5" />
              </button>
              {menuOpen && (
                <div className="absolute right-0 top-full z-50 mt-1 w-52 rounded-2xl border border-white/10 bg-[#1E242C] p-2 shadow-2xl">
                  <GameRulesButton game="ocho" variant="ghost" className="h-11 w-full justify-start text-white" />
                  <button type="button" className="flex h-11 w-full items-center gap-2 rounded-xl px-3 text-left text-sm text-white/80 hover:bg-white/10"
                    onClick={() => { setSorted((v) => !v); setMenuOpen(false); }}>
                    <ArrowUpDown className="size-4" />
                    {sorted ? 'Unsort hand' : 'Sort hand'}
                  </button>
                  <button type="button" className="flex h-11 w-full items-center gap-2 rounded-xl px-3 text-left text-sm text-white/80 hover:bg-white/10"
                    onClick={() => { toggleSound(); setMenuOpen(false); }}>
                    {soundOn ? <Volume2 className="size-4" /> : <VolumeX className="size-4" />}
                    {soundOn ? 'Mute sounds' : 'Unmute sounds'}
                  </button>
                  <button type="button" className="flex h-11 w-full items-center rounded-xl px-3 text-left text-sm text-red-300 hover:bg-white/10"
                    onClick={() => { setMenuOpen(false); void leave(); }}>
                    Leave game
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      </header>

      {g.status === 'LOBBY' ? (
        <div className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center px-4 py-16">
          <section className="rounded-3xl border border-white/10 bg-black/25 p-5 text-center backdrop-blur-sm sm:p-7">
            <h1 className="font-display text-2xl font-semibold sm:text-3xl">Waiting for deal</h1>
            <p className="mt-2 text-sm text-white/60 sm:text-base">{s.players.length} players at the table</p>
            <div className="mt-5"><OchoOpponents players={s.players} /></div>
          </section>
        </div>
      ) : (
        <div className="relative mx-auto flex min-h-0 w-full max-w-3xl flex-1 flex-col sm:max-w-5xl md:max-w-6xl lg:max-w-7xl">
          {/* Table stage: seats + piles */}
          <div className={cn(
            'relative min-h-0 flex-1',
            layout.short ? 'min-h-[12rem]' : 'min-h-[16rem] sm:min-h-[20rem]',
          )}>
            {/* Leave room under the floating header for opponent chips */}
            <div className="absolute inset-x-0 top-[2.75rem] bottom-0 sm:top-[3.25rem]">
              <OchoSeats players={s.players} flash={flash} />
              <div className="absolute inset-0 z-[5] flex flex-col items-center justify-center px-2 pb-1 pt-16 sm:px-4 sm:pt-20">
                <OchoTableCenter
                  top={s.top}
                  currentColor={g.currentColor}
                  direction={g.direction}
                  isMyTurn={s.me.isTurn}
                  status={g.status}
                  waitingName={waiting?.name}
                  pendingDraw={pending}
                  lastAction={g.lastAction}
                  canDraw={inPlay && s.me.isTurn && !busy}
                  drawBusy={busy}
                  onDraw={() => void act(() => api.post('/api/ocho/draw'))}
                  pileSize={pileSize}
                  discardSize={discardSize}
                />
              </div>
            </div>
          </div>

          {inPlay && (
            <div className="relative z-20 mt-auto shrink-0 pb-[max(0.5rem,env(safe-area-inset-bottom))]">
              {/* Self strip — same language as opponent chips (avatar · name · gold count) */}
              <div className="mx-auto flex w-full max-w-lg items-center gap-3 px-4 sm:max-w-2xl sm:px-6">
                <div className="flex min-w-0 flex-1 items-center gap-2.5">
                  <div className="relative shrink-0">
                    <div className={cn(
                      'grid size-10 place-items-center rounded-full border-[2.5px] font-display text-sm font-bold text-[#1a1f26] sm:size-11',
                      myTurn ? 'ocho-turn-ring border-[#F0C14A] bg-[#F0C14A]' : 'border-white/35 bg-[#A8B0BA]',
                    )}>
                      {initials(s.me.name)}
                    </div>
                    <span className="absolute -bottom-0.5 -right-0.5 size-2.5 rounded-full bg-[#34D399] ring-2 ring-[#2A3038]" />
                  </div>
                  <div className="min-w-0">
                    <div className={cn('truncate text-sm font-semibold sm:text-base', myTurn ? 'text-[#F0C14A]' : 'text-white')}>
                      {s.me.name}
                    </div>
                  </div>
                  <span className="font-display text-xl font-black tabular-nums leading-none text-[#F0C14A] sm:text-2xl">
                    {mePlayer?.handCount ?? hand.length}
                  </span>
                </div>

                <button
                  type="button"
                  disabled={busy || !s.me.isTurn}
                  onClick={() => void act(() => api.post('/api/ocho/draw'))}
                  className={cn(
                    'h-11 shrink-0 rounded-full px-5 text-sm font-bold transition sm:h-12 sm:min-w-[5.5rem] sm:px-6',
                    s.me.isTurn && !busy
                      ? 'bg-[#F0C14A] text-[#1a1f26] shadow-[0_6px_22px_rgba(240,193,74,0.4)] hover:brightness-105 active:scale-95'
                      : 'border border-white/15 bg-white/[0.06] text-white/45',
                  )}
                >
                  {pending > 0 ? `Draw ${pending}` : 'Draw'}
                </button>
              </div>

              {pending > 0 && myTurn && (
                <p className="mt-1.5 px-4 text-center text-[0.7rem] font-semibold text-[#F0C14A] sm:text-xs">
                  Stack +{pending} — play Draw 2 / Wild +4, or draw {pending}
                </p>
              )}

              <OchoHand
                cards={hand}
                canAct={s.me.isTurn && !busy}
                busy={busy}
                selectedId={selectedId}
                onSelect={setSelectedId}
                onPlay={(c) => void play(c)}
                size={handSize}
              />
            </div>
          )}

          {g.status === 'ENDED' && !s.winner && (
            <p className="px-4 pb-6 text-center text-sm text-white/55">Game ended. Stay put — host can tap Play again.</p>
          )}
        </div>
      )}

      {pickColorFor && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/75 p-4" role="dialog" aria-modal aria-label="Pick a colour">
          <div className="ocho-fly-in w-full max-w-sm rounded-3xl border border-white/10 bg-[#1E242C] p-5 shadow-2xl">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-2xl font-semibold">Pick a colour</h2>
              <button type="button" className="grid size-10 place-items-center rounded-full hover:bg-white/10" aria-label="Cancel" onClick={() => setPickColorFor(null)}>
                <X className="size-5" />
              </button>
            </div>
            <div className="mt-4 grid grid-cols-2 gap-3">
              {WILD_PICK.map(({ c, label }) => (
                <button
                  key={c}
                  type="button"
                  disabled={busy}
                  className="flex h-16 items-center justify-center gap-2 rounded-2xl text-lg font-bold shadow-lg transition active:scale-95 disabled:cursor-not-allowed disabled:opacity-45"
                  style={{ background: OCHO_COLOR[c], color: c === 'Y' ? '#071329' : '#fff' }}
                  onClick={() => {
                    const card = s.me.hand.find((h) => h.id === pickColorFor);
                    if (card) void play(card, c);
                  }}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {g.status === 'ENDED' && s.winner && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/75 p-4">
          <div className="ocho-win-pop w-full max-w-md rounded-[2rem] border border-[#F0C14A]/35 bg-gradient-to-b from-[#2A3038] to-[#1A1F26] p-8 text-center shadow-[0_0_60px_-12px_rgba(240,193,74,0.4)]">
            <OchoWinBurst big={iWon} />
            <p className="text-xs font-semibold uppercase tracking-[0.3em] text-[#F0C14A]">Game over</p>
            <h2 className="font-show mt-3 text-5xl">{iWon ? 'You win!' : `${s.winner} wins`}</h2>
            {g.lastAction && !new RegExp(`${s.winner}\\s*wins!?`, 'i').test(g.lastAction) && (
              <p className="mt-3 text-white/60">{g.lastAction}</p>
            )}
            {(() => {
              let hostSeat = false;
              try { hostSeat = !!sessionStorage.getItem(`krida-ocho-host-seat:${g.id}`); } catch { /* ignore */ }
              return (
                <div className="mt-6 space-y-3">
                  {hostSeat ? (
                    <>
                      <Button size="xl" className="w-full" disabled={busy}
                        onClick={() => void (async () => {
                          setBusy(true);
                          try {
                            await api.post(`/api/ocho/host/games/${g.id}/play-again`);
                            nav(`/host/ocho/game?id=${g.id}`, { replace: true });
                          } catch (e) {
                            toast.error(e instanceof ApiError ? e.message : 'Could not play again');
                          } finally { setBusy(false); }
                        })()}>
                        {busy ? <Loader2 className="animate-spin" /> : <RotateCcw />}
                        Play again
                      </Button>
                      <p className="text-sm text-white/55">Same players stay seated — opens the lobby on this tab.</p>
                    </>
                  ) : (
                    <p className="text-sm text-white/55">Stay put for another round, or exit to leave.</p>
                  )}
                  <Button
                    size="xl"
                    variant="outline"
                    className="w-full border-white/20"
                    disabled={busy}
                    onClick={() => void leave()}
                  >
                    Exit
                  </Button>
                </div>
              );
            })()}
          </div>
        </div>
      )}
    </main>
  );
}

/** Ocho's signature win moment: the four suit colours fan out as a hand, with a card-colour confetti burst. */
function OchoWinBurst({ big }: { big: boolean }) {
  useEffect(() => { void fireConfetti(big, [OCHO_COLOR.R, OCHO_COLOR.Y, OCHO_COLOR.G, OCHO_COLOR.B, '#ffffff']); }, [big]);
  const fan = [OCHO_COLOR.R, OCHO_COLOR.Y, OCHO_COLOR.G, OCHO_COLOR.B];
  return (
    <div aria-hidden="true" className="relative mx-auto -mt-16 mb-4 h-24 w-40">
      {fan.map((c, i) => {
        const r = `${(i - 1.5) * 16}deg`;
        return (
          <span key={c} className="fan-card absolute bottom-0 left-1/2 -ml-7 grid h-20 w-14 place-items-center rounded-xl border-[3px] border-white shadow-xl"
            style={{ background: c, ['--r' as string]: r, transform: `rotate(${r})`, animationDelay: `${i * 70}ms` }}>
            <span className="font-show grid h-12 w-9 place-items-center rounded-[50%] bg-white text-xl" style={{ color: c }}>8</span>
          </span>
        );
      })}
    </div>
  );
}
