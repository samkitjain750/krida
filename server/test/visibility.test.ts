import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { HttpClient } from '../scripts/lib/client';
import { createGame, hostClient, joinPlayer, startServer } from './helpers';
import { getPool, query } from '../src/db/pool';

// Uses the real defaults from migration 006 (Bingo shown, Mafia hidden).
let srv: Awaited<ReturnType<typeof startServer>>;
let host: HttpClient;
beforeAll(async () => { srv = await startServer({ keepDefaultVisibility: true }); host = await hostClient(srv.base); });
afterAll(async () => { await srv.close(); });

const MAFIA_CFG = {
  title: 'Visibility Mafia', totalPlayers: 6, mafiaCount: 2, doctorCount: 1, detectiveCount: 1, discussionSeconds: 180, votingSeconds: 60,
  roleRevealEnabled: true, doctorSelfSaveEnabled: true, doctorConsecutiveProtectionEnabled: false, tieRule: 'REVOTE_THEN_NONE',
  selfVoteEnabled: false, voteChangeEnabled: true, mafiaChatEnabled: true, mafiaDecisionRule: 'MAJORITY',
};
async function createMafia() {
  const r = await host.post('/api/mafia/host/games', MAFIA_CFG);
  expect(r.status).toBe(201);
  const st = (await host.get(`/api/mafia/host/games/${r.data.id}`)).data;
  return { id: r.data.id as number, pin: st.pin as string, token: st.game.displayToken as string };
}
const show = (b: { bingo?: boolean; mafia?: boolean; npat?: boolean; ocho?: boolean }) => host.put('/api/host/site/games', b);
const pub = () => new HttpClient(srv.base).get('/api/site/games');

describe('games shown to players (site visibility)', () => {
  it('defaults to Bingo shown and Mafia hidden, readable without signing in', async () => {
    const r = await pub();
    expect(r.status).toBe(200);
    expect(r.data).toEqual({ bingo: true, mafia: false, npat: true, ocho: false });
    expect((await host.get('/api/host/site/games')).data).toEqual({ bingo: true, mafia: false, npat: true, ocho: false });
  });

  it('only a signed-in host can change it, and the body is validated', async () => {
    expect((await new HttpClient(srv.base).put('/api/host/site/games', { mafia: true })).status).toBe(401);
    const { client: player } = await joinPlayer(srv.base, (await createGame(host, { name: 'Vis A' })).pin, 'Lan');
    expect((await player.put('/api/host/site/games', { mafia: true })).status).toBe(401);
    // Missing CSRF header -> 403, same as every other host write.
    const raw = await fetch(srv.base + '/api/host/site/games', { method: 'PUT', headers: { 'content-type': 'application/json', cookie: host.cookieHeader() }, body: JSON.stringify({ mafia: true }) });
    expect(raw.status).toBe(403);
    for (const bad of [{}, { mafia: 'yes' }, { mafia: true, chess: true }]) expect((await show(bad as any)).status).toBe(400);
    expect((await pub()).data).toEqual({ bingo: true, mafia: false, npat: true, ocho: false });
    const ok = await show({ mafia: true });
    expect(ok.status).toBe(200);
    expect(ok.data).toEqual({ bingo: true, mafia: true, npat: true, ocho: false });
    expect((await pub()).data).toEqual({ bingo: true, mafia: true, npat: true, ocho: false });
    const [log] = await query<any>(getPool(), "SELECT details FROM audit_logs WHERE action = 'SITE_GAMES_VISIBILITY' ORDER BY id DESC LIMIT 1");
    const d = typeof log.details === 'string' ? JSON.parse(log.details) : log.details;
    expect(d.after).toEqual({ bingo: true, mafia: true, npat: true, ocho: false });
    await show({ mafia: false });
  });

  it('a hidden Mafia game refuses NEW joins but existing players, recovery, TV and host tools keep working', async () => {
    await show({ mafia: true });
    const g = await createMafia();
    const p = new HttpClient(srv.base);
    const j = await p.post('/api/mafia/join', { pin: g.pin, name: 'Early Bird' });
    expect(j.status).toBe(201);
    await show({ mafia: false });

    const late = await new HttpClient(srv.base).post('/api/mafia/join', { pin: g.pin, name: 'Late Comer' });
    expect(late.status).toBe(403);
    expect(late.data.error.code).toBe('GAME_HIDDEN');
    expect(late.data.error.message).toMatch(/isn't open right now/);
    // No PIN probing while hidden: a wrong PIN gets the same answer.
    expect((await new HttpClient(srv.base).post('/api/mafia/join', { pin: '000000', name: 'Guess' })).data.error.code).toBe('GAME_HIDDEN');

    expect((await p.get('/api/mafia/me')).status).toBe(200);
    const recover = await new HttpClient(srv.base).post('/api/mafia/recover', { pin: g.pin, name: 'Early Bird', recoveryCode: j.data.recoveryCode });
    expect(recover.status).toBe(200);
    expect((await new HttpClient(srv.base).get(`/api/mafia/tv/${g.token}/state`)).status).toBe(200);
    // Host side is unaffected: create games, add practice players, read state.
    const g2 = await createMafia();
    expect((await host.post(`/api/mafia/host/games/${g2.id}/practice-players`, { count: 2 })).status).toBe(201);
    expect((await host.get(`/api/mafia/host/games/${g2.id}`)).status).toBe(200);

    await show({ mafia: true });
    expect((await new HttpClient(srv.base).post('/api/mafia/join', { pin: g.pin, name: 'Late Comer' })).status).toBe(201);
    await show({ mafia: false });
  });

  it('a hidden Bingo game refuses NEW joins but existing players keep playing and recovering', async () => {
    const g = await createGame(host, { name: 'Vis Bingo' });
    const { client: p, res } = await joinPlayer(srv.base, g.pin, 'Minh Anh');
    expect(res.status).toBe(201);
    expect((await show({ bingo: false })).data).toEqual({ bingo: false, mafia: false, npat: true, ocho: false });

    const late = await joinPlayer(srv.base, g.pin, 'Late Bingo');
    expect(late.res.status).toBe(403);
    expect(late.res.data.error.code).toBe('GAME_HIDDEN');
    expect((await p.get('/api/player/state')).status).toBe(200);
    expect((await host.post(`/api/host/games/${g.id}/status/start`)).status).toBe(200);
    expect((await p.post('/api/player/marks', { number: (await p.get('/api/player/state')).data.ticket.grid[0][0], marked: true })).status).toBe(200);
    expect((await new HttpClient(srv.base).post('/api/player/recover', { pin: g.pin, name: 'Minh Anh', recoveryCode: res.data.recoveryCode })).status).toBe(200);
    expect((await new HttpClient(srv.base).get(`/api/tv/${g.tvToken}/state`)).status).toBe(200);
    expect((await createGame(host, { name: 'Still creatable' })).id).toBeGreaterThan(0);

    expect((await show({ bingo: true })).data).toEqual({ bingo: true, mafia: false, npat: true, ocho: false });
    const g3 = await createGame(host, { name: 'Vis Bingo 3' });
    expect((await joinPlayer(srv.base, g3.pin, 'Visible Again')).res.status).toBe(201);
  });
});
