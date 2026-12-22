import { describe, expect, it } from 'vitest';
import {
  DEFAULT_CONFIG, LAST_NIGHT_STEP, NIGHT_STEPS, actionWindow, activePlan, assignRoles, checkVictory, decideVote, distribution,
  investigate, mafiaDecision, nextNeedsOverride, nextStepIndex, nightAnnouncement, prevStepIndex, progressOf, resolveNight,
  rosterForPlayer, rosterForPublic, secureShuffle, tallyVotes, validateConfig, validateDetectiveTarget, validateDoctorTarget,
  validateMafiaTarget, validateVote, type PlayerLite, type Role, type RosterEntry,
} from '../src/mafia/engine';

const cfg = (total: number, mafia: number, doctor: number, detective: number) => ({ ...DEFAULT_CONFIG, totalPlayers: total, mafiaCount: mafia, doctorCount: doctor, detectiveCount: detective });
const ids = (n: number) => Array.from({ length: n }, (_, i) => i + 1);

describe('setup validation & role distribution', () => {
  it('20 players / 4 Mafia / 1 Doctor / 1 Detective leaves 14 Citizens', () => {
    expect(validateConfig(cfg(20, 4, 1, 1))).toEqual([]);
    expect(distribution(cfg(20, 4, 1, 1))).toEqual({ MAFIA: 4, DOCTOR: 1, DETECTIVE: 1, CITIZEN: 14, total: 20 });
  });
  it('enforces the minimum of 6 and maximum of 30 players', () => {
    expect(validateConfig(cfg(5, 1, 0, 0)).join()).toMatch(/At least 6/);
    expect(validateConfig(cfg(31, 4, 1, 1)).join()).toMatch(/At most 30/);
    expect(validateConfig(cfg(30, 4, 1, 1))).toEqual([]);
    expect(validateConfig(cfg(6, 1, 0, 0))).toEqual([]);
  });
  it('requires at least one Mafia, allows zero Doctors/Detectives', () => {
    expect(validateConfig(cfg(10, 0, 1, 1)).join()).toMatch(/At least 1 Mafia/);
    expect(validateConfig(cfg(10, 2, 0, 0))).toEqual([]);
  });
  it('requires at least one Citizen and never more roles than players', () => {
    expect(validateConfig(cfg(6, 2, 2, 2)).join()).toMatch(/At least one Citizen/);
    expect(validateConfig(cfg(6, 2, 3, 3)).join()).toMatch(/cannot be more than/);
    expect(validateConfig(cfg(6, -1, 0, 0)).join()).toMatch(/whole numbers/);
  });
  it('rejects Mafia counts that would win immediately', () => {
    expect(validateConfig(cfg(8, 4, 1, 1)).join()).toMatch(/fewer than everyone else/);
    expect(validateConfig(cfg(8, 3, 1, 1))).toEqual([]);
  });
  it('validates durations', () => {
    expect(validateConfig({ ...cfg(10, 2, 1, 1), discussionSeconds: 10 }).join()).toMatch(/Discussion/);
    expect(validateConfig({ ...cfg(10, 2, 1, 1), votingSeconds: 1000 }).join()).toMatch(/Voting/);
  });
});

describe('secure role assignment', () => {
  it('assigns exactly the configured roles, one per player, no duplicates', () => {
    for (let run = 0; run < 300; run++) {
      const players = ids(20).map((i) => i * 7);
      const roles = assignRoles(players, cfg(20, 4, 1, 1));
      expect(roles.size).toBe(20);
      expect([...roles.keys()].sort((a, b) => a - b)).toEqual([...players].sort((a, b) => a - b));
      const count = (r: Role) => [...roles.values()].filter((x) => x === r).length;
      expect([count('MAFIA'), count('DOCTOR'), count('DETECTIVE'), count('CITIZEN')]).toEqual([4, 1, 1, 14]);
    }
  });
  it('is random: every seat can become Mafia, distribution roughly uniform', () => {
    const hits = new Map<number, number>();
    const N = 4000;
    for (let i = 0; i < N; i++) for (const [id, r] of assignRoles(ids(10), cfg(10, 2, 1, 1))) if (r === 'MAFIA') hits.set(id, (hits.get(id) ?? 0) + 1);
    expect(hits.size).toBe(10);
    for (const n of hits.values()) expect(n / N).toBeGreaterThan(0.14), expect(n / N).toBeLessThan(0.26); // expected 0.2
  });
  it('uses the injected (crypto) random source with Fisher–Yates', () => {
    const calls: number[] = [];
    secureShuffle([1, 2, 3, 4], (max) => { calls.push(max); return 0; });
    expect(calls).toEqual([4, 3, 2]);
  });
  it('refuses a player list that does not match the configuration', () => {
    expect(() => assignRoles(ids(19), cfg(20, 4, 1, 1))).toThrow(/Expected 20/);
    expect(() => assignRoles([1, 1, 2, 3, 4, 5], cfg(6, 1, 0, 0))).toThrow(/Duplicate/);
  });
});

const roster: RosterEntry[] = [
  { id: 1, name: 'M1', role: 'MAFIA', alive: true, revealed: false },
  { id: 2, name: 'M2', role: 'MAFIA', alive: true, revealed: false },
  { id: 3, name: 'Doc', role: 'DOCTOR', alive: true, revealed: false },
  { id: 4, name: 'Det', role: 'DETECTIVE', alive: true, revealed: false },
  { id: 5, name: 'C1', role: 'CITIZEN', alive: true, revealed: false },
  { id: 6, name: 'C2', role: 'CITIZEN', alive: false, revealed: true },
  { id: 7, name: 'M3', role: 'MAFIA', alive: false, revealed: false },
];
const rolesSeenBy = (viewer: number, allRevealed = false) =>
  Object.fromEntries(rosterForPlayer(viewer, roster, { allRevealed }).filter((p) => p.role).map((p) => [p.name, p.role]));

describe('private role visibility', () => {
  it('a Citizen sees only their own role (plus publicly revealed roles)', () => {
    expect(rolesSeenBy(5)).toEqual({ C1: 'CITIZEN', C2: 'CITIZEN' });
  });
  it('living Mafia see their teammates but not Doctor/Detective/Citizen roles', () => {
    expect(rolesSeenBy(1)).toEqual({ M1: 'MAFIA', M2: 'MAFIA', M3: 'MAFIA', C2: 'CITIZEN' });
    expect(rosterForPlayer(1, roster, { allRevealed: false }).find((p) => p.id === 2)!.isTeammate).toBe(true);
  });
  it('Doctor and Detective see only themselves', () => {
    expect(rolesSeenBy(3)).toEqual({ Doc: 'DOCTOR', C2: 'CITIZEN' });
    expect(rolesSeenBy(4)).toEqual({ Det: 'DETECTIVE', C2: 'CITIZEN' });
  });
  it('an eliminated Mafia member no longer sees surviving roles', () => {
    expect(rolesSeenBy(7)).toEqual({ M3: 'MAFIA', C2: 'CITIZEN' });
  });
  it('public/TV projection hides every role until revealed', () => {
    expect(rosterForPublic(roster, { allRevealed: false }).filter((p) => p.role).map((p) => p.name)).toEqual(['C2']);
    expect(rosterForPublic(roster, { allRevealed: true }).every((p) => p.role)).toBe(true);
    expect(Object.keys(rolesSeenBy(5, true))).toHaveLength(7);
  });
});

describe('Mafia collective target', () => {
  it('majority rule: needs more than half of the LIVING Mafia', () => {
    const living = [1, 2, 3, 4];
    expect(mafiaDecision([], living).status).toBe('WAITING');
    expect(mafiaDecision([{ voterId: 1, targetId: 9 }, { voterId: 2, targetId: 9 }], living)).toMatchObject({ status: 'PENDING', needed: 3, leadingId: 9 });
    expect(mafiaDecision([{ voterId: 1, targetId: 9 }, { voterId: 2, targetId: 9 }, { voterId: 3, targetId: 9 }], living)).toMatchObject({ status: 'AGREED', targetId: 9 });
    expect(mafiaDecision([{ voterId: 1, targetId: 9 }, { voterId: 2, targetId: 8 }], [1, 2]).status).toBe('PENDING');
  });
  it('eliminated Mafia votes do not count', () => {
    expect(mafiaDecision([{ voterId: 1, targetId: 9 }, { voterId: 7, targetId: 9 }], [1, 2, 3])).toMatchObject({ status: 'PENDING', votes: 1 });
  });
  it('a single living Mafia decides alone; unanimous rule needs everyone', () => {
    expect(mafiaDecision([{ voterId: 1, targetId: 5 }], [1])).toMatchObject({ status: 'AGREED', targetId: 5 });
    expect(mafiaDecision([{ voterId: 1, targetId: 5 }, { voterId: 2, targetId: 5 }], [1, 2, 3], 'UNANIMOUS').status).toBe('PENDING');
    expect(mafiaDecision([1, 2, 3].map((v) => ({ voterId: v, targetId: 5 })), [1, 2, 3], 'UNANIMOUS').status).toBe('AGREED');
  });
  it('Mafia cannot target teammates or eliminated players; eliminated Mafia cannot act', () => {
    const P = (id: number, role: Role, alive = true): PlayerLite => ({ id, role, alive });
    expect(validateMafiaTarget(P(1, 'MAFIA'), P(2, 'MAFIA'))).toMatchObject({ ok: false });
    expect(validateMafiaTarget(P(1, 'MAFIA'), P(5, 'CITIZEN', false))).toMatchObject({ ok: false, code: 'TARGET_ELIMINATED' });
    expect(validateMafiaTarget(P(1, 'MAFIA', false), P(5, 'CITIZEN'))).toMatchObject({ ok: false, code: 'ELIMINATED' });
    expect(validateMafiaTarget(P(3, 'DOCTOR'), P(5, 'CITIZEN'))).toMatchObject({ ok: false, code: 'NOT_YOUR_ACTION' });
    expect(validateMafiaTarget(P(1, 'MAFIA'), P(5, 'CITIZEN'))).toEqual({ ok: true });
  });
});

describe('Doctor rules', () => {
  const doc: PlayerLite = { id: 3, role: 'DOCTOR', alive: true };
  const c: PlayerLite = { id: 5, role: 'CITIZEN', alive: true };
  const base = { selfSave: true, consecutive: false, lastProtectedId: null };
  it('protects a living player, never an eliminated one', () => {
    expect(validateDoctorTarget(doc, c, base)).toEqual({ ok: true });
    expect(validateDoctorTarget(doc, { ...c, alive: false }, base)).toMatchObject({ ok: false, code: 'TARGET_ELIMINATED' });
  });
  it('self-protection follows the setting', () => {
    expect(validateDoctorTarget(doc, doc, base)).toEqual({ ok: true });
    expect(validateDoctorTarget(doc, doc, { ...base, selfSave: false })).toMatchObject({ ok: false, code: 'NO_SELF_SAVE' });
  });
  it('consecutive protection of the same player is blocked by default', () => {
    expect(validateDoctorTarget(doc, c, { ...base, lastProtectedId: 5 })).toMatchObject({ ok: false, code: 'NO_CONSECUTIVE' });
    expect(validateDoctorTarget(doc, c, { ...base, lastProtectedId: 5, consecutive: true })).toEqual({ ok: true });
  });
  it('only a living Doctor can protect', () => {
    expect(validateDoctorTarget({ ...doc, alive: false }, c, base)).toMatchObject({ ok: false, code: 'ELIMINATED' });
    expect(validateDoctorTarget(c, c, base)).toMatchObject({ ok: false, code: 'NOT_YOUR_ACTION' });
  });
});

describe('Detective investigation', () => {
  it('returns MAFIA / NOT_MAFIA from the target role', () => {
    expect(investigate({ id: 1, role: 'MAFIA', alive: true })).toBe('MAFIA');
    for (const r of ['DOCTOR', 'DETECTIVE', 'CITIZEN'] as Role[]) expect(investigate({ id: 1, role: r, alive: true })).toBe('NOT_MAFIA');
  });
  it('cannot investigate themselves or eliminated players', () => {
    const det: PlayerLite = { id: 4, role: 'DETECTIVE', alive: true };
    expect(validateDetectiveTarget(det, det)).toMatchObject({ ok: false });
    expect(validateDetectiveTarget(det, { id: 1, role: 'MAFIA', alive: false })).toMatchObject({ ok: false, code: 'TARGET_ELIMINATED' });
    expect(validateDetectiveTarget(det, { id: 1, role: 'MAFIA', alive: true })).toEqual({ ok: true });
  });
});

describe('night sequence (God NEXT / PREVIOUS, skipping absent roles)', () => {
  const all = { MAFIA: 2, DOCTOR: 1, DETECTIVE: 1 };
  it('has the 12 instructions in order with the exact narration', () => {
    expect(NIGHT_STEPS.map((s) => s.narration).slice(0, 11)).toEqual([
      'Everyone, close your eyes.', 'Mafia, open your eyes.',
      'Mafia, identify your fellow Mafia members and decide whom you want to eliminate.', 'Mafia, close your eyes.',
      'Doctor, open your eyes.', 'Doctor, choose one person you want to save tonight.', 'Doctor, close your eyes.',
      'Detective, open your eyes.', 'Detective, choose one person you want to investigate.', 'Detective, close your eyes.',
      'Everyone, wake up!',
    ]);
    expect(LAST_NIGHT_STEP).toBe(11);
  });
  it('NEXT walks every step, PREVIOUS walks back', () => {
    const seen: number[] = [0];
    let i: number | null = 0;
    while ((i = nextStepIndex(i!, all)) !== null) seen.push(i);
    expect(seen).toEqual(ids(12).map((n) => n - 1));
    expect(prevStepIndex(5, all)).toBe(4);
    expect(prevStepIndex(0, all)).toBeNull();
  });
  it('skips Doctor steps when no Doctor is alive and Detective steps when none is configured', () => {
    const noDoc = { MAFIA: 2, DOCTOR: 0, DETECTIVE: 1 };
    expect(nextStepIndex(3, noDoc)).toBe(7);
    expect(prevStepIndex(7, noDoc)).toBe(3);
    const none = { MAFIA: 1, DOCTOR: 0, DETECTIVE: 0 };
    expect(nextStepIndex(3, none)).toBe(10);
    expect(activePlan(none).filter((s) => !s.skipped).map((s) => s.key)).toEqual(['EVERYONE_SLEEP', 'MAFIA_WAKE', 'MAFIA_ACT', 'MAFIA_SLEEP', 'EVERYONE_WAKE', 'ANNOUNCE']);
    expect(progressOf(10, none)).toEqual({ position: 5, total: 6 });
  });
  it('NEXT from an action step needs the action or an explicit override', () => {
    const st = { MAFIA: 'PENDING', DOCTOR: 'WAITING', DETECTIVE: 'WAITING' } as const;
    expect(nextNeedsOverride(2, st)).toBe('MAFIA');
    expect(nextNeedsOverride(2, { ...st, MAFIA: 'SUBMITTED' })).toBeNull();
    expect(nextNeedsOverride(5, st)).toBe('DOCTOR');
    expect(nextNeedsOverride(8, { ...st, DETECTIVE: 'LOCKED' })).toBeNull();
    expect(nextNeedsOverride(0, st)).toBeNull();
  });
  it('actions are accepted only while the role is awake', () => {
    expect(actionWindow('MAFIA')).toEqual([1, 2]);
    expect(actionWindow('DOCTOR')).toEqual([4, 5]);
    expect(actionWindow('DETECTIVE')).toEqual([7, 8]);
  });
});

describe('night resolution', () => {
  it('kills the target unless protected', () => {
    expect(resolveNight({ mafiaTargetId: 5, protectedIds: [3], aliveIds: [1, 3, 5] })).toEqual({ outcome: 'KILLED', victimId: 5, targetId: 5 });
    expect(resolveNight({ mafiaTargetId: 5, protectedIds: [5], aliveIds: [1, 3, 5] })).toEqual({ outcome: 'SAVED', victimId: null, targetId: 5 });
    expect(resolveNight({ mafiaTargetId: null, protectedIds: [], aliveIds: [1] }).outcome).toBe('NO_KILL');
    expect(resolveNight({ mafiaTargetId: 9, protectedIds: [], aliveIds: [1] }).outcome).toBe('NO_KILL');
  });
  it('produces the exact announcements, with the role only when reveal is on', () => {
    expect(nightAnnouncement({ outcome: 'SAVED', victimId: null, targetId: 5 }, null, null)).toBe('Fortunately, the Doctor saved the victim. Nobody was eliminated last night.');
    expect(nightAnnouncement({ outcome: 'KILLED', victimId: 5, targetId: 5 }, 'Mai', null)).toBe('Unfortunately, Mai has been eliminated.');
    expect(nightAnnouncement({ outcome: 'KILLED', victimId: 5, targetId: 5 }, 'Mai', 'CITIZEN')).toBe('Unfortunately, Mai has been eliminated. They were a Citizen.');
    expect(nightAnnouncement({ outcome: 'KILLED', victimId: 5, targetId: 5 }, 'Mai', 'MAFIA')).toMatch(/a member of the Mafia/);
  });
});

describe('day voting', () => {
  const P = (id: number, alive = true): PlayerLite => ({ id, role: 'CITIZEN', alive });
  it('only living players vote, only for living players, not themselves by default', () => {
    const o = { candidates: null, selfVote: false };
    expect(validateVote(P(1), P(2), o)).toEqual({ ok: true });
    expect(validateVote(P(1, false), P(2), o)).toMatchObject({ ok: false, code: 'ELIMINATED' });
    expect(validateVote(P(1), P(2, false), o)).toMatchObject({ ok: false, code: 'TARGET_ELIMINATED' });
    expect(validateVote(P(1), P(1), o)).toMatchObject({ ok: false, code: 'NO_SELF_VOTE' });
    expect(validateVote(P(1), P(1), { ...o, selfVote: true })).toEqual({ ok: true });
    expect(validateVote(P(1), P(3), { candidates: [2, 4], selfVote: false })).toMatchObject({ ok: false, code: 'NOT_A_CANDIDATE' });
  });
  it('counts one vote per living player and ignores invalid ones', () => {
    const t = tallyVotes([
      { voterId: 1, targetId: 3 }, { voterId: 1, targetId: 4 }, // duplicate voter → only first counts
      { voterId: 2, targetId: 3 }, { voterId: 9, targetId: 4 }, // 9 is eliminated
      { voterId: 5, targetId: 99 },                           // not a candidate
    ], [1, 2, 3, 4, 5], [1, 2, 3, 4, 5]);
    expect(t).toEqual({ counts: { 3: 2 }, max: 2, leaders: [3], totalVotes: 2 });
    expect(decideVote(t, 1, 'REVOTE_THEN_NONE')).toEqual({ type: 'ELIMINATE', playerId: 3 });
  });
  it('tie → revote among the tied players → still tied → nobody eliminated', () => {
    const t1 = tallyVotes([{ voterId: 1, targetId: 3 }, { voterId: 2, targetId: 4 }], [1, 2, 3, 4], [1, 2, 3, 4]);
    expect(decideVote(t1, 1, 'REVOTE_THEN_NONE')).toEqual({ type: 'REVOTE', tied: [3, 4] });
    const t2 = tallyVotes([{ voterId: 1, targetId: 3 }, { voterId: 2, targetId: 4 }], [1, 2, 3, 4], [3, 4]);
    expect(decideVote(t2, 2, 'REVOTE_THEN_NONE')).toEqual({ type: 'NO_ELIMINATION', reason: 'TIE_AFTER_REVOTE' });
    expect(decideVote(t1, 1, 'NO_ELIMINATION')).toEqual({ type: 'NO_ELIMINATION', reason: 'TIE' });
    expect(decideVote(tallyVotes([], [1], [1]), 1, 'REVOTE_THEN_NONE')).toEqual({ type: 'NO_ELIMINATION', reason: 'NO_VOTES' });
  });
});

describe('victory conditions', () => {
  const team = (mafia: number, village: number, deadMafia = 0) => [
    ...Array.from({ length: mafia }, () => ({ role: 'MAFIA' as Role, alive: true })),
    ...Array.from({ length: deadMafia }, () => ({ role: 'MAFIA' as Role, alive: false })),
    ...Array.from({ length: village }, () => ({ role: 'CITIZEN' as Role, alive: true })),
  ];
  it('matches the examples from the brief', () => {
    expect(checkVictory(team(3, 10))).toBeNull();
    expect(checkVictory(team(3, 5))).toBeNull();
    expect(checkVictory(team(3, 3))).toBe('MAFIA');
    expect(checkVictory(team(2, 1))).toBe('MAFIA');
    expect(checkVictory(team(0, 5, 3))).toBe('VILLAGE');
  });
  it('counts Doctor and Detective as villagers and ignores eliminated players', () => {
    expect(checkVictory([{ role: 'MAFIA', alive: true }, { role: 'DOCTOR', alive: true }, { role: 'DETECTIVE', alive: true }, { role: 'CITIZEN', alive: false }])).toBeNull();
    expect(checkVictory([{ role: 'MAFIA', alive: true }, { role: 'DOCTOR', alive: true }, { role: 'DETECTIVE', alive: false }])).toBe('MAFIA');
  });
});
