import { getIo } from '../realtime/bus.js';

export const orooms = {
  host: (g: number) => `ocho:${g}:host`,
  players: (g: number) => `ocho:${g}:players`,
  player: (p: number) => `ocho-player:${p}`,
};

export const obus = {
  toAll(g: number, ev: string, payload: unknown = {}) {
    getIo()?.to([orooms.host(g), orooms.players(g)]).emit(ev, payload);
  },
};
