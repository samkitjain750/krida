import { query, type Db, getPool } from '../db/pool.js';
import { conflict, forbidden, notFound } from '../lib/errors.js';
import { sha256 } from '../lib/crypto.js';
import type { Card, Color } from './engine.js';

export type OchoStatus = 'LOBBY' | 'IN_PROGRESS' | 'ENDED';

export interface KGameRow {
  id: number; code: string; title: string; pin_hash: string; pin_encrypted: string;
  status: OchoStatus; joining_open: number; max_players: number;
  direction: number; current_seat: number;
  top_card: Card | string | null; current_color: Color | null;
  draw_pile: Card[] | string; discard_pile: Card[] | string;
  winner_player_id: number | null; last_action: string | null;
  pending_draw: number; pending_from_seat: number | null;
  created_by: number; started_at: Date | null; completed_at: Date | null; archived_at: Date | null; created_at: Date;
}
export interface KPlayerRow {
  id: number; game_id: number; display_name: string; name_key: string;
  session_token_hash: string; recovery_code_hash: string;
  seat: number | null; hand: Card[] | string; called_last: number; xray_peek: unknown; joined_at: Date;
}

export const parseJson = <T>(v: unknown): T => (typeof v === 'string' ? JSON.parse(v) : v) as T;

export async function loadGame(db: Db, id: number, forUpdate = false): Promise<KGameRow> {
  const [g] = await query<KGameRow>(db, `SELECT * FROM ocho_games WHERE id = ?${forUpdate ? ' FOR UPDATE' : ''}`, [id]);
  if (!g) throw notFound('Ocho game not found');
  return g;
}
export async function loadOwned(db: Db, id: number, adminId: number, forUpdate = false, allowArchived = false) {
  const g = await loadGame(db, id, forUpdate);
  if (g.created_by !== adminId) throw forbidden('You are not the host of this game');
  if (forUpdate && g.archived_at && !allowArchived) throw conflict('ARCHIVED', 'This game is archived.');
  return g;
}
export async function loadPlayers(db: Db, gameId: number) {
  return query<KPlayerRow>(db, 'SELECT * FROM ocho_players WHERE game_id = ? ORDER BY COALESCE(seat, 999), joined_at, id', [gameId]);
}

export const OCHO_COOKIE = 'krida_ocho';
/** Legacy cookie name before kart→ocho rename. */
export const LEGACY_KART_COOKIE = 'krida_kart';

export async function ochoPlayerFromToken(token: string | undefined | null) {
  if (!token) return null;
  const [p] = await query<KPlayerRow & { game_archived: Date | null }>(getPool(),
    `SELECT p.*, g.archived_at AS game_archived FROM ocho_players p
     JOIN ocho_games g ON g.id = p.game_id WHERE p.session_token_hash = ?`, [sha256(token)]);
  if (!p || p.game_archived) return null;
  return p;
}

/** Prefer the new cookie; fall back to the pre-rename kart cookie. */
export async function ochoPlayerFromCookies(cookies: Record<string, string | undefined> | undefined) {
  return (await ochoPlayerFromToken(cookies?.[OCHO_COOKIE]))
    ?? (await ochoPlayerFromToken(cookies?.[LEGACY_KART_COOKIE]));
}
