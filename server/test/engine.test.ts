import { describe, expect, it } from 'vitest';
import {
  COLUMN_RANGES, FREE, generateCallSequence, generateTicket, generateUniqueTicket, layoutHash, letterFor,
  nextStatus, ticketNumbers, validateTicket, verifyPattern, type Grid,
} from '../src/game/engine';

const fixed: Grid = [
  [1, 16, 31, 46, 61],
  [2, 17, 32, 47, 62],
  [3, 18, FREE, 48, 63],
  [4, 19, 34, 49, 64],
  [5, 20, 35, 50, 65],
];
const set = (...n: number[]) => new Set(n);

describe('ticket generation', () => {
  it('produces valid 5x5 tickets with correct column ranges, FREE centre and no duplicates (2,000 samples)', () => {
    for (let i = 0; i < 2000; i++) {
      const t = generateTicket();
      expect(validateTicket(t)).toEqual([]);
      expect(t).toHaveLength(5);
      expect(t[2][2]).toBe(FREE);
      for (let c = 0; c < 5; c++) {
        const [lo, hi] = COLUMN_RANGES[c];
        const col = t.map((r) => r[c]).filter((n) => n !== FREE);
        expect(col.length).toBe(c === 2 ? 4 : 5);
        for (const n of col) { expect(n).toBeGreaterThanOrEqual(lo); expect(n).toBeLessThanOrEqual(hi); }
        expect(new Set(col).size).toBe(col.length);
      }
      expect(new Set(ticketNumbers(t)).size).toBe(24);
    }
  });

  it('generates unique layouts and avoids existing layouts', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 500; i++) {
      const t = generateUniqueTicket(seen);
      const h = layoutHash(t);
      expect(seen.has(h)).toBe(false);
      seen.add(h);
    }
    expect(seen.size).toBe(500);
  });

  it('throws if a unique ticket cannot be found (deterministic RNG)', () => {
    const rand = () => 0; // always the same ticket
    const first = generateTicket(rand);
    expect(() => generateUniqueTicket(new Set([layoutHash(first)]), rand, 5)).toThrow();
  });

  it('validateTicket rejects bad tickets', () => {
    const bad = fixed.map((r) => r.slice());
    bad[0][0] = 16; // wrong column
    expect(validateTicket(bad).length).toBeGreaterThan(0);
    const noFree = fixed.map((r) => r.slice());
    noFree[2][2] = 33;
    expect(validateTicket(noFree)).toContain('Centre must be FREE');
  });
});

describe('call sequence', () => {
  it('is a permutation of 1..75 with no repeats', () => {
    for (let i = 0; i < 200; i++) {
      const s = generateCallSequence();
      expect(s).toHaveLength(75);
      expect(new Set(s).size).toBe(75);
      expect([...s].sort((a, b) => a - b)).toEqual(Array.from({ length: 75 }, (_, k) => k + 1));
    }
  });
  it('is shuffled (not identical across runs)', () => {
    const a = generateCallSequence().join(','), b = generateCallSequence().join(',');
    expect(a).not.toBe(b);
  });
  it('letters map to ranges', () => {
    expect([1, 15, 16, 30, 31, 45, 46, 60, 61, 75].map(letterFor).join('')).toBe('BBIINNGGOO');
    expect(() => letterFor(0)).toThrow();
    expect(() => letterFor(76)).toThrow();
  });
});

describe('pattern verification (against official calls only)', () => {
  it('One Line: every row, including the FREE middle row', () => {
    fixed.forEach((row, r) => {
      const called = new Set(row.filter((n) => n !== FREE));
      const v = verifyPattern('ONE_LINE', fixed, called);
      expect(v.valid).toBe(true);
      expect(v.completeRows).toEqual([r]);
    });
    expect(verifyPattern('ONE_LINE', fixed, set(3, 18, 48, 63)).valid).toBe(true); // middle row needs only 4
  });
  it('One Line: incomplete row is rejected with missing numbers', () => {
    const v = verifyPattern('ONE_LINE', fixed, set(1, 16, 31, 46));
    expect(v.valid).toBe(false);
    expect(v.missingNumbers).toEqual([61]);
  });
  it('One Line: a vertical column counts too, diagonals and scattered numbers do not', () => {
    const v = verifyPattern('ONE_LINE', fixed, set(1, 2, 3, 4, 5));
    expect(v.valid).toBe(true);
    expect(v.completeColumns).toEqual([0]);
    expect(verifyPattern('ONE_LINE', fixed, set(46, 47, 48, 49, 50)).valid).toBe(true);
    expect(verifyPattern('ONE_LINE', fixed, set(31, 32, 34, 35)).valid).toBe(true); // middle column needs only 4 (FREE)
    expect(verifyPattern('ONE_LINE', fixed, set(1, 17, 49, 65)).valid).toBe(false); // diagonal-ish
    expect(verifyPattern('ONE_LINE', fixed, set(1, 2, 3, 4)).valid).toBe(false);
  });
  it('Two Lines can be two columns, or a row and a column', () => {
    expect(verifyPattern('TWO_LINES', fixed, set(1, 2, 3, 4, 5, 16, 17, 18, 19, 20)).valid).toBe(true);
    expect(verifyPattern('TWO_LINES', fixed, set(1, 16, 31, 46, 61, 2, 3, 4, 5)).valid).toBe(true);
    expect(verifyPattern('TWO_LINES', fixed, set(1, 2, 3, 4, 5)).valid).toBe(false);
  });
  it('Two Lines', () => {
    expect(verifyPattern('TWO_LINES', fixed, set(1, 16, 31, 46, 61)).valid).toBe(false);
    const v = verifyPattern('TWO_LINES', fixed, set(1, 16, 31, 46, 61, 5, 20, 35, 50, 65));
    expect(v.valid).toBe(true);
    expect(v.completeRows).toEqual([0, 4]);
    expect(verifyPattern('TWO_LINES', fixed, set(3, 18, 48, 63, 2, 17, 32, 47, 62)).valid).toBe(true);
  });
  it('Four Corners', () => {
    expect(verifyPattern('FOUR_CORNERS', fixed, set(1, 61, 5, 65)).valid).toBe(true);
    const v = verifyPattern('FOUR_CORNERS', fixed, set(1, 61, 5));
    expect(v.valid).toBe(false);
    expect(v.missingNumbers).toEqual([65]);
  });
  it('Full House needs all 24 numbers', () => {
    const all = new Set(ticketNumbers(fixed));
    expect(verifyPattern('FULL_HOUSE', fixed, all).valid).toBe(true);
    all.delete(34);
    const v = verifyPattern('FULL_HOUSE', fixed, all);
    expect(v.valid).toBe(false);
    expect(v.missingNumbers).toEqual([34]);
  });
  it('empty calls never win', () => {
    for (const p of ['ONE_LINE', 'TWO_LINES', 'FOUR_CORNERS', 'FULL_HOUSE'] as const) expect(verifyPattern(p, fixed, new Set()).valid).toBe(false);
  });
});

describe('game state machine', () => {
  it('allows only valid transitions', () => {
    expect(nextStatus('LOBBY', 'START')).toBe('IN_PROGRESS');
    expect(nextStatus('IN_PROGRESS', 'PAUSE')).toBe('PAUSED');
    expect(nextStatus('PAUSED', 'RESUME')).toBe('IN_PROGRESS');
    expect(nextStatus('IN_PROGRESS', 'COMPLETE')).toBe('COMPLETED');
    expect(nextStatus('PAUSED', 'COMPLETE')).toBe('COMPLETED');
    expect(nextStatus('LOBBY', 'CANCEL')).toBe('CANCELLED');
    expect(nextStatus('LOBBY', 'PAUSE')).toBeNull();
    expect(nextStatus('LOBBY', 'RESUME')).toBeNull();
    expect(nextStatus('LOBBY', 'COMPLETE')).toBeNull();
    expect(nextStatus('IN_PROGRESS', 'START')).toBeNull();
    expect(nextStatus('IN_PROGRESS', 'RESUME')).toBeNull();
    expect(nextStatus('COMPLETED', 'START')).toBeNull();
    expect(nextStatus('COMPLETED', 'CANCEL')).toBeNull();
    expect(nextStatus('CANCELLED', 'RESUME')).toBeNull();
  });
});
