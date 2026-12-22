/**
 * Pure 75-ball Bingo engine: tickets, call sequences and pattern verification.
 * No I/O here so it can be unit-tested exhaustively.
 */
import crypto from 'node:crypto';

export const LETTERS = ['B', 'I', 'N', 'G', 'O'] as const;
export const COLUMN_RANGES: ReadonlyArray<readonly [number, number]> = [
  [1, 15], [16, 30], [31, 45], [46, 60], [61, 75],
];
export const FREE = 0;

/** grid[row][col]; centre grid[2][2] === FREE (0). */
export type Grid = number[][];

export type RandomInt = (minInclusive: number, maxExclusive: number) => number;
export const cryptoRandomInt: RandomInt = (min, max) => crypto.randomInt(min, max);

export const PATTERNS = {
  ONE_LINE: { code: 'ONE_LINE', name: 'One Line', description: 'Any one complete row or column', order: 1 },
  TWO_LINES: { code: 'TWO_LINES', name: 'Two Lines', description: 'Any two complete rows or columns', order: 2 },
  FOUR_CORNERS: { code: 'FOUR_CORNERS', name: 'Four Corners', description: 'All four corner numbers', order: 3 },
  FULL_HOUSE: { code: 'FULL_HOUSE', name: 'Full House', description: 'All 24 numbers on the ticket', order: 4 },
} as const;
export type PatternCode = keyof typeof PATTERNS;
export const PATTERN_CODES = Object.keys(PATTERNS) as PatternCode[];

export function letterFor(n: number): (typeof LETTERS)[number] {
  if (!Number.isInteger(n) || n < 1 || n > 75) throw new RangeError(`Invalid bingo number ${n}`);
  return LETTERS[Math.floor((n - 1) / 15)];
}

/** Fisher–Yates using a cryptographically secure RNG. */
export function shuffle<T>(items: readonly T[], rand: RandomInt = cryptoRandomInt): T[] {
  const a = items.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = rand(0, i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** Random permutation of 1..75 – the official call order for a game. */
export function generateCallSequence(rand: RandomInt = cryptoRandomInt): number[] {
  return shuffle(Array.from({ length: 75 }, (_, i) => i + 1), rand);
}

export function generateTicket(rand: RandomInt = cryptoRandomInt): Grid {
  const columns = COLUMN_RANGES.map(([lo, hi]) => {
    const pool = Array.from({ length: hi - lo + 1 }, (_, i) => lo + i);
    // Sorted ascending top-to-bottom is the traditional, easiest-to-read layout.
    return shuffle(pool, rand).slice(0, 5).sort((x, y) => x - y);
  });
  const grid: Grid = Array.from({ length: 5 }, (_, r) => columns.map((col) => col[r]));
  grid[2][2] = FREE;
  return grid;
}

export function layoutKey(grid: Grid): string {
  return grid.map((row) => row.join(',')).join('|');
}
export function layoutHash(grid: Grid): string {
  return crypto.createHash('sha256').update(layoutKey(grid)).digest('hex');
}

/** Generates a ticket whose layout is not in `existing` (set of layoutHash values). */
export function generateUniqueTicket(existing: Set<string>, rand: RandomInt = cryptoRandomInt, maxTries = 100): Grid {
  for (let i = 0; i < maxTries; i++) {
    const g = generateTicket(rand);
    if (!existing.has(layoutHash(g))) return g;
  }
  throw new Error('Could not generate a unique ticket');
}

/** Validates the shape and contents of a ticket. Returns a list of problems (empty = valid). */
export function validateTicket(grid: Grid): string[] {
  const errs: string[] = [];
  if (!Array.isArray(grid) || grid.length !== 5 || grid.some((r) => !Array.isArray(r) || r.length !== 5)) {
    return ['Ticket must be 5x5'];
  }
  if (grid[2][2] !== FREE) errs.push('Centre must be FREE');
  const seen = new Set<number>();
  for (let r = 0; r < 5; r++) {
    for (let c = 0; c < 5; c++) {
      if (r === 2 && c === 2) continue;
      const n = grid[r][c];
      const [lo, hi] = COLUMN_RANGES[c];
      if (!Number.isInteger(n) || n < lo || n > hi) errs.push(`Cell r${r}c${c}=${n} outside ${lo}-${hi}`);
      if (seen.has(n)) errs.push(`Duplicate number ${n}`);
      seen.add(n);
    }
  }
  return errs;
}

export function ticketNumbers(grid: Grid): number[] {
  return grid.flat().filter((n) => n !== FREE);
}

export interface VerifyResult {
  valid: boolean;
  pattern: PatternCode;
  /** Rows (0-4) that are complete, for line patterns. */
  completeRows: number[];
  /** Columns (0-4) that are complete, for line patterns. */
  completeColumns: number[];
  /** Numbers that make up the winning pattern (when valid). */
  winningNumbers: number[];
  /** For invalid claims: numbers still needed for the closest attempt. */
  missingNumbers: number[];
  message: string;
}

const isHit = (n: number, called: ReadonlySet<number>) => n === FREE || called.has(n);

/**
 * Verifies a pattern against the OFFICIAL called numbers only.
 * Client-side marks are never used as proof of a win.
 */
export function verifyPattern(pattern: PatternCode, grid: Grid, called: ReadonlySet<number>): VerifyResult {
  const mk = (kind: 'Row' | 'Column', index: number, cells: number[]) => ({
    kind,
    index,
    row: index,
    missing: cells.filter((n) => !isHit(n, called)),
    numbers: cells.filter((n) => n !== FREE),
  });
  // A line is any complete horizontal row OR vertical column.
  const lines = [
    ...grid.map((row, i) => mk('Row', i, row)),
    ...[0, 1, 2, 3, 4].map((c) => mk('Column', c, grid.map((row) => row[c]))),
  ];
  const complete = lines.filter((l) => l.missing.length === 0);
  const completeRows = complete.filter((l) => l.kind === 'Row').map((l) => l.index);
  const completeColumns = complete.filter((l) => l.kind === 'Column').map((l) => l.index);
  const base = { pattern, completeRows, completeColumns };
  const label = (l: { kind: string; index: number }) => `${l.kind} ${l.index + 1}`;
  const uniq = (nums: number[]) => [...new Set(nums)];

  /** Best two lines to report: any two complete lines (they may cross at one cell). */
  switch (pattern) {
    case 'ONE_LINE': {
      if (complete.length >= 1) {
        return { ...base, valid: true, winningNumbers: complete[0].numbers, missingNumbers: [], message: `${label(complete[0])} is complete` };
      }
      const closest = [...lines].sort((a, b) => a.missing.length - b.missing.length)[0];
      return { ...base, valid: false, winningNumbers: [], missingNumbers: closest.missing, message: 'No complete row or column yet' };
    }
    case 'TWO_LINES': {
      if (complete.length >= 2) {
        return { ...base, valid: true, winningNumbers: uniq([...complete[0].numbers, ...complete[1].numbers]), missingNumbers: [], message: `${label(complete[0])} and ${label(complete[1])} are complete` };
      }
      const sorted = [...lines].sort((a, b) => a.missing.length - b.missing.length);
      const missing = uniq([...sorted[0].missing, ...sorted[1].missing]);
      return { ...base, valid: false, winningNumbers: [], missingNumbers: missing, message: complete.length === 1 ? 'Only one complete line' : 'No complete lines yet' };
    }
    case 'FOUR_CORNERS': {
      const corners = [grid[0][0], grid[0][4], grid[4][0], grid[4][4]];
      const missing = corners.filter((n) => !isHit(n, called));
      return missing.length === 0
        ? { ...base, valid: true, winningNumbers: corners, missingNumbers: [], message: 'All four corners called' }
        : { ...base, valid: false, winningNumbers: [], missingNumbers: missing, message: `${missing.length} corner(s) not called yet` };
    }
    case 'FULL_HOUSE': {
      const nums = ticketNumbers(grid);
      const missing = nums.filter((n) => !called.has(n));
      return missing.length === 0
        ? { ...base, valid: true, winningNumbers: nums, missingNumbers: [], message: 'All 24 numbers called' }
        : { ...base, valid: false, winningNumbers: [], missingNumbers: missing, message: `${missing.length} number(s) not called yet` };
    }
    default: {
      const never: never = pattern;
      throw new Error(`Unknown pattern ${never}`);
    }
  }
}

/** Game state machine. */
export const GAME_STATUSES = ['LOBBY', 'IN_PROGRESS', 'PAUSED', 'COMPLETED', 'CANCELLED'] as const;
export type GameStatus = (typeof GAME_STATUSES)[number];
export type GameAction = 'START' | 'PAUSE' | 'RESUME' | 'COMPLETE' | 'CANCEL';

const TRANSITIONS: Record<GameAction, { from: GameStatus[]; to: GameStatus }> = {
  START: { from: ['LOBBY'], to: 'IN_PROGRESS' },
  PAUSE: { from: ['IN_PROGRESS'], to: 'PAUSED' },
  RESUME: { from: ['PAUSED'], to: 'IN_PROGRESS' },
  COMPLETE: { from: ['IN_PROGRESS', 'PAUSED'], to: 'COMPLETED' },
  CANCEL: { from: ['LOBBY', 'IN_PROGRESS', 'PAUSED'], to: 'CANCELLED' },
};

export function nextStatus(current: GameStatus, action: GameAction): GameStatus | null {
  const t = TRANSITIONS[action];
  return t.from.includes(current) ? t.to : null;
}
