import { execute, getPool, query, withTransaction, type Db } from '../db/pool.js';
import { AppError, badRequest, conflict, notFound } from '../lib/errors.js';
import { decrypt, encrypt, hmac, randomCode, randomDigits, randomPin, randomToken, safeEqual, sha256 } from '../lib/crypto.js';
import { nameKey, normaliseName } from '../services/players.js';
import {
  buildDeck, canPlay, cardLabel, drawPenalty, HAND_SIZE,
  isWildChoice, MAX_PLAYERS, MIN_PLAYERS, needsColorChoice, nextSeat, starterDiscard, takeCards,
  type Card, type Color,
} from './engine.js';
import { loadGame, loadOwned, loadPlayers, parseJson, type KGameRow, type KPlayerRow } from './store.js';
import { obus } from './realtime.js';

export const ochoPinHash = (pin: string) => hmac(pin, 'ocho-pin');
/** Pre-rename pepper — still accepted so existing rooms keep working. */
const legacyKartPinHash = (pin: string) => hmac(pin, 'kart-pin');
export function ochoPinHashes(pin: string) {
  return [ochoPinHash(pin), legacyKartPinHash(pin)];
}
const recoveryHash = (gameId: number, code: string) => hmac(`${gameId}:${code}`, 'ocho-recovery');
const legacyKartRecoveryHash = (gameId: number, code: string) => hmac(`${gameId}:${code}`, 'kart-recovery');
function recoveryMatches(stored: string, gameId: number, code: string) {
  return safeEqual(stored, recoveryHash(gameId, code)) || safeEqual(stored, legacyKartRecoveryHash(gameId, code));
}

export interface CreateInput { title: string; maxPlayers?: number }

async function allocPin(conn: Db) {
  for (let i = 0; i < 50; i++) {
    const c = randomPin();
    const hashes = ochoPinHashes(c);
    const clash = await query(conn, `SELECT id FROM ocho_games WHERE pin_hash IN (?, ?) AND archived_at IS NULL AND status <> 'ENDED' FOR UPDATE`, hashes);
    if (!clash.length) return c;
  }
  throw new AppError(503, 'PIN_EXHAUSTED', 'Could not allocate a PIN, try again');
}

export async function createGame(adminId: number, input: CreateInput) {
  const title = input.title.trim();
  if (title.length < 2) throw badRequest('BAD_TITLE', 'Please give the game a name.');
  const maxPlayers = input.maxPlayers ?? MAX_PLAYERS;
  if (!Number.isInteger(maxPlayers) || maxPlayers < MIN_PLAYERS || maxPlayers > MAX_PLAYERS) {
    throw badRequest('BAD_LIMIT', `Ocho supports ${MIN_PLAYERS}–${MAX_PLAYERS} players.`);
  }
  return withTransaction(async (conn) => {
    const pin = await allocPin(conn);
    const res = await execute(conn,
      `INSERT INTO ocho_games (code, title, pin_hash, pin_encrypted, created_by, max_players, draw_pile, discard_pile)
       VALUES (?, ?, ?, ?, ?, ?, '[]', '[]')`,
      [randomCode(8), title, ochoPinHash(pin), encrypt(pin), adminId, maxPlayers]);
    return { id: res.insertId, pin };
  });
}

export async function listGames(adminId: number, opts: { archived?: boolean } = {}) {
  const archived = !!opts.archived;
  const rows = await query<any>(getPool(),
    `SELECT g.id, g.title, g.code, g.status, g.max_players, g.created_at, g.completed_at, g.archived_at,
            (SELECT COUNT(*) FROM ocho_players p WHERE p.game_id = g.id) AS players
       FROM ocho_games g WHERE g.created_by = ? AND g.archived_at IS ${archived ? 'NOT NULL' : 'NULL'}
       ORDER BY ${archived ? 'g.archived_at' : 'g.created_at'} DESC LIMIT 100`, [adminId]);
  return rows.map((r) => ({
    id: r.id, title: r.title, code: r.code, status: r.status, maxPlayers: r.max_players,
    createdAt: r.created_at, completedAt: r.completed_at, archivedAt: r.archived_at, players: Number(r.players),
  }));
}

export async function updateSettings(gameId: number, adminId: number, input: Partial<CreateInput> & { joiningOpen?: boolean }) {
  await withTransaction(async (conn) => {
    const g = await loadOwned(conn, gameId, adminId, true);
    if (g.status !== 'LOBBY' && input.maxPlayers !== undefined) throw conflict('STARTED', 'Cannot change player limit after start.');
    if (input.maxPlayers !== undefined && (!Number.isInteger(input.maxPlayers) || input.maxPlayers < MIN_PLAYERS || input.maxPlayers > MAX_PLAYERS)) {
      throw badRequest('BAD_LIMIT', `Ocho supports ${MIN_PLAYERS}–${MAX_PLAYERS} players.`);
    }
    const cols: string[] = []; const vals: unknown[] = [];
    if (input.title !== undefined) { cols.push('title'); vals.push(input.title.trim()); }
    if (input.joiningOpen !== undefined) { cols.push('joining_open'); vals.push(input.joiningOpen ? 1 : 0); }
    if (input.maxPlayers !== undefined && g.status === 'LOBBY') { cols.push('max_players'); vals.push(input.maxPlayers); }
    if (cols.length) await execute(conn, `UPDATE ocho_games SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`, [...vals, gameId]);
  });
  obus.toAll(gameId, 'ocho:update', { reason: 'settings' });
}

export async function archiveGame(gameId: number, adminId: number) {
  await withTransaction(async (conn) => {
    const g = await loadOwned(conn, gameId, adminId, true, true);
    if (g.archived_at) throw conflict('ALREADY_ARCHIVED', 'Already archived');
    await execute(conn, 'UPDATE ocho_games SET archived_at = CURRENT_TIMESTAMP(3), joining_open = 0 WHERE id = ?', [gameId]);
    await execute(conn, `UPDATE ocho_players SET session_token_hash = CONCAT('revoked:', id, ':', UNIX_TIMESTAMP()) WHERE game_id = ?`, [gameId]);
  });
  obus.toAll(gameId, 'ocho:update', { reason: 'deleted' });
}

export async function restoreGame(gameId: number, adminId: number) {
  await withTransaction(async (conn) => {
    const g = await loadOwned(conn, gameId, adminId, true, true);
    if (!g.archived_at) throw conflict('NOT_ARCHIVED', 'Not archived');
    await execute(conn, 'UPDATE ocho_games SET archived_at = NULL WHERE id = ?', [gameId]);
  });
  obus.toAll(gameId, 'ocho:update', { reason: 'restored' });
}

export async function purgeGame(gameId: number, adminId: number) {
  await withTransaction(async (conn) => {
    const g = await loadOwned(conn, gameId, adminId, true, true);
    if (!g.archived_at) throw conflict('NOT_ARCHIVED', 'Archive first');
    await execute(conn, 'DELETE FROM ocho_games WHERE id = ?', [gameId]);
  });
}

export async function removePlayer(gameId: number, playerId: number, adminId: number) {
  await withTransaction(async (conn) => {
    const g = await loadOwned(conn, gameId, adminId, true);
    if (g.status !== 'LOBBY') throw conflict('STARTED', 'Can only remove players in the lobby.');
    await execute(conn, 'DELETE FROM ocho_players WHERE id = ? AND game_id = ?', [playerId, gameId]);
  });
  obus.toAll(gameId, 'ocho:update', { reason: 'roster' });
}

/** Host renames a lobby seat (including their own “I play too” name). */
export async function renamePlayer(gameId: number, playerId: number, adminId: number, rawName: string) {
  const name = normaliseName(rawName);
  if (!name || name.length < 1) throw badRequest('BAD_NAME', 'Please type a name.');
  if (name.length > 40) throw badRequest('BAD_NAME', 'Name is too long.');
  return withTransaction(async (conn) => {
    const g = await loadOwned(conn, gameId, adminId, true);
    if (g.status !== 'LOBBY') throw conflict('STARTED', 'Can only rename players in the lobby.');
    const [p] = await query<KPlayerRow>(conn, 'SELECT * FROM ocho_players WHERE id = ? AND game_id = ? FOR UPDATE', [playerId, gameId]);
    if (!p) throw notFound('Player not found');
    if (p.name_key === nameKey(name)) return { name: p.display_name };
    const [dupe] = await query(conn, 'SELECT id FROM ocho_players WHERE game_id = ? AND name_key = ? AND id <> ?', [gameId, nameKey(name), playerId]);
    if (dupe) throw conflict('NAME_TAKEN', 'That name is already taken.');
    await execute(conn, 'UPDATE ocho_players SET display_name = ?, name_key = ? WHERE id = ?', [name, nameKey(name), playerId]);
    obus.toAll(gameId, 'ocho:update', { reason: 'rename' });
    return { name };
  });
}

export async function joinGame(input: { pin: string; name: string; gameCode?: string }) {
  const name = normaliseName(input.name);
  if (!name) throw badRequest('BAD_NAME', 'Please type your name.');
  return withTransaction(async (conn) => {
    const [g] = await query<KGameRow>(conn,
      `SELECT * FROM ocho_games WHERE pin_hash IN (?, ?) AND archived_at IS NULL AND status <> 'ENDED' FOR UPDATE`, ochoPinHashes(input.pin));
    if (!g) throw notFound('No open game with that PIN');
    if (input.gameCode && g.code !== input.gameCode.toUpperCase()) throw notFound('No open game with that PIN');
    if (!g.joining_open || g.status !== 'LOBBY') throw conflict('JOIN_CLOSED', 'Joining is closed.');
    const [{ n }] = await query<{ n: number }>(conn, 'SELECT COUNT(*) AS n FROM ocho_players WHERE game_id = ?', [g.id]);
    if (Number(n) >= g.max_players) throw conflict('GAME_FULL', 'This game is full.');
    const [dupe] = await query(conn, 'SELECT id FROM ocho_players WHERE game_id = ? AND name_key = ?', [g.id, nameKey(name)]);
    if (dupe) throw conflict('NAME_TAKEN', 'That name is already taken. Recover your seat or pick another name.');
    const token = randomToken(32);
    const recoveryCode = randomDigits(4);
    const res = await execute(conn,
      `INSERT INTO ocho_players (game_id, display_name, name_key, session_token_hash, recovery_code_hash, hand)
       VALUES (?, ?, ?, ?, ?, '[]')`,
      [g.id, name, nameKey(name), sha256(token), recoveryHash(g.id, recoveryCode)]);
    obus.toAll(g.id, 'ocho:update', { reason: 'join' });
    return { token, name, recoveryCode, gameId: g.id, playerId: res.insertId };
  });
}

/**
 * Host joins their own lobby as a regular player (cookie set by routes).
 * Reclaims an existing seat with the same name (lost cookie / Deal retry) even mid-game;
 * only creates a new seat while the lobby is open.
 */
export async function joinHostAsPlayer(gameId: number, adminId: number, preferredName: string) {
  const nameIn = normaliseName(preferredName) || 'Host';
  return withTransaction(async (conn) => {
    const g = await loadOwned(conn, gameId, adminId, true);

    // Reclaim the host's seat if it already exists (exact name match).
    const [existing] = await query<KPlayerRow>(conn,
      'SELECT * FROM ocho_players WHERE game_id = ? AND name_key = ? FOR UPDATE',
      [g.id, nameKey(nameIn)]);
    if (existing) {
      const token = randomToken(32);
      await execute(conn, 'UPDATE ocho_players SET session_token_hash = ? WHERE id = ?', [sha256(token), existing.id]);
      return {
        token, name: existing.display_name, recoveryCode: null as string | null,
        gameId: g.id, playerId: existing.id, resumed: true as const,
      };
    }

    if (g.status !== 'LOBBY') throw conflict('STARTED', 'You can only join while the lobby is open.');

    const [{ n }] = await query<{ n: number }>(conn, 'SELECT COUNT(*) AS n FROM ocho_players WHERE game_id = ?', [g.id]);
    const count = Number(n);
    // Make room for the host even if the lobby looks full / joining is closed to others.
    if (count >= g.max_players) {
      if (g.max_players >= MAX_PLAYERS) throw conflict('GAME_FULL', `Ocho supports at most ${MAX_PLAYERS} players.`);
      await execute(conn, 'UPDATE ocho_games SET max_players = ? WHERE id = ?', [g.max_players + 1, g.id]);
    }

    let name = nameIn;
    let i = 2;
    while (true) {
      const [dupe] = await query(conn, 'SELECT id FROM ocho_players WHERE game_id = ? AND name_key = ?', [g.id, nameKey(name)]);
      if (!dupe) break;
      name = `${nameIn} ${i++}`;
    }
    const token = randomToken(32);
    const recoveryCode = randomDigits(4);
    const res = await execute(conn,
      `INSERT INTO ocho_players (game_id, display_name, name_key, session_token_hash, recovery_code_hash, hand)
       VALUES (?, ?, ?, ?, ?, '[]')`,
      [g.id, name, nameKey(name), sha256(token), recoveryHash(g.id, recoveryCode)]);
    obus.toAll(g.id, 'ocho:update', { reason: 'join' });
    return {
      token, name, recoveryCode, gameId: g.id, playerId: res.insertId, resumed: false as const,
    };
  });
}

/** Refresh the host's player session token (same seat) so Deal → /ocho/play always has a live cookie. */
export async function refreshHostPlayerSession(gameId: number, playerId: number) {
  const token = randomToken(32);
  await execute(getPool(), 'UPDATE ocho_players SET session_token_hash = ? WHERE id = ? AND game_id = ?',
    [sha256(token), playerId, gameId]);
  return token;
}

export async function recoverGame(input: { pin: string; name: string; recoveryCode: string; gameCode?: string }) {
  return withTransaction(async (conn) => {
    const [g] = await query<KGameRow>(conn, `SELECT * FROM ocho_games WHERE pin_hash IN (?, ?) AND archived_at IS NULL FOR UPDATE`, ochoPinHashes(input.pin));
    if (!g) throw notFound('No game with that PIN');
    if (input.gameCode && g.code !== input.gameCode.toUpperCase()) throw notFound('No game with that PIN');
    const [p] = await query<KPlayerRow>(conn, 'SELECT * FROM ocho_players WHERE game_id = ? AND name_key = ? FOR UPDATE', [g.id, nameKey(input.name)]);
    if (!p || !recoveryMatches(p.recovery_code_hash, g.id, input.recoveryCode)) throw notFound('Details did not match');
    const token = randomToken(32);
    await execute(conn, 'UPDATE ocho_players SET session_token_hash = ? WHERE id = ?', [sha256(token), p.id]);
    return { token, name: p.display_name, gameId: g.id, playerId: p.id };
  });
}

export async function startGame(gameId: number, adminId: number) {
  await withTransaction(async (conn) => {
    const g = await loadOwned(conn, gameId, adminId, true);
    if (g.status !== 'LOBBY') throw conflict('STARTED', 'Already started.');
    const players = await loadPlayers(conn, gameId);
    if (players.length < MIN_PLAYERS) throw conflict('NEED_PLAYERS', `Need at least ${MIN_PLAYERS} players.`);
    if (players.length > MAX_PLAYERS) throw conflict('TOO_MANY_PLAYERS', `Ocho supports at most ${MAX_PLAYERS} players.`);
    let deck = buildDeck();
    const hands: Card[][] = players.map(() => []);
    for (let i = 0; i < HAND_SIZE; i++) {
      for (let p = 0; p < players.length; p++) hands[p]!.push(deck.shift()!);
    }
    const { top, color, rest } = starterDiscard(deck);
    deck = rest;
    for (let i = 0; i < players.length; i++) {
      await execute(conn, 'UPDATE ocho_players SET seat = ?, hand = ?, called_last = 0, xray_peek = NULL WHERE id = ?',
        [i, JSON.stringify(hands[i]), players[i]!.id]);
    }
    // Starter is always a number card (see starterDiscard) — first seat plays, no pending draw.
    const action = `Game started · top card ${cardLabel(top)}`;

    await execute(conn,
      `UPDATE ocho_games SET status='IN_PROGRESS', joining_open=0, started_at=CURRENT_TIMESTAMP(3),
       direction=?, current_seat=?, top_card=?, current_color=?, draw_pile=?, discard_pile=?, last_action=?,
       pending_draw=?, pending_from_seat=?, winner_player_id=NULL, completed_at=NULL WHERE id=?`,
      [1, 0, JSON.stringify(top), color, JSON.stringify(deck), JSON.stringify([top]), action, 0, null, gameId]);
  });
  obus.toAll(gameId, 'ocho:update', { reason: 'start' });
}

export async function playCard(player: KPlayerRow, cardId: string, chosenColor?: Color) {
  await withTransaction(async (conn) => {
    const g = await loadGame(conn, player.game_id, true);
    if (g.status !== 'IN_PROGRESS') throw conflict('NOT_RUNNING', 'Game is not in progress.');
    const players = await loadPlayers(conn, g.id);
    const me = players.find((p) => p.id === player.id);
    if (!me || me.seat === null) throw conflict('NO_SEAT', 'You are not seated in this game.');
    if (me.seat !== g.current_seat) throw conflict('NOT_YOUR_TURN', 'Wait for your turn.');

    // In-memory hands, kept in sync for every player so penalties apply to the right cards.
    const hands = new Map<number, Card[]>();
    for (const p of players) hands.set(p.id, parseJson<Card[]>(p.hand));
    const dirty = new Set<number>();
    const hand = hands.get(me.id)!;
    const idx = hand.findIndex((c) => c.id === cardId);
    if (idx < 0) throw badRequest('NOT_IN_HAND', 'That card is not in your hand.');
    const card = hand[idx]!;
    const top = parseJson<Card>(g.top_card!);
    const color = g.current_color!;
    const pending = Number(g.pending_draw ?? 0);

    if (!canPlay(card, top, color, pending)) {
      throw conflict('ILLEGAL', pending > 0
        ? `You must stack a +2/+4 or draw ${pending}.`
        : 'That card does not match the colour or number.');
    }
    const wantsColor = needsColorChoice(card.rank);
    if (wantsColor && !chosenColor) throw badRequest('NEED_COLOR', 'Pick a colour for that card.');
    if (wantsColor && !['R', 'Y', 'G', 'B'].includes(chosenColor!)) throw badRequest('BAD_COLOR', 'Invalid colour.');

    hand.splice(idx, 1);
    dirty.add(me.id);

    const played: Card = isWildChoice(card) ? { ...card, color: chosenColor! } : card;

    const draw = parseJson<Card[]>(g.draw_pile);
    const discard = [...parseJson<Card[]>(g.discard_pile), played];
    let dir = g.direction;
    const n = players.length;
    let seat = g.current_seat;
    const nextColor: Color = played.color!;
    let action = `${me.display_name} played ${cardLabel(played)}`;
    let newPending = 0;
    let newPendingFrom: number | null = null;

    // Empty hand → win
    if (hand.length === 0) {
      await execute(conn, `UPDATE ocho_players SET hand = ?, called_last = 0, xray_peek = NULL WHERE id = ?`, [JSON.stringify(hand), me.id]);
      await execute(conn, `UPDATE ocho_players SET xray_peek = NULL WHERE game_id = ?`, [g.id]);
      await execute(conn,
        `UPDATE ocho_games SET status='ENDED', completed_at=CURRENT_TIMESTAMP(3), top_card=?, current_color=?, draw_pile=?, discard_pile=?,
         winner_player_id=?, last_action=?, pending_draw=0, pending_from_seat=NULL WHERE id=?`,
        [JSON.stringify(played), nextColor, JSON.stringify(draw), JSON.stringify(discard), me.id, `${me.display_name} wins!`, g.id]);
      obus.toAll(g.id, 'ocho:update', { reason: 'ended' });
      return;
    }

    if (pending > 0) {
      // Only stackable draws are legal while a penalty is pending.
      newPending = pending + drawPenalty(played.rank);
      newPendingFrom = me.seat;
      seat = nextSeat(seat, dir, n, false);
      action += ` · stack is now +${newPending}`;
    } else {
      switch (played.rank) {
        case 'REVERSE':
          dir *= -1;
          if (n === 2) seat = nextSeat(seat, dir, n, true); // 2P reverse acts like skip
          else seat = nextSeat(seat, dir, n, false);
          action += dir === 1 ? ' · clockwise' : ' · counter-clockwise';
          break;
        case 'SKIP': {
          const skipped = players.find((p) => p.seat === nextSeat(seat, dir, n, false));
          seat = nextSeat(seat, dir, n, true);
          action += ` · ${skipped?.display_name ?? 'next player'} skipped`;
          break;
        }
        case 'DRAW2':
        case 'WILD4':
          newPending = drawPenalty(played.rank);
          newPendingFrom = me.seat;
          seat = nextSeat(seat, dir, n, false);
          action += ` · next player must draw ${newPending} or stack`;
          break;
        default:
          // numbers, WILD
          seat = nextSeat(seat, dir, n, false);
          if (isWildChoice(played)) action += ` · colour ${chosenColor}`;
      }
    }

    for (const id of dirty) {
      await execute(conn, 'UPDATE ocho_players SET hand = ?, called_last = 0 WHERE id = ?', [JSON.stringify(hands.get(id)), id]);
    }
    await execute(conn, 'UPDATE ocho_players SET xray_peek = NULL WHERE id = ?', [me.id]);
    await execute(conn,
      `UPDATE ocho_games SET direction=?, current_seat=?, top_card=?, current_color=?, draw_pile=?, discard_pile=?, last_action=?,
         pending_draw=?, pending_from_seat=? WHERE id=?`,
      [dir, seat, JSON.stringify(played), nextColor, JSON.stringify(draw), JSON.stringify(discard), action, newPending, newPendingFrom, g.id]);
  });
  obus.toAll(player.game_id, 'ocho:update', { reason: 'play' });
}

export async function drawCard(player: KPlayerRow) {
  await withTransaction(async (conn) => {
    const g = await loadGame(conn, player.game_id, true);
    if (g.status !== 'IN_PROGRESS') throw conflict('NOT_RUNNING', 'Game is not in progress.');
    const players = await loadPlayers(conn, g.id);
    const me = players.find((p) => p.id === player.id);
    if (!me || me.seat === null) throw conflict('NO_SEAT', 'You are not seated.');
    if (me.seat !== g.current_seat) throw conflict('NOT_YOUR_TURN', 'Wait for your turn.');
    const top = parseJson<Card>(g.top_card!);
    const pending = Number(g.pending_draw ?? 0);
    let draw = parseJson<Card[]>(g.draw_pile);
    let discard = parseJson<Card[]>(g.discard_pile);
    const hand = parseJson<Card[]>(me.hand);
    let seat = g.current_seat;
    let action: string;
    let newPending = pending;
    let newPendingFrom = g.pending_from_seat === undefined ? null : g.pending_from_seat;

    if (pending > 0) {
      // Accept the stack: draw everything, then the turn passes.
      const t = takeCards(draw, discard, top, pending);
      draw = t.draw; discard = t.discard;
      hand.push(...t.taken);
      seat = nextSeat(seat, g.direction, players.length, false);
      newPending = 0;
      newPendingFrom = null;
      action = `${me.display_name} drew ${t.taken.length}`;
    } else {
      // Voluntary draw always ends the turn — you cannot play the drawn card this turn.
      const t = takeCards(draw, discard, top, 1);
      if (!t.taken.length) throw conflict('EMPTY', 'No cards left to draw.');
      draw = t.draw; discard = t.discard;
      hand.push(...t.taken);
      seat = nextSeat(seat, g.direction, players.length, false);
      action = `${me.display_name} drew a card · turn ends`;
    }
    await execute(conn, 'UPDATE ocho_players SET hand = ?, called_last = 0, xray_peek = NULL WHERE id = ?', [JSON.stringify(hand), me.id]);
    await execute(conn,
      `UPDATE ocho_games SET current_seat=?, draw_pile=?, discard_pile=?, last_action=?, pending_draw=?, pending_from_seat=? WHERE id=?`,
      [seat, JSON.stringify(draw), JSON.stringify(discard), action, newPending, newPendingFrom, g.id]);
  });
  obus.toAll(player.game_id, 'ocho:update', { reason: 'draw' });
}

export async function callLast(_player: KPlayerRow): Promise<never> {
  throw conflict('NO_UNO_CALL', 'Ocho has no UNO call — just empty your hand.');
}

export async function endGame(gameId: number, adminId: number) {
  await withTransaction(async (conn) => {
    await loadOwned(conn, gameId, adminId, true);
    await execute(conn,
      `UPDATE ocho_games SET status='ENDED', completed_at=CURRENT_TIMESTAMP(3), last_action='Host ended the game',
         pending_draw=0, pending_from_seat=NULL WHERE id=?`, [gameId]);
    await execute(conn, 'UPDATE ocho_players SET xray_peek = NULL WHERE game_id = ?', [gameId]);
  });
  obus.toAll(gameId, 'ocho:update', { reason: 'ended' });
}

/** Keep players seated; clear hands and reopen the lobby. */
export async function playAgain(gameId: number, adminId: number) {
  await withTransaction(async (conn) => {
    const g = await loadOwned(conn, gameId, adminId, true);
    if (g.status !== 'ENDED') throw conflict('NOT_ENDED', 'Finish the game before playing again.');
    const players = await loadPlayers(conn, gameId);
    if (players.length < MIN_PLAYERS) throw conflict('NEED_PLAYERS', `Need at least ${MIN_PLAYERS} players to play again.`);
    await execute(conn,
      `UPDATE ocho_players SET seat = NULL, hand = '[]', called_last = 0, xray_peek = NULL WHERE game_id = ?`,
      [gameId]);
    await execute(conn,
      `UPDATE ocho_games SET status = 'LOBBY', joining_open = 1, direction = 1, current_seat = 0,
         top_card = NULL, current_color = NULL, draw_pile = '[]', discard_pile = '[]',
         pending_draw = 0, pending_from_seat = NULL,
         winner_player_id = NULL, last_action = 'Ready for another game',
         started_at = NULL, completed_at = NULL WHERE id = ?`,
      [gameId]);
  });
  obus.toAll(gameId, 'ocho:update', { reason: 'play-again' });
}

function pinOf(g: KGameRow) {
  try { return decrypt(g.pin_encrypted); } catch { return null; }
}

function publicTop(g: KGameRow) {
  if (!g.top_card) return null;
  const c = parseJson<Card>(g.top_card);
  return { id: c.id, color: c.color ?? g.current_color, rank: c.rank, label: cardLabel({ ...c, color: c.color ?? g.current_color }) };
}

export async function hostView(gameId: number, adminId: number, base: string) {
  const db = getPool();
  const g = await loadOwned(db, gameId, adminId);
  const players = await loadPlayers(db, gameId);
  const pin = pinOf(g);
  const q = new URLSearchParams({ game: g.code });
  if (pin) q.set('pin', pin);
  return {
    game: publicGame(g, players),
    pin,
    joinUrl: `${base.replace(/\/$/, '')}/ocho/join?${q.toString()}`,
    players: players.map((p) => ({
      id: p.id, name: p.display_name, seat: p.seat,
      handCount: parseJson<Card[]>(p.hand).length,
      calledLast: false,
      isTurn: g.status === 'IN_PROGRESS' && p.seat === g.current_seat,
    })),
    top: publicTop(g),
    serverNow: Date.now(),
  };
}

export async function playerView(player: KPlayerRow) {
  const db = getPool();
  const g = await loadGame(db, player.game_id);
  const players = await loadPlayers(db, player.game_id);
  const me = players.find((p) => p.id === player.id)!;
  const hand = parseJson<Card[]>(me.hand);
  const top = g.top_card ? parseJson<Card>(g.top_card) : null;
  const color = g.current_color;
  const pending = Number(g.pending_draw ?? 0);
  return {
    game: publicGame(g, players),
    me: {
      id: me.id, name: me.display_name, seat: me.seat, calledLast: false,
      hand: hand.map((c) => ({
        ...c,
        label: cardLabel(c),
        playable: g.status === 'IN_PROGRESS' && me.seat === g.current_seat && top && color ? canPlay(c, top, color, pending) : false,
      })),
      isTurn: g.status === 'IN_PROGRESS' && me.seat === g.current_seat,
    },
    players: players.map((p) => ({
      id: p.id, name: p.display_name, seat: p.seat,
      handCount: parseJson<Card[]>(p.hand).length,
      calledLast: false,
      isTurn: g.status === 'IN_PROGRESS' && p.seat === g.current_seat,
      isMe: p.id === me.id,
    })),
    top: publicTop(g),
    winner: g.winner_player_id ? players.find((p) => p.id === g.winner_player_id)?.display_name ?? null : null,
    serverNow: Date.now(),
  };
}

function publicGame(g: KGameRow, players: KPlayerRow[]) {
  return {
    id: g.id, code: g.code, title: g.title, status: g.status,
    joiningOpen: !!g.joining_open, maxPlayers: g.max_players,
    direction: g.direction, currentSeat: g.current_seat, currentColor: g.current_color,
    pendingDraw: Number(g.pending_draw ?? 0),
    lastAction: g.last_action, playerCount: players.length,
    winnerPlayerId: g.winner_player_id,
  };
}

export async function joinInfo(code: string) {
  const [g] = await query<KGameRow>(getPool(), `SELECT * FROM ocho_games WHERE code = ? AND archived_at IS NULL`, [code.toUpperCase()]);
  if (!g) throw notFound('Game not found');
  return { title: g.title, status: g.status, joiningOpen: !!g.joining_open };
}
