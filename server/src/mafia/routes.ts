import { Router, type Request, type Response, type NextFunction } from 'express';
import QRCode from 'qrcode';
import { z } from 'zod';
import { config } from '../config.js';
import { PLAYER_COOKIE } from '../lib/cookies.js';
import { AppError } from '../lib/errors.js';
import { guestName, lookupName } from '../lib/schemas.js';
import { apiUrl, baseUrl, clientIp, limits, requireAdmin } from '../middleware/security.js';
import { getPool, query } from '../db/pool.js';
import { LIMITS } from './engine.js';
import { MAFIA_COOKIE, gameIdByToken, loadGame, loadOwned, mafiaPlayerFromToken, type MPlayerRow } from './store.js';
import * as svc from './service.js';
import * as views from './views.js';
import * as practice from './practice.js';
import { guessGuard } from '../middleware/guess-limit.js';
import { mafiaPinHash } from './service.js';

/** True when the PIN belongs to a Mafia game that has not ended (join / recovery possible). */
export async function mafiaPinIsLive(pin: string) {
  const rows = await query(getPool(), `SELECT id FROM mafia_games WHERE pin_hash = ? AND archived_at IS NULL AND status <> 'ENDED' LIMIT 1`, [mafiaPinHash(pin)]);
  return rows.length > 0;
}
/** TV tokens: a malformed token is simply an unknown screen (404), not a validation error. */
const tvToken = (raw: unknown) => { const r = s.token.safeParse(raw); if (!r.success) throw new AppError(404, 'NOT_FOUND', 'Display not found'); return r.data; };

declare global {
  namespace Express { interface Request { mafiaPlayer?: MPlayerRow } }
}

const id = z.coerce.number().int().positive();
const flag = z.boolean();
const configShape = {
  totalPlayers: z.coerce.number().int().min(LIMITS.minPlayers, `At least ${LIMITS.minPlayers} players are required.`).max(LIMITS.maxPlayers, `At most ${LIMITS.maxPlayers} players are supported.`),
  mafiaCount: z.coerce.number().int().min(1, 'At least 1 Mafia member is required.').max(29),
  doctorCount: z.coerce.number().int().min(0).max(29),
  detectiveCount: z.coerce.number().int().min(0).max(29),
  discussionSeconds: z.coerce.number().int().min(LIMITS.minDiscussion).max(LIMITS.maxDiscussion),
  votingSeconds: z.coerce.number().int().min(LIMITS.minVoting).max(LIMITS.maxVoting),
  roleRevealEnabled: flag, doctorSelfSaveEnabled: flag, doctorConsecutiveProtectionEnabled: flag,
  tieRule: z.enum(['REVOTE_THEN_NONE', 'NO_ELIMINATION']),
  selfVoteEnabled: flag, voteChangeEnabled: flag, mafiaChatEnabled: flag,
  mafiaDecisionRule: z.enum(['MAJORITY', 'UNANIMOUS']),
};
const title = z.string().trim().min(2).max(80);
const name = guestName;
const pin = z.string().regex(/^\d{6}$/, 'PIN must be 6 digits');
const reason = z.string().trim().min(2, 'Please give a short reason').max(200);
const s = {
  create: z.object({ title, ...configShape }).strict(),
  update: z.object({ title: title.optional(), joiningOpen: flag.optional(), ...Object.fromEntries(Object.entries(configShape).map(([k, v]) => [k, v.optional()])) }).strict(),
  join: z.object({ pin, name: name.optional(), gameCode: z.string().trim().toUpperCase().regex(/^[A-Z0-9]{8}$/).optional(), useBingoIdentity: z.boolean().optional() }),
  recover: z.object({ pin, name: lookupName, recoveryCode: z.string().regex(/^\d{4}$/, 'Recovery code is 4 digits'), gameCode: z.string().trim().toUpperCase().regex(/^[A-Z0-9]{8}$/).optional() }),
  target: z.object({ targetId: id }),
  chat: z.object({ text: z.string().trim().min(1).max(200) }),
  step: z.object({
    expectedNight: z.coerce.number().int().min(1), expectedIndex: z.coerce.number().int().min(0).max(11),
    override: z.object({ role: z.enum(['MAFIA', 'DOCTOR', 'DETECTIVE']), mode: z.enum(['SKIP', 'USE_LEADING', 'CHOOSE']), targetId: id.optional(), reason }).optional(),
  }),
  reset: z.object({ role: z.enum(['MAFIA', 'DOCTOR', 'DETECTIVE']), reason }),
  reason: z.object({ reason }),
  end: z.object({ confirm: z.literal(true, { message: 'Please confirm' }), reason: z.string().trim().max(200).optional() }),
  tie: z.object({ mode: z.enum(['ELIMINATE', 'NO_ELIMINATION']), playerId: id.optional(), reason }),
  dayVote: z.object({ playerId: id.nullish() }),
  tv: z.object({ show: z.boolean() }),
  practiceCount: z.object({ count: z.coerce.number().int().min(1).max(30) }),
  enterCode: z.string().regex(/^[A-Za-z0-9_-]{16,64}$/),
  token: z.string().trim().regex(/^[A-Za-z0-9_-]{16,64}$/),
};

const PLAYER_TTL = 7 * 24 * 60 * 60 * 1000;
const setCookie = (res: Response, token: string) => res.cookie(MAFIA_COOKIE, token, { httpOnly: true, secure: config.cookieSecure, sameSite: 'lax', path: '/', maxAge: PLAYER_TTL });

async function requireMafiaPlayer(req: Request, _res: Response, next: NextFunction) {
  const p = await mafiaPlayerFromToken(req.cookies?.[MAFIA_COOKIE]);
  if (!p) return next(new AppError(401, 'NO_MAFIA_SESSION', 'Please join the Mafia game first'));
  req.mafiaPlayer = p;
  next();
}
const qrSvg = (url: string) => QRCode.toString(url, { type: 'svg', margin: 1, errorCorrectionLevel: 'M', color: { dark: '#0B1B3A', light: '#FFFFFF' } });

/* =============================== God (host) API: /api/mafia/host =============================== */
export const mafiaHostRouter = Router();
mafiaHostRouter.use(requireAdmin);
const gid = (req: Request) => id.parse(req.params.id);
const ip = clientIp;

mafiaHostRouter.get('/games', async (req, res) => {
  const archived = String(req.query.archived ?? '') === '1' || String(req.query.archived ?? '') === 'true';
  res.json({ games: await svc.listGames(req.admin!.id, { archived }) });
});
mafiaHostRouter.post('/games', async (req, res) => { res.status(201).json(await svc.createGame(req.admin!.id, s.create.parse(req.body), ip(req))); });
mafiaHostRouter.get('/games/:id', async (req, res) => { res.json(await views.godView(gid(req), req.admin!.id, baseUrl(req))); });
mafiaHostRouter.patch('/games/:id/settings', async (req, res) => { await svc.updateSettings(gid(req), req.admin!.id, s.update.parse(req.body) as any, ip(req)); res.json({ ok: true }); });
mafiaHostRouter.delete('/games/:id', async (req, res) => { await svc.deleteGame(gid(req), req.admin!.id, ip(req)); res.json({ ok: true }); });
mafiaHostRouter.post('/games/:id/restore', async (req, res) => { await svc.restoreGame(gid(req), req.admin!.id, ip(req)); res.json({ ok: true }); });
mafiaHostRouter.delete('/games/:id/purge', async (req, res) => { await svc.purgeGame(gid(req), req.admin!.id, ip(req)); res.json({ ok: true }); });
mafiaHostRouter.get('/games/:id/cohosts', async (req, res) => { res.json(await svc.listCohosts(gid(req), req.admin!.id)); });
mafiaHostRouter.post('/games/:id/cohosts', async (req, res) => {
  const email = z.string().trim().email().max(190).transform((s) => s.toLowerCase()).parse(req.body?.email);
  await svc.addCohost(gid(req), req.admin!.id, email, ip(req));
  res.status(201).json({ ok: true });
});
mafiaHostRouter.delete('/games/:id/cohosts/:adminId', async (req, res) => {
  await svc.removeCohost(gid(req), req.admin!.id, id.parse(req.params.adminId), ip(req));
  res.json({ ok: true });
});
mafiaHostRouter.delete('/games/:id/players/:playerId', async (req, res) => { await svc.removePlayer(gid(req), id.parse(req.params.playerId), req.admin!.id, ip(req)); res.json({ ok: true }); });
mafiaHostRouter.post('/games/:id/players/:playerId/recovery-code', async (req, res) => { res.json({ recoveryCode: await svc.resetRecoveryCode(gid(req), id.parse(req.params.playerId), req.admin!.id, ip(req)) }); });
mafiaHostRouter.post('/games/:id/start', async (req, res) => { await svc.startGame(gid(req), req.admin!.id, ip(req)); res.json({ ok: true }); });
mafiaHostRouter.post('/games/:id/night', async (req, res) => { res.json(await svc.beginNight(gid(req), req.admin!.id, ip(req))); });
mafiaHostRouter.post('/games/:id/next', async (req, res) => { res.json(await svc.nextStep(gid(req), req.admin!.id, s.step.parse(req.body) as any, ip(req))); });
mafiaHostRouter.post('/games/:id/previous', async (req, res) => { const b = s.step.parse(req.body); res.json(await svc.previousStep(gid(req), req.admin!.id, b, ip(req))); });
mafiaHostRouter.post('/games/:id/repeat', async (req, res) => { res.json(await svc.repeatNarration(gid(req), req.admin!.id, ip(req))); });
mafiaHostRouter.post('/games/:id/pause', async (req, res) => { await svc.setPaused(gid(req), req.admin!.id, true, ip(req)); res.json({ ok: true }); });
mafiaHostRouter.post('/games/:id/resume', async (req, res) => { await svc.setPaused(gid(req), req.admin!.id, false, ip(req)); res.json({ ok: true }); });
mafiaHostRouter.post('/games/:id/actions/reset', async (req, res) => { const b = s.reset.parse(req.body); await svc.resetAction(gid(req), req.admin!.id, b.role, b.reason, ip(req)); res.json({ ok: true }); });
mafiaHostRouter.post('/games/:id/discussion', async (req, res) => { await svc.startDiscussion(gid(req), req.admin!.id, ip(req)); res.json({ ok: true }); });
mafiaHostRouter.post('/games/:id/voting/start', async (req, res) => { await svc.startVoting(gid(req), req.admin!.id, ip(req)); res.json({ ok: true }); });
mafiaHostRouter.post('/games/:id/voting/close', async (req, res) => { await svc.closeVoting(gid(req), req.admin!.id, ip(req)); res.json({ ok: true }); });
mafiaHostRouter.post('/games/:id/voting/reveal', async (req, res) => { res.json(await svc.revealVotes(gid(req), req.admin!.id, ip(req))); });
mafiaHostRouter.post('/games/:id/voting/revote', async (req, res) => { await svc.startRevote(gid(req), req.admin!.id, ip(req)); res.json({ ok: true }); });
mafiaHostRouter.post('/games/:id/voting/tie-override', async (req, res) => { res.json(await svc.tieOverride(gid(req), req.admin!.id, s.tie.parse(req.body), ip(req))); });
mafiaHostRouter.post('/games/:id/voting/record', async (req, res) => { res.json(await svc.recordInPersonDayVote(gid(req), req.admin!.id, s.dayVote.parse(req.body), ip(req))); });
mafiaHostRouter.post('/games/:id/players/:playerId/eliminate', async (req, res) => { res.json(await svc.manualEliminate(gid(req), req.admin!.id, id.parse(req.params.playerId), s.reason.parse(req.body).reason, ip(req))); });
mafiaHostRouter.post('/games/:id/players/:playerId/restore', async (req, res) => { res.json(await svc.restorePlayer(gid(req), req.admin!.id, id.parse(req.params.playerId), s.reason.parse(req.body).reason, ip(req))); });
mafiaHostRouter.post('/games/:id/tv-narration', async (req, res) => { await svc.setTvNarration(gid(req), req.admin!.id, s.tv.parse(req.body).show, ip(req)); res.json({ ok: true }); });
mafiaHostRouter.post('/games/:id/end', async (req, res) => { const b = s.end.parse(req.body); await svc.endByHost(gid(req), req.admin!.id, b.reason ?? '', ip(req)); res.json({ ok: true }); });
mafiaHostRouter.post('/games/:id/reveal-roles', async (req, res) => { await svc.revealAllRoles(gid(req), req.admin!.id, ip(req)); res.json({ ok: true }); });
mafiaHostRouter.post('/games/:id/play-again', async (req, res) => { await svc.playAgain(gid(req), req.admin!.id, ip(req)); res.json({ ok: true }); });
mafiaHostRouter.get('/games/:id/history', async (req, res) => { await loadOwned(getPool(), gid(req), req.admin!.id); res.json({ events: await views.history(gid(req), { god: true }) }); });
mafiaHostRouter.get('/games/:id/results.csv', async (req, res) => {
  await loadOwned(getPool(), gid(req), req.admin!.id);
  const { filename, body } = await views.resultsCsv(gid(req));
  res.type('text/csv; charset=utf-8').set('Content-Disposition', `attachment; filename="${filename}"`).send(body);
});
mafiaHostRouter.get('/games/:id/results.xlsx', async (req, res) => {
  await loadOwned(getPool(), gid(req), req.admin!.id);
  const { filename, body } = await views.resultsXlsx(gid(req));
  res.type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    .set('Content-Disposition', `attachment; filename="${filename}"`).send(body);
});
mafiaHostRouter.get('/games/:id/results.pdf', async (req, res) => {
  await loadOwned(getPool(), gid(req), req.admin!.id);
  const { filename, body } = await views.resultsPdf(gid(req));
  res.type('application/pdf').set('Content-Disposition', `attachment; filename="${filename}"`).send(body);
});
mafiaHostRouter.get('/games/:id/results', async (req, res) => { await loadOwned(getPool(), gid(req), req.admin!.id); res.json(await views.results(gid(req))); });
/* Practice mode (God only; practice players only) */
mafiaHostRouter.post('/games/:id/practice-players', async (req, res) => { res.status(201).json(await practice.addPracticePlayers(gid(req), req.admin!.id, s.practiceCount.parse(req.body).count, ip(req))); });
mafiaHostRouter.post('/games/:id/practice-act', async (req, res) => { res.json(await practice.practiceAct(gid(req), req.admin!.id, ip(req))); });
mafiaHostRouter.post('/games/:id/players/:playerId/practice-session', async (req, res) => {
  const code = await practice.practiceSessionCode(gid(req), req.admin!.id, id.parse(req.params.playerId), ip(req));
  // Points at the API (it sets the phone's session cookie), which then redirects to the web app.
  res.json({ url: `${apiUrl(req)}/api/mafia/practice/enter?code=${encodeURIComponent(code)}` });
});
mafiaHostRouter.get('/games/:id/qr.svg', async (req, res) => {
  const view = await views.godView(gid(req), req.admin!.id, baseUrl(req));
  res.type('image/svg+xml').set('Cache-Control', 'no-store').send(await qrSvg(view.joinUrl));
});

/* =============================== Players + TV: /api/mafia =============================== */
export const mafiaPublicRouter = Router();

mafiaPublicRouter.get('/join-info/:code', async (req, res) => {
  const code = String(req.params.code).toUpperCase();
  if (!/^[A-Z0-9]{8}$/.test(code)) throw new AppError(404, 'NOT_FOUND', 'Game not found');
  const [g] = await query<any>(getPool(), 'SELECT title, status, joining_open FROM mafia_games WHERE code = ?', [code]);
  if (!g) throw new AppError(404, 'NOT_FOUND', 'Game not found');
  res.json({ title: g.title, status: g.status, joiningOpen: !!g.joining_open });
});
/** Existing Bingo identity on this phone (name only), so the guest does not create a second identity. */
mafiaPublicRouter.get('/identity', async (req, res) => { res.json({ bingo: await svc.bingoIdentity(req.cookies?.[PLAYER_COOKIE]).then((b) => (b ? { name: b.name } : null)) }); });
/** PIN joins always work — site visibility only affects homepage listing, not join by PIN. */
mafiaPublicRouter.post('/join', guessGuard('mafia', 'join', mafiaPinIsLive), async (req, res) => {
  const r = await svc.joinGame(s.join.parse(req.body), req.cookies?.[PLAYER_COOKIE], ip(req));
  setCookie(res, r.token);
  res.status(201).json({ name: r.name, recoveryCode: r.recoveryCode });
});
mafiaPublicRouter.post('/recover', guessGuard('mafia', 'recover', mafiaPinIsLive), async (req, res) => {
  const r = await svc.recoverPlayer(s.recover.parse(req.body), ip(req));
  setCookie(res, r.token);
  res.json({ ok: true });
});
mafiaPublicRouter.post('/leave', (_req, res) => { res.clearCookie(MAFIA_COOKIE, { path: '/' }); res.json({ ok: true }); });

mafiaPublicRouter.get('/me', limits.player, requireMafiaPlayer, async (req, res) => { res.json(await views.playerView(req.mafiaPlayer!)); });
mafiaPublicRouter.post('/me/role-seen', limits.player, requireMafiaPlayer, async (req, res) => { await svc.markRoleSeen(req.mafiaPlayer!); res.json({ ok: true }); });
mafiaPublicRouter.post('/me/mafia-target', limits.player, requireMafiaPlayer, async (req, res) => { res.json(await svc.mafiaVote(req.mafiaPlayer!, s.target.parse(req.body).targetId, ip(req))); });
mafiaPublicRouter.post('/me/protect', limits.player, requireMafiaPlayer, async (req, res) => { res.json(await svc.doctorProtect(req.mafiaPlayer!, s.target.parse(req.body).targetId, ip(req))); });
mafiaPublicRouter.post('/me/investigate', limits.player, requireMafiaPlayer, async (req, res) => { res.json(await svc.detectiveInvestigate(req.mafiaPlayer!, s.target.parse(req.body).targetId, ip(req))); });
mafiaPublicRouter.post('/me/vote', limits.player, requireMafiaPlayer, async (req, res) => { res.json(await svc.castVote(req.mafiaPlayer!, s.target.parse(req.body).targetId, ip(req))); });
mafiaPublicRouter.post('/me/chat', limits.player, requireMafiaPlayer, async (req, res) => { await svc.sendMafiaChat(req.mafiaPlayer!, s.chat.parse(req.body).text); res.json({ ok: true }); });
mafiaPublicRouter.get('/me/results', limits.player, requireMafiaPlayer, async (req, res) => {
  const g = await loadGame(getPool(), req.mafiaPlayer!.game_id);
  if (g.status !== 'ENDED') throw new AppError(409, 'NOT_ENDED', 'Results are available when the game ends.');
  res.json(await views.results(g.id));
});

/** Single-use practice link from God Mode: sets the player cookie, then opens the phone screen. */
mafiaPublicRouter.get('/practice/enter', limits.practice, async (req, res) => {
  const parsed = s.enterCode.safeParse(String(req.query.code ?? ''));
  const token = parsed.success ? await practice.redeemPracticeCode(parsed.data) : null;
  if (!token) { res.status(410).type('text/plain').send('This practice link has expired or was already used. Open a new one from God Mode.'); return; }
  setCookie(res, token);
  res.set('Cache-Control', 'no-store').redirect(302, `${baseUrl(req)}/mafia/play`);
});
mafiaPublicRouter.get('/tv/:token/state', async (req, res) => { res.json(await views.tvView(tvToken(req.params.token), baseUrl(req))); });
mafiaPublicRouter.get('/tv/:token/results', async (req, res) => {
  const gameId = await gameIdByToken(tvToken(req.params.token));
  res.json(await views.results(gameId));
});
mafiaPublicRouter.get('/tv/:token/qr.svg', async (req, res) => {
  const view = await views.tvView(tvToken(req.params.token), baseUrl(req));
  if (!view.joinUrl) throw new AppError(404, 'NOT_FOUND', 'Joining is closed');
  res.type('image/svg+xml').set('Cache-Control', 'no-store').send(await qrSvg(view.joinUrl));
});
