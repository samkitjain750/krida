/**
 * Mafia game service: every mutation runs in a transaction that first locks the mafia_games
 * row (SELECT … FOR UPDATE), so NEXT, actions, votes, eliminations and transitions are
 * serialised per game. Rules come from the pure engine; the database is the source of truth.
 */
import { execute, getPool, query, withTransaction, type Db } from '../db/pool.js';
import { AppError, badRequest, conflict, forbidden, notFound } from '../lib/errors.js';
import { encrypt, hmac, randomCode, randomDigits, randomPin, randomToken, safeEqual, sha256 } from '../lib/crypto.js';
import { normaliseName, nameKey, playerFromToken } from '../services/players.js';
import {
  LAST_NIGHT_STEP, MAFIA_PHONE_ACTIONS, NIGHT_STEPS, RESOLVE_FROM_STEP, actionWindow, assignRoles, checkVictory, decideVote, investigate,
  isStepSkipped, mafiaDecision, nextNeedsOverride, nextStepIndex, nightAnnouncement, prevStepIndex, resolveNight, roleArticle,
  tallyVotes, validateConfig, validateDetectiveTarget, validateDoctorTarget, validateMafiaTarget, validateVote,
  type ActionRole, type ActionStatus, type MafiaConfig, type MafiaDecision, type Role, type Team,
} from './engine.js';
import {
  aliveRoles, assertMafiaNotArchived, assertMafiaOwner, configOf, currentRound, lite, loadActions, loadGame, loadNight, loadOwned, loadPlayers, logEvent, parseJson, votesFor,
  type MActionRow, type MGameRow, type MNightRow, type MPlayerRow, type MRoundRow,
} from './store.js';
import { mbus } from './realtime.js';

export const mafiaPinHash = (pin: string) => hmac(pin, 'mafia-pin');
const recoveryHash = (gameId: number, code: string) => hmac(`${gameId}:${code}`, 'mafia-recovery');

/* ------------------------------------------------------------------ status helpers */
export interface ActionSummary {
  MAFIA: { status: ActionStatus; decision: MafiaDecision; targetId: number | null };
  DOCTOR: { status: ActionStatus; living: number; submitted: number };
  DETECTIVE: { status: ActionStatus; living: number; submitted: number };
}
export function summarise(g: MGameRow, players: MPlayerRow[], night: MNightRow | null, actions: MActionRow[]): ActionSummary {
  const living = (r: string) => players.filter((p) => p.status === 'ALIVE' && p.role === r);
  const livingMafia = living('MAFIA').map((p) => p.id);
  const votes = actions.filter((a) => a.action_type === 'MAFIA_VOTE').map((a) => ({ voterId: a.actor_player_id, targetId: a.target_player_id }));
  const decision = mafiaDecision(votes, livingMafia, g.mafia_decision_rule);
  const roleStatus = (type: MActionRow['action_type'], st: MNightRow['doctor_status'] | undefined, role: string) => {
    const l = living(role).map((p) => p.id);
    const submitted = actions.filter((a) => a.action_type === type && l.includes(a.actor_player_id)).length;
    let status: ActionStatus;
    if (!night) status = 'WAITING';
    else if (st === 'LOCKED') status = 'LOCKED';
    else if (st === 'SKIPPED') status = 'SKIPPED';
    else if (st === 'ABSENT' || l.length === 0) status = 'NOT_NEEDED';
    else status = submitted >= l.length ? 'SUBMITTED' : submitted > 0 ? 'PENDING' : 'WAITING';
    return { status, living: l.length, submitted };
  };
  const mafiaStatus: ActionStatus = !night ? 'WAITING' : night.mafia_status === 'LOCKED' ? 'LOCKED' : night.mafia_status === 'SKIPPED' ? 'SKIPPED'
    : decision.status === 'AGREED' ? 'SUBMITTED' : decision.status;
  return {
    MAFIA: { status: mafiaStatus, decision, targetId: night?.mafia_status === 'LOCKED' ? night.mafia_target_id : decision.targetId },
    DOCTOR: roleStatus('DOCTOR_PROTECT', night?.doctor_status, 'DOCTOR'),
    DETECTIVE: roleStatus('DETECTIVE_INVESTIGATE', night?.detective_status, 'DETECTIVE'),
  };
}
const statusesOf = (s: ActionSummary) => ({ MAFIA: s.MAFIA.status, DOCTOR: s.DOCTOR.status, DETECTIVE: s.DETECTIVE.status });

function requireRunning(g: MGameRow) {
  if (g.status === 'LOBBY') throw conflict('NOT_STARTED', 'The game has not started yet.');
  if (g.status === 'ENDED') throw conflict('GAME_OVER', 'This game has ended.');
}
function requireNotPaused(g: MGameRow) {
  if (g.is_paused) throw conflict('PAUSED', 'The game is paused. God will resume it shortly.');
}

/* ------------------------------------------------------------------ setup */
export interface CreateInput extends MafiaConfig { title: string }

function configColumns(c: Partial<MafiaConfig>) {
  const b = (v: unknown) => (v ? 1 : 0);
  const map: Record<keyof MafiaConfig, [string, (v: any) => unknown]> = {
    totalPlayers: ['total_players', Number], mafiaCount: ['mafia_count', Number], doctorCount: ['doctor_count', Number],
    detectiveCount: ['detective_count', Number], discussionSeconds: ['discussion_duration', Number], votingSeconds: ['voting_duration', Number],
    roleRevealEnabled: ['role_reveal_enabled', b], doctorSelfSaveEnabled: ['doctor_self_save_enabled', b],
    doctorConsecutiveProtectionEnabled: ['doctor_consecutive_protection_enabled', b], tieRule: ['tie_rule', String],
    selfVoteEnabled: ['self_vote_enabled', b], voteChangeEnabled: ['vote_change_enabled', b],
    mafiaChatEnabled: ['mafia_chat_enabled', b], mafiaDecisionRule: ['mafia_decision_rule', String],
  };
  const cols: string[] = [], vals: unknown[] = [];
  for (const [k, v] of Object.entries(c)) {
    const m = map[k as keyof MafiaConfig];
    if (m && v !== undefined) { cols.push(m[0]); vals.push(m[1](v)); }
  }
  return { cols, vals };
}

export async function createGame(adminId: number, input: CreateInput, ip: string | null) {
  const errs = validateConfig(input);
  if (errs.length) throw badRequest('INVALID_CONFIG', errs[0], { errors: errs });
  return withTransaction(async (conn) => {
    let pin = '';
    for (let i = 0; i < 50; i++) {
      const c = randomPin();
      const clash = await query(conn, `SELECT id FROM mafia_games WHERE pin_hash = ? AND archived_at IS NULL AND status <> 'ENDED' FOR UPDATE`, [mafiaPinHash(c)]);
      if (!clash.length) { pin = c; break; }
    }
    if (!pin) throw new AppError(503, 'PIN_EXHAUSTED', 'Could not allocate a PIN, try again');
    const { title, ...cfg } = input;
    const { cols, vals } = configColumns(cfg);
    const res = await execute(conn,
      `INSERT INTO mafia_games (code, display_token, title, pin_hash, pin_encrypted, created_by, ${cols.join(', ')})
       VALUES (?, ?, ?, ?, ?, ?, ${cols.map(() => '?').join(', ')})`,
      [randomCode(8), randomToken(24).slice(0, 32), title, mafiaPinHash(pin), encrypt(pin), adminId, ...vals]);
    await logEvent(conn, { gameId: res.insertId, type: 'GAME_CREATED', actor: 'GOD', actorId: adminId, details: { title, ...cfg }, ip });
    return { id: res.insertId };
  });
}

export async function listGames(adminId: number, opts: { archived?: boolean } = {}) {
  const archived = !!opts.archived;
  const rows = await query<any>(getPool(),
    `SELECT g.id, g.title, g.code, g.status, g.current_phase, g.total_players, g.mafia_count, g.doctor_count, g.detective_count,
            g.winning_team, g.created_at, g.completed_at, g.archived_at, g.created_by,
            (SELECT COUNT(*) FROM mafia_players p WHERE p.game_id = g.id) AS players
       FROM mafia_games g
      WHERE (g.created_by = ? OR EXISTS (SELECT 1 FROM mafia_game_cohosts c WHERE c.game_id = g.id AND c.admin_id = ?))
        AND g.archived_at IS ${archived ? 'NOT NULL' : 'NULL'}
      ORDER BY ${archived ? 'g.archived_at' : 'g.created_at'} DESC LIMIT 100`, [adminId, adminId]);
  return rows.map((r) => ({
    id: r.id, title: r.title, code: r.code, status: r.status, phase: r.current_phase, totalPlayers: r.total_players,
    mafiaCount: r.mafia_count, doctorCount: r.doctor_count, detectiveCount: r.detective_count, winningTeam: r.winning_team,
    createdAt: r.created_at, completedAt: r.completed_at, archivedAt: r.archived_at, players: Number(r.players),
    role: r.created_by === adminId ? 'owner' as const : 'cohost' as const,
  }));
}

export async function updateSettings(gameId: number, adminId: number, input: Partial<CreateInput> & { joiningOpen?: boolean }, ip: string | null) {
  await withTransaction(async (conn) => {
    const g = await loadOwned(conn, gameId, adminId, true);
    const { title, joiningOpen, ...cfg } = input;
    const onlyTitle = Object.values(cfg).every((v) => v === undefined) && joiningOpen === undefined;
    if (g.status !== 'LOBBY' && !onlyTitle) throw conflict('INVALID_STATE', 'Settings can only be changed before the game starts.');
    const merged = { ...configOf(g), ...Object.fromEntries(Object.entries(cfg).filter(([, v]) => v !== undefined)) } as MafiaConfig;
    const errs = validateConfig(merged);
    if (errs.length) throw badRequest('INVALID_CONFIG', errs[0], { errors: errs });
    const [{ n }] = await query<{ n: number }>(conn, 'SELECT COUNT(*) AS n FROM mafia_players WHERE game_id = ?', [gameId]);
    if (merged.totalPlayers < Number(n)) throw badRequest('LIMIT_TOO_LOW', `${n} players have already joined.`);
    const { cols, vals } = configColumns(cfg);
    if (title !== undefined) { cols.push('title'); vals.push(title); }
    if (joiningOpen !== undefined) { cols.push('joining_open'); vals.push(joiningOpen ? 1 : 0); }
    if (cols.length) await execute(conn, `UPDATE mafia_games SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`, [...vals, gameId]);
    await logEvent(conn, { gameId, type: 'SETTINGS_UPDATED', actor: 'GOD', actorId: adminId, details: input as Record<string, unknown>, ip });
  });
  mbus.toPublic(gameId, 'mafia:game-updated', { reason: 'settings' });
}

export async function deleteGame(gameId: number, adminId: number, ip: string | null = null) {
  await withTransaction(async (conn) => {
    const g = await loadOwned(conn, gameId, adminId, true, true);
    assertMafiaOwner(g, adminId);
    if (g.archived_at) throw conflict('ALREADY_ARCHIVED', 'This game is already archived');
    await execute(conn, 'UPDATE mafia_games SET archived_at = CURRENT_TIMESTAMP(3), joining_open = 0 WHERE id = ?', [gameId]);
    // Drop phone sessions so “Join” on a new game is not blocked by the old cookie.
    await execute(conn, `UPDATE mafia_players SET session_token_hash = CONCAT('revoked:', id, ':', UNIX_TIMESTAMP()) WHERE game_id = ?`, [gameId]);
    await logEvent(conn, { gameId, type: 'GAME_ARCHIVED', actor: 'GOD', actorId: adminId, details: { title: g.title, status: g.status }, ip });
  });
  mbus.toPublic(gameId, 'mafia:game-updated', { reason: 'deleted' });
}

export async function restoreGame(gameId: number, adminId: number, ip: string | null = null) {
  await withTransaction(async (conn) => {
    const g = await loadOwned(conn, gameId, adminId, true, true);
    assertMafiaOwner(g, adminId);
    if (!g.archived_at) throw conflict('NOT_ARCHIVED', 'This game is not archived');
    await execute(conn, 'UPDATE mafia_games SET archived_at = NULL WHERE id = ?', [gameId]);
    await logEvent(conn, { gameId, type: 'GAME_RESTORED', actor: 'GOD', actorId: adminId, details: { title: g.title }, ip });
  });
  mbus.toPublic(gameId, 'mafia:game-updated', { reason: 'restored' });
}

export async function purgeGame(gameId: number, adminId: number, _ip: string | null = null) {
  await withTransaction(async (conn) => {
    const g = await loadOwned(conn, gameId, adminId, true, true);
    assertMafiaOwner(g, adminId);
    if (!g.archived_at) throw conflict('NOT_ARCHIVED', 'Archive the game first, then permanently delete it');
    await execute(conn, 'DELETE FROM mafia_games WHERE id = ?', [gameId]);
  });
}

export async function listCohosts(gameId: number, adminId: number) {
  const db = getPool();
  const g = await loadOwned(db, gameId, adminId);
  assertMafiaOwner(g, adminId);
  const rows = await query<{ id: number; email: string; display_name: string; created_at: Date }>(db,
    `SELECT a.id, a.email, a.display_name, c.created_at FROM mafia_game_cohosts c JOIN admins a ON a.id = c.admin_id WHERE c.game_id = ? ORDER BY c.created_at`, [gameId]);
  return { cohosts: rows.map((r) => ({ id: r.id, email: r.email, name: r.display_name, addedAt: r.created_at })) };
}

export async function addCohost(gameId: number, adminId: number, email: string, ip: string | null) {
  await withTransaction(async (conn) => {
    const g = await loadOwned(conn, gameId, adminId, true);
    assertMafiaOwner(g, adminId);
    assertMafiaNotArchived(g);
    const [admin] = await query<{ id: number; email: string }>(conn, 'SELECT id, email FROM admins WHERE email = ? AND is_active = 1', [email.toLowerCase()]);
    if (!admin) throw notFound('No host account with that email. They need to sign up first.');
    if (admin.id === g.created_by) throw badRequest('IS_OWNER', 'That person already owns this game');
    try {
      await execute(conn, 'INSERT INTO mafia_game_cohosts (game_id, admin_id, added_by) VALUES (?, ?, ?)', [gameId, admin.id, adminId]);
    } catch {
      throw conflict('ALREADY_COHOST', 'That host is already a co-host on this game');
    }
    await logEvent(conn, { gameId, type: 'COHOST_ADDED', actor: 'GOD', actorId: adminId, details: { email: admin.email, cohostId: admin.id }, ip });
  });
}

export async function removeCohost(gameId: number, adminId: number, cohostId: number, ip: string | null) {
  await withTransaction(async (conn) => {
    const g = await loadOwned(conn, gameId, adminId, true);
    assertMafiaOwner(g, adminId);
    const r = await execute(conn, 'DELETE FROM mafia_game_cohosts WHERE game_id = ? AND admin_id = ?', [gameId, cohostId]);
    if (!r.affectedRows) throw notFound('Co-host not found on this game');
    await logEvent(conn, { gameId, type: 'COHOST_REMOVED', actor: 'GOD', actorId: adminId, details: { cohostId }, ip });
  });
}

/* ------------------------------------------------------------------ joining */
async function findGameForPin(db: Db, pin: string, code?: string, lock = false) {
  const [g] = await query<MGameRow>(db,
    `SELECT * FROM mafia_games WHERE pin_hash = ? AND archived_at IS NULL ${code ? 'AND code = ?' : ''} ORDER BY FIELD(status,'LOBBY','IN_PROGRESS','ENDED'), created_at DESC LIMIT 1${lock ? ' FOR UPDATE' : ''}`,
    code ? [mafiaPinHash(pin), code] : [mafiaPinHash(pin)]);
  return g ?? null;
}

/** The guest's existing Bingo identity on this phone (if any), so they can join Mafia without retyping. */
export async function bingoIdentity(bingoToken: string | undefined) {
  const p = await playerFromToken(bingoToken);
  return p ? { bingoPlayerId: p.id, name: p.display_name } : null;
}

export async function joinGame(input: { pin: string; name?: string; gameCode?: string; useBingoIdentity?: boolean }, bingoToken: string | undefined, ip: string | null) {
  const bingo = input.useBingoIdentity ? await bingoIdentity(bingoToken) : null;
  if (input.useBingoIdentity && !bingo) throw badRequest('NO_BINGO_IDENTITY', 'We could not find your Bingo name on this phone. Please type your name.');
  const name = normaliseName(bingo?.name ?? input.name ?? '');
  if (!name) throw badRequest('VALIDATION', 'Please enter your name');
  const r = await withTransaction(async (conn) => {
    const g = await findGameForPin(conn, input.pin, input.gameCode, true);
    if (!g) throw new AppError(404, 'INVALID_PIN', 'That PIN was not recognised. Please check the 6 digits on the screen.');
    if (g.status !== 'LOBBY') throw conflict('GAME_STARTED', g.status === 'ENDED' ? 'This game has finished.' : 'This game has already started, so new players cannot join. If you joined earlier, use "Recover my place".');
    if (!g.joining_open) throw conflict('JOINING_CLOSED', 'Joining is closed for this game. Please ask the host.');
    const [{ n }] = await query<{ n: number }>(conn, 'SELECT COUNT(*) AS n FROM mafia_players WHERE game_id = ?', [g.id]);
    if (Number(n) >= g.total_players) throw conflict('GAME_FULL', `Sorry, this game is full (${g.total_players} players).`);
    const [dupe] = await query(conn, 'SELECT id FROM mafia_players WHERE game_id = ? AND name_key = ?', [g.id, nameKey(name)]);
    if (dupe) throw conflict('NAME_TAKEN', 'This name, or one that looks the same without accents, is already taken in this game. Please add your surname or an initial. If this is you, use "Recover my place".');
    const token = randomToken(32);
    const recoveryCode = randomDigits(4);
    const res = await execute(conn,
      'INSERT INTO mafia_players (game_id, bingo_player_id, display_name, name_key, session_token_hash, recovery_code_hash, last_seen_at) VALUES (?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP(3))',
      [g.id, bingo?.bingoPlayerId ?? null, name, nameKey(name), sha256(token), recoveryHash(g.id, recoveryCode)]);
    await logEvent(conn, { gameId: g.id, type: 'PLAYER_JOINED', actor: 'PLAYER', actorId: res.insertId, isPublic: true, details: { name, linkedBingo: !!bingo }, ip });
    return { gameId: g.id, playerId: res.insertId, token, recoveryCode, count: Number(n) + 1, name };
  });
  mbus.toPublic(r.gameId, 'mafia:player-joined', { count: r.count, name: r.name });
  return r;
}

export async function recoverPlayer(input: { pin: string; name: string; recoveryCode: string; gameCode?: string }, ip: string | null) {
  return withTransaction(async (conn) => {
    const g = await findGameForPin(conn, input.pin, input.gameCode);
    const fail = () => new AppError(404, 'RECOVERY_FAILED', 'We could not find you. Check the PIN, your name and your 4-digit code, or ask the host.');
    if (!g) throw fail();
    const [p] = await query<MPlayerRow>(conn, 'SELECT * FROM mafia_players WHERE game_id = ? AND name_key = ? FOR UPDATE', [g.id, nameKey(input.name)]);
    if (!p || !safeEqual(p.recovery_code_hash, recoveryHash(g.id, input.recoveryCode))) {
      await logEvent(conn, { gameId: g.id, type: 'PLAYER_RECOVER_FAILED', actor: 'SYSTEM', details: { name: normaliseName(input.name) }, ip });
      throw fail();
    }
    const token = randomToken(32);
    await execute(conn, 'UPDATE mafia_players SET session_token_hash = ?, last_seen_at = CURRENT_TIMESTAMP(3) WHERE id = ?', [sha256(token), p.id]);
    await logEvent(conn, { gameId: g.id, type: 'PLAYER_RECOVERED', actor: 'PLAYER', actorId: p.id, ip });
    return { gameId: g.id, playerId: p.id, token };
  });
}

export async function resetRecoveryCode(gameId: number, playerId: number, adminId: number, ip: string | null) {
  return withTransaction(async (conn) => {
    await loadOwned(conn, gameId, adminId, true);
    const [p] = await query<MPlayerRow>(conn, 'SELECT * FROM mafia_players WHERE id = ? AND game_id = ? FOR UPDATE', [playerId, gameId]);
    if (!p) throw notFound('Player not found');
    const code = randomDigits(4);
    await execute(conn, 'UPDATE mafia_players SET recovery_code_hash = ? WHERE id = ?', [recoveryHash(gameId, code), playerId]);
    await logEvent(conn, { gameId, type: 'RECOVERY_CODE_RESET', actor: 'GOD', actorId: adminId, details: { playerId, name: p.display_name }, ip });
    return code;
  });
}

export async function removePlayer(gameId: number, playerId: number, adminId: number, ip: string | null) {
  await withTransaction(async (conn) => {
    const g = await loadOwned(conn, gameId, adminId, true);
    if (g.status !== 'LOBBY') throw conflict('INVALID_STATE', 'Players can only be removed before the game starts. Use "Eliminate" during the game.');
    const [p] = await query<MPlayerRow>(conn, 'SELECT * FROM mafia_players WHERE id = ? AND game_id = ?', [playerId, gameId]);
    if (!p) throw notFound('Player not found');
    await execute(conn, 'DELETE FROM mafia_players WHERE id = ?', [playerId]);
    await logEvent(conn, { gameId, type: 'PLAYER_REMOVED', actor: 'GOD', actorId: adminId, details: { name: p.display_name }, ip });
  });
  mbus.toPlayer(playerId, 'mafia:game-updated', { reason: 'removed' });
  mbus.toPublic(gameId, 'mafia:player-joined', {});
}

/* ------------------------------------------------------------------ start + roles */
function syncTeamRoom(gameId: number, players: MPlayerRow[]) {
  mbus.syncTeam(gameId, players.filter((p) => p.role === 'MAFIA' && p.status === 'ALIVE').map((p) => p.id),
    players.filter((p) => !(p.role === 'MAFIA' && p.status === 'ALIVE')).map((p) => p.id));
}

export async function startGame(gameId: number, adminId: number, ip: string | null) {
  const players = await withTransaction(async (conn) => {
    const g = await loadOwned(conn, gameId, adminId, true);
    if (g.status !== 'LOBBY') throw conflict('INVALID_STATE', 'This game has already started.');
    const ps = await query<MPlayerRow>(conn, 'SELECT * FROM mafia_players WHERE game_id = ? ORDER BY id FOR UPDATE', [gameId]);
    if (ps.length !== g.total_players) {
      throw conflict('COUNT_MISMATCH', `${ps.length} of ${g.total_players} players have joined. Wait for everyone, or set the total to ${ps.length}.`, { joined: ps.length, total: g.total_players });
    }
    const errs = validateConfig(configOf(g));
    if (errs.length) throw conflict('INVALID_CONFIG', errs[0]);
    if (ps.some((p) => p.role)) throw conflict('ALREADY_ASSIGNED', 'Roles were already assigned.');
    const roles = assignRoles(ps.map((p) => p.id), configOf(g)); // crypto.randomInt Fisher–Yates
    for (const [id, role] of roles) {
      // `role IS NULL` guard: a role can be written exactly once.
      const r = await execute(conn, 'UPDATE mafia_players SET role = ? WHERE id = ? AND role IS NULL', [role, id]);
      if (r.affectedRows !== 1) throw conflict('ALREADY_ASSIGNED', 'Roles were already assigned.');
    }
    await execute(conn, `UPDATE mafia_games SET status = 'IN_PROGRESS', current_phase = 'ROLES', joining_open = 0, started_at = CURRENT_TIMESTAMP(3), phase_started_at = CURRENT_TIMESTAMP(3), narration_seq = narration_seq + 1 WHERE id = ?`, [gameId]);
    await logEvent(conn, { gameId, type: 'GAME_STARTED', actor: 'GOD', actorId: adminId, isPublic: true, details: { players: ps.length, mafia: g.mafia_count, doctors: g.doctor_count, detectives: g.detective_count }, ip });
    await logEvent(conn, { gameId, type: 'ROLES_ASSIGNED', actor: 'SYSTEM', details: { method: 'crypto.randomInt Fisher-Yates' } });
    return query<MPlayerRow>(conn, 'SELECT * FROM mafia_players WHERE game_id = ?', [gameId]);
  });
  mbus.toPublic(gameId, 'mafia:game-started', {});
  for (const p of players) mbus.toPlayer(p.id, 'mafia:role-assigned', {}); // no role in the payload: the phone fetches its own card
  syncTeamRoom(gameId, players);
}

export async function markRoleSeen(player: MPlayerRow) {
  if (!player.role) throw conflict('NOT_STARTED', 'Roles have not been assigned yet.');
  await execute(getPool(), 'UPDATE mafia_players SET role_seen_at = COALESCE(role_seen_at, CURRENT_TIMESTAMP(3)) WHERE id = ?', [player.id]);
  mbus.toGod(player.game_id, 'mafia:role-revealed-private', { playerId: player.id });
}

/* ------------------------------------------------------------------ night sequence */
function stepPayload(g: MGameRow, extra: Record<string, unknown> = {}) {
  const s = NIGHT_STEPS[g.current_instruction_index];
  // Public event: no wording (the clients re-fetch their own projection, worded for what they may know).
  return { night: g.current_night, index: s.index, key: s.key, seq: g.narration_seq, ...extra };
}

function notifyStep(g: MGameRow, players: MPlayerRow[], extra: Record<string, unknown> = {}) {
  mbus.toPublic(g.id, 'mafia:god-instruction-changed', stepPayload(g, extra));
  const step = NIGHT_STEPS[g.current_instruction_index];
  if (step.awake) {
    if (step.awake === 'MAFIA') mbus.toTeam(g.id, 'mafia:night-action-requested', { role: 'MAFIA' });
    else for (const p of players) if (p.role === step.awake && p.status === 'ALIVE') mbus.toPlayer(p.id, 'mafia:night-action-requested', { role: step.awake });
  }
  mbus.toGod(g.id, 'mafia:night-action-status', {});
}

export async function beginNight(gameId: number, adminId: number, ip: string | null) {
  const out = await withTransaction(async (conn) => {
    const g = await loadOwned(conn, gameId, adminId, true);
    requireRunning(g); requireNotPaused(g);
    if (g.current_phase === 'VOTE_RESULT') {
      const r = await currentRound(conn, gameId, g.current_day);
      if (!r || r.status !== 'REVEALED') throw conflict('VOTE_NOT_REVEALED', 'Reveal the voting result first.');
      const res = parseJson<any>(r.result);
      if (res?.applied?.type === 'REVOTE') throw conflict('REVOTE_PENDING', 'There is a tie. Start the revote (or use the tie override) first.');
    } else if (g.current_phase !== 'ROLES') {
      throw conflict('INVALID_STATE', g.current_phase === 'DAY'
        ? (MAFIA_PHONE_ACTIONS ? 'Run the day vote before the next night.' : 'Record the village vote before the next night.')
        : 'A night can only start after the roles are handed out or after the day vote.');
    }
    const players = await loadPlayers(conn, gameId);
    const alive = aliveRoles(players);
    const night = g.current_night + 1;
    await execute(conn, 'INSERT INTO mafia_nights (game_id, night_number, doctor_status, detective_status) VALUES (?, ?, ?, ?)',
      [gameId, night, alive.DOCTOR ? 'OPEN' : 'ABSENT', alive.DETECTIVE ? 'OPEN' : 'ABSENT']);
    for (const s of NIGHT_STEPS) {
      await execute(conn, 'INSERT INTO mafia_night_sequences (game_id, night_number, instruction_index, instruction_key, status) VALUES (?, ?, ?, ?, ?)',
        [gameId, night, s.index, s.key, s.index === 0 ? 'ACTIVE' : isStepSkipped(s.index, alive) ? 'SKIPPED' : 'PENDING']);
    }
    await execute(conn, `UPDATE mafia_games SET current_phase = 'NIGHT', current_night = ?, current_instruction_index = 0, narration_seq = narration_seq + 1,
                         phase_started_at = CURRENT_TIMESTAMP(3), timer_ends_at = NULL WHERE id = ?`, [night, gameId]);
    await logEvent(conn, { gameId, type: 'NIGHT_STARTED', actor: 'GOD', actorId: adminId, isPublic: true, night, details: { skipped: { doctor: !alive.DOCTOR, detective: !alive.DETECTIVE } }, ip });
    return { g: await loadGame(conn, gameId), players };
  });
  notifyStep(out.g, out.players);
  return { night: out.g.current_night };
}

export interface OverrideInput { role: ActionRole; mode: 'SKIP' | 'USE_LEADING' | 'CHOOSE'; targetId?: number; reason: string }

const actionTypeOf = (r: ActionRole) => (r === 'MAFIA' ? 'MAFIA_VOTE' : r === 'DOCTOR' ? 'DOCTOR_PROTECT' : 'DETECTIVE_INVESTIGATE');

async function lockRole(conn: Db, g: MGameRow, role: ActionRole, night: MNightRow, summary: ActionSummary) {
  if (role === 'MAFIA') {
    if (night.mafia_status !== 'OPEN') return;
    await execute(conn, `UPDATE mafia_nights SET mafia_status = 'LOCKED', mafia_target_id = ? WHERE id = ?`, [summary.MAFIA.decision.targetId, night.id]);
  } else {
    const col = role === 'DOCTOR' ? 'doctor_status' : 'detective_status';
    if (night[col] !== 'OPEN') return;
    await execute(conn, `UPDATE mafia_nights SET ${col} = 'LOCKED' WHERE id = ?`, [night.id]);
  }
  await execute(conn, `UPDATE mafia_actions SET status = 'LOCKED' WHERE game_id = ? AND night_number = ? AND action_type = ? AND status = 'SUBMITTED'`, [g.id, g.current_night, actionTypeOf(role)]);
}

async function applyOverride(conn: Db, g: MGameRow, o: OverrideInput, players: MPlayerRow[], night: MNightRow, summary: ActionSummary, adminId: number, ip: string | null) {
  // In-person play: host records the table's choice; reason is optional (we still audit).
  const reason = (o.reason?.trim() || (MAFIA_PHONE_ACTIONS ? '' : 'In-person play — host recorded the choice'));
  if (!reason) throw badRequest('REASON_REQUIRED', 'Please give a reason for the override.');
  let details: Record<string, unknown> = { role: o.role, mode: o.mode, reason, statusBefore: summary[o.role].status, offline: !MAFIA_PHONE_ACTIONS };
  if (o.role === 'MAFIA') {
    let target: number | null = null;
    if (o.mode === 'USE_LEADING') {
      target = summary.MAFIA.decision.leadingId;
      if (target === null) throw conflict('NO_LEADING_CHOICE', 'The Mafia have no single leading choice yet.');
    } else if (o.mode === 'CHOOSE') {
      const t = players.find((p) => p.id === o.targetId);
      const chk = validateMafiaTarget({ id: 0, role: 'MAFIA', alive: true }, t && lite(t));
      if (!chk.ok) throw badRequest(chk.code, chk.message);
      target = t!.id;
    }
    await execute(conn, `UPDATE mafia_nights SET mafia_status = ?, mafia_target_id = ? WHERE id = ?`, [target === null ? 'SKIPPED' : 'LOCKED', target, night.id]);
    details = { ...details, targetId: target };
  } else if (o.mode === 'CHOOSE') {
    // Host records Doctor protect / Detective investigate in person.
    const actor = players.find((p) => p.role === o.role && p.status === 'ALIVE');
    if (!actor) throw conflict('ROLE_ABSENT', `No living ${o.role === 'DOCTOR' ? 'Doctor' : 'Detective'} to act.`);
    const t = players.find((p) => p.id === o.targetId);
    if (o.role === 'DOCTOR') {
      const [last] = await query<{ target_player_id: number }>(conn,
        `SELECT target_player_id FROM mafia_actions WHERE game_id = ? AND night_number = ? AND actor_player_id = ? AND action_type = 'DOCTOR_PROTECT' AND status <> 'VOID'`,
        [g.id, g.current_night - 1, actor.id]);
      const chk = validateDoctorTarget(lite(actor), t && lite(t), { selfSave: !!g.doctor_self_save_enabled, consecutive: !!g.doctor_consecutive_protection_enabled, lastProtectedId: last?.target_player_id ?? null });
      if (!chk.ok) throw badRequest(chk.code, chk.message);
      await execute(conn, `INSERT INTO mafia_actions (game_id, night_number, actor_player_id, action_type, target_player_id, status) VALUES (?, ?, ?, 'DOCTOR_PROTECT', ?, 'SUBMITTED')
                           ON DUPLICATE KEY UPDATE target_player_id = VALUES(target_player_id), status = 'SUBMITTED'`, [g.id, g.current_night, actor.id, t!.id]);
      await execute(conn, `UPDATE mafia_nights SET doctor_status = 'LOCKED' WHERE id = ?`, [night.id]);
    } else {
      const chk = validateDetectiveTarget(lite(actor), t && lite(t));
      if (!chk.ok) throw badRequest(chk.code, chk.message);
      const result = investigate(lite(t!));
      await execute(conn, `INSERT INTO mafia_actions (game_id, night_number, actor_player_id, action_type, target_player_id, status) VALUES (?, ?, ?, 'DETECTIVE_INVESTIGATE', ?, 'SUBMITTED')
                           ON DUPLICATE KEY UPDATE target_player_id = VALUES(target_player_id), status = 'SUBMITTED'`, [g.id, g.current_night, actor.id, t!.id]);
      await execute(conn, `INSERT INTO mafia_investigations (game_id, night_number, detective_player_id, target_player_id, result) VALUES (?, ?, ?, ?, ?)
                           ON DUPLICATE KEY UPDATE target_player_id = VALUES(target_player_id), result = VALUES(result)`, [g.id, g.current_night, actor.id, t!.id, result]);
      await execute(conn, `UPDATE mafia_nights SET detective_status = 'LOCKED' WHERE id = ?`, [night.id]);
      details = { ...details, result };
    }
    details = { ...details, targetId: t!.id, actorId: actor.id };
  } else {
    if (o.mode !== 'SKIP') throw badRequest('BAD_OVERRIDE', 'For the Doctor and Detective choose a target, or skip.');
    const col = o.role === 'DOCTOR' ? 'doctor_status' : 'detective_status';
    await execute(conn, `UPDATE mafia_nights SET ${col} = ? WHERE id = ?`, [summary[o.role].submitted > 0 ? 'LOCKED' : 'SKIPPED', night.id]);
  }
  await execute(conn, `UPDATE mafia_actions SET status = 'LOCKED' WHERE game_id = ? AND night_number = ? AND action_type = ? AND status = 'SUBMITTED'`, [g.id, g.current_night, actionTypeOf(o.role)]);
  await logEvent(conn, { gameId: g.id, type: 'OVERRIDE_ADVANCE_WITHOUT_ACTION', actor: 'GOD', actorId: adminId, override: true, night: g.current_night, details, ip });
}

async function endGame(conn: Db, gameId: number, team: Team | 'NONE', actorId: number | null, reason: string | null, ip: string | null) {
  await execute(conn, `UPDATE mafia_games SET status = 'ENDED', current_phase = 'ENDED', winning_team = ?, completed_at = CURRENT_TIMESTAMP(3), is_paused = 0, roles_revealed = 1, timer_ends_at = NULL, narration_seq = narration_seq + 1 WHERE id = ?`, [team, gameId]);
  await execute(conn, 'INSERT INTO mafia_winners (game_id, winning_team) VALUES (?, ?) ON DUPLICATE KEY UPDATE winning_team = VALUES(winning_team), completed_at = CURRENT_TIMESTAMP(3)', [gameId, team]);
  await execute(conn, `UPDATE mafia_voting_rounds SET status = IF(status = 'OPEN', 'CLOSED', status), closed_at = COALESCE(closed_at, CURRENT_TIMESTAMP(3)) WHERE game_id = ?`, [gameId]);
  await logEvent(conn, { gameId, type: 'GAME_ENDED', actor: actorId ? 'GOD' : 'SYSTEM', actorId, isPublic: true, override: team === 'NONE', details: { winningTeam: team, reason }, ip });
}

/** Re-checks the victory condition after any change of player status. Returns the winner, if any. */
async function checkAndEnd(conn: Db, gameId: number, ip: string | null): Promise<Team | null> {
  const ps = await loadPlayers(conn, gameId);
  const team = checkVictory(ps.map(lite));
  if (team) await endGame(conn, gameId, team, null, null, ip);
  return team;
}

async function eliminate(conn: Db, g: MGameRow, p: MPlayerRow, cause: 'NIGHT' | 'VOTE' | 'HOST') {
  const reveal = g.role_reveal_enabled ? 1 : 0;
  const r = await execute(conn, `UPDATE mafia_players SET status = 'ELIMINATED', eliminated_cause = ?, eliminated_day = ?, eliminated_at = CURRENT_TIMESTAMP(3),
                                 role_publicly_revealed = GREATEST(role_publicly_revealed, ?) WHERE id = ? AND status = 'ALIVE'`,
    [cause, cause === 'NIGHT' ? g.current_night : g.current_day, reveal, p.id]);
  if (r.affectedRows !== 1) throw conflict('ALREADY_ELIMINATED', `${p.display_name} is already eliminated.`);
  // An eliminated player can no longer influence tonight: void their not-yet-locked night actions.
  await execute(conn, `UPDATE mafia_actions SET status = 'VOID' WHERE game_id = ? AND night_number = ? AND actor_player_id = ? AND status = 'SUBMITTED'`, [g.id, g.current_night, p.id]);
}

export async function nextStep(gameId: number, adminId: number, body: { expectedNight: number; expectedIndex: number; override?: OverrideInput }, ip: string | null) {
  const out = await withTransaction(async (conn) => {
    const g = await loadOwned(conn, gameId, adminId, true);
    requireRunning(g); requireNotPaused(g);
    if (g.current_phase !== 'NIGHT') throw conflict('INVALID_STATE', 'NEXT is only used during the night sequence.');
    if (g.current_night !== body.expectedNight || g.current_instruction_index !== body.expectedIndex) {
      throw conflict('STALE_STEP', 'That instruction has already moved on (double-click ignored).', { night: g.current_night, index: g.current_instruction_index });
    }
    const players = await loadPlayers(conn, gameId);
    let night = (await loadNight(conn, gameId, g.current_night))!;
    let summary = summarise(g, players, night, await loadActions(conn, gameId, g.current_night));
    const cur = g.current_instruction_index;
    const step = NIGHT_STEPS[cur];

    // Gate: leaving an action step needs the action (or an explicit, audited override).
    let needs = nextNeedsOverride(cur, statusesOf(summary));
    if (cur === RESOLVE_FROM_STEP && !night.resolved_at && night.mafia_status === 'OPEN') needs = 'MAFIA';
    if (needs) {
      if (!body.override || body.override.role !== needs) {
        const who = needs === 'MAFIA' ? 'Mafia' : needs === 'DOCTOR' ? 'Doctor' : 'Detective';
        const msg = MAFIA_PHONE_ACTIONS
          ? `The ${who} ${needs === 'MAFIA' ? 'have' : 'has'} not finished. Wait, or continue with an override.`
          : `Record what the ${who} decided in person, then continue.`;
        throw conflict('ACTION_PENDING', msg, { role: needs, status: summary[needs].status, leadingId: summary.MAFIA.decision.leadingId, offline: !MAFIA_PHONE_ACTIONS });
      }
      await applyOverride(conn, g, body.override, players, night, summary, adminId, ip);
      night = (await loadNight(conn, gameId, g.current_night))!;
      summary = summarise(g, players, night, await loadActions(conn, gameId, g.current_night));
    }
    // Leaving the act step = "<role>, close your eyes": lock the submitted action.
    if (step.action && step.role) await lockRole(conn, g, step.role, night, summary);

    let ended: Team | null = null;
    let resolved: { announcement: string; victimId: number | null } | null = null;
    if (cur === RESOLVE_FROM_STEP && !night.resolved_at) {
      const actions = await loadActions(conn, gameId, g.current_night);
      const aliveIds = players.filter((p) => p.status === 'ALIVE').map((p) => p.id);
      const protectedIds = actions.filter((a) => a.action_type === 'DOCTOR_PROTECT' && aliveIds.includes(a.actor_player_id)).map((a) => a.target_player_id);
      const result = resolveNight({ mafiaTargetId: night.mafia_status === 'LOCKED' ? night.mafia_target_id : null, protectedIds, aliveIds });
      const victim = result.victimId ? players.find((p) => p.id === result.victimId)! : null;
      if (victim) await eliminate(conn, g, victim, 'NIGHT');
      const announcement = nightAnnouncement(result, victim?.display_name ?? null, victim && g.role_reveal_enabled ? victim.role : null);
      await execute(conn, `UPDATE mafia_nights SET outcome = ?, victim_id = ?, announcement = ?, resolved_at = CURRENT_TIMESTAMP(3),
                           doctor_status = IF(doctor_status = 'OPEN', 'LOCKED', doctor_status), detective_status = IF(detective_status = 'OPEN', 'LOCKED', detective_status) WHERE id = ?`,
        [result.outcome, result.victimId, announcement, night.id]);
      await execute(conn, `UPDATE mafia_actions SET status = 'LOCKED' WHERE game_id = ? AND night_number = ? AND status = 'SUBMITTED'`, [gameId, g.current_night]);
      await execute(conn, 'UPDATE mafia_games SET last_announcement = ? WHERE id = ?', [announcement, gameId]);
      await logEvent(conn, { gameId, type: 'NIGHT_RESOLVED', actor: 'SYSTEM', isPublic: true, night: g.current_night, details: { announcement, outcome: result.outcome, victim: victim?.display_name ?? null } });
      await logEvent(conn, { gameId, type: 'NIGHT_RESOLUTION_DETAIL', actor: 'SYSTEM', night: g.current_night, details: { mafiaTargetId: result.targetId, protectedIds, outcome: result.outcome } });
      resolved = { announcement, victimId: result.victimId };
      if (victim) ended = await checkAndEnd(conn, gameId, ip);
    }

    if (!ended) {
      await execute(conn, `UPDATE mafia_night_sequences SET status = 'COMPLETED', completed_at = CURRENT_TIMESTAMP(3) WHERE game_id = ? AND night_number = ? AND instruction_index = ?`, [gameId, g.current_night, cur]);
      if (cur === LAST_NIGHT_STEP) {
        // Instruction 13: day discussion.
        await execute(conn, `UPDATE mafia_games SET current_phase = 'DAY', current_day = current_night, narration_seq = narration_seq + 1, phase_started_at = CURRENT_TIMESTAMP(3), timer_ends_at = NULL WHERE id = ?`, [gameId]);
        await logEvent(conn, { gameId, type: 'DAY_STARTED', actor: 'GOD', actorId: adminId, isPublic: true, day: g.current_night, ip });
      } else {
        const alive = aliveRoles(await loadPlayers(conn, gameId));
        const ni = nextStepIndex(cur, alive)!;
        for (let i = cur + 1; i < ni; i++) await execute(conn, `UPDATE mafia_night_sequences SET status = 'SKIPPED' WHERE game_id = ? AND night_number = ? AND instruction_index = ?`, [gameId, g.current_night, i]);
        await execute(conn, `UPDATE mafia_night_sequences SET status = 'ACTIVE' WHERE game_id = ? AND night_number = ? AND instruction_index = ?`, [gameId, g.current_night, ni]);
        await execute(conn, 'UPDATE mafia_games SET current_instruction_index = ?, narration_seq = narration_seq + 1 WHERE id = ?', [ni, gameId]);
        await logEvent(conn, { gameId, type: 'STEP_NEXT', actor: 'GOD', actorId: adminId, night: g.current_night, details: { from: step.key, to: NIGHT_STEPS[ni].key } });
      }
    }
    return { g: await loadGame(conn, gameId), players: await loadPlayers(conn, gameId), resolved, ended };
  });
  if (out.resolved) {
    mbus.toPublic(gameId, 'mafia:night-resolved', { announcement: out.resolved.announcement });
    if (out.resolved.victimId) mbus.toPublic(gameId, 'mafia:player-eliminated', { cause: 'NIGHT' });
    syncTeamRoom(gameId, out.players);
  }
  if (out.ended) mbus.toPublic(gameId, 'mafia:game-ended', { winningTeam: out.ended });
  else if (out.g.current_phase === 'DAY') mbus.toPublic(gameId, 'mafia:god-instruction-changed', { phase: 'DAY', seq: out.g.narration_seq });
  else notifyStep(out.g, out.players);
  return { phase: out.g.current_phase, index: out.g.current_instruction_index, night: out.g.current_night, ended: out.ended };
}

export async function previousStep(gameId: number, adminId: number, body: { expectedNight: number; expectedIndex: number }, ip: string | null) {
  const out = await withTransaction(async (conn) => {
    const g = await loadOwned(conn, gameId, adminId, true);
    requireRunning(g); requireNotPaused(g);
    if (g.current_phase !== 'NIGHT') throw conflict('INVALID_STATE', 'PREVIOUS is only used during the night sequence.');
    if (g.current_night !== body.expectedNight || g.current_instruction_index !== body.expectedIndex) throw conflict('STALE_STEP', 'That instruction has already changed.');
    const players = await loadPlayers(conn, gameId);
    const pi = prevStepIndex(g.current_instruction_index, aliveRoles(players));
    if (pi === null) throw conflict('AT_START', 'This is the first instruction of the night.');
    // Navigation only: submitted / locked actions are preserved (an explicit audited reset is a separate action).
    await execute(conn, `UPDATE mafia_night_sequences SET status = 'PENDING' WHERE game_id = ? AND night_number = ? AND instruction_index = ?`, [gameId, g.current_night, g.current_instruction_index]);
    await execute(conn, `UPDATE mafia_night_sequences SET status = 'ACTIVE' WHERE game_id = ? AND night_number = ? AND instruction_index = ?`, [gameId, g.current_night, pi]);
    await execute(conn, 'UPDATE mafia_games SET current_instruction_index = ?, narration_seq = narration_seq + 1 WHERE id = ?', [pi, gameId]);
    await logEvent(conn, { gameId, type: 'STEP_PREVIOUS', actor: 'GOD', actorId: adminId, night: g.current_night, details: { from: NIGHT_STEPS[g.current_instruction_index].key, to: NIGHT_STEPS[pi].key }, ip });
    return { g: await loadGame(conn, gameId), players };
  });
  notifyStep(out.g, out.players);
  return { index: out.g.current_instruction_index };
}

export async function repeatNarration(gameId: number, adminId: number, ip: string | null) {
  const g = await withTransaction(async (conn) => {
    const g = await loadOwned(conn, gameId, adminId, true);
    requireRunning(g);
    await execute(conn, 'UPDATE mafia_games SET narration_seq = narration_seq + 1 WHERE id = ?', [gameId]);
    await logEvent(conn, { gameId, type: 'NARRATION_REPEATED', actor: 'GOD', actorId: adminId, night: g.current_night, details: { phase: g.current_phase, index: g.current_instruction_index }, ip });
    return loadGame(conn, gameId);
  });
  mbus.toPublic(gameId, 'mafia:god-instruction-changed', { ...stepPayload(g), repeat: true, phase: g.current_phase });
  return { seq: g.narration_seq };
}

export async function setPaused(gameId: number, adminId: number, paused: boolean, ip: string | null) {
  await withTransaction(async (conn) => {
    const g = await loadOwned(conn, gameId, adminId, true);
    requireRunning(g);
    if (!!g.is_paused === paused) throw conflict('INVALID_STATE', paused ? 'The game is already paused.' : 'The game is not paused.');
    if (paused) {
      await execute(conn, 'UPDATE mafia_games SET is_paused = 1, paused_at = CURRENT_TIMESTAMP(3) WHERE id = ?', [gameId]);
    } else {
      // Timers do not run while paused: push them back by the paused duration (server time only).
      await execute(conn, `UPDATE mafia_voting_rounds SET ends_at = ends_at + INTERVAL TIMESTAMPDIFF(MICROSECOND, ?, CURRENT_TIMESTAMP(3)) MICROSECOND WHERE game_id = ? AND status = 'OPEN' AND ends_at IS NOT NULL`, [g.paused_at, gameId]);
      await execute(conn, `UPDATE mafia_games SET timer_ends_at = IF(timer_ends_at IS NULL, NULL, timer_ends_at + INTERVAL TIMESTAMPDIFF(MICROSECOND, paused_at, CURRENT_TIMESTAMP(3)) MICROSECOND),
                           is_paused = 0, paused_at = NULL WHERE id = ?`, [gameId]);
    }
    await logEvent(conn, { gameId, type: paused ? 'GAME_PAUSED' : 'GAME_RESUMED', actor: 'GOD', actorId: adminId, isPublic: true, night: g.current_night, ip });
  });
  mbus.toPublic(gameId, paused ? 'mafia:paused' : 'mafia:resumed', {});
}

export async function resetAction(gameId: number, adminId: number, role: ActionRole, reason: string, ip: string | null) {
  if (!reason?.trim()) throw badRequest('REASON_REQUIRED', 'Please give a reason for the reset.');
  const out = await withTransaction(async (conn) => {
    const g = await loadOwned(conn, gameId, adminId, true);
    requireRunning(g);
    if (g.current_phase !== 'NIGHT') throw conflict('INVALID_STATE', 'Actions can only be reset during the night.');
    const night = (await loadNight(conn, gameId, g.current_night))!;
    if (night.resolved_at) throw conflict('NIGHT_RESOLVED', 'This night has already been resolved.');
    const type = actionTypeOf(role);
    const before = await query<any>(conn, `SELECT actor_player_id, target_player_id, status FROM mafia_actions WHERE game_id = ? AND night_number = ? AND action_type = ? AND status <> 'VOID'`, [gameId, g.current_night, type]);
    await execute(conn, `UPDATE mafia_actions SET status = 'VOID' WHERE game_id = ? AND night_number = ? AND action_type = ?`, [gameId, g.current_night, type]);
    if (role === 'MAFIA') await execute(conn, `UPDATE mafia_nights SET mafia_status = 'OPEN', mafia_target_id = NULL WHERE id = ?`, [night.id]);
    else {
      const col = role === 'DOCTOR' ? 'doctor_status' : 'detective_status';
      await execute(conn, `UPDATE mafia_nights SET ${col} = IF(${col} = 'ABSENT', 'ABSENT', 'OPEN') WHERE id = ?`, [night.id]);
    }
    if (role === 'DETECTIVE') await execute(conn, 'DELETE FROM mafia_investigations WHERE game_id = ? AND night_number = ?', [gameId, g.current_night]);
    await logEvent(conn, { gameId, type: 'OVERRIDE_RESET_ACTION', actor: 'GOD', actorId: adminId, override: true, night: g.current_night, details: { role, reason, cleared: before }, ip });
    return { players: await loadPlayers(conn, gameId) };
  });
  if (role === 'MAFIA') mbus.toTeam(gameId, 'mafia:night-action-status', {});
  else for (const p of out.players) if (p.role === role) mbus.toPlayer(p.id, 'mafia:night-action-status', {});
  mbus.toGod(gameId, 'mafia:night-action-status', {});
}

/* ------------------------------------------------------------------ private night actions */
function assertPhoneActionsAllowed() {
  if (!MAFIA_PHONE_ACTIONS) {
    throw conflict('OFFLINE_PLAY', 'This game is played in person. Put your phone away and listen to the host.');
  }
}

async function actionContext(conn: Db, player: MPlayerRow, role: ActionRole) {
  assertPhoneActionsAllowed();
  const g = await loadGame(conn, player.game_id, true);
  requireRunning(g); requireNotPaused(g);
  const [me] = await query<MPlayerRow>(conn, 'SELECT * FROM mafia_players WHERE id = ?', [player.id]);
  const label: Record<ActionRole, string> = { MAFIA: 'Mafia', DOCTOR: 'Doctor', DETECTIVE: 'Detective' };
  if (!me || me.role !== role) throw forbidden(`Only the ${label[role]} can do this.`);
  if (me.status !== 'ALIVE') throw forbidden('You have been eliminated and cannot take actions.');
  if (g.current_phase !== 'NIGHT' || !actionWindow(role).includes(g.current_instruction_index)) {
    throw conflict('NOT_YOUR_TURN', 'It is not your turn. Keep your eyes closed until God calls you.');
  }
  const night = (await loadNight(conn, g.id, g.current_night))!;
  const players = await loadPlayers(conn, g.id);
  return { g, me, night, players };
}

export async function mafiaVote(player: MPlayerRow, targetId: number, ip: string | null) {
  const out = await withTransaction(async (conn) => {
    const { g, me, night, players } = await actionContext(conn, player, 'MAFIA');
    if (night.mafia_status !== 'OPEN') throw conflict('ACTION_LOCKED', 'The Mafia decision for tonight is already locked.');
    const target = players.find((p) => p.id === targetId);
    const chk = validateMafiaTarget(lite(me), target && lite(target));
    if (!chk.ok) throw badRequest(chk.code, chk.message);
    await execute(conn, `INSERT INTO mafia_actions (game_id, night_number, actor_player_id, action_type, target_player_id, status) VALUES (?, ?, ?, 'MAFIA_VOTE', ?, 'SUBMITTED')
                         ON DUPLICATE KEY UPDATE target_player_id = VALUES(target_player_id), status = 'SUBMITTED'`, [g.id, g.current_night, me.id, targetId]);
    await logEvent(conn, { gameId: g.id, type: 'MAFIA_VOTE', actor: 'PLAYER', actorId: me.id, night: g.current_night, details: { targetId }, ip });
    const s = summarise(g, players, night, await loadActions(conn, g.id, g.current_night));
    return { gameId: g.id, decision: s.MAFIA.decision };
  });
  mbus.toTeam(out.gameId, 'mafia:night-action-submitted', { role: 'MAFIA' });
  mbus.toGod(out.gameId, 'mafia:night-action-status', {});
  return { status: out.decision.status, needed: out.decision.needed, votes: out.decision.votes };
}

export async function doctorProtect(player: MPlayerRow, targetId: number, ip: string | null) {
  const gameId = await withTransaction(async (conn) => {
    const { g, me, night, players } = await actionContext(conn, player, 'DOCTOR');
    if (night.doctor_status !== 'OPEN') throw conflict('ACTION_LOCKED', 'Your choice for tonight is already locked.');
    const [last] = await query<{ target_player_id: number }>(conn,
      `SELECT target_player_id FROM mafia_actions WHERE game_id = ? AND night_number = ? AND actor_player_id = ? AND action_type = 'DOCTOR_PROTECT' AND status <> 'VOID'`, [g.id, g.current_night - 1, me.id]);
    const target = players.find((p) => p.id === targetId);
    const chk = validateDoctorTarget(lite(me), target && lite(target), { selfSave: !!g.doctor_self_save_enabled, consecutive: !!g.doctor_consecutive_protection_enabled, lastProtectedId: last?.target_player_id ?? null });
    if (!chk.ok) throw badRequest(chk.code, chk.message);
    await execute(conn, `INSERT INTO mafia_actions (game_id, night_number, actor_player_id, action_type, target_player_id, status) VALUES (?, ?, ?, 'DOCTOR_PROTECT', ?, 'SUBMITTED')
                         ON DUPLICATE KEY UPDATE target_player_id = VALUES(target_player_id), status = 'SUBMITTED'`, [g.id, g.current_night, me.id, targetId]);
    await logEvent(conn, { gameId: g.id, type: 'DOCTOR_PROTECT', actor: 'PLAYER', actorId: me.id, night: g.current_night, details: { targetId }, ip });
    return g.id;
  });
  mbus.toPlayer(player.id, 'mafia:night-action-submitted', { role: 'DOCTOR' });
  mbus.toGod(gameId, 'mafia:night-action-status', {});
  return { ok: true };
}

export async function detectiveInvestigate(player: MPlayerRow, targetId: number, ip: string | null) {
  const out = await withTransaction(async (conn) => {
    const { g, me, night, players } = await actionContext(conn, player, 'DETECTIVE');
    if (night.detective_status !== 'OPEN') throw conflict('ACTION_LOCKED', 'Your investigation for tonight is already locked.');
    const [done] = await query(conn, 'SELECT id FROM mafia_investigations WHERE game_id = ? AND night_number = ? AND detective_player_id = ?', [g.id, g.current_night, me.id]);
    if (done) throw conflict('ALREADY_INVESTIGATED', 'You have already investigated someone tonight.');
    const target = players.find((p) => p.id === targetId);
    const chk = validateDetectiveTarget(lite(me), target && lite(target));
    if (!chk.ok) throw badRequest(chk.code, chk.message);
    const result = investigate(lite(target!));
    await execute(conn, 'INSERT INTO mafia_investigations (game_id, detective_player_id, target_player_id, result, night_number) VALUES (?, ?, ?, ?, ?)', [g.id, me.id, targetId, result, g.current_night]);
    await execute(conn, `INSERT INTO mafia_actions (game_id, night_number, actor_player_id, action_type, target_player_id, status) VALUES (?, ?, ?, 'DETECTIVE_INVESTIGATE', ?, 'SUBMITTED')
                         ON DUPLICATE KEY UPDATE target_player_id = VALUES(target_player_id), status = 'SUBMITTED'`, [g.id, g.current_night, me.id, targetId]);
    await logEvent(conn, { gameId: g.id, type: 'DETECTIVE_INVESTIGATE', actor: 'PLAYER', actorId: me.id, night: g.current_night, details: { targetId, result }, ip });
    return { gameId: g.id, result, targetName: target!.display_name };
  });
  mbus.toPlayer(player.id, 'mafia:night-action-submitted', { role: 'DETECTIVE' });
  mbus.toGod(out.gameId, 'mafia:night-action-status', {});
  return { result: out.result, targetName: out.targetName };
}

export async function sendMafiaChat(player: MPlayerRow, body: string) {
  assertPhoneActionsAllowed();
  const text = body.trim();
  if (!text) throw badRequest('EMPTY', 'Type a message first.');
  const gameId = await withTransaction(async (conn) => {
    const g = await loadGame(conn, player.game_id, true);
    requireRunning(g);
    if (!g.mafia_chat_enabled) throw forbidden('Mafia chat is turned off for this game.');
    const [me] = await query<MPlayerRow>(conn, 'SELECT * FROM mafia_players WHERE id = ?', [player.id]);
    if (!me || me.role !== 'MAFIA' || me.status !== 'ALIVE') throw forbidden('Only living Mafia members can use this chat.');
    await execute(conn, 'INSERT INTO mafia_chat_messages (game_id, night_number, player_id, body) VALUES (?, ?, ?, ?)', [g.id, g.current_night, me.id, text.slice(0, 200)]);
    return g.id;
  });
  mbus.toTeam(gameId, 'mafia:team-chat', {});
  mbus.toGod(gameId, 'mafia:team-chat', {});
}

/* ------------------------------------------------------------------ day + voting */
export async function startDiscussion(gameId: number, adminId: number, ip: string | null) {
  const g = await withTransaction(async (conn) => {
    const g = await loadOwned(conn, gameId, adminId, true);
    requireRunning(g); requireNotPaused(g);
    if (g.current_phase !== 'DAY') throw conflict('INVALID_STATE', 'The discussion timer is used during the day.');
    await execute(conn, 'UPDATE mafia_games SET timer_ends_at = CURRENT_TIMESTAMP(3) + INTERVAL ? SECOND, narration_seq = narration_seq + 1 WHERE id = ?', [g.discussion_duration, gameId]);
    await logEvent(conn, { gameId, type: 'DISCUSSION_STARTED', actor: 'GOD', actorId: adminId, isPublic: true, day: g.current_day, details: { seconds: g.discussion_duration }, ip });
    return loadGame(conn, gameId);
  });
  mbus.toPublic(gameId, 'mafia:discussion-started', { endsAt: g.timer_ends_at });
}

async function openRound(conn: Db, g: MGameRow, round: number, candidates: number[] | null) {
  await execute(conn, `INSERT INTO mafia_voting_rounds (game_id, day_number, round_number, status, candidates, ends_at) VALUES (?, ?, ?, 'OPEN', ?, CURRENT_TIMESTAMP(3) + INTERVAL ? SECOND)`,
    [g.id, g.current_day, round, candidates ? JSON.stringify(candidates) : null, g.voting_duration]);
  await execute(conn, `UPDATE mafia_games SET current_phase = 'VOTING', timer_ends_at = NULL, narration_seq = narration_seq + 1, phase_started_at = CURRENT_TIMESTAMP(3) WHERE id = ?`, [g.id]);
}

export async function startVoting(gameId: number, adminId: number, ip: string | null) {
  await withTransaction(async (conn) => {
    const g = await loadOwned(conn, gameId, adminId, true);
    requireRunning(g); requireNotPaused(g);
    if (g.current_phase !== 'DAY') throw conflict('INVALID_STATE', 'Voting starts after the day discussion.');
    if (await currentRound(conn, gameId, g.current_day)) throw conflict('ALREADY_VOTED_TODAY', 'Voting for today has already started.');
    await openRound(conn, g, 1, null);
    await logEvent(conn, { gameId, type: 'VOTING_STARTED', actor: 'GOD', actorId: adminId, isPublic: true, day: g.current_day, details: { round: 1, seconds: g.voting_duration }, ip });
  });
  mbus.toPublic(gameId, 'mafia:voting-started', { round: 1 });
}

async function pendingTie(conn: Db, g: MGameRow) {
  const r = await currentRound(conn, g.id, g.current_day);
  const res = r ? parseJson<any>(r.result) : null;
  if (g.current_phase !== 'VOTE_RESULT' || !r || r.status !== 'REVEALED' || res?.applied?.type !== 'REVOTE') return null;
  return { r, res };
}

export async function startRevote(gameId: number, adminId: number, ip: string | null) {
  await withTransaction(async (conn) => {
    const g = await loadOwned(conn, gameId, adminId, true);
    requireRunning(g); requireNotPaused(g);
    const tie = await pendingTie(conn, g);
    if (!tie) throw conflict('NO_TIE', 'There is no tie waiting for a revote.');
    await openRound(conn, g, tie.r.round_number + 1, tie.res.applied.tied);
    await logEvent(conn, { gameId, type: 'REVOTE_STARTED', actor: 'GOD', actorId: adminId, isPublic: true, day: g.current_day, details: { round: tie.r.round_number + 1, tied: tie.res.applied.tied }, ip });
  });
  mbus.toPublic(gameId, 'mafia:revote-started', {});
}

export async function castVote(player: MPlayerRow, targetId: number, ip: string | null) {
  assertPhoneActionsAllowed();
  const out = await withTransaction(async (conn) => {
    const g = await loadGame(conn, player.game_id, true); // row lock: simultaneous votes are serialised
    requireRunning(g); requireNotPaused(g);
    if (g.current_phase !== 'VOTING') throw conflict('VOTING_CLOSED', 'Voting is not open right now.');
    const r = (await currentRound(conn, g.id, g.current_day))!;
    if (r.status !== 'OPEN') throw conflict('VOTING_CLOSED', 'Voting has closed.');
    const players = await loadPlayers(conn, g.id);
    const me = players.find((p) => p.id === player.id);
    const target = players.find((p) => p.id === targetId);
    const chk = validateVote(me && lite(me), target && lite(target), { candidates: r.candidates ? parseJson<number[]>(r.candidates) : null, selfVote: !!g.self_vote_enabled });
    if (!chk.ok) throw (chk.code === 'ELIMINATED' ? forbidden(chk.message) : badRequest(chk.code, chk.message));
    const [prev] = await query<{ id: number }>(conn, 'SELECT id FROM mafia_votes WHERE voting_round_id = ? AND voter_player_id = ?', [r.id, player.id]);
    if (prev && !g.vote_change_enabled) throw conflict('ALREADY_VOTED', 'You have already voted. Votes cannot be changed in this game.');
    await execute(conn, `INSERT INTO mafia_votes (game_id, voting_round_id, voter_player_id, target_player_id) VALUES (?, ?, ?, ?)
                         ON DUPLICATE KEY UPDATE target_player_id = VALUES(target_player_id)`, [g.id, r.id, player.id, targetId]);
    await logEvent(conn, { gameId: g.id, type: prev ? 'VOTE_CHANGED' : 'VOTE_CAST', actor: 'PLAYER', actorId: player.id, day: g.current_day, details: { round: r.round_number, targetId }, ip });
    const [{ n }] = await query<{ n: number }>(conn, `SELECT COUNT(*) AS n FROM mafia_votes v JOIN mafia_players p ON p.id = v.voter_player_id WHERE v.voting_round_id = ? AND p.status = 'ALIVE'`, [r.id]);
    return { gameId: g.id, voted: Number(n), eligible: players.filter((p) => p.status === 'ALIVE').length, changed: !!prev };
  });
  // Participation only — never who voted for whom.
  mbus.toPublic(out.gameId, 'mafia:vote-submitted', { voted: out.voted, eligible: out.eligible });
  return { ok: true, changed: out.changed };
}

export async function closeVoting(gameId: number, adminId: number, ip: string | null) {
  await withTransaction(async (conn) => {
    const g = await loadOwned(conn, gameId, adminId, true);
    requireRunning(g);
    if (g.current_phase !== 'VOTING') throw conflict('INVALID_STATE', 'Voting is not open.');
    const r = (await currentRound(conn, gameId, g.current_day))!;
    const players = await loadPlayers(conn, gameId);
    const living = players.filter((p) => p.status === 'ALIVE').map((p) => p.id);
    const candidates = r.candidates ? parseJson<number[]>(r.candidates).filter((id) => living.includes(id)) : living;
    const votes = (await votesFor(conn, r.id)).map((v) => ({ voterId: v.voter_player_id, targetId: v.target_player_id }));
    const tally = tallyVotes(votes, living, candidates);
    const decision = decideVote(tally, r.round_number, g.tie_rule);
    const breakdown = votes.filter((v) => living.includes(v.voterId) && candidates.includes(v.targetId));
    await execute(conn, `UPDATE mafia_voting_rounds SET status = 'CLOSED', closed_at = CURRENT_TIMESTAMP(3), result = ? WHERE id = ?`,
      [JSON.stringify({ counts: tally.counts, leaders: tally.leaders, totalVotes: tally.totalVotes, eligibleVoters: living.length, candidates, decision, breakdown }), r.id]);
    await execute(conn, `UPDATE mafia_games SET current_phase = 'VOTE_RESULT', narration_seq = narration_seq + 1 WHERE id = ?`, [gameId]);
    await logEvent(conn, { gameId, type: 'VOTING_CLOSED', actor: 'GOD', actorId: adminId, isPublic: true, day: g.current_day, details: { round: r.round_number, totalVotes: tally.totalVotes, eligible: living.length }, ip });
  });
  mbus.toPublic(gameId, 'mafia:voting-closed', {});
}

function voteAnnouncement(decision: any, name: string | null, role: Role | null, reveal: boolean) {
  if (decision.type === 'ELIMINATE') return `The village has voted. ${name} has been eliminated.${reveal && role ? ` They were ${roleArticle(role)}.` : ''}`;
  if (decision.type === 'REVOTE') return 'It is a tie! There will be a revote between the tied players.';
  if (decision.reason === 'HOST_RECORDED') return 'The village decided nobody is eliminated today.';
  if (decision.reason === 'NO_VOTES') return 'No votes were cast. Nobody is eliminated today.';
  if (decision.reason === 'TIE') return 'The vote is tied. Nobody is eliminated today.';
  return 'The vote is still tied. Nobody is eliminated today.';
}

/** In-person (no phone voting): host records who the village eliminated, then night can begin. */
export async function recordInPersonDayVote(gameId: number, adminId: number, body: { playerId?: number | null }, ip: string | null) {
  if (MAFIA_PHONE_ACTIONS) throw conflict('PHONE_MODE', 'Start phone voting instead — this game uses phone actions.');
  const out = await withTransaction(async (conn) => {
    const g = await loadOwned(conn, gameId, adminId, true);
    requireRunning(g); requireNotPaused(g);
    if (g.current_phase !== 'DAY') throw conflict('INVALID_STATE', 'Record the village vote during the day.');
    if (await currentRound(conn, gameId, g.current_day)) throw conflict('ALREADY_VOTED_TODAY', 'Today’s village vote is already recorded.');
    const players = await loadPlayers(conn, gameId);
    const living = players.filter((p) => p.status === 'ALIVE').map((p) => p.id);
    const decision = body.playerId == null
      ? { type: 'NO_ELIMINATION' as const, reason: 'HOST_RECORDED' }
      : (() => {
          if (!living.includes(body.playerId)) throw badRequest('BAD_TARGET', 'Choose someone who is still alive.');
          return { type: 'ELIMINATE' as const, playerId: body.playerId };
        })();
    await execute(conn, `INSERT INTO mafia_voting_rounds (game_id, day_number, round_number, status, candidates, result, closed_at)
                         VALUES (?, ?, 1, 'CLOSED', NULL, ?, CURRENT_TIMESTAMP(3))`,
      [gameId, g.current_day, JSON.stringify({ decision, counts: {}, offline: true })]);
    await execute(conn, `UPDATE mafia_games SET current_phase = 'VOTE_RESULT', narration_seq = narration_seq + 1 WHERE id = ?`, [gameId]);
    const r = await currentRound(conn, gameId, g.current_day);
    if (!r) throw conflict('INVALID_STATE', 'Could not open today’s vote record.');
    const applied = await applyVoteDecision(conn, g, r, decision, null, ip);
    return { ...applied, players: await loadPlayers(conn, gameId) };
  });
  broadcastVoteOutcome(gameId, out);
  return { announcement: out.announcement, ended: out.ended };
}

async function applyVoteDecision(conn: Db, g: MGameRow, r: MRoundRow, decision: any, override: Record<string, unknown> | null, ip: string | null) {
  const players = await loadPlayers(conn, g.id);
  let eliminated: MPlayerRow | null = null;
  if (decision.type === 'ELIMINATE') {
    eliminated = players.find((p) => p.id === decision.playerId) ?? null;
    if (!eliminated || eliminated.status !== 'ALIVE') throw conflict('BAD_TARGET', 'That player cannot be eliminated.');
    await eliminate(conn, g, eliminated, 'VOTE');
  }
  const announcement = voteAnnouncement(decision, eliminated?.display_name ?? null, eliminated?.role ?? null, !!g.role_reveal_enabled);
  const res = { ...parseJson<any>(r.result), applied: decision, announcement, ...(override ? { override } : {}) };
  await execute(conn, `UPDATE mafia_voting_rounds SET status = 'REVEALED', revealed_at = COALESCE(revealed_at, CURRENT_TIMESTAMP(3)), eliminated_player_id = ?, result = ? WHERE id = ?`,
    [eliminated?.id ?? null, JSON.stringify(res), r.id]);
  await execute(conn, 'UPDATE mafia_games SET last_announcement = ?, narration_seq = narration_seq + 1 WHERE id = ?', [announcement, g.id]);
  const type = decision.type === 'REVOTE' ? 'VOTE_TIE' : decision.type === 'ELIMINATE' ? 'VOTE_ELIMINATION' : 'VOTE_NO_ELIMINATION';
  await logEvent(conn, { gameId: g.id, type: override ? `OVERRIDE_${type}` : type, actor: override ? 'GOD' : 'SYSTEM', actorId: override ? (override.by as number) : null,
    isPublic: true, override: !!override, day: g.current_day, details: { round: r.round_number, announcement, counts: res.counts, ...(override ? { override } : {}) }, ip });
  const ended = eliminated ? await checkAndEnd(conn, g.id, ip) : null;
  return { eliminated, ended, announcement };
}

export async function revealVotes(gameId: number, adminId: number, ip: string | null) {
  const out = await withTransaction(async (conn) => {
    const g = await loadOwned(conn, gameId, adminId, true);
    requireRunning(g);
    const r = await currentRound(conn, gameId, g.current_day);
    if (g.current_phase !== 'VOTE_RESULT' || !r || r.status !== 'CLOSED') throw conflict('INVALID_STATE', 'Close the voting first.');
    const applied = await applyVoteDecision(conn, g, r, parseJson<any>(r.result).decision, null, ip);
    return { ...applied, players: await loadPlayers(conn, gameId) };
  });
  broadcastVoteOutcome(gameId, out);
  return { announcement: out.announcement, ended: out.ended };
}

function broadcastVoteOutcome(gameId: number, out: { announcement: string; eliminated: MPlayerRow | null; ended: Team | null; players: MPlayerRow[] }) {
  mbus.toPublic(gameId, 'mafia:voting-results', { announcement: out.announcement });
  if (out.eliminated) { mbus.toPublic(gameId, 'mafia:player-eliminated', { cause: 'VOTE' }); syncTeamRoom(gameId, out.players); }
  if (out.ended) mbus.toPublic(gameId, 'mafia:game-ended', { winningTeam: out.ended });
}

/** Exceptional tie handling by God (audited): eliminate one of the tied players, or nobody. */
export async function tieOverride(gameId: number, adminId: number, body: { mode: 'ELIMINATE' | 'NO_ELIMINATION'; playerId?: number; reason: string }, ip: string | null) {
  if (!body.reason?.trim()) throw badRequest('REASON_REQUIRED', 'Please give a reason for the override.');
  const out = await withTransaction(async (conn) => {
    const g = await loadOwned(conn, gameId, adminId, true);
    requireRunning(g);
    const tie = await pendingTie(conn, g);
    if (!tie) throw conflict('NO_TIE', 'The tie override is only available while a tie is waiting for a revote.');
    if (body.mode === 'ELIMINATE' && !tie.res.applied.tied.includes(body.playerId)) throw badRequest('NOT_TIED', 'Choose one of the tied players.');
    const decision = body.mode === 'ELIMINATE' ? { type: 'ELIMINATE', playerId: body.playerId } : { type: 'NO_ELIMINATION', reason: 'TIE' };
    const applied = await applyVoteDecision(conn, g, tie.r, decision, { by: adminId, mode: body.mode, playerId: body.playerId ?? null, reason: body.reason }, ip);
    return { ...applied, players: await loadPlayers(conn, gameId) };
  });
  broadcastVoteOutcome(gameId, out);
  return { announcement: out.announcement, ended: out.ended };
}

/* ------------------------------------------------------------------ God management */
export async function manualEliminate(gameId: number, adminId: number, playerId: number, reason: string, ip: string | null) {
  if (!reason?.trim()) throw badRequest('REASON_REQUIRED', 'Please give a reason.');
  const out = await withTransaction(async (conn) => {
    const g = await loadOwned(conn, gameId, adminId, true);
    requireRunning(g);
    const [p] = await query<MPlayerRow>(conn, 'SELECT * FROM mafia_players WHERE id = ? AND game_id = ? FOR UPDATE', [playerId, gameId]);
    if (!p) throw notFound('Player not found');
    await eliminate(conn, g, p, 'HOST');
    await logEvent(conn, { gameId, type: 'OVERRIDE_MANUAL_ELIMINATION', actor: 'GOD', actorId: adminId, override: true, isPublic: true, night: g.current_night, day: g.current_day, details: { playerId, name: p.display_name, reason }, ip });
    const ended = await checkAndEnd(conn, gameId, ip);
    return { ended, players: await loadPlayers(conn, gameId) };
  });
  mbus.toPublic(gameId, 'mafia:player-eliminated', { cause: 'HOST' });
  syncTeamRoom(gameId, out.players);
  if (out.ended) mbus.toPublic(gameId, 'mafia:game-ended', { winningTeam: out.ended });
  return { ended: out.ended };
}

export async function restorePlayer(gameId: number, adminId: number, playerId: number, reason: string, ip: string | null) {
  if (!reason?.trim()) throw badRequest('REASON_REQUIRED', 'Please give a reason.');
  const out = await withTransaction(async (conn) => {
    const g = await loadOwned(conn, gameId, adminId, true);
    requireRunning(g);
    const [p] = await query<MPlayerRow>(conn, 'SELECT * FROM mafia_players WHERE id = ? AND game_id = ? FOR UPDATE', [playerId, gameId]);
    if (!p) throw notFound('Player not found');
    if (p.status !== 'ELIMINATED') throw conflict('NOT_ELIMINATED', `${p.display_name} is not eliminated.`);
    await execute(conn, `UPDATE mafia_players SET status = 'ALIVE', eliminated_cause = NULL, eliminated_day = NULL, eliminated_at = NULL WHERE id = ?`, [playerId]);
    await logEvent(conn, { gameId, type: 'OVERRIDE_RESTORE_PLAYER', actor: 'GOD', actorId: adminId, override: true, isPublic: true, night: g.current_night, day: g.current_day, details: { playerId, name: p.display_name, reason }, ip });
    const ended = await checkAndEnd(conn, gameId, ip);
    return { ended, players: await loadPlayers(conn, gameId) };
  });
  mbus.toPublic(gameId, 'mafia:game-updated', { reason: 'restored' });
  syncTeamRoom(gameId, out.players);
  if (out.ended) mbus.toPublic(gameId, 'mafia:game-ended', { winningTeam: out.ended });
  return { ended: out.ended };
}

export async function setTvNarration(gameId: number, adminId: number, show: boolean, ip: string | null) {
  await withTransaction(async (conn) => {
    await loadOwned(conn, gameId, adminId, true);
    await execute(conn, 'UPDATE mafia_games SET tv_show_narration = ? WHERE id = ?', [show ? 1 : 0, gameId]);
    await logEvent(conn, { gameId, type: 'TV_NARRATION_TOGGLED', actor: 'GOD', actorId: adminId, details: { show }, ip });
  });
  mbus.toPublic(gameId, 'mafia:game-updated', { reason: 'tv' });
}

export async function endByHost(gameId: number, adminId: number, reason: string, ip: string | null) {
  await withTransaction(async (conn) => {
    const g = await loadOwned(conn, gameId, adminId, true);
    if (g.status === 'ENDED') throw conflict('GAME_OVER', 'This game has already ended.');
    await endGame(conn, gameId, 'NONE', adminId, reason || 'Ended by God', ip);
  });
  mbus.toPublic(gameId, 'mafia:game-ended', { winningTeam: 'NONE' });
}

export async function revealAllRoles(gameId: number, adminId: number, ip: string | null) {
  await withTransaction(async (conn) => {
    const g = await loadOwned(conn, gameId, adminId, true);
    if (g.status !== 'ENDED') throw conflict('INVALID_STATE', 'Roles can be revealed to everyone only after the game has ended.');
    await execute(conn, 'UPDATE mafia_games SET roles_revealed = 1 WHERE id = ?', [gameId]);
    await logEvent(conn, { gameId, type: 'ROLES_REVEALED', actor: 'GOD', actorId: adminId, isPublic: true, ip });
  });
  mbus.toPublic(gameId, 'mafia:roles-revealed', {});
}

/** Keep the roster; wipe nights/votes/roles and reopen the lobby. */
export async function playAgain(gameId: number, adminId: number, ip: string | null) {
  await withTransaction(async (conn) => {
    const g = await loadOwned(conn, gameId, adminId, true);
    if (g.status !== 'ENDED') throw conflict('NOT_ENDED', 'Finish the game before playing again.');
    const players = await query<MPlayerRow>(conn, 'SELECT * FROM mafia_players WHERE game_id = ?', [gameId]);
    if (players.length < 6) throw conflict('NEED_PLAYERS', 'Need at least 6 players to play again.');
    await execute(conn, 'DELETE FROM mafia_votes WHERE game_id = ?', [gameId]);
    await execute(conn, 'DELETE FROM mafia_voting_rounds WHERE game_id = ?', [gameId]);
    await execute(conn, 'DELETE FROM mafia_investigations WHERE game_id = ?', [gameId]);
    await execute(conn, 'DELETE FROM mafia_actions WHERE game_id = ?', [gameId]);
    await execute(conn, 'DELETE FROM mafia_chat_messages WHERE game_id = ?', [gameId]);
    await execute(conn, 'DELETE FROM mafia_night_sequences WHERE game_id = ?', [gameId]);
    await execute(conn, 'DELETE FROM mafia_nights WHERE game_id = ?', [gameId]);
    await execute(conn, 'DELETE FROM mafia_winners WHERE game_id = ?', [gameId]);
    await execute(conn, 'DELETE FROM mafia_game_events WHERE game_id = ?', [gameId]);
    await execute(conn,
      `UPDATE mafia_players SET role = NULL, status = 'ALIVE', role_seen_at = NULL, role_publicly_revealed = 0,
         eliminated_cause = NULL, eliminated_day = NULL, eliminated_at = NULL WHERE game_id = ?`,
      [gameId]);
    await execute(conn,
      `UPDATE mafia_games SET status = 'LOBBY', current_phase = 'LOBBY', joining_open = 1,
         current_day = 0, current_night = 0, current_instruction_index = 0, narration_seq = narration_seq + 1,
         is_paused = 0, paused_at = NULL, phase_started_at = NULL, timer_ends_at = NULL,
         roles_revealed = 0, winning_team = NULL, last_announcement = NULL,
         started_at = NULL, completed_at = NULL
       WHERE id = ?`,
      [gameId]);
    await logEvent(conn, { gameId, type: 'GAME_PLAY_AGAIN', actor: 'GOD', actorId: adminId, isPublic: true, details: { players: players.length }, ip });
  });
  mbus.toPublic(gameId, 'mafia:game-updated', { reason: 'play-again' });
}
