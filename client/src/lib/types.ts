export type GameStatus = 'LOBBY' | 'IN_PROGRESS' | 'PAUSED' | 'COMPLETED' | 'CANCELLED';
export type PatternCode = 'ONE_LINE' | 'TWO_LINES' | 'FOUR_CORNERS' | 'FULL_HOUSE';
export interface Called { number: number; letter: string; sequence: number; calledAt: string }
export interface PatternInfo { code: PatternCode; name: string; description?: string; enabled?: boolean; won: boolean; inReview?: boolean; wonByMe?: boolean; maxWinners?: number; winnerCount?: number }
export interface WinnerPublic { id: number; playerName: string; pattern: PatternCode; patternName: string; isMe?: boolean; winningNumber?: number | null; confirmedAt: string }
export interface Announcement { playerName: string; pattern: PatternCode; patternName: string }

export interface PlayerState {
  me: { id: number; name: string; ticketNumber: number };
  game: { name: string; status: GameStatus; callsMade: number; joiningOpen: boolean; startedAt: string | null; completedAt: string | null };
  playerCount: number;
  ticket: { number: number; grid: number[][] };
  marks: number[];
  called: Called[];
  current: Called | null;
  patterns: PatternInfo[];
  winners: WinnerPublic[];
  claims: { id: number; pattern: PatternCode; patternName: string; status: ClaimStatus; message: string; createdAt: string }[];
}
export type ClaimStatus = 'PENDING' | 'VERIFIED' | 'CONFIRMED' | 'REJECTED' | 'DISMISSED';

export interface PublicState {
  game: { name: string; code: string; status: GameStatus; joiningOpen: boolean; maxPlayers: number; callsMade: number; startedAt: string | null; completedAt: string | null };
  pin: string | null;
  joinUrl: string | null;
  playerCount: number;
  called: Called[];
  current: Called | null;
  patterns: PatternInfo[];
  winners: WinnerPublic[];
}

export interface HostClaim {
  id: number; playerId: number; playerName: string; ticketNumber: number; pattern: PatternCode; patternName: string;
  status: ClaimStatus; callsAtClaim: number; lastNumberAtClaim: number | null;
  detail: { valid: boolean; message: string; winningNumbers: number[]; missingNumbers: number[]; completeRows: number[]; completeColumns?: number[] };
  rejectReason: string | null; createdAt: string; reviewedAt: string | null; grid: number[][]; marks?: number[];
}
export interface HostWinner { id: number; playerId: number; playerName: string; ticketNumber: number; pattern: PatternCode; patternName: string; winningNumber: number | null; callsAtWin: number; confirmedAt: string }
export interface HostState {
  game: {
    id: number; name: string; code: string; status: GameStatus; joiningOpen: boolean; maxPlayers: number; uniqueWinners: boolean;
    autoCall: boolean; autoCallSeconds: number; autoClaims: boolean;
    callsMade: number; displayToken: string; startedAt: string | null; completedAt: string | null; cancelledAt: string | null;
    archivedAt?: string | null; createdAt: string; role?: 'owner' | 'cohost';
  };
  pin: string; joinUrl: string; tvUrl: string;
  playAlong: { playerId: number; name: string; ticketNumber: number } | null;
  called: Called[]; current: Called | null; remaining: number[];
  patterns: PatternInfo[]; winners: HostWinner[];
  players: { id: number; name: string; ticketNumber: number; joinedAt: string; marks: number; online: boolean; isHost?: boolean }[];
  playerCount: number;
  claims: HostClaim[];
  cohosts?: { id: number; email: string; name: string }[];
}
export interface Results {
  name: string; status: GameStatus; callsMade: number; playerCount: number; startedAt: string | null; completedAt: string | null;
  patterns: { code: PatternCode; name: string; winners: { playerName: string; ticketNumber: number; winningNumber: number | null; callsAtWin: number }[] }[];
}
export const PATTERN_META: Record<PatternCode, { name: string; description: string }> = {
  ONE_LINE: { name: 'One Line', description: 'Any one complete row or column (diagonals don’t count)' },
  TWO_LINES: { name: 'Two Lines', description: 'Any two complete rows or columns, in any mix (no diagonals)' },
  FOUR_CORNERS: { name: 'Four Corners', description: 'The four corner numbers' },
  FULL_HOUSE: { name: 'Full House', description: 'All 24 numbers on the ticket' },
};
export const STATUS_LABEL: Record<GameStatus, string> = {
  LOBBY: 'Waiting to start', IN_PROGRESS: 'Game in progress', PAUSED: 'Paused', COMPLETED: 'Game finished', CANCELLED: 'Game cancelled',
};

export interface DrawInfo { drawId: string; pattern: PatternCode; patternName: string; candidates: string[]; winners: string[]; durationMs: number }
export interface BannerInfo { id: number; kind: 'claim' | 'wrong'; playerName: string; patternName: string }
