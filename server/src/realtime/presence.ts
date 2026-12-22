/** In-memory socket presence (informational only; the database stays the source of truth). */
const online = new Map<number, number>();
export const presence = {
  add(playerId: number) { online.set(playerId, (online.get(playerId) ?? 0) + 1); },
  remove(playerId: number) {
    const n = (online.get(playerId) ?? 1) - 1;
    if (n <= 0) online.delete(playerId); else online.set(playerId, n);
  },
  isOnline(playerId: number) { return (online.get(playerId) ?? 0) > 0; },
};
