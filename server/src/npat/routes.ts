import { Router, type Request, type Response, type NextFunction } from 'express';
import QRCode from 'qrcode';
import { z } from 'zod';
import { config } from '../config.js';
import { AppError } from '../lib/errors.js';
import { guestName, lookupName } from '../lib/schemas.js';
import { baseUrl, requireAdmin } from '../middleware/security.js';
import { execute, getPool, query } from '../db/pool.js';
import { guessGuard } from '../middleware/guess-limit.js';
import { NPAT_COOKIE, npatPlayerFromToken, type NPlayerRow } from './store.js';
import * as svc from './service.js';
import { npatPinHash } from './service.js';

export async function npatPinIsLive(pin: string) {
  const rows = await query(getPool(), `SELECT id FROM npat_games WHERE pin_hash = ? AND archived_at IS NULL AND status <> 'ENDED' LIMIT 1`, [npatPinHash(pin)]);
  return rows.length > 0;
}

declare global {
  namespace Express { interface Request { npatPlayer?: NPlayerRow } }
}

const id = z.coerce.number().int().positive();
const title = z.string().trim().min(2).max(80);
const pin = z.string().regex(/^\d{6}$/, 'PIN must be 6 digits');
const s = {
  create: z.object({
    title,
    maxPlayers: z.coerce.number().int().min(2).max(40).optional(),
    roundSeconds: z.coerce.number().int().min(15).max(180).optional(),
    totalRounds: z.coerce.number().int().min(1).max(20).optional(),
  }).strict(),
  update: z.object({
    title: title.optional(),
    joiningOpen: z.boolean().optional(),
    maxPlayers: z.coerce.number().int().min(2).max(40).optional(),
    roundSeconds: z.coerce.number().int().min(15).max(180).optional(),
    totalRounds: z.coerce.number().int().min(1).max(20).optional(),
    autoNextRound: z.boolean().optional(),
  }).strict(),
  autoNext: z.object({
    enabled: z.boolean().optional(),
    autoNextRound: z.boolean().optional(),
  }).strict().refine((b) => b.enabled !== undefined || b.autoNextRound !== undefined, {
    message: 'enabled is required',
  }),
  join: z.object({ pin, name: guestName, gameCode: z.string().trim().toUpperCase().regex(/^[A-Z0-9]{8}$/).optional() }),
  recover: z.object({ pin, name: lookupName, recoveryCode: z.string().regex(/^\d{4}$/), gameCode: z.string().trim().toUpperCase().regex(/^[A-Z0-9]{8}$/).optional() }),
  answers: z.object({
    name: z.string().max(60).default(''),
    place: z.string().max(60).default(''),
    animal: z.string().max(60).default(''),
    thing: z.string().max(60).default(''),
  }),
  review: z.object({
    nameOk: z.boolean(),
    placeOk: z.boolean(),
    animalOk: z.boolean(),
    thingOk: z.boolean(),
    nameSame: z.boolean().optional(),
    placeSame: z.boolean().optional(),
    animalSame: z.boolean().optional(),
    thingSame: z.boolean().optional(),
  }),
  hostJoin: z.object({ name: z.string().trim().max(40).optional() }),
};

const PLAYER_TTL = 7 * 24 * 60 * 60 * 1000;
const setCookie = (res: Response, token: string) => res.cookie(NPAT_COOKIE, token, { httpOnly: true, secure: config.cookieSecure, sameSite: 'lax', path: '/', maxAge: PLAYER_TTL });

async function requireNpatPlayer(req: Request, _res: Response, next: NextFunction) {
  const p = await npatPlayerFromToken(req.cookies?.[NPAT_COOKIE]);
  if (!p) return next(new AppError(401, 'NO_NPAT_SESSION', 'Please join the game first'));
  req.npatPlayer = p;
  next();
}

export const npatHostRouter = Router();
npatHostRouter.use(requireAdmin);
const gid = (req: Request) => id.parse(req.params.id);

npatHostRouter.get('/games', async (req, res) => {
  const archived = String(req.query.archived ?? '') === '1' || String(req.query.archived ?? '') === 'true';
  res.json({ games: await svc.listGames(req.admin!.id, { archived }) });
});
npatHostRouter.post('/games', async (req, res) => {
  const r = await svc.createGame(req.admin!.id, s.create.parse(req.body));
  res.status(201).json(r);
});
npatHostRouter.get('/games/:id', async (req, res) => {
  const gameId = gid(req);
  // If the host is also seated as a player, keep their play-screen controls working.
  const seated = await npatPlayerFromToken(req.cookies?.[NPAT_COOKIE]);
  if (seated && seated.game_id === gameId && !seated.is_host_player) {
    await execute(getPool(), 'UPDATE npat_players SET is_host_player = 1 WHERE id = ?', [seated.id]);
  }
  res.json(await svc.hostView(gameId, req.admin!.id, baseUrl(req)));
});
npatHostRouter.patch('/games/:id/settings', async (req, res) => {
  await svc.updateSettings(gid(req), req.admin!.id, s.update.parse(req.body));
  res.json({ ok: true });
});
npatHostRouter.delete('/games/:id', async (req, res) => {
  await svc.archiveGame(gid(req), req.admin!.id);
  res.json({ ok: true });
});
npatHostRouter.post('/games/:id/restore', async (req, res) => {
  await svc.restoreGame(gid(req), req.admin!.id);
  res.json({ ok: true });
});
npatHostRouter.delete('/games/:id/purge', async (req, res) => {
  await svc.purgeGame(gid(req), req.admin!.id);
  res.json({ ok: true });
});
npatHostRouter.delete('/games/:id/players/:playerId', async (req, res) => {
  await svc.removePlayer(gid(req), id.parse(req.params.playerId), req.admin!.id);
  res.json({ ok: true });
});
npatHostRouter.post('/games/:id/start', async (req, res) => {
  await svc.startGame(gid(req), req.admin!.id);
  res.json({ ok: true });
});
npatHostRouter.post('/games/:id/next-round', async (req, res) => {
  await svc.startNextRound(gid(req), req.admin!.id);
  res.json({ ok: true });
});
npatHostRouter.post('/games/:id/cancel-auto-next', async (req, res) => {
  await svc.cancelAutoNext(gid(req), req.admin!.id);
  res.json({ ok: true });
});
npatHostRouter.post('/games/:id/end', async (req, res) => {
  await svc.endGame(gid(req), req.admin!.id);
  res.json({ ok: true });
});
npatHostRouter.post('/games/:id/play-again', async (req, res) => {
  await svc.playAgain(gid(req), req.admin!.id);
  res.json({ ok: true });
});
npatHostRouter.post('/games/:id/join-as-player', async (req, res) => {
  const gameId = gid(req);
  const existing = await npatPlayerFromToken(req.cookies?.[NPAT_COOKIE]);
  if (existing && existing.game_id === gameId) {
    if (!existing.is_host_player) {
      await execute(getPool(), 'UPDATE npat_players SET is_host_player = 1 WHERE id = ?', [existing.id]);
    }
    res.json({ name: existing.display_name, recoveryCode: null as string | null, resumed: true });
    return;
  }
  const body = s.hostJoin.parse(req.body ?? {});
  const name = body.name?.trim() || 'Host';
  const r = await svc.joinHostAsPlayer(gameId, req.admin!.id, name);
  setCookie(res, r.token);
  res.status(201).json({ name: r.name, recoveryCode: r.recoveryCode, resumed: false });
});
npatHostRouter.get('/games/:id/qr.svg', async (req, res) => {
  const view = await svc.hostView(gid(req), req.admin!.id, baseUrl(req));
  const svg = await QRCode.toString(view.joinUrl, { type: 'svg', margin: 1, errorCorrectionLevel: 'M', color: { dark: '#0B1B3A', light: '#FFFFFF' } });
  res.type('image/svg+xml').send(svg);
});

export const npatPublicRouter = Router();
npatPublicRouter.get('/join-info/:code', async (req, res) => {
  res.json(await svc.joinInfo(String(req.params.code)));
});
npatPublicRouter.post('/join', guessGuard('npat', 'join', npatPinIsLive), async (req, res) => {
  const body = s.join.parse(req.body);
  const r = await svc.joinGame(body);
  setCookie(res, r.token);
  res.status(201).json({ name: r.name, recoveryCode: r.recoveryCode });
});
npatPublicRouter.post('/recover', guessGuard('npat', 'recover', npatPinIsLive), async (req, res) => {
  const r = await svc.recoverGame(s.recover.parse(req.body));
  setCookie(res, r.token);
  res.json({ name: r.name });
});
npatPublicRouter.post('/leave', async (req, res) => {
  res.clearCookie(NPAT_COOKIE, { path: '/' });
  res.json({ ok: true });
});
npatPublicRouter.get('/me', requireNpatPlayer, async (req, res) => {
  res.json(await svc.playerView(req.npatPlayer!));
});
npatPublicRouter.get('/session', async (req, res) => {
  const p = await npatPlayerFromToken(req.cookies?.[NPAT_COOKIE]);
  if (!p) return res.json({ ok: false });
  res.json({ ok: true, name: p.display_name });
});
npatPublicRouter.post('/draft', requireNpatPlayer, async (req, res) => {
  await svc.saveDraft(req.npatPlayer!, s.answers.parse(req.body));
  res.json({ ok: true });
});
npatPublicRouter.post('/answers', requireNpatPlayer, async (req, res) => {
  await svc.submitAnswers(req.npatPlayer!, s.answers.parse(req.body));
  res.json({ ok: true });
});
npatPublicRouter.post('/review', requireNpatPlayer, async (req, res) => {
  await svc.submitReview(req.npatPlayer!, s.review.parse(req.body));
  res.json({ ok: true });
});
/** Host-as-player controls (so the host can stay on the play tab). */
npatPublicRouter.post('/next-round', requireNpatPlayer, async (req, res) => {
  await svc.startNextRoundAsHostPlayer(req.npatPlayer!);
  res.json({ ok: true });
});
npatPublicRouter.post('/cancel-auto-next', requireNpatPlayer, async (req, res) => {
  await svc.cancelAutoNextAsHostPlayer(req.npatPlayer!);
  res.json({ ok: true });
});
npatPublicRouter.post('/auto-next', requireNpatPlayer, async (req, res) => {
  const body = s.autoNext.parse(req.body);
  await svc.setAutoNextAsHostPlayer(req.npatPlayer!, body.enabled ?? body.autoNextRound!);
  res.json({ ok: true });
});
npatPublicRouter.post('/play-again', requireNpatPlayer, async (req, res) => {
  await svc.playAgainAsHostPlayer(req.npatPlayer!);
  res.json({ ok: true });
});
npatPublicRouter.post('/start', requireNpatPlayer, async (req, res) => {
  await svc.startGameAsHostPlayer(req.npatPlayer!);
  res.json({ ok: true });
});
