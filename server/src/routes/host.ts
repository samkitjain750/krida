import { Router, type Response } from 'express';
import QRCode from 'qrcode';
import { config } from '../config.js';
import { ADMIN_COOKIE, PLAYER_COOKIE } from '../lib/cookies.js';
import { schemas } from '../lib/schemas.js';
import { baseUrl, clientIp, requireAdmin, requireFullAdmin } from '../middleware/security.js';
import { loginGuard } from '../middleware/guess-limit.js';
import { ADMIN_SESSION_TTL_MS, changePassword, createGuestSession, login, logout, signup } from '../services/admins.js';
import { AppError } from '../lib/errors.js';
import * as games from '../services/games.js';
import * as claims from '../services/claims.js';
import { joinHostAsPlayer, resetRecoveryCode } from '../services/players.js';
import { getPool, query } from '../db/pool.js';
import type { GameAction } from '../game/engine.js';
import { z } from 'zod';
import { getVisibility, setVisibility } from '../services/visibility.js';
import { decrypt, sha256 } from '../lib/crypto.js';

export const hostRouter = Router();

const PLAYER_TTL = 7 * 24 * 60 * 60 * 1000;
const setAdminCookie = (res: Response, token: string) =>
  res.cookie(ADMIN_COOKIE, token, { httpOnly: true, secure: config.cookieSecure, sameSite: 'strict', path: '/', maxAge: ADMIN_SESSION_TTL_MS });
const setPlayerCookie = (res: Response, token: string) =>
  res.cookie(PLAYER_COOKIE, token, { httpOnly: true, secure: config.cookieSecure, sameSite: 'lax', path: '/', maxAge: PLAYER_TTL });

hostRouter.get('/signup-open', (_req, res) => { res.json({ open: config.hostSignupOpen }); });

hostRouter.post('/login', loginGuard, async (req, res) => {
  const body = schemas.login.parse(req.body);
  const { token, admin } = await login(body.email, body.password, clientIp(req), req.get('user-agent') ?? null);
  setAdminCookie(res, token);
  res.json({ admin });
});

hostRouter.post('/signup', loginGuard, async (req, res) => {
  const body = schemas.signup.parse(req.body);
  const { token, admin } = await signup(body.email, body.password, body.name, clientIp(req));
  setAdminCookie(res, token);
  res.status(201).json({ admin });
});

/** No-account host: cookie on this device so they can create and run a game. */
hostRouter.post('/guest-session', async (req, res) => {
  const { token, admin, reused } = await createGuestSession(req.cookies?.[ADMIN_COOKIE], clientIp(req), req.get('user-agent') ?? null);
  if (token) setAdminCookie(res, token);
  res.status(reused ? 200 : 201).json({ admin });
});

hostRouter.post('/logout', async (req, res) => {
  await logout(req.cookies?.[ADMIN_COOKIE], clientIp(req));
  res.clearCookie(ADMIN_COOKIE, { path: '/' });
  res.json({ ok: true });
});

hostRouter.use(requireAdmin);

hostRouter.get('/me', (req, res) => { res.json({ admin: req.admin, signupOpen: config.hostSignupOpen }); });

hostRouter.post('/password', async (req, res) => {
  if (req.admin!.guest) throw new AppError(403, 'GUEST_FORBIDDEN', 'Guest hosts do not have a password');
  const body = schemas.changePassword.parse(req.body);
  const token = req.cookies?.[ADMIN_COOKIE] as string | undefined;
  await changePassword(req.admin!.id, body.currentPassword, body.newPassword, token ? sha256(token) : null, clientIp(req));
  res.json({ ok: true });
});

/** Homepage listing only — guests cannot change site-wide visibility. PIN joins always work. */
const siteGamesBody = z.object({
  bingo: z.boolean().optional(),
  mafia: z.boolean().optional(),
  npat: z.boolean().optional(),
  ocho: z.boolean().optional(),
}).strict()
  .refine((b) => b.bingo !== undefined || b.mafia !== undefined || b.npat !== undefined || b.ocho !== undefined, { message: 'Nothing to change' });
hostRouter.get('/site/games', async (_req, res) => { res.json(await getVisibility()); });
hostRouter.put('/site/games', requireFullAdmin, async (req, res) => {
  const body = siteGamesBody.parse(req.body);
  res.json(await setVisibility(body, req.admin!.id, clientIp(req)));
});

hostRouter.get('/games', async (req, res) => {
  const archived = String(req.query.archived ?? '') === '1' || String(req.query.archived ?? '') === 'true';
  res.json({ games: await games.listGames(req.admin!.id, { archived }) });
});

hostRouter.post('/games', async (req, res) => {
  const body = schemas.createGame.parse(req.body);
  const { id } = await games.createGame(req.admin!.id, body, clientIp(req));
  res.status(201).json({ id });
});

hostRouter.get('/games/:id', async (req, res) => {
  res.json(await games.hostState(schemas.id.parse(req.params.id), req.admin!.id, baseUrl(req), req.cookies?.[PLAYER_COOKIE]));
});

/** Host takes a fair ticket on this device (“I play too”). */
hostRouter.post('/games/:id/play-along', async (req, res) => {
  const id = schemas.id.parse(req.params.id);
  const body = schemas.playAlong.parse(req.body ?? {});
  const name = body.name?.trim() || req.admin!.name || 'Host';
  const r = await joinHostAsPlayer(id, req.admin!.id, name, clientIp(req));
  setPlayerCookie(res, r.token);
  res.status(r.resumed ? 200 : 201).json({
    playerId: r.playerId, name: r.name, ticketNumber: r.ticketNumber, recoveryCode: r.recoveryCode, resumed: r.resumed,
  });
});

hostRouter.patch('/games/:id/settings', async (req, res) => {
  const id = schemas.id.parse(req.params.id);
  const body = schemas.updateSettings.parse(req.body);
  await games.updateSettings(id, req.admin!.id, body, clientIp(req));
  res.json({ ok: true });
});

hostRouter.delete('/games/:id', async (req, res) => {
  const id = schemas.id.parse(req.params.id);
  await games.deleteGame(id, req.admin!.id, clientIp(req));
  res.json({ ok: true });
});

hostRouter.post('/games/:id/restore', async (req, res) => {
  await games.restoreGame(schemas.id.parse(req.params.id), req.admin!.id, clientIp(req));
  res.json({ ok: true });
});

hostRouter.delete('/games/:id/purge', async (req, res) => {
  await games.purgeGame(schemas.id.parse(req.params.id), req.admin!.id, clientIp(req));
  res.json({ ok: true });
});

hostRouter.get('/games/:id/cohosts', async (req, res) => {
  res.json(await games.listCohosts(schemas.id.parse(req.params.id), req.admin!.id));
});

hostRouter.post('/games/:id/cohosts', async (req, res) => {
  const id = schemas.id.parse(req.params.id);
  const { email } = schemas.cohostEmail.parse(req.body);
  await games.addCohost(id, req.admin!.id, email, clientIp(req));
  res.status(201).json({ ok: true });
});

hostRouter.delete('/games/:id/cohosts/:adminId', async (req, res) => {
  await games.removeCohost(schemas.id.parse(req.params.id), req.admin!.id, schemas.id.parse(req.params.adminId), clientIp(req));
  res.json({ ok: true });
});

hostRouter.post('/games/:id/status/:action', async (req, res) => {
  const id = schemas.id.parse(req.params.id);
  const action = schemas.action.parse(req.params.action).toUpperCase() as GameAction;
  const status = await games.transition(id, req.admin!.id, action, clientIp(req));
  res.json({ status });
});

hostRouter.post('/games/:id/call', async (req, res) => {
  const id = schemas.id.parse(req.params.id);
  const { expectedCalls } = schemas.callNext.parse(req.body);
  res.json(await games.callNext(id, req.admin!.id, expectedCalls, clientIp(req)));
});

hostRouter.post('/games/:id/repeat', async (req, res) => {
  res.json(await games.repeatLast(schemas.id.parse(req.params.id), req.admin!.id, clientIp(req)));
});

hostRouter.post('/games/:id/claims/:claimId/confirm', async (req, res) => {
  const id = schemas.id.parse(req.params.id);
  res.json(await claims.confirmClaim(id, schemas.id.parse(req.params.claimId), req.admin!.id, clientIp(req)));
});

hostRouter.post('/games/:id/claims/:claimId/dismiss', async (req, res) => {
  const id = schemas.id.parse(req.params.id);
  const { reason, announce } = schemas.dismiss.parse(req.body ?? {});
  await claims.dismissClaim(id, schemas.id.parse(req.params.claimId), req.admin!.id, reason, clientIp(req), !!announce);
  res.json({ ok: true });
});

hostRouter.post('/games/:id/draw', async (req, res) => {
  const id = schemas.id.parse(req.params.id);
  const { pattern } = schemas.draw.parse(req.body);
  res.json({ draw: await claims.drawClaims(id, pattern, req.admin!.id, clientIp(req)) });
});

hostRouter.post('/games/:id/winners/:winnerId/announce', async (req, res) => {
  const id = schemas.id.parse(req.params.id);
  res.json(await claims.announceWinner(id, schemas.id.parse(req.params.winnerId), req.admin!.id, clientIp(req)));
});

hostRouter.post('/games/:id/players/:playerId/recovery-code', async (req, res) => {
  const id = schemas.id.parse(req.params.id);
  res.json({ recoveryCode: await resetRecoveryCode(id, schemas.id.parse(req.params.playerId), req.admin!.id, clientIp(req)) });
});

hostRouter.post('/games/:id/play-again', async (req, res) => {
  await games.playAgain(schemas.id.parse(req.params.id), req.admin!.id, clientIp(req));
  res.json({ ok: true });
});

hostRouter.get('/games/:id/qr.svg', async (req, res) => {
  const id = schemas.id.parse(req.params.id);
  const g = await games.loadOwnedGame(getPool(), id, req.admin!.id);
  let pin: string | null = null;
  try { pin = decrypt(g.pin_encrypted); } catch { /* ignore */ }
  const svg = await QRCode.toString(games.joinUrlFor(baseUrl(req), g.code, pin), { type: 'svg', margin: 1, errorCorrectionLevel: 'M', color: { dark: '#0B1B3A', light: '#FFFFFF' } });
  res.type('image/svg+xml').set('Cache-Control', 'no-store').send(svg);
});

hostRouter.get('/games/:id/results', async (req, res) => {
  const id = schemas.id.parse(req.params.id);
  await games.loadOwnedGame(getPool(), id, req.admin!.id);
  res.json(await games.resultsFor(id));
});

hostRouter.get('/games/:id/results.csv', async (req, res) => {
  const id = schemas.id.parse(req.params.id);
  await games.loadOwnedGame(getPool(), id, req.admin!.id);
  const { filename, body } = await games.resultsCsv(id);
  res.type('text/csv; charset=utf-8').set('Content-Disposition', `attachment; filename="${filename}"`).send(body);
});

hostRouter.get('/games/:id/audit', async (req, res) => {
  const id = schemas.id.parse(req.params.id);
  await games.loadOwnedGame(getPool(), id, req.admin!.id);
  const rows = await query(getPool(), 'SELECT id, actor_type, admin_id, player_id, action, details, created_at FROM audit_logs WHERE game_id = ? ORDER BY id DESC LIMIT 300', [id]);
  res.json({ logs: rows });
});
