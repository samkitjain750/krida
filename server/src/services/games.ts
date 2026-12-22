import { csvDocument, csvFilename, csvRow } from '../lib/csv.js';
import type { PoolConnection } from 'mysql2/promise';
import { getPool, query, execute, withTransaction, type Db } from '../db/pool.js';
import { audit } from '../lib/audit.js';
import { AppError, badRequest, conflict, forbidden, notFound } from '../lib/errors.js';
import { decrypt, encrypt, hmac, randomCode, randomPin, randomToken } from '../lib/crypto.js';
import {
  PATTERNS, PATTERN_CODES, generateCallSequence, letterFor, nextStatus,
  type GameAction, type GameStatus, type PatternCode,
} from '../game/engine.js';
import { bus } from '../realtime/bus.js';
import { presence } from '../realtime/presence.js';

export const ACTIVE_STATUSES: GameStatus[] = ['LOBBY', 'IN_PROGRESS', 'PAUSED'];

export interface GameRow {
  id: number; code: string; display_token: string; name: string; pin_hash: string; pin_encrypted: string;
  status: GameStatus; joining_open: number; max_players: number; unique_winners: number;
  auto_call: number; auto_call_seconds: number; auto_claims: number;
  call_sequence: number[] | string;
  calls_made: number; created_by: number; started_at: Date | null; paused_at: Date | null;
  completed_at: Date | null; cancelled_at: Date | null; archived_at: Date | null; created_at: Date;
}
export interface PatternRow { id: number; game_id: number; code: PatternCode; name: string; enabled: number; max_winners: number; sort_order: number; first_won_at: Date | null }

export const pinHash = (pin: string) => hmac(pin, 'game-pin');

export async function loadGame(db: Db, gameId: number, forUpdate = false): Promise<GameRow> {
  const [g] = await query<GameRow>(db, `SELECT * FROM games WHERE id = ?${forUpdate ? ' FOR UPDATE' : ''}`, [gameId]);
  if (!g) throw notFound('Game not found');
  return g;
}

/** Owner or co-host may run the game (call, claims, settings). */
export async function loadOwnedGame(db: Db, gameId: number, adminId: number, forUpdate = false, allowArchived = false) {
  const g = await loadGame(db, gameId, forUpdate);
  if (g.created_by !== adminId) {
    const [c] = await query<{ ok: number }>(db, 'SELECT 1 AS ok FROM game_cohosts WHERE game_id = ? AND admin_id = ? LIMIT 1', [gameId, adminId]);
    if (!c) throw forbidden('You are not the host of this game');
  }
  if (forUpdate && g.archived_at && !allowArchived) assertNotArchived(g);
  return g;
}

/** Only the creator may archive, permanently delete, or manage co-hosts. */
export function assertGameOwner(g: GameRow, adminId: number) {
  if (g.created_by !== adminId) throw forbidden('Only the game owner can do this');
}

export function assertNotArchived(g: GameRow) {
  if (g.archived_at) throw conflict('ARCHIVED', 'This game is archived. Restore it from Archived games first.');
}

function sequenceOf(g: GameRow): number[] {
  return typeof g.call_sequence === 'string' ? JSON.parse(g.call_sequence) : g.call_sequence;
}

export async function calledNumbers(db: Db, gameId: number) {
  const rows = await query<{ number: number; sequence_no: number; called_at: Date }>(
    db, 'SELECT number, sequence_no, called_at FROM called_numbers WHERE game_id = ? ORDER BY sequence_no', [gameId]);
  return rows.map((r) => ({ number: r.number, letter: letterFor(r.number), sequence: r.sequence_no, calledAt: r.called_at }));
}

export async function patternsFor(db: Db, gameId: number) {
  return query<PatternRow>(db, 'SELECT * FROM winning_patterns WHERE game_id = ? ORDER BY sort_order', [gameId]);
}

export async function winnersFor(db: Db, gameId: number) {
  const rows = await query<any>(
    db,
    `SELECT w.id, w.player_id, w.winning_number, w.calls_at_win, w.confirmed_at, w.announced_at,
            p.display_name, t.ticket_number, wp.code, wp.name AS pattern_name, wp.sort_order
       FROM game_winners w
       JOIN players p ON p.id = w.player_id
       JOIN tickets t ON t.player_id = p.id
       JOIN winning_patterns wp ON wp.id = w.pattern_id
      WHERE w.game_id = ? ORDER BY w.confirmed_at, w.id`,
    [gameId]);
  return rows.map((r) => ({
    id: r.id as number,
    playerId: r.player_id as number,
    playerName: r.display_name as string,
    ticketNumber: r.ticket_number as number,
    pattern: r.code as PatternCode,
    patternName: r.pattern_name as string,
    winningNumber: r.winning_number as number | null,
    callsAtWin: r.calls_at_win as number,
    confirmedAt: r.confirmed_at as Date,
  }));
}

export async function playerCount(db: Db, gameId: number) {
  const [r] = await query<{ n: number }>(db, 'SELECT COUNT(*) AS n FROM players WHERE game_id = ? AND is_removed = 0', [gameId]);
  return Number(r.n);
}

export function joinUrlFor(baseUrl: string, code: string, pin?: string | null) {
  const q = new URLSearchParams({ game: code });
  if (pin && /^\d{6}$/.test(pin)) q.set('pin', pin);
  return `${baseUrl.replace(/\/$/, '')}/join?${q.toString()}`;
}

/** Keep players + tickets; wipe calls/marks/claims and reopen the lobby. */
export async function playAgain(gameId: number, adminId: number, ip: string | null) {
  const { stopAutoCall } = await import('./auto-call.js');
  stopAutoCall(gameId);
  await withTransaction(async (conn) => {
    const g = await loadOwnedGame(conn, gameId, adminId, true);
    if (g.status !== 'COMPLETED' && g.status !== 'CANCELLED') {
      throw conflict('NOT_ENDED', 'Finish the game before playing again.');
    }
    const count = await playerCount(conn, gameId);
    if (count < 1) throw conflict('NO_PLAYERS', 'Need at least one player to play again.');
    await execute(conn, 'DELETE FROM game_winners WHERE game_id = ?', [gameId]);
    await execute(conn, 'DELETE FROM win_claims WHERE game_id = ?', [gameId]);
    await execute(conn, 'DELETE FROM player_marks WHERE game_id = ?', [gameId]);
    await execute(conn, 'DELETE FROM called_numbers WHERE game_id = ?', [gameId]);
    await execute(conn, 'UPDATE winning_patterns SET first_won_at = NULL WHERE game_id = ?', [gameId]);
    await execute(conn,
      `UPDATE games SET status = 'LOBBY', joining_open = 1, calls_made = 0,
         call_sequence = ?, started_at = NULL, paused_at = NULL, completed_at = NULL, cancelled_at = NULL
       WHERE id = ?`,
      [JSON.stringify(generateCallSequence()), gameId]);
    await audit(conn, { gameId, actorType: 'ADMIN', adminId, action: 'GAME_PLAY_AGAIN', details: { players: count }, ip });
  });
  bus.toGame(gameId, 'game:update', { reason: 'play-again' });
}

function patternView(p: PatternRow, winners: Awaited<ReturnType<typeof winnersFor>>) {
  const meta = PATTERNS[p.code];
  const maxWinners = Number(p.max_winners ?? 1);
  const winnerCount = winners.filter((w) => w.pattern === p.code).length;
  return {
    code: p.code, name: meta.name, description: meta.description, enabled: !!p.enabled,
    maxWinners, winnerCount, won: winnerCount >= maxWinners,
  };
}

/** Public (TV) state — no host data, no private player data, never the future call order. */
export async function publicState(gameId: number, baseUrl: string) {
  const db = getPool();
  const g = await loadGame(db, gameId);
  const [called, patterns, winners, count] = await Promise.all([
    calledNumbers(db, gameId), patternsFor(db, gameId), winnersFor(db, gameId), playerCount(db, gameId),
  ]);
  const showPin = g.status === 'LOBBY' && !!g.joining_open;
  const pin = showPin ? decrypt(g.pin_encrypted) : null;
  return {
    game: {
      name: g.name, code: g.code, status: g.status, joiningOpen: !!g.joining_open,
      maxPlayers: g.max_players, uniqueWinners: !!g.unique_winners, callsMade: g.calls_made, startedAt: g.started_at, completedAt: g.completed_at,
    },
    pin,
    joinUrl: showPin ? joinUrlFor(baseUrl, g.code, pin) : null,
    playerCount: count,
    called,
    current: called.at(-1) ?? null,
    patterns: patterns.map((p) => patternView(p, winners)).filter((p) => p.enabled),
    winners: winners.map((w) => ({ id: w.id, playerName: w.playerName, pattern: w.pattern, patternName: w.patternName, winningNumber: w.winningNumber, confirmedAt: w.confirmedAt })),
  };
}

export async function hostState(gameId: number, adminId: number, baseUrl: string, playerToken?: string | null) {
  const db = getPool();
  const g = await loadOwnedGame(db, gameId, adminId);
  const { playAlongFor } = await import('./players.js');
  const [called, patterns, winners, players, claims, markRows, cohostRows, playAlong] = await Promise.all([
    calledNumbers(db, gameId),
    patternsFor(db, gameId),
    winnersFor(db, gameId),
    query<any>(db, `SELECT p.id, p.display_name, p.joined_at, p.last_seen_at, t.ticket_number, p.host_admin_id,
                           (SELECT COUNT(*) FROM player_marks m WHERE m.player_id = p.id) AS marks
                      FROM players p JOIN tickets t ON t.player_id = p.id
                     WHERE p.game_id = ? AND p.is_removed = 0 ORDER BY t.ticket_number`, [gameId]),
    query<any>(db, `SELECT c.*, p.display_name, t.ticket_number, t.grid, wp.code
                      FROM win_claims c JOIN players p ON p.id = c.player_id
                      JOIN tickets t ON t.player_id = p.id
                      JOIN winning_patterns wp ON wp.id = c.pattern_id
                     WHERE c.game_id = ? ORDER BY c.created_at DESC, c.id DESC`, [gameId]),
    query<{ player_id: number; number: number }>(db, 'SELECT m.player_id, m.number FROM player_marks m JOIN players p ON p.id = m.player_id WHERE p.game_id = ?', [gameId]),
    query<{ id: number; email: string; display_name: string }>(db,
      `SELECT a.id, a.email, a.display_name FROM game_cohosts c JOIN admins a ON a.id = c.admin_id WHERE c.game_id = ? ORDER BY c.created_at`, [gameId]),
    playAlongFor(gameId, playerToken, adminId),
  ]);
  const marksByPlayer = new Map<number, number[]>();
  for (const m of markRows) { const a = marksByPlayer.get(m.player_id) ?? []; a.push(Number(m.number)); marksByPlayer.set(m.player_id, a); }
  const calledSet = new Set(called.map((c) => c.number));
  const pin = decrypt(g.pin_encrypted);
  return {
    game: {
      id: g.id, name: g.name, code: g.code, status: g.status, joiningOpen: !!g.joining_open,
      maxPlayers: g.max_players, uniqueWinners: !!g.unique_winners,
      autoCall: !!g.auto_call, autoCallSeconds: Number(g.auto_call_seconds) || 6, autoClaims: !!g.auto_claims,
      callsMade: g.calls_made, displayToken: g.display_token,
      startedAt: g.started_at, completedAt: g.completed_at, cancelledAt: g.cancelled_at, archivedAt: g.archived_at,
      createdAt: g.created_at, role: g.created_by === adminId ? 'owner' as const : 'cohost' as const,
    },
    cohosts: cohostRows.map((c) => ({ id: c.id, email: c.email, name: c.display_name })),
    playAlong,
    pin,
    joinUrl: joinUrlFor(baseUrl, g.code, pin),
    tvUrl: `${baseUrl.replace(/\/$/, '')}/tv?t=${g.display_token}`, // query form: works on a static host without SPA fallback
    called,
    current: called.at(-1) ?? null,
    remaining: Array.from({ length: 75 }, (_, i) => i + 1).filter((n) => !calledSet.has(n)),
    patterns: patterns.map((p) => patternView(p, winners)),
    winners,
    players: players.map((p) => ({
      id: p.id, name: p.display_name, ticketNumber: p.ticket_number, joinedAt: p.joined_at,
      marks: Number(p.marks), online: presence.isOnline(p.id), isHost: !!p.host_admin_id,
    })),
    playerCount: players.length,
    claims: claims.map((c) => ({
      id: c.id, playerId: c.player_id, playerName: c.display_name, ticketNumber: c.ticket_number,
      pattern: c.code as PatternCode, patternName: PATTERNS[c.code as PatternCode].name, status: c.status,
      callsAtClaim: c.calls_at_claim, lastNumberAtClaim: c.last_number_at_claim,
      detail: typeof c.result_detail === 'string' ? JSON.parse(c.result_detail) : c.result_detail,
      rejectReason: c.reject_reason, createdAt: c.created_at, reviewedAt: c.reviewed_at,
      grid: typeof c.grid === 'string' ? JSON.parse(c.grid) : c.grid,
      marks: marksByPlayer.get(c.player_id) ?? [],
    })),
  };
}

export async function listGames(adminId: number, opts: { archived?: boolean } = {}) {
  const archived = !!opts.archived;
  const rows = await query<any>(getPool(),
    `SELECT g.id, g.name, g.code, g.status, g.max_players, g.calls_made, g.created_at, g.completed_at, g.archived_at, g.created_by,
            (SELECT COUNT(*) FROM players p WHERE p.game_id = g.id AND p.is_removed = 0) AS players
       FROM games g
      WHERE (g.created_by = ? OR EXISTS (SELECT 1 FROM game_cohosts c WHERE c.game_id = g.id AND c.admin_id = ?))
        AND g.archived_at IS ${archived ? 'NOT NULL' : 'NULL'}
      ORDER BY ${archived ? 'g.archived_at' : 'g.created_at'} DESC LIMIT 100`, [adminId, adminId]);
  return rows.map((r) => ({
    id: r.id, name: r.name, code: r.code, status: r.status, maxPlayers: r.max_players,
    callsMade: r.calls_made, createdAt: r.created_at, completedAt: r.completed_at, archivedAt: r.archived_at,
    players: Number(r.players), role: r.created_by === adminId ? 'owner' as const : 'cohost' as const,
  }));
}

/** Soft-deletes a game: players see “game closed”, host can restore later. */
export async function deleteGame(gameId: number, adminId: number, ip: string | null) {
  const name = await withTransaction(async (conn) => {
    const g = await loadOwnedGame(conn, gameId, adminId, true, true);
    assertGameOwner(g, adminId);
    if (g.archived_at) throw conflict('ALREADY_ARCHIVED', 'This game is already archived');
    await execute(conn, 'UPDATE games SET archived_at = CURRENT_TIMESTAMP(3), joining_open = 0 WHERE id = ?', [gameId]);
    await audit(conn, { gameId, actorType: 'ADMIN', adminId, action: 'GAME_ARCHIVED', details: { id: gameId, name: g.name, status: g.status, callsMade: g.calls_made }, ip });
    return g.name as string;
  });
  bus.toGame(gameId, 'game:update', { reason: 'deleted' });
  return { name };
}

export async function restoreGame(gameId: number, adminId: number, ip: string | null) {
  await withTransaction(async (conn) => {
    const g = await loadOwnedGame(conn, gameId, adminId, true, true);
    assertGameOwner(g, adminId);
    if (!g.archived_at) throw conflict('NOT_ARCHIVED', 'This game is not archived');
    await execute(conn, 'UPDATE games SET archived_at = NULL WHERE id = ?', [gameId]);
    await audit(conn, { gameId, actorType: 'ADMIN', adminId, action: 'GAME_RESTORED', details: { id: gameId, name: g.name }, ip });
  });
  bus.toGame(gameId, 'game:update', { reason: 'restored' });
}

/** Permanently deletes an archived game and everything under it. */
export async function purgeGame(gameId: number, adminId: number, ip: string | null) {
  const name = await withTransaction(async (conn) => {
    const g = await loadOwnedGame(conn, gameId, adminId, true, true);
    assertGameOwner(g, adminId);
    if (!g.archived_at) throw conflict('NOT_ARCHIVED', 'Archive the game first, then permanently delete it');
    await execute(conn, 'DELETE FROM games WHERE id = ?', [gameId]);
    await audit(conn, { gameId: null, actorType: 'ADMIN', adminId, action: 'GAME_DELETED', details: { id: gameId, name: g.name, status: g.status, callsMade: g.calls_made }, ip });
    return g.name as string;
  });
  return { name };
}

export async function listCohosts(gameId: number, adminId: number) {
  const db = getPool();
  const g = await loadOwnedGame(db, gameId, adminId);
  assertGameOwner(g, adminId);
  const rows = await query<{ id: number; email: string; display_name: string; created_at: Date }>(db,
    `SELECT a.id, a.email, a.display_name, c.created_at FROM game_cohosts c JOIN admins a ON a.id = c.admin_id WHERE c.game_id = ? ORDER BY c.created_at`, [gameId]);
  return {
    owner: { id: g.created_by },
    cohosts: rows.map((r) => ({ id: r.id, email: r.email, name: r.display_name, addedAt: r.created_at })),
  };
}

export async function addCohost(gameId: number, adminId: number, email: string, ip: string | null) {
  await withTransaction(async (conn) => {
    const g = await loadOwnedGame(conn, gameId, adminId, true);
    assertGameOwner(g, adminId);
    assertNotArchived(g);
    const [admin] = await query<{ id: number; email: string; display_name: string }>(conn, 'SELECT id, email, display_name FROM admins WHERE email = ? AND is_active = 1', [email.toLowerCase()]);
    if (!admin) throw notFound('No host account with that email. They need to sign up first.');
    if (admin.id === g.created_by) throw badRequest('IS_OWNER', 'That person already owns this game');
    try {
      await execute(conn, 'INSERT INTO game_cohosts (game_id, admin_id, added_by) VALUES (?, ?, ?)', [gameId, admin.id, adminId]);
    } catch {
      throw conflict('ALREADY_COHOST', 'That host is already a co-host on this game');
    }
    await audit(conn, { gameId, actorType: 'ADMIN', adminId, action: 'COHOST_ADDED', details: { email: admin.email, cohostId: admin.id }, ip });
  });
}

export async function removeCohost(gameId: number, adminId: number, cohostId: number, ip: string | null) {
  await withTransaction(async (conn) => {
    const g = await loadOwnedGame(conn, gameId, adminId, true);
    assertGameOwner(g, adminId);
    const r = await execute(conn, 'DELETE FROM game_cohosts WHERE game_id = ? AND admin_id = ?', [gameId, cohostId]);
    if (!r.affectedRows) throw notFound('Co-host not found on this game');
    await audit(conn, { gameId, actorType: 'ADMIN', adminId, action: 'COHOST_REMOVED', details: { cohostId }, ip });
  });
}

export interface PatternSelection { code: PatternCode; maxWinners: number }
export interface CreateGameInput {
  name: string; maxPlayers: number; uniqueWinners?: boolean; patterns: PatternSelection[];
  autoCall?: boolean; autoCallSeconds?: number; autoClaims?: boolean;
}

export async function createGame(adminId: number, input: CreateGameInput, ip: string | null) {
  if (!input.patterns.length) throw badRequest('NO_PATTERNS', 'Select at least one winning pattern');
  const { normalizeAutoCallSeconds } = await import('./auto-call.js');
  const seconds = normalizeAutoCallSeconds(input.autoCallSeconds ?? 6);
  return withTransaction(async (conn) => {
    // PIN must be unique among games that are still active.
    let pin = '';
    for (let i = 0; i < 50; i++) {
      const candidate = randomPin();
      const clash = await query(conn, `SELECT id FROM games WHERE pin_hash = ? AND archived_at IS NULL AND status IN ('LOBBY','IN_PROGRESS','PAUSED') FOR UPDATE`, [pinHash(candidate)]);
      if (!clash.length) { pin = candidate; break; }
    }
    if (!pin) throw new AppError(503, 'PIN_EXHAUSTED', 'Could not allocate a PIN, try again');
    const res = await execute(conn,
      `INSERT INTO games (code, display_token, name, pin_hash, pin_encrypted, max_players, unique_winners, auto_call, auto_call_seconds, auto_claims, call_sequence, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [randomCode(8), randomToken(24).slice(0, 32), input.name, pinHash(pin), encrypt(pin), input.maxPlayers,
        input.uniqueWinners ? 1 : 0, input.autoCall ? 1 : 0, seconds, input.autoClaims ? 1 : 0,
        JSON.stringify(generateCallSequence()), adminId]);
    const gameId = res.insertId;
    const limits = new Map(input.patterns.map((p) => [p.code, p.maxWinners]));
    const enabled = new Set(input.patterns.map((p) => p.code));
    for (const code of PATTERN_CODES) {
      await execute(conn, 'INSERT INTO winning_patterns (game_id, code, name, enabled, max_winners, sort_order) VALUES (?, ?, ?, ?, ?, ?)',
        [gameId, code, PATTERNS[code].name, enabled.has(code) ? 1 : 0, limits.get(code) ?? 1, PATTERNS[code].order]);
    }
    await audit(conn, { gameId, actorType: 'ADMIN', adminId, action: 'GAME_CREATED', details: { name: input.name, maxPlayers: input.maxPlayers, patterns: input.patterns, autoCall: !!input.autoCall, autoClaims: !!input.autoClaims }, ip });
    return { id: gameId };
  });
}

export interface UpdateSettingsInput {
  name?: string; maxPlayers?: number; uniqueWinners?: boolean; patterns?: PatternSelection[]; joiningOpen?: boolean;
  autoCall?: boolean; autoCallSeconds?: number; autoClaims?: boolean;
}

export async function updateSettings(gameId: number, adminId: number, input: UpdateSettingsInput, ip: string | null) {
  const { normalizeAutoCallSeconds, restartAutoCall, stopAutoCall } = await import('./auto-call.js');
  const autoOnly = input.name === undefined && input.maxPlayers === undefined && input.uniqueWinners === undefined
    && input.patterns === undefined && input.joiningOpen === undefined
    && (input.autoCall !== undefined || input.autoCallSeconds !== undefined || input.autoClaims !== undefined);
  await withTransaction(async (conn) => {
    const g = await loadOwnedGame(conn, gameId, adminId, true);
    const onlyName = input.maxPlayers === undefined && input.uniqueWinners === undefined && input.patterns === undefined
      && input.joiningOpen === undefined && input.autoCall === undefined && input.autoCallSeconds === undefined && input.autoClaims === undefined;
    // Name + auto-call/claims can change while the game runs; everything else only in the lobby.
    if (g.status !== 'LOBBY' && !onlyName && !autoOnly) throw conflict('INVALID_STATE', 'Settings can only be changed before the game starts');
    if (autoOnly && (g.status === 'COMPLETED' || g.status === 'CANCELLED')) throw conflict('INVALID_STATE', 'This game has finished');
    if (input.maxPlayers !== undefined) {
      const count = await playerCount(conn, gameId);
      if (input.maxPlayers < count) throw badRequest('LIMIT_TOO_LOW', `Already ${count} players have joined`);
      await execute(conn, 'UPDATE games SET max_players = ? WHERE id = ?', [input.maxPlayers, gameId]);
    }
    if (input.name !== undefined) await execute(conn, 'UPDATE games SET name = ? WHERE id = ?', [input.name, gameId]);
    if (input.joiningOpen !== undefined) await execute(conn, 'UPDATE games SET joining_open = ? WHERE id = ?', [input.joiningOpen ? 1 : 0, gameId]);
    if (input.uniqueWinners !== undefined) await execute(conn, 'UPDATE games SET unique_winners = ? WHERE id = ?', [input.uniqueWinners ? 1 : 0, gameId]);
    if (input.autoCall !== undefined) await execute(conn, 'UPDATE games SET auto_call = ? WHERE id = ?', [input.autoCall ? 1 : 0, gameId]);
    if (input.autoCallSeconds !== undefined) await execute(conn, 'UPDATE games SET auto_call_seconds = ? WHERE id = ?', [normalizeAutoCallSeconds(input.autoCallSeconds), gameId]);
    if (input.autoClaims !== undefined) await execute(conn, 'UPDATE games SET auto_claims = ? WHERE id = ?', [input.autoClaims ? 1 : 0, gameId]);
    if (input.patterns !== undefined) {
      if (!input.patterns.length) throw badRequest('NO_PATTERNS', 'Select at least one winning pattern');
      const selected = new Map(input.patterns.map((p) => [p.code, p.maxWinners]));
      for (const code of PATTERN_CODES) {
        const limit = selected.get(code);
        if (limit !== undefined) {
          await execute(conn, 'UPDATE winning_patterns SET enabled = 1, max_winners = ? WHERE game_id = ? AND code = ?', [limit, gameId, code]);
        } else {
          await execute(conn, 'UPDATE winning_patterns SET enabled = 0 WHERE game_id = ? AND code = ?', [gameId, code]);
        }
      }
    }
    await audit(conn, { gameId, actorType: 'ADMIN', adminId, action: 'GAME_SETTINGS_UPDATED', details: { ...input }, ip });
  });
  bus.toGame(gameId, 'game:update', { reason: 'settings' });
  const g = await loadGame(getPool(), gameId);
  if (g.auto_call && g.status === 'IN_PROGRESS') await restartAutoCall(gameId);
  else stopAutoCall(gameId);
}

export async function transition(gameId: number, adminId: number, action: GameAction, ip: string | null) {
  const status = await withTransaction(async (conn) => {
    const g = await loadOwnedGame(conn, gameId, adminId, true);
    const to = nextStatus(g.status, action);
    if (!to) throw conflict('INVALID_TRANSITION', `Cannot ${action.toLowerCase()} a game that is ${g.status.replace('_', ' ').toLowerCase()}`);
    if (action === 'START') {
      if ((await playerCount(conn, gameId)) < 1) throw conflict('NO_PLAYERS', 'At least one player must join before starting');
      const enabled = (await patternsFor(conn, gameId)).filter((p) => p.enabled);
      if (!enabled.length) throw conflict('NO_PATTERNS', 'Enable at least one winning pattern');
    }
    const stamp: Record<GameAction, string> = {
      START: ', started_at = CURRENT_TIMESTAMP(3), joining_open = 0',
      PAUSE: ', paused_at = CURRENT_TIMESTAMP(3)',
      RESUME: ', paused_at = NULL',
      COMPLETE: ', completed_at = CURRENT_TIMESTAMP(3), joining_open = 0',
      CANCEL: ', cancelled_at = CURRENT_TIMESTAMP(3), joining_open = 0',
    };
    await execute(conn, `UPDATE games SET status = ?${stamp[action]} WHERE id = ?`, [to, gameId]);
    await audit(conn, { gameId, actorType: 'ADMIN', adminId, action: `GAME_${action}`, details: { from: g.status, to }, ip });
    return to;
  });
  bus.toGame(gameId, 'game:update', { reason: 'status', status });
  const { restartAutoCall, stopAutoCall } = await import('./auto-call.js');
  if (status === 'IN_PROGRESS') await restartAutoCall(gameId);
  else stopAutoCall(gameId);
  return status;
}

/**
 * Calls the next number of the server-side shuffled sequence.
 * `expectedCalls` must equal the number of calls already made; a stale or duplicated
 * request (e.g. double-click) fails with ALREADY_CALLED instead of calling twice.
 */
export async function callNext(gameId: number, adminId: number, expectedCalls: number, ip: string | null) {
  const result = await withTransaction(async (conn) => {
    const g = await loadOwnedGame(conn, gameId, adminId, true);
    if (g.status !== 'IN_PROGRESS') {
      throw conflict('INVALID_STATE', g.status === 'PAUSED' ? 'The game is paused. Resume to call numbers.' : 'Numbers can only be called while the game is in progress');
    }
    if (g.calls_made !== expectedCalls) {
      throw conflict('ALREADY_CALLED', 'That number was already called (double-click ignored)', { callsMade: g.calls_made });
    }
    if (g.calls_made >= 75) throw conflict('ALL_CALLED', 'All 75 numbers have been called');
    const seq = sequenceOf(g);
    const number = seq[g.calls_made];
    const sequence = g.calls_made + 1;
    await execute(conn, 'INSERT INTO called_numbers (game_id, number, sequence_no, called_by) VALUES (?, ?, ?, ?)', [gameId, number, sequence, adminId]);
    await execute(conn, 'UPDATE games SET calls_made = ? WHERE id = ?', [sequence, gameId]);
    await audit(conn, { gameId, actorType: 'ADMIN', adminId, action: 'NUMBER_CALLED', details: { number, sequence }, ip });
    const [row] = await query<{ called_at: Date }>(conn, 'SELECT called_at FROM called_numbers WHERE game_id = ? AND sequence_no = ?', [gameId, sequence]);
    return { number, letter: letterFor(number), sequence, calledAt: row.called_at };
  });
  bus.toGame(gameId, 'number:called', result);
  // Arm the next auto-call (if enabled) after this ball.
  void import('./auto-call.js').then((m) => m.restartAutoCall(gameId));
  return result;
}

export async function repeatLast(gameId: number, adminId: number, ip: string | null) {
  const db = getPool();
  const g = await loadOwnedGame(db, gameId, adminId);
  if (g.archived_at) assertNotArchived(g);
  if (g.status !== 'IN_PROGRESS' && g.status !== 'PAUSED') throw conflict('INVALID_STATE', 'The game is not running');
  const called = await calledNumbers(db, gameId);
  const last = called.at(-1);
  if (!last) throw conflict('NOTHING_CALLED', 'No number has been called yet');
  await audit(db, { gameId, actorType: 'ADMIN', adminId, action: 'NUMBER_REPEATED', details: { number: last.number, sequence: last.sequence }, ip });
  bus.toGame(gameId, 'number:repeat', last);
  return last;
}

export async function resultsFor(gameId: number) {
  const db = getPool();
  const g = await loadGame(db, gameId);
  const [winners, count, patterns] = await Promise.all([winnersFor(db, gameId), playerCount(db, gameId), patternsFor(db, gameId)]);
  return {
    name: g.name, status: g.status, callsMade: g.calls_made, playerCount: count,
    startedAt: g.started_at, completedAt: g.completed_at,
    patterns: patterns.filter((p) => p.enabled).map((p) => ({
      code: p.code, name: PATTERNS[p.code].name,
      winners: winners.filter((w) => w.pattern === p.code).map((w) => ({ playerName: w.playerName, ticketNumber: w.ticketNumber, winningNumber: w.winningNumber, callsAtWin: w.callsAtWin })),
    })),
  };
}

/** Results + participant list as CSV (for the host to keep after the night). */
export async function resultsCsv(gameId: number) {
  const db = getPool();
  const g = await loadGame(db, gameId);
  const [winners, patterns] = await Promise.all([winnersFor(db, gameId), patternsFor(db, gameId)]);
  const players = await query<any>(db,
    `SELECT p.display_name, t.ticket_number, p.joined_at, p.is_removed
       FROM players p LEFT JOIN tickets t ON t.player_id = p.id WHERE p.game_id = ? ORDER BY t.ticket_number`, [gameId]);
  const rows = [
    csvRow(['Game', g.name]), csvRow(['Status', g.status]), csvRow(['Numbers called', g.calls_made]),
    csvRow(['Started', g.started_at]), csvRow(['Finished', g.completed_at ?? g.cancelled_at]), '',
    csvRow(['Prize', 'Place', 'Player', 'Ticket', 'Winning number', 'Calls at win', 'Confirmed at']),
  ];
  for (const p of patterns.filter((x) => x.enabled)) {
    winners.filter((w) => w.pattern === p.code).forEach((w, i) =>
      rows.push(csvRow([PATTERNS[p.code].name, i + 1, w.playerName, w.ticketNumber, w.winningNumber, w.callsAtWin, w.confirmedAt])));
  }
  rows.push('', csvRow(['Player', 'Ticket', 'Joined at', 'Removed']));
  for (const p of players) rows.push(csvRow([p.display_name, p.ticket_number, p.joined_at, p.is_removed ? 'yes' : '']));
  return { filename: csvFilename(g.name, 'results'), body: csvDocument(rows) };
}

export async function gameIdByDisplayToken(token: string) {
  const [g] = await query<{ id: number }>(getPool(), 'SELECT id FROM games WHERE display_token = ?', [token]);
  if (!g) throw notFound('Display not found');
  return g.id;
}

export type { PoolConnection };
