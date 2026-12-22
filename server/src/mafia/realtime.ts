/**
 * Mafia Socket.IO scoping. Pushes are refresh hints only (clients re-fetch their own
 * per-viewer projection over REST), and no secret payload is ever sent to a shared room.
 */
import { getIo } from '../realtime/bus.js';

export const mrooms = {
  god: (g: number) => `mafia:${g}:god`,
  tv: (g: number) => `mafia:${g}:tv`,
  players: (g: number) => `mafia:${g}:players`,
  team: (g: number) => `mafia:${g}:team`, // living Mafia members only
  player: (p: number) => `mafia-player:${p}`,
};

export const mbus = {
  toGod(g: number, ev: string, payload: unknown = {}) { getIo()?.to(mrooms.god(g)).emit(ev, payload); },
  /** TV + every player phone (+ God). Only public information may be sent here. */
  toPublic(g: number, ev: string, payload: unknown = {}) { getIo()?.to([mrooms.tv(g), mrooms.players(g), mrooms.god(g)]).emit(ev, payload); },
  toTeam(g: number, ev: string, payload: unknown = {}) { getIo()?.to(mrooms.team(g)).emit(ev, payload); },
  toPlayer(p: number, ev: string, payload: unknown = {}) { getIo()?.to(mrooms.player(p)).emit(ev, payload); },
  /** Puts the sockets of living Mafia into the team room and removes everyone else. */
  syncTeam(g: number, livingMafiaIds: number[], othersIds: number[]) {
    const io = getIo();
    if (!io) return;
    for (const id of livingMafiaIds) io.in(mrooms.player(id)).socketsJoin(mrooms.team(g));
    for (const id of othersIds) io.in(mrooms.player(id)).socketsLeave(mrooms.team(g));
  },
};

/** In-memory presence for Mafia players (separate id space from Bingo players). */
const online = new Map<number, number>();
export const mpresence = {
  add(id: number) { online.set(id, (online.get(id) ?? 0) + 1); },
  remove(id: number) { const n = (online.get(id) ?? 1) - 1; if (n <= 0) online.delete(id); else online.set(id, n); },
  isOnline(id: number) { return (online.get(id) ?? 0) > 0; },
};
