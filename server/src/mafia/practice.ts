/**
 * Practice mode: God adds "Practice N" players so one person can test a whole game alone.
 * Practice players are ordinary players in every rule (win conditions, TV, voting). The only
 * difference is that God can make them act. Every action goes through the SAME service
 * functions a phone uses (mafiaVote, doctorProtect, detectiveInvestigate, castVote,
 * markRoleSeen), so all validation stays in force. Real players are never touched.
 */
import crypto from 'node:crypto';
import { execute, getPool, query, withTransaction } from '../db/pool.js';
import { badRequest, conflict, forbidden, notFound } from '../lib/errors.js';
import { hmac, randomToken, sha256 } from '../lib/crypto.js';
import { nameKey } from '../services/players.js';
import { NIGHT_STEPS, type ActionRole } from './engine.js';
import { currentRound, loadActions, loadNight, loadOwned, loadPlayers, logEvent, parseJson, votesFor, type MPlayerRow } from './store.js';
import { castVote, detectiveInvestigate, doctorProtect, mafiaVote, markRoleSeen } from './service.js';
import { mbus } from './realtime.js';

const pick = <T>(xs: readonly T[]): T => xs[crypto.randomInt(0, xs.length)];

export async function addPracticePlayers(gameId: number, adminId: number, count: number, ip: string | null) {
  if (!Number.isInteger(count) || count < 1) throw badRequest('VALIDATION', 'Add at least 1 practice player.');
  const out = await withTransaction(async (conn) => {
    const g = await loadOwned(conn, gameId, adminId, true);
    if (g.status !== 'LOBBY') throw conflict('INVALID_STATE', 'Practice players can only be added in the lobby, before the game starts.');
    if (!g.joining_open) throw conflict('JOINING_CLOSED', 'Joining is closed. Open joining first.');
    const existing = await query<{ name_key: string }>(conn, 'SELECT name_key FROM mafia_players WHERE game_id = ?', [gameId]);
    const free = g.total_players - existing.length;
    if (free <= 0) throw conflict('GAME_FULL', `The game is already full (${g.total_players} players).`);
    if (count > free) throw conflict('TOO_MANY', `Only ${free} place${free === 1 ? '' : 's'} left (total ${g.total_players}).`, { free });
    const taken = new Set(existing.map((e) => e.name_key));
    const names: string[] = [];
    for (let k = 1; names.length < count; k++) {
      const n = `Practice ${k}`;
      if (!taken.has(nameKey(n))) { names.push(n); taken.add(nameKey(n)); }
    }
    for (const name of names) {
      // Random session/recovery secrets that nobody knows: the only way in is God's single-use practice link.
      await execute(conn,
        'INSERT INTO mafia_players (game_id, is_practice, display_name, name_key, session_token_hash, recovery_code_hash) VALUES (?, 1, ?, ?, ?, ?)',
        [gameId, name, nameKey(name), sha256(randomToken(32)), hmac(randomToken(16), 'mafia-practice')]);
    }
    await logEvent(conn, { gameId, type: 'PRACTICE_PLAYERS_ADDED', actor: 'GOD', actorId: adminId, details: { count, names }, ip });
    return { names, count: existing.length + names.length };
  });
  mbus.toPublic(gameId, 'mafia:player-joined', { count: out.count });
  return { added: out.names.length, names: out.names };
}

/** Make every living practice player do what is required right now. Returns how many acted. */
export async function practiceAct(gameId: number, adminId: number, ip: string | null) {
  const db = getPool();
  const g = await loadOwned(db, gameId, adminId);
  const players = await loadPlayers(db, gameId);
  const practice = players.filter((p) => p.is_practice);
  if (practice.length === 0) throw badRequest('NO_PRACTICE_PLAYERS', 'This game has no practice players.');
  if (g.status !== 'IN_PROGRESS') throw conflict('INVALID_STATE', 'Practice players can act once the game has started.');
  if (g.is_paused) throw conflict('PAUSED', 'The game is paused. Resume it first.');
  const done: { name: string; action: string }[] = [];

  // Role cards: practice players "look" at their role straight away.
  for (const p of practice) if (p.role && !p.role_seen_at) { await markRoleSeen(p); done.push({ name: p.display_name, action: 'ROLE_SEEN' }); }

  const alive = players.filter((p) => p.status === 'ALIVE');
  const livePractice = practice.filter((p) => p.status === 'ALIVE');
  if (g.current_phase === 'NIGHT') {
    const step = NIGHT_STEPS[g.current_instruction_index];
    const role = step.action ? (step.role as ActionRole | null) : null;
    const night = await loadNight(db, gameId, g.current_night);
    const actions = await loadActions(db, gameId, g.current_night);
    const mine = (p: MPlayerRow, type: string) => actions.find((a) => a.actor_player_id === p.id && a.action_type === type);
    if (role === 'MAFIA' && night?.mafia_status === 'OPEN') {
      const team = livePractice.filter((p) => p.role === 'MAFIA');
      const targets = alive.filter((p) => p.role !== 'MAFIA');
      if (team.length && targets.length) {
        // Follow the real Mafia's choice if there is one, otherwise keep a previous practice pick, otherwise random.
        const votes = actions.filter((a) => a.action_type === 'MAFIA_VOTE' && alive.some((p) => p.id === a.actor_player_id && p.role === 'MAFIA'));
        const tally = (vs: typeof votes) => {
          const m = new Map<number, number>();
          for (const v of vs) m.set(v.target_player_id, (m.get(v.target_player_id) ?? 0) + 1);
          return [...m].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
        };
        const human = tally(votes.filter((v) => !practice.some((p) => p.id === v.actor_player_id)));
        const target = human ?? tally(votes) ?? pick(targets).id;
        for (const p of team) {
          if (mine(p, 'MAFIA_VOTE')?.target_player_id === target) continue;
          await mafiaVote(p, target, ip); done.push({ name: p.display_name, action: 'MAFIA_VOTE' });
        }
      }
    }
    if (role === 'DOCTOR' && night?.doctor_status === 'OPEN') {
      for (const p of livePractice.filter((x) => x.role === 'DOCTOR' && !mine(x, 'DOCTOR_PROTECT'))) {
        const [last] = await query<{ target_player_id: number }>(db,
          `SELECT target_player_id FROM mafia_actions WHERE game_id = ? AND night_number = ? AND actor_player_id = ? AND action_type = 'DOCTOR_PROTECT' AND status <> 'VOID'`, [gameId, g.current_night - 1, p.id]);
        const options = alive.filter((t) => (t.id !== p.id || g.doctor_self_save_enabled) && (g.doctor_consecutive_protection_enabled || t.id !== last?.target_player_id));
        if (!options.length) continue;
        await doctorProtect(p, pick(options).id, ip); done.push({ name: p.display_name, action: 'DOCTOR_PROTECT' });
      }
    }
    if (role === 'DETECTIVE' && night?.detective_status === 'OPEN') {
      const investigated = await query<{ detective_player_id: number }>(db, 'SELECT detective_player_id FROM mafia_investigations WHERE game_id = ? AND night_number = ?', [gameId, g.current_night]);
      for (const p of livePractice.filter((x) => x.role === 'DETECTIVE' && !investigated.some((i) => i.detective_player_id === x.id))) {
        const options = alive.filter((t) => t.id !== p.id);
        if (!options.length) continue;
        await detectiveInvestigate(p, pick(options).id, ip); done.push({ name: p.display_name, action: 'DETECTIVE_INVESTIGATE' });
      }
    }
  }
  if (g.current_phase === 'VOTING') {
    const r = await currentRound(db, gameId, g.current_day);
    if (r && r.status === 'OPEN') {
      const voted = new Set((await votesFor(db, r.id)).map((v) => v.voter_player_id));
      const candidates = r.candidates ? parseJson<number[]>(r.candidates) : alive.map((p) => p.id);
      for (const p of livePractice.filter((x) => !voted.has(x.id))) {
        const options = candidates.filter((id) => alive.some((a) => a.id === id) && (id !== p.id || g.self_vote_enabled));
        if (!options.length) continue;
        await castVote(p, pick(options), ip); done.push({ name: p.display_name, action: 'VOTE' });
      }
    }
  }
  if (done.length === 0) throw conflict('NOTHING_TO_DO', 'The practice players have nothing to do on this step.');
  await logEvent(db, { gameId, type: 'PRACTICE_ACTED', actor: 'GOD', actorId: adminId, night: g.current_night || null, day: g.current_day || null, details: { count: done.length }, ip });
  return { acted: done.length };
}

/* --------------- "Open this player's phone": single-use, short-lived codes (never the session token in a URL) */
const ENTER_TTL_MS = 2 * 60 * 1000;
const enterCodes = new Map<string, { playerId: number; gameId: number; expires: number }>();
const sweep = () => { const now = Date.now(); for (const [k, v] of enterCodes) if (v.expires < now) enterCodes.delete(k); };

export async function practiceSessionCode(gameId: number, adminId: number, playerId: number, ip: string | null) {
  const db = getPool();
  const g = await loadOwned(db, gameId, adminId);
  const [p] = await query<MPlayerRow>(db, 'SELECT * FROM mafia_players WHERE id = ? AND game_id = ?', [playerId, gameId]);
  if (!p) throw notFound('Player not found');
  if (!p.is_practice) throw forbidden('Only practice players can be opened from God Mode. Real players use their own phones.');
  if (g.status === 'ENDED' && !p.role) throw conflict('INVALID_STATE', 'This game has ended.');
  sweep();
  const code = randomToken(24);
  enterCodes.set(sha256(code), { playerId, gameId, expires: Date.now() + ENTER_TTL_MS });
  await logEvent(db, { gameId, type: 'PRACTICE_PHONE_OPENED', actor: 'GOD', actorId: adminId, details: { playerId, name: p.display_name }, ip });
  return code;
}

/** Consumes a code (single use) and returns a fresh session token for that practice player. */
export async function redeemPracticeCode(code: string) {
  sweep();
  const key = sha256(code);
  const entry = enterCodes.get(key);
  enterCodes.delete(key);
  if (!entry || entry.expires < Date.now()) return null;
  const token = randomToken(32);
  const r = await execute(getPool(), 'UPDATE mafia_players SET session_token_hash = ?, last_seen_at = CURRENT_TIMESTAMP(3) WHERE id = ? AND game_id = ? AND is_practice = 1', [sha256(token), entry.playerId, entry.gameId]);
  return r.affectedRows === 1 ? token : null;
}
