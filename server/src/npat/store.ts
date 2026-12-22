import { query, type Db, getPool } from '../db/pool.js';
import { conflict, forbidden, notFound } from '../lib/errors.js';
import { sha256 } from '../lib/crypto.js';

export type NpatStatus = 'LOBBY' | 'IN_PROGRESS' | 'ENDED';
export type NpatPhase = 'LOBBY' | 'ANSWERING' | 'REVIEW' | 'REVEAL' | 'ENDED';

export interface NGameRow {
  id: number; code: string; title: string; pin_hash: string; pin_encrypted: string;
  status: NpatStatus; joining_open: number; max_players: number; round_seconds: number; total_rounds: number;
  current_round: number; phase: NpatPhase; current_letter: string | null; round_ends_at: Date | null;
  auto_next_round: number; next_round_at: Date | null;
  used_letters: string; created_by: number; started_at: Date | null; completed_at: Date | null; archived_at: Date | null;
  created_at: Date;
}
export interface NPlayerRow {
  id: number; game_id: number; display_name: string; name_key: string; session_token_hash: string;
  recovery_code_hash: string; score: number; is_host_player: number; joined_at: Date;
}
export interface NRoundRow {
  id: number; game_id: number; round_number: number; letter: string; started_at: Date; ends_at: Date; scored_at: Date | null;
}
export interface NAnswerRow {
  id: number; round_id: number; player_id: number;
  name_ans: string; place_ans: string; animal_ans: string; thing_ans: string;
  submitted: number;
  name_pts: number; place_pts: number; animal_pts: number; thing_pts: number;
  reviewer_id: number | null;
  name_ok: number | null; place_ok: number | null; animal_ok: number | null; thing_ok: number | null;
  name_same: number; place_same: number; animal_same: number; thing_same: number;
  reviewed_at: Date | null;
  submitted_at: Date;
}

export async function loadGame(db: Db, id: number, forUpdate = false): Promise<NGameRow> {
  const [g] = await query<NGameRow>(db, `SELECT * FROM npat_games WHERE id = ?${forUpdate ? ' FOR UPDATE' : ''}`, [id]);
  if (!g) throw notFound('NPAT game not found');
  return g;
}
export async function loadOwned(db: Db, id: number, adminId: number, forUpdate = false, allowArchived = false) {
  const g = await loadGame(db, id, forUpdate);
  if (g.created_by !== adminId) throw forbidden('You are not the host of this game');
  if (forUpdate && g.archived_at && !allowArchived) {
    if (g.archived_at) throw conflict('ARCHIVED', 'This game is archived.');
  }
  return g;
}
export async function loadPlayers(db: Db, gameId: number) {
  return query<NPlayerRow>(db, 'SELECT * FROM npat_players WHERE game_id = ? ORDER BY joined_at, id', [gameId]);
}
export async function loadRound(db: Db, gameId: number, roundNumber: number): Promise<NRoundRow | null> {
  const [r] = await query<NRoundRow>(db, 'SELECT * FROM npat_rounds WHERE game_id = ? AND round_number = ?', [gameId, roundNumber]);
  return r ?? null;
}
export async function loadAnswers(db: Db, roundId: number) {
  return query<NAnswerRow>(db, 'SELECT * FROM npat_answers WHERE round_id = ?', [roundId]);
}

export const NPAT_COOKIE = 'krida_npat';
export async function npatPlayerFromToken(token: string | undefined | null) {
  if (!token) return null;
  const [p] = await query<NPlayerRow & { game_archived: Date | null; game_status: NpatStatus }>(getPool(),
    `SELECT p.*, g.archived_at AS game_archived, g.status AS game_status FROM npat_players p
     JOIN npat_games g ON g.id = p.game_id WHERE p.session_token_hash = ?`, [sha256(token)]);
  if (!p || p.game_archived) return null;
  return p;
}
