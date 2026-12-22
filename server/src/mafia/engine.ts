/**
 * Pure Mafia rules engine — no database, no I/O. Everything here is deterministic given its
 * inputs (role assignment takes an injectable random source), so it can be unit-tested fully.
 */
import crypto from 'node:crypto';

export const ROLES = ['MAFIA', 'DOCTOR', 'DETECTIVE', 'CITIZEN'] as const;
export type Role = (typeof ROLES)[number];
export type Team = 'MAFIA' | 'VILLAGE';
export const teamOf = (r: Role): Team => (r === 'MAFIA' ? 'MAFIA' : 'VILLAGE');

export const LIMITS = { minPlayers: 6, maxPlayers: 30, minDiscussion: 30, maxDiscussion: 1800, minVoting: 15, maxVoting: 600 } as const;

export type TieRule = 'REVOTE_THEN_NONE' | 'NO_ELIMINATION';
export type MafiaDecisionRule = 'MAJORITY' | 'UNANIMOUS';

export interface MafiaConfig {
  totalPlayers: number;
  mafiaCount: number;
  doctorCount: number;
  detectiveCount: number;
  discussionSeconds: number;
  votingSeconds: number;
  roleRevealEnabled: boolean;
  doctorSelfSaveEnabled: boolean;
  doctorConsecutiveProtectionEnabled: boolean;
  tieRule: TieRule;
  selfVoteEnabled: boolean;
  voteChangeEnabled: boolean;
  mafiaChatEnabled: boolean;
  mafiaDecisionRule: MafiaDecisionRule;
}

export const DEFAULT_CONFIG: MafiaConfig = {
  totalPlayers: 6, mafiaCount: 1, doctorCount: 1, detectiveCount: 1,
  discussionSeconds: 180, votingSeconds: 60,
  roleRevealEnabled: true, doctorSelfSaveEnabled: true, doctorConsecutiveProtectionEnabled: false,
  tieRule: 'REVOTE_THEN_NONE', selfVoteEnabled: false, voteChangeEnabled: true, mafiaChatEnabled: true,
  mafiaDecisionRule: 'MAJORITY',
};

export interface Distribution { MAFIA: number; DOCTOR: number; DETECTIVE: number; CITIZEN: number; total: number }

export function distribution(c: Pick<MafiaConfig, 'totalPlayers' | 'mafiaCount' | 'doctorCount' | 'detectiveCount'>): Distribution {
  return { MAFIA: c.mafiaCount, DOCTOR: c.doctorCount, DETECTIVE: c.detectiveCount, CITIZEN: c.totalPlayers - c.mafiaCount - c.doctorCount - c.detectiveCount, total: c.totalPlayers };
}

/** Returns a list of human-readable problems; empty list = valid. */
export function validateConfig(c: Pick<MafiaConfig, 'totalPlayers' | 'mafiaCount' | 'doctorCount' | 'detectiveCount'> & Partial<MafiaConfig>): string[] {
  const errors: string[] = [];
  const ints = [c.totalPlayers, c.mafiaCount, c.doctorCount, c.detectiveCount];
  if (ints.some((n) => !Number.isInteger(n) || n < 0)) return ['All counts must be whole numbers of 0 or more.'];
  if (c.totalPlayers < LIMITS.minPlayers) errors.push(`At least ${LIMITS.minPlayers} players are required.`);
  if (c.totalPlayers > LIMITS.maxPlayers) errors.push(`At most ${LIMITS.maxPlayers} players are supported.`);
  if (c.mafiaCount < 1) errors.push('At least 1 Mafia member is required.');
  const special = c.mafiaCount + c.doctorCount + c.detectiveCount;
  if (special > c.totalPlayers) errors.push('Role counts cannot be more than the total number of players.');
  else if (special >= c.totalPlayers) errors.push('At least one Citizen must remain (special roles must be fewer than the total players).');
  if (c.mafiaCount >= 1 && c.mafiaCount >= c.totalPlayers - c.mafiaCount) errors.push('Mafia must be fewer than everyone else, otherwise the Mafia win immediately.');
  if (c.discussionSeconds !== undefined && (c.discussionSeconds < LIMITS.minDiscussion || c.discussionSeconds > LIMITS.maxDiscussion)) errors.push('Discussion must be between 30 seconds and 30 minutes.');
  if (c.votingSeconds !== undefined && (c.votingSeconds < LIMITS.minVoting || c.votingSeconds > LIMITS.maxVoting)) errors.push('Voting must be between 15 seconds and 10 minutes.');
  return errors;
}

export type RandomInt = (maxExclusive: number) => number;
export const secureRandomInt: RandomInt = (max) => crypto.randomInt(0, max);

/** Fisher–Yates with a cryptographically secure RNG. */
export function secureShuffle<T>(items: readonly T[], rand: RandomInt = secureRandomInt): T[] {
  const a = [...items];
  for (let i = a.length - 1; i > 0; i--) {
    const j = rand(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/**
 * In-person Mafia: phones only reveal secret roles. Night/day actions and votes are run by the host
 * (no phone taps mid-game — brightness and notification sounds spoil who is awake).
 */
export const MAFIA_PHONE_ACTIONS = false;

/** Assigns exactly the configured roles to the given players (one role each). Cryptographically random. */
export function assignRoles(playerIds: readonly number[], c: Pick<MafiaConfig, 'totalPlayers' | 'mafiaCount' | 'doctorCount' | 'detectiveCount'>, rand: RandomInt = secureRandomInt): Map<number, Role> {
  if (new Set(playerIds).size !== playerIds.length) throw new Error('Duplicate player ids');
  if (playerIds.length !== c.totalPlayers) throw new Error(`Expected ${c.totalPlayers} players, got ${playerIds.length}`);
  const errs = validateConfig(c);
  if (errs.length) throw new Error(errs[0]);
  const d = distribution(c);
  const deck: Role[] = [
    ...Array<Role>(d.MAFIA).fill('MAFIA'), ...Array<Role>(d.DOCTOR).fill('DOCTOR'),
    ...Array<Role>(d.DETECTIVE).fill('DETECTIVE'), ...Array<Role>(d.CITIZEN).fill('CITIZEN'),
  ];
  // Shuffle both the role deck and the player order so join-order cannot bias who gets Mafia.
  const shuffledRoles = secureShuffle(deck, rand);
  const shuffledPlayers = secureShuffle(playerIds, rand);
  return new Map(shuffledPlayers.map((id, i) => [id, shuffledRoles[i]]));
}

/* -------------------------------------------------------------------------------------------
 * Night narration sequence (instructions 1–12). Instruction 13 (discussion) is the DAY phase.
 * ----------------------------------------------------------------------------------------- */
export type StepKey =
  | 'EVERYONE_SLEEP' | 'MAFIA_WAKE' | 'MAFIA_ACT' | 'MAFIA_SLEEP'
  | 'DOCTOR_WAKE' | 'DOCTOR_ACT' | 'DOCTOR_SLEEP'
  | 'DETECTIVE_WAKE' | 'DETECTIVE_ACT' | 'DETECTIVE_SLEEP'
  | 'EVERYONE_WAKE' | 'ANNOUNCE';
export type ActionRole = 'MAFIA' | 'DOCTOR' | 'DETECTIVE';

export interface NightStep { index: number; key: StepKey; phase: string; title: string; narration: string; role: ActionRole | null; awake: ActionRole | null; action: boolean }

export const NIGHT_STEPS: readonly NightStep[] = [
  { index: 0, key: 'EVERYONE_SLEEP', phase: 'Everyone sleeps', title: 'Night falls', narration: 'Everyone, close your eyes.', role: null, awake: null, action: false },
  { index: 1, key: 'MAFIA_WAKE', phase: 'Mafia wakes up', title: 'Mafia wake up', narration: 'Mafia, open your eyes.', role: 'MAFIA', awake: 'MAFIA', action: false },
  { index: 2, key: 'MAFIA_ACT', phase: 'Mafia wakes up', title: 'Mafia choose a victim', narration: 'Mafia, identify your fellow Mafia members and decide whom you want to eliminate.', role: 'MAFIA', awake: 'MAFIA', action: true },
  { index: 3, key: 'MAFIA_SLEEP', phase: 'Mafia wakes up', title: 'Mafia sleep', narration: 'Mafia, close your eyes.', role: 'MAFIA', awake: null, action: false },
  { index: 4, key: 'DOCTOR_WAKE', phase: 'Doctor wakes up', title: 'Doctor wake up', narration: 'Doctor, open your eyes.', role: 'DOCTOR', awake: 'DOCTOR', action: false },
  { index: 5, key: 'DOCTOR_ACT', phase: 'Doctor wakes up', title: 'Doctor choose who to save', narration: 'Doctor, choose one person you want to save tonight.', role: 'DOCTOR', awake: 'DOCTOR', action: true },
  { index: 6, key: 'DOCTOR_SLEEP', phase: 'Doctor wakes up', title: 'Doctor sleep', narration: 'Doctor, close your eyes.', role: 'DOCTOR', awake: null, action: false },
  { index: 7, key: 'DETECTIVE_WAKE', phase: 'Detective wakes up', title: 'Detective wake up', narration: 'Detective, open your eyes.', role: 'DETECTIVE', awake: 'DETECTIVE', action: false },
  { index: 8, key: 'DETECTIVE_ACT', phase: 'Detective wakes up', title: 'Detective investigate', narration: 'Detective, choose one person you want to investigate.', role: 'DETECTIVE', awake: 'DETECTIVE', action: true },
  { index: 9, key: 'DETECTIVE_SLEEP', phase: 'Detective wakes up', title: 'Detective sleep', narration: 'Detective, close your eyes.', role: 'DETECTIVE', awake: null, action: false },
  { index: 10, key: 'EVERYONE_WAKE', phase: 'Everyone wakes up', title: 'Morning', narration: 'Everyone, wake up!', role: null, awake: null, action: false },
  { index: 11, key: 'ANNOUNCE', phase: 'Everyone wakes up', title: 'Night result', narration: '', role: null, awake: null, action: false },
];
/**
 * The night script, worded for how many members of each role are awake (singular/plural).
 * God's script uses the live count. Public screens (TV, phones) must pass a count that reveals nothing new:
 * the live count when eliminated roles are revealed anyway, otherwise the configured set-up count.
 */
export function scriptStep(step: NightStep, counts: AliveRoles): NightStep {
  if (!step.role) return step;
  const n = Math.max(1, counts[step.role]);
  const many = n > 1;
  const who = step.role === 'MAFIA' ? 'Mafia' : step.role === 'DOCTOR' ? (many ? 'Doctors' : 'Doctor') : (many ? 'Detectives' : 'Detective');
  const verb = (one: string, more: string) => (many ? more : one);
  const lines: Record<string, { title: string; narration: string; phase: string }> = {
    MAFIA_WAKE: { phase: verb('Mafia wakes up', 'Mafia wake up'), title: verb('Mafia wakes up', 'Mafia wake up'), narration: 'Mafia, open your eyes.' },
    MAFIA_ACT: {
      phase: verb('Mafia wakes up', 'Mafia wake up'), title: verb('Mafia chooses a victim', 'Mafia choose a victim'),
      narration: many ? 'Mafia, identify your fellow Mafia members and decide whom you want to eliminate.' : 'Mafia, choose who you want to eliminate tonight.',
    },
    MAFIA_SLEEP: { phase: verb('Mafia wakes up', 'Mafia wake up'), title: verb('Mafia goes to sleep', 'Mafia go to sleep'), narration: 'Mafia, close your eyes.' },
    DOCTOR_WAKE: { phase: `${who} ${verb('wakes', 'wake')} up`, title: `${who} ${verb('wakes', 'wake')} up`, narration: `${who}, open your eyes.` },
    DOCTOR_ACT: { phase: `${who} ${verb('wakes', 'wake')} up`, title: `${who} ${verb('chooses', 'choose')} who to save`, narration: many ? 'Doctors, choose who you want to save tonight.' : 'Doctor, choose one person you want to save tonight.' },
    DOCTOR_SLEEP: { phase: `${who} ${verb('wakes', 'wake')} up`, title: `${who} ${verb('goes', 'go')} to sleep`, narration: `${who}, close your eyes.` },
    DETECTIVE_WAKE: { phase: `${who} ${verb('wakes', 'wake')} up`, title: `${who} ${verb('wakes', 'wake')} up`, narration: `${who}, open your eyes.` },
    DETECTIVE_ACT: { phase: `${who} ${verb('wakes', 'wake')} up`, title: `${who} ${verb('investigates', 'investigate')}`, narration: many ? 'Detectives, choose who you want to investigate.' : 'Detective, choose one person you want to investigate.' },
    DETECTIVE_SLEEP: { phase: `${who} ${verb('wakes', 'wake')} up`, title: `${who} ${verb('goes', 'go')} to sleep`, narration: `${who}, close your eyes.` },
  };
  const l = lines[step.key];
  return l ? { ...step, ...l } : step;
}

export const LAST_NIGHT_STEP = NIGHT_STEPS.length - 1;
export const RESOLVE_FROM_STEP = 10; // NEXT on "Everyone, wake up!" resolves the night
export const DISCUSSION_NARRATION = 'You may now discuss. Find the Mafia among you!';
export const VOTING_NARRATION = 'Everyone, vote on your phones.';

export const actStepOf = (r: ActionRole) => NIGHT_STEPS.find((s) => s.role === r && s.action)!.index;
/** A role can submit while its "open your eyes" or "choose" instruction is on screen. */
export const actionWindow = (r: ActionRole): number[] => NIGHT_STEPS.filter((s) => s.role === r && s.awake === r).map((s) => s.index);

export interface AliveRoles { MAFIA: number; DOCTOR: number; DETECTIVE: number }

/** Steps of a role with no living members are skipped automatically. */
export function isStepSkipped(index: number, alive: AliveRoles) {
  const s = NIGHT_STEPS[index];
  return !!s.role && alive[s.role] <= 0;
}
export function nextStepIndex(current: number, alive: AliveRoles): number | null {
  for (let i = current + 1; i <= LAST_NIGHT_STEP; i++) if (!isStepSkipped(i, alive)) return i;
  return null;
}
export function prevStepIndex(current: number, alive: AliveRoles): number | null {
  for (let i = current - 1; i >= 0; i--) if (!isStepSkipped(i, alive)) return i;
  return null;
}
export function activePlan(alive: AliveRoles) {
  return NIGHT_STEPS.map((s) => ({ ...s, skipped: isStepSkipped(s.index, alive) }));
}

/** Narration progress: "Instruction 3 of 9" counting only non-skipped steps. */
export function progressOf(index: number, alive: AliveRoles) {
  const plan = activePlan(alive).filter((s) => !s.skipped);
  return { position: plan.findIndex((s) => s.index === index) + 1, total: plan.length };
}

export type ActionStatus = 'NOT_NEEDED' | 'WAITING' | 'PENDING' | 'SUBMITTED' | 'LOCKED' | 'SKIPPED';

/**
 * The NEXT button's gate: leaving an action step (or the "close your eyes" step that locks it)
 * requires the action to be complete, or an explicit override.
 */
export function nextNeedsOverride(current: number, statuses: Record<ActionRole, ActionStatus>): ActionRole | null {
  const s = NIGHT_STEPS[current];
  if (!s.action || !s.role) return null;
  const st = statuses[s.role];
  return st === 'SUBMITTED' || st === 'LOCKED' || st === 'SKIPPED' || st === 'NOT_NEEDED' ? null : s.role;
}

/* --------------------------------- Mafia collective decision -------------------------------- */
export interface MafiaVote { voterId: number; targetId: number }
export interface MafiaDecision { status: 'WAITING' | 'PENDING' | 'AGREED'; targetId: number | null; leadingId: number | null; tally: Record<number, number>; votes: number; needed: number; livingMafia: number }

export function mafiaDecision(votes: readonly MafiaVote[], livingMafiaIds: readonly number[], rule: MafiaDecisionRule = 'MAJORITY'): MafiaDecision {
  const living = new Set(livingMafiaIds);
  const valid = votes.filter((v) => living.has(v.voterId));
  const tally: Record<number, number> = {};
  for (const v of valid) tally[v.targetId] = (tally[v.targetId] ?? 0) + 1;
  const needed = rule === 'UNANIMOUS' ? living.size : Math.floor(living.size / 2) + 1;
  const entries = Object.entries(tally).map(([k, n]) => [Number(k), n] as const).sort((a, b) => b[1] - a[1] || a[0] - b[0]);
  const top = entries[0];
  const leadingId = top && (entries.length === 1 || entries[1][1] < top[1]) ? top[0] : null;
  const agreed = top && top[1] >= needed && living.size > 0 ? top[0] : null;
  return { status: agreed !== null ? 'AGREED' : valid.length ? 'PENDING' : 'WAITING', targetId: agreed, leadingId, tally, votes: valid.length, needed, livingMafia: living.size };
}

/* ------------------------------------------ Validation ------------------------------------- */
export interface PlayerLite { id: number; role: Role | null; alive: boolean; name?: string }

export type Check = { ok: true } | { ok: false; code: string; message: string };
const fail = (code: string, message: string): Check => ({ ok: false, code, message });
const OK: Check = { ok: true };

export function validateMafiaTarget(actor: PlayerLite | undefined, target: PlayerLite | undefined): Check {
  if (!actor || actor.role !== 'MAFIA') return fail('NOT_YOUR_ACTION', 'Only the Mafia can choose a victim.');
  if (!actor.alive) return fail('ELIMINATED', 'You have been eliminated and cannot take actions.');
  if (!target) return fail('BAD_TARGET', 'That player is not in this game.');
  if (!target.alive) return fail('TARGET_ELIMINATED', 'That player has already been eliminated.');
  if (target.role === 'MAFIA') return fail('BAD_TARGET', 'The Mafia cannot target a fellow Mafia member.');
  return OK;
}

export function validateDoctorTarget(actor: PlayerLite | undefined, target: PlayerLite | undefined, opts: { selfSave: boolean; consecutive: boolean; lastProtectedId: number | null }): Check {
  if (!actor || actor.role !== 'DOCTOR') return fail('NOT_YOUR_ACTION', 'Only the Doctor can protect someone.');
  if (!actor.alive) return fail('ELIMINATED', 'You have been eliminated and cannot take actions.');
  if (!target) return fail('BAD_TARGET', 'That player is not in this game.');
  if (!target.alive) return fail('TARGET_ELIMINATED', 'You cannot protect an eliminated player.');
  if (target.id === actor.id && !opts.selfSave) return fail('NO_SELF_SAVE', 'In this game the Doctor cannot save themselves.');
  if (!opts.consecutive && opts.lastProtectedId === target.id) return fail('NO_CONSECUTIVE', 'You protected this player last night. Choose someone else tonight.');
  return OK;
}

export function validateDetectiveTarget(actor: PlayerLite | undefined, target: PlayerLite | undefined): Check {
  if (!actor || actor.role !== 'DETECTIVE') return fail('NOT_YOUR_ACTION', 'Only the Detective can investigate.');
  if (!actor.alive) return fail('ELIMINATED', 'You have been eliminated and cannot take actions.');
  if (!target) return fail('BAD_TARGET', 'That player is not in this game.');
  if (!target.alive) return fail('TARGET_ELIMINATED', 'That player has already been eliminated.');
  if (target.id === actor.id) return fail('BAD_TARGET', 'You already know your own role. Choose someone else.');
  return OK;
}

export const investigate = (target: PlayerLite): 'MAFIA' | 'NOT_MAFIA' => (target.role === 'MAFIA' ? 'MAFIA' : 'NOT_MAFIA');

/* ---------------------------------------- Night resolution --------------------------------- */
export type NightOutcome = 'KILLED' | 'SAVED' | 'NO_KILL';
export interface NightResult { outcome: NightOutcome; victimId: number | null; targetId: number | null }

export function resolveNight(input: { mafiaTargetId: number | null; protectedIds: readonly number[]; aliveIds: readonly number[] }): NightResult {
  const t = input.mafiaTargetId;
  if (t === null || !input.aliveIds.includes(t)) return { outcome: 'NO_KILL', victimId: null, targetId: t };
  if (input.protectedIds.includes(t)) return { outcome: 'SAVED', victimId: null, targetId: t };
  return { outcome: 'KILLED', victimId: t, targetId: t };
}

export function nightAnnouncement(r: NightResult, victimName: string | null, role: Role | null): string {
  if (r.outcome === 'SAVED') return 'Fortunately, the Doctor saved the victim. Nobody was eliminated last night.';
  if (r.outcome === 'NO_KILL') return 'The night passed quietly. Nobody was eliminated last night.';
  return `Unfortunately, ${victimName ?? 'a player'} has been eliminated.${role ? ` They were ${roleArticle(role)}.` : ''}`;
}
export const ROLE_LABEL: Record<Role, string> = { MAFIA: 'Mafia', DOCTOR: 'Doctor', DETECTIVE: 'Detective', CITIZEN: 'Citizen' };
export const roleArticle = (r: Role) => (r === 'MAFIA' ? 'a member of the Mafia' : `the ${ROLE_LABEL[r]}`).replace('the Citizen', 'a Citizen');

/* --------------------------------------------- Voting -------------------------------------- */
export function validateVote(voter: PlayerLite | undefined, target: PlayerLite | undefined, opts: { candidates: readonly number[] | null; selfVote: boolean }): Check {
  if (!voter) return fail('NOT_IN_GAME', 'You are not in this game.');
  if (!voter.alive) return fail('ELIMINATED', 'Eliminated players cannot vote.');
  if (!target) return fail('BAD_TARGET', 'That player is not in this game.');
  if (!target.alive) return fail('TARGET_ELIMINATED', 'You cannot vote for an eliminated player.');
  if (target.id === voter.id && !opts.selfVote) return fail('NO_SELF_VOTE', 'You cannot vote for yourself.');
  if (opts.candidates && !opts.candidates.includes(target.id)) return fail('NOT_A_CANDIDATE', 'This revote is only between the tied players.');
  return OK;
}

export interface Tally { counts: Record<number, number>; max: number; leaders: number[]; totalVotes: number }
export function tallyVotes(votes: readonly { voterId: number; targetId: number }[], validVoterIds: readonly number[], candidateIds: readonly number[]): Tally {
  const voters = new Set(validVoterIds), cands = new Set(candidateIds), seen = new Set<number>();
  const counts: Record<number, number> = {};
  for (const v of votes) {
    if (!voters.has(v.voterId) || !cands.has(v.targetId) || seen.has(v.voterId)) continue; // one vote per living player
    seen.add(v.voterId);
    counts[v.targetId] = (counts[v.targetId] ?? 0) + 1;
  }
  const max = Math.max(0, ...Object.values(counts));
  const leaders = max > 0 ? Object.keys(counts).map(Number).filter((k) => counts[k] === max).sort((a, b) => a - b) : [];
  return { counts, max, leaders, totalVotes: seen.size };
}

export type VoteDecision =
  | { type: 'ELIMINATE'; playerId: number }
  | { type: 'REVOTE'; tied: number[] }
  | { type: 'NO_ELIMINATION'; reason: 'NO_VOTES' | 'TIE' | 'TIE_AFTER_REVOTE' };

export function decideVote(t: Tally, roundNumber: number, rule: TieRule): VoteDecision {
  if (!t.leaders.length) return { type: 'NO_ELIMINATION', reason: 'NO_VOTES' };
  if (t.leaders.length === 1) return { type: 'ELIMINATE', playerId: t.leaders[0] };
  if (rule === 'NO_ELIMINATION') return { type: 'NO_ELIMINATION', reason: 'TIE' };
  return roundNumber <= 1 ? { type: 'REVOTE', tied: t.leaders } : { type: 'NO_ELIMINATION', reason: 'TIE_AFTER_REVOTE' };
}

/* -------------------------------------------- Victory -------------------------------------- */
export function checkVictory(players: readonly Pick<PlayerLite, 'role' | 'alive'>[]): Team | null {
  const alive = players.filter((p) => p.alive && p.role);
  if (!alive.length) return null;
  const mafia = alive.filter((p) => p.role === 'MAFIA').length;
  const others = alive.length - mafia;
  if (mafia === 0) return 'VILLAGE';
  if (mafia >= others) return 'MAFIA';
  return null;
}

/* ------------------------------------- Privacy projections --------------------------------- */
export interface RosterEntry { id: number; name: string; role: Role | null; alive: boolean; revealed: boolean }
export interface VisiblePlayer { id: number; name: string; alive: boolean; role: Role | null; isMe: boolean; isTeammate: boolean }

/**
 * What one player may see about everyone:
 *  - their own role;
 *  - if they are a LIVING Mafia member, their Mafia teammates;
 *  - roles that were publicly revealed (an eliminated player when reveal is on, or everyone after God reveals all);
 *  - nothing else. Eliminated players never learn surviving players' roles.
 */
export function rosterForPlayer(viewerId: number, roster: readonly RosterEntry[], opts: { allRevealed: boolean }): VisiblePlayer[] {
  const me = roster.find((r) => r.id === viewerId);
  const seesTeam = !!me && me.role === 'MAFIA' && me.alive;
  return roster.map((r) => {
    const isMe = r.id === viewerId;
    const isTeammate = seesTeam && !isMe && r.role === 'MAFIA';
    const visible = isMe || opts.allRevealed || r.revealed || isTeammate;
    return { id: r.id, name: r.name, alive: r.alive, role: visible ? r.role : null, isMe, isTeammate };
  });
}

/** TV / public: never a role unless it was publicly revealed. */
export function rosterForPublic(roster: readonly RosterEntry[], opts: { allRevealed: boolean }) {
  return roster.map((r) => ({ id: r.id, name: r.name, alive: r.alive, role: opts.allRevealed || r.revealed ? r.role : null }));
}
