export type Role = 'MAFIA' | 'DOCTOR' | 'DETECTIVE' | 'CITIZEN';
export type Phase = 'LOBBY' | 'ROLES' | 'NIGHT' | 'DAY' | 'VOTING' | 'VOTE_RESULT' | 'ENDED';
export type ActionStatus = 'NOT_NEEDED' | 'WAITING' | 'PENDING' | 'SUBMITTED' | 'LOCKED' | 'SKIPPED';
export type Team = 'MAFIA' | 'VILLAGE' | 'NONE';

export interface MafiaConfig {
  totalPlayers: number; mafiaCount: number; doctorCount: number; detectiveCount: number;
  discussionSeconds: number; votingSeconds: number; roleRevealEnabled: boolean; doctorSelfSaveEnabled: boolean;
  doctorConsecutiveProtectionEnabled: boolean; tieRule: 'REVOTE_THEN_NONE' | 'NO_ELIMINATION'; selfVoteEnabled: boolean;
  voteChangeEnabled: boolean; mafiaChatEnabled: boolean; mafiaDecisionRule: 'MAJORITY' | 'UNANIMOUS';
}

export interface GameInfo {
  id: number; title: string; status: 'LOBBY' | 'IN_PROGRESS' | 'ENDED'; phase: Phase; night: number; day: number;
  instructionIndex: number; narrationSeq: number; paused: boolean; timerEndsAt: string | null; timerRemainingMs: number | null; timerTotalMs: number; winningTeam: Team | null;
  rolesRevealed: boolean; phoneActions?: boolean; aliveCount: number; eliminatedCount: number; joinedCount: number;
}
export interface Narration { title: string | null; text: string | null; phaseLabel: string }

export interface VoteResults {
  counts: { id: number; name: string; votes: number }[]; totalVotes: number;
  decision: { type: 'ELIMINATE' | 'REVOTE' | 'NO_ELIMINATION'; playerId?: number; tied?: number[]; reason?: string };
  announcement: string | null; override: unknown; breakdown?: { voter: string; target: string }[];
}
export interface VotingView {
  id?: number; round: number; status: 'OPEN' | 'CLOSED' | 'REVEALED'; endsAt: string | null; remainingMs: number | null; totalMs: number | null; isRevote: boolean;
  candidates: { id: number; name: string }[]; votedCount: number; eligibleCount: number; results: VoteResults | null;
}

export interface GodPlayer {
  id: number; name: string; role: Role | null; alive: boolean; online: boolean; roleSeen: boolean; eliminatedCause: string | null;
  eliminatedDay: number | null; revealed: boolean; linkedBingo: boolean; practice: boolean; nightDetail: string | null; voteDetail: string | null; voted: boolean | null; nightAction: string | null; protectedLastNight: boolean;
}
export interface GodState {
  game: GameInfo & {
    code: string; displayToken: string; joiningOpen: boolean; tvShowNarration: boolean;
    archivedAt?: string | null; role?: 'owner' | 'cohost'; createdAt?: string;
  };
  config: MafiaConfig;
  distribution: { MAFIA: number; DOCTOR: number; DETECTIVE: number; CITIZEN: number; total: number };
  pin: string | null; joinUrl: string; tvUrl: string; serverNow: string;
  narration: Narration;
  step: null | { index: number; key: string; phase: string; title: string; narration: string; role: Role | null; awake: Role | null; action: boolean; progress: { position: number; total: number }; resolved: boolean };
  plan: { index: number; key: string; title: string; skipped: boolean; done: boolean }[];
  actions: null | {
    MAFIA: { status: ActionStatus; votes: number; needed: number; livingMafia: number; leadingId: number | null; leadingName: string | null; targetName: string | null; picks: { voter: string; target: string }[]; members: { name: string; pick: string | null }[]; decided: string | null; mafiaStatus: 'OPEN' | 'LOCKED' | 'SKIPPED' | null };
    DOCTOR: { status: ActionStatus; living: number; submitted: number; targets: { doctor: string; target: string }[] };
    DETECTIVE: { status: ActionStatus; living: number; submitted: number; results: { detective: string; target: string; result: string }[] };
  };
  night: null | { number: number; outcome: string | null; victim: string | null; announcement: string | null; resolved: boolean };
  lastAnnouncement: string | null;
  voting: (VotingView & { voterIds?: number[]; ballots: { voter: string; target: string }[] }) | null;
  story: StoryEntry[];
  players: GodPlayer[];
  investigations: { night: number; detective: string; target: string; result: string }[];
  chat: { id: number; night: number; from: string; body: string; at: string }[];
  cohosts?: { id: number; email: string; name: string }[];
}

export interface PlayerState {
  me: { id: number; name: string; role: Role | null; alive: boolean; roleSeen: boolean; eliminatedCause: string | null };
  game: GameInfo & { settings: { selfVote: boolean; voteChange: boolean; roleReveal: boolean } };
  serverNow: string;
  narration: Narration;
  step: null | { index: number; key: string; awake: Role | null };
  myTurn: boolean;
  roster: { id: number; name: string; alive: boolean; role: Role | null; isMe: boolean; isTeammate: boolean }[];
  mafia: null | {
    teammates: { id: number; name: string; alive: boolean }[]; targets: { id: number; name: string }[];
    picks: { voterId: number; voter: string; targetId: number; target: string }[]; myPick: number | null;
    status: ActionStatus; needed: number; votes: number; rule: string; agreedName: string | null; locked: boolean;
    chatEnabled: boolean; chat: { id: number; from: string; mine: boolean; body: string; at: string }[];
  };
  doctor: null | { targets: { id: number; name: string; isSelf: boolean; blocked: string | null }[]; myTarget: number | null; locked: boolean };
  detective: null | { targets: { id: number; name: string }[]; tonight: { target: string; result: 'MAFIA' | 'NOT_MAFIA' } | null; history: { night: number; target: string; result: string }[]; locked: boolean };
  voting: (VotingView & { myVote: number | null; canVote: boolean }) | null;
  lastAnnouncement: string | null;
}

export interface TvState {
  game: GameInfo & { totalPlayers: number; showNarration: boolean };
  serverNow: string; pin: string | null; joinUrl: string | null;
  narration: Narration; nightAnnouncement: string | null;
  roster: { id: number; name: string; alive: boolean; role: Role | null }[];
  voting: VotingView | null;
}

export interface MafiaResults {
  title: string; status: string; winningTeam: Team | null; nights: number; days: number;
  players: { name: string; alive: boolean; role: Role | null; eliminatedCause: string | null; eliminatedDay: number | null }[];
  timeline: { id: number; type: string; at: string; night: number | null; day: number | null; details: any }[];
}

export const MAFIA_EVENTS = [
  'mafia:player-joined', 'mafia:game-started', 'mafia:role-assigned', 'mafia:role-revealed-private', 'mafia:god-instruction-changed',
  'mafia:night-action-requested', 'mafia:night-action-submitted', 'mafia:night-action-status', 'mafia:night-resolved', 'mafia:player-eliminated',
  'mafia:discussion-started', 'mafia:voting-started', 'mafia:vote-submitted', 'mafia:voting-closed', 'mafia:voting-results', 'mafia:revote-started',
  'mafia:game-ended', 'mafia:roles-revealed', 'mafia:paused', 'mafia:resumed', 'mafia:game-updated', 'mafia:team-chat', 'mafia:presence',
];

export const ROLE_INFO: Record<Role, { label: string; title: string; lines: string[]; color: string }> = {
  MAFIA: { label: 'Mafia', title: 'You are a member of the Mafia.', lines: ['If there are other Mafia, you will see who they are.', 'At night, choose a villager to eliminate. Stay hidden by day.'], color: 'text-red-400' },
  DOCTOR: { label: 'Doctor', title: 'You are the Doctor.', lines: ['Protect one living player each night.'], color: 'text-emerald-300' },
  DETECTIVE: { label: 'Detective', title: 'You are the Detective.', lines: ['Investigate one living player each night to determine whether they are Mafia.'], color: 'text-sky-300' },
  CITIZEN: { label: 'Citizen', title: 'You are a Citizen.', lines: ['Find the Mafia through discussion and voting.'], color: 'text-gold-300' },
};
/** Mafia role-card lines, worded for a lone Mafia member or a team. */
/** Role-card lines after reveal — worded for a lone Mafia member or a team. */
export const mafiaLines = (teammates: number) => teammates > 0
  ? ['Identify your fellow Mafia members.', 'Work together at night to eliminate villagers.']
  : ['You are the only Mafia member.', 'Each night, choose someone to eliminate. Stay hidden by day.'];
export const TEAM_LABEL: Record<Team, string> = { MAFIA: 'The Mafia win!', VILLAGE: 'The Villagers win!', NONE: 'Game ended by God' };
export const PHASE_LABEL: Record<Phase, string> = { LOBBY: 'Lobby', ROLES: 'Role reveal', NIGHT: 'Night', DAY: 'Day discussion', VOTING: 'Voting', VOTE_RESULT: 'Voting result', ENDED: 'Game over' };

export interface StoryEntry { id: number; at: string; night: number | null; day: number | null; kind: 'NIGHT' | 'DAY' | 'GAME'; text: string; override: boolean; reason: string | null; important: boolean }
