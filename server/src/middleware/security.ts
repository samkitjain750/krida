import type { NextFunction, Request, Response } from 'express';
import rateLimit, { ipKeyGenerator, type Options } from 'express-rate-limit';
import { config } from '../config.js';
import { AppError } from '../lib/errors.js';
import { ADMIN_COOKIE, PLAYER_COOKIE } from '../lib/cookies.js';
import { adminFromToken } from '../services/admins.js';
import { playerFromToken, type PlayerRow } from '../services/players.js';
import { ZodError } from 'zod';

declare global {
  namespace Express {
    interface Request {
      admin?: { id: number; email: string; name: string; guest: boolean };
      player?: PlayerRow;
    }
  }
}

export const clientIp = (req: Request) => (req.ip ?? req.socket.remoteAddress ?? null);

const trimSlash = (s: string) => s.replace(/\/$/, '');
/** Where the web app lives: join / QR / TV / "open phone" links are built from this, never from the API host. */
export function baseUrl(req: Request) {
  return trimSlash(config.clientOrigins[0] ?? config.PUBLIC_URL ?? `${req.protocol}://${req.get('host')}`);
}
/** This API's own public URL (for links that must hit the API first, e.g. practice-phone sessions). */
export function apiUrl(req: Request) {
  return trimSlash(config.API_PUBLIC_URL ?? `${req.protocol}://${req.get('host')}`);
}

/**
 * CORS for the split-origin deployment (web app and API on different hosts of the same site).
 * Exact allow-list from CLIENT_ORIGIN, credentials allowed, no wildcard. Requests from any other
 * origin get no CORS headers, and state-changing ones are refused outright.
 */
export function cors(req: Request, res: Response, next: NextFunction) {
  const origin = req.get('origin');
  if (!origin || !config.clientOrigins.length) return next(); // no allow-list configured: same-origin only, as before
  const allowed = config.clientOrigins.includes(origin);
  if (allowed) {
    res.vary('Origin');
    res.set('Access-Control-Allow-Origin', origin);
    res.set('Access-Control-Allow-Credentials', 'true');
    if (req.method === 'OPTIONS') {
      res.set('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE');
      res.set('Access-Control-Allow-Headers', 'content-type,x-krida-request');
      res.set('Access-Control-Max-Age', '600');
      return res.status(204).end();
    }
    return next();
  }
  // Same-origin requests (dev proxy, single-origin set-ups) carry their own origin: allow them.
  const self = `${req.protocol}://${req.get('host')}`;
  if (origin === self) return next();
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (!['GET', 'HEAD'].includes(req.method)) return next(new AppError(403, 'ORIGIN', 'Requests from this site are not allowed'));
  next();
}

/**
 * CSRF defence: every state-changing API call must carry a custom header. Browsers cannot send
 * custom headers cross-origin without a CORS preflight, and only CLIENT_ORIGIN passes it.
 */
export function requireCsrfHeader(req: Request, _res: Response, next: NextFunction) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  if (req.get('x-krida-request') !== '1') return next(new AppError(403, 'CSRF', 'Missing request header'));
  next();
}

export async function requireAdmin(req: Request, _res: Response, next: NextFunction) {
  const admin = await adminFromToken(req.cookies?.[ADMIN_COOKIE]);
  if (!admin) return next(new AppError(401, 'UNAUTHORIZED', 'Please sign in as host'));
  req.admin = admin;
  next();
}

/** Site-wide settings (visibility panel) — real admins only, not guest hosts. */
export async function requireFullAdmin(req: Request, _res: Response, next: NextFunction) {
  const admin = await adminFromToken(req.cookies?.[ADMIN_COOKIE]);
  if (!admin) return next(new AppError(401, 'UNAUTHORIZED', 'Please sign in as host'));
  if (admin.guest) return next(new AppError(403, 'GUEST_FORBIDDEN', 'Only the site admin can change this'));
  req.admin = admin;
  next();
}

export async function requirePlayer(req: Request, _res: Response, next: NextFunction) {
  const player = await playerFromToken(req.cookies?.[PLAYER_COOKIE]);
  if (!player) return next(new AppError(401, 'NO_PLAYER_SESSION', 'Please join the game first'));
  req.player = player;
  next();
}

const limiter = (opts: Partial<Options>) =>
  rateLimit({
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    skip: () => config.rateLimitDisabled,
    handler: (_req, res) => res.status(429).json({ error: { code: 'RATE_LIMITED', message: 'Too many attempts. Please wait a moment and try again.' } }),
    ...opts,
  });

export const limits = {
  api: limiter({ windowMs: 60_000, limit: 1500 }), // generous: ~30 phones may share one hotel Wi-Fi IP
  // Host login and PIN / recovery guessing use failure-only counters (see guess-limit.ts):
  // a shared venue IP must never lock out guests with the right PIN or the host with the right password.
  practice: limiter({ windowMs: 10 * 60_000, limit: 120 }), // single-use practice links (unguessable codes)
  player: limiter({ windowMs: 60_000, limit: 240, keyGenerator: (req) => `p:${req.cookies?.[PLAYER_COOKIE] ?? ipKeyGenerator(req.ip ?? '')}` }),
  claims: limiter({ windowMs: 60_000, limit: 20, keyGenerator: (req) => `c:${req.cookies?.[PLAYER_COOKIE] ?? ipKeyGenerator(req.ip ?? '')}` }),
};

export function errorHandler(err: any, _req: Request, res: Response, _next: NextFunction) {
  if (err instanceof ZodError) {
    const first = err.issues[0];
    return res.status(400).json({ error: { code: 'VALIDATION', message: first?.message ?? 'Invalid input', issues: err.issues.map((i) => ({ path: i.path.join('.'), message: i.message })) } });
  }
  if (err instanceof AppError) {
    return res.status(err.status).json({ error: { code: err.code, message: err.message, details: err.details } });
  }
  if (err?.type === 'entity.parse.failed') return res.status(400).json({ error: { code: 'BAD_JSON', message: 'Invalid JSON body' } });
  if (err?.code === 'ER_DUP_ENTRY') return res.status(409).json({ error: { code: 'DUPLICATE', message: 'That action was already recorded' } });
  console.error('[error]', err);
  res.status(500).json({ error: { code: 'INTERNAL', message: 'Something went wrong. Please try again.' } });
}
