import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { ipKeyGenerator } from 'express-rate-limit';
import { HttpClient } from '../scripts/lib/client';
import { ADMIN, callN, createGame, forceSequence, hostClient, joinPlayer, startServer } from './helpers';
import { config } from '../src/config';
import { FailureCounter, LIMITS, LOGIN_THROTTLE, resetGuessLimits } from '../src/middleware/guess-limit';
import { csvCell } from '../src/lib/csv';

let srv: Awaited<ReturnType<typeof startServer>>;
let host: HttpClient;
beforeAll(async () => { srv = await startServer(); host = await hostClient(srv.base); });
afterAll(async () => { await srv.close(); });
const IP = (kind: string) => `${kind}:${ipKeyGenerator('127.0.0.1')}`;
const MAFIA_CFG = {
  title: 'Fixes Mafia', totalPlayers: 6, mafiaCount: 2, doctorCount: 1, detectiveCount: 1, discussionSeconds: 180, votingSeconds: 60,
  roleRevealEnabled: true, doctorSelfSaveEnabled: true, doctorConsecutiveProtectionEnabled: false, tieRule: 'REVOTE_THEN_NONE',
  selfVoteEnabled: false, voteChangeEnabled: true, mafiaChatEnabled: true, mafiaDecisionRule: 'MAJORITY',
};

describe('accented names (NFC before validation)', () => {
  it('accepts decomposed (NFD) accents in Bingo and stores them composed (NFC)', async () => {
    const g = await createGame(host, { name: 'NFC' });
    const nfd = 'Nguyễn Văn An'.normalize('NFD');
    expect(nfd).not.toBe('Nguyễn Văn An');
    const { res } = await joinPlayer(srv.base, g.pin, nfd);
    expect(res.status).toBe(201);
    const st = (await host.get(`/api/host/games/${g.id}`)).data;
    expect(st.players.map((p: any) => p.name)).toContain('Nguyễn Văn An');
    // the composed form is now a duplicate of the decomposed one
    expect((await joinPlayer(srv.base, g.pin, 'Nguyễn Văn An')).res.data.error.code).toBe('NAME_TAKEN');
  });
  it('accepts decomposed accents in Mafia join and recovery', async () => {
    const r = await host.post('/api/mafia/host/games', MAFIA_CFG);
    const st = (await host.get(`/api/mafia/host/games/${r.data.id}`)).data;
    const c = new HttpClient(srv.base);
    const j = await c.post('/api/mafia/join', { pin: st.pin, name: 'Trần Thị Bình'.normalize('NFD') });
    expect(j.status).toBe(201);
    expect(j.data.name).toBe('Trần Thị Bình');
    const rec = await new HttpClient(srv.base).post('/api/mafia/recover', { pin: st.pin, name: 'Trần Thị Bình'.normalize('NFD'), recoveryCode: j.data.recoveryCode });
    expect(rec.status).toBe(200);
  });
});

describe('guess limits (rate limiting ON)', () => {
  beforeAll(() => { config.rateLimitDisabled = false; });
  afterEach(() => resetGuessLimits());
  afterAll(() => { config.rateLimitDisabled = true; resetGuessLimits(); });

  it('FailureCounter counts only inside its window', () => {
    let now = 0; const c = new FailureCounter(1000, 2, () => now);
    c.fail('k'); c.fail('k'); expect(c.blocked('k')).toBe(true);
    now = 1500; expect(c.blocked('k')).toBe(false);
  });

  it('a venue full of wrong PINs never blocks a guest with the correct PIN (Bingo + Mafia)', async () => {
    const g = await createGame(host, { name: 'Venue' });
    for (let i = 0; i < LIMITS.ipGuesses.limit; i++) { LIMITS.ipGuesses.fail(IP('bingo')); LIMITS.ipGuesses.fail(IP('mafia')); }
    const wrong = await new HttpClient(srv.base).post('/api/player/join', { pin: g.pin === '000000' ? '000001' : '000000', name: 'Typo' });
    expect(wrong.status).toBe(429);
    expect(wrong.data.error.message).toMatch(/wrong PINs/);
    expect((await joinPlayer(srv.base, g.pin, 'Correct Pin')).res.status).toBe(201);
    const m = await host.post('/api/mafia/host/games', MAFIA_CFG);
    const mpin = (await host.get(`/api/mafia/host/games/${m.data.id}`)).data.pin;
    expect((await new HttpClient(srv.base).post('/api/mafia/join', { pin: mpin, name: 'Mafia Guest' })).status).toBe(201);
  });

  it('counts real wrong-PIN responses (404) and not successful joins', async () => {
    const g = await createGame(host, { name: 'Count' });
    await new HttpClient(srv.base).post('/api/player/join', { pin: g.pin === '999999' ? '999998' : '999999', name: 'Typo' });
    await joinPlayer(srv.base, g.pin, 'Okay');
    expect(LIMITS.ipGuesses.count(IP('bingo'))).toBe(1);
  });

  it('50 simultaneous joins from one IP all succeed', async () => {
    const g = await createGame(host, { name: 'Rush', maxPlayers: 60 });
    const rs = await Promise.all(Array.from({ length: 50 }, (_, i) => joinPlayer(srv.base, g.pin, `Rush ${i + 1}`)));
    expect(rs.filter((r) => r.res.status === 201)).toHaveLength(50);
  });

  it('limits recovery-code guesses per game PIN + name, not for other names', async () => {
    const g = await createGame(host, { name: 'Recover' });
    const a = await joinPlayer(srv.base, g.pin, 'Linh');
    const b = await joinPlayer(srv.base, g.pin, 'Minh');
    const wrongCode = (c: string) => (c === '0000' ? '1111' : '0000');
    for (let i = 0; i < LIMITS.recovery.limit; i++) {
      expect((await new HttpClient(srv.base).post('/api/player/recover', { pin: g.pin, name: 'Linh', recoveryCode: wrongCode(a.res.data.recoveryCode) })).status).toBe(404);
    }
    const locked = await new HttpClient(srv.base).post('/api/player/recover', { pin: g.pin, name: 'linh', recoveryCode: a.res.data.recoveryCode });
    expect(locked.status).toBe(429);
    expect(locked.data.error.message).toMatch(/ask the host/);
    expect((await new HttpClient(srv.base).post('/api/player/recover', { pin: g.pin, name: 'Minh', recoveryCode: b.res.data.recoveryCode })).status).toBe(200);
  });

  it('host login: failures throttle per email+IP, but the correct password still gets through', async () => {
    const old = LOGIN_THROTTLE.ms; LOGIN_THROTTLE.ms = 400;
    try {
      for (let i = 0; i < LIMITS.loginEmailIp.limit; i++) expect((await new HttpClient(srv.base).post('/api/host/login', { email: ADMIN.email, password: `wrong-${i}` })).status).toBe(401);
      const fast = await new HttpClient(srv.base).post('/api/host/login', ADMIN);
      expect(fast.status).toBe(429);
      // a different email on the same IP is not affected
      expect((await new HttpClient(srv.base).post('/api/host/login', { email: 'someone-else@example.com', password: 'x' })).status).toBe(401);
      await new Promise((r) => setTimeout(r, 500));
      expect((await new HttpClient(srv.base).post('/api/host/login', ADMIN)).status).toBe(200);
    } finally { LOGIN_THROTTLE.ms = old; }
  });
});

describe('results CSV', () => {
  it('csvCell escapes quotes/commas and neutralises spreadsheet formulas', () => {
    expect(csvCell('a,b')).toBe('"a,b"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell('=HYPERLINK("x")')).toBe(`"'=HYPERLINK(""x"")"`);
    expect(csvCell('-Minh')).toBe("'-Minh");
  });
  it('Bingo host can download results + players as CSV (owner only)', async () => {
    const g = await createGame(host, { name: 'Soirée CSV', patterns: [{ code: 'FOUR_CORNERS', maxWinners: 1 }] });
    const a = await joinPlayer(srv.base, g.pin, 'Nguyễn Thị Minh Khai');
    await joinPlayer(srv.base, g.pin, '-Trick');
    const grid = (await a.client.get('/api/player/state')).data.ticket.grid;
    await forceSequence(g.id, [grid[0][0], grid[0][4], grid[4][0], grid[4][4]]);
    await host.post(`/api/host/games/${g.id}/status/start`);
    await callN(host, g.id, 4);
    await a.client.post('/api/player/claims', { pattern: 'FOUR_CORNERS' });
    const cid = (await host.get(`/api/host/games/${g.id}`)).data.claims[0].id;
    expect((await host.post(`/api/host/games/${g.id}/claims/${cid}/confirm`)).status).toBe(200);
    await host.post(`/api/host/games/${g.id}/status/complete`);
    const res = await fetch(`${srv.base}/api/host/games/${g.id}/results.csv`, { headers: { cookie: host.cookieHeader() } });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toMatch(/text\/csv/);
    expect(res.headers.get('content-disposition')).toMatch(/Soiree-CSV-results\.csv/);
    const bytes = new Uint8Array(await res.arrayBuffer());
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]); // UTF-8 BOM so Excel shows accented names correctly
    const body = new TextDecoder().decode(bytes);
    expect(body).toMatch(/Four Corners,1,Nguyễn Thị Minh Khai,1,/);
    expect(body).toContain("'-Trick");
    expect((await fetch(`${srv.base}/api/host/games/${g.id}/results.csv`)).status).toBe(401);
  });
  it('Mafia God can download roles + fates as CSV', async () => {
    const r = await host.post('/api/mafia/host/games', { ...MAFIA_CFG, title: 'CSV Mafia' });
    const res = await fetch(`${srv.base}/api/mafia/host/games/${r.data.id}/results.csv`, { headers: { cookie: host.cookieHeader() } });
    expect(res.status).toBe(200);
    expect(await res.text()).toMatch(/Player,Role,Status/);
  });
});

describe('TV tokens', () => {
  it('a malformed TV token is a plain 404 (Bingo + Mafia)', async () => {
    expect((await new HttpClient(srv.base).get('/api/tv/nope/state')).status).toBe(404);
    expect((await new HttpClient(srv.base).get('/api/mafia/tv/nope/state')).status).toBe(404);
  });
});

describe('data retention', () => {
  it('blanks old IPs and removes long-expired host sessions', async () => {
    const { getPool, execute, query } = await import('../src/db/pool');
    const { runRetention } = await import('../src/services/maintenance');
    const db = getPool();
    await execute(db, `INSERT INTO audit_logs (actor_type, action, ip, created_at) VALUES ('SYSTEM', 'OLD_TEST', '10.0.0.1', NOW(3) - INTERVAL 40 DAY), ('SYSTEM', 'NEW_TEST', '10.0.0.2', NOW(3))`);
    const r = await runRetention(30);
    expect(r.auditIpsCleared).toBeGreaterThanOrEqual(1);
    const rows = await query<any>(db, `SELECT action, ip FROM audit_logs WHERE action IN ('OLD_TEST','NEW_TEST') ORDER BY action`);
    expect(rows).toEqual([{ action: 'NEW_TEST', ip: '10.0.0.2' }, { action: 'OLD_TEST', ip: null }]);
  });
});
