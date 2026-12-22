import { Router, type Request, type Response, type NextFunction } from 'express';
import QRCode from 'qrcode';
import { z } from 'zod';
import { config } from '../config.js';
import { AppError } from '../lib/errors.js';
import { guestName, lookupName } from '../lib/schemas.js';
import { baseUrl, requireAdmin } from '../middleware/security.js';
import { getPool, query } from '../db/pool.js';
import { guessGuard } from '../middleware/guess-limit.js';
import { LEGACY_KART_COOKIE, OCHO_COOKIE, ochoPlayerFromCookies, type KPlayerRow } from './store.js';
import * as svc from './service.js';
import { ochoPinHashes } from './service.js';

export async function ochoPinIsLive(pin: string) {
  const rows = await query(getPool(), `SELECT id FROM ocho_games WHERE pin_hash IN (?, ?) AND archived_at IS NULL AND status <> 'ENDED' LIMIT 1`, ochoPinHashes(pin));
  return rows.length > 0;
}

declare global {
  namespace Express { interface Request { ochoPlayer?: KPlayerRow } }
}

const id = z.coerce.number().int().positive();
const title = z.string().trim().min(2).max(80);
const pin = z.string().regex(/^\d{6}$/, 'PIN must be 6 digits');
const s = {
  create: z.object({ title, maxPlayers: z.coerce.number().int().min(2).max(6).optional() }).strict(),
  update: z.object({ title: title.optional(), joiningOpen: z.boolean().optional(), maxPlayers: z.coerce.number().int().min(2).max(6).optional() }).strict(),
  join: z.object({ pin, name: guestName, gameCode: z.string().trim().toUpperCase().regex(/^[A-Z0-9]{8}$/).optional() }),
  recover: z.object({ pin, name: lookupName, recoveryCode: z.string().regex(/^\d{4}$/), gameCode: z.string().trim().toUpperCase().regex(/^[A-Z0-9]{8}$/).optional() }),
  hostJoin: z.object({ name: z.string().trim().max(40).optional() }),
  rename: z.object({ name: z.string().trim().min(1).max(40) }),
  play: z.object({ cardId: z.string().min(1).max(64), color: z.enum(['R', 'Y', 'G', 'B']).optional() }),
};

const PLAYER_TTL = 7 * 24 * 60 * 60 * 1000;
const setCookie = (res: Response, token: string) => res.cookie(OCHO_COOKIE, token, { httpOnly: true, secure: config.cookieSecure, sameSite: 'lax', path: '/', maxAge: PLAYER_TTL });

async function requireOchoPlayer(req: Request, _res: Response, next: NextFunction) {
  const p = await ochoPlayerFromCookies(req.cookies);
  if (!p) return next(new AppError(401, 'NO_OCHO_SESSION', 'Please join the game first'));
  req.ochoPlayer = p;
  next();
}

export const ochoHostRouter = Router();
ochoHostRouter.use(requireAdmin);
const gid = (req: Request) => id.parse(req.params.id);

ochoHostRouter.get('/games', async (req, res) => {
  const archived = String(req.query.archived ?? '') === '1' || String(req.query.archived ?? '') === 'true';
  res.json({ games: await svc.listGames(req.admin!.id, { archived }) });
});
ochoHostRouter.post('/games', async (req, res) => {
  res.status(201).json(await svc.createGame(req.admin!.id, s.create.parse(req.body)));
});
ochoHostRouter.get('/games/:id', async (req, res) => {
  res.json(await svc.hostView(gid(req), req.admin!.id, baseUrl(req)));
});
ochoHostRouter.patch('/games/:id/settings', async (req, res) => {
  await svc.updateSettings(gid(req), req.admin!.id, s.update.parse(req.body));
  res.json({ ok: true });
});
ochoHostRouter.delete('/games/:id', async (req, res) => {
  await svc.archiveGame(gid(req), req.admin!.id);
  res.json({ ok: true });
});
ochoHostRouter.post('/games/:id/restore', async (req, res) => {
  await svc.restoreGame(gid(req), req.admin!.id);
  res.json({ ok: true });
});
ochoHostRouter.delete('/games/:id/purge', async (req, res) => {
  await svc.purgeGame(gid(req), req.admin!.id);
  res.json({ ok: true });
});
ochoHostRouter.delete('/games/:id/players/:playerId', async (req, res) => {
  await svc.removePlayer(gid(req), id.parse(req.params.playerId), req.admin!.id);
  res.json({ ok: true });
});
ochoHostRouter.patch('/games/:id/players/:playerId', async (req, res) => {
  const body = s.rename.parse(req.body ?? {});
  const r = await svc.renamePlayer(gid(req), id.parse(req.params.playerId), req.admin!.id, body.name);
  res.json({ ok: true, name: r.name });
});
ochoHostRouter.post('/games/:id/start', async (req, res) => {
  await svc.startGame(gid(req), req.admin!.id);
  res.json({ ok: true });
});
ochoHostRouter.post('/games/:id/end', async (req, res) => {
  await svc.endGame(gid(req), req.admin!.id);
  res.json({ ok: true });
});
ochoHostRouter.post('/games/:id/play-again', async (req, res) => {
  await svc.playAgain(gid(req), req.admin!.id);
  res.json({ ok: true });
});
ochoHostRouter.post('/games/:id/join-as-player', async (req, res) => {
  const gameId = gid(req);
  const body = s.hostJoin.parse(req.body ?? {});
  const existing = await ochoPlayerFromCookies(req.cookies);
  if (existing && existing.game_id === gameId) {
    // Optional rename if they typed a new name while already seated.
    let name = existing.display_name;
    const wanted = body.name?.trim();
    if (wanted && wanted.toLocaleLowerCase() !== existing.display_name.toLocaleLowerCase()) {
      const r = await svc.renamePlayer(gameId, existing.id, req.admin!.id, wanted);
      name = r.name;
    }
    // Re-issue cookie so Deal → /ocho/play always has a fresh player session.
    const token = await svc.refreshHostPlayerSession(gameId, existing.id);
    setCookie(res, token);
    res.json({ name, recoveryCode: null as string | null, resumed: true });
    return;
  }
  const name = body.name?.trim() || 'Host';
  const r = await svc.joinHostAsPlayer(gameId, req.admin!.id, name);
  setCookie(res, r.token);
  res.status(r.resumed ? 200 : 201).json({ name: r.name, recoveryCode: r.recoveryCode, resumed: r.resumed });
});
ochoHostRouter.get('/games/:id/qr.svg', async (req, res) => {
  const view = await svc.hostView(gid(req), req.admin!.id, baseUrl(req));
  const svg = await QRCode.toString(view.joinUrl, { type: 'svg', margin: 1, errorCorrectionLevel: 'M', color: { dark: '#0B1B3A', light: '#FFFFFF' } });
  res.type('image/svg+xml').send(svg);
});

export const ochoPublicRouter = Router();
ochoPublicRouter.get('/join-info/:code', async (req, res) => {
  res.json(await svc.joinInfo(String(req.params.code)));
});
ochoPublicRouter.post('/join', guessGuard('ocho', 'join', ochoPinIsLive), async (req, res) => {
  const r = await svc.joinGame(s.join.parse(req.body));
  setCookie(res, r.token);
  res.status(201).json({ name: r.name, recoveryCode: r.recoveryCode });
});
ochoPublicRouter.post('/recover', guessGuard('ocho', 'recover', ochoPinIsLive), async (req, res) => {
  const r = await svc.recoverGame(s.recover.parse(req.body));
  setCookie(res, r.token);
  res.json({ name: r.name });
});
ochoPublicRouter.post('/leave', async (_req, res) => {
  res.clearCookie(OCHO_COOKIE, { path: '/' });
  res.clearCookie(LEGACY_KART_COOKIE, { path: '/' });
  res.json({ ok: true });
});
ochoPublicRouter.get('/me', requireOchoPlayer, async (req, res) => {
  res.json(await svc.playerView(req.ochoPlayer!));
});
ochoPublicRouter.get('/session', async (req, res) => {
  const p = await ochoPlayerFromCookies(req.cookies);
  if (!p) return res.json({ ok: false });
  res.json({ ok: true, name: p.display_name });
});
ochoPublicRouter.post('/play', requireOchoPlayer, async (req, res) => {
  const b = s.play.parse(req.body);
  await svc.playCard(req.ochoPlayer!, b.cardId, b.color);
  res.json({ ok: true });
});
ochoPublicRouter.post('/draw', requireOchoPlayer, async (req, res) => {
  await svc.drawCard(req.ochoPlayer!);
  res.json({ ok: true });
});
ochoPublicRouter.post('/last', requireOchoPlayer, async (req, res) => {
  await svc.callLast(req.ochoPlayer!);
  res.json({ ok: true });
});
