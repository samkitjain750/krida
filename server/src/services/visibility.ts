import type { NextFunction, Request, Response } from 'express';
import { execute, getPool, query } from '../db/pool.js';
import { audit } from '../lib/audit.js';
import { AppError } from '../lib/errors.js';

/** Which games players can see on the landing page and newly join. Hosts are never affected. */
export type GameKind = 'bingo' | 'mafia' | 'npat' | 'ocho';
export interface Visibility { bingo: boolean; mafia: boolean; npat: boolean; ocho: boolean }
export const DEFAULT_VISIBILITY: Visibility = { bingo: true, mafia: false, npat: true, ocho: false };
const KEY: Record<GameKind, string> = {
  bingo: 'game_visible.bingo',
  mafia: 'game_visible.mafia',
  npat: 'game_visible.npat',
  ocho: 'game_visible.ocho',
};
const KINDS: GameKind[] = ['bingo', 'mafia', 'npat', 'ocho'];

/** Read straight from the database (one tiny indexed query), so a change is live at once on every server. */
export async function getVisibility(): Promise<Visibility> {
  const rows = await query<{ k: string; v: string }>(
    getPool(),
    'SELECT setting_key AS k, setting_value AS v FROM site_settings WHERE setting_key IN (?, ?, ?, ?)',
    [KEY.bingo, KEY.mafia, KEY.npat, KEY.ocho],
  );
  const out = { ...DEFAULT_VISIBILITY };
  for (const r of rows) {
    if (r.k === KEY.bingo) out.bingo = r.v === '1';
    if (r.k === KEY.mafia) out.mafia = r.v === '1';
    if (r.k === KEY.npat) out.npat = r.v === '1';
    if (r.k === KEY.ocho) out.ocho = r.v === '1';
  }
  return out;
}

export async function setVisibility(change: Partial<Visibility>, adminId: number, ip: string | null): Promise<Visibility> {
  const db = getPool();
  const before = await getVisibility();
  for (const kind of KINDS) {
    if (typeof change[kind] !== 'boolean') continue;
    await execute(db, `INSERT INTO site_settings (setting_key, setting_value, updated_by) VALUES (?, ?, ?)
      ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value), updated_by = VALUES(updated_by)`, [KEY[kind], change[kind] ? '1' : '0', adminId]);
  }
  const after = await getVisibility();
  if (KINDS.some((k) => after[k] !== before[k])) {
    await audit(db, { actorType: 'ADMIN', adminId, action: 'SITE_GAMES_VISIBILITY', details: { before, after }, ip });
  }
  return after;
}

/**
 * Blocks NEW self-joins while a game type is hidden. Runs before the PIN check, so a hidden game
 * can't be probed for PINs either. Recover, play, sockets, TV and all host / practice routes are untouched.
 */
export function requireGameVisible(kind: GameKind) {
  return async (_req: Request, _res: Response, next: NextFunction) => {
    try {
      const v = await getVisibility();
      if (!v[kind]) return next(new AppError(403, 'GAME_HIDDEN', "This game isn't open right now. Please ask the host."));
      next();
    } catch (e) { next(e); }
  };
}
