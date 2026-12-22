import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { io as ioClient, type Socket } from 'socket.io-client';
import { createApp } from '../src/app';
import { attachSocket } from '../src/realtime/socket';
import { runMigrations } from '../src/db/migrate';
import { closePool, execute, getPool, query } from '../src/db/pool';
import { upsertAdmin } from '../src/services/admins';
import { setIo } from '../src/realtime/bus';
import { HttpClient } from '../scripts/lib/client';

export const ADMIN = { email: 'host-test@example.com', password: 'Test-Password-123!' };
export const ADMIN2 = { email: 'other-host@example.com', password: 'Other-Password-456!' };

export async function resetDb() {
  const db = getPool();
  const tables = await query<{ t: string }>(db, `SELECT table_name AS t FROM information_schema.tables WHERE table_schema = DATABASE()`);
  await execute(db, 'SET FOREIGN_KEY_CHECKS = 0');
  for (const { t } of tables) await execute(db, `DROP TABLE IF EXISTS \`${t}\``);
  await execute(db, 'SET FOREIGN_KEY_CHECKS = 1');
  await runMigrations(undefined, () => undefined);
}

/**
 * Starts the app on a fresh database. Existing suites join Bingo AND Mafia games through the public
 * routes, so both games are switched to "shown" unless `keepDefaultVisibility` is set
 * (the real defaults are Bingo shown, Mafia hidden; see migration 006 and visibility.test.ts).
 */
export async function startServer(opts: { keepDefaultVisibility?: boolean } = {}) {
  await resetDb();
  if (!opts.keepDefaultVisibility) await execute(getPool(), "UPDATE site_settings SET setting_value = '1' WHERE setting_key LIKE 'game_visible.%'");
  await upsertAdmin(ADMIN.email, ADMIN.password, 'Test Host');
  await upsertAdmin(ADMIN2.email, ADMIN2.password, 'Other Host');
  const server = http.createServer(createApp());
  const io = attachSocket(server);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    base,
    async close() {
      io.close();
      setIo(null);
      await new Promise<void>((r) => server.close(() => r()));
      await closePool();
    },
  };
}

export async function hostClient(base: string, creds = ADMIN) {
  const c = new HttpClient(base);
  const r = await c.post('/api/host/login', creds);
  if (r.status !== 200) throw new Error(`login failed ${r.status}`);
  return c;
}

export const ALL_PATTERNS = ['ONE_LINE', 'TWO_LINES', 'FOUR_CORNERS', 'FULL_HOUSE'];

export async function createGame(host: HttpClient, opts: {
  maxPlayers?: number;
  patterns?: Array<string | { code: string; maxWinners?: number }>;
  name?: string;
  uniqueWinners?: boolean;
} = {}) {
  const r = await host.post('/api/host/games', {
    name: opts.name ?? 'Test Game',
    maxPlayers: opts.maxPlayers ?? 30,
    patterns: opts.patterns ?? ALL_PATTERNS,
    uniqueWinners: opts.uniqueWinners ?? false,
  });
  if (r.status !== 201) throw new Error(`create failed ${JSON.stringify(r.data)}`);
  const s = await host.get(`/api/host/games/${r.data.id}`);
  return { id: r.data.id as number, pin: s.data.pin as string, code: s.data.game.code as string, tvToken: s.data.game.displayToken as string };
}

export async function joinPlayer(base: string, pin: string, name: string) {
  const c = new HttpClient(base);
  const r = await c.post('/api/player/join', { pin, name });
  return { client: c, res: r };
}

/** Test-only: put chosen numbers at the front of the official call order. */
export async function forceSequence(gameId: number, first: number[]) {
  const rest = Array.from({ length: 75 }, (_, i) => i + 1).filter((n) => !first.includes(n));
  await execute(getPool(), 'UPDATE games SET call_sequence = ? WHERE id = ?', [JSON.stringify([...first, ...rest]), gameId]);
}

export async function callN(host: HttpClient, gameId: number, n: number) {
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    const s = await host.get(`/api/host/games/${gameId}`);
    const r = await host.post(`/api/host/games/${gameId}/call`, { expectedCalls: s.data.game.callsMade });
    if (r.status !== 200) throw new Error(`call failed ${JSON.stringify(r.data)}`);
    out.push(r.data.number);
  }
  return out;
}

export function socketFor(base: string, auth: Record<string, unknown>, cookie?: string): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const s = ioClient(base, { path: '/socket.io', auth, transports: ['websocket'], extraHeaders: cookie ? { cookie } : undefined, reconnection: false, forceNew: true });
    s.on('hello', () => resolve(s));
    s.on('connect_error', (e) => reject(e));
  });
}

export function waitFor<T = any>(s: Socket, event: string, timeoutMs = 4000): Promise<T> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`timeout waiting for ${event}`)), timeoutMs);
    s.once(event, (p: T) => { clearTimeout(t); resolve(p); });
  });
}
