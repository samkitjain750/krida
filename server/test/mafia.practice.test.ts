import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { HttpClient } from '../scripts/lib/client';
import { ADMIN2, hostClient, startServer } from './helpers';
import { getPool, query } from '../src/db/pool';

let srv: Awaited<ReturnType<typeof startServer>>;
let god: HttpClient;
beforeAll(async () => { srv = await startServer(); god = await hostClient(srv.base); });
afterAll(async () => { await srv.close(); });

const DEFAULTS = {
  discussionSeconds: 180, votingSeconds: 60, roleRevealEnabled: true, doctorSelfSaveEnabled: true, doctorConsecutiveProtectionEnabled: false,
  tieRule: 'REVOTE_THEN_NONE', selfVoteEnabled: false, voteChangeEnabled: true, mafiaChatEnabled: true, mafiaDecisionRule: 'MAJORITY',
};
const H = (id: number, p = '') => `/api/mafia/host/games/${id}${p}`;
async function createMafia(o: Record<string, unknown> & { totalPlayers: number; mafiaCount: number; doctorCount: number; detectiveCount: number }) {
  const r = await god.post('/api/mafia/host/games', { title: 'Practice Test', ...DEFAULTS, ...o });
  if (r.status !== 201) throw new Error(JSON.stringify(r.data));
  const st = (await god.get(H(r.data.id))).data;
  return { id: r.data.id as number, pin: st.pin as string };
}
const gv = async (id: number) => (await god.get(H(id))).data;
const act = (id: number) => god.post(H(id, '/practice-act'));
async function next(id: number) {
  const s = await gv(id);
  return god.post(H(id, '/next'), { expectedNight: s.game.night, expectedIndex: s.game.instructionIndex });
}
async function nextUntil(id: number, key: string) {
  for (let i = 0; i < 15; i++) {
    const s = await gv(id);
    if (s.step?.key === key) return s;
    let r = await next(id);
    if (r.status === 409 && r.data.error.code === 'ACTION_PENDING') { // a real player's role: God overrides, as in the UI
      r = await god.post(H(id, '/next'), { expectedNight: s.game.night, expectedIndex: s.game.instructionIndex, override: { role: r.data.error.details.role, mode: 'SKIP', reason: 'test' } });
    }
    if (r.status !== 200) throw new Error(`next failed at ${s.step?.key}: ${JSON.stringify(r.data)}`);
  }
  throw new Error(`never reached ${key}`);
}
async function enter(url: string) {
  const u = new URL(url);
  const res = await fetch(`${srv.base}${u.pathname}${u.search}`, { redirect: 'manual' });
  const sc = res.headers.getSetCookie().find((c) => c.startsWith('krida_mafia='));
  return { status: res.status, location: res.headers.get('location'), cookie: sc?.split(';')[0].split('=')[1] ?? null };
}

describe('practice players: adding', () => {
  it('lobby only, respects the total and joining, avoids name clashes, God only', async () => {
    const g = await createMafia({ totalPlayers: 6, mafiaCount: 1, doctorCount: 1, detectiveCount: 1 });
    const human = new HttpClient(srv.base);
    expect((await human.post('/api/mafia/join', { pin: g.pin, name: 'Practice 1' })).status).toBe(201); // a real guest with that name
    expect((await new HttpClient(srv.base).post(H(g.id, '/practice-players'), { count: 1 })).status).toBe(401);
    expect((await (await hostClient(srv.base, ADMIN2)).post(H(g.id, '/practice-players'), { count: 1 })).status).toBe(403);
    expect((await human.post(H(g.id, '/practice-players'), { count: 1 })).status).toBe(401);
    expect((await god.post(H(g.id, '/practice-players'), { count: 0 })).status).toBe(400);
    const tooMany = await god.post(H(g.id, '/practice-players'), { count: 6 });
    expect(tooMany.status).toBe(409);
    expect(tooMany.data.error.code).toBe('TOO_MANY');
    await god.patch(H(g.id, '/settings'), { joiningOpen: false });
    expect((await god.post(H(g.id, '/practice-players'), { count: 2 })).data.error.code).toBe('JOINING_CLOSED');
    await god.patch(H(g.id, '/settings'), { joiningOpen: true });
    const add = await god.post(H(g.id, '/practice-players'), { count: 2 });
    expect(add.status).toBe(201);
    expect(add.data.names).toEqual(['Practice 2', 'Practice 3']);
    const fill = await god.post(H(g.id, '/practice-players'), { count: 3 });
    expect(fill.data.names).toEqual(['Practice 4', 'Practice 5', 'Practice 6']);
    expect((await god.post(H(g.id, '/practice-players'), { count: 1 })).data.error.code).toBe('GAME_FULL');
    const s = await gv(g.id);
    expect(s.players).toHaveLength(6);
    expect(s.players.filter((p: any) => p.practice)).toHaveLength(5);
    expect(s.players.find((p: any) => p.name === 'Practice 1').practice).toBe(false);
    // Practice players can be removed like anyone else in the lobby.
    const pr = s.players.find((p: any) => p.name === 'Practice 6');
    expect((await god.delete(H(g.id, `/players/${pr.id}`))).status).toBe(200);
    expect((await god.post(H(g.id, '/practice-players'), { count: 1 })).data.names).toEqual(['Practice 6']);
    expect((await god.post(H(g.id, '/start'))).status).toBe(200);
    expect((await god.post(H(g.id, '/practice-players'), { count: 1 })).data.error.code).toBe('INVALID_STATE');
    // Public / player views never expose the flag.
    const me = (await human.get('/api/mafia/me')).data;
    expect(JSON.stringify(me)).not.toContain('practice":');
  });
});

describe('practice players: acting', () => {
  it('only practice players act, through the normal rules; real players are never touched', async () => {
    const none = await createMafia({ totalPlayers: 6, mafiaCount: 1, doctorCount: 1, detectiveCount: 1 });
    expect((await act(none.id)).data.error.code).toBe('NO_PRACTICE_PLAYERS');

    const g = await createMafia({ totalPlayers: 6, mafiaCount: 1, doctorCount: 1, detectiveCount: 1, doctorSelfSaveEnabled: false });
    const human = new HttpClient(srv.base);
    await human.post('/api/mafia/join', { pin: g.pin, name: 'Real Rita' });
    await god.post(H(g.id, '/practice-players'), { count: 5 });
    expect((await act(g.id)).data.error.code).toBe('INVALID_STATE'); // lobby
    await god.post(H(g.id, '/start'));
    const seen = await act(g.id);
    expect(seen.data.acted).toBe(5);
    let s = await gv(g.id);
    const rita = s.players.find((p: any) => p.name === 'Real Rita');
    expect(rita.roleSeen).toBe(false);
    expect(s.players.filter((p: any) => p.practice).every((p: any) => p.roleSeen)).toBe(true);
    expect((await act(g.id)).data.error.code).toBe('NOTHING_TO_DO');
    expect((await god.post(H(g.id, '/night'))).status).toBe(200);
    expect((await act(g.id)).data.error.code).toBe('NOTHING_TO_DO'); // "everyone sleeps" needs nothing

    const roleOf = (r: string) => s.players.filter((p: any) => p.role === r);
    for (const [key, role] of [['MAFIA_ACT', 'MAFIA'], ['DOCTOR_ACT', 'DOCTOR'], ['DETECTIVE_ACT', 'DETECTIVE']] as const) {
      await nextUntil(g.id, key);
      const r = await act(g.id);
      s = await gv(g.id);
      if (rita.role === role) {
        expect(r.status).toBe(409); // the only one with this role is real: nothing is done for her
        expect(s.actions[role].status).toBe('WAITING');
      } else {
        expect(r.data.acted).toBe(1);
        expect(['SUBMITTED']).toContain(s.actions[role].status);
      }
    }
    const rows = await query<any>(getPool(), 'SELECT actor_player_id, target_player_id, action_type FROM mafia_actions WHERE game_id = ?', [g.id]);
    expect(rows.some((r) => r.actor_player_id === rita.id)).toBe(false);
    const docRow = rows.find((r) => r.action_type === 'DOCTOR_PROTECT');
    if (docRow) expect(docRow.target_player_id).not.toBe(docRow.actor_player_id); // self-save is off in this game
    const mafiaRow = rows.find((r) => r.action_type === 'MAFIA_VOTE');
    if (mafiaRow) expect(roleOf('MAFIA').some((m: any) => m.id === mafiaRow.target_player_id)).toBe(false);

    // Finish the night (overriding Rita if she had a role), then vote.
    for (let i = 0; i < 12; i++) {
      s = await gv(g.id);
      if (s.game.phase !== 'NIGHT') break;
      const r = await next(g.id);
      if (r.status === 409 && r.data.error.code === 'ACTION_PENDING') {
        const st = await gv(g.id);
        await god.post(H(g.id, '/next'), { expectedNight: st.game.night, expectedIndex: st.game.instructionIndex, override: { role: r.data.error.details.role, mode: 'SKIP', reason: 'test' } });
      }
    }
    s = await gv(g.id);
    if (s.game.status === 'ENDED') return;
    await god.post(H(g.id, '/voting/start'));
    const v = await act(g.id);
    s = await gv(g.id);
    const livingPractice = s.players.filter((p: any) => p.practice && p.alive).length;
    expect(v.data.acted).toBe(livingPractice);
    const votes = await query<any>(getPool(), 'SELECT voter_player_id, target_player_id FROM mafia_votes WHERE game_id = ?', [g.id]);
    expect(votes).toHaveLength(livingPractice);
    expect(votes.some((x) => x.voter_player_id === rita.id)).toBe(false);
    expect(votes.every((x) => x.voter_player_id !== x.target_player_id)).toBe(true); // self-vote is off
    expect((await act(g.id)).data.error.code).toBe('NOTHING_TO_DO'); // everyone (practice) has voted
  });
});

describe('practice phone links', () => {
  it('God only, practice players only, single-use code, no token in the URL', async () => {
    const g = await createMafia({ totalPlayers: 6, mafiaCount: 1, doctorCount: 1, detectiveCount: 1 });
    const human = new HttpClient(srv.base);
    await human.post('/api/mafia/join', { pin: g.pin, name: 'Real Ron' });
    await god.post(H(g.id, '/practice-players'), { count: 5 });
    const s = await gv(g.id);
    const ron = s.players.find((p: any) => p.name === 'Real Ron');
    const p3 = s.players.find((p: any) => p.name === 'Practice 3');
    expect((await god.post(H(g.id, `/players/${ron.id}/practice-session`))).status).toBe(403);
    expect((await new HttpClient(srv.base).post(H(g.id, `/players/${p3.id}/practice-session`))).status).toBe(401);
    expect((await (await hostClient(srv.base, ADMIN2)).post(H(g.id, `/players/${p3.id}/practice-session`))).status).toBe(403);
    expect((await human.post(H(g.id, `/players/${p3.id}/practice-session`))).status).toBe(401);

    const link = await god.post(H(g.id, `/players/${p3.id}/practice-session`));
    expect(link.status).toBe(200);
    expect(link.data.url).toMatch(/\/api\/mafia\/practice\/enter\?code=/);
    const first = await enter(link.data.url);
    expect(first.status).toBe(302);
    expect(first.location).toBe(`${srv.base}/mafia/play`);
    expect(first.cookie).toBeTruthy();
    expect(link.data.url).not.toContain(first.cookie!); // the session token itself is never in the link
    const phone = new HttpClient(srv.base);
    phone.cookies.set('krida_mafia', first.cookie!);
    expect((await phone.get('/api/mafia/me')).data.me.name).toBe('Practice 3');
    const again = await enter(link.data.url);
    expect(again.status).toBe(410); // single use
    expect(again.cookie).toBeNull();
    expect((await enter(`${srv.base}/api/mafia/practice/enter?code=notarealcodenotarealcode`)).status).toBe(410);
    expect((await enter(`${srv.base}/api/mafia/practice/enter`)).status).toBe(410);
    // The practice phone is a normal, restricted player session: no God access.
    expect((await phone.get(H(g.id))).status).toBe(401);
  });
});

describe('solo God: a whole game with only practice players', () => {
  it('runs from setup to a winner using only God endpoints', async () => {
    const g = await createMafia({ totalPlayers: 6, mafiaCount: 2, doctorCount: 1, detectiveCount: 1 });
    expect((await god.post(H(g.id, '/practice-players'), { count: 6 })).status).toBe(201);
    expect((await god.post(H(g.id, '/start'))).status).toBe(200);
    let s: any;
    for (let i = 0; i < 300; i++) {
      s = await gv(g.id);
      if (s.game.status === 'ENDED') break;
      const ph = s.game.phase;
      if (ph === 'ROLES') { await act(g.id); await god.post(H(g.id, '/night')); continue; }
      if (ph === 'NIGHT') {
        if (s.step.action) await act(g.id);
        const r = await next(g.id);
        if (r.status !== 200) throw new Error(`night stuck at ${s.step.key}: ${JSON.stringify(r.data)}`);
        continue;
      }
      if (ph === 'DAY') { await god.post(H(g.id, '/discussion')); await god.post(H(g.id, '/voting/start')); continue; }
      if (ph === 'VOTING') { await act(g.id); await god.post(H(g.id, '/voting/close')); continue; }
      if (ph === 'VOTE_RESULT') {
        if (s.voting.status === 'CLOSED') { await god.post(H(g.id, '/voting/reveal')); continue; }
        if (s.voting.results?.decision.type === 'REVOTE') { await god.post(H(g.id, '/voting/revote')); continue; }
        await god.post(H(g.id, '/night')); continue;
      }
    }
    expect(s.game.status).toBe('ENDED');
    expect(['MAFIA', 'VILLAGE']).toContain(s.game.winningTeam);
    const ev = (await god.get(H(g.id, '/history'))).data.events.map((e: any) => e.type);
    expect(ev).toContain('PRACTICE_PLAYERS_ADDED');
    expect(ev).toContain('PRACTICE_ACTED');
    expect(ev).toContain('GAME_ENDED');
  });
});
