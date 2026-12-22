import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { HttpClient } from '../scripts/lib/client';
import { hostClient, startServer } from './helpers';

let srv: Awaited<ReturnType<typeof startServer>>;
let god: HttpClient;
beforeAll(async () => { srv = await startServer(); god = await hostClient(srv.base); });
afterAll(async () => { await srv.close(); });

const DEFAULTS = {
  discussionSeconds: 180, votingSeconds: 60, roleRevealEnabled: true, doctorSelfSaveEnabled: true, doctorConsecutiveProtectionEnabled: false,
  tieRule: 'REVOTE_THEN_NONE', selfVoteEnabled: false, voteChangeEnabled: true, mafiaChatEnabled: true, mafiaDecisionRule: 'MAJORITY',
};
const H = (id: number, p = '') => `/api/mafia/host/games/${id}${p}`;
const gv = async (id: number) => (await god.get(H(id))).data;
async function nextUntil(id: number, key: string) {
  for (let i = 0; i < 15; i++) {
    const s = await gv(id);
    if (s.step?.key === key) return s;
    const r = await god.post(H(id, '/next'), { expectedNight: s.game.night, expectedIndex: s.game.instructionIndex });
    if (r.status !== 200) throw new Error(JSON.stringify(r.data));
  }
  throw new Error(`never reached ${key}`);
}
async function phoneFor(gameId: number, playerId: number) {
  const link = (await god.post(H(gameId, `/players/${playerId}/practice-session`))).data.url as string;
  const u = new URL(link);
  const res = await fetch(`${srv.base}${u.pathname}${u.search}`, { redirect: 'manual' });
  const c = new HttpClient(srv.base);
  c.cookies.set('krida_mafia', res.headers.getSetCookie().find((x) => x.startsWith('krida_mafia='))!.split(';')[0].split('=')[1]);
  return c;
}
// Keys / phrases that only God's projection may contain.
const GOD_ONLY = ['"story"', '"ballots"', '"nightDetail"', '"voteDetail"', '"members"', '"decided"', ' protected ', 'investigated', '(Mafia)', '(Doctor)', '(Detective)', 'voted for', '"breakdown"', '"investigations"'];
const expectNoGodSecrets = (label: string, json: string) => { for (const k of GOD_ONLY) expect(json, `${label} leaks ${k}`).not.toContain(k); };

describe('God sees who did what; players and TV never do', () => {
  it('night actions, live ballots and the story are God-only', async () => {
    const created = await god.post('/api/mafia/host/games', { title: 'Secrets', ...DEFAULTS, totalPlayers: 7, mafiaCount: 2, doctorCount: 1, detectiveCount: 1 });
    const id = created.data.id as number;
    const token = (await gv(id)).game.displayToken;
    await god.post(H(id, '/practice-players'), { count: 7 });
    await god.post(H(id, '/start'));
    await god.post(H(id, '/practice-act'));
    await god.post(H(id, '/night'));
    for (const k of ['MAFIA_ACT', 'DOCTOR_ACT', 'DETECTIVE_ACT']) { await nextUntil(id, k); expect((await god.post(H(id, '/practice-act'))).status).toBe(200); }
    let s = await gv(id);
    const role = (r: string) => s.players.filter((p: any) => p.role === r);
    // God: every living Mafia member and their pick, the Doctor's and Detective's choices, per-player details.
    expect(s.actions.MAFIA.members).toHaveLength(2);
    expect(s.actions.MAFIA.members.every((m: any) => typeof m.pick === 'string')).toBe(true);
    expect(s.actions.DOCTOR.targets).toHaveLength(1);
    expect(s.actions.DETECTIVE.results).toHaveLength(1);
    expect(role('MAFIA').every((p: any) => /^chose /.test(p.nightDetail))).toBe(true);
    expect(role('DOCTOR')[0].nightDetail).toMatch(/^protected /);
    expect(role('DETECTIVE')[0].nightDetail).toMatch(/^checked .+ → (Mafia|Not Mafia)$/);
    expect(role('CITIZEN').every((p: any) => p.nightDetail === null)).toBe(true);
    const story = s.story.map((e: any) => e.text).join('\n');
    expect(story).toMatch(new RegExp(`${role('MAFIA')[0].name} \\(Mafia\\) chose `));
    expect(story).toMatch(new RegExp(`${role('DOCTOR')[0].name} \\(Doctor\\) protected `));
    expect(story).toMatch(new RegExp(`${role('DETECTIVE')[0].name} \\(Detective\\) investigated .+ → (Mafia|Not Mafia)`));
    // Still visible after the steps are locked (the next step locks the Detective's choice).
    await nextUntil(id, 'DETECTIVE_SLEEP');
    s = await gv(id);
    expect(s.actions.DETECTIVE.status).toBe('LOCKED');
    expect(s.actions.DETECTIVE.results).toHaveLength(1);
    expect(s.actions.MAFIA.decided).toBeTruthy();

    // Every role's phone + the TV: no God-only data.
    const phones: Record<string, HttpClient> = {};
    for (const r of ['MAFIA', 'DOCTOR', 'DETECTIVE', 'CITIZEN']) phones[r] = await phoneFor(id, role(r)[0].id);
    const views: Record<string, any> = {};
    for (const [r, c] of Object.entries(phones)) { views[r] = (await c.get('/api/mafia/me')).data; expectNoGodSecrets(r, JSON.stringify(views[r])); }
    expect(views.MAFIA.doctor).toBeNull(); expect(views.MAFIA.detective).toBeNull(); // Mafia teammates never see Doctor/Detective choices
    expect(views.DOCTOR.mafia).toBeNull(); expect(views.DOCTOR.detective).toBeNull();
    expect(views.DETECTIVE.mafia).toBeNull(); expect(views.DETECTIVE.doctor).toBeNull();
    expect(views.CITIZEN.mafia).toBeNull(); expect(views.CITIZEN.doctor).toBeNull(); expect(views.CITIZEN.detective).toBeNull();
    const tv = JSON.stringify((await new HttpClient(srv.base).get(`/api/mafia/tv/${token}/state`)).data);
    expectNoGodSecrets('TV', tv);
    expect(tv).not.toContain('NOT_MAFIA');

    // Day vote: God sees every ballot live; phones/TV see neither ballots nor counts while voting is open.
    await nextUntil(id, 'ANNOUNCE');
    await god.post(H(id, '/next'), { expectedNight: 1, expectedIndex: 11 });
    s = await gv(id);
    if (s.game.status === 'ENDED') return;
    await god.post(H(id, '/voting/start'));
    await god.post(H(id, '/practice-act'));
    s = await gv(id);
    const alive = s.players.filter((p: any) => p.alive);
    expect(s.voting.ballots).toHaveLength(alive.length);
    expect(alive.every((p: any) => /^voted /.test(p.voteDetail))).toBe(true);
    expect(s.story.map((e: any) => e.text).join('\n')).toMatch(/\) voted for /);
    for (const [r, c] of Object.entries(phones)) {
      const v = (await c.get('/api/mafia/me')).data;
      expectNoGodSecrets(`${r} (voting)`, JSON.stringify(v));
      if (v.voting) expect(v.voting.results).toBeNull();
    }
    const tvVoting = (await new HttpClient(srv.base).get(`/api/mafia/tv/${token}/state`)).data;
    expectNoGodSecrets('TV (voting)', JSON.stringify(tvVoting));
    expect(tvVoting.voting.results).toBeNull();
    await god.post(H(id, '/voting/close'));
    await god.post(H(id, '/voting/reveal'));
    s = await gv(id);
    const all = s.story.map((e: any) => e.text).join('\n');
    expect(all).toMatch(/Final ballots: .+ → /);
    expect(all).toMatch(/Totals: /);
    // After the reveal, phones and TV get only the public counts – never who voted for whom.
    for (const [r, c] of Object.entries(phones)) expectNoGodSecrets(`${r} (revealed)`, JSON.stringify((await c.get('/api/mafia/me')).data));
    expectNoGodSecrets('TV (revealed)', JSON.stringify((await new HttpClient(srv.base).get(`/api/mafia/tv/${token}/state`)).data));
  });
});

describe('roles: hidden while the game runs, revealed to everyone when it ends', () => {
  it('no other roles reach phones or the TV before the end; every role does after it', async () => {
    const created = await god.post('/api/mafia/host/games', { title: 'Reveal at end', ...DEFAULTS, roleRevealEnabled: false, totalPlayers: 6, mafiaCount: 1, doctorCount: 1, detectiveCount: 1 });
    const id = created.data.id as number;
    const token = (await gv(id)).game.displayToken;
    await god.post(H(id, '/practice-players'), { count: 6 });
    await god.post(H(id, '/start'));
    const s = await gv(id);
    const citizen = s.players.find((p: any) => p.role === 'CITIZEN');
    const mafia = s.players.find((p: any) => p.role === 'MAFIA');
    const phones = { citizen: await phoneFor(id, citizen.id), mafia: await phoneFor(id, mafia.id) };
    const tv = () => new HttpClient(srv.base).get(`/api/mafia/tv/${token}/state`);
    // While playing: a phone sees only its own role (Mafia also sees living teammates; here there are none).
    for (const [label, c] of Object.entries(phones)) {
      const me = (await c.get('/api/mafia/me')).data;
      const others = me.roster.filter((r: any) => !r.isMe);
      expect(others.every((r: any) => r.role === null), `${label} sees other roles mid-game`).toBe(true);
      expect(me.roster.find((r: any) => r.isMe).role).toBeTruthy();
      expect((await c.get('/api/mafia/me/results')).status, `${label} gets results mid-game`).not.toBe(200);
    }
    expect((await tv()).data.roster.every((r: any) => r.role === null)).toBe(true);
    expect(JSON.stringify((await tv()).data)).not.toMatch(/"role":"(MAFIA|DOCTOR|DETECTIVE|CITIZEN)"/);

    // God ends the game (no winner). No "reveal" button press needed.
    expect((await god.post(H(id, '/end'), { confirm: true })).status).toBe(200);
    for (const [label, c] of Object.entries(phones)) {
      const me = (await c.get('/api/mafia/me')).data;
      expect(me.roster).toHaveLength(6);
      expect(me.roster.every((r: any) => ['MAFIA', 'DOCTOR', 'DETECTIVE', 'CITIZEN'].includes(r.role)), `${label} roster after end`).toBe(true);
      const res = (await c.get('/api/mafia/me/results')).data;
      expect(res.players.every((r: any) => r.role), `${label} results after end`).toBe(true);
    }
    const t = (await tv()).data;
    expect(t.roster.every((r: any) => r.role)).toBe(true);
    expect((await new HttpClient(srv.base).get(`/api/mafia/tv/${token}/results`)).data.players.every((r: any) => r.role)).toBe(true);
    expect(t.game.rolesRevealed).toBe(true);
  });
});
