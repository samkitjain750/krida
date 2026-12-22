/** Pure Plato-style Ocho rules (not classic UNO). */

export type Color = 'R' | 'Y' | 'G' | 'B';
export type Rank =
  | '0' | '1' | '2' | '3' | '4' | '5' | '6' | '7' | '8' | '9'
  | 'SKIP' | 'REVERSE' | 'DRAW2'
  | 'WILD' | 'WILD4';

export interface Card {
  id: string;
  color: Color | null;
  rank: Rank;
}

export const COLORS: Color[] = ['R', 'Y', 'G', 'B'];
export const COLOR_LABEL: Record<Color, string> = { R: 'Red', Y: 'Yellow', G: 'Green', B: 'Blue' };

export const HAND_SIZE = 8;
export const MIN_PLAYERS = 2;
export const MAX_PLAYERS = 6;

let seq = 0;
function card(color: Color | null, rank: Rank): Card {
  seq += 1;
  return { id: `${rank}-${color ?? 'W'}-${seq}-${Math.random().toString(36).slice(2, 6)}`, color, rank };
}

/** Plato Ocho deck: numbers, Skip / Reverse / +2, Wild / Wild +4. */
export function buildDeck(): Card[] {
  seq = 0;
  const deck: Card[] = [];
  for (const c of COLORS) {
    deck.push(card(c, '0'));
    for (const n of ['1', '2', '3', '4', '5', '6', '7', '8', '9'] as Rank[]) {
      deck.push(card(c, n), card(c, n));
    }
    for (const a of ['SKIP', 'REVERSE', 'DRAW2'] as Rank[]) {
      deck.push(card(c, a), card(c, a));
    }
  }
  for (let i = 0; i < 4; i++) {
    deck.push(card(null, 'WILD'), card(null, 'WILD4'));
  }
  return shuffle(deck);
}

export function shuffle<T>(arr: T[]): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
}

export function isWildChoice(c: Card | Rank): boolean {
  const r = typeof c === 'string' ? c : c.rank;
  return r === 'WILD' || r === 'WILD4';
}

/** @deprecated use isWildChoice — kept for any leftover imports */
export const isWild = (c: Card) => isWildChoice(c);

export function isStackableDraw(rank: Rank): boolean {
  return rank === 'DRAW2' || rank === 'WILD4';
}

export function drawPenalty(rank: Rank): number {
  if (rank === 'DRAW2') return 2;
  if (rank === 'WILD4') return 4;
  return 0;
}

export function needsColorChoice(rank: Rank): boolean {
  return isWildChoice(rank);
}

export function canPlay(card: Card, top: Card, currentColor: Color, pendingDraw = 0): boolean {
  if (pendingDraw > 0) return isStackableDraw(card.rank);
  if (isWildChoice(card)) return true;
  if (card.color === currentColor) return true;
  if (card.rank === top.rank) return true;
  return false;
}

export function nextSeat(seat: number, dir: number, count: number, skip = false): number {
  let s = seat;
  const steps = skip ? 2 : 1;
  for (let i = 0; i < steps; i++) s = (s + dir + count * 10) % count;
  return s;
}

/** Number ranks only — no Skip / Reverse / +2 / wilds as the opening discard. */
export function isNumberRank(rank: Rank): boolean {
  return rank.length === 1 && rank >= '0' && rank <= '9';
}

export function starterDiscard(deck: Card[]): { top: Card; color: Color; rest: Card[] } {
  const rest = [...deck];
  for (let i = 0; i < rest.length; i++) {
    const c = rest[i]!;
    if (c.color && isNumberRank(c.rank)) {
      rest.splice(i, 1);
      return { top: c, color: c.color, rest };
    }
  }
  // Deck always has number cards; fallback keeps the game startable if a test passes a toy deck.
  const top = rest.shift()!;
  return { top, color: top.color ?? 'R', rest };
}

export function refillDraw(draw: Card[], discard: Card[], top: Card): { draw: Card[]; discard: Card[] } {
  if (draw.length > 0) return { draw, discard };
  const keep = top;
  const pool = shuffle(
    discard.filter((c) => c.id !== keep.id).map((c) => (isWildChoice(c) ? { ...c, color: null } : c)),
  );
  return { draw: pool, discard: [keep] };
}

export function takeCards(draw: Card[], discard: Card[], top: Card, n: number): { taken: Card[]; draw: Card[]; discard: Card[] } {
  let d = [...draw];
  let disc = [...discard];
  const taken: Card[] = [];
  for (let i = 0; i < n; i++) {
    ({ draw: d, discard: disc } = refillDraw(d, disc, top));
    if (!d.length) break;
    taken.push(d.shift()!);
  }
  return { taken, draw: d, discard: disc };
}

export function cardLabel(c: Card): string {
  if (c.rank === 'WILD') return 'Wild';
  if (c.rank === 'WILD4') return 'Wild +4';
  const col = c.color ? COLOR_LABEL[c.color] : '';
  if (c.rank === 'SKIP') return `${col} Skip`;
  if (c.rank === 'REVERSE') return `${col} Reverse`;
  if (c.rank === 'DRAW2') return `${col} +2`;
  return `${col} ${c.rank}`;
}
