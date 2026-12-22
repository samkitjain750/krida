import { getIo } from '../realtime/bus.js';

export const nrooms = {
  host: (g: number) => `npat:${g}:host`,
  players: (g: number) => `npat:${g}:players`,
  player: (p: number) => `npat-player:${p}`,
};

export const nbus = {
  toHost(g: number, ev: string, payload: unknown = {}) { getIo()?.to(nrooms.host(g)).emit(ev, payload); },
  toAll(g: number, ev: string, payload: unknown = {}) {
    getIo()?.to([nrooms.host(g), nrooms.players(g)]).emit(ev, payload);
  },
  toPlayer(p: number, ev: string, payload: unknown = {}) { getIo()?.to(nrooms.player(p)).emit(ev, payload); },
};
