/** Pure NPAT rules: letters, peer OK / Same-as + unique/shared scoring. */

export const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');
/** Letters that are awkward for Name/Place/Animal/Thing in English — still allowed if host insists via exhaustion. */
export const AWKWARD = new Set(['Q', 'X', 'Z']);

export const CATEGORIES = ['name', 'place', 'animal', 'thing'] as const;
export type Category = (typeof CATEGORIES)[number];

export const POINTS_UNIQUE = 10;
export const POINTS_SHARED = 5;

export function pickLetter(used: string): string {
  const usedSet = new Set(used.toUpperCase().split('').filter(Boolean));
  const prefer = LETTERS.filter((L) => !usedSet.has(L) && !AWKWARD.has(L));
  const pool = prefer.length ? prefer : LETTERS.filter((L) => !usedSet.has(L));
  if (!pool.length) throw new Error('No letters left');
  return pool[Math.floor(Math.random() * pool.length)]!;
}

export function trimAnswer(raw: string): string {
  return raw.normalize('NFC').trim().replace(/\s+/g, ' ').slice(0, 60);
}

export function answerKey(raw: string): string {
  return trimAnswer(raw).toLocaleLowerCase();
}

/** True when non-empty and starts with the round letter. */
export function startsWithLetter(raw: string, letter: string): boolean {
  const t = trimAnswer(raw);
  if (!t) return false;
  return t[0]!.toLocaleUpperCase() === letter.toUpperCase();
}

export function allFourFilled(a: Record<Category, string>): boolean {
  return CATEGORIES.every((k) => trimAnswer(a[k]).length > 0);
}

export type RawAnswers = Record<Category, string>;
export type Points = Record<Category, number>;
export type OkFlags = Record<Category, boolean | null>;
export type SameFlags = Record<Category, boolean>;

export interface ScoredSheet {
  answers: RawAnswers;
  oks: OkFlags;
  /** Marked “Same as mine” — score using the reviewer’s answer key. */
  sames: SameFlags;
  reviewerAnswers: RawAnswers | null;
}

/**
 * Peer must mark OK or Same, answer must start with the letter (or reviewer’s does for Same), then:
 * unique among accepted keys → 10, shared key → 5, else 0.
 * “Same as mine” uses the reviewer’s spelling so loin ≈ lion when the checker says so.
 */
export function scoreCategoryWithPeers(
  values: string[],
  oks: (boolean | null)[],
  sames: boolean[],
  reviewerValues: (string | null)[],
  letter: string,
): number[] {
  const eligible = values.map((v, i) => {
    const same = !!sames[i];
    const ok = !!oks[i] || same;
    if (!ok) return '';
    if (same) {
      const canon = trimAnswer(reviewerValues[i] ?? '') || trimAnswer(v);
      if (!startsWithLetter(canon, letter)) return '';
      return answerKey(canon);
    }
    if (!startsWithLetter(v, letter)) return '';
    return answerKey(v);
  });
  const counts = new Map<string, number>();
  for (const k of eligible) {
    if (!k) continue;
    counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  return eligible.map((k) => {
    if (!k) return 0;
    const n = counts.get(k) ?? 0;
    return n === 1 ? POINTS_UNIQUE : POINTS_SHARED;
  });
}

/** Score every player’s sheet together (needed for unique vs shared). */
export function scoreRoundWithPeers(sheets: ScoredSheet[], letter: string): Points[] {
  const pts = {
    name: scoreCategoryWithPeers(
      sheets.map((s) => s.answers.name),
      sheets.map((s) => s.oks.name),
      sheets.map((s) => s.sames.name),
      sheets.map((s) => s.reviewerAnswers?.name ?? null),
      letter,
    ),
    place: scoreCategoryWithPeers(
      sheets.map((s) => s.answers.place),
      sheets.map((s) => s.oks.place),
      sheets.map((s) => s.sames.place),
      sheets.map((s) => s.reviewerAnswers?.place ?? null),
      letter,
    ),
    animal: scoreCategoryWithPeers(
      sheets.map((s) => s.answers.animal),
      sheets.map((s) => s.oks.animal),
      sheets.map((s) => s.sames.animal),
      sheets.map((s) => s.reviewerAnswers?.animal ?? null),
      letter,
    ),
    thing: scoreCategoryWithPeers(
      sheets.map((s) => s.answers.thing),
      sheets.map((s) => s.oks.thing),
      sheets.map((s) => s.sames.thing),
      sheets.map((s) => s.reviewerAnswers?.thing ?? null),
      letter,
    ),
  };
  return sheets.map((_, i) => ({
    name: pts.name[i]!,
    place: pts.place[i]!,
    animal: pts.animal[i]!,
    thing: pts.thing[i]!,
  }));
}

export function totalPoints(p: Points) {
  return p.name + p.place + p.animal + p.thing;
}

/** Player i's sheet is reviewed by player (i+1) % n (join order). */
export function reviewerIndex(authorIndex: number, n: number): number {
  return (authorIndex + 1) % n;
}

export function authorIndexForReviewer(reviewerIndex: number, n: number): number {
  return (reviewerIndex - 1 + n) % n;
}
