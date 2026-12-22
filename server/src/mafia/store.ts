/** Mafia DB row types, loaders and the event (history/audit) writer. */
import { query, execute, type Db } from '../db/pool.js';
import { conflict, forbidden, notFound } from '../lib/errors.js';
import { sha256 } from '../lib/crypto.js';
import { getPool } from '../db/pool.js';
import type { AliveRoles, MafiaConfig, MafiaDecisionRule, PlayerLite, Role, RosterEntry, TieRule } from './engine.js';

export type GameStatus = 'LOBBY' | 'IN_PROGRESS' | 'ENDED';
export type Phase = 'LOBBY' | 'ROLES' | 'NIGHT' | 'DAY' | 'VOTING' | 'VOTE_RESULT' | 'ENDED';

export interface MGameRow {
  id: number; code: string; display_token: string; title: string; pin_hash: string; pin_encrypted: string;
  status: GameStatus; joining_open: number; total_players: number; mafia_count: number; doctor_count: number; detective_count: number;
  discussion_duration: number; voting_duration: number; role_reveal_enabled: number; doctor_self_save_enabled: number;
  doctor_consecutive_protection_enabled: number; tie_rule: TieRule; self_vote_enabled: number; vote_change_enabled: number;
  mafia_chat_enabled: number; mafia_decision_rule: MafiaDecisionRule; current_day: number; current_night: number; current_phase: Phase;
  current_instruction_index: number; narration_seq: number; is_paused: number; paused_at: Date | null; tv_show_narration: number;
  phase_started_at: Date | null; timer_ends_at: Date | null; roles_revealed: number; winning_team: 'MAFIA' | 'VILLAGE' | 'NONE' | null;
  last_announcement: string | null; created_by: number; started_at: Date | null; completed_at: Date | null; archived_at: Date | null; created_at: Date;
}
export interface MPlayerRow {
  id: number; game_id: number; bingo_player_id: number | null; is_practice: number; display_name: string; name_key: string; session_token_hash: string;
  recovery_code_hash: string; role: Role | null; status: 'ALIVE' | 'ELIMINATED'; role_seen_at: Date | null; role_publicly_revealed: number;
  eliminated_cause: 'NIGHT' | 'VOTE' | 'HOST' | null; eliminated_day: number | null; joined_at: Date; eliminated_at: Date | null;
}
export interface MNightRow {
  id: number; game_id: number; night_number: number; mafia_status: 'OPEN' | 'LOCKED' | 'SKIPPED'; mafia_target_id: number | null;
  doctor_status: 'OPEN' | 'LOCKED' | 'SKIPPED' | 'ABSENT'; detective_status: 'OPEN' | 'LOCKED' | 'SKIPPED' | 'ABSENT';
  outcome: 'KILLED' | 'SAVED' | 'NO_KILL' | null; victim_id: number | null; announcement: string | null; resolved_at: Date | null;
}
export interface MActionRow { id: number; night_number: number; actor_player_id: number; action_type: 'MAFIA_VOTE' | 'DOCTOR_PROTECT' | 'DETECTIVE_INVESTIGATE'; target_player_id: number; status: 'SUBMITTED' | 'LOCKED' | 'VOID'; updated_at: Date }
export interface MRoundRow {
  id: number; game_id: number; day_number: number; round_number: number; status: 'OPEN' | 'CLOSED' | 'REVEALED';
  candidates: number[] | string | null; result: any; eliminated_player_id: number | null; started_at: Date; ends_at: Date | null; closed_at: Date | null; revealed_at: Date | null;
}

export const parseJson = <T>(v: unknown): T => (typeof v === 'string' ? JSON.parse(v) : v) as T;

export async function loadGame(db: Db, id: number, forUpdate = false): Promise<MGameRow> {
  const [g] = await query<MGameRow>(db, `SELECT * FROM mafia_games WHERE id = ?${forUpdate ? ' FOR UPDATE' : ''}`, [id]);
  if (!g) throw notFound('Mafia game not found');
  return g;
}
export async function loadOwned(db: Db, id: number, adminId: number, forUpdate = false, allowArchived = false) {
  const g = await loadGame(db, id, forUpdate);
  if (g.created_by !== adminId) {
    const [c] = await query<{ ok: number }>(db, 'SELECT 1 AS ok FROM mafia_game_cohosts WHERE game_id = ? AND admin_id = ? LIMIT 1', [id, adminId]);
    if (!c) throw forbidden('You are not the host (God) of this game');
  }
  // Mutations lock the row (forUpdate); archived games are read-only except restore/purge/archive.
  if (forUpdate && g.archived_at && !allowArchived) assertMafiaNotArchived(g);
  return g;
}

export function assertMafiaOwner(g: MGameRow, adminId: number) {
  if (g.created_by !== adminId) throw forbidden('Only the game owner can do this');
}

export function assertMafiaNotArchived(g: MGameRow) {
  if (g.archived_at) throw conflict('ARCHIVED', 'This game is archived. Restore it from Archived games first.');
}
export async function loadPlayers(db: Db, gameId: number) {
  return query<MPlayerRow>(db, 'SELECT * FROM mafia_players WHERE game_id = ? ORDER BY joined_at, id', [gameId]);
}
export async function loadNight(db: Db, gameId: number, night: number): Promise<MNightRow | null> {
  const [n] = await query<MNightRow>(db, 'SELECT * FROM mafia_nights WHERE game_id = ? AND night_number = ?', [gameId, night]);
  return n ?? null;
}
export async function loadActions(db: Db, gameId: number, night: number) {
  return query<MActionRow>(db, `SELECT * FROM mafia_actions WHERE game_id = ? AND night_number = ? AND status <> 'VOID' ORDER BY id`, [gameId, night]);
}
export async function currentRound(db: Db, gameId: number, day: number): Promise<MRoundRow | null> {
  const [r] = await query<MRoundRow>(db, 'SELECT * FROM mafia_voting_rounds WHERE game_id = ? AND day_number = ? ORDER BY round_number DESC LIMIT 1', [gameId, day]);
  return r ?? null;
}
export async function votesFor(db: Db, roundId: number) {
  return query<{ voter_player_id: number; target_player_id: number; submitted_at: Date }>(db, 'SELECT voter_player_id, target_player_id, submitted_at FROM mafia_votes WHERE voting_round_id = ? ORDER BY id', [roundId]);
}

export const lite = (p: MPlayerRow): PlayerLite => ({ id: p.id, role: p.role, alive: p.status === 'ALIVE', name: p.display_name });
export const toRoster = (ps: MPlayerRow[]): RosterEntry[] => ps.map((p) => ({ id: p.id, name: p.display_name, role: p.role, alive: p.status === 'ALIVE', revealed: !!p.role_publicly_revealed }));
export function aliveRoles(ps: MPlayerRow[]): AliveRoles {
  const a = { MAFIA: 0, DOCTOR: 0, DETECTIVE: 0 };
  for (const p of ps) if (p.status === 'ALIVE' && p.role && p.role !== 'CITIZEN') a[p.role]++;
  return a;
}
/**
 * Role counts that are safe to word public narration with: live counts only when eliminated roles are
 * revealed anyway; otherwise the set-up counts, so "Mafia chooses" vs "choose" never hints who died.
 */
export function publicRoleCounts(g: MGameRow, ps: MPlayerRow[]): AliveRoles {
  return g.role_reveal_enabled ? aliveRoles(ps) : { MAFIA: g.mafia_count, DOCTOR: g.doctor_count, DETECTIVE: g.detective_count };
}
export const configOf = (g: MGameRow): MafiaConfig => ({
  totalPlayers: g.total_players, mafiaCount: g.mafia_count, doctorCount: g.doctor_count, detectiveCount: g.detective_count,
  discussionSeconds: g.discussion_duration, votingSeconds: g.voting_duration, roleRevealEnabled: !!g.role_reveal_enabled,
  doctorSelfSaveEnabled: !!g.doctor_self_save_enabled, doctorConsecutiveProtectionEnabled: !!g.doctor_consecutive_protection_enabled,
  tieRule: g.tie_rule, selfVoteEnabled: !!g.self_vote_enabled, voteChangeEnabled: !!g.vote_change_enabled,
  mafiaChatEnabled: !!g.mafia_chat_enabled, mafiaDecisionRule: g.mafia_decision_rule,
});

export interface EventInput {
  gameId: number; type: string; actor: 'GOD' | 'PLAYER' | 'SYSTEM'; actorId?: number | null; override?: boolean; isPublic?: boolean;
  night?: number | null; day?: number | null; details?: Record<string, unknown> | null; ip?: string | null;
}
export async function logEvent(db: Db, e: EventInput) {
  await execute(db,
    `INSERT INTO mafia_game_events (game_id, event_type, actor_type, actor_id, is_override, is_public, night_number, day_number, event_details_json, ip)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [e.gameId, e.type, e.actor, e.actorId ?? null, e.override ? 1 : 0, e.isPublic ? 1 : 0, e.night ?? null, e.day ?? null, e.details ? JSON.stringify(e.details) : null, e.ip ?? null]);
}

export const MAFIA_COOKIE = 'krida_mafia';
export async function mafiaPlayerFromToken(token: string | undefined | null) {
  if (!token) return null;
  const [p] = await query<MPlayerRow & { game_archived: Date | null }>(getPool(),
    `SELECT p.*, g.archived_at AS game_archived FROM mafia_players p
     JOIN mafia_games g ON g.id = p.game_id
     WHERE p.session_token_hash = ?`,
    [sha256(token)]);
  // Archived / deleted games must not keep phones stuck in an old session.
  if (!p || p.game_archived) return null;
  return p;
}
export async function gameIdByToken(token: string) {
  const [g] = await query<{ id: number }>(getPool(), 'SELECT id FROM mafia_games WHERE display_token = ?', [token]);
  if (!g) throw notFound('Display not found');
  return g.id;
}
