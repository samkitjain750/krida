import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { HttpClient } from '../scripts/lib/client';
import { ADMIN, ADMIN2, callN, createGame, forceSequence, hostClient, joinPlayer, socketFor, startServer, waitFor } from './helpers';
import { execute, getPool, query } from '../src/db/pool';
import { config } from '../src/config';
import { ticketNumbers, verifyPattern, type Grid } from '../src/game/engine';

let srv: Awaited<ReturnType<typeof startServer>>;
let host: HttpClient;

beforeAll(async () => {
  srv = await startServer();
  host = await hostClient(srv.base);
});
afterAll(async () => { await srv.close(); });

async function stateOf(p: HttpClient) { return (await p.get('/api/player/state')).data; }

describe('host authentication & authorization', () => {
  it('rejects wrong password and unauthenticated host calls', async () => {
    const c = new HttpClient(srv.base);
    expect((await c.post('/api/host/login', { email: ADMIN.email, password: 'wrong' })).status).toBe(401);
    expect((await c.get('/api/host/games')).status).toBe(401);
    expect((await c.post('/api/host/games', { name: 'x', maxPlayers: 30, patterns: ['ONE_LINE'] })).status).toBe(401);
  });

  it('stores only hashes (no plaintext passwords or session tokens)', async () => {
    const [a] = await query<any>(getPool(), 'SELECT password_hash FROM admins WHERE email = ?', [ADMIN.email]);
    expect(a.password_hash).toMatch(/^\$2[aby]\$12\$/);
    const token = host.cookies.get('krida_admin')!;
    const rows = await query<any>(getPool(), 'SELECT token_hash FROM admin_sessions');
    expect(rows.some((r) => r.token_hash === token)).toBe(false);
    expect(rows.every((r) => /^[0-9a-f]{64}$/.test(r.token_hash))).toBe(true);
  });

  it('sets HttpOnly cookies', async () => {
    const res = await fetch(`${srv.base}/api/host/login`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-krida-request': '1' }, body: JSON.stringify(ADMIN) });
    const sc = res.headers.getSetCookie().join(';');
    expect(sc).toMatch(/krida_admin=/);
    expect(sc).toMatch(/HttpOnly/i);
    expect(sc).toMatch(/SameSite=Strict/i);
  });

  it('requires the CSRF header on state-changing requests', async () => {
    const res = await fetch(`${srv.base}/api/host/games`, { method: 'POST', headers: { 'content-type': 'application/json', cookie: host.cookieHeader() }, body: JSON.stringify({ name: 'x', maxPlayers: 30, patterns: ['ONE_LINE'] }) });
    expect(res.status).toBe(403);
  });

  it("another host cannot control or view someone else's game", async () => {
    const g = await createGame(host);
    const other = await hostClient(srv.base, ADMIN2);
    expect((await other.get(`/api/host/games/${g.id}`)).status).toBe(403);
    expect((await other.post(`/api/host/games/${g.id}/status/start`)).status).toBe(403);
    expect((await other.post(`/api/host/games/${g.id}/call`, { expectedCalls: 0 })).status).toBe(403);
  });

  it('a player session cannot use host endpoints', async () => {
    const g = await createGame(host);
    const { client } = await joinPlayer(srv.base, g.pin, 'Sneaky');
    expect((await client.get(`/api/host/games/${g.id}`)).status).toBe(401);
    expect((await client.post(`/api/host/games/${g.id}/call`, { expectedCalls: 0 })).status).toBe(401);
  });

  it('logout revokes the session', async () => {
    const h = await hostClient(srv.base);
    const token = h.cookies.get('krida_admin')!;
    await h.post('/api/host/logout');
    const c = new HttpClient(srv.base);
    c.cookies.set('krida_admin', token);
    expect((await c.get('/api/host/me')).status).toBe(401);
  });

  it('rate-limits repeated failed logins', async () => {
    config.rateLimitDisabled = false;
    try {
      const c = new HttpClient(srv.base);
      const statuses: number[] = [];
      for (let i = 0; i < 12; i++) statuses.push((await c.post('/api/host/login', { email: 'nobody@example.com', password: 'x' })).status);
      expect(statuses.slice(0, 10).every((s) => s === 401)).toBe(true);
      expect(statuses.at(-1)).toBe(429);
    } finally { config.rateLimitDisabled = true; }
  });
});

describe('game creation, joining and tickets', () => {
  it('creates a game with a 6-digit PIN (hashed in DB) and QR code', async () => {
    const g = await createGame(host);
    expect(g.pin).toMatch(/^\d{6}$/);
    const [row] = await query<any>(getPool(), 'SELECT pin_hash, pin_encrypted FROM games WHERE id = ?', [g.id]);
    expect(row.pin_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(row.pin_hash).not.toContain(g.pin);
    expect(row.pin_encrypted).not.toContain(g.pin);
    const qr = await host.get(`/api/host/games/${g.id}/qr.svg`);
    expect(qr.status).toBe(200);
    expect(String(qr.data)).toContain('<svg');
  });

  it('validates input with clear messages', async () => {
    expect((await host.post('/api/host/games', { name: 'x', maxPlayers: 30, patterns: [] })).status).toBe(400);
    const g = await createGame(host);
    const c = new HttpClient(srv.base);
    const r = await c.post('/api/player/join', { pin: '12', name: 'A' });
    expect(r.status).toBe(400);
    expect(r.data.error.message).toMatch(/6 digits/);
    expect((await c.post('/api/player/join', { pin: g.pin, name: '' })).status).toBe(400);
    expect((await c.post('/api/player/join', { pin: g.pin, name: '<script>' })).status).toBe(400);
  });

  it('rejects an unknown PIN', async () => {
    const c = new HttpClient(srv.base);
    const r = await c.post('/api/player/join', { pin: '000001', name: 'Nobody' });
    expect(r.status).toBe(404);
    expect(r.data.error.code).toBe('INVALID_PIN');
  });

  it('gives each player one unique, valid, permanently stored ticket', async () => {
    const g = await createGame(host);
    const players = [];
    for (let i = 0; i < 30; i++) players.push((await joinPlayer(srv.base, g.pin, `Player ${i + 1}`)).client);
    const tickets = await Promise.all(players.map(stateOf));
    const layouts = new Set(tickets.map((t) => JSON.stringify(t.ticket.grid)));
    expect(layouts.size).toBe(30);
    expect(new Set(tickets.map((t) => t.ticket.number)).size).toBe(30);
    for (const t of tickets) {
      expect(t.ticket.grid[2][2]).toBe(0);
      expect(t.marks).toEqual([]);
    }
    // Same ticket on reload.
    expect((await stateOf(players[0])).ticket.grid).toEqual(tickets[0].ticket.grid);
    // DB constraint forbids duplicate layouts inside one game.
    const [t1] = await query<any>(getPool(), 'SELECT * FROM tickets WHERE game_id = ? LIMIT 1', [g.id]);
    const [p2] = await query<any>(getPool(), 'SELECT id FROM players WHERE game_id = ? AND id <> ? LIMIT 1', [g.id, t1.player_id]);
    await execute(getPool(), 'DELETE FROM tickets WHERE player_id = ?', [p2.id]);
    await expect(execute(getPool(), 'INSERT INTO tickets (game_id, player_id, ticket_number, grid, layout_hash) VALUES (?, ?, 999, ?, ?)', [g.id, p2.id, JSON.stringify(t1.grid), t1.layout_hash])).rejects.toThrow(/Duplicate/);
  });

  it('enforces the 30-player capacity, even with simultaneous joins', async () => {
    const g = await createGame(host, { maxPlayers: 30 });
    const results = await Promise.all(Array.from({ length: 36 }, (_, i) => joinPlayer(srv.base, g.pin, `Guest ${i + 1}`)));
    const ok = results.filter((r) => r.res.status === 201).length;
    const full = results.filter((r) => r.res.status === 409 && r.res.data.error.code === 'GAME_FULL').length;
    expect(ok).toBe(30);
    expect(full).toBe(6);
    const s = await host.get(`/api/host/games/${g.id}`);
    expect(s.data.playerCount).toBe(30);
  });

  it('prevents duplicate names and joining when closed or after start', async () => {
    const g = await createGame(host);
    await joinPlayer(srv.base, g.pin, 'Priya Sharma');
    const dupe = await joinPlayer(srv.base, g.pin, '  priya   sharma ');
    expect(dupe.res.status).toBe(409);
    expect(dupe.res.data.error.code).toBe('NAME_TAKEN');
    await host.patch(`/api/host/games/${g.id}/settings`, { joiningOpen: false });
    expect((await joinPlayer(srv.base, g.pin, 'Late')).res.data.error.code).toBe('JOINING_CLOSED');
    await host.patch(`/api/host/games/${g.id}/settings`, { joiningOpen: true });
    expect((await host.post(`/api/host/games/${g.id}/status/start`)).status).toBe(200);
    expect((await joinPlayer(srv.base, g.pin, 'Later')).res.data.error.code).toBe('GAME_STARTED');
  });
});

describe('state machine', () => {
  it('validates every transition on the server', async () => {
    const g = await createGame(host);
    const st = (a: string) => host.post(`/api/host/games/${g.id}/status/${a}`);
    expect((await st('start')).data.error.code).toBe('NO_PLAYERS');
    await joinPlayer(srv.base, g.pin, 'Solo');
    expect((await st('pause')).status).toBe(409);
    expect((await st('resume')).status).toBe(409);
    expect((await st('complete')).status).toBe(409);
    expect((await host.post(`/api/host/games/${g.id}/call`, { expectedCalls: 0 })).status).toBe(409); // LOBBY
    expect((await st('start')).data.status).toBe('IN_PROGRESS');
    expect((await st('start')).status).toBe(409);
    expect((await st('pause')).data.status).toBe('PAUSED');
    const paused = await host.post(`/api/host/games/${g.id}/call`, { expectedCalls: 0 });
    expect(paused.status).toBe(409);
    expect(paused.data.error.message).toMatch(/paused/i);
    expect((await st('resume')).data.status).toBe('IN_PROGRESS');
    expect((await host.patch(`/api/host/games/${g.id}/settings`, { maxPlayers: 40 })).status).toBe(409); // settings locked
    expect((await st('complete')).data.status).toBe('COMPLETED');
    expect((await host.post(`/api/host/games/${g.id}/call`, { expectedCalls: 0 })).status).toBe(409);
    expect((await st('resume')).status).toBe(409);
    expect((await st('cancel')).status).toBe(409);
  });

  it('cancel stops the game', async () => {
    const g = await createGame(host);
    const { client } = await joinPlayer(srv.base, g.pin, 'C1');
    await host.post(`/api/host/games/${g.id}/status/start`);
    expect((await host.post(`/api/host/games/${g.id}/status/cancel`)).data.status).toBe('CANCELLED');
    expect((await host.post(`/api/host/games/${g.id}/call`, { expectedCalls: 0 })).status).toBe(409);
    expect((await client.post('/api/player/claims', { pattern: 'ONE_LINE' })).status).toBe(409);
  });
});

describe('number calling', () => {
  it('calls all 75 numbers exactly once, in sequence, then stops', async () => {
    const g = await createGame(host);
    await joinPlayer(srv.base, g.pin, 'Caller test');
    await host.post(`/api/host/games/${g.id}/status/start`);
    const nums = await callN(host, g.id, 75);
    expect(new Set(nums).size).toBe(75);
    expect([...nums].sort((a, b) => a - b)).toEqual(Array.from({ length: 75 }, (_, i) => i + 1));
    const rows = await query<any>(getPool(), 'SELECT number, sequence_no, called_at FROM called_numbers WHERE game_id = ? ORDER BY sequence_no', [g.id]);
    expect(rows.map((r) => r.sequence_no)).toEqual(Array.from({ length: 75 }, (_, i) => i + 1));
    expect(rows.map((r) => r.number)).toEqual(nums);
    expect(rows.every((r) => r.called_at instanceof Date)).toBe(true);
    const extra = await host.post(`/api/host/games/${g.id}/call`, { expectedCalls: 75 });
    expect(extra.data.error.code).toBe('ALL_CALLED');
  });

  it('ignores double-clicks: concurrent calls with the same expected count produce one number', async () => {
    const g = await createGame(host);
    await joinPlayer(srv.base, g.pin, 'Double');
    await host.post(`/api/host/games/${g.id}/status/start`);
    const res = await Promise.all(Array.from({ length: 5 }, () => host.post(`/api/host/games/${g.id}/call`, { expectedCalls: 0 })));
    expect(res.filter((r) => r.status === 200).length).toBe(1);
    expect(res.filter((r) => r.status === 409 && r.data.error.code === 'ALREADY_CALLED').length).toBe(4);
    const [{ n }] = await query<any>(getPool(), 'SELECT COUNT(*) AS n FROM called_numbers WHERE game_id = ?', [g.id]);
    expect(Number(n)).toBe(1);
  });

  it('repeat-last does not create a new call', async () => {
    const g = await createGame(host);
    await joinPlayer(srv.base, g.pin, 'Repeat');
    await host.post(`/api/host/games/${g.id}/status/start`);
    expect((await host.post(`/api/host/games/${g.id}/repeat`)).data.error.code).toBe('NOTHING_CALLED');
    const [n] = await callN(host, g.id, 1);
    const r = await host.post(`/api/host/games/${g.id}/repeat`);
    expect(r.data.number).toBe(n);
    const s = await host.get(`/api/host/games/${g.id}`);
    expect(s.data.called.length).toBe(1);
  });

  it('never exposes the future call order', async () => {
    const g = await createGame(host);
    const { client } = await joinPlayer(srv.base, g.pin, 'Peek');
    const hs = await host.get(`/api/host/games/${g.id}`);
    const tv = await new HttpClient(srv.base).get(`/api/tv/${g.tvToken}/state`);
    const ps = await client.get('/api/player/state');
    for (const body of [hs.data, tv.data, ps.data]) expect(JSON.stringify(body)).not.toMatch(/call_sequence|callSequence/);
    expect(hs.data.remaining).toEqual(Array.from({ length: 75 }, (_, i) => i + 1)); // sorted, not the order
  });
});

describe('manual marking', () => {
  it('allows marking any number on your own ticket, even if it is not called yet; never auto-marks; persists', async () => {
    const g = await createGame(host);
    const a = (await joinPlayer(srv.base, g.pin, 'Alice')).client;
    const b = (await joinPlayer(srv.base, g.pin, 'Bob')).client;
    const sa = await stateOf(a);
    const sb = await stateOf(b);
    const aNums: number[] = ticketNumbers(sa.ticket.grid);
    const bNums = new Set(ticketNumbers(sb.ticket.grid));
    const onlyA = aNums.find((n) => !bNums.has(n))!;
    const notCalledA = aNums.find((n) => n !== onlyA)!;
    expect((await a.post('/api/player/marks', { number: onlyA, marked: true })).data.error.code).toBe('NOT_STARTED');

    await forceSequence(g.id, [onlyA]);
    await host.post(`/api/host/games/${g.id}/status/start`);
    await callN(host, g.id, 1);
    expect((await stateOf(a)).marks).toEqual([]); // no automatic marking

    const notCalled = await a.post('/api/player/marks', { number: notCalledA, marked: true });
    expect(notCalled.status).toBe(200);
    expect(notCalled.data.marks).toEqual([notCalledA]);
    expect((await a.post('/api/player/marks', { number: notCalledA, marked: false })).data.marks).toEqual([]);
    expect((await a.post('/api/player/marks', { number: 0, marked: false })).data.error.code).toBe('FREE_CELL');
    expect((await a.post('/api/player/marks', { number: onlyA, marked: true })).data.marks).toEqual([onlyA]);
    // Bob cannot mark a number that is only on Alice's ticket.
    expect((await b.post('/api/player/marks', { number: onlyA, marked: true })).data.error.code).toBe('NOT_ON_TICKET');
    // Persisted: a "refresh" sees the same marks.
    expect((await stateOf(a)).marks).toEqual([onlyA]);
    // Idempotent and unmarkable.
    await a.post('/api/player/marks', { number: onlyA, marked: true });
    expect((await stateOf(a)).marks).toEqual([onlyA]);
    expect((await a.post('/api/player/marks', { number: onlyA, marked: false })).data.marks).toEqual([]);
    expect((await stateOf(a)).marks).toEqual([]);
  });

  it('requires a player session', async () => {
    const c = new HttpClient(srv.base);
    expect((await c.post('/api/player/marks', { number: 5, marked: true })).status).toBe(401);
    expect((await c.get('/api/player/state')).status).toBe(401);
  });
});

/** Builds a game where the first calls complete the given ticket cells. */
async function gameWithPlayers(
  names: string[],
  patterns?: Array<string | { code: string; maxWinners?: number }>,
  extra: { uniqueWinners?: boolean } = {},
) {
  const g = await createGame(host, { patterns, uniqueWinners: extra.uniqueWinners });
  const clients: HttpClient[] = [];
  for (const n of names) clients.push((await joinPlayer(srv.base, g.pin, n)).client);
  const states = await Promise.all(clients.map(stateOf));
  return { g, clients, grids: states.map((s) => s.ticket.grid as Grid) };
}

describe('winner claims', () => {
  it('verifies One Line, Two Lines, Four Corners and Full House on the server', async () => {
    const { g, clients, grids } = await gameWithPlayers(['Winner']);
    const grid = grids[0];
    const row0 = grid[0];
    const row4 = grid[4];
    const corners = [grid[0][0], grid[0][4], grid[4][0], grid[4][4]];
    const order = [...new Set([...row0, ...row4, ...corners, ...ticketNumbers(grid)])].filter((n) => n !== 0);
    await forceSequence(g.id, order);
    await host.post(`/api/host/games/${g.id}/status/start`);
    const p = clients[0];
    const claim = async (pattern: string) => (await p.post('/api/player/claims', { pattern })).data;

    const hostState = async () => (await host.get(`/api/host/games/${g.id}`)).data;

    // Players may claim anything at any time. A claim made before anything is called goes to the host as PENDING,
    // flagged by the server as "not complete"; the host cannot confirm it and rejects it as wrong.
    const early = await claim('FULL_HOUSE');
    expect(early.claim.status).toBe('PENDING');
    expect(early.claim.detail).toBeUndefined(); // the player is not told what the server thinks
    const earlyClaim = (await hostState()).claims.find((c: any) => c.pattern === 'FULL_HOUSE');
    expect(earlyClaim.status).toBe('PENDING');
    expect(earlyClaim.detail.valid).toBe(false);
    const tryConfirm = await host.post(`/api/host/games/${g.id}/claims/${earlyClaim.id}/confirm`);
    expect(tryConfirm.status).toBe(409);
    expect(tryConfirm.data.error.code).toBe('CLAIM_INVALID');
    expect((await host.post(`/api/host/games/${g.id}/claims/${earlyClaim.id}/dismiss`, {})).status).toBe(200);
    // A rejected (wrong) claim locks that prize for this player for the rest of the game.
    const again = await p.post('/api/player/claims', { pattern: 'FULL_HOUSE' });
    expect(again.status).toBe(409);
    expect(again.data.error.code).toBe('CLAIM_LOCKED');
    expect((await stateOf(p)).claims.find((c: any) => c.pattern === 'FULL_HOUSE').status).toBe('REJECTED');

    await callN(host, g.id, 10); // rows 0 and 4 complete (and the four corners)
    for (const pat of ['ONE_LINE', 'TWO_LINES', 'FOUR_CORNERS']) expect((await claim(pat)).claim.status).toBe('PENDING');
    const pending = (await hostState()).claims.filter((c: any) => c.status === 'PENDING');
    expect(pending).toHaveLength(3);
    expect(pending.every((c: any) => c.detail.valid)).toBe(true);
    for (const c of pending) expect((await host.post(`/api/host/games/${g.id}/claims/${c.id}/confirm`)).status).toBe(200);
    const after = await hostState();
    expect(after.winners.map((w: any) => w.pattern).sort()).toEqual(['FOUR_CORNERS', 'ONE_LINE', 'TWO_LINES']);
    const [{ n }] = await query<any>(getPool(), 'SELECT COUNT(*) AS n FROM win_claims WHERE game_id = ?', [g.id]);
    expect(Number(n)).toBe(4); // 1 rejected + 3 confirmed
  });

  it('ignores client marks as proof — a fully marked ticket does not win without official calls', async () => {
    const { g, clients, grids } = await gameWithPlayers(['Cheater']);
    await host.post(`/api/host/games/${g.id}/status/start`);
    // Even if marks were injected directly into the DB, verification uses called_numbers only.
    const [t] = await query<any>(getPool(), 'SELECT t.id, t.player_id FROM tickets t WHERE t.game_id = ?', [g.id]);
    for (const n of grids[0][0]) await execute(getPool(), 'INSERT INTO player_marks (game_id, player_id, ticket_id, number) VALUES (?, ?, ?, ?)', [g.id, t.player_id, t.id, n]);
    const r = await clients[0].post('/api/player/claims', { pattern: 'ONE_LINE' });
    expect(r.data.claim.status).toBe('PENDING');
    const claim = (await host.get(`/api/host/games/${g.id}`)).data.claims[0];
    expect(claim.detail.valid).toBe(false); // the server's own check ignores injected marks
    expect((await host.post(`/api/host/games/${g.id}/claims/${claim.id}/confirm`)).status).toBe(409);
  });

  it('prevents duplicate claims and duplicate winners, including simultaneous submissions', async () => {
    const { g, clients, grids } = await gameWithPlayers(['Dupe']);
    await forceSequence(g.id, grids[0][0]);
    await host.post(`/api/host/games/${g.id}/status/start`);
    await callN(host, g.id, 5);
    const results = await Promise.all(Array.from({ length: 6 }, () => clients[0].post('/api/player/claims', { pattern: 'ONE_LINE' })));
    expect(results.filter((r) => r.status === 200 && r.data.claim.status === 'PENDING').length).toBe(1);
    expect(results.filter((r) => r.status === 409 && r.data.error.code === 'DUPLICATE_CLAIM').length).toBe(5);
    const hs = await host.get(`/api/host/games/${g.id}`);
    const claimId = hs.data.claims.find((c: any) => c.status === 'PENDING').id;
    const confirms = await Promise.all([1, 2, 3].map(() => host.post(`/api/host/games/${g.id}/claims/${claimId}/confirm`)));
    expect(confirms.filter((r) => r.status === 200).length).toBe(1);
    const [{ n }] = await query<any>(getPool(), 'SELECT COUNT(*) AS n FROM game_winners WHERE game_id = ?', [g.id]);
    expect(Number(n)).toBe(1);
    expect((await clients[0].post('/api/player/claims', { pattern: 'ONE_LINE' })).data.error.code).toBe('DUPLICATE_CLAIM');
  });

  it('handles two simultaneous winning claims safely (shared win on the same call); later claims lose', async () => {
    const { g, clients, grids } = await gameWithPlayers(['Ann', 'Ben', 'Cal'], [{ code: 'FOUR_CORNERS', maxWinners: 2 }]);
    const c0 = [grids[0][0][0], grids[0][0][4], grids[0][4][0], grids[0][4][4]];
    const c1 = [grids[1][0][0], grids[1][0][4], grids[1][4][0], grids[1][4][4]];
    const c2 = [grids[2][0][0], grids[2][0][4], grids[2][4][0], grids[2][4][4]];
    const first = [...new Set([...c0, ...c1])];
    const rest = c2.filter((n) => !first.includes(n));
    await forceSequence(g.id, [...first, ...rest]);
    await host.post(`/api/host/games/${g.id}/status/start`);
    await callN(host, g.id, first.length);
    const both = await Promise.all([clients[0], clients[1]].map((c) => c.post('/api/player/claims', { pattern: 'FOUR_CORNERS' })));
    expect(both.map((r) => r.data.claim.status)).toEqual(['PENDING', 'PENDING']);
    const hs = await host.get(`/api/host/games/${g.id}`);
    const ids = hs.data.claims.filter((c: any) => c.status === 'PENDING').map((c: any) => c.id);
    const conf = await Promise.all(ids.map((id: number) => host.post(`/api/host/games/${g.id}/claims/${id}/confirm`)));
    expect(conf.every((r) => r.status === 200)).toBe(true);
    const w = await host.get(`/api/host/games/${g.id}`);
    expect(w.data.winners.map((x: any) => x.playerName).sort()).toEqual(['Ann', 'Ben']);
    if (rest.length) {
      await callN(host, g.id, rest.length);
      const late = await clients[2].post('/api/player/claims', { pattern: 'FOUR_CORNERS' });
      expect(late.status).toBe(409);
      expect(late.data.error.message).toMatch(/already (been won|has its)/);
    }
  });

  it('runs a random draw when more correct claims arrive at the same moment than there are places', async () => {
    const { g, clients, grids } = await gameWithPlayers(['Ann', 'Ben', 'Cal'], [{ code: 'FOUR_CORNERS', maxWinners: 2 }]);
    const corners = (i: number) => [grids[i][0][0], grids[i][0][4], grids[i][4][0], grids[i][4][4]];
    const seq = [...new Set([0, 1, 2].flatMap(corners))];
    await forceSequence(g.id, seq);
    await host.post(`/api/host/games/${g.id}/status/start`);
    await callN(host, g.id, seq.length);
    for (const c of clients) expect((await c.post('/api/player/claims', { pattern: 'FOUR_CORNERS' })).data.claim.status).toBe('PENDING');
    const hs = (await host.get(`/api/host/games/${g.id}`)).data;
    const first = hs.claims[0];
    const blocked = await host.post(`/api/host/games/${g.id}/claims/${first.id}/confirm`);
    expect(blocked.status).toBe(409);
    expect(blocked.data.error.code).toBe('NEEDS_DRAW');
    const drawn = await host.post(`/api/host/games/${g.id}/draw`, { pattern: 'FOUR_CORNERS' });
    expect(drawn.status).toBe(200);
    expect(drawn.data.draw.candidates.sort()).toEqual(['Ann', 'Ben', 'Cal']);
    expect(drawn.data.draw.winners).toHaveLength(2);
    const after = (await host.get(`/api/host/games/${g.id}`)).data;
    expect(after.winners.map((w: any) => w.playerName).sort()).toEqual([...drawn.data.draw.winners].sort());
    expect(after.claims.filter((c: any) => c.status === 'DISMISSED')).toHaveLength(1);
    expect((await host.post(`/api/host/games/${g.id}/draw`, { pattern: 'FOUR_CORNERS' })).status).toBe(409);
  });

  it('locks a prize for other players while an earlier claim is being reviewed, and unlocks it after a reject', async () => {
    const { g, clients, grids } = await gameWithPlayers(['Ann', 'Ben'], [{ code: 'FOUR_CORNERS', maxWinners: 1 }]);
    const corners = (i: number) => [grids[i][0][0], grids[i][0][4], grids[i][4][0], grids[i][4][4]];
    await forceSequence(g.id, [...new Set([...corners(0), ...corners(1)])]);
    await host.post(`/api/host/games/${g.id}/status/start`);
    await callN(host, g.id, 4);
    expect((await clients[0].post('/api/player/claims', { pattern: 'FOUR_CORNERS' })).status).toBe(200);
    const st = (await clients[1].get('/api/player/state')).data;
    expect(st.patterns.find((p: any) => p.code === 'FOUR_CORNERS').inReview).toBe(true);
    await new Promise((r) => setTimeout(r, 5500)); // past the "same moment" grace window
    const blocked = await clients[1].post('/api/player/claims', { pattern: 'FOUR_CORNERS' });
    expect(blocked.status).toBe(409);
    expect(blocked.data.error.code).toBe('CLAIM_IN_REVIEW');
    const claimId = (await host.get(`/api/host/games/${g.id}`)).data.claims[0].id;
    expect((await host.post(`/api/host/games/${g.id}/claims/${claimId}/dismiss`, {})).status).toBe(200);
    expect((await clients[1].get('/api/player/state')).data.patterns.find((p: any) => p.code === 'FOUR_CORNERS').inReview).toBe(false);
  }, 20000);

  it('does NOT lock a prize for others while the only pending claim is one the server already knows is wrong', async () => {
    const { g, clients, grids } = await gameWithPlayers(['Troll', 'Honest'], [{ code: 'FOUR_CORNERS', maxWinners: 1 }]);
    const corners = (i: number) => [grids[i][0][0], grids[i][0][4], grids[i][4][0], grids[i][4][4]];
    await forceSequence(g.id, corners(1));
    await host.post(`/api/host/games/${g.id}/status/start`);
    // The troll claims with nothing called: accepted as PENDING (no verdict is shown to the player) …
    const wrong = await clients[0].post('/api/player/claims', { pattern: 'FOUR_CORNERS' });
    expect(wrong.status).toBe(200);
    expect(wrong.data.claim.status).toBe('PENDING');
    expect(wrong.data.claim.detail).toBeUndefined();
    // … but it does not lock the prize for anyone else, even after the grace window.
    expect((await clients[1].get('/api/player/state')).data.patterns.find((p: any) => p.code === 'FOUR_CORNERS').inReview).toBe(false);
    await new Promise((r) => setTimeout(r, 5500));
    await callN(host, g.id, 4);
    const honest = await clients[1].post('/api/player/claims', { pattern: 'FOUR_CORNERS' });
    expect(honest.status).toBe(200);
    expect(honest.data.claim.status).toBe('PENDING');
    // The host still sees both, the wrong one flagged by the server check.
    const hs = (await host.get(`/api/host/games/${g.id}`)).data;
    const byName = Object.fromEntries(hs.claims.map((c: any) => [c.playerName, c]));
    expect(byName.Troll.detail.valid).toBe(false);
    expect(byName.Honest.detail.valid).toBe(true);
    expect((await host.post(`/api/host/games/${g.id}/claims/${byName.Honest.id}/confirm`)).status).toBe(200);
  }, 20000);

  it('lets the host reject a wrong claim and announce it to everyone', async () => {
    const { g, clients } = await gameWithPlayers(['Ann']);
    await host.post(`/api/host/games/${g.id}/status/start`);
    await clients[0].post('/api/player/claims', { pattern: 'ONE_LINE' });
    const claim = (await host.get(`/api/host/games/${g.id}`)).data.claims[0];
    expect((await host.post(`/api/host/games/${g.id}/claims/${claim.id}/dismiss`, { announce: true })).status).toBe(200);
    expect((await stateOf(clients[0])).claims[0].status).toBe('REJECTED');
  });

  it('lets the host rename any game, edit a lobby game, and delete a game with all its data', async () => {
    const { g } = await gameWithPlayers(['Ann']);
    expect((await host.patch(`/api/host/games/${g.id}/settings`, { name: 'Renamed night', maxPlayers: 12 })).status).toBe(200);
    await host.post(`/api/host/games/${g.id}/status/start`);
    expect((await host.patch(`/api/host/games/${g.id}/settings`, { name: 'Renamed again' })).status).toBe(200);
    expect((await host.patch(`/api/host/games/${g.id}/settings`, { maxPlayers: 20 })).status).toBe(409);
    expect((await host.delete(`/api/host/games/${g.id}`)).status).toBe(200);
    expect((await host.get(`/api/host/games/${g.id}`)).status).toBe(404);
    const list = await host.get('/api/host/games');
    expect(list.data.games.some((x: any) => x.id === g.id)).toBe(false);
  });

  it('caps a pattern at the host winner limit and can require unique winners', async () => {
    const { g, clients, grids } = await gameWithPlayers(
      ['Ann', 'Ben'],
      [{ code: 'ONE_LINE', maxWinners: 1 }, { code: 'FOUR_CORNERS', maxWinners: 1 }],
      { uniqueWinners: true },
    );
    const hs0 = await host.get(`/api/host/games/${g.id}`);
    expect(hs0.data.game.uniqueWinners).toBe(true);
    expect(hs0.data.patterns.find((p: any) => p.code === 'ONE_LINE').maxWinners).toBe(1);

    const annRow = grids[0][0];
    const annCorners = [grids[0][0][0], grids[0][0][4], grids[0][4][0], grids[0][4][4]];
    const benCorners = [grids[1][0][0], grids[1][0][4], grids[1][4][0], grids[1][4][4]];
    const first = [...new Set([...annRow, ...annCorners])];
    const rest = benCorners.filter((n) => !first.includes(n));
    await forceSequence(g.id, [...first, ...rest]);
    await host.post(`/api/host/games/${g.id}/status/start`);
    await callN(host, g.id, first.length);

    const line = await clients[0].post('/api/player/claims', { pattern: 'ONE_LINE' });
    expect(line.data.claim.status).toBe('PENDING');
    const hs = await host.get(`/api/host/games/${g.id}`);
    const lineId = hs.data.claims.find((c: any) => c.pattern === 'ONE_LINE' && c.status === 'PENDING').id;
    expect((await host.post(`/api/host/games/${g.id}/claims/${lineId}/confirm`)).status).toBe(200);

    const second = await clients[0].post('/api/player/claims', { pattern: 'FOUR_CORNERS' });
    expect(second.status).toBe(409);
    expect(second.data.error.message).toMatch(/only one prize/i);

    if (rest.length) await callN(host, g.id, rest.length);
    const ben = await clients[1].post('/api/player/claims', { pattern: 'FOUR_CORNERS' });
    expect(ben.data.claim.status).toBe('PENDING');
  });

  it('host can reject a wrong claim (locking the prize); claims are rejected after completion; disabled patterns cannot be claimed', async () => {
    const { g, clients, grids } = await gameWithPlayers(['Dee'], ['ONE_LINE']);
    await forceSequence(g.id, grids[0][0]);
    await host.post(`/api/host/games/${g.id}/status/start`);
    await callN(host, g.id, 5);
    expect((await clients[0].post('/api/player/claims', { pattern: 'FULL_HOUSE' })).data.error.code).toBe('PATTERN_DISABLED');
    await clients[0].post('/api/player/claims', { pattern: 'ONE_LINE' });
    const hs = await host.get(`/api/host/games/${g.id}`);
    const id = hs.data.claims[0].id;
    expect((await host.post(`/api/host/games/${g.id}/claims/${id}/dismiss`, { reason: 'Wrong person' })).status).toBe(200);
    const ps = await stateOf(clients[0]);
    expect(ps.claims[0].status).toBe('REJECTED');
    expect((await clients[0].post('/api/player/claims', { pattern: 'ONE_LINE' })).data.error.code).toBe('CLAIM_LOCKED');
    await host.post(`/api/host/games/${g.id}/status/complete`);
    expect((await clients[0].post('/api/player/claims', { pattern: 'ONE_LINE' })).data.error.code).toBe('GAME_OVER');
  });

  it('verification math matches the engine for random tickets', async () => {
    const { g, clients, grids } = await gameWithPlayers(['Rand']);
    await host.post(`/api/host/games/${g.id}/status/start`);
    const nums = await callN(host, g.id, 40);
    const called = new Set(nums);
    const patterns = ['ONE_LINE', 'TWO_LINES', 'FOUR_CORNERS', 'FULL_HOUSE'] as const;
    for (const p of patterns) expect((await clients[0].post('/api/player/claims', { pattern: p })).data.claim.status).toBe('PENDING');
    const claims = (await host.get(`/api/host/games/${g.id}`)).data.claims;
    for (const p of patterns) expect(claims.find((c: any) => c.pattern === p).detail.valid).toBe(verifyPattern(p, grids[0], called).valid);
  });
});

describe('session recovery', () => {
  it('recovers the same ticket and marks with PIN + name + recovery code, and rotates the session', async () => {
    const g = await createGame(host);
    const { client, res } = await joinPlayer(srv.base, g.pin, 'Hoa Le');
    const before = await stateOf(client);
    await forceSequence(g.id, [before.ticket.grid[0][0]]);
    await host.post(`/api/host/games/${g.id}/status/start`);
    await callN(host, g.id, 1);
    await client.post('/api/player/marks', { number: before.ticket.grid[0][0], marked: true });

    const phone2 = new HttpClient(srv.base);
    expect((await phone2.post('/api/player/recover', { pin: g.pin, name: 'Hoa Le', recoveryCode: res.data.recoveryCode === '0000' ? '1111' : '0000' })).status).toBe(404);
    expect((await phone2.post('/api/player/recover', { pin: g.pin, name: 'hoa le', recoveryCode: res.data.recoveryCode })).status).toBe(200);
    const after = await stateOf(phone2);
    expect(after.ticket).toEqual(before.ticket);
    expect(after.marks).toEqual([before.ticket.grid[0][0]]);
    expect((await client.get('/api/player/state')).status).toBe(401); // old session revoked
  });

  it('host can issue a new recovery code', async () => {
    const g = await createGame(host);
    await joinPlayer(srv.base, g.pin, 'Forgetful');
    const hs = await host.get(`/api/host/games/${g.id}`);
    const pid = hs.data.players[0].id;
    const r = await host.post(`/api/host/games/${g.id}/players/${pid}/recovery-code`);
    expect(r.data.recoveryCode).toMatch(/^\d{4}$/);
    const c = new HttpClient(srv.base);
    expect((await c.post('/api/player/recover', { pin: g.pin, name: 'Forgetful', recoveryCode: r.data.recoveryCode })).status).toBe(200);
  });
});

describe('public TV display', () => {
  it('shows PIN only while joining, and never private player or host data', async () => {
    const g = await createGame(host);
    const p = (await joinPlayer(srv.base, g.pin, 'Private Person')).client;
    const tv = new HttpClient(srv.base);
    const lobby = (await tv.get(`/api/tv/${g.tvToken}/state`)).data;
    expect(lobby.pin).toBe(g.pin);
    expect(lobby.playerCount).toBe(1);
    const text = JSON.stringify(lobby);
    expect(text).not.toContain('Private Person');
    expect(text).not.toMatch(/token|hash|recovery|email|grid|marks|displayToken/i);
    await host.post(`/api/host/games/${g.id}/status/start`);
    const running = (await tv.get(`/api/tv/${g.tvToken}/state`)).data;
    expect(running.pin).toBeNull();
    expect(running.joinUrl).toBeNull();
    expect((await tv.get(`/api/tv/not-a-real-token-123456/state`)).status).toBe(404);
    void p;
  });
});

describe('real-time updates & reconnection', () => {
  it('pushes calls to players, TV and host; claims to host; winners to everyone', async () => {
    const g = await createGame(host);
    const { client: p } = await joinPlayer(srv.base, g.pin, 'Live One');
    const hostSock = await socketFor(srv.base, { role: 'host', gameId: g.id }, host.cookieHeader());
    const joinEvt = waitFor(hostSock, 'players:update');
    const tvSock = await socketFor(srv.base, { role: 'tv', token: g.tvToken });
    const tvJoin = waitFor(tvSock, 'players:count');
    await joinPlayer(srv.base, g.pin, 'Live Two');
    expect((await joinEvt).count).toBe(2);
    expect((await tvJoin).count).toBe(2);

    const grid = (await stateOf(p)).ticket.grid;
    await forceSequence(g.id, grid[0]);
    await host.post(`/api/host/games/${g.id}/status/start`);
    const playerSock = await socketFor(srv.base, { role: 'player' }, p.cookieHeader());
    const evs = [waitFor(playerSock, 'number:called'), waitFor(tvSock, 'number:called'), waitFor(hostSock, 'number:called')];
    const [n] = await callN(host, g.id, 1);
    for (const e of await Promise.all(evs)) expect(e.number).toBe(n);

    const rep = [waitFor(playerSock, 'number:repeat'), waitFor(tvSock, 'number:repeat')];
    await host.post(`/api/host/games/${g.id}/repeat`);
    for (const e of await Promise.all(rep)) expect(e.number).toBe(n);

    await callN(host, g.id, 4);
    const claimEvt = waitFor(hostSock, 'claim:new');
    const myResult = waitFor(playerSock, 'claim:result');
    await p.post('/api/player/claims', { pattern: 'ONE_LINE' });
    expect((await claimEvt).status).toBe('PENDING');
    expect((await myResult).status).toBe('PENDING');

    const hs = await host.get(`/api/host/games/${g.id}`);
    const wTv = waitFor(tvSock, 'winner:announced');
    const wP = waitFor(playerSock, 'winner:announced');
    await host.post(`/api/host/games/${g.id}/claims/${hs.data.claims[0].id}/confirm`);
    expect((await wTv).playerName).toBe('Live One');
    expect((await wP).patternName).toBe('One Line');
    const tvState = (await new HttpClient(srv.base).get(`/api/tv/${g.tvToken}/state`)).data;
    expect(tvState.winners[0].playerName).toBe('Live One');
    [hostSock, tvSock, playerSock].forEach((s) => s.close());
  });

  it('rejects sockets without valid credentials', async () => {
    const g = await createGame(host);
    await expect(socketFor(srv.base, { role: 'host', gameId: g.id })).rejects.toBeTruthy();
    await expect(socketFor(srv.base, { role: 'player' })).rejects.toBeTruthy();
    await expect(socketFor(srv.base, { role: 'tv', token: 'x' })).rejects.toBeTruthy();
    const other = await hostClient(srv.base, ADMIN2);
    await expect(socketFor(srv.base, { role: 'host', gameId: g.id }, other.cookieHeader())).rejects.toBeTruthy();
  });

  it('after a network drop the player re-syncs calls and keeps marks', async () => {
    const g = await createGame(host);
    const { client: p } = await joinPlayer(srv.base, g.pin, 'Flaky Wifi');
    const grid = (await stateOf(p)).ticket.grid;
    await forceSequence(g.id, [grid[0][0]]);
    await host.post(`/api/host/games/${g.id}/status/start`);
    let sock = await socketFor(srv.base, { role: 'player' }, p.cookieHeader());
    await callN(host, g.id, 1);
    await p.post('/api/player/marks', { number: grid[0][0], marked: true });
    sock.close(); // network lost
    const missed = await callN(host, g.id, 3);
    sock = await socketFor(srv.base, { role: 'player' }, p.cookieHeader()); // reconnect
    const s = await stateOf(p); // client re-fetches on reconnect
    expect(s.called.slice(-3).map((c: any) => c.number)).toEqual(missed);
    expect(s.marks).toEqual([grid[0][0]]);
    const next = waitFor(sock, 'number:called');
    const [n] = await callN(host, g.id, 1);
    expect((await next).number).toBe(n);
    sock.close();
  });
});

describe('audit log', () => {
  it('records host actions', async () => {
    const g = await createGame(host);
    await joinPlayer(srv.base, g.pin, 'Audited');
    await host.post(`/api/host/games/${g.id}/status/start`);
    await callN(host, g.id, 2);
    await host.post(`/api/host/games/${g.id}/repeat`);
    const r = await host.get(`/api/host/games/${g.id}/audit`);
    const actions = r.data.logs.map((l: any) => l.action);
    for (const a of ['GAME_CREATED', 'PLAYER_JOINED', 'GAME_START', 'NUMBER_CALLED', 'NUMBER_REPEATED']) expect(actions).toContain(a);
  });
});
