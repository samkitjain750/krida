import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { HttpClient } from '../scripts/lib/client';
import { ADMIN2, hostClient, joinPlayer, createGame as createBingoGame, socketFor, startServer, waitFor } from './helpers';
import { getPool, query } from '../src/db/pool';
import { createApp } from '../src/app';

let srv: Awaited<ReturnType<typeof startServer>>;
let god: HttpClient;
beforeAll(async () => { srv = await startServer(); god = await hostClient(srv.base); });
afterAll(async () => { await srv.close(); });

type Role = 'MAFIA' | 'DOCTOR' | 'DETECTIVE' | 'CITIZEN';
interface P { id: number; name: string; role: Role; c: HttpClient }

const DEFAULTS = {
  discussionSeconds: 180, votingSeconds: 60, roleRevealEnabled: true, doctorSelfSaveEnabled: true, doctorConsecutiveProtectionEnabled: false,
  tieRule: 'REVOTE_THEN_NONE', selfVoteEnabled: false, voteChangeEnabled: true, mafiaChatEnabled: true, mafiaDecisionRule: 'MAJORITY',
};
async function createMafia(o: Partial<typeof DEFAULTS> & { totalPlayers: number; mafiaCount: number; doctorCount: number; detectiveCount: number }) {
  const r = await god.post('/api/mafia/host/games', { title: 'Mafia Test', ...DEFAULTS, ...o });
  if (r.status !== 201) throw new Error(JSON.stringify(r.data));
  const st = (await god.get(`/api/mafia/host/games/${r.data.id}`)).data;
  return { id: r.data.id as number, pin: st.pin as string, token: st.game.displayToken as string, code: st.game.code as string };
}
async function joinN(pin: string, n: number, prefix = 'P') {
  const out: HttpClient[] = [];
  for (let i = 0; i < n; i++) {
    const c = new HttpClient(srv.base);
    const r = await c.post('/api/mafia/join', { pin, name: `${prefix}${i + 1}` });
    if (r.status !== 201) throw new Error(JSON.stringify(r.data));
    out.push(c);
  }
  return out;
}
async function startedGame(cfg: Parameters<typeof createMafia>[0]) {
  const g = await createMafia(cfg);
  const clients = await joinN(g.pin, cfg.totalPlayers);
  const s = await god.post(`/api/mafia/host/games/${g.id}/start`);
  if (s.status !== 200) throw new Error(JSON.stringify(s.data));
  const players: P[] = [];
  for (const c of clients) {
    const me = (await c.get('/api/mafia/me')).data.me;
    players.push({ id: me.id, name: me.name, role: me.role, c });
  }
  return { g, players, by: (r: Role) => players.filter((p) => p.role === r) };
}
const gv = async (id: number) => (await god.get(`/api/mafia/host/games/${id}`)).data;
async function next(id: number, override?: unknown) {
  const s = await gv(id);
  return god.post(`/api/mafia/host/games/${id}/next`, { expectedNight: s.game.night, expectedIndex: s.game.instructionIndex, override });
}
async function nextUntil(id: number, key: string) {
  for (let i = 0; i < 15; i++) {
    const s = await gv(id);
    if (s.step?.key === key) return s;
    const r = await next(id);
    if (r.status !== 200) throw new Error(`next failed at ${s.step?.key}: ${JSON.stringify(r.data)}`);
  }
  throw new Error(`never reached ${key}`);
}

describe('Mafia setup & God-only access', () => {
  it('validates the configuration and shows the distribution', async () => {
    const bad = async (o: any) => (await god.post('/api/mafia/host/games', { title: 'x x', ...DEFAULTS, ...o })).status;
    expect(await bad({ totalPlayers: 5, mafiaCount: 1, doctorCount: 0, detectiveCount: 0 })).toBe(400);
    expect(await bad({ totalPlayers: 10, mafiaCount: 0, doctorCount: 1, detectiveCount: 1 })).toBe(400);
    expect(await bad({ totalPlayers: 6, mafiaCount: 2, doctorCount: 2, detectiveCount: 2 })).toBe(400);
    expect(await bad({ totalPlayers: 31, mafiaCount: 4, doctorCount: 1, detectiveCount: 1 })).toBe(400);
    const g = await createMafia({ totalPlayers: 20, mafiaCount: 4, doctorCount: 1, detectiveCount: 1 });
    const s = await gv(g.id);
    expect(s.distribution).toEqual({ MAFIA: 4, DOCTOR: 1, DETECTIVE: 1, CITIZEN: 14, total: 20 });
    expect(s.config).toMatchObject({ discussionSeconds: 180, votingSeconds: 60, roleRevealEnabled: true, doctorSelfSaveEnabled: true, doctorConsecutiveProtectionEnabled: false, selfVoteEnabled: false, tieRule: 'REVOTE_THEN_NONE' });
  });

  it('God routes need the host session and ownership; players cannot use them', async () => {
    const g = await createMafia({ totalPlayers: 6, mafiaCount: 1, doctorCount: 1, detectiveCount: 1 });
    const anon = new HttpClient(srv.base);
    expect((await anon.get(`/api/mafia/host/games/${g.id}`)).status).toBe(401);
    const other = await hostClient(srv.base, ADMIN2);
    expect((await other.get(`/api/mafia/host/games/${g.id}`)).status).toBe(403);
    expect((await other.post(`/api/mafia/host/games/${g.id}/start`)).status).toBe(403);
    const [p] = await joinN(g.pin, 1);
    expect((await p.get(`/api/mafia/host/games/${g.id}`)).status).toBe(401);
    expect((await p.post(`/api/mafia/host/games/${g.id}/start`)).status).toBe(401);
    expect((await p.get(`/api/mafia/host/games/${g.id}/history`)).status).toBe(401);
  });
});

describe('joining', () => {
  it('PIN + name, duplicate names, capacity, start lock, Bingo identity reuse', async () => {
    const g = await createMafia({ totalPlayers: 6, mafiaCount: 1, doctorCount: 0, detectiveCount: 0 });
    const c = new HttpClient(srv.base);
    expect((await c.post('/api/mafia/join', { pin: '000000', name: 'Ann' })).status).toBe(404);
    expect((await c.post('/api/mafia/join', { pin: g.pin, name: 'Ann' })).status).toBe(201);
    expect((await new HttpClient(srv.base).post('/api/mafia/join', { pin: g.pin, name: 'ann' })).data.error.code).toBe('NAME_TAKEN');
    // A guest who already plays Bingo on this phone joins Mafia with the same identity (no new name needed).
    const bg = await createBingoGame(god);
    const { client: bingo } = await joinPlayer(srv.base, bg.pin, 'Bingo Bao');
    expect((await bingo.get('/api/mafia/identity')).data.bingo).toEqual({ name: 'Bingo Bao' });
    const j = await bingo.post('/api/mafia/join', { pin: g.pin, useBingoIdentity: true });
    expect(j.status).toBe(201);
    expect(j.data.name).toBe('Bingo Bao');
    const [row] = await query<any>(getPool(), 'SELECT bingo_player_id FROM mafia_players WHERE game_id = ? AND display_name = ?', [g.id, 'Bingo Bao']);
    expect(row.bingo_player_id).toBeTruthy();
    expect((await bingo.get('/api/player/state')).status).toBe(200); // the Bingo session is untouched
    await joinN(g.pin, 4, 'X');
    expect((await new HttpClient(srv.base).post('/api/mafia/join', { pin: g.pin, name: 'Late' })).data.error.code).toBe('GAME_FULL');
    // Roster appears in God's list; role is null before the start.
    const s = await gv(g.id);
    expect(s.players).toHaveLength(6);
    expect(s.players.every((p: any) => p.role === null)).toBe(true);
    expect((await god.post(`/api/mafia/host/games/${g.id}/start`)).status).toBe(200);
    expect((await god.post(`/api/mafia/host/games/${g.id}/start`)).status).toBe(409);
    await god.patch(`/api/mafia/host/games/${g.id}/settings`, { joiningOpen: true });
    expect((await new HttpClient(srv.base).post('/api/mafia/join', { pin: g.pin, name: 'Later' })).data.error.code).toBe('GAME_STARTED');
  });

  it('START needs exactly the configured number of players (or God adjusts the total)', async () => {
    const g = await createMafia({ totalPlayers: 8, mafiaCount: 2, doctorCount: 1, detectiveCount: 1 });
    await joinN(g.pin, 7);
    const r = await god.post(`/api/mafia/host/games/${g.id}/start`);
    expect(r.status).toBe(409);
    expect(r.data.error.code).toBe('COUNT_MISMATCH');
    expect((await god.patch(`/api/mafia/host/games/${g.id}/settings`, { totalPlayers: 7 })).status).toBe(200);
    expect((await god.post(`/api/mafia/host/games/${g.id}/start`)).status).toBe(200);
  });
});

describe('role assignment & privacy', () => {
  it('assigns 4 Mafia / 1 Doctor / 1 Detective / 14 Citizens with no duplicates, privately', async () => {
    const { g, players, by } = await startedGame({ totalPlayers: 20, mafiaCount: 4, doctorCount: 1, detectiveCount: 1 });
    expect([by('MAFIA').length, by('DOCTOR').length, by('DETECTIVE').length, by('CITIZEN').length]).toEqual([4, 1, 1, 14]);
    const rows = await query<any>(getPool(), 'SELECT id, role FROM mafia_players WHERE game_id = ?', [g.id]);
    expect(new Set(rows.map((r) => r.id)).size).toBe(20);
    expect(rows.every((r) => r.role)).toBe(true);

    const visibleRoles = async (p: P) => (await p.c.get('/api/mafia/me')).data.roster.filter((r: any) => r.role).map((r: any) => r.id).sort();
    for (const c of by('CITIZEN').slice(0, 3)) expect(await visibleRoles(c)).toEqual([c.id]);
    expect(await visibleRoles(by('DOCTOR')[0])).toEqual([by('DOCTOR')[0].id]);
    expect(await visibleRoles(by('DETECTIVE')[0])).toEqual([by('DETECTIVE')[0].id]);
    const m = by('MAFIA')[0];
    const mv = (await m.c.get('/api/mafia/me')).data;
    expect(await visibleRoles(m)).toEqual(by('MAFIA').map((p) => p.id).sort());
    expect(mv.roster.filter((r: any) => r.role).every((r: any) => r.role === 'MAFIA')).toBe(true);
    expect(mv.mafia.teammates.map((t: any) => t.id).sort()).toEqual(by('MAFIA').filter((p) => p.id !== m.id).map((p) => p.id).sort());
    // Non-Mafia never get the Mafia panel.
    expect((await by('CITIZEN')[0].c.get('/api/mafia/me')).data.mafia).toBeNull();
    // TV / public: no role anywhere.
    const tv = (await new HttpClient(srv.base).get(`/api/mafia/tv/${g.token}/state`)).data;
    expect(tv.roster.every((r: any) => r.role === null)).toBe(true);
    expect(JSON.stringify(tv)).not.toMatch(/DOCTOR|DETECTIVE|CITIZEN|"MAFIA"/);
    // God sees all roles.
    expect((await gv(g.id)).players.every((p: any) => p.role)).toBe(true);
    // Roles cannot be changed: there is no endpoint, and a second start is refused.
    expect((await god.post(`/api/mafia/host/games/${g.id}/start`)).status).toBe(409);
    // Unauthorised: no session → 401; results/TV results do not reveal roles before the end.
    expect((await new HttpClient(srv.base).get('/api/mafia/me')).status).toBe(401);
    const tvRes = (await new HttpClient(srv.base).get(`/api/mafia/tv/${g.token}/results`)).data;
    expect(tvRes.players.every((p: any) => p.role === null)).toBe(true);
    expect((await by('CITIZEN')[0].c.get('/api/mafia/me/results')).status).toBe(409);
    void players;
  });
});

describe('THE acceptance scenario: 20 players, 4 Mafia, 1 Doctor, 1 Detective', () => {
  it('runs night → day → vote → next night with all the rules', async () => {
    const { g, players, by } = await startedGame({ totalPlayers: 20, mafiaCount: 4, doctorCount: 1, detectiveCount: 1 });
    const mafia = by('MAFIA'), doc = by('DOCTOR')[0], det = by('DETECTIVE')[0], cit = by('CITIZEN');
    for (const p of players) expect((await p.c.post('/api/mafia/me/role-seen')).status).toBe(200);
    expect((await gv(g.id)).players.every((p: any) => p.roleSeen)).toBe(true);

    expect((await god.post(`/api/mafia/host/games/${g.id}/night`)).status).toBe(200);
    let s = await gv(g.id);
    expect(s.step).toMatchObject({ key: 'EVERYONE_SLEEP', narration: 'Everyone, close your eyes.' });
    expect(s.step.progress).toEqual({ position: 1, total: 12 });
    // Double-click: a stale NEXT is ignored.
    expect((await god.post(`/api/mafia/host/games/${g.id}/next`, { expectedNight: 1, expectedIndex: 0 })).status).toBe(200);
    expect((await god.post(`/api/mafia/host/games/${g.id}/next`, { expectedNight: 1, expectedIndex: 0 })).data.error.code).toBe('STALE_STEP');
    s = await gv(g.id);
    expect(s.step.key).toBe('MAFIA_WAKE');

    // Doctor cannot act during the Mafia turn; citizens can never use Mafia actions.
    expect((await doc.c.post('/api/mafia/me/protect', { targetId: cit[0].id })).data.error.code).toBe('NOT_YOUR_TURN');
    expect((await cit[0].c.post('/api/mafia/me/mafia-target', { targetId: cit[1].id })).status).toBe(403);
    await nextUntil(g.id, 'MAFIA_ACT');
    // NEXT without a Mafia decision needs an override.
    const blocked = await next(g.id);
    expect(blocked.status).toBe(409);
    expect(blocked.data.error.code).toBe('ACTION_PENDING');
    // Collective decision: 2 of 4 → pending; 3 of 4 → agreed (majority). Teammates cannot be targeted.
    const victim = cit[0];
    expect((await mafia[0].c.post('/api/mafia/me/mafia-target', { targetId: mafia[1].id })).status).toBe(400);
    expect((await mafia[0].c.post('/api/mafia/me/mafia-target', { targetId: victim.id })).data.status).toBe('PENDING');
    expect((await mafia[1].c.post('/api/mafia/me/mafia-target', { targetId: victim.id })).data.status).toBe('PENDING');
    expect((await gv(g.id)).actions.MAFIA.status).toBe('PENDING');
    // Teammates see each other's picks.
    const mv = (await mafia[2].c.get('/api/mafia/me')).data.mafia;
    expect(mv.picks.map((p: any) => p.voterId).sort()).toEqual([mafia[0].id, mafia[1].id].sort());
    expect((await mafia[2].c.post('/api/mafia/me/mafia-target', { targetId: victim.id })).data.status).toBe('AGREED');
    s = await gv(g.id);
    expect(s.actions.MAFIA).toMatchObject({ status: 'SUBMITTED', targetName: victim.name });
    // REPEAT does not change or duplicate the submitted action.
    const before = await query<any>(getPool(), 'SELECT COUNT(*) AS n FROM mafia_actions WHERE game_id = ?', [g.id]);
    expect((await god.post(`/api/mafia/host/games/${g.id}/repeat`)).status).toBe(200);
    expect((await god.post(`/api/mafia/host/games/${g.id}/repeat`)).status).toBe(200);
    const after = await query<any>(getPool(), 'SELECT COUNT(*) AS n FROM mafia_actions WHERE game_id = ?', [g.id]);
    expect(after[0].n).toBe(before[0].n);
    expect((await gv(g.id)).actions.MAFIA.status).toBe('SUBMITTED');
    // NEXT → "Mafia, close your eyes" locks the decision; PREVIOUS keeps it; late changes are refused.
    expect((await next(g.id)).status).toBe(200);
    expect((await gv(g.id)).actions.MAFIA.status).toBe('LOCKED');
    s = await gv(g.id);
    expect((await god.post(`/api/mafia/host/games/${g.id}/previous`, { expectedNight: 1, expectedIndex: s.game.instructionIndex })).status).toBe(200);
    s = await gv(g.id);
    expect(s.step.key).toBe('MAFIA_ACT');
    expect(s.actions.MAFIA).toMatchObject({ status: 'LOCKED', targetName: victim.name });
    expect((await mafia[3].c.post('/api/mafia/me/mafia-target', { targetId: cit[1].id })).data.error.code).toBe('ACTION_LOCKED');

    // PAUSE freezes NEXT and actions; RESUME continues from the same step.
    expect((await god.post(`/api/mafia/host/games/${g.id}/pause`)).status).toBe(200);
    expect((await next(g.id)).data.error.code).toBe('PAUSED');
    expect((await god.post(`/api/mafia/host/games/${g.id}/resume`)).status).toBe(200);
    expect((await gv(g.id)).step.key).toBe('MAFIA_ACT');

    // Doctor saves somebody else; Detective investigates a Mafia member.
    await nextUntil(g.id, 'DOCTOR_ACT');
    expect((await mafia[0].c.post('/api/mafia/me/mafia-target', { targetId: cit[1].id })).data.error.code).toBe('NOT_YOUR_TURN');
    expect((await doc.c.post('/api/mafia/me/protect', { targetId: cit[5].id })).status).toBe(200);
    expect((await gv(g.id)).actions.DOCTOR.status).toBe('SUBMITTED');
    await nextUntil(g.id, 'DETECTIVE_ACT');
    expect((await det.c.post('/api/mafia/me/investigate', { targetId: det.id })).status).toBe(400);
    const inv = await det.c.post('/api/mafia/me/investigate', { targetId: mafia[0].id });
    expect(inv.data).toEqual({ result: 'MAFIA', targetName: mafia[0].name });
    expect((await det.c.post('/api/mafia/me/investigate', { targetId: cit[2].id })).data.error.code).toBe('ALREADY_INVESTIGATED');
    expect((await det.c.get('/api/mafia/me')).data.detective.tonight).toEqual({ target: mafia[0].name, result: 'MAFIA' });
    // Nobody else sees the investigation.
    for (const p of [mafia[0], doc, cit[0]]) {
      const v = (await p.c.get('/api/mafia/me')).data;
      expect(v.detective).toBeNull();
      expect(JSON.stringify(v)).not.toContain('NOT_MAFIA');
    }
    expect(JSON.stringify((await new HttpClient(srv.base).get(`/api/mafia/tv/${g.token}/state`)).data)).not.toMatch(/NOT_MAFIA|"result"|"MAFIA"/);
    expect((await gv(g.id)).actions.DETECTIVE.results).toEqual([{ detective: det.name, target: mafia[0].name, result: 'MAFIA' }]);

    // Everyone wakes up → the server resolves the night: victim was not protected → eliminated, role revealed.
    s = await nextUntil(g.id, 'EVERYONE_WAKE');
    expect((await next(g.id)).status).toBe(200);
    s = await gv(g.id);
    expect(s.step.key).toBe('ANNOUNCE');
    expect(s.narration.text).toBe(`Unfortunately, ${victim.name} has been eliminated. They were a Citizen.`);
    expect(s.players.find((p: any) => p.id === victim.id).alive).toBe(false);
    const tv = (await new HttpClient(srv.base).get(`/api/mafia/tv/${g.token}/state`)).data;
    expect(tv.game.aliveCount).toBe(19);
    expect(tv.roster.find((r: any) => r.id === victim.id)).toMatchObject({ alive: false, role: 'CITIZEN' });
    expect(tv.roster.filter((r: any) => r.role).length).toBe(1);
    // The eliminated player sees their own role but not the survivors'.
    const ev = (await victim.c.get('/api/mafia/me')).data;
    expect(ev.me.alive).toBe(false);
    expect(ev.roster.filter((r: any) => r.role).map((r: any) => r.id)).toEqual([victim.id]);

    // Day: discussion timer, then voting.
    expect((await next(g.id)).status).toBe(200);
    s = await gv(g.id);
    expect(s.game.phase).toBe('DAY');
    expect(s.narration.text).toBe('You may now discuss. Find the Mafia among you!');
    expect((await god.post(`/api/mafia/host/games/${g.id}/discussion`)).status).toBe(200);
    s = await gv(g.id);
    expect(new Date(s.game.timerEndsAt).getTime() - new Date(s.serverNow).getTime()).toBeGreaterThan(170_000);
    expect((await god.post(`/api/mafia/host/games/${g.id}/night`)).status).toBe(409); // cannot skip the vote
    expect((await god.post(`/api/mafia/host/games/${g.id}/voting/start`)).status).toBe(200);

    // Votes: eliminated cannot vote, nobody votes for themselves or an eliminated player.
    expect((await victim.c.post('/api/mafia/me/vote', { targetId: mafia[0].id })).status).toBe(403);
    expect((await cit[1].c.post('/api/mafia/me/vote', { targetId: cit[1].id })).data.error.code).toBe('NO_SELF_VOTE');
    expect((await cit[1].c.post('/api/mafia/me/vote', { targetId: victim.id })).data.error.code).toBe('TARGET_ELIMINATED');
    // 19 living players vote at the same moment: 12 for mafia[0], 7 for cit[1] (cit[1] votes for mafia[0]).
    const living = players.filter((p) => p.id !== victim.id);
    const targetOf = (p: P, i: number) => (p.id === mafia[0].id ? cit[1].id : i < 12 ? mafia[0].id : cit[1].id);
    const res = await Promise.all(living.map((p, i) => p.c.post('/api/mafia/me/vote', { targetId: targetOf(p, i) === p.id ? mafia[0].id : targetOf(p, i) })));
    expect(res.every((r) => r.status === 200)).toBe(true);
    // A player can change their vote (setting on) but never has two votes.
    expect((await living[18].c.post('/api/mafia/me/vote', { targetId: mafia[0].id })).data.changed).toBe(true);
    const [{ n }] = await query<any>(getPool(), 'SELECT COUNT(*) AS n FROM mafia_votes WHERE game_id = ?', [g.id]);
    expect(Number(n)).toBe(19);
    // Votes are private before the reveal: other players, TV and God see participation only.
    const pv = (await cit[3].c.get('/api/mafia/me')).data.voting;
    expect(pv).toMatchObject({ votedCount: 19, eligibleCount: 19, results: null });
    expect((await new HttpClient(srv.base).get(`/api/mafia/tv/${g.token}/state`)).data.voting.results).toBeNull();
    s = await gv(g.id);
    expect(s.voting.results).toBeNull();
    expect(s.players.filter((p: any) => p.voted).length).toBe(19);

    // God closes (locks) voting → sees the counts → reveals → elimination + role reveal.
    expect((await god.post(`/api/mafia/host/games/${g.id}/voting/close`)).status).toBe(200);
    expect((await cit[4].c.post('/api/mafia/me/vote', { targetId: cit[1].id })).data.error.code).toBe('VOTING_CLOSED');
    s = await gv(g.id);
    const top = s.voting.results.counts[0];
    expect(top.id).toBe(mafia[0].id);
    expect(s.voting.results.breakdown).toBeUndefined();
    expect((await cit[3].c.get('/api/mafia/me')).data.voting.results).toBeNull();
    const rv = await god.post(`/api/mafia/host/games/${g.id}/voting/reveal`);
    expect(rv.data.announcement).toBe(`The village has voted. ${mafia[0].name} has been eliminated. They were a member of the Mafia.`);
    expect(rv.data.ended).toBeNull(); // 3 Mafia vs 15 others → continue
    s = await gv(g.id);
    expect(s.voting.results.breakdown).toHaveLength(19);
    expect((await cit[3].c.get('/api/mafia/me')).data.voting.results.counts[0].id).toBe(mafia[0].id);
    // The eliminated Mafia member is removed: no more actions, no teammates panel.
    const m0 = (await mafia[0].c.get('/api/mafia/me')).data;
    expect(m0.me.alive).toBe(false);
    expect(m0.mafia).toBeNull();

    // Next night starts; the eliminated Mafia member cannot act.
    expect((await god.post(`/api/mafia/host/games/${g.id}/night`)).status).toBe(200);
    await nextUntil(g.id, 'MAFIA_ACT');
    expect((await mafia[0].c.post('/api/mafia/me/mafia-target', { targetId: cit[2].id })).status).toBe(403);
    // 3 living Mafia: majority is 2.
    expect((await mafia[1].c.post('/api/mafia/me/mafia-target', { targetId: doc.id })).data.status).toBe('PENDING');
    expect((await mafia[2].c.post('/api/mafia/me/mafia-target', { targetId: doc.id })).data).toMatchObject({ status: 'AGREED', needed: 2 });
    await nextUntil(g.id, 'DOCTOR_ACT');
    // Doctor protected cit[5] last night: consecutive protection is blocked; self-save allowed.
    expect((await doc.c.post('/api/mafia/me/protect', { targetId: cit[5].id })).data.error.code).toBe('NO_CONSECUTIVE');
    expect((await doc.c.post('/api/mafia/me/protect', { targetId: doc.id })).status).toBe(200);
    await nextUntil(g.id, 'DETECTIVE_ACT');
    expect((await det.c.post('/api/mafia/me/investigate', { targetId: cit[2].id })).data.result).toBe('NOT_MAFIA');
    await nextUntil(g.id, 'EVERYONE_WAKE');
    await next(g.id);
    s = await gv(g.id);
    expect(s.narration.text).toBe('Fortunately, the Doctor saved the victim. Nobody was eliminated last night.');
    expect(s.players.find((p: any) => p.id === doc.id).alive).toBe(true);
    expect(s.game.aliveCount).toBe(18);

    // History: complete for God (incl. secret detail), public timeline sanitised.
    const hist = (await god.get(`/api/mafia/host/games/${g.id}/history`)).data.events;
    expect(hist.map((e: any) => e.type)).toEqual(expect.arrayContaining(['GAME_STARTED', 'ROLES_ASSIGNED', 'NIGHT_STARTED', 'MAFIA_VOTE', 'DOCTOR_PROTECT', 'DETECTIVE_INVESTIGATE', 'NIGHT_RESOLVED', 'VOTING_STARTED', 'VOTE_CAST', 'VOTING_CLOSED', 'VOTE_ELIMINATION', 'NARRATION_REPEATED', 'GAME_PAUSED', 'GAME_RESUMED']));
  }, 60000);
});

describe('overrides, skipping absent roles, ties and victory', () => {
  it('skips Doctor/Detective steps when absent and allows an audited no-kill override', async () => {
    const { g, by } = await startedGame({ totalPlayers: 6, mafiaCount: 1, doctorCount: 0, detectiveCount: 0 });
    await god.post(`/api/mafia/host/games/${g.id}/night`);
    let s = await gv(g.id);
    expect(s.plan.filter((p: any) => !p.skipped).map((p: any) => p.key)).toEqual(['EVERYONE_SLEEP', 'MAFIA_WAKE', 'MAFIA_ACT', 'MAFIA_SLEEP', 'EVERYONE_WAKE', 'ANNOUNCE']);
    await nextUntil(g.id, 'MAFIA_ACT');
    expect((await next(g.id, { role: 'MAFIA', mode: 'SKIP', reason: '' })).status).toBe(400); // reason required
    expect((await next(g.id, { role: 'MAFIA', mode: 'SKIP', reason: 'Mafia phone died' })).status).toBe(200);
    s = await gv(g.id);
    expect(s.step.key).toBe('MAFIA_SLEEP');
    expect(s.actions.MAFIA.status).toBe('SKIPPED');
    expect((await next(g.id)).status).toBe(200);
    expect((await gv(g.id)).step.key).toBe('EVERYONE_WAKE'); // Doctor + Detective skipped automatically
    await next(g.id);
    expect((await gv(g.id)).narration.text).toBe('The night passed quietly. Nobody was eliminated last night.');
    const hist = (await god.get(`/api/mafia/host/games/${g.id}/history`)).data.events;
    expect(hist.find((e: any) => e.type === 'OVERRIDE_ADVANCE_WITHOUT_ACTION')).toMatchObject({ override: true, details: { reason: 'Mafia phone died', mode: 'SKIP' } });
    void by;
  });

  it('tie → revote among tied → still tied → nobody eliminated (recorded)', async () => {
    const { g, players, by } = await startedGame({ totalPlayers: 6, mafiaCount: 1, doctorCount: 0, detectiveCount: 0 });
    await god.post(`/api/mafia/host/games/${g.id}/night`);
    await nextUntil(g.id, 'MAFIA_ACT');
    await next(g.id, { role: 'MAFIA', mode: 'SKIP', reason: 'test' });
    await nextUntil(g.id, 'ANNOUNCE');
    await next(g.id);
    await god.post(`/api/mafia/host/games/${g.id}/voting/start`);
    const [a, b, c, d, e, f] = players;
    // 3 for a, 3 for b (a and b vote for each other's side)
    await a.c.post('/api/mafia/me/vote', { targetId: b.id }); await b.c.post('/api/mafia/me/vote', { targetId: a.id });
    await c.c.post('/api/mafia/me/vote', { targetId: a.id }); await d.c.post('/api/mafia/me/vote', { targetId: b.id });
    await e.c.post('/api/mafia/me/vote', { targetId: a.id }); await f.c.post('/api/mafia/me/vote', { targetId: b.id });
    await god.post(`/api/mafia/host/games/${g.id}/voting/close`);
    const r1 = await god.post(`/api/mafia/host/games/${g.id}/voting/reveal`);
    expect(r1.data.announcement).toMatch(/tie/i);
    expect((await god.post(`/api/mafia/host/games/${g.id}/night`)).data.error.code).toBe('REVOTE_PENDING');
    expect((await god.post(`/api/mafia/host/games/${g.id}/voting/revote`)).status).toBe(200);
    // Only the tied players are candidates now.
    expect((await c.c.post('/api/mafia/me/vote', { targetId: d.id })).data.error.code).toBe('NOT_A_CANDIDATE');
    expect((await c.c.get('/api/mafia/me')).data.voting.candidates.map((x: any) => x.id).sort()).toEqual([a.id, b.id].sort());
    await a.c.post('/api/mafia/me/vote', { targetId: b.id }); await b.c.post('/api/mafia/me/vote', { targetId: a.id });
    await god.post(`/api/mafia/host/games/${g.id}/voting/close`);
    const r2 = await god.post(`/api/mafia/host/games/${g.id}/voting/reveal`);
    expect(r2.data.announcement).toBe('The vote is still tied. Nobody is eliminated today.');
    expect((await gv(g.id)).game.aliveCount).toBe(6);
    const types = (await god.get(`/api/mafia/host/games/${g.id}/history`)).data.events.map((x: any) => x.type);
    expect(types).toEqual(expect.arrayContaining(['VOTE_TIE', 'REVOTE_STARTED', 'VOTE_NO_ELIMINATION']));
    expect((await god.post(`/api/mafia/host/games/${g.id}/night`)).status).toBe(200);
    void by;
  });

  it('village wins when the last Mafia is voted out; roles revealed on request', async () => {
    const { g, players, by } = await startedGame({ totalPlayers: 6, mafiaCount: 1, doctorCount: 1, detectiveCount: 0, roleRevealEnabled: false });
    const m = by('MAFIA')[0];
    await god.post(`/api/mafia/host/games/${g.id}/night`);
    await nextUntil(g.id, 'MAFIA_ACT');
    const v = by('CITIZEN')[0];
    await m.c.post('/api/mafia/me/mafia-target', { targetId: v.id });
    await nextUntil(g.id, 'DOCTOR_ACT');
    await by('DOCTOR')[0].c.post('/api/mafia/me/protect', { targetId: by('DOCTOR')[0].id });
    await nextUntil(g.id, 'EVERYONE_WAKE');
    await next(g.id);
    // Role reveal OFF: the eliminated role stays hidden from others.
    expect((await gv(g.id)).narration.text).toBe(`Unfortunately, ${v.name} has been eliminated.`);
    expect((await by('CITIZEN')[1].c.get('/api/mafia/me')).data.roster.find((r: any) => r.id === v.id).role).toBeNull();
    await next(g.id);
    await god.post(`/api/mafia/host/games/${g.id}/voting/start`);
    for (const p of players.filter((p) => p.id !== v.id)) await p.c.post('/api/mafia/me/vote', { targetId: p.id === m.id ? by('DOCTOR')[0].id : m.id });
    await god.post(`/api/mafia/host/games/${g.id}/voting/close`);
    const r = await god.post(`/api/mafia/host/games/${g.id}/voting/reveal`);
    expect(r.data.ended).toBe('VILLAGE');
    let s = await gv(g.id);
    // Game over: every role is revealed automatically (changed: previously God had to press "Reveal all roles").
    expect(s.game).toMatchObject({ status: 'ENDED', phase: 'ENDED', winningTeam: 'VILLAGE', rolesRevealed: true });
    // Game over: no more actions or votes.
    expect((await players[1].c.post('/api/mafia/me/vote', { targetId: players[2].id })).data.error.code).toBe('GAME_OVER');
    expect((await god.post(`/api/mafia/host/games/${g.id}/night`)).data.error.code).toBe('GAME_OVER');
    const [w] = await query<any>(getPool(), 'SELECT winning_team FROM mafia_winners WHERE game_id = ?', [g.id]);
    expect(w.winning_team).toBe('VILLAGE');
    expect((await god.post(`/api/mafia/host/games/${g.id}/reveal-roles`)).status).toBe(200);
    s = await gv(g.id);
    expect(s.game.rolesRevealed).toBe(true);
    const tv = (await new HttpClient(srv.base).get(`/api/mafia/tv/${g.token}/state`)).data;
    expect(tv.roster.every((x: any) => x.role)).toBe(true);
    const res = (await players[0].c.get('/api/mafia/me/results')).data;
    expect(res.winningTeam).toBe('VILLAGE');
    expect(res.players.every((x: any) => x.role)).toBe(true);
  });

  it('Mafia win at parity, including after an audited manual elimination; restore is audited', async () => {
    const { g, by } = await startedGame({ totalPlayers: 6, mafiaCount: 2, doctorCount: 0, detectiveCount: 0 });
    await god.post(`/api/mafia/host/games/${g.id}/night`);
    const [c1, c2, c3, c4] = by('CITIZEN');
    expect((await god.post(`/api/mafia/host/games/${g.id}/players/${c1.id}/eliminate`, {})).status).toBe(400); // reason required
    expect((await god.post(`/api/mafia/host/games/${g.id}/players/${c1.id}/eliminate`, { reason: 'Left the event' })).data.ended).toBeNull();
    expect((await god.post(`/api/mafia/host/games/${g.id}/players/${c1.id}/restore`, { reason: 'Came back' })).status).toBe(200);
    expect((await gv(g.id)).players.find((p: any) => p.id === c1.id).alive).toBe(true);
    await god.post(`/api/mafia/host/games/${g.id}/players/${c1.id}/eliminate`, { reason: 'Left again' });
    // 2 Mafia vs 3 → continue; the night kill makes it 2 vs 2 → Mafia win immediately (no voting).
    await nextUntil(g.id, 'MAFIA_ACT');
    for (const m of by('MAFIA')) await m.c.post('/api/mafia/me/mafia-target', { targetId: c2.id });
    await nextUntil(g.id, 'EVERYONE_WAKE');
    const r = await next(g.id);
    expect(r.data.ended).toBe('MAFIA');
    const s = await gv(g.id);
    expect(s.game).toMatchObject({ status: 'ENDED', winningTeam: 'MAFIA' });
    expect((await god.post(`/api/mafia/host/games/${g.id}/voting/start`)).data.error.code).toBe('GAME_OVER');
    const hist = (await god.get(`/api/mafia/host/games/${g.id}/history`)).data.events;
    expect(hist.filter((e: any) => e.override).map((e: any) => e.type)).toEqual(expect.arrayContaining(['OVERRIDE_MANUAL_ELIMINATION', 'OVERRIDE_RESTORE_PLAYER']));
    void c3; void c4;
  });

  it('God can end the game with confirmation', async () => {
    const { g } = await startedGame({ totalPlayers: 6, mafiaCount: 1, doctorCount: 0, detectiveCount: 0 });
    expect((await god.post(`/api/mafia/host/games/${g.id}/end`, {})).status).toBe(400);
    expect((await god.post(`/api/mafia/host/games/${g.id}/end`, { confirm: true, reason: 'Dinner' })).status).toBe(200);
    expect((await gv(g.id)).game).toMatchObject({ status: 'ENDED', winningTeam: 'NONE' });
  });
});

describe('real-time scoping, reconnection & persistence', () => {
  it('private events go only to the right sockets; Bingo sockets get nothing', async () => {
    const { g, by } = await startedGame({ totalPlayers: 6, mafiaCount: 1, doctorCount: 1, detectiveCount: 1 });
    const m = by('MAFIA')[0], c = by('CITIZEN')[0], d = by('DOCTOR')[0];
    const sm = await socketFor(srv.base, { role: 'mafia-player' }, m.c.cookieHeader());
    const sc = await socketFor(srv.base, { role: 'mafia-player' }, c.c.cookieHeader());
    const sd = await socketFor(srv.base, { role: 'mafia-player' }, d.c.cookieHeader());
    const stv = await socketFor(srv.base, { role: 'mafia-tv', token: g.token });
    const sgod = await socketFor(srv.base, { role: 'mafia-god', gameId: g.id }, god.cookieHeader());
    const bg = await createBingoGame(god);
    const sbingo = await socketFor(srv.base, { role: 'tv', token: bg.tvToken });
    const got = new Map<string, string[]>();
    for (const [n, s] of Object.entries({ m: sm, c: sc, d: sd, tv: stv, god: sgod, bingo: sbingo })) s.onAny((ev) => got.set(n, [...(got.get(n) ?? []), ev]));
    await expect(socketFor(srv.base, { role: 'mafia-god', gameId: g.id })).rejects.toThrow(); // no admin cookie

    const wake = waitFor(sm, 'mafia:night-action-requested');
    await god.post(`/api/mafia/host/games/${g.id}/night`);
    await nextUntil(g.id, 'MAFIA_WAKE');
    await wake;
    const submitted = waitFor(sgod, 'mafia:night-action-status');
    await m.c.post('/api/mafia/me/mafia-target', { targetId: c.id });
    await submitted;
    await m.c.post('/api/mafia/me/chat', { text: 'Get the quiet one' });
    expect((await c.c.post('/api/mafia/me/chat', { text: 'hi' })).status).toBe(403);
    await new Promise((r) => setTimeout(r, 300));
    expect(got.get('m')).toEqual(expect.arrayContaining(['mafia:night-action-requested', 'mafia:night-action-submitted', 'mafia:team-chat']));
    for (const n of ['c', 'd', 'tv', 'bingo']) {
      expect(got.get(n) ?? []).not.toContain('mafia:night-action-requested');
      expect(got.get(n) ?? []).not.toContain('mafia:night-action-submitted');
      expect(got.get(n) ?? []).not.toContain('mafia:team-chat');
    }
    expect(got.get('tv')).toContain('mafia:god-instruction-changed');
    expect((got.get('bingo') ?? []).filter((e) => e.startsWith('mafia:'))).toEqual([]);
    // Only Mafia see the chat.
    expect((await m.c.get('/api/mafia/me')).data.mafia.chat.map((x: any) => x.body)).toEqual(['Get the quiet one']);
    expect(JSON.stringify((await c.c.get('/api/mafia/me')).data)).not.toContain('quiet one');

    // Reconnection: a new socket after a drop, and a fresh fetch restores the private screen.
    sm.close();
    const sm2 = await socketFor(srv.base, { role: 'mafia-player' }, m.c.cookieHeader());
    const v = (await m.c.get('/api/mafia/me')).data;
    expect(v.me.role).toBe('MAFIA');
    expect(v.mafia.myPick).toBe(c.id);
    expect(v.myTurn).toBe(true);
    // Lost cookie: recover with PIN + name + 4-digit code (host can issue a new code).
    const code = (await god.post(`/api/mafia/host/games/${g.id}/players/${d.id}/recovery-code`)).data.recoveryCode;
    const fresh = new HttpClient(srv.base);
    expect((await fresh.post('/api/mafia/recover', { pin: g.pin, name: d.name, recoveryCode: '0000' === code ? '1111' : '0000' })).status).toBe(404);
    expect((await fresh.post('/api/mafia/recover', { pin: g.pin, name: d.name, recoveryCode: code })).status).toBe(200);
    expect((await fresh.get('/api/mafia/me')).data.me).toMatchObject({ id: d.id, role: 'DOCTOR' });
    expect((await d.c.get('/api/mafia/me')).status).toBe(401); // old session rotated
    for (const s of [sm2, sc, sd, stv, sgod, sbingo]) s.close();
  });

  it('state persists in the database across a server restart', async () => {
    const { g, by } = await startedGame({ totalPlayers: 6, mafiaCount: 1, doctorCount: 1, detectiveCount: 0 });
    await god.post(`/api/mafia/host/games/${g.id}/night`);
    await nextUntil(g.id, 'MAFIA_ACT');
    await by('MAFIA')[0].c.post('/api/mafia/me/mafia-target', { targetId: by('CITIZEN')[0].id });
    // A second, freshly created app instance (= restarted server) on the same database.
    const server2 = http.createServer(createApp());
    await new Promise<void>((r) => server2.listen(0, '127.0.0.1', r));
    const base2 = `http://127.0.0.1:${(server2.address() as AddressInfo).port}`;
    const god2 = await hostClient(base2);
    const s = (await god2.get(`/api/mafia/host/games/${g.id}`)).data;
    expect(s.step.key).toBe('MAFIA_ACT');
    expect(s.actions.MAFIA).toMatchObject({ status: 'SUBMITTED', targetName: by('CITIZEN')[0].name });
    const p = new HttpClient(base2); p.cookies = by('MAFIA')[0].c.cookies;
    expect((await p.get('/api/mafia/me')).data.mafia.myPick).toBe(by('CITIZEN')[0].id);
    await new Promise<void>((r) => server2.close(() => r()));
  });
});
