import { randomInt, randomUUID } from 'node:crypto';
import type { PoolConnection } from 'mysql2/promise';
import { query, execute, withTransaction } from '../db/pool.js';
import { audit } from '../lib/audit.js';
import { AppError, badRequest, conflict, notFound } from '../lib/errors.js';
import { PATTERNS, verifyPattern, type Grid, type PatternCode } from '../game/engine.js';
import { bus } from '../realtime/bus.js';
import { loadGame, loadOwnedGame, type PatternRow } from './games.js';
import { claimMessage, type PlayerRow } from './players.js';

async function lockPattern(conn: PoolConnection, gameId: number, code: PatternCode) {
  const [p] = await query<PatternRow>(conn, 'SELECT * FROM winning_patterns WHERE game_id = ? AND code = ? FOR UPDATE', [gameId, code]);
  return p;
}

/** Claims this close together count as the same moment. */
export const CLAIM_GRACE_SECONDS = 5;

async function winnerCount(conn: PoolConnection, patternId: number): Promise<number> {
  const [r] = await query<{ n: number }>(conn, 'SELECT COUNT(*) AS n FROM game_winners WHERE pattern_id = ?', [patternId]);
  return Number(r?.n ?? 0);
}

function alreadyWonMessage(pattern: PatternRow) {
  const max = Number(pattern.max_winners ?? 1);
  return max <= 1
    ? `${pattern.name} has already been won.`
    : `${pattern.name} already has its ${max} winners.`;
}

/**
 * A player may claim any prize at any time, whether or not their ticket is really complete.
 * Every claim goes to the host for review; the server stores its own check against the
 * OFFICIAL called numbers as a hint (marks on the ticket are never proof). If the host rejects a
 * claim as wrong, that player can never claim the same prize again in this game. Claims on the
 * same pattern are serialised with a row lock (SELECT ... FOR UPDATE).
 */
export async function submitClaim(player: PlayerRow, code: PatternCode, ip: string | null) {
  const out = await withTransaction(async (conn) => {
    // Take the pattern lock FIRST so every read below sees the latest committed state.
    const pattern = await lockPattern(conn, player.game_id, code);
    const g = await loadGame(conn, player.game_id);
    if (g.status === 'LOBBY') throw conflict('NOT_STARTED', 'The game has not started yet');
    if (g.status === 'COMPLETED' || g.status === 'CANCELLED') throw conflict('GAME_OVER', 'This game has finished — no more claims');
    if (!pattern || !pattern.enabled) throw badRequest('PATTERN_DISABLED', 'That pattern is not part of this game');

    const [existing] = await query<{ id: number; status: string }>(conn,
      `SELECT id, status FROM win_claims WHERE player_id = ? AND pattern_id = ? AND status IN ('PENDING','CONFIRMED','REJECTED') ORDER BY FIELD(status,'CONFIRMED','PENDING','REJECTED') LIMIT 1 FOR SHARE`,
      [player.id, pattern.id]);
    if (existing?.status === 'CONFIRMED') throw conflict('DUPLICATE_CLAIM', `You have already won ${PATTERNS[code].name}`);
    if (existing?.status === 'PENDING') throw conflict('DUPLICATE_CLAIM', `Your ${PATTERNS[code].name} claim is already waiting for the host`);
    if (existing?.status === 'REJECTED') throw conflict('CLAIM_LOCKED', `Your earlier ${PATTERNS[code].name} claim was wrong, so you can't claim it again.`);

    if (await winnerCount(conn, pattern.id) >= Number(pattern.max_winners ?? 1)) throw conflict('ALREADY_WON', alreadyWonMessage(pattern));
    // Someone else already claimed this prize and the host is still checking it: the button is locked for everyone else.
    // Only claims the server check found CORRECT lock the prize: a wrong claim (already flagged WRONG for the host)
    // must not freeze the prize for genuine winners. The claimant is still not told the verdict until the host decides.
    // Claims that land within a few seconds of the first one are treated as simultaneous (network lag), so ties can still be drawn.
    const [busy] = await query<{ n: number }>(conn,
      `SELECT COUNT(*) AS n FROM win_claims WHERE pattern_id = ? AND status = 'PENDING' AND player_id <> ? AND JSON_EXTRACT(result_detail, '$.valid') = TRUE AND created_at < (NOW(3) - INTERVAL ${CLAIM_GRACE_SECONDS} SECOND)`,
      [pattern.id, player.id]);
    if (Number(busy?.n ?? 0) > 0) throw conflict('CLAIM_IN_REVIEW', `Someone has already claimed ${pattern.name}. The host is checking it now.`);
    if (g.unique_winners) {
      const [mine] = await query<{ id: number }>(conn, 'SELECT id FROM game_winners WHERE game_id = ? AND player_id = ? LIMIT 1', [g.id, player.id]);
      if (mine) throw conflict('NOT_UNIQUE', 'Each player can win only one prize in this game, and you already have one.');
    }

    // Snapshot the official state at the moment of the claim.
    const [{ calls }] = await query<{ calls: number }>(conn, 'SELECT calls_made AS calls FROM games WHERE id = ?', [g.id]);
    const called = (await query<{ number: number; sequence_no: number }>(conn, 'SELECT number, sequence_no FROM called_numbers WHERE game_id = ? ORDER BY sequence_no', [g.id]));
    const calledSet = new Set(called.map((c) => c.number));
    const last = called.at(-1)?.number ?? null;
    const [t] = await query<{ grid: Grid | string }>(conn, 'SELECT grid FROM tickets WHERE player_id = ?', [player.id]);
    const grid: Grid = typeof t.grid === 'string' ? JSON.parse(t.grid) : t.grid;
    const v = verifyPattern(code, grid, calledSet);

    const res = await execute(conn,
      `INSERT INTO win_claims (game_id, player_id, pattern_id, status, calls_at_claim, last_number_at_claim, result_detail, reject_reason)
       VALUES (?, ?, ?, 'PENDING', ?, ?, ?, NULL)`,
      [g.id, player.id, pattern.id, calls, last, JSON.stringify(v)]);
    await audit(conn, { gameId: g.id, actorType: 'PLAYER', playerId: player.id, action: 'CLAIM_SUBMITTED', details: { claimId: res.insertId, pattern: code, serverCheckValid: v.valid, calls }, ip });
    return { gameId: g.id, claim: { id: res.insertId, pattern: code, patternName: PATTERNS[code].name, status: 'PENDING' as const, message: claimMessage('PENDING', null), detail: v } };
  });
  // Everyone sees that someone is calling a prize (not whether the claim is right).
  bus.toPublic(out.gameId, 'claim:announce', { playerName: player.display_name, pattern: code, patternName: PATTERNS[code].name });
  bus.toHost(out.gameId, 'claim:new', { id: out.claim.id, pattern: code, status: out.claim.status, valid: out.claim.detail.valid, playerName: player.display_name });
  // The player is never told whether the server thinks the claim is right; the host decides.
  const { detail: _detail, ...publicClaim } = out.claim;
  bus.toPlayer(player.id, 'claim:result', publicClaim);
  // Hands-free games: resolve after a short grace so near-simultaneous claims can still draw.
  void maybeAutoResolveClaim(out.gameId, out.claim.id).catch((e) => console.error('[auto-claims]', e));
  return publicClaim;
}

/**
 * When auto_claims is on: reject wrong claims, confirm correct ones, and run a random draw on ties.
 * Waits CLAIM_GRACE_SECONDS so two phones that claim on the same ball are treated as a tie.
 */
async function maybeAutoResolveClaim(gameId: number, claimId: number) {
  await new Promise((r) => setTimeout(r, CLAIM_GRACE_SECONDS * 1000));
  const db = (await import('../db/pool.js')).getPool();
  const g = await loadGame(db, gameId);
  if (!g.auto_claims || g.status === 'COMPLETED' || g.status === 'CANCELLED' || g.archived_at) return;
  const [c] = await query<any>(db,
    `SELECT c.id, c.status, c.calls_at_claim, c.player_id, wp.code AS pattern_code,
            JSON_EXTRACT(c.result_detail, '$.valid') AS valid
       FROM win_claims c JOIN winning_patterns wp ON wp.id = c.pattern_id
      WHERE c.id = ? AND c.game_id = ?`, [claimId, gameId]);
  if (!c || c.status !== 'PENDING') return;
  const adminId = g.created_by;
  const valid = c.valid === true || c.valid === 1 || c.valid === 'true' || c.valid === '1';
  if (!valid) {
    await dismissClaim(gameId, claimId, adminId, undefined, null, false);
    return;
  }
  try {
    await confirmClaim(gameId, claimId, adminId, null);
  } catch (e) {
    if (e instanceof AppError && e.code === 'NEEDS_DRAW') {
      try { await drawClaims(gameId, c.pattern_code as PatternCode, adminId, null); } catch (drawErr) {
        console.error('[auto-claims] draw failed', drawErr);
      }
      return;
    }
    // EARLIER_CLAIM / already resolved — another auto-resolve will handle it.
    if (e instanceof AppError && ['EARLIER_CLAIM', 'CLAIM_NOT_PENDING', 'ALREADY_WON', 'CLAIM_INVALID'].includes(e.code)) return;
    throw e;
  }
}

interface ConfirmOpts { viaDraw?: boolean; silent?: boolean }

export async function confirmClaim(gameId: number, claimId: number, adminId: number, ip: string | null) {
  return (await confirmCore(gameId, claimId, adminId, ip, {})).announcement;
}

async function confirmCore(gameId: number, claimId: number, adminId: number, ip: string | null, opts: ConfirmOpts) {
  const out = await withTransaction(async (conn) => {
    const g = await loadOwnedGame(conn, gameId, adminId, true);
    if (g.status !== 'IN_PROGRESS' && g.status !== 'PAUSED') throw conflict('INVALID_STATE', 'Claims can only be confirmed while the game is running');
    const [c] = await query<any>(conn, 'SELECT * FROM win_claims WHERE id = ? AND game_id = ? FOR UPDATE', [claimId, gameId]);
    if (!c) throw notFound('Claim not found');
    if (c.status !== 'PENDING') throw conflict('CLAIM_NOT_PENDING', c.status === 'CONFIRMED' ? 'This winner is already confirmed' : 'This claim is not waiting for review');
    const [pattern] = await query<PatternRow>(conn, 'SELECT * FROM winning_patterns WHERE id = ? FOR UPDATE', [c.pattern_id]);

    // Fairness: an earlier verified claim on the same pattern must be handled first.
    const [earlier] = await query<any>(conn,
      `SELECT id FROM win_claims WHERE pattern_id = ? AND status = 'PENDING' AND JSON_EXTRACT(result_detail, '$.valid') = TRUE AND calls_at_claim < ? LIMIT 1`,
      [pattern.id, c.calls_at_claim]);
    if (earlier) throw conflict('EARLIER_CLAIM', 'Please review the earlier claim for this pattern first');
    const confirmed = await winnerCount(conn, pattern.id);
    if (confirmed >= Number(pattern.max_winners ?? 1)) throw conflict('ALREADY_WON', alreadyWonMessage(pattern));
    if (!opts.viaDraw) {
      // Several correct claims arrived between the same two number calls and there are fewer places left: draw lots.
      const [{ n }] = await query<{ n: number }>(conn,
        `SELECT COUNT(*) AS n FROM win_claims WHERE pattern_id = ? AND status = 'PENDING' AND calls_at_claim = ? AND JSON_EXTRACT(result_detail, '$.valid') = TRUE`,
        [pattern.id, c.calls_at_claim]);
      if (Number(n) > Number(pattern.max_winners ?? 1) - confirmed) {
        throw conflict('NEEDS_DRAW', `${Number(n)} players claimed ${pattern.name} at the same time and there ${Number(pattern.max_winners ?? 1) - confirmed === 1 ? 'is only 1 place' : 'are fewer places'} left. Use the random draw.`);
      }
    }
    if (g.unique_winners) {
      const [mine] = await query<{ id: number }>(conn, 'SELECT id FROM game_winners WHERE game_id = ? AND player_id = ? LIMIT 1', [gameId, c.player_id]);
      if (mine) throw conflict('NOT_UNIQUE', 'This player has already won another prize');
    }

    // Re-verify against the official called numbers at claim time.
    const called = new Set((await query<{ number: number }>(conn, 'SELECT number FROM called_numbers WHERE game_id = ? AND sequence_no <= ?', [gameId, c.calls_at_claim])).map((r) => r.number));
    const [t] = await query<{ grid: Grid | string }>(conn, 'SELECT grid FROM tickets WHERE player_id = ?', [c.player_id]);
    const grid: Grid = typeof t.grid === 'string' ? JSON.parse(t.grid) : t.grid;
    if (!verifyPattern(pattern.code, grid, called).valid) throw conflict('CLAIM_INVALID', 'The numbers called at the time of this claim do not complete the prize. Reject it as a wrong claim.');

    await execute(conn,
      `INSERT INTO game_winners (game_id, pattern_id, player_id, claim_id, winning_number, calls_at_win, confirmed_by, announced_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP(3))`,
      [gameId, pattern.id, c.player_id, c.id, c.last_number_at_claim, c.calls_at_claim, adminId]);
    await execute(conn, `UPDATE win_claims SET status = 'CONFIRMED', reviewed_by = ?, reviewed_at = CURRENT_TIMESTAMP(3) WHERE id = ?`, [adminId, c.id]);
    await execute(conn, 'UPDATE winning_patterns SET first_won_at = COALESCE(first_won_at, CURRENT_TIMESTAMP(3)) WHERE id = ?', [pattern.id]);
    const dismissed: { id: number; player_id: number; message: string }[] = [];
    const after = await winnerCount(conn, pattern.id);
    if (after >= Number(pattern.max_winners ?? 1)) {
      const extras = await query<{ id: number; player_id: number }>(conn,
        `SELECT id, player_id FROM win_claims WHERE pattern_id = ? AND status = 'PENDING' FOR UPDATE`, [pattern.id]);
      const msg = alreadyWonMessage(pattern);
      for (const row of extras) {
        await execute(conn, `UPDATE win_claims SET status = 'DISMISSED', reject_reason = ?, reviewed_by = ?, reviewed_at = CURRENT_TIMESTAMP(3) WHERE id = ?`,
          [msg, adminId, row.id]);
        dismissed.push({ ...row, message: msg });
      }
    }
    if (g.unique_winners) {
      const others = await query<{ id: number; player_id: number; code: PatternCode }>(conn,
        `SELECT c.id, c.player_id, wp.code FROM win_claims c JOIN winning_patterns wp ON wp.id = c.pattern_id
          WHERE c.game_id = ? AND c.player_id = ? AND c.status = 'PENDING' FOR UPDATE`, [gameId, c.player_id]);
      const msg = 'Each player can win only one prize in this game.';
      for (const row of others) {
        await execute(conn, `UPDATE win_claims SET status = 'DISMISSED', reject_reason = ?, reviewed_by = ?, reviewed_at = CURRENT_TIMESTAMP(3) WHERE id = ?`,
          [msg, adminId, row.id]);
        dismissed.push({ id: row.id, player_id: row.player_id, message: msg });
      }
    }
    const [p] = await query<{ display_name: string }>(conn, 'SELECT display_name FROM players WHERE id = ?', [c.player_id]);
    await audit(conn, { gameId, actorType: 'ADMIN', adminId, action: 'WINNER_CONFIRMED', details: { claimId: c.id, playerId: c.player_id, pattern: pattern.code }, ip });
    return { playerId: c.player_id as number, playerName: p.display_name, pattern: pattern.code, patternName: PATTERNS[pattern.code].name, dismissed };
  });
  const announcement = { playerName: out.playerName, pattern: out.pattern, patternName: out.patternName };
  if (!opts.silent) {
    bus.toGame(gameId, 'winner:announced', announcement);
    bus.toPlayer(out.playerId, 'claim:result', { id: claimId, pattern: out.pattern, patternName: out.patternName, status: 'CONFIRMED', message: claimMessage('CONFIRMED', null) });
    for (const l of out.dismissed) bus.toPlayer(l.player_id, 'claim:result', { id: l.id, pattern: out.pattern, status: 'DISMISSED', message: l.message });
  }
  bus.toHost(gameId, 'claim:updated', { id: claimId });
  return { announcement, out };
}

/**
 * Random draw: when more correct claims arrived at the same moment (between the same two number calls)
 * than there are places left, the server picks the winners fairly at random (crypto RNG), confirms them,
 * and broadcasts the draw so every screen can play the animation and reveal the result together.
 */
export async function drawClaims(gameId: number, code: PatternCode, adminId: number, ip: string | null) {
  const plan = await withTransaction(async (conn) => {
    const g = await loadOwnedGame(conn, gameId, adminId, true);
    if (g.status !== 'IN_PROGRESS' && g.status !== 'PAUSED') throw conflict('INVALID_STATE', 'The draw can only be run while the game is running');
    const pattern = await lockPattern(conn, gameId, code);
    if (!pattern) throw notFound('Pattern not found');
    const places = Number(pattern.max_winners ?? 1) - await winnerCount(conn, pattern.id);
    if (places <= 0) throw conflict('ALREADY_WON', alreadyWonMessage(pattern));
    const rows = await query<{ id: number; player_id: number; calls_at_claim: number; display_name: string }>(conn,
      `SELECT c.id, c.player_id, c.calls_at_claim, p.display_name FROM win_claims c JOIN players p ON p.id = c.player_id
        WHERE c.pattern_id = ? AND c.status = 'PENDING' AND JSON_EXTRACT(c.result_detail, '$.valid') = TRUE ORDER BY c.calls_at_claim, c.id FOR UPDATE`, [pattern.id]);
    if (!rows.length) throw conflict('NO_DRAW_NEEDED', 'There are no correct claims waiting for this prize');
    const group = rows.filter((r) => r.calls_at_claim === rows[0].calls_at_claim);
    if (group.length <= places) throw conflict('NO_DRAW_NEEDED', 'There is room for everyone who claimed at the same time. Just confirm them.');
    // Fisher–Yates with a cryptographic RNG.
    const pool = [...group];
    for (let i = pool.length - 1; i > 0; i--) { const j = randomInt(i + 1); [pool[i], pool[j]] = [pool[j], pool[i]]; }
    const winners = pool.slice(0, places);
    await audit(conn, { gameId, actorType: 'ADMIN', adminId, action: 'RANDOM_DRAW', details: { pattern: code, candidates: group.map((r) => r.display_name), winners: winners.map((r) => r.display_name), places }, ip });
    return { patternName: PATTERNS[code].name, group, winners };
  });
  const losers = plan.group.filter((r) => !plan.winners.some((w) => w.id === r.id));
  const confirmedInfo = [];
  for (const w of plan.winners) confirmedInfo.push(await confirmCore(gameId, w.id, adminId, ip, { viaDraw: true, silent: true }));
  // Anyone still pending after the places filled up was closed by confirmCore; make sure the losers' phones update quietly.
  const draw = {
    drawId: randomUUID(), pattern: code, patternName: plan.patternName,
    candidates: plan.group.map((r) => r.display_name), winners: plan.winners.map((r) => r.display_name), durationMs: 7000,
  };
  bus.toGame(gameId, 'draw:start', draw);
  bus.toHost(gameId, 'claim:updated', {});
  // After the animation (and reveal) the players learn their result; the state refresh above already shows it in lists.
  setTimeout(() => {
    for (const w of plan.winners) bus.toPlayer(w.player_id, 'claim:result', { id: w.id, pattern: code, patternName: plan.patternName, status: 'CONFIRMED', message: claimMessage('CONFIRMED', null) });
    for (const l of losers) bus.toPlayer(l.player_id, 'claim:result', { id: l.id, pattern: code, patternName: plan.patternName, status: 'DISMISSED', message: `The random draw for ${plan.patternName} did not pick you this time. Better luck with the next prize!` });
  }, draw.durationMs + 9500).unref?.();
  const loserIds = new Set(losers.map((l) => l.id));
  for (const info of confirmedInfo) for (const d of info.out.dismissed) {
    if (!loserIds.has(d.id)) bus.toPlayer(d.player_id, 'claim:result', { id: d.id, pattern: code, status: 'DISMISSED', message: d.message });
  }
  return draw;
}

/** The host judged the claim wrong: it is rejected for good and the player cannot claim that prize again. */
export async function dismissClaim(gameId: number, claimId: number, adminId: number, reason: string | undefined, ip: string | null, announce = false) {
  const out = await withTransaction(async (conn) => {
    await loadOwnedGame(conn, gameId, adminId);
    const [c] = await query<any>(conn, 'SELECT c.*, wp.code AS pattern_code FROM win_claims c JOIN winning_patterns wp ON wp.id = c.pattern_id WHERE c.id = ? AND c.game_id = ? FOR UPDATE', [claimId, gameId]);
    if (!c) throw notFound('Claim not found');
    if (c.status !== 'PENDING') throw conflict('CLAIM_NOT_PENDING', 'This claim is not waiting for review');
    const name = PATTERNS[c.pattern_code as PatternCode].name;
    const msg = reason?.trim() || `Your ${name} claim was checked and it is not correct. You can't claim ${name} again.`;
    await execute(conn, `UPDATE win_claims SET status = 'REJECTED', reject_reason = ?, reviewed_by = ?, reviewed_at = CURRENT_TIMESTAMP(3) WHERE id = ?`, [msg, adminId, claimId]);
    await audit(conn, { gameId, actorType: 'ADMIN', adminId, action: 'CLAIM_REJECTED', details: { claimId, reason: msg }, ip });
    const [pl] = await query<{ display_name: string }>(conn, 'SELECT display_name FROM players WHERE id = ?', [c.player_id]);
    return { playerId: c.player_id as number, playerName: pl.display_name, msg, pattern: c.pattern_code as PatternCode, patternName: name };
  });
  bus.toPlayer(out.playerId, 'claim:result', { id: claimId, pattern: out.pattern, patternName: out.patternName, status: 'REJECTED', message: out.msg });
  // The host chooses whether to tell the whole room that the claim was wrong.
  if (announce) bus.toGame(gameId, 'claim:wrong', { playerName: out.playerName, pattern: out.pattern, patternName: out.patternName });
  else bus.toPublic(gameId, 'game:update', {}); // quietly unlock the prize on every phone
  bus.toHost(gameId, 'claim:updated', { id: claimId });
}

/** Re-broadcasts a confirmed winner to the TV and all players. */
export async function announceWinner(gameId: number, winnerId: number, adminId: number, ip: string | null) {
  const out = await withTransaction(async (conn) => {
    await loadOwnedGame(conn, gameId, adminId);
    const [w] = await query<any>(conn,
      `SELECT w.id, p.display_name, wp.code FROM game_winners w JOIN players p ON p.id = w.player_id
         JOIN winning_patterns wp ON wp.id = w.pattern_id WHERE w.id = ? AND w.game_id = ?`, [winnerId, gameId]);
    if (!w) throw notFound('Winner not found');
    await execute(conn, 'UPDATE game_winners SET announced_at = CURRENT_TIMESTAMP(3) WHERE id = ?', [winnerId]);
    await audit(conn, { gameId, actorType: 'ADMIN', adminId, action: 'WINNER_ANNOUNCED', details: { winnerId }, ip });
    return { playerName: w.display_name as string, pattern: w.code as PatternCode, patternName: PATTERNS[w.code as PatternCode].name };
  });
  bus.toGame(gameId, 'winner:announced', out);
  return out;
}
