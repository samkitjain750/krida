import { api } from '@/lib/api';
import { DEFAULT_CONFIG } from '@/mafia/ConfigForm';
import type { RulesGame } from '@/components/game/GameRules';

const BINGO_DEFAULTS = {
  name: 'Bingo Night',
  maxPlayers: 30,
  uniqueWinners: false,
  autoCall: true,
  autoCallSeconds: 6,
  autoClaims: true,
  patterns: [
    { code: 'ONE_LINE' as const, maxWinners: 1 },
    { code: 'TWO_LINES' as const, maxWinners: 1 },
    { code: 'FOUR_CORNERS' as const, maxWinners: 1 },
    { code: 'FULL_HOUSE' as const, maxWinners: 1 },
  ],
};

/** Make sure this device has a host cookie (guest or signed-in). */
export async function ensureHostSession() {
  try {
    await api.get('/api/host/me');
  } catch {
    await api.post('/api/host/guest-session', {});
  }
}

/** Create a game with defaults and return the lobby path (PIN/QR screen). */
export async function createHostGame(game: RulesGame): Promise<string> {
  await ensureHostSession();
  if (game === 'bingo') {
    const r = await api.post<{ id: number }>('/api/host/games', BINGO_DEFAULTS);
    return `/host/bingo/game?id=${r.id}`;
  }
  if (game === 'mafia') {
    const r = await api.post<{ id: number }>('/api/mafia/host/games', { title: 'Mafia Night', ...DEFAULT_CONFIG });
    return `/host/mafia/game?id=${r.id}`;
  }
  if (game === 'npat') {
    const r = await api.post<{ id: number }>('/api/npat/host/games', { title: 'Name Place Animal Thing' });
    return `/host/npat/game?id=${r.id}`;
  }
  const r = await api.post<{ id: number }>('/api/ocho/host/games', { title: 'Ocho night' });
  return `/host/ocho/game?id=${r.id}`;
}
