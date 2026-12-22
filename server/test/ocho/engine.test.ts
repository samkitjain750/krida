import { describe, expect, it } from 'vitest';
import {
  buildDeck, canPlay, drawPenalty, HAND_SIZE, isNumberRank, isStackableDraw,
  MAX_PLAYERS, nextSeat, refillDraw, starterDiscard, takeCards, type Card,
} from '../../src/ocho/engine.js';

describe('Plato Ocho engine', () => {
  it('deals from a deck sized for 2–6 × 8 plus discard/draw', () => {
    const deck = buildDeck();
    // 76 numbers + 24 action + 8 wild/wild4 = 108
    expect(deck.length).toBe(108);
    expect(HAND_SIZE).toBe(8);
    expect(MAX_PLAYERS).toBe(6);
    expect(deck.length).toBeGreaterThan(HAND_SIZE * MAX_PLAYERS + 10);
  });

  it('only allows stackable draws while a penalty is pending', () => {
    const top: Card = { id: 't', color: 'G', rank: 'DRAW2' };
    const d2: Card = { id: 'a', color: 'R', rank: 'DRAW2' };
    const w4: Card = { id: 'b', color: null, rank: 'WILD4' };
    const green5: Card = { id: 'd', color: 'G', rank: '5' };
    const wild: Card = { id: 'w', color: null, rank: 'WILD' };
    expect(canPlay(d2, top, 'G', 2)).toBe(true);
    expect(canPlay(w4, top, 'G', 2)).toBe(true);
    expect(canPlay(green5, top, 'G', 2)).toBe(false);
    expect(canPlay(wild, top, 'G', 2)).toBe(false);
    expect(isStackableDraw('DRAW2')).toBe(true);
    expect(drawPenalty('WILD4')).toBe(4);
  });

  it('matches colour or rank on a free turn', () => {
    const top: Card = { id: 't', color: 'Y', rank: '3' };
    expect(canPlay({ id: 'a', color: 'Y', rank: '9' }, top, 'Y', 0)).toBe(true);
    expect(canPlay({ id: 'b', color: 'B', rank: '3' }, top, 'Y', 0)).toBe(true);
    expect(canPlay({ id: 'c', color: 'B', rank: '9' }, top, 'Y', 0)).toBe(false);
    expect(canPlay({ id: 'd', color: null, rank: 'WILD' }, top, 'Y', 0)).toBe(true);
  });

  it('recycles the discard pile when the draw pile empties', () => {
    const top: Card = { id: 'keep', color: 'G', rank: '7' };
    const discard: Card[] = [
      top,
      { id: 'w', color: 'R', rank: 'WILD' },
      { id: 'a', color: 'B', rank: '2' },
    ];
    const { draw, discard: left } = refillDraw([], discard, top);
    expect(left).toEqual([top]);
    expect(draw).toHaveLength(2);
    expect(draw.find((c) => c.rank === 'WILD')?.color).toBeNull();
  });

  it('takeCards refills mid-draw', () => {
    const top: Card = { id: 'keep', color: 'G', rank: '7' };
    const discard = [top, { id: 'a', color: 'B' as const, rank: '2' as const }, { id: 'b', color: 'R' as const, rank: '3' as const }];
    const { taken, draw } = takeCards([], discard, top, 2);
    expect(taken).toHaveLength(2);
    expect(draw).toHaveLength(0);
  });

  it('nextSeat skips correctly for 2–6 players', () => {
    expect(nextSeat(0, 1, 4, false)).toBe(1);
    expect(nextSeat(0, 1, 4, true)).toBe(2);
    expect(nextSeat(0, -1, 2, true)).toBe(0); // 2P reverse-as-skip
  });

  it('starter discard is always a number card (never Skip / +2 / wild)', () => {
    for (let i = 0; i < 40; i++) {
      const { top, color, rest } = starterDiscard(buildDeck());
      expect(isNumberRank(top.rank)).toBe(true);
      expect(top.color).toBe(color);
      expect(rest).toHaveLength(107);
    }
    const specials: Card[] = [
      { id: '1', color: 'G', rank: 'DRAW2' },
      { id: '2', color: null, rank: 'WILD' },
      { id: '3', color: 'R', rank: 'SKIP' },
      { id: '4', color: 'B', rank: '7' },
      { id: '5', color: 'Y', rank: 'REVERSE' },
    ];
    const { top } = starterDiscard(specials);
    expect(top).toEqual(specials[3]);
  });
});
