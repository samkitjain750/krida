/**
 * Per-viewer state projections. These are the ONLY shapes that leave the server:
 *  godView  – everything (God is the host/narrator),
 *  playerView – own role (+ living Mafia teammates), own private results, public info,
 *  tvView   – public information only (no roles until revealed, no targets, no votes before reveal).
 */
import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';
import { getPool, query } from '../db/pool.js';
import { decrypt } from '../lib/crypto.js';
import { csvDocument, csvFilename, csvRow, pdfFilename, xlsxFilename } from '../lib/csv.js';
import { formatWhen } from '../lib/datetime.js';
import {
  DISCUSSION_NARRATION, MAFIA_PHONE_ACTIONS, NIGHT_STEPS, VOTING_NARRATION, actionWindow, activePlan, distribution, progressOf, rosterForPlayer, rosterForPublic, scriptStep,
  type ActionRole, type AliveRoles, type Role,
} from './engine.js';
import { aliveRoles, publicRoleCounts, configOf, currentRound, gameIdByToken, loadActions, loadGame, loadNight, loadOwned, loadPlayers, parseJson, toRoster, votesFor, type MGameRow, type MPlayerRow, type MRoundRow } from './store.js';
import { summarise } from './service.js';
import { mpresence } from './realtime.js';
import { godStory } from './story.js';

const base = (u: string) => u.replace(/\/$/, '');
export function mafiaJoinUrl(baseUrl: string, code: string, pin?: string | null) {
  const q = new URLSearchParams({ game: code });
  if (pin && /^\d{6}$/.test(pin)) q.set('pin', pin);
  return `${base(baseUrl)}/mafia/join?${q.toString()}`;
}

/** The narration God reads right now (also used by the TV when narration is visible). */
function narrationOf(g: MGameRow, lastAnnouncement: string | null, counts: AliveRoles) {
  if (g.current_phase === 'NIGHT') {
    const s = scriptStep(NIGHT_STEPS[g.current_instruction_index], counts);
    return { title: s.title, text: s.key === 'ANNOUNCE' ? (lastAnnouncement ?? '') : s.narration, phaseLabel: s.phase };
  }
  if (g.current_phase === 'DAY') return { title: `Day ${g.current_day} – discussion`, text: DISCUSSION_NARRATION, phaseLabel: 'Day discussion' };
  if (g.current_phase === 'VOTING') return { title: `Day ${g.current_day} – voting`, text: VOTING_NARRATION, phaseLabel: 'Voting' };
  if (g.current_phase === 'VOTE_RESULT') return { title: 'Voting result', text: lastAnnouncement ?? 'Voting has closed. God will reveal the result.', phaseLabel: 'Voting result' };
  if (g.current_phase === 'ROLES') return { title: 'Your secret roles', text: 'Look at your phone privately to see your secret role. Do not show anyone!', phaseLabel: 'Role reveal' };
  if (g.current_phase === 'ENDED') return { title: 'Game over', text: lastAnnouncement ?? '', phaseLabel: 'Game over' };
  return { title: 'Waiting for players', text: 'Scan the QR code and join the game.', phaseLabel: 'Lobby' };
}

/**
 * Milliseconds left on a timer, computed on the server so phones never depend on their own clock or zone.
 * While paused the clock is frozen at the moment of pausing. Never more than the configured length, never < 0.
 */
export function remainingMs(endsAt: Date | string | null, g: { is_paused: number; paused_at?: Date | string | null }, maxSeconds: number, now = Date.now()) {
  if (!endsAt) return null;
  const ref = g.is_paused && g.paused_at ? new Date(g.paused_at).getTime() : now;
  return Math.max(0, Math.min(maxSeconds * 1000, new Date(endsAt).getTime() - ref));
}

function gameInfo(g: MGameRow, players: MPlayerRow[]) {
  const alive = players.filter((p) => p.status === 'ALIVE').length;
  return {
    id: g.id, code: g.code, title: g.title, status: g.status, phase: g.current_phase, night: g.current_night, day: g.current_day,
    instructionIndex: g.current_instruction_index, narrationSeq: g.narration_seq, paused: !!g.is_paused,
    timerEndsAt: g.timer_ends_at, timerRemainingMs: remainingMs(g.timer_ends_at, g, g.discussion_duration), timerTotalMs: g.discussion_duration * 1000,
    winningTeam: g.winning_team, rolesRevealed: !!g.roles_revealed,
    aliveCount: alive, eliminatedCount: players.length - alive, joinedCount: players.length, startedAt: g.started_at, completedAt: g.completed_at,
    phoneActions: MAFIA_PHONE_ACTIONS,
  };
}

async function roundView(r: MRoundRow | null, players: MPlayerRow[], opts: { god: boolean; g?: MGameRow }) {
  if (!r) return null;
  const votes = await votesFor(getPool(), r.id);
  const alive = players.filter((p) => p.status === 'ALIVE');
  const living = new Set(alive.map((p) => p.id));
  const res = r.result ? parseJson<any>(r.result) : null;
  const nameOf = (id: number) => players.find((p) => p.id === id)?.display_name ?? '?';
  const candidates = r.candidates ? parseJson<number[]>(r.candidates) : alive.map((p) => p.id);
  const revealed = r.status === 'REVEALED';
  return {
    id: r.id, day: r.day_number, round: r.round_number, status: r.status, endsAt: r.ends_at,
    remainingMs: r.status === 'OPEN' && opts.g ? remainingMs(r.ends_at, opts.g, opts.g.voting_duration) : null, totalMs: opts.g ? opts.g.voting_duration * 1000 : null,
    candidates: candidates.map((id) => ({ id, name: nameOf(id) })), isRevote: !!r.candidates,
    votedCount: votes.filter((v) => living.has(v.voter_player_id)).length, eligibleCount: alive.length,
    // God sees counts once voting is closed; everyone sees them only after the reveal.
    results: res && (revealed || opts.god) ? {
      counts: Object.entries((res.counts ?? {}) as Record<string, number>).map(([id, n]) => ({ id: Number(id), name: nameOf(Number(id)), votes: n })).sort((a, b) => b.votes - a.votes),
      totalVotes: res.totalVotes ?? 0, decision: res.applied ?? res.decision, announcement: res.announcement ?? null, override: res.override ?? null,
      // Who voted for whom: God only, and only after the reveal (absent for in-person host-recorded votes).
      breakdown: opts.god && revealed && Array.isArray(res.breakdown)
        ? (res.breakdown as any[]).map((b) => ({ voter: nameOf(b.voterId), target: nameOf(b.targetId) }))
        : undefined,
    } : null,
    voterIds: opts.god ? votes.filter((v) => living.has(v.voter_player_id)).map((v) => v.voter_player_id) : undefined,
  };
}

export async function godView(gameId: number, adminId: number, baseUrl: string) {
  const db = getPool();
  const g = await loadOwned(db, gameId, adminId);
  const players = await loadPlayers(db, gameId);
  const night = g.current_night ? await loadNight(db, gameId, g.current_night) : null;
  const actions = g.current_night ? await loadActions(db, gameId, g.current_night) : [];
  const summary = summarise(g, players, night, actions);
  const alive = aliveRoles(players);
  const round = g.current_day ? await currentRound(db, gameId, g.current_day) : null;
  const rv = await roundView(round, players, { god: true, g });
  const voted = new Set(rv?.voterIds ?? []);
  const nameOf = (id: number | null) => (id ? players.find((p) => p.id === id)?.display_name ?? null : null);
  const [investigations, chat, prevProtect] = await Promise.all([
    query<any>(db, 'SELECT night_number, detective_player_id, target_player_id, result FROM mafia_investigations WHERE game_id = ? ORDER BY id', [gameId]),
    g.mafia_chat_enabled ? query<any>(db, 'SELECT id, night_number, player_id, body, created_at FROM mafia_chat_messages WHERE game_id = ? ORDER BY id DESC LIMIT 50', [gameId]) : Promise.resolve([]),
    g.current_night > 1 ? query<any>(db, `SELECT actor_player_id, target_player_id FROM mafia_actions WHERE game_id = ? AND night_number = ? AND action_type = 'DOCTOR_PROTECT' AND status <> 'VOID'`, [gameId, g.current_night - 1]) : Promise.resolve([]),
  ]);
  // God-only per-player details: what each one did tonight / in the current vote.
  const ballots = round ? await votesFor(db, round.id) : [];
  const ROLE_ACTION: Record<string, string> = { MAFIA: 'MAFIA_VOTE', DOCTOR: 'DOCTOR_PROTECT', DETECTIVE: 'DETECTIVE_INVESTIGATE' };
  const tonightInv = investigations.filter((i: any) => i.night_number === g.current_night);
  const nightDetailOf = (p: MPlayerRow): string | null => {
    if (!g.current_night || !p.role || p.role === 'CITIZEN') return null;
    const a = actions.find((x) => x.actor_player_id === p.id && x.action_type === ROLE_ACTION[p.role!] && x.status !== 'VOID');
    if (!a) return null;
    if (p.role === 'MAFIA') return `chose ${nameOf(a.target_player_id)}`;
    if (p.role === 'DOCTOR') return `protected ${nameOf(a.target_player_id)}`;
    const inv = tonightInv.find((i: any) => i.detective_player_id === p.id);
    return `checked ${nameOf(a.target_player_id)}${inv ? ` → ${inv.result === 'MAFIA' ? 'Mafia' : 'Not Mafia'}` : ''}`;
  };
  const voteDetailOf = (p: MPlayerRow): string | null => {
    const b = ballots.find((x) => x.voter_player_id === p.id);
    return b ? `voted ${nameOf(b.target_player_id)}` : null;
  };
  const actionOf = (p: MPlayerRow): string | null => {
    if (g.current_phase !== 'NIGHT' || p.status !== 'ALIVE' || !p.role || p.role === 'CITIZEN') return null;
    const type = p.role === 'MAFIA' ? 'MAFIA_VOTE' : p.role === 'DOCTOR' ? 'DOCTOR_PROTECT' : 'DETECTIVE_INVESTIGATE';
    return actions.some((a) => a.actor_player_id === p.id && a.action_type === type) ? 'Submitted' : 'Waiting';
  };
  const step = NIGHT_STEPS[g.current_instruction_index];
  let pin: string | null = null;
  try { if (g.status !== 'ENDED') pin = decrypt(g.pin_encrypted); } catch { pin = null; }
  return {
    game: {
      ...gameInfo(g, players), code: g.code, displayToken: g.display_token, joiningOpen: !!g.joining_open,
      tvShowNarration: !!g.tv_show_narration, createdAt: g.created_at, archivedAt: g.archived_at,
      role: g.created_by === adminId ? 'owner' as const : 'cohost' as const,
    },
    cohosts: await query<{ id: number; email: string; display_name: string }>(db,
      `SELECT a.id, a.email, a.display_name FROM mafia_game_cohosts c JOIN admins a ON a.id = c.admin_id WHERE c.game_id = ? ORDER BY c.created_at`, [gameId])
      .then((rows) => rows.map((r) => ({ id: r.id, email: r.email, name: r.display_name }))),
    config: configOf(g),
    distribution: distribution(configOf(g)),
    pin,
    joinUrl: mafiaJoinUrl(baseUrl, g.code, pin),
    tvUrl: `${base(baseUrl)}/mafia/tv?t=${g.display_token}`,
    serverNow: new Date(),
    narration: narrationOf(g, g.last_announcement, alive),
    step: g.current_phase === 'NIGHT' ? { ...scriptStep(step, alive), progress: progressOf(step.index, alive), resolved: !!night?.resolved_at } : null,
    plan: g.current_phase === 'NIGHT' ? activePlan(alive).map((s) => ({ index: s.index, key: s.key, title: scriptStep(s, alive).title, skipped: s.skipped, done: s.index < g.current_instruction_index })) : [],
    actions: g.current_night ? {
      MAFIA: { status: summary.MAFIA.status, votes: summary.MAFIA.decision.votes, needed: summary.MAFIA.decision.needed, livingMafia: summary.MAFIA.decision.livingMafia,
        leadingId: summary.MAFIA.decision.leadingId, leadingName: nameOf(summary.MAFIA.decision.leadingId), targetName: nameOf(summary.MAFIA.targetId),
        picks: actions.filter((a) => a.action_type === 'MAFIA_VOTE').map((a) => ({ voter: nameOf(a.actor_player_id), target: nameOf(a.target_player_id) })),
        // Every living Mafia member and their pick (null = not chosen yet).
        members: players.filter((p) => p.role === 'MAFIA' && p.status === 'ALIVE').map((p) => ({ name: p.display_name, pick: nameOf(actions.find((a) => a.action_type === 'MAFIA_VOTE' && a.actor_player_id === p.id)?.target_player_id ?? null) })),
        decided: night?.mafia_status === 'LOCKED' ? nameOf(night.mafia_target_id) : null, mafiaStatus: night?.mafia_status ?? null },
      DOCTOR: { ...summary.DOCTOR, targets: actions.filter((a) => a.action_type === 'DOCTOR_PROTECT').map((a) => ({ doctor: nameOf(a.actor_player_id), target: nameOf(a.target_player_id) })) },
      DETECTIVE: { ...summary.DETECTIVE, results: investigations.filter((i) => i.night_number === g.current_night).map((i) => ({ detective: nameOf(i.detective_player_id), target: nameOf(i.target_player_id), result: i.result })) },
    } : null,
    night: night ? { number: night.night_number, outcome: night.outcome, victim: nameOf(night.victim_id), announcement: night.announcement, resolved: !!night.resolved_at } : null,
    lastAnnouncement: g.last_announcement,
    // God-only: every ballot of the current round, live while voting is open.
    voting: rv ? { ...rv, ballots: ballots.map((b) => ({ voter: nameOf(b.voter_player_id), target: nameOf(b.target_player_id) })) } : null,
    players: players.map((p) => ({
      id: p.id, name: p.display_name, role: p.role, alive: p.status === 'ALIVE', online: mpresence.isOnline(p.id), roleSeen: !!p.role_seen_at,
      eliminatedCause: p.eliminated_cause, eliminatedDay: p.eliminated_day, revealed: !!p.role_publicly_revealed, linkedBingo: !!p.bingo_player_id, practice: !!p.is_practice,
      voted: g.current_phase === 'VOTING' ? voted.has(p.id) : null, nightAction: actionOf(p),
      protectedLastNight: prevProtect.some((x: any) => x.target_player_id === p.id),
      nightDetail: nightDetailOf(p), voteDetail: voteDetailOf(p),
    })),
    investigations: investigations.map((i) => ({ night: i.night_number, detective: nameOf(i.detective_player_id), target: nameOf(i.target_player_id), result: i.result })),
    story: await godStory(db, gameId, players),
    chat: (chat as any[]).reverse().map((m) => ({ id: m.id, night: m.night_number, from: nameOf(m.player_id), body: m.body, at: m.created_at })),
  };
}

/**
 * Every role becomes public the moment the game is over (win or ended by God), on phones, TV and results.
 * Before that, only the viewer's own role, live Mafia teammates and roles revealed by elimination are sent.
 */
export function rolesArePublic(g: { status: string }) { return g.status === 'ENDED'; }

export async function playerView(me0: MPlayerRow) {
  const db = getPool();
  const g = await loadGame(db, me0.game_id);
  const players = await loadPlayers(db, g.id);
  const me = players.find((p) => p.id === me0.id)!;
  const allRevealed = rolesArePublic(g);
  const roster = rosterForPlayer(me.id, toRoster(players), { allRevealed });
  const alive = me.status === 'ALIVE';
  const step = g.current_phase === 'NIGHT' ? NIGHT_STEPS[g.current_instruction_index] : null;
  const myRole = me.role;
  const myTurn = MAFIA_PHONE_ACTIONS && !!(step && alive && myRole && myRole !== 'CITIZEN' && actionWindow(myRole as ActionRole).includes(step.index) && !g.is_paused);
  const night = g.current_night ? await loadNight(db, g.id, g.current_night) : null;

  let mafia: any = null, doctor: any = null, detective: any = null;
  if (alive && myRole === 'MAFIA' && g.status === 'IN_PROGRESS') {
    const actions = night ? await loadActions(db, g.id, g.current_night) : [];
    const s = summarise(g, players, night, actions);
    const nameOf = (id: number | null) => (id ? players.find((p) => p.id === id)?.display_name ?? null : null);
    const chat = g.mafia_chat_enabled
      ? await query<any>(db, 'SELECT m.id, m.player_id, m.body, m.created_at FROM mafia_chat_messages m WHERE m.game_id = ? ORDER BY m.id DESC LIMIT 40', [g.id]) : [];
    mafia = {
      teammates: players.filter((p) => p.role === 'MAFIA' && p.id !== me.id).map((p) => ({ id: p.id, name: p.display_name, alive: p.status === 'ALIVE' })),
      targets: players.filter((p) => p.status === 'ALIVE' && p.role !== 'MAFIA').map((p) => ({ id: p.id, name: p.display_name })),
      picks: actions.filter((a) => a.action_type === 'MAFIA_VOTE').map((a) => ({ voterId: a.actor_player_id, voter: nameOf(a.actor_player_id), targetId: a.target_player_id, target: nameOf(a.target_player_id) })),
      myPick: actions.find((a) => a.action_type === 'MAFIA_VOTE' && a.actor_player_id === me.id)?.target_player_id ?? null,
      status: s.MAFIA.status, needed: s.MAFIA.decision.needed, votes: s.MAFIA.decision.votes, rule: g.mafia_decision_rule,
      agreedName: nameOf(s.MAFIA.targetId), locked: night?.mafia_status !== 'OPEN',
      chatEnabled: !!g.mafia_chat_enabled,
      chat: (chat as any[]).reverse().map((m) => ({ id: m.id, from: nameOf(m.player_id), mine: m.player_id === me.id, body: m.body, at: m.created_at })),
    };
  }
  if (alive && myRole === 'DOCTOR' && g.status === 'IN_PROGRESS') {
    const [mine] = night ? await query<any>(db, `SELECT target_player_id FROM mafia_actions WHERE game_id = ? AND night_number = ? AND actor_player_id = ? AND action_type = 'DOCTOR_PROTECT' AND status <> 'VOID'`, [g.id, g.current_night, me.id]) : [];
    const [last] = g.current_night > 1 ? await query<any>(db, `SELECT target_player_id FROM mafia_actions WHERE game_id = ? AND night_number = ? AND actor_player_id = ? AND action_type = 'DOCTOR_PROTECT' AND status <> 'VOID'`, [g.id, g.current_night - 1, me.id]) : [];
    doctor = {
      targets: players.filter((p) => p.status === 'ALIVE').map((p) => {
        const isSelf = p.id === me.id, consecutive = !g.doctor_consecutive_protection_enabled && last?.target_player_id === p.id;
        const blocked = (isSelf && !g.doctor_self_save_enabled) ? 'You cannot save yourself in this game' : consecutive ? 'Protected last night' : null;
        return { id: p.id, name: p.display_name, isSelf, blocked };
      }),
      myTarget: mine?.target_player_id ?? null, locked: !!night && night.doctor_status !== 'OPEN',
    };
  }
  if (alive && myRole === 'DETECTIVE' && g.status === 'IN_PROGRESS') {
    const history = await query<any>(db, 'SELECT night_number, target_player_id, result FROM mafia_investigations WHERE game_id = ? AND detective_player_id = ? ORDER BY night_number', [g.id, me.id]);
    const nameOf = (id: number) => players.find((p) => p.id === id)?.display_name ?? '?';
    detective = {
      targets: players.filter((p) => p.status === 'ALIVE' && p.id !== me.id).map((p) => ({ id: p.id, name: p.display_name })),
      tonight: history.filter((h) => h.night_number === g.current_night).map((h) => ({ target: nameOf(h.target_player_id), result: h.result }))[0] ?? null,
      history: history.map((h) => ({ night: h.night_number, target: nameOf(h.target_player_id), result: h.result })),
      locked: !!night && night.detective_status !== 'OPEN',
    };
  }
  const round = g.current_day && (g.current_phase === 'VOTING' || g.current_phase === 'VOTE_RESULT' || g.current_phase === 'ENDED') ? await currentRound(db, g.id, g.current_day) : null;
  const rv = await roundView(round, players, { god: false, g });
  const [myVote] = round ? await query<any>(db, 'SELECT target_player_id FROM mafia_votes WHERE voting_round_id = ? AND voter_player_id = ?', [round.id, me.id]) : [];
  const n = narrationOf(g, g.last_announcement, publicRoleCounts(g, players));
  return {
    me: { id: me.id, name: me.display_name, role: me.role, alive, roleSeen: !!me.role_seen_at, eliminatedCause: me.eliminated_cause },
    game: { ...gameInfo(g, players), settings: { selfVote: !!g.self_vote_enabled, voteChange: !!g.vote_change_enabled, roleReveal: !!g.role_reveal_enabled } },
    serverNow: new Date(),
    narration: { title: n.title, text: n.text, phaseLabel: n.phaseLabel },
    step: step ? { index: step.index, key: step.key, awake: step.awake } : null,
    myTurn,
    roster: roster.map((r) => ({ id: r.id, name: r.name, alive: r.alive, role: r.role, isMe: r.isMe, isTeammate: r.isTeammate })),
    mafia, doctor, detective,
    voting: rv ? { ...rv, myVote: myVote?.target_player_id ?? null, canVote: alive && rv.status === 'OPEN' && !g.is_paused } : null,
    lastAnnouncement: g.last_announcement,
  };
}

export async function tvView(token: string, baseUrl: string) {
  const db = getPool();
  const g = await loadGame(db, await gameIdByToken(token));
  const players = await loadPlayers(db, g.id);
  const round = g.current_day && (g.current_phase === 'VOTING' || g.current_phase === 'VOTE_RESULT' || g.current_phase === 'ENDED') ? await currentRound(db, g.id, g.current_day) : null;
  const rv = await roundView(round, players, { god: false, g });
  const n = narrationOf(g, g.last_announcement, publicRoleCounts(g, players));
  const lobby = g.status === 'LOBBY' && !!g.joining_open;
  const step = g.current_phase === 'NIGHT' ? NIGHT_STEPS[g.current_instruction_index] : null;
  const pin = lobby ? decrypt(g.pin_encrypted) : null;
  return {
    game: { ...gameInfo(g, players), totalPlayers: g.total_players, showNarration: !!g.tv_show_narration },
    serverNow: new Date(),
    pin,
    joinUrl: lobby ? mafiaJoinUrl(baseUrl, g.code, pin) : null,
    // Phase label is always shown; the instruction text only when God allows it.
    narration: { phaseLabel: n.phaseLabel, title: g.tv_show_narration ? n.title : null, text: g.tv_show_narration ? n.text : null },
    nightAnnouncement: step?.key === 'ANNOUNCE' || g.current_phase !== 'NIGHT' ? g.last_announcement : null,
    roster: rosterForPublic(toRoster(players), { allRevealed: rolesArePublic(g) }),
    voting: rv ? { round: rv.round, status: rv.status, endsAt: rv.endsAt, remainingMs: rv.remainingMs, totalMs: rv.totalMs, isRevote: rv.isRevote, candidates: rv.candidates, votedCount: rv.votedCount, eligibleCount: rv.eligibleCount, results: rv.results } : null,
  };
}

/** God's complete history (all events, overrides flagged) or the public timeline. */
export async function history(gameId: number, opts: { god: boolean }) {
  const db = getPool();
  const rows = await query<any>(db, `SELECT id, event_type, actor_type, actor_id, is_override, is_public, night_number, day_number, event_details_json, created_at
                                       FROM mafia_game_events WHERE game_id = ? ${opts.god ? '' : 'AND is_public = 1'} ORDER BY id`, [gameId]);
  return rows.map((r) => {
    const d = r.event_details_json ? parseJson<any>(r.event_details_json) : null;
    return {
      id: r.id, type: r.event_type, actor: r.actor_type, override: !!r.is_override, night: r.night_number, day: r.day_number, at: r.created_at,
      details: opts.god ? d : d && { announcement: d.announcement, name: d.name, winningTeam: d.winningTeam, round: d.round },
    };
  });
}

/** Final results (after the game): winner, full roster with roles, public timeline. */
export async function results(gameId: number) {
  const db = getPool();
  const g = await loadGame(db, gameId);
  const players = await loadPlayers(db, gameId);
  const showRoles = rolesArePublic(g);
  return {
    title: g.title, status: g.status, winningTeam: g.winning_team, nights: g.current_night, days: g.current_day, completedAt: g.completed_at,
    players: players.map((p) => ({ name: p.display_name, alive: p.status === 'ALIVE', role: showRoles || p.role_publicly_revealed ? p.role : null, eliminatedCause: p.eliminated_cause, eliminatedDay: p.eliminated_day })),
    timeline: await history(gameId, { god: false }),
  };
}

const ROLE_LABEL: Record<Role, string> = { MAFIA: 'Mafia', DOCTOR: 'Doctor', DETECTIVE: 'Detective', CITIZEN: 'Citizen' };
const TEAM_LABEL: Record<string, string> = { MAFIA: 'Mafia', VILLAGE: 'Villagers', NONE: 'No winner' };
const STATUS_LABEL: Record<string, string> = { LOBBY: 'Lobby', IN_PROGRESS: 'In progress', ENDED: 'Ended', ALIVE: 'Alive', ELIMINATED: 'Eliminated' };
const CAUSE_LABEL: Record<string, string> = { NIGHT: 'Night kill', VOTE: 'Village vote', HOST: 'Host' };

function eliminatedWhen(p: MPlayerRow): string {
  if (!p.eliminated_cause || p.eliminated_day == null) return '';
  if (p.eliminated_cause === 'NIGHT') return `Night ${p.eliminated_day}`;
  return `Day ${p.eliminated_day}`;
}

async function resultsBundle(gameId: number) {
  const db = getPool();
  const g = await loadGame(db, gameId);
  const players = await loadPlayers(db, gameId);
  const story = (await godStory(db, gameId, players)).filter((e) => e.important);
  const cfg = configOf(g);
  return { g, players, story, cfg };
}

/** God-only CSV: summary + roster only (history lives on the Excel History sheet). */
export async function resultsCsv(gameId: number) {
  const { g, players, cfg } = await resultsBundle(gameId);
  const rows = [
    csvRow(['Game', g.title]),
    csvRow(['Status', STATUS_LABEL[g.status] ?? g.status]),
    csvRow(['Winning team', g.winning_team ? TEAM_LABEL[g.winning_team] : '']),
    csvRow(['Setup', `${cfg.totalPlayers} players · ${cfg.mafiaCount} Mafia · ${cfg.doctorCount} Doctor · ${cfg.detectiveCount} Detective`]),
    csvRow(['Nights', g.current_night]),
    csvRow(['Days', g.current_day]),
    csvRow(['Started', formatWhen(g.started_at)]),
    csvRow(['Finished', formatWhen(g.completed_at)]),
    '',
    csvRow(['Player', 'Role', 'Status', 'Eliminated by', 'Eliminated when', 'Practice player', 'Joined at']),
  ];
  for (const p of players) {
    rows.push(csvRow([
      p.display_name,
      p.role ? ROLE_LABEL[p.role] : '',
      STATUS_LABEL[p.status] ?? p.status,
      p.eliminated_cause ? (CAUSE_LABEL[p.eliminated_cause] ?? p.eliminated_cause) : '',
      eliminatedWhen(p),
      p.is_practice ? 'yes' : '',
      formatWhen(p.joined_at),
    ]));
  }
  return { filename: csvFilename(g.title, 'mafia-results'), body: csvDocument(rows) };
}

/** Excel workbook: Results sheet + History sheet (what CSV cannot do). */
export async function resultsXlsx(gameId: number): Promise<{ filename: string; body: Buffer }> {
  const { g, players, story, cfg } = await resultsBundle(gameId);
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Krida';
  wb.created = new Date();

  const results = wb.addWorksheet('Results');
  results.getColumn(1).width = 18;
  results.getColumn(2).width = 42;
  const title = results.addRow([g.title]);
  title.font = { bold: true, size: 16, color: { argb: 'FF0B1B3A' } };
  results.addRow(['Mafia results']).font = { italic: true, color: { argb: 'FF64748B' } };
  results.addRow([]);
  const meta: [string, string][] = [
    ['Status', STATUS_LABEL[g.status] ?? g.status],
    ['Winning team', g.winning_team ? TEAM_LABEL[g.winning_team] : ''],
    ['Setup', `${cfg.totalPlayers} players · ${cfg.mafiaCount} Mafia · ${cfg.doctorCount} Doctor · ${cfg.detectiveCount} Detective`],
    ['Nights', String(g.current_night)],
    ['Days', String(g.current_day)],
    ['Started', formatWhen(g.started_at)],
    ['Finished', formatWhen(g.completed_at)],
  ];
  for (const [k, v] of meta) {
    const row = results.addRow([k, v]);
    row.getCell(1).font = { bold: true, color: { argb: 'FF64748B' } };
  }
  results.addRow([]);
  const header = results.addRow(['Player', 'Role', 'Status', 'Eliminated by', 'Eliminated when', 'Practice', 'Joined at']);
  header.eachCell((c) => {
    c.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0B1B3A' } };
    c.alignment = { vertical: 'middle' };
  });
  results.getRow(header.number).height = 22;
  for (const p of players) {
    const row = results.addRow([
      p.display_name,
      p.role ? ROLE_LABEL[p.role] : '',
      STATUS_LABEL[p.status] ?? p.status,
      p.eliminated_cause ? (CAUSE_LABEL[p.eliminated_cause] ?? p.eliminated_cause) : '',
      eliminatedWhen(p),
      p.is_practice ? 'yes' : '',
      formatWhen(p.joined_at),
    ]);
    if (p.status === 'ELIMINATED') row.font = { color: { argb: 'FF94A3B8' } };
    if (p.role === 'MAFIA') row.getCell(2).font = { bold: true, color: { argb: 'FFDC2626' } };
  }
  for (let i = 1; i <= 7; i++) results.getColumn(i).width = [16, 12, 12, 14, 16, 10, 22][i - 1];

  const history = wb.addWorksheet('What happened', { properties: { defaultColWidth: 20 } });
  const hTitle = history.addRow(['What happened']);
  hTitle.font = { bold: true, size: 16, color: { argb: 'FF0B1B3A' } };
  history.addRow(['Key moments only']).font = { italic: true, color: { argb: 'FF64748B' } };
  history.addRow([]);
  const hHeader = history.addRow(['Time', 'Section', 'Event']);
  hHeader.eachCell((c) => {
    c.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0B1B3A' } };
  });
  history.getColumn(1).width = 22;
  history.getColumn(2).width = 12;
  history.getColumn(3).width = 72;
  for (const e of story) {
    const section = e.kind === 'NIGHT' ? `Night ${e.night}` : e.kind === 'DAY' ? `Day ${e.day}` : 'Game';
    const row = history.addRow([formatWhen(e.at), section, e.text]);
    if (e.kind === 'NIGHT') row.getCell(2).font = { bold: true, color: { argb: 'FF0369A1' } };
    else if (e.kind === 'DAY') row.getCell(2).font = { bold: true, color: { argb: 'FFB45309' } };
    row.getCell(3).alignment = { wrapText: true };
  }
  if (!story.length) history.addRow(['', '', 'No key moments recorded.']);

  const buf = await wb.xlsx.writeBuffer();
  return { filename: xlsxFilename(g.title, 'mafia-results'), body: Buffer.from(buf) };
}

/** God-only PDF: branded summary for sharing. */
export async function resultsPdf(gameId: number): Promise<{ filename: string; body: Buffer }> {
  const { g, players, story, cfg } = await resultsBundle(gameId);
  const navy = '#0B1B3A';
  const gold = '#C9A227';
  const muted = '#64748B';
  const ink = '#0F172A';
  const line = '#E2E8F0';
  const doc = new PDFDocument({ margin: 42, size: 'A4', info: { Title: `${g.title} – results`, Author: 'Krida' } });
  const chunks: Buffer[] = [];
  doc.on('data', (c: Buffer) => chunks.push(c));
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });
  const pageW = doc.page.width;
  const left = doc.page.margins.left;
  const right = pageW - doc.page.margins.right;
  const contentW = right - left;
  const pageBottom = () => doc.page.height - doc.page.margins.bottom;
  /** Absolute draw without letting PDFKit's cursor force a blank next page. */
  const paint = (draw: () => void) => { doc.x = left; doc.y = Math.min(doc.y, pageBottom() - 4); draw(); };

  // Header band
  doc.rect(0, 0, pageW, 92).fill(navy);
  paint(() => {
    doc.fillColor(gold).fontSize(11).text('KRIDA · MAFIA', left, 28, { characterSpacing: 2, lineBreak: false });
    doc.fillColor('#FFFFFF').fontSize(22).font('Helvetica-Bold').text(g.title, left, 46, { width: contentW, lineBreak: false });
    doc.font('Helvetica').fontSize(10).fillColor('#CBD5E1')
      .text(`Finished ${formatWhen(g.completed_at) || '—'}`, left, 72, { width: contentW, lineBreak: false });
  });

  let y = 112;
  const winner = g.winning_team ? TEAM_LABEL[g.winning_team] : 'No winner';
  const villageWin = g.winning_team === 'VILLAGE';
  doc.roundedRect(left, y, contentW, 54, 10).lineWidth(1.5).strokeColor(villageWin ? gold : '#DC2626').stroke();
  paint(() => {
    doc.font('Helvetica-Bold').fontSize(16).fillColor(villageWin ? gold : '#DC2626')
      .text(villageWin ? 'The Villagers win' : g.winning_team === 'MAFIA' ? 'The Mafia win' : 'Game ended', left + 16, y + 12, { width: contentW - 32, lineBreak: false });
    doc.font('Helvetica').fontSize(10).fillColor(muted)
      .text(`${cfg.totalPlayers} players · ${cfg.mafiaCount} Mafia · ${cfg.doctorCount} Doctor · ${cfg.detectiveCount} Detective  ·  Night ${g.current_night} / Day ${g.current_day}`, left + 16, y + 34, { width: contentW - 32, lineBreak: false });
  });
  y += 70;

  const chip = (label: string, value: string, x: number, w: number) => {
    doc.roundedRect(x, y, w, 44, 8).fill('#F8FAFC').strokeColor(line).lineWidth(1).stroke();
    paint(() => {
      doc.font('Helvetica').fontSize(8).fillColor(muted).text(label.toUpperCase(), x + 10, y + 8, { width: w - 20, lineBreak: false });
      doc.font('Helvetica-Bold').fontSize(11).fillColor(ink).text(value, x + 10, y + 22, { width: w - 20, lineBreak: false });
    });
  };
  const chipW = (contentW - 16) / 3;
  chip('Status', STATUS_LABEL[g.status] ?? g.status, left, chipW);
  chip('Started', formatWhen(g.started_at) || '—', left + chipW + 8, chipW);
  chip('Winner', winner, left + (chipW + 8) * 2, chipW);
  y += 60;

  paint(() => doc.font('Helvetica-Bold').fontSize(13).fillColor(navy).text('Who was who', left, y, { lineBreak: false }));
  y += 20;
  doc.rect(left, y, contentW, 22).fill(navy);
  const cols = [
    { t: 'Player', x: left + 8, w: 110 },
    { t: 'Role', x: left + 120, w: 70 },
    { t: 'Status', x: left + 195, w: 70 },
    { t: 'How / when', x: left + 270, w: contentW - 278 },
  ];
  paint(() => {
    doc.fillColor('#FFFFFF').fontSize(9).font('Helvetica-Bold');
    for (const c of cols) doc.text(c.t, c.x, y + 6, { width: c.w, lineBreak: false });
  });
  y += 22;

  const newPage = () => { doc.addPage(); y = 48; doc.x = left; doc.y = y; };

  for (const p of players) {
    if (y + 24 > pageBottom() - 20) newPage();
    const bg = p.status === 'ELIMINATED' ? '#F8FAFC' : '#FFFFFF';
    doc.rect(left, y, contentW, 24).fill(bg);
    doc.moveTo(left, y + 24).lineTo(right, y + 24).strokeColor(line).lineWidth(0.5).stroke();
    const how = p.eliminated_cause
      ? `${CAUSE_LABEL[p.eliminated_cause] ?? p.eliminated_cause}${eliminatedWhen(p) ? ` · ${eliminatedWhen(p)}` : ''}`
      : '—';
    const roleColor = p.role === 'MAFIA' ? '#DC2626' : p.role === 'DOCTOR' ? '#059669' : p.role === 'DETECTIVE' ? '#0284C7' : ink;
    paint(() => {
      doc.font('Helvetica-Bold').fontSize(10).fillColor(p.status === 'ELIMINATED' ? muted : ink).text(p.display_name, cols[0].x, y + 7, { width: cols[0].w, lineBreak: false });
      doc.font('Helvetica-Bold').fillColor(roleColor).text(p.role ? ROLE_LABEL[p.role] : '—', cols[1].x, y + 7, { width: cols[1].w, lineBreak: false });
      doc.font('Helvetica').fillColor(muted).text(STATUS_LABEL[p.status] ?? p.status, cols[2].x, y + 7, { width: cols[2].w, lineBreak: false });
      doc.fillColor(muted).text(how, cols[3].x, y + 7, { width: cols[3].w, lineBreak: false });
    });
    y += 24;
    doc.y = y;
  }

  const wrap = (text: string, fontSize: number, width: number) => {
    doc.font('Helvetica').fontSize(fontSize);
    const words = text.split(/\s+/);
    const lines: string[] = [];
    let cur = '';
    for (const w of words) {
      const next = cur ? `${cur} ${w}` : w;
      if (doc.widthOfString(next) <= width) cur = next;
      else { if (cur) lines.push(cur); cur = w; }
    }
    if (cur) lines.push(cur);
    return lines.length ? lines : [''];
  };

  if (story.length) {
    y += 18;
    if (y + 40 > pageBottom() - 20) newPage();
    paint(() => doc.font('Helvetica-Bold').fontSize(13).fillColor(navy).text('What happened', left, y, { lineBreak: false }));
    y += 18;
    let lastSection = '';
    const eventWidth = contentW - 108;
    const lineH = 13;
    for (const e of story) {
      const section = e.kind === 'NIGHT' ? `Night ${e.night}` : e.kind === 'DAY' ? `Day ${e.day}` : 'Game';
      const lines = wrap(e.text, 10, eventWidth);
      const need = (section !== lastSection ? 20 : 0) + lines.length * lineH + 8;
      if (y + Math.min(need, lineH + 20) > pageBottom() - 20) { newPage(); lastSection = ''; }
      if (section !== lastSection) {
        if (y + 20 > pageBottom() - 20) newPage();
        y += 6;
        const secColor = e.kind === 'NIGHT' ? '#0369A1' : e.kind === 'DAY' ? '#B45309' : muted;
        paint(() => doc.font('Helvetica-Bold').fontSize(9).fillColor(secColor).text(section.toUpperCase(), left, y, { lineBreak: false }));
        y += 14;
        lastSection = section;
      }
      for (let li = 0; li < lines.length; li++) {
        if (y + lineH > pageBottom() - 20) newPage();
        const top = y;
        paint(() => {
          if (li === 0) doc.font('Helvetica').fontSize(8).fillColor(muted).text(formatWhen(e.at), left, top, { width: 100, lineBreak: false });
          doc.font('Helvetica').fontSize(10).fillColor(ink).text(lines[li], left + 108, top, { width: eventWidth, lineBreak: false });
        });
        y += lineH;
        doc.y = y;
      }
      y += 6;
      doc.y = y;
    }
  }

  if (y + 24 > pageBottom() - 12) newPage();
  y += 16;
  doc.x = left;
  doc.y = y;
  doc.font('Helvetica').fontSize(8).fillColor(muted)
    .text('Generated by Krida', left, y, { width: contentW, align: 'center', lineBreak: false });
  doc.end();
  const body = await done;
  return { filename: pdfFilename(g.title, 'mafia-results'), body };
}
