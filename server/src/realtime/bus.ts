import type { Server } from 'socket.io';

/** Thin wrapper so services can broadcast without depending on Socket.IO directly. */
let io: Server | null = null;
export const setIo = (server: Server | null) => { io = server; };
/** Used by the Mafia module to reach its own rooms (Bingo keeps using `bus`). */
export const getIo = () => io;

export const rooms = {
  all: (gameId: number) => `game:${gameId}`,
  host: (gameId: number) => `game:${gameId}:host`,
  tv: (gameId: number) => `game:${gameId}:tv`,
  players: (gameId: number) => `game:${gameId}:players`,
  player: (playerId: number) => `player:${playerId}`,
};

export const bus = {
  toGame(gameId: number, event: string, payload: unknown) { io?.to(rooms.all(gameId)).emit(event, payload); },
  toHost(gameId: number, event: string, payload: unknown) { io?.to(rooms.host(gameId)).emit(event, payload); },
  toPublic(gameId: number, event: string, payload: unknown) { io?.to([rooms.tv(gameId), rooms.players(gameId)]).emit(event, payload); },
  toPlayer(playerId: number, event: string, payload: unknown) { io?.to(rooms.player(playerId)).emit(event, payload); },
};
