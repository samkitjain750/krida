import { execute, getPool, query, withTransaction, type Db } from '../db/pool.js';
import { AppError, badRequest, conflict, forbidden, notFound } from '../lib/errors.js';
import { decrypt, encrypt, hmac, randomCode, randomDigits, randomPin, randomToken, safeEqual, sha256 } from '../lib/crypto.js';
import { nameKey, normaliseName } from '../services/players.js';
import {
  CATEGORIES, allFourFilled, authorIndexForReviewer, pickLetter, reviewerIndex, scoreRoundWithPeers,
  totalPoints, trimAnswer, type RawAnswers,
} from './engine.js';
import { loadAnswers, loadGame, loadOwned, loadPlayers, loadRound, type NAnswerRow, type NGameRow, type NPlayerRow } from './store.js';
import { nbus } from './realtime.js';

export const npatPinHash = (pin: string) => hmac(pin, 'npat-pin');
const recoveryHash = (gameId: number, code: string) => hmac(`${gameId}:${code}`, 'npat-recovery');

/** Seconds after reveal before auto next: 3s pause + 5s countdown. */
export const AUTO_NEXT_TOTAL_SEC = 8;
export const AUTO_NEXT_COUNTDOWN_SEC = 5;

export interface CreateInput {
  title: string;
  maxPlayers?: number;
  roundSeconds?: number;
  totalRounds?: number;
  autoNextRound?: boolean;
}

async function allocPin(conn: Db) {
  for (let i = 0; i < 50; i++) {
    const c = randomPin();
    const clash = await query(conn, `SELECT id FROM npat_games WHERE pin_hash = ? AND archived_at IS NULL AND status <> 'ENDED' FOR UPDATE`, [npatPinHash(c)]);
    if (!clash.length) return c;
  }
  throw new AppError(503, 'PIN_EXHAUSTED', 'Could not allocate a PIN, try again');
}

export async function createGame(adminId: number, input: CreateInput) {
  const title = input.title.trim();
  if (title.length < 2) throw badRequest('BAD_TITLE', 'Please give the game a name.');
  const maxPlayers = input.maxPlayers ?? 20;
  const roundSeconds = input.roundSeconds ?? 45;
  const totalRounds = input.totalRounds ?? 6;
  if (maxPlayers < 2 || maxPlayers > 40) throw badRequest('BAD_LIMIT', 'Players must be between 2 and 40.');
  if (roundSeconds < 15 || roundSeconds > 180) throw badRequest('BAD_TIMER', 'Round timer must be 15–180 seconds.');
  if (totalRounds < 1 || totalRounds > 20) throw badRequest('BAD_ROUNDS', 'Rounds must be 1–20.');
  return withTransaction(async (conn) => {
    const pin = await allocPin(conn);
    const res = await execute(conn,
      `INSERT INTO npat_games (code, title, pin_hash, pin_encrypted, created_by, max_players, round_seconds, total_rounds)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [randomCode(8), title, npatPinHash(pin), encrypt(pin), adminId, maxPlayers, roundSeconds, totalRounds]);
    return { id: res.insertId, pin };
  });
}

export async function listGames(adminId: number, opts: { archived?: boolean } = {}) {
  const archived = !!opts.archived;
  const rows = await query<any>(getPool(),
    `SELECT g.id, g.title, g.code, g.status, g.phase, g.current_round, g.total_rounds, g.max_players, g.created_at, g.completed_at, g.archived_at,
            (SELECT COUNT(*) FROM npat_players p WHERE p.game_id = g.id) AS players
       FROM npat_games g WHERE g.created_by = ? AND g.archived_at IS ${archived ? 'NOT NULL' : 'NULL'}
       ORDER BY ${archived ? 'g.archived_at' : 'g.created_at'} DESC LIMIT 100`, [adminId]);
  return rows.map((r) => ({
    id: r.id, title: r.title, code: r.code, status: r.status, phase: r.phase,
    currentRound: r.current_round, totalRounds: r.total_rounds, maxPlayers: r.max_players,
    createdAt: r.created_at, completedAt: r.completed_at, archivedAt: r.archived_at, players: Number(r.players),
  }));
}

export async function updateSettings(gameId: number, adminId: number, input: Partial<CreateInput> & { joiningOpen?: boolean }) {
  await withTransaction(async (conn) => {
    const g = await loadOwned(conn, gameId, adminId, true);
    const onlyAuto = input.autoNextRound !== undefined
      && input.joiningOpen === undefined && input.title === undefined
      && input.maxPlayers === undefined && input.roundSeconds === undefined && input.totalRounds === undefined;
    if (g.status !== 'LOBBY' && !onlyAuto && input.joiningOpen === undefined && input.title === undefined) {
      throw conflict('INVALID_STATE', 'Settings can only be changed in the lobby.');
    }
    const cols: string[] = []; const vals: unknown[] = [];
    if (input.title !== undefined) { cols.push('title'); vals.push(input.title.trim()); }
    if (input.joiningOpen !== undefined) { cols.push('joining_open'); vals.push(input.joiningOpen ? 1 : 0); }
    if (input.autoNextRound !== undefined) {
      cols.push('auto_next_round'); vals.push(input.autoNextRound ? 1 : 0);
      if (!input.autoNextRound) {
        cols.push('next_round_at'); vals.push(null);
      } else if (g.phase === 'REVEAL' && !g.next_round_at) {
        cols.push('next_round_at'); vals.push(new Date(Date.now() + AUTO_NEXT_TOTAL_SEC * 1000));
      }
    }
    if (g.status === 'LOBBY') {
      if (input.maxPlayers !== undefined) { cols.push('max_players'); vals.push(input.maxPlayers); }
      if (input.roundSeconds !== undefined) { cols.push('round_seconds'); vals.push(input.roundSeconds); }
      if (input.totalRounds !== undefined) { cols.push('total_rounds'); vals.push(input.totalRounds); }
    }
    if (cols.length) await execute(conn, `UPDATE npat_games SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`, [...vals, gameId]);
  });
  nbus.toAll(gameId, 'npat:update', { reason: 'settings' });
}

/** Cancel the pending auto countdown for this reveal (keeps auto-next setting on for later). */
export async function cancelAutoNext(gameId: number, adminId: number) {
  await withTransaction(async (conn) => {
    await loadOwned(conn, gameId, adminId, true);
    await execute(conn, 'UPDATE npat_games SET next_round_at = NULL WHERE id = ?', [gameId]);
  });
  nbus.toAll(gameId, 'npat:update', { reason: 'cancel-auto-next' });
}

async function requireHostPlayer(player: NPlayerRow) {
  if (!player.is_host_player) throw forbidden('Only the host player can do that.');
  const g = await loadGame(getPool(), player.game_id);
  return g;
}

export async function startNextRoundAsHostPlayer(player: NPlayerRow) {
  const g = await requireHostPlayer(player);
  await startNextRound(g.id, g.created_by);
}

export async function cancelAutoNextAsHostPlayer(player: NPlayerRow) {
  const g = await requireHostPlayer(player);
  await cancelAutoNext(g.id, g.created_by);
}

export async function setAutoNextAsHostPlayer(player: NPlayerRow, enabled: boolean) {
  const g = await requireHostPlayer(player);
  await updateSettings(g.id, g.created_by, { autoNextRound: enabled });
}

export async function playAgainAsHostPlayer(player: NPlayerRow) {
  const g = await requireHostPlayer(player);
  await playAgain(g.id, g.created_by);
}

export async function startGameAsHostPlayer(player: NPlayerRow) {
  const g = await requireHostPlayer(player);
  await startGame(g.id, g.created_by);
}

export async function archiveGame(gameId: number, adminId: number) {
  await withTransaction(async (conn) => {
    const g = await loadOwned(conn, gameId, adminId, true, true);
    if (g.archived_at) throw conflict('ALREADY_ARCHIVED', 'Already archived');
    await execute(conn, 'UPDATE npat_games SET archived_at = CURRENT_TIMESTAMP(3), joining_open = 0 WHERE id = ?', [gameId]);
    await execute(conn, `UPDATE npat_players SET session_token_hash = CONCAT('revoked:', id, ':', UNIX_TIMESTAMP()) WHERE game_id = ?`, [gameId]);
  });
  nbus.toAll(gameId, 'npat:update', { reason: 'deleted' });
}

export async function restoreGame(gameId: number, adminId: number) {
  await withTransaction(async (conn) => {
    const g = await loadOwned(conn, gameId, adminId, true, true);
    if (!g.archived_at) throw conflict('NOT_ARCHIVED', 'Not archived');
    await execute(conn, 'UPDATE npat_games SET archived_at = NULL WHERE id = ?', [gameId]);
  });
  nbus.toAll(gameId, 'npat:update', { reason: 'restored' });
}

export async function purgeGame(gameId: number, adminId: number) {
  await withTransaction(async (conn) => {
    const g = await loadOwned(conn, gameId, adminId, true, true);
    if (!g.archived_at) throw conflict('NOT_ARCHIVED', 'Archive first');
    await execute(conn, 'DELETE FROM npat_games WHERE id = ?', [gameId]);
  });
}

export async function removePlayer(gameId: number, playerId: number, adminId: number) {
  await withTransaction(async (conn) => {
    const g = await loadOwned(conn, gameId, adminId, true);
    if (g.status !== 'LOBBY') throw conflict('STARTED', 'Players can only be removed in the lobby.');
    await execute(conn, 'DELETE FROM npat_players WHERE id = ? AND game_id = ?', [playerId, gameId]);
  });
  nbus.toAll(gameId, 'npat:update', { reason: 'roster' });
}

export async function joinGame(input: { pin: string; name: string; gameCode?: string }) {
  const name = normaliseName(input.name);
  if (!name) throw badRequest('BAD_NAME', 'Please type your name.');
  return withTransaction(async (conn) => {
    const [g] = await query<NGameRow>(conn,
      `SELECT * FROM npat_games WHERE pin_hash = ? AND archived_at IS NULL AND status <> 'ENDED' FOR UPDATE`, [npatPinHash(input.pin)]);
    if (!g) throw notFound('No open game with that PIN');
    if (input.gameCode && g.code !== input.gameCode.toUpperCase()) throw notFound('No open game with that PIN');
    if (!g.joining_open || g.status !== 'LOBBY') throw conflict('JOIN_CLOSED', 'Joining is closed for this game.');
    const [{ n }] = await query<{ n: number }>(conn, 'SELECT COUNT(*) AS n FROM npat_players WHERE game_id = ?', [g.id]);
    if (Number(n) >= g.max_players) throw conflict('GAME_FULL', 'This game is full.');
    const [dupe] = await query(conn, 'SELECT id FROM npat_players WHERE game_id = ? AND name_key = ?', [g.id, nameKey(name)]);
    if (dupe) throw conflict('NAME_TAKEN', 'That name is already in this game. Try another, or recover your seat.');
    const token = randomToken(32);
    const recoveryCode = randomDigits(4);
    const res = await execute(conn,
      `INSERT INTO npat_players (game_id, display_name, name_key, session_token_hash, recovery_code_hash)
       VALUES (?, ?, ?, ?, ?)`,
      [g.id, name, nameKey(name), sha256(token), recoveryHash(g.id, recoveryCode)]);
    nbus.toAll(g.id, 'npat:update', { reason: 'join' });
    return { token, name, recoveryCode, gameId: g.id, playerId: res.insertId };
  });
}

export async function recoverGame(input: { pin: string; name: string; recoveryCode: string; gameCode?: string }) {
  return withTransaction(async (conn) => {
    const [g] = await query<NGameRow>(conn,
      `SELECT * FROM npat_games WHERE pin_hash = ? AND archived_at IS NULL FOR UPDATE`, [npatPinHash(input.pin)]);
    if (!g) throw notFound('No game with that PIN');
    if (input.gameCode && g.code !== input.gameCode.toUpperCase()) throw notFound('No game with that PIN');
    const [p] = await query<NPlayerRow>(conn, 'SELECT * FROM npat_players WHERE game_id = ? AND name_key = ? FOR UPDATE', [g.id, nameKey(input.name)]);
    if (!p || !safeEqual(p.recovery_code_hash, recoveryHash(g.id, input.recoveryCode))) throw notFound('Details did not match');
    const token = randomToken(32);
    await execute(conn, 'UPDATE npat_players SET session_token_hash = ? WHERE id = ?', [sha256(token), p.id]);
    nbus.toAll(g.id, 'npat:update', { reason: 'recover' });
    return { token, name: p.display_name, gameId: g.id, playerId: p.id };
  });
}

export async function startGame(gameId: number, adminId: number) {
  await withTransaction(async (conn) => {
    const g = await loadOwned(conn, gameId, adminId, true);
    if (g.status !== 'LOBBY') throw conflict('STARTED', 'Game already started.');
    const players = await loadPlayers(conn, gameId);
    if (players.length < 2) throw conflict('NEED_PLAYERS', 'Need at least 2 players to start.');
    await execute(conn, `UPDATE npat_games SET status = 'IN_PROGRESS', joining_open = 0, started_at = CURRENT_TIMESTAMP(3) WHERE id = ?`, [gameId]);
  });
  await beginRound(gameId, adminId);
}

async function beginRound(gameId: number, adminId: number) {
  await withTransaction(async (conn) => {
    const g = await loadOwned(conn, gameId, adminId, true);
    if (g.status !== 'IN_PROGRESS') throw conflict('NOT_RUNNING', 'Game is not running.');
    if (g.phase === 'ANSWERING') throw conflict('ROUND_OPEN', 'A round is already open.');
    if (g.current_round >= g.total_rounds) throw conflict('DONE', 'All rounds are finished.');
    const next = g.current_round + 1;
    const letter = pickLetter(g.used_letters);
    const ends = new Date(Date.now() + g.round_seconds * 1000);
    await execute(conn,
      `INSERT INTO npat_rounds (game_id, round_number, letter, ends_at) VALUES (?, ?, ?, ?)`,
      [gameId, next, letter, ends]);
    await execute(conn,
      `UPDATE npat_games SET current_round = ?, phase = 'ANSWERING', current_letter = ?, round_ends_at = ?, next_round_at = NULL, used_letters = CONCAT(used_letters, ?) WHERE id = ?`,
      [next, letter, ends, letter, gameId]);
  });
  nbus.toAll(gameId, 'npat:update', { reason: 'round' });
}

export async function startNextRound(gameId: number, adminId: number) {
  await maybeAdvanceRound(gameId);
  const g = await loadOwned(getPool(), gameId, adminId);
  if (g.current_round >= g.total_rounds && g.phase === 'ENDED') throw conflict('DONE', 'Game already ended.');
  if (g.current_round >= g.total_rounds) {
    await endGame(gameId, adminId);
    return;
  }
  if (g.phase !== 'REVEAL') throw conflict('NOT_REVEAL', 'Finish checking answers first.');
  await beginRound(gameId, adminId);
}

export async function endGame(gameId: number, adminId: number) {
  await maybeAdvanceRound(gameId);
  await withTransaction(async (conn) => {
    await loadOwned(conn, gameId, adminId, true);
    await execute(conn, `UPDATE npat_games SET status = 'ENDED', phase = 'ENDED', completed_at = CURRENT_TIMESTAMP(3), joining_open = 0, round_ends_at = NULL, next_round_at = NULL WHERE id = ?`, [gameId]);
  });
  nbus.toAll(gameId, 'npat:update', { reason: 'ended' });
}

/** Keep the same players seated; wipe rounds/scores and reopen the lobby. */
export async function playAgain(gameId: number, adminId: number) {
  await withTransaction(async (conn) => {
    const g = await loadOwned(conn, gameId, adminId, true);
    if (g.status !== 'ENDED') throw conflict('NOT_ENDED', 'Finish the game before playing again.');
    const players = await loadPlayers(conn, gameId);
    if (players.length < 2) throw conflict('NEED_PLAYERS', 'Need at least 2 players to play again.');
    await execute(conn, 'DELETE FROM npat_rounds WHERE game_id = ?', [gameId]);
    await execute(conn, 'UPDATE npat_players SET score = 0 WHERE game_id = ?', [gameId]);
    await execute(conn,
      `UPDATE npat_games SET status = 'LOBBY', phase = 'LOBBY', joining_open = 1,
         current_round = 0, current_letter = NULL, round_ends_at = NULL, next_round_at = NULL, used_letters = '',
         started_at = NULL, completed_at = NULL WHERE id = ?`,
      [gameId]);
  });
  nbus.toAll(gameId, 'npat:update', { reason: 'play-again' });
}

/** Host joins their own lobby as a regular player (cookie set by routes). */
export async function joinHostAsPlayer(gameId: number, adminId: number, preferredName: string) {
  const nameIn = normaliseName(preferredName) || 'Host';
  return withTransaction(async (conn) => {
    const g = await loadOwned(conn, gameId, adminId, true);
    if (g.status !== 'LOBBY') throw conflict('STARTED', 'You can only join while the lobby is open.');
    if (!g.joining_open) throw conflict('JOIN_CLOSED', 'Joining is closed for this game.');
    const [{ n }] = await query<{ n: number }>(conn, 'SELECT COUNT(*) AS n FROM npat_players WHERE game_id = ?', [g.id]);
    if (Number(n) >= g.max_players) throw conflict('GAME_FULL', 'This game is full.');

    let name = nameIn;
    let i = 2;
    while (true) {
      const [dupe] = await query(conn, 'SELECT id FROM npat_players WHERE game_id = ? AND name_key = ?', [g.id, nameKey(name)]);
      if (!dupe) break;
      name = `${nameIn} ${i++}`;
    }
    const token = randomToken(32);
    const recoveryCode = randomDigits(4);
    const res = await execute(conn,
      `INSERT INTO npat_players (game_id, display_name, name_key, session_token_hash, recovery_code_hash, is_host_player)
       VALUES (?, ?, ?, ?, ?, 1)`,
      [g.id, name, nameKey(name), sha256(token), recoveryHash(g.id, recoveryCode)]);
    nbus.toAll(g.id, 'npat:update', { reason: 'join' });
    return { token, name, recoveryCode, gameId: g.id, playerId: res.insertId };
  });
}

function fieldsOf(answers: RawAnswers) {
  return CATEGORIES.map((k) => trimAnswer(answers[k] ?? ''));
}

async function upsertAnswers(conn: Db, roundId: number, playerId: number, answers: RawAnswers, submitted: boolean) {
  const fields = fieldsOf(answers);
  const [existing] = await query<{ id: number; submitted: number }>(conn,
    'SELECT id, submitted FROM npat_answers WHERE round_id = ? AND player_id = ?', [roundId, playerId]);
  if (existing) {
    if (existing.submitted) throw conflict('ALREADY_SUBMITTED', 'You already submitted for this round.');
    await execute(conn,
      `UPDATE npat_answers SET name_ans=?, place_ans=?, animal_ans=?, thing_ans=?, submitted=?, submitted_at=CURRENT_TIMESTAMP(3) WHERE id=?`,
      [...fields, submitted ? 1 : 0, existing.id]);
  } else {
    await execute(conn,
      `INSERT INTO npat_answers (round_id, player_id, name_ans, place_ans, animal_ans, thing_ans, submitted)
       VALUES (?,?,?,?,?,?,?)`,
      [roundId, playerId, ...fields, submitted ? 1 : 0]);
  }
}

/** Autosave whatever the player has typed (does not freeze the round). */
export async function saveDraft(player: NPlayerRow, answers: RawAnswers) {
  await maybeAdvanceRound(player.game_id);
  await withTransaction(async (conn) => {
    const g = await loadGame(conn, player.game_id, true);
    if (g.phase !== 'ANSWERING' || !g.current_letter) throw conflict('NOT_ANSWERING', 'No open round.');
    if (g.round_ends_at && new Date(g.round_ends_at).getTime() <= Date.now()) {
      throw conflict('TIME_UP', 'Time is up for this round.');
    }
    const round = await loadRound(conn, g.id, g.current_round);
    if (!round || round.scored_at) throw conflict('NOT_ANSWERING', 'No open round.');
    await upsertAnswers(conn, round.id, player.id, answers, false);
  });
}

/** Final submit with all four filled — freezes the round for everyone. */
export async function submitAnswers(player: NPlayerRow, answers: RawAnswers) {
  await maybeAdvanceRound(player.game_id);
  const trimmed: RawAnswers = {
    name: trimAnswer(answers.name ?? ''),
    place: trimAnswer(answers.place ?? ''),
    animal: trimAnswer(answers.animal ?? ''),
    thing: trimAnswer(answers.thing ?? ''),
  };
  if (!allFourFilled(trimmed)) throw badRequest('INCOMPLETE', 'Fill all four answers before submitting.');

  let freeze = false;
  await withTransaction(async (conn) => {
    const g = await loadGame(conn, player.game_id, true);
    if (g.phase !== 'ANSWERING' || !g.current_letter) throw conflict('NOT_ANSWERING', 'No open round to answer.');
    if (g.round_ends_at && new Date(g.round_ends_at).getTime() <= Date.now()) {
      throw conflict('TIME_UP', 'Time is up for this round.');
    }
    const round = await loadRound(conn, g.id, g.current_round);
    if (!round || round.scored_at) throw conflict('NOT_ANSWERING', 'No open round to answer.');
    await upsertAnswers(conn, round.id, player.id, trimmed, true);
    freeze = true;
  });
  nbus.toAll(player.game_id, 'npat:update', { reason: 'submit' });
  if (freeze) await freezeToReview(player.game_id);
}

/** Move ANSWERING → REVIEW: keep every draft as written; assign circular reviewers. */
async function freezeToReview(gameId: number) {
  let did = false;
  await withTransaction(async (conn) => {
    const g = await loadGame(conn, gameId, true);
    if (g.phase !== 'ANSWERING' || !g.current_letter) return;
    const round = await loadRound(conn, gameId, g.current_round);
    if (!round || round.scored_at) return;
    const players = await loadPlayers(conn, gameId);
    if (players.length < 2) return;
    const answers = await loadAnswers(conn, round.id);
    const byPlayer = new Map(answers.map((a) => [a.player_id, a]));

    for (let i = 0; i < players.length; i++) {
      const p = players[i]!;
      const rev = players[reviewerIndex(i, players.length)]!;
      const existing = byPlayer.get(p.id);
      if (existing) {
        await execute(conn, 'UPDATE npat_answers SET reviewer_id = ? WHERE id = ?', [rev.id, existing.id]);
      } else {
        // No draft typed — keep empty strings (not invented answers).
        await execute(conn,
          `INSERT INTO npat_answers (round_id, player_id, name_ans, place_ans, animal_ans, thing_ans, submitted, reviewer_id)
           VALUES (?,?, '','','','', 0, ?)`,
          [round.id, p.id, rev.id]);
      }
    }
    await execute(conn,
      `UPDATE npat_games SET phase = 'REVIEW', round_ends_at = NULL WHERE id = ?`, [gameId]);
    did = true;
  });
  if (did) nbus.toAll(gameId, 'npat:update', { reason: 'review' });
}

export async function submitReview(player: NPlayerRow, verdict: {
  nameOk: boolean; placeOk: boolean; animalOk: boolean; thingOk: boolean;
  nameSame?: boolean; placeSame?: boolean; animalSame?: boolean; thingSame?: boolean;
}) {
  await maybeAdvanceRound(player.game_id);
  await withTransaction(async (conn) => {
    const g = await loadGame(conn, player.game_id, true);
    if (g.phase !== 'REVIEW' || !g.current_letter) throw conflict('NOT_REVIEW', 'No answers to check right now.');
    const round = await loadRound(conn, g.id, g.current_round);
    if (!round || round.scored_at) throw conflict('NOT_REVIEW', 'This round is already scored.');
    const [sheet] = await query<NAnswerRow>(conn,
      'SELECT * FROM npat_answers WHERE round_id = ? AND reviewer_id = ? FOR UPDATE', [round.id, player.id]);
    if (!sheet) throw conflict('NO_SHEET', 'Nothing assigned to you to check.');
    if (sheet.reviewed_at) throw conflict('ALREADY_REVIEWED', 'You already checked this sheet.');
    const nameSame = !!verdict.nameSame;
    const placeSame = !!verdict.placeSame;
    const animalSame = !!verdict.animalSame;
    const thingSame = !!verdict.thingSame;
    await execute(conn,
      `UPDATE npat_answers SET
         name_ok=?, place_ok=?, animal_ok=?, thing_ok=?,
         name_same=?, place_same=?, animal_same=?, thing_same=?,
         reviewed_at=CURRENT_TIMESTAMP(3) WHERE id=?`,
      [
        (verdict.nameOk || nameSame) ? 1 : 0,
        (verdict.placeOk || placeSame) ? 1 : 0,
        (verdict.animalOk || animalSame) ? 1 : 0,
        (verdict.thingOk || thingSame) ? 1 : 0,
        nameSame ? 1 : 0, placeSame ? 1 : 0, animalSame ? 1 : 0, thingSame ? 1 : 0,
        sheet.id,
      ]);
  });
  nbus.toAll(player.game_id, 'npat:update', { reason: 'peer-review' });
  await maybeFinalizeReviews(player.game_id);
}

async function finalizeReviews(conn: Db, gameId: number, g: NGameRow, round: { id: number }, players: NPlayerRow[], answers: NAnswerRow[]) {
  const letter = g.current_letter!;
  // Score in join order so unique/shared counts match the player list.
  const byId = new Map(answers.map((a) => [a.player_id, a]));
  const ordered = players.map((p) => byId.get(p.id)).filter(Boolean) as NAnswerRow[];
  const sheets = ordered.map((a) => {
    const rev = a.reviewer_id != null ? byId.get(a.reviewer_id) : null;
    return {
      answers: { name: a.name_ans, place: a.place_ans, animal: a.animal_ans, thing: a.thing_ans },
      oks: {
        name: a.name_ok == null ? null : !!a.name_ok,
        place: a.place_ok == null ? null : !!a.place_ok,
        animal: a.animal_ok == null ? null : !!a.animal_ok,
        thing: a.thing_ok == null ? null : !!a.thing_ok,
      },
      sames: {
        name: !!a.name_same, place: !!a.place_same,
        animal: !!a.animal_same, thing: !!a.thing_same,
      },
      reviewerAnswers: rev ? {
        name: rev.name_ans, place: rev.place_ans, animal: rev.animal_ans, thing: rev.thing_ans,
      } : null,
    };
  });
  const allPts = scoreRoundWithPeers(sheets, letter);
  for (let i = 0; i < ordered.length; i++) {
    const a = ordered[i]!;
    const pts = allPts[i]!;
    await execute(conn,
      `UPDATE npat_answers SET name_pts=?, place_pts=?, animal_pts=?, thing_pts=? WHERE id=?`,
      [pts.name, pts.place, pts.animal, pts.thing, a.id]);
    await execute(conn, 'UPDATE npat_players SET score = score + ? WHERE id = ?', [totalPoints(pts), a.player_id]);
  }
  await execute(conn, 'UPDATE npat_rounds SET scored_at = CURRENT_TIMESTAMP(3) WHERE id = ?', [round.id]);
  const done = g.current_round >= g.total_rounds;
  if (done) {
    await execute(conn,
      `UPDATE npat_games SET phase = 'ENDED', status = 'ENDED', completed_at = CURRENT_TIMESTAMP(3), next_round_at = NULL WHERE id = ?`,
      [gameId]);
  } else {
    const nextAt = g.auto_next_round
      ? new Date(Date.now() + AUTO_NEXT_TOTAL_SEC * 1000)
      : null;
    await execute(conn,
      `UPDATE npat_games SET phase = 'REVEAL', next_round_at = ? WHERE id = ?`,
      [nextAt, gameId]);
  }
}

async function maybeFinalizeReviews(gameId: number) {
  let done = false;
  await withTransaction(async (conn) => {
    const g = await loadGame(conn, gameId, true);
    if (g.phase !== 'REVIEW') return;
    const round = await loadRound(conn, gameId, g.current_round);
    if (!round || round.scored_at) return;
    const players = await loadPlayers(conn, gameId);
    const answers = await loadAnswers(conn, round.id);
    if (answers.length < players.length) return;
    if (answers.some((a) => !a.reviewed_at)) return;
    await finalizeReviews(conn, gameId, g, round, players, answers);
    done = true;
  });
  if (done) nbus.toAll(gameId, 'npat:update', { reason: 'reveal' });
}

/** Timer freeze, finish reviews, or auto-start the next round. Safe to call often from views. */
export async function maybeAdvanceRound(gameId: number) {
  let freeze = false;
  await withTransaction(async (conn) => {
    const g = await loadGame(conn, gameId, true);
    if (g.phase !== 'ANSWERING') return;
    const round = await loadRound(conn, gameId, g.current_round);
    if (!round || round.scored_at) return;
    if (new Date(round.ends_at).getTime() > Date.now()) return;
    freeze = true;
  });
  if (freeze) await freezeToReview(gameId);
  await maybeFinalizeReviews(gameId);
  await ensureAutoNextScheduled(gameId);
  await maybeAutoNextRound(gameId);
}

/**
 * If auto-start is on during REVEAL but no countdown is pending (cancelled, failed start,
 * or reveal written by older code), schedule a fresh 3s+5s window.
 */
async function ensureAutoNextScheduled(gameId: number) {
  let scheduled = false;
  await withTransaction(async (conn) => {
    const g = await loadGame(conn, gameId, true);
    if (g.phase !== 'REVEAL' || !g.auto_next_round || g.next_round_at) return;
    if (g.current_round >= g.total_rounds) return;
    await execute(conn, 'UPDATE npat_games SET next_round_at = ? WHERE id = ?',
      [new Date(Date.now() + AUTO_NEXT_TOTAL_SEC * 1000), gameId]);
    scheduled = true;
  });
  if (scheduled) nbus.toAll(gameId, 'npat:update', { reason: 'auto-next-scheduled' });
}

async function maybeAutoNextRound(gameId: number) {
  let adminId: number | null = null;
  await withTransaction(async (conn) => {
    const g = await loadGame(conn, gameId, true);
    if (g.phase !== 'REVEAL' || !g.next_round_at) return;
    if (new Date(g.next_round_at).getTime() > Date.now()) return;
    // Do not clear next_round_at here — beginRound clears it. Clearing first left games
    // stuck on REVEAL with auto-start on and no countdown when beginRound failed.
    adminId = g.created_by;
  });
  if (adminId != null) {
    try {
      await beginRound(gameId, adminId);
    } catch {
      /* race / already advanced — ignore */
    }
  }
}

function pinOf(g: NGameRow) {
  try { return decrypt(g.pin_encrypted); } catch { return null; }
}

function okBool(v: number | null): boolean | null {
  if (v == null) return null;
  return !!v;
}

export async function hostView(gameId: number, adminId: number, base: string) {
  await maybeAdvanceRound(gameId);
  const db = getPool();
  const g = await loadOwned(db, gameId, adminId);
  const players = await loadPlayers(db, gameId);
  const round = g.current_round ? await loadRound(db, gameId, g.current_round) : null;
  const answers = round ? await loadAnswers(db, round.id) : [];
  const pin = pinOf(g);
  const root = base.replace(/\/$/, '');
  const joinUrl = pin
    ? `${root}/npat/join?game=${encodeURIComponent(g.code)}&pin=${encodeURIComponent(pin)}`
    : `${root}/npat/join?game=${encodeURIComponent(g.code)}`;
  return {
    game: publicGame(g),
    pin,
    joinUrl,
    players: players.map((p) => {
      const a = answers.find((x) => x.player_id === p.id);
      return {
        id: p.id, name: p.display_name, score: p.score,
        submitted: g.phase === 'ANSWERING' ? !!a?.submitted : undefined,
        reviewed: g.phase === 'REVIEW' ? !!a?.reviewed_at : undefined,
      };
    }),
    reviewProgress: g.phase === 'REVIEW'
      ? { done: answers.filter((a) => a.reviewed_at).length, total: players.length }
      : null,
    reveal: g.phase === 'REVEAL' || g.phase === 'ENDED' ? buildReveal(players, answers, g) : null,
    serverNow: Date.now(),
  };
}

export async function playerView(player: NPlayerRow) {
  await maybeAdvanceRound(player.game_id);
  const db = getPool();
  const g = await loadGame(db, player.game_id);
  const players = await loadPlayers(db, player.game_id);
  const me = players.find((p) => p.id === player.id)!;
  const meIdx = players.findIndex((p) => p.id === player.id);
  const round = g.current_round ? await loadRound(db, g.id, g.current_round) : null;
  const answers = round ? await loadAnswers(db, round.id) : [];
  const mine = answers.find((a) => a.player_id === player.id) ?? null;
  const toReview = g.phase === 'REVIEW'
    ? answers.find((a) => a.reviewer_id === player.id) ?? null
    : null;
  const author = toReview ? players.find((p) => p.id === toReview.player_id) : null;

  return {
    game: publicGame(g),
    me: { id: me.id, name: me.display_name, score: me.score },
    players: players.map((p) => ({ id: p.id, name: p.display_name, score: p.score })),
    myAnswers: mine ? {
      name: mine.name_ans, place: mine.place_ans, animal: mine.animal_ans, thing: mine.thing_ans,
      submitted: !!mine.submitted,
      points: (g.phase === 'REVEAL' || g.phase === 'ENDED') ? {
        name: mine.name_pts, place: mine.place_pts, animal: mine.animal_pts, thing: mine.thing_pts,
      } : undefined,
    } : null,
    review: toReview && author ? {
      authorName: author.display_name,
      authorId: author.id,
      answers: {
        name: toReview.name_ans, place: toReview.place_ans,
        animal: toReview.animal_ans, thing: toReview.thing_ans,
      },
      myAnswers: mine ? {
        name: mine.name_ans, place: mine.place_ans, animal: mine.animal_ans, thing: mine.thing_ans,
      } : { name: '', place: '', animal: '', thing: '' },
      done: !!toReview.reviewed_at,
      oks: toReview.reviewed_at ? {
        name: okBool(toReview.name_ok), place: okBool(toReview.place_ok),
        animal: okBool(toReview.animal_ok), thing: okBool(toReview.thing_ok),
      } : null,
      sames: toReview.reviewed_at ? {
        name: !!toReview.name_same, place: !!toReview.place_same,
        animal: !!toReview.animal_same, thing: !!toReview.thing_same,
      } : null,
    } : null,
    reviewingFor: meIdx >= 0 && players.length
      ? players[authorIndexForReviewer(meIdx, players.length)]?.display_name ?? null
      : null,
    reveal: g.phase === 'REVEAL' || g.phase === 'ENDED' ? buildReveal(players, answers, g) : null,
    submittedCount: g.phase === 'ANSWERING' ? answers.filter((a) => a.submitted).length : undefined,
    reviewCount: g.phase === 'REVIEW' ? answers.filter((a) => a.reviewed_at).length : undefined,
    playerCount: players.length,
    isHostPlayer: !!me.is_host_player,
    serverNow: Date.now(),
  };
}

function publicGame(g: NGameRow) {
  return {
    id: g.id, code: g.code, title: g.title, status: g.status, phase: g.phase,
    joiningOpen: !!g.joining_open, maxPlayers: g.max_players, roundSeconds: g.round_seconds,
    totalRounds: g.total_rounds, currentRound: g.current_round, letter: g.current_letter,
    roundEndsAt: g.round_ends_at ? new Date(g.round_ends_at).toISOString() : null,
    autoNextRound: !!g.auto_next_round,
    nextRoundAt: g.next_round_at ? new Date(g.next_round_at).toISOString() : null,
    autoNextCountdownSec: AUTO_NEXT_COUNTDOWN_SEC,
  };
}

function buildReveal(players: NPlayerRow[], answers: NAnswerRow[], g: NGameRow) {
  const byP = new Map(answers.map((a) => [a.player_id, a]));
  return {
    letter: g.current_letter,
    round: g.current_round,
    rows: players.map((p) => {
      const a = byP.get(p.id);
      const reviewer = a?.reviewer_id ? players.find((x) => x.id === a.reviewer_id) : null;
      return {
        playerId: p.id, name: p.display_name, score: p.score,
        checkedBy: reviewer?.display_name ?? null,
        answers: a ? {
          name: a.name_ans, place: a.place_ans, animal: a.animal_ans, thing: a.thing_ans,
        } : { name: '', place: '', animal: '', thing: '' },
        oks: a ? {
          name: okBool(a.name_ok), place: okBool(a.place_ok),
          animal: okBool(a.animal_ok), thing: okBool(a.thing_ok),
        } : null,
        points: a ? {
          name: a.name_pts, place: a.place_pts, animal: a.animal_pts, thing: a.thing_pts,
          total: a.name_pts + a.place_pts + a.animal_pts + a.thing_pts,
        } : { name: 0, place: 0, animal: 0, thing: 0, total: 0 },
      };
    }).sort((a, b) => b.score - a.score || a.name.localeCompare(b.name)),
    categories: [...CATEGORIES],
  };
}

export async function joinInfo(code: string) {
  const [g] = await query<NGameRow>(getPool(),
    `SELECT * FROM npat_games WHERE code = ? AND archived_at IS NULL`, [code.toUpperCase()]);
  if (!g) throw notFound('Game not found');
  return { title: g.title, status: g.status, joiningOpen: !!g.joining_open };
}
