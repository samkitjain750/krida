import { Router, type Response } from 'express';
import QRCode from 'qrcode';
import { config } from '../config.js';
import { PLAYER_COOKIE } from '../lib/cookies.js';
import { schemas } from '../lib/schemas.js';
import { baseUrl, clientIp, limits, requirePlayer } from '../middleware/security.js';
import * as games from '../services/games.js';
import * as players from '../services/players.js';
import * as claims from '../services/claims.js';
import { getPool, query } from '../db/pool.js';
import type { PatternCode } from '../game/engine.js';
import { notFound } from '../lib/errors.js';
import { decrypt } from '../lib/crypto.js';
import { guessGuard } from '../middleware/guess-limit.js';
import { pinHash } from '../services/games.js';
import { getVisibility } from '../services/visibility.js';

/** True when the PIN belongs to a Bingo game that still accepts joins / recovery. */
export async function bingoPinIsLive(pin: string) {
  const rows = await query(getPool(), `SELECT id FROM games WHERE pin_hash = ? AND archived_at IS NULL AND status IN ('LOBBY','IN_PROGRESS','PAUSED') LIMIT 1`, [pinHash(pin)]);
  return rows.length > 0;
}

export const publicRouter = Router();
/** TV tokens: a malformed token is simply an unknown screen (404), not a validation error. */
const tvToken = (raw: unknown) => { const r = schemas.token.safeParse(raw); if (!r.success) throw notFound('Display not found'); return r.data; };
const PLAYER_TTL = 7 * 24 * 60 * 60 * 1000;
const setPlayerCookie = (res: Response, token: string) =>
  res.cookie(PLAYER_COOKIE, token, { httpOnly: true, secure: config.cookieSecure, sameSite: 'lax', path: '/', maxAge: PLAYER_TTL });

/** Health check for deploy scripts and monitors: 200 when the DB answers, 503 otherwise. */
publicRouter.get('/health', async (_req, res) => {
  let db = false;
  try { await query(getPool(), 'SELECT 1'); db = true; } catch { /* reported below */ }
  res.status(db ? 200 : 503).json({ ok: db, status: db ? 'ok' : 'degraded', db: db ? 'ok' : 'down', version: config.version, time: new Date().toISOString() });
});

/** Minimal info for the join page reached via QR (no PIN, no players). */
publicRouter.get('/join-info/:code', async (req, res) => {
  const code = String(req.params.code).toUpperCase();
  if (!/^[A-Z0-9]{8}$/.test(code)) throw notFound('Game not found');
  const [g] = await query<any>(getPool(), 'SELECT name, status, joining_open FROM games WHERE code = ?', [code]);
  if (!g) throw notFound('Game not found');
  res.json({ name: g.name, status: g.status, joiningOpen: !!g.joining_open });
});

/** Which games are shown to players (public, no auth, no personal data). */
publicRouter.get('/site/games', async (_req, res) => { res.json(await getVisibility()); });

/** PIN joins always work — site visibility only affects homepage listing, not join by PIN. */
publicRouter.post('/player/join', guessGuard('bingo', 'join', bingoPinIsLive), async (req, res) => {
  const body = schemas.join.parse(req.body);
  const r = await players.joinGame(body, clientIp(req));
  setPlayerCookie(res, r.token);
  res.status(201).json({ ticketNumber: r.ticketNumber, recoveryCode: r.recoveryCode });
});

publicRouter.post('/player/recover', guessGuard('bingo', 'recover', bingoPinIsLive), async (req, res) => {
  const body = schemas.recover.parse(req.body);
  const r = await players.recoverPlayer(body, clientIp(req));
  setPlayerCookie(res, r.token);
  res.json({ ok: true });
});

publicRouter.post('/player/leave', (_req, res) => {
  res.clearCookie(PLAYER_COOKIE, { path: '/' });
  res.json({ ok: true });
});

/** Soft resume probe for the join page — always 200 so a missing cookie is not a console 401. */
publicRouter.get('/player/session', limits.player, async (req, res) => {
  const player = await players.playerFromToken(req.cookies?.[PLAYER_COOKIE]);
  if (!player) {
    if (req.cookies?.[PLAYER_COOKIE]) res.clearCookie(PLAYER_COOKIE, { path: '/' });
    return res.json({ session: null });
  }
  void players.touchPlayer(player.id);
  res.json({ session: await players.playerState(player) });
});

publicRouter.get('/player/state', limits.player, requirePlayer, async (req, res) => {
  void players.touchPlayer(req.player!.id);
  res.json(await players.playerState(req.player!));
});

publicRouter.post('/player/marks', limits.player, requirePlayer, async (req, res) => {
  const { number, marked } = schemas.mark.parse(req.body);
  res.json({ marks: await players.setMark(req.player!, number, marked, clientIp(req)) });
});

publicRouter.post('/player/claims', limits.claims, requirePlayer, async (req, res) => {
  const { pattern } = schemas.claim.parse(req.body);
  res.json({ claim: await claims.submitClaim(req.player!, pattern as PatternCode, clientIp(req)) });
});

publicRouter.get('/player/results', limits.player, requirePlayer, async (req, res) => {
  res.json(await games.resultsFor(req.player!.game_id));
});

/* ---------- TV / projector display (public, read-only, unguessable token) ---------- */
publicRouter.get('/tv/:token/state', async (req, res) => {
  const id = await games.gameIdByDisplayToken(tvToken(req.params.token));
  res.set('Cache-Control', 'no-store').json(await games.publicState(id, baseUrl(req)));
});

publicRouter.get('/tv/:token/qr.svg', async (req, res) => {
  const id = await games.gameIdByDisplayToken(tvToken(req.params.token));
  const g = await games.loadGame(getPool(), id);
  if (g.status !== 'LOBBY') throw notFound('Joining is closed');
  let pin: string | null = null;
  try { pin = decrypt(g.pin_encrypted); } catch { /* ignore */ }
  const svg = await QRCode.toString(games.joinUrlFor(baseUrl(req), g.code, pin), { type: 'svg', margin: 1, errorCorrectionLevel: 'M', color: { dark: '#0B1B3A', light: '#FFFFFF' } });
  res.type('image/svg+xml').set('Cache-Control', 'no-store').send(svg);
});

publicRouter.get('/tv/:token/results', async (req, res) => {
  const id = await games.gameIdByDisplayToken(tvToken(req.params.token));
  res.json(await games.resultsFor(id));
});
