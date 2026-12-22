import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { HttpClient } from '../scripts/lib/client';
import { hostClient, startServer } from './helpers';
import { NIGHT_STEPS, scriptStep } from '../src/mafia/engine';

const step = (k: string) => NIGHT_STEPS.find((s) => s.key === k)!;
const counts = (MAFIA: number, DOCTOR = 1, DETECTIVE = 1) => ({ MAFIA, DOCTOR, DETECTIVE });

describe('night script is singular/plural-aware', () => {
  it('one Mafia member: no "fellow members", singular verbs', () => {
    const s = scriptStep(step('MAFIA_ACT'), counts(1));
    expect(s.narration).toBe('Mafia, choose who you want to eliminate tonight.');
    expect(s.narration).not.toMatch(/fellow/);
    expect(s.title).toBe('Mafia chooses a victim');
    expect(scriptStep(step('MAFIA_WAKE'), counts(1)).phase).toBe('Mafia wakes up');
    expect(scriptStep(step('MAFIA_SLEEP'), counts(1)).title).toBe('Mafia goes to sleep');
  });
  it('two or more Mafia: identify your fellow members, plural verbs', () => {
    const s = scriptStep(step('MAFIA_ACT'), counts(3));
    expect(s.narration).toMatch(/identify your fellow Mafia members/);
    expect(s.title).toBe('Mafia choose a victim');
    expect(scriptStep(step('MAFIA_WAKE'), counts(2)).phase).toBe('Mafia wake up');
  });
  it('Doctors and Detectives follow their own counts', () => {
    expect(scriptStep(step('DOCTOR_WAKE'), counts(1, 1)).narration).toBe('Doctor, open your eyes.');
    expect(scriptStep(step('DOCTOR_WAKE'), counts(1, 2)).narration).toBe('Doctors, open your eyes.');
    expect(scriptStep(step('DOCTOR_ACT'), counts(1, 2)).title).toBe('Doctors choose who to save');
    expect(scriptStep(step('DETECTIVE_ACT'), counts(1, 1, 1)).title).toBe('Detective investigates');
    expect(scriptStep(step('DETECTIVE_SLEEP'), counts(1, 1, 2)).narration).toBe('Detectives, close your eyes.');
    // A role with nobody alive (step skipped) still reads in the singular, never "0".
    expect(scriptStep(step('DOCTOR_WAKE'), counts(1, 0)).narration).toBe('Doctor, open your eyes.');
    expect(scriptStep(step('EVERYONE_SLEEP'), counts(1))).toEqual(step('EVERYONE_SLEEP'));
  });
});

describe('night script on God, TV and phones', () => {
  let srv: Awaited<ReturnType<typeof startServer>>;
  let god: HttpClient;
  beforeAll(async () => { srv = await startServer(); god = await hostClient(srv.base); });
  afterAll(async () => { await srv.close(); });
  const H = (id: number, p = '') => `/api/mafia/host/games/${id}${p}`;
  const gv = async (id: number) => (await god.get(H(id))).data;
  const BASE = { discussionSeconds: 180, votingSeconds: 60, doctorSelfSaveEnabled: true, doctorConsecutiveProtectionEnabled: false, tieRule: 'REVOTE_THEN_NONE',
    selfVoteEnabled: false, voteChangeEnabled: true, mafiaChatEnabled: false, mafiaDecisionRule: 'MAJORITY' };
  async function toMafiaAct(cfg: Record<string, unknown>) {
    const id = (await god.post('/api/mafia/host/games', { title: 'Script', ...BASE, ...cfg })).data.id as number;
    await god.post(H(id, '/practice-players'), { count: cfg.totalPlayers });
    await god.post(H(id, '/start'));
    await god.post(H(id, '/tv-narration'), { show: true });
    return id;
  }
  async function nextUntil(id: number, key: string) {
    for (let i = 0; i < 15; i++) {
      const s = await gv(id);
      if (s.step?.key === key) return s;
      await god.post(H(id, '/practice-act'));
      await god.post(H(id, '/next'), { expectedNight: s.game.night, expectedIndex: s.game.instructionIndex });
    }
    throw new Error(`never reached ${key}`);
  }
  const tvOf = async (id: number) => (await new HttpClient(srv.base).get(`/api/mafia/tv/${(await gv(id)).game.displayToken}/state`)).data;

  it('1 Mafia: God and TV read the singular line', async () => {
    const id = await toMafiaAct({ totalPlayers: 6, mafiaCount: 1, doctorCount: 1, detectiveCount: 1, roleRevealEnabled: true });
    await god.post(H(id, '/night'));
    const s = await nextUntil(id, 'MAFIA_ACT');
    expect(s.step.narration).toBe('Mafia, choose who you want to eliminate tonight.');
    expect(s.narration.text).toBe('Mafia, choose who you want to eliminate tonight.');
    expect(s.plan.find((p: any) => p.key === 'MAFIA_ACT').title).toBe('Mafia chooses a victim');
    const tv = await tvOf(id);
    expect(tv.narration.text).toBe('Mafia, choose who you want to eliminate tonight.');
    expect(tv.narration.title).toBe('Mafia chooses a victim');
  });

  it('2 Mafia: plural; after one is eliminated God goes singular, but public screens keep the set-up wording when roles stay hidden', async () => {
    const id = await toMafiaAct({ totalPlayers: 8, mafiaCount: 2, doctorCount: 1, detectiveCount: 1, roleRevealEnabled: false });
    let s = await gv(id);
    const mafia = s.players.filter((p: any) => p.role === 'MAFIA');
    await god.post(H(id, '/night'));
    s = await nextUntil(id, 'MAFIA_ACT');
    expect(s.step.narration).toMatch(/identify your fellow Mafia members/);
    expect((await tvOf(id)).narration.text).toMatch(/identify your fellow Mafia members/);
    // God removes one Mafia member mid-game (audited override).
    expect((await god.post(H(id, `/players/${mafia[0].id}/eliminate`), { reason: 'test', confirm: true })).status).toBe(200);
    s = await gv(id);
    expect(s.step.narration).toBe('Mafia, choose who you want to eliminate tonight.');
    const tv = await tvOf(id);
    // Role reveal is off: the TV must not hint that the eliminated player was Mafia.
    expect(tv.narration.text).toMatch(/identify your fellow Mafia members/);
    expect(JSON.stringify(tv)).not.toMatch(/Mafia chooses/);
  });
});
