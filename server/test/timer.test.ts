import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import mysql from 'mysql2/promise';
import { HttpClient } from '../scripts/lib/client';
import { hostClient, startServer } from './helpers';
import { config } from '../src/config';
import { getPool, query } from '../src/db/pool';
import { remainingMs } from '../src/mafia/views';
import { formatClock, secondsLeft } from '../../client/src/lib/timer';

describe('timer maths (client + server)', () => {
  it('formats m:ss, and h:mm:ss only from one hour', () => {
    expect(formatClock(0)).toBe('0:00');
    expect(formatClock(9)).toBe('0:09');
    expect(formatClock(180)).toBe('3:00');
    expect(formatClock(3599)).toBe('59:59');
    expect(formatClock(3600)).toBe('1:00:00');
    expect(formatClock(3723)).toBe('1:02:03');
    expect(formatClock(-5)).toBe('0:00');
  });
  it('counts down from the server value, freezes while paused, caps at the configured length, stops at 0', () => {
    expect(secondsLeft(null, 0, 0, false)).toBeNull();
    expect(secondsLeft(180_000, 1000, 1000, false, 180_000)).toBe(180);
    expect(secondsLeft(180_000, 1000, 11_000, false, 180_000)).toBe(170);
    expect(secondsLeft(180_000, 1000, 500_000, false, 180_000)).toBe(0);
    expect(secondsLeft(60_000, 1000, 50_000, true, 180_000)).toBe(60);
    // A bogus value (e.g. the old 5 h 30 min time-zone skew) can never show more than the configured minutes.
    expect(secondsLeft(19_800_000 + 180_000, 0, 0, false, 180_000)).toBe(180);
    expect(secondsLeft(1, 0, 0, false)).toBe(1);
  });
  it('server remainingMs: frozen at the pause moment, clamped to [0, max]', () => {
    const now = Date.parse('2026-01-01T10:00:00Z');
    expect(remainingMs(null, { is_paused: 0 }, 180, now)).toBeNull();
    expect(remainingMs(new Date(now + 90_000), { is_paused: 0 }, 180, now)).toBe(90_000);
    expect(remainingMs(new Date(now + 90_000), { is_paused: 1, paused_at: new Date(now - 30_000) }, 180, now)).toBe(120_000);
    expect(remainingMs(new Date(now + 5.5 * 3600_000), { is_paused: 0 }, 180, now)).toBe(180_000);
    expect(remainingMs(new Date(now - 1000), { is_paused: 0 }, 180, now)).toBe(0);
  });
});

describe('root cause: MySQL session time zone vs mysql2 UTC parsing', () => {
  it('an IST session stores CURRENT_TIMESTAMP 5 h 30 min "ahead"; the app forces UTC on every connection', async () => {
    const conn = await mysql.createConnection({ host: config.DB_HOST, port: config.DB_PORT, user: config.DB_USER, password: config.DB_PASSWORD, database: config.DB_NAME, timezone: 'Z' });
    try {
      await conn.query("SET time_zone = '+05:30'"); // what a MySQL server running in India does by default
      const [[ist]] = await conn.query<any[]>('SELECT CURRENT_TIMESTAMP(3) + INTERVAL 180 SECOND AS e');
      const skewMin = Math.round((new Date(ist.e).getTime() - Date.now()) / 60_000);
      expect(skewMin).toBe(333); // 330 min skew + 3 min timer = the "330:50" seen on the phone
      await conn.query("SET time_zone = '+00:00'");
      const [[utc]] = await conn.query<any[]>('SELECT CURRENT_TIMESTAMP(3) + INTERVAL 180 SECOND AS e');
      expect(Math.round((new Date(utc.e).getTime() - Date.now()) / 1000)).toBeLessThanOrEqual(181);
    } finally { await conn.end(); }
    const conns = await Promise.all([1, 2, 3].map(() => getPool().getConnection()));
    try {
      for (const c of conns) { const [[r]] = await c.query<any[]>('SELECT @@session.time_zone AS tz'); expect(r.tz).toBe('+00:00'); }
    } finally { conns.forEach((c) => c.release()); }
  });
});

describe('Day discussion timer, end to end', () => {
  let srv: Awaited<ReturnType<typeof startServer>>;
  let god: HttpClient;
  beforeAll(async () => { srv = await startServer(); god = await hostClient(srv.base); });
  afterAll(async () => { await srv.close(); });
  const H = (id: number, p = '') => `/api/mafia/host/games/${id}${p}`;
  const gv = async (id: number) => (await god.get(H(id))).data;

  it('never exceeds the configured minutes; pause freezes it, resume continues; TV and phones agree', async () => {
    const created = await god.post('/api/mafia/host/games', {
      title: 'Timer', totalPlayers: 6, mafiaCount: 1, doctorCount: 1, detectiveCount: 1, discussionSeconds: 180, votingSeconds: 60,
      roleRevealEnabled: true, doctorSelfSaveEnabled: true, doctorConsecutiveProtectionEnabled: false, tieRule: 'REVOTE_THEN_NONE',
      selfVoteEnabled: false, voteChangeEnabled: true, mafiaChatEnabled: false, mafiaDecisionRule: 'MAJORITY',
    });
    const id = created.data.id as number;
    await god.post(H(id, '/practice-players'), { count: 6 });
    await god.post(H(id, '/start'));
    await god.post(H(id, '/night'));
    for (let i = 0; i < 20 && (await gv(id)).game.phase !== 'DAY'; i++) {
      await god.post(H(id, '/practice-act'));
      const s = await gv(id);
      await god.post(H(id, '/next'), { expectedNight: s.game.night, expectedIndex: s.game.instructionIndex });
    }
    expect((await gv(id)).game.phase).toBe('DAY');
    expect((await god.post(H(id, '/discussion'))).status).toBe(200);
    let s = await gv(id);
    expect(s.game.timerTotalMs).toBe(180_000);
    expect(s.game.timerRemainingMs).toBeLessThanOrEqual(180_000);
    expect(s.game.timerRemainingMs).toBeGreaterThan(175_000);
    const tv = (await new HttpClient(srv.base).get(`/api/mafia/tv/${s.game.displayToken}/state`)).data;
    expect(Math.abs(tv.game.timerRemainingMs - s.game.timerRemainingMs)).toBeLessThan(2000);
    // Server end time agrees with the server clock (no 5 h 30 min skew).
    expect(new Date(s.game.timerEndsAt).getTime() - new Date(s.serverNow).getTime()).toBeLessThanOrEqual(180_000);

    await god.post(H(id, '/pause'));
    const p1 = (await gv(id)).game.timerRemainingMs;
    await new Promise((r) => setTimeout(r, 1200));
    const p2 = (await gv(id)).game.timerRemainingMs;
    expect(p2).toBe(p1);
    await god.post(H(id, '/resume'));
    s = await gv(id);
    expect(s.game.timerRemainingMs).toBeLessThanOrEqual(p1);
    expect(p1 - s.game.timerRemainingMs).toBeLessThan(1500);
  });
});
