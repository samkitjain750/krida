/**
 * God-only "What happened" story: every secret action, vote and override as a plain sentence,
 * in order. Built from mafia_game_events (+ mafia_votes for the final ballots of each round).
 * Never used by player or TV projections.
 */
import { query, type Db } from '../db/pool.js';
import type { Role } from './engine.js';
import { parseJson, type MPlayerRow } from './store.js';

export interface StoryEntry {
  id: number; at: Date; night: number | null; day: number | null; kind: 'NIGHT' | 'DAY' | 'GAME';
  text: string; override: boolean; reason: string | null; important: boolean;
}

const ROLE_LABEL: Record<Role, string> = { MAFIA: 'Mafia', DOCTOR: 'Doctor', DETECTIVE: 'Detective', CITIZEN: 'Citizen' };
const RESULT = (r: string) => (r === 'MAFIA' ? 'Mafia' : 'Not Mafia');

export async function godStory(db: Db, gameId: number, players: MPlayerRow[]): Promise<StoryEntry[]> {
  const rows = await query<any>(db, `SELECT id, event_type, actor_id, actor_type, is_override, night_number, day_number, event_details_json, created_at
                                       FROM mafia_game_events WHERE game_id = ? ORDER BY id`, [gameId]);
  const rounds = await query<any>(db, 'SELECT id, day_number, round_number FROM mafia_voting_rounds WHERE game_id = ?', [gameId]);
  const ballots = rounds.length ? await query<any>(db, `SELECT v.voting_round_id, v.voter_player_id, v.target_player_id FROM mafia_votes v
                                                          WHERE v.game_id = ? ORDER BY v.id`, [gameId]) : [];
  const byId = new Map(players.map((p) => [p.id, p]));
  const nm = (id: unknown) => (id == null ? 'nobody' : byId.get(Number(id))?.display_name ?? 'a removed player');
  const who = (id: unknown) => { const p = byId.get(Number(id)); return p ? `${p.display_name}${p.role ? ` (${ROLE_LABEL[p.role]})` : ''}` : 'a removed player'; };
  const out: StoryEntry[] = [];
  let lastDay = 0;
  let pendingAnnouncement: string | null = null;
  for (const r of rows) {
    const d = r.event_details_json ? parseJson<any>(r.event_details_json) : {};
    let text: string | null = null, kind: StoryEntry['kind'] = 'GAME', important = false;
    const night = r.night_number, day = r.day_number;
    switch (r.event_type) {
      case 'GAME_STARTED': text = `Game started: ${d.players} players – ${d.mafia} Mafia, ${d.doctors} Doctor, ${d.detectives} Detective.`; important = true; break;
      case 'PRACTICE_PLAYERS_ADDED': text = `God added ${d.count} practice player${d.count === 1 ? '' : 's'}.`; break;
      case 'NIGHT_STARTED': kind = 'NIGHT'; important = true; text = `Night ${night} began.`; break;
      case 'MAFIA_VOTE': kind = 'NIGHT'; text = `${who(r.actor_id)} chose ${nm(d.targetId)}.`; break;
      case 'DOCTOR_PROTECT': kind = 'NIGHT'; text = `${who(r.actor_id)} protected ${nm(d.targetId)}.`; break;
      case 'DETECTIVE_INVESTIGATE': kind = 'NIGHT'; text = `${who(r.actor_id)} investigated ${nm(d.targetId)} → ${RESULT(d.result)}.`; break;
      case 'OVERRIDE_ADVANCE_WITHOUT_ACTION': {
        kind = 'NIGHT';
        important = true;
        const role = ROLE_LABEL[d.role as Role] ?? d.role;
        if (d.role === 'MAFIA') {
          text = d.mode === 'SKIP' ? 'Mafia attacked nobody tonight.'
            : d.mode === 'USE_LEADING' ? `Mafia chose ${nm(d.targetId)}.`
            : `Mafia chose ${nm(d.targetId)}.`;
        } else if (d.mode === 'CHOOSE' && d.targetId != null) {
          text = d.role === 'DOCTOR' ? `Doctor protected ${nm(d.targetId)}.`
            : `Detective investigated ${nm(d.targetId)}${d.result ? ` → ${RESULT(String(d.result))}` : ''}.`;
        } else {
          text = `${role} took no action tonight.`;
        }
        // Drop the boilerplate offline reason from the host-facing story.
        if (typeof d.reason === 'string' && /in-person play/i.test(d.reason)) d.reason = null;
        break;
      }
      case 'OVERRIDE_RESET_ACTION': kind = 'NIGHT'; text = `God reset the ${ROLE_LABEL[d.role as Role] ?? d.role} choice.`; break;
      case 'NIGHT_RESOLUTION_DETAIL': {
        kind = 'NIGHT'; important = true;
        const target = d.mafiaTargetId ? nm(d.mafiaTargetId) : null;
        const prot = (d.protectedIds ?? []).map(nm);
        text = !target ? `Result: the Mafia attacked nobody${prot.length ? ` (protected: ${prot.join(', ')})` : ''}.`
          : d.outcome === 'SAVED' ? `Result: the Mafia attacked ${target}, but the Doctor protected them – saved!`
          : `Result: the Mafia attacked ${target}${prot.length ? ` (Doctor protected ${prot.join(', ')})` : ''} → ${who(d.mafiaTargetId)} was eliminated.`;
        if (pendingAnnouncement) { text += ` Announced: “${pendingAnnouncement}”`; pendingAnnouncement = null; }
        break;
      }
      case 'NIGHT_RESOLVED': pendingAnnouncement = d.announcement ?? null; break; // merged into the result line below
      case 'DAY_STARTED': kind = 'DAY'; important = true; lastDay = day ?? lastDay + 1; text = `Day ${lastDay} began.`; break;
      case 'DISCUSSION_STARTED': kind = 'DAY'; text = `Discussion timer started (${Math.round(d.seconds / 60 * 10) / 10} min).`; break;
      case 'VOTING_STARTED': kind = 'DAY'; important = true; text = `Voting round ${d.round} opened.`; break;
      case 'REVOTE_STARTED': kind = 'DAY'; important = true; text = `Revote (round ${d.round}) between ${(d.tied ?? []).map(nm).join(' and ')}.`; break;
      case 'VOTE_CAST': kind = 'DAY'; text = `${who(r.actor_id)} voted for ${nm(d.targetId)}.`; break;
      case 'VOTE_CHANGED': kind = 'DAY'; text = `${who(r.actor_id)} changed their vote to ${nm(d.targetId)}.`; break;
      case 'VOTING_CLOSED': {
        kind = 'DAY';
        const round = rounds.find((x) => x.day_number === day && x.round_number === d.round);
        const list = round ? ballots.filter((b) => b.voting_round_id === round.id).map((b) => `${nm(b.voter_player_id)} → ${nm(b.target_player_id)}`) : [];
        text = `Voting closed (${d.totalVotes} of ${d.eligible} voted).${list.length ? ` Final ballots: ${list.join(', ')}.` : ''}`;
        break;
      }
      case 'VOTE_ELIMINATION': case 'VOTE_TIE': case 'VOTE_NO_ELIMINATION':
      case 'OVERRIDE_VOTE_ELIMINATION': case 'OVERRIDE_VOTE_NO_ELIMINATION': {
        kind = 'DAY'; important = true;
        const totals = Object.entries((d.counts ?? {}) as Record<string, number>).sort((a, b) => b[1] - a[1]).map(([id, n]) => `${nm(id)} ${n}`).join(', ');
        text = `${r.event_type.startsWith('OVERRIDE_') ? 'God decided the tie. ' : ''}${totals ? `Totals: ${totals}. ` : ''}${d.announcement ?? (r.event_type.includes('NO_ELIMINATION') ? 'Nobody was eliminated.' : 'Village vote recorded.')}`;
        if (r.event_type.startsWith('OVERRIDE_')) d.reason = d.override?.reason ?? d.reason;
        break;
      }
      case 'OVERRIDE_MANUAL_ELIMINATION': important = true; text = `God eliminated ${who(d.playerId)}.`; break;
      case 'OVERRIDE_RESTORE_PLAYER': important = true; text = `God restored ${who(d.playerId)}.`; break;
      case 'GAME_PAUSED': text = 'God paused the game.'; break;
      case 'GAME_RESUMED': text = 'God resumed the game.'; break;
      case 'GAME_ENDED': important = true; text = d.winningTeam === 'MAFIA' ? 'Game over: the Mafia win.' : d.winningTeam === 'VILLAGE' ? 'Game over: the Villagers win.' : 'God ended the game (no winner).'; break;
      case 'ROLES_REVEALED': text = 'God revealed all roles.'; break;
      default: break; // joins, step navigation, settings, practice helpers etc. are in the raw history
    }
    if (!text) continue;
    out.push({ id: r.id, at: r.created_at, night: kind === 'NIGHT' ? night : null, day: kind === 'DAY' ? (day ?? lastDay) : null, kind, text, override: !!r.is_override, reason: typeof d.reason === 'string' && d.reason ? d.reason : null, important });
  }
  return out;
}
