import type { Server as HttpServer } from 'node:http';
import { Server } from 'socket.io';
import { ADMIN_COOKIE, PLAYER_COOKIE, parseCookieHeader } from '../lib/cookies.js';
import { adminFromToken } from '../services/admins.js';
import { playerFromToken } from '../services/players.js';
import { gameIdByDisplayToken, loadOwnedGame } from '../services/games.js';
import { getPool } from '../db/pool.js';
import { rooms, setIo } from './bus.js';
import { config } from '../config.js';
import { presence } from './presence.js';
import { bus } from './bus.js';
import { MAFIA_COOKIE, gameIdByToken as mafiaGameIdByToken, loadOwned as loadOwnedMafia, mafiaPlayerFromToken } from '../mafia/store.js';
import { mpresence, mrooms } from '../mafia/realtime.js';
import { NPAT_COOKIE, loadOwned as loadOwnedNpat, npatPlayerFromToken } from '../npat/store.js';
import { nrooms } from '../npat/realtime.js';
import { loadOwned as loadOwnedOcho, ochoPlayerFromCookies } from '../ocho/store.js';
import { orooms } from '../ocho/realtime.js';

/**
 * Socket.IO is push-only: clients never mutate state over the socket. Every change goes
 * through the REST API (validated, transactional), then is broadcast here. On (re)connect
 * clients re-fetch the full state from the database-backed API.
 */
export function attachSocket(http: HttpServer) {
  const io = new Server(http, {
    path: '/socket.io',
    serveClient: false,
    // Split origin: only the web app's exact origin(s) may open a credentialed socket.
    cors: config.clientOrigins.length ? { origin: config.clientOrigins, credentials: true, methods: ['GET', 'POST'] } : { origin: false },
    transports: ['websocket', 'polling'],
    pingInterval: 20_000, // phones on mobile data: fewer wake-ups, still detects a dead link in < 45 s
    pingTimeout: 20_000,
    perMessageDeflate: false, // payloads are tiny; compression costs more CPU than it saves
    maxHttpBufferSize: 16_000, // clients never send data over the socket
    // CORS headers alone do not stop a WebSocket handshake from another site: refuse foreign origins.
    allowRequest: (req, cb) => {
      const origin = req.headers.origin;
      if (!origin || !config.clientOrigins.length) return cb(null, true);
      const self = `${req.headers['x-forwarded-proto'] ?? 'http'}://${req.headers.host}`;
      cb(null, config.clientOrigins.includes(origin) || origin === self);
    },
    connectionStateRecovery: { maxDisconnectionDuration: 2 * 60_000, skipMiddlewares: false },
  });

  io.use(async (socket, next) => {
    try {
      const auth = (socket.handshake.auth ?? {}) as { role?: string; gameId?: number; token?: string };
      const cookies = parseCookieHeader(socket.handshake.headers.cookie);
      // ---- Mafia module roles (own rooms; never joined to Bingo rooms) ----
      if (auth.role === 'mafia-player') {
        const p = await mafiaPlayerFromToken(cookies[MAFIA_COOKIE]);
        if (!p) return next(new Error('NO_MAFIA_SESSION'));
        socket.data = { role: 'mafia-player', gameId: p.game_id, playerId: p.id, mafiaRole: p.role, alive: p.status === 'ALIVE' };
        return next();
      }
      if (auth.role === 'mafia-god') {
        const a = await adminFromToken(cookies[ADMIN_COOKIE]);
        if (!a) return next(new Error('UNAUTHORIZED'));
        const gameId = Number(auth.gameId);
        await loadOwnedMafia(getPool(), gameId, a.id);
        socket.data = { role: 'mafia-god', gameId, adminId: a.id };
        return next();
      }
      if (auth.role === 'mafia-tv' && typeof auth.token === 'string' && /^[A-Za-z0-9_-]{16,64}$/.test(auth.token)) {
        socket.data = { role: 'mafia-tv', gameId: await mafiaGameIdByToken(auth.token) };
        return next();
      }
      if (auth.role === 'npat-player') {
        const p = await npatPlayerFromToken(cookies[NPAT_COOKIE]);
        if (!p) return next(new Error('NO_NPAT_SESSION'));
        socket.data = { role: 'npat-player', gameId: p.game_id, playerId: p.id };
        return next();
      }
      if (auth.role === 'npat-host') {
        const a = await adminFromToken(cookies[ADMIN_COOKIE]);
        if (!a) return next(new Error('UNAUTHORIZED'));
        const gameId = Number(auth.gameId);
        await loadOwnedNpat(getPool(), gameId, a.id);
        socket.data = { role: 'npat-host', gameId, adminId: a.id };
        return next();
      }
      if (auth.role === 'ocho-player') {
        const p = await ochoPlayerFromCookies(cookies);
        if (!p) return next(new Error('NO_OCHO_SESSION'));
        socket.data = { role: 'ocho-player', gameId: p.game_id, playerId: p.id };
        return next();
      }
      if (auth.role === 'ocho-host') {
        const a = await adminFromToken(cookies[ADMIN_COOKIE]);
        if (!a) return next(new Error('UNAUTHORIZED'));
        const gameId = Number(auth.gameId);
        await loadOwnedOcho(getPool(), gameId, a.id);
        socket.data = { role: 'ocho-host', gameId, adminId: a.id };
        return next();
      }
      if (auth.role === 'player') {
        const p = await playerFromToken(cookies[PLAYER_COOKIE]);
        if (!p) return next(new Error('NO_PLAYER_SESSION'));
        socket.data = { role: 'player', gameId: p.game_id, playerId: p.id };
      } else if (auth.role === 'host') {
        const a = await adminFromToken(cookies[ADMIN_COOKIE]);
        if (!a) return next(new Error('UNAUTHORIZED'));
        const gameId = Number(auth.gameId);
        await loadOwnedGame(getPool(), gameId, a.id);
        socket.data = { role: 'host', gameId, adminId: a.id };
      } else if (auth.role === 'tv' && typeof auth.token === 'string' && /^[A-Za-z0-9_-]{16,64}$/.test(auth.token)) {
        socket.data = { role: 'tv', gameId: await gameIdByDisplayToken(auth.token) };
      } else {
        return next(new Error('BAD_ROLE'));
      }
      next();
    } catch {
      next(new Error('UNAUTHORIZED'));
    }
  });

  io.on('connection', (socket) => {
    const { role, gameId, playerId } = socket.data as { role: string; gameId: number; playerId?: number };
    if (role.startsWith('mafia-')) {
      const d = socket.data as { mafiaRole?: string | null; alive?: boolean };
      if (role === 'mafia-god') socket.join(mrooms.god(gameId));
      if (role === 'mafia-tv') socket.join(mrooms.tv(gameId));
      if (role === 'mafia-player' && playerId) {
        socket.join([mrooms.players(gameId), mrooms.player(playerId)]);
        if (d.mafiaRole === 'MAFIA' && d.alive) socket.join(mrooms.team(gameId)); // living Mafia only
        const wasOnline = mpresence.isOnline(playerId);
        mpresence.add(playerId);
        if (!wasOnline) io.to(mrooms.god(gameId)).emit('mafia:presence', { playerId, online: true });
        socket.on('disconnect', () => {
          mpresence.remove(playerId);
          if (!mpresence.isOnline(playerId)) io.to(mrooms.god(gameId)).emit('mafia:presence', { playerId, online: false });
        });
      }
      socket.emit('hello', { role, serverTime: Date.now() });
      return;
    }
    if (role.startsWith('npat-')) {
      if (role === 'npat-host') socket.join(nrooms.host(gameId));
      if (role === 'npat-player' && playerId) socket.join([nrooms.players(gameId), nrooms.player(playerId)]);
      socket.emit('hello', { role, serverTime: Date.now() });
      return;
    }
    if (role.startsWith('ocho-')) {
      if (role === 'ocho-host') socket.join(orooms.host(gameId));
      if (role === 'ocho-player' && playerId) socket.join([orooms.players(gameId), orooms.player(playerId)]);
      socket.emit('hello', { role, serverTime: Date.now() });
      return;
    }
    socket.join(rooms.all(gameId));
    if (role === 'host') socket.join(rooms.host(gameId));
    if (role === 'tv') socket.join(rooms.tv(gameId));
    if (role === 'player' && playerId) {
      socket.join([rooms.players(gameId), rooms.player(playerId)]);
      const wasOnline = presence.isOnline(playerId);
      presence.add(playerId);
      if (!wasOnline) bus.toHost(gameId, 'presence', { playerId, online: true });
      socket.on('disconnect', () => {
        presence.remove(playerId);
        if (!presence.isOnline(playerId)) bus.toHost(gameId, 'presence', { playerId, online: false });
      });
    }
    socket.emit('hello', { role, serverTime: Date.now() });
  });

  setIo(io);
  return io;
}
