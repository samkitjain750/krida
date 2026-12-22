/**
 * Server-side Bingo auto-caller. When a game has auto_call on and is IN_PROGRESS,
 * numbers are drawn on a timer. Pause / resume / complete stop or restart the timer.
 * Single-process only (one API instance).
 */
import { getPool, query } from '../db/pool.js';
import { AppError } from '../lib/errors.js';
import * as games from './games.js';

const timers = new Map<number, NodeJS.Timeout>();
const DEFAULT_SECONDS = 6;
const ALLOWED = new Set([4, 6, 8, 12]);

export function normalizeAutoCallSeconds(n: unknown): number {
  const v = Number(n);
  return ALLOWED.has(v) ? v : DEFAULT_SECONDS;
}

function clear(gameId: number) {
  const t = timers.get(gameId);
  if (t) clearTimeout(t);
  timers.delete(gameId);
}

async function pendingValidClaims(gameId: number): Promise<number> {
  const [r] = await query<{ n: number }>(getPool(),
    `SELECT COUNT(*) AS n FROM win_claims
      WHERE game_id = ? AND status = 'PENDING' AND JSON_EXTRACT(result_detail, '$.valid') = TRUE`, [gameId]);
  return Number(r?.n ?? 0);
}

async function tick(gameId: number) {
  timers.delete(gameId);
  try {
    const g = await games.loadGame(getPool(), gameId);
    if (!g.auto_call || g.status !== 'IN_PROGRESS' || g.calls_made >= 75 || g.archived_at) return;

    // Hold the next ball while a correct claim waits for review (manual mode).
    if (!g.auto_claims && (await pendingValidClaims(gameId)) > 0) {
      schedule(gameId, 2);
      return;
    }

    try {
      await games.callNext(gameId, g.created_by, g.calls_made, null);
    } catch (e) {
      if (e instanceof AppError && (e.code === 'ALREADY_CALLED' || e.code === 'ALL_CALLED' || e.code === 'INVALID_STATE')) {
        // Stale race or pause — resync from DB.
      } else {
        console.error('[auto-call] tick failed', gameId, e);
      }
    }
  } catch (e) {
    console.error('[auto-call] load failed', gameId, e);
  }
  await resyncAutoCall(gameId);
}

function schedule(gameId: number, seconds: number) {
  clear(gameId);
  const ms = Math.max(2, seconds) * 1000;
  timers.set(gameId, setTimeout(() => { void tick(gameId); }, ms));
}

/** Read current game flags and arm or clear the next auto-call. */
export async function resyncAutoCall(gameId: number) {
  try {
    const g = await games.loadGame(getPool(), gameId);
    if (!g.auto_call || g.status !== 'IN_PROGRESS' || g.calls_made >= 75 || g.archived_at) {
      clear(gameId);
      return;
    }
    if (timers.has(gameId)) return; // already armed
    schedule(gameId, normalizeAutoCallSeconds(g.auto_call_seconds));
  } catch {
    clear(gameId);
  }
}

/** Force a fresh timer (e.g. after pace change or resume). */
export async function restartAutoCall(gameId: number) {
  clear(gameId);
  await resyncAutoCall(gameId);
}

export function stopAutoCall(gameId: number) {
  clear(gameId);
}

/** On boot: resume timers for every live auto-call game. */
export async function restoreAutoCallers() {
  const rows = await query<{ id: number }>(getPool(),
    `SELECT id FROM games WHERE auto_call = 1 AND status = 'IN_PROGRESS' AND archived_at IS NULL AND calls_made < 75`);
  for (const r of rows) await resyncAutoCall(r.id);
  if (rows.length) console.log(`[auto-call] restored ${rows.length} game timer(s)`);
}
