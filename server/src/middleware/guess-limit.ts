import type { NextFunction, Request, Response } from 'express';
import { ipKeyGenerator } from 'express-rate-limit';
import { config } from '../config.js';

/**
 * Failure-only counters for PIN / recovery-code / password guessing.
 *
 * Why not express-rate-limit for these: a whole venue usually shares ONE public IP, so an
 * IP-wide budget lets a few guests' typos lock out everybody (incl. guests with the right PIN),
 * and its in-flight counting refused genuine simultaneous joins. Here only *failed* attempts are
 * counted (after the response is known), a request carrying a live game PIN is never blocked by
 * the IP budget, and recovery-code guesses are limited per game PIN + name.
 */
export class FailureCounter {
  private hits = new Map<string, number[]>();
  constructor(readonly windowMs: number, readonly limit: number, private now: () => number = Date.now) {}
  private live(key: string) {
    const cutoff = this.now() - this.windowMs;
    const arr = (this.hits.get(key) ?? []).filter((t) => t > cutoff);
    if (arr.length) this.hits.set(key, arr); else this.hits.delete(key);
    return arr;
  }
  count(key: string) { return this.live(key).length; }
  blocked(key: string) { return this.count(key) >= this.limit; }
  /** Seconds until the oldest failure leaves the window (for Retry-After). */
  retryAfter(key: string) { const arr = this.live(key); return arr.length ? Math.max(1, Math.ceil((arr[0] + this.windowMs - this.now()) / 1000)) : 0; }
  /** Time of the most recent failure (ms) or 0. */
  last(key: string) { const arr = this.live(key); return arr.at(-1) ?? 0; }
  fail(key: string) { const arr = this.live(key); arr.push(this.now()); this.hits.set(key, arr); if (this.hits.size > 50_000) this.prune(); }
  reset(key: string) { this.hits.delete(key); }
  prune() { for (const k of [...this.hits.keys()]) this.live(k); }
  clear() { this.hits.clear(); }
}

const ipOf = (req: Request) => ipKeyGenerator(req.ip ?? req.socket.remoteAddress ?? '');
const normName = (n: unknown) => (typeof n === 'string' ? n.normalize('NFC').trim().replace(/\s+/g, ' ').toLocaleLowerCase() : '');

export const LIMITS = {
  /** Wrong PINs / unknown game per IP. Generous because ~30–60 phones share a venue IP; a live PIN always passes. */
  ipGuesses: new FailureCounter(10 * 60_000, 300),
  /** Wrong recovery codes for one player (PIN + name). 4-digit code ⇒ 10 tries per 10 min is plenty for a human. */
  recovery: new FailureCounter(10 * 60_000, 10),
  /** Host login failures per email + IP. Above the limit, one attempt per 30 s is still checked so the real host gets in. */
  loginEmailIp: new FailureCounter(15 * 60_000, 10),
  /** Host login failures per email across all IPs (distributed guessing): then one attempt per 30 s. */
  loginEmail: new FailureCounter(60 * 60_000, 100),
};
export const LOGIN_THROTTLE = { ms: 30_000 };

export function resetGuessLimits() { for (const c of Object.values(LIMITS)) c.clear(); }

const tooMany = (res: Response, seconds: number, message: string) => {
  if (seconds > 0) res.set('Retry-After', String(seconds));
  res.status(429).json({ error: { code: 'RATE_LIMITED', message, retryAfter: seconds } });
};
const minutes = (s: number) => (s <= 60 ? 'a minute' : `${Math.ceil(s / 60)} minutes`);

/** Record a failure after the handler has answered (404 = unknown PIN / wrong code; 401 = wrong password). */
function onFinish(res: Response, failStatuses: number[], cb: () => void) {
  res.on('finish', () => { if (failStatuses.includes(res.statusCode)) cb(); });
}

/**
 * Guard for join / recover endpoints.
 * @param pinIsLive returns true when the submitted PIN belongs to a game that still accepts joins / recovery.
 */
export function guessGuard(kind: 'bingo' | 'mafia' | 'npat' | 'ocho' | 'practice', mode: 'join' | 'recover', pinIsLive: (pin: string) => Promise<boolean>) {
  return async (req: Request, res: Response, next: NextFunction) => {
    if (config.rateLimitDisabled) return next();
    try {
      const ip = `${kind}:${ipOf(req)}`;
      const pin = typeof req.body?.pin === 'string' && /^\d{6}$/.test(req.body.pin) ? req.body.pin : null;
      const live = pin ? await pinIsLive(pin) : false;
      if (mode === 'recover' && pin) {
        const rk = `${kind}:${pin}:${normName(req.body?.name)}`;
        if (LIMITS.recovery.blocked(rk)) {
          const s = LIMITS.recovery.retryAfter(rk);
          return tooMany(res, s, `Too many wrong codes for this name. Please wait ${minutes(s)} or ask the host for a new code.`);
        }
        onFinish(res, [404], () => { LIMITS.recovery.fail(rk); if (!live) LIMITS.ipGuesses.fail(ip); });
        return next();
      }
      // A correct, live PIN is never blocked by the shared IP budget.
      if (!live && LIMITS.ipGuesses.blocked(ip)) {
        const s = LIMITS.ipGuesses.retryAfter(ip);
        return tooMany(res, s, `Too many wrong PINs from this network. Please check the PIN on the TV and try again in ${minutes(s)}.`);
      }
      onFinish(res, [404], () => LIMITS.ipGuesses.fail(ip));
      next();
    } catch (e) { next(e); }
  };
}

/** Host login guard: per email+IP and per email; above the limit one attempt per 30 s is still verified. */
export function loginGuard(req: Request, res: Response, next: NextFunction) {
  if (config.rateLimitDisabled) return next();
  const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  const k1 = `${email}|${ipOf(req)}`;
  const over = LIMITS.loginEmailIp.blocked(k1) || LIMITS.loginEmail.blocked(email);
  if (over) {
    const last = Math.max(LIMITS.loginEmailIp.last(k1), LIMITS.loginEmail.last(email));
    const wait = Math.ceil((last + LOGIN_THROTTLE.ms - Date.now()) / 1000);
    if (wait > 0) return tooMany(res, wait, `Too many failed sign-ins. Please wait ${wait} seconds and try again.`);
  }
  res.on('finish', () => {
    if (res.statusCode === 401) { LIMITS.loginEmailIp.fail(k1); LIMITS.loginEmail.fail(email); }
    else if (res.statusCode === 200) { LIMITS.loginEmailIp.reset(k1); }
  });
  next();
}
