import { getPool, query, execute, withTransaction, type Db } from '../db/pool.js';
import { audit } from '../lib/audit.js';
import { AppError, badRequest, conflict, notFound } from '../lib/errors.js';
import { hmac, randomDigits, randomToken, safeEqual, sha256 } from '../lib/crypto.js';
import { generateUniqueTicket, layoutHash, ticketNumbers, type Grid } from '../game/engine.js';
import { bus } from '../realtime/bus.js';
import { calledNumbers, loadGame, patternsFor, pinHash, playerCount, winnersFor, type GameRow } from './games.js';
import { PATTERNS, type PatternCode } from '../game/engine.js';

export const normaliseName = (n: string) => n.normalize('NFC').trim().replace(/\s+/g, ' ');
export const nameKey = (n: string) => normaliseName(n).toLocaleLowerCase();
const recoveryHash = (gameId: number, code: string) => hmac(`${gameId}:${code}`, 'recovery');

export interface PlayerRow {
  id: number; game_id: number; display_name: string; session_token_hash: string; recovery_code_hash: string;
  is_removed: number; host_admin_id?: number | null;
}

async function findGameForPin(db: Db, pin: string, gameCode?: string, lock = false): Promise<GameRow | null> {
  const rows = await query<GameRow>(db,
    `SELECT * FROM games WHERE pin_hash = ? AND archived_at IS NULL ${gameCode ? 'AND code = ?' : ''}
      ORDER BY FIELD(status,'LOBBY','IN_PROGRESS','PAUSED','COMPLETED','CANCELLED'), created_at DESC LIMIT 1${lock ? ' FOR UPDATE' : ''}`,
    gameCode ? [pinHash(pin), gameCode] : [pinHash(pin)]);
  return rows[0] ?? null;
}

function broadcastPlayers(gameId: number, count: number) {
  bus.toHost(gameId, 'players:update', { count });
  bus.toPublic(gameId, 'players:count', { count });
}

export interface JoinInput { pin: string; name: string; gameCode?: string }

export async function joinGame(input: JoinInput, ip: string | null) {
  const name = normaliseName(input.name);
  const result = await withTransaction(async (conn) => {
    // Lock the game row: serialises concurrent joins so the capacity limit is exact.
    const g = await findGameForPin(conn, input.pin, input.gameCode, true);
    if (!g) throw new AppError(404, 'INVALID_PIN', 'That PIN was not recognised. Please check the 6 digits on the screen.');
    if (g.status !== 'LOBBY') {
      throw conflict('GAME_STARTED', g.status === 'CANCELLED' || g.status === 'COMPLETED'
        ? 'This game has finished.'
        : 'This game has already started. If you joined earlier, tap "Recover my ticket".');
    }
    if (!g.joining_open) throw conflict('JOINING_CLOSED', 'Joining is closed for this game. Please ask the host.');
    const count = await playerCount(conn, g.id);
    if (count >= g.max_players) throw conflict('GAME_FULL', `Sorry, this game is full (${g.max_players} players).`);
    const [dupe] = await query(conn, 'SELECT id FROM players WHERE game_id = ? AND name_key = ?', [g.id, nameKey(name)]);
    if (dupe) throw conflict('NAME_TAKEN', 'This name, or one that looks the same without accents, is already taken in this game. Please add your surname or an initial. If this is you, tap "Recover my ticket".');

    const token = randomToken(32);
    const recoveryCode = randomDigits(4);
    const p = await execute(conn,
      'INSERT INTO players (game_id, display_name, name_key, session_token_hash, recovery_code_hash, last_seen_at) VALUES (?, ?, ?, ?, ?, CURRENT_TIMESTAMP(3))',
      [g.id, name, nameKey(name), sha256(token), recoveryHash(g.id, recoveryCode)]);
    const playerId = p.insertId;

    const existing = new Set((await query<{ layout_hash: string }>(conn, 'SELECT layout_hash FROM tickets WHERE game_id = ?', [g.id])).map((r) => r.layout_hash));
    const grid = generateUniqueTicket(existing);
    const [{ next }] = await query<{ next: number }>(conn, 'SELECT COALESCE(MAX(ticket_number), 0) + 1 AS next FROM tickets WHERE game_id = ?', [g.id]);
    await execute(conn, 'INSERT INTO tickets (game_id, player_id, ticket_number, grid, layout_hash) VALUES (?, ?, ?, ?, ?)',
      [g.id, playerId, next, JSON.stringify(grid), layoutHash(grid)]);
    await audit(conn, { gameId: g.id, actorType: 'PLAYER', playerId, action: 'PLAYER_JOINED', details: { name, ticketNumber: next }, ip });
    return { gameId: g.id, playerId, token, recoveryCode, ticketNumber: Number(next), count: count + 1 };
  });
  broadcastPlayers(result.gameId, result.count);
  return result;
}

export interface RecoverInput { pin: string; name: string; recoveryCode: string; gameCode?: string }

/** Lets a player who lost their cookie reclaim their ticket with name + PIN + 4-digit code. Rotates the session. */
export async function recoverPlayer(input: RecoverInput, ip: string | null) {
  return withTransaction(async (conn) => {
    const g = await findGameForPin(conn, input.pin, input.gameCode);
    const fail = () => new AppError(404, 'RECOVERY_FAILED', 'We could not find that ticket. Check the PIN, your name and the 4-digit code on your ticket, or ask the host.');
    if (!g || g.status === 'CANCELLED') throw fail();
    const [p] = await query<PlayerRow>(conn, 'SELECT * FROM players WHERE game_id = ? AND name_key = ? AND is_removed = 0 FOR UPDATE', [g.id, nameKey(input.name)]);
    if (!p || !safeEqual(p.recovery_code_hash, recoveryHash(g.id, input.recoveryCode))) {
      await audit(conn, { gameId: g.id, actorType: 'SYSTEM', action: 'PLAYER_RECOVER_FAILED', details: { name: normaliseName(input.name) }, ip });
      throw fail();
    }
    const token = randomToken(32);
    await execute(conn, 'UPDATE players SET session_token_hash = ?, last_seen_at = CURRENT_TIMESTAMP(3) WHERE id = ?', [sha256(token), p.id]);
    await audit(conn, { gameId: g.id, actorType: 'PLAYER', playerId: p.id, action: 'PLAYER_RECOVERED', ip });
    return { gameId: g.id, playerId: p.id, token };
  });
}

export async function playerFromToken(token: string | undefined | null) {
  if (!token) return null;
  const [p] = await query<PlayerRow>(getPool(), 'SELECT * FROM players WHERE session_token_hash = ? AND is_removed = 0', [sha256(token)]);
  return p ?? null;
}

/**
 * Host takes a ticket in their own lobby game (same device, fair “I play too”).
 * Reuses an existing host ticket for this admin if they already joined.
 */
export async function joinHostAsPlayer(gameId: number, adminId: number, preferredName: string, ip: string | null) {
  const result = await withTransaction(async (conn) => {
    const g = await loadGame(conn, gameId, true);
    if (g.created_by !== adminId) {
      const [c] = await query<{ ok: number }>(conn, 'SELECT 1 AS ok FROM game_cohosts WHERE game_id = ? AND admin_id = ? LIMIT 1', [gameId, adminId]);
      if (!c) throw new AppError(403, 'FORBIDDEN', 'You are not the host of this game');
    }
    if (g.status !== 'LOBBY') throw conflict('GAME_STARTED', 'You can only take a ticket while the lobby is open.');
    if (!g.joining_open) throw conflict('JOINING_CLOSED', 'Joining is closed for this game.');

    const [existing] = await query<PlayerRow>(conn,
      'SELECT * FROM players WHERE game_id = ? AND host_admin_id = ? AND is_removed = 0 FOR UPDATE', [gameId, adminId]);
    if (existing) {
      const token = randomToken(32);
      const recoveryCode = randomDigits(4);
      await execute(conn, 'UPDATE players SET session_token_hash = ?, recovery_code_hash = ?, last_seen_at = CURRENT_TIMESTAMP(3) WHERE id = ?',
        [sha256(token), recoveryHash(gameId, recoveryCode), existing.id]);
      const [t] = await query<{ ticket_number: number }>(conn, 'SELECT ticket_number FROM tickets WHERE player_id = ?', [existing.id]);
      await audit(conn, { gameId, actorType: 'ADMIN', adminId, playerId: existing.id, action: 'HOST_PLAY_ALONG_RESUME', ip });
      const count = await playerCount(conn, gameId);
      return { gameId, playerId: existing.id, token, recoveryCode, ticketNumber: Number(t.ticket_number), name: existing.display_name, count, resumed: true };
    }

    const count = await playerCount(conn, gameId);
    if (count >= g.max_players) throw conflict('GAME_FULL', `Sorry, this game is full (${g.max_players} players).`);

    let name = normaliseName(preferredName) || 'Host';
    let n = 2;
    while (true) {
      const [dupe] = await query(conn, 'SELECT id FROM players WHERE game_id = ? AND name_key = ?', [gameId, nameKey(name)]);
      if (!dupe) break;
      name = `${normaliseName(preferredName) || 'Host'} ${n++}`;
    }

    const token = randomToken(32);
    const recoveryCode = randomDigits(4);
    const p = await execute(conn,
      `INSERT INTO players (game_id, display_name, name_key, session_token_hash, recovery_code_hash, host_admin_id, last_seen_at)
       VALUES (?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP(3))`,
      [gameId, name, nameKey(name), sha256(token), recoveryHash(gameId, recoveryCode), adminId]);
    const playerId = p.insertId;
    const existingLayouts = new Set((await query<{ layout_hash: string }>(conn, 'SELECT layout_hash FROM tickets WHERE game_id = ?', [gameId])).map((r) => r.layout_hash));
    const grid = generateUniqueTicket(existingLayouts);
    const [{ next }] = await query<{ next: number }>(conn, 'SELECT COALESCE(MAX(ticket_number), 0) + 1 AS next FROM tickets WHERE game_id = ?', [gameId]);
    await execute(conn, 'INSERT INTO tickets (game_id, player_id, ticket_number, grid, layout_hash) VALUES (?, ?, ?, ?, ?)',
      [gameId, playerId, next, JSON.stringify(grid), layoutHash(grid)]);
    await audit(conn, { gameId, actorType: 'ADMIN', adminId, playerId, action: 'HOST_PLAY_ALONG', details: { name, ticketNumber: next }, ip });
    return { gameId, playerId, token, recoveryCode, ticketNumber: Number(next), name, count: count + 1, resumed: false };
  });
  broadcastPlayers(result.gameId, result.count);
  return result;
}

/** Snapshot for host UI: is this browser already holding a ticket in this game? */
export async function playAlongFor(gameId: number, playerToken: string | undefined | null, adminId: number) {
  const byCookie = await playerFromToken(playerToken);
  if (byCookie && byCookie.game_id === gameId) {
    const [t] = await query<{ ticket_number: number }>(getPool(), 'SELECT ticket_number FROM tickets WHERE player_id = ?', [byCookie.id]);
    return { playerId: byCookie.id, name: byCookie.display_name, ticketNumber: Number(t?.ticket_number ?? 0) };
  }
  const [row] = await query<{ id: number; display_name: string; ticket_number: number }>(getPool(),
    `SELECT p.id, p.display_name, t.ticket_number FROM players p JOIN tickets t ON t.player_id = p.id
      WHERE p.game_id = ? AND p.host_admin_id = ? AND p.is_removed = 0 LIMIT 1`, [gameId, adminId]);
  if (!row) return null;
  return { playerId: row.id, name: row.display_name, ticketNumber: Number(row.ticket_number) };
}

export async function touchPlayer(playerId: number) {
  await execute(getPool(), 'UPDATE players SET last_seen_at = CURRENT_TIMESTAMP(3) WHERE id = ?', [playerId]);
}

async function ticketFor(db: Db, playerId: number) {
  const [t] = await query<{ id: number; ticket_number: number; grid: Grid | string; game_id: number }>(db, 'SELECT * FROM tickets WHERE player_id = ?', [playerId]);
  if (!t) throw notFound('Ticket not found');
  return { id: t.id, ticketNumber: t.ticket_number, gameId: t.game_id, grid: (typeof t.grid === 'string' ? JSON.parse(t.grid) : t.grid) as Grid };
}

export async function marksFor(db: Db, playerId: number) {
  return (await query<{ number: number }>(db, 'SELECT number FROM player_marks WHERE player_id = ? ORDER BY number', [playerId])).map((r) => r.number);
}

export async function playerState(player: PlayerRow) {
  const db = getPool();
  const g = await loadGame(db, player.game_id);
  const [ticket, marks, called, patterns, winners, count, claims, pendingRows] = await Promise.all([
    ticketFor(db, player.id), marksFor(db, player.id), calledNumbers(db, g.id), patternsFor(db, g.id),
    winnersFor(db, g.id), playerCount(db, g.id),
    query<any>(db, `SELECT c.id, c.status, c.reject_reason, c.result_detail, c.created_at, wp.code
                      FROM win_claims c JOIN winning_patterns wp ON wp.id = c.pattern_id
                     WHERE c.player_id = ? ORDER BY c.created_at DESC, c.id DESC LIMIT 20`, [player.id]),
    // Prizes somebody else has CORRECTLY claimed and the host is still checking (their button is locked).
    // Wrong claims never lock a prize for others (the host still sees and rejects them).
    query<{ code: string; n: number }>(db, `SELECT wp.code, COUNT(*) AS n FROM win_claims c JOIN winning_patterns wp ON wp.id = c.pattern_id
                     WHERE c.game_id = ? AND c.status = 'PENDING' AND c.player_id <> ? AND JSON_EXTRACT(c.result_detail, '$.valid') = TRUE GROUP BY wp.code`, [g.id, player.id]),
  ]);
  const inReview = new Set(pendingRows.filter((r) => Number(r.n) > 0).map((r) => r.code));
  return {
    me: { id: player.id, name: player.display_name, ticketNumber: ticket.ticketNumber },
    game: { name: g.name, status: g.status, callsMade: g.calls_made, joiningOpen: !!g.joining_open, startedAt: g.started_at, completedAt: g.completed_at },
    playerCount: count,
    ticket: { number: ticket.ticketNumber, grid: ticket.grid },
    marks,
    called,
    current: called.at(-1) ?? null,
    patterns: patterns.filter((p) => p.enabled).map((p) => {
      const maxWinners = Number(p.max_winners ?? 1);
      const winnerCount = winners.filter((w) => w.pattern === p.code).length;
      return {
        code: p.code, name: PATTERNS[p.code].name, description: PATTERNS[p.code].description,
        maxWinners, winnerCount, won: winnerCount >= maxWinners, inReview: inReview.has(p.code),
        wonByMe: winners.some((w) => w.pattern === p.code && w.playerId === player.id),
      };
    }),
    winners: winners.map((w) => ({ id: w.id, playerName: w.playerName, pattern: w.pattern, patternName: w.patternName, isMe: w.playerId === player.id, confirmedAt: w.confirmedAt })),
    claims: claims.map((c) => ({
      id: c.id, pattern: c.code as PatternCode, patternName: PATTERNS[c.code as PatternCode].name, status: c.status,
      message: claimMessage(c.status, c.reject_reason), createdAt: c.created_at,
    })),
  };
}

export function claimMessage(status: string, reason: string | null) {
  switch (status) {
    case 'PENDING': return 'Claim sent! The host is checking it now.';
    case 'VERIFIED': return 'Your claim is correct! Waiting for the host to confirm.';
    case 'CONFIRMED': return 'Congratulations! The host has confirmed your win.';
    case 'REJECTED': return reason ?? 'The host checked this claim and it is not correct, so it cannot be claimed again.';
    case 'DISMISSED': return reason ?? 'The host did not accept this claim.';
    default: return '';
  }
}

/** Manual marking: the player taps a cell on their own ticket. Any number may be marked, even if it has not been called yet. */
export async function setMark(player: PlayerRow, number: number, marked: boolean, ip: string | null) {
  if (number === 0) throw badRequest('FREE_CELL', 'The FREE centre is always marked');
  const result = await withTransaction(async (conn) => {
    const g = await loadGame(conn, player.game_id);
    if (g.status === 'LOBBY') throw conflict('NOT_STARTED', 'The game has not started yet');
    if (g.status === 'COMPLETED' || g.status === 'CANCELLED') throw conflict('GAME_OVER', 'This game has finished');
    const ticket = await ticketFor(conn, player.id);
    if (!ticketNumbers(ticket.grid).includes(number)) throw badRequest('NOT_ON_TICKET', 'That number is not on your ticket');
    if (marked) {
      await execute(conn, 'INSERT IGNORE INTO player_marks (game_id, player_id, ticket_id, number) VALUES (?, ?, ?, ?)', [g.id, player.id, ticket.id, number]);
    } else {
      await execute(conn, 'DELETE FROM player_marks WHERE ticket_id = ? AND number = ?', [ticket.id, number]);
    }
    return { gameId: g.id, marks: await marksFor(conn, player.id) };
  });
  bus.toPlayer(player.id, 'marks:update', { marks: result.marks });
  void ip; // marks are high-volume; they are stored in player_marks rather than audit_logs
  return result.marks;
}

/** Host helper: issue a new 4-digit recovery code for a player who lost theirs. */
export async function resetRecoveryCode(gameId: number, playerId: number, adminId: number, ip: string | null) {
  return withTransaction(async (conn) => {
    const g = await loadGame(conn, gameId);
    if (g.created_by !== adminId) throw new AppError(403, 'FORBIDDEN', 'You are not the host of this game');
    const [p] = await query<PlayerRow>(conn, 'SELECT * FROM players WHERE id = ? AND game_id = ? FOR UPDATE', [playerId, gameId]);
    if (!p) throw notFound('Player not found');
    const code = randomDigits(4);
    await execute(conn, 'UPDATE players SET recovery_code_hash = ? WHERE id = ?', [recoveryHash(gameId, code), playerId]);
    await audit(conn, { gameId, actorType: 'ADMIN', adminId, playerId, action: 'RECOVERY_CODE_RESET', ip });
    return code;
  });
}
