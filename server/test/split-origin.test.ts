import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { io as ioClient } from 'socket.io-client';
import { HttpClient } from '../scripts/lib/client';
import { ADMIN, hostClient, startServer } from './helpers';
import { config } from '../src/config';

const WEB = 'http://krida.test:5173';
let srv: Awaited<ReturnType<typeof startServer>>;
const saved = { origins: config.clientOrigins, api: config.API_PUBLIC_URL };
beforeAll(async () => { config.clientOrigins = [WEB]; srv = await startServer(); });
afterAll(async () => { config.clientOrigins = saved.origins; config.API_PUBLIC_URL = saved.api; await srv.close(); });

const raw = (path: string, init: RequestInit & { origin?: string } = {}) =>
  fetch(srv.base + path, { ...init, redirect: 'manual', headers: { ...(init.origin ? { origin: init.origin } : {}), ...(init.headers as any) } });

describe('split-origin production (web app and API on different hosts)', () => {
  it('preflight: exact allow-list with credentials; other origins get nothing', async () => {
    const ok = await raw('/api/host/login', { method: 'OPTIONS', origin: WEB, headers: { 'access-control-request-method': 'POST', 'access-control-request-headers': 'content-type,x-krida-request' } });
    expect(ok.status).toBe(204);
    expect(ok.headers.get('access-control-allow-origin')).toBe(WEB);
    expect(ok.headers.get('access-control-allow-credentials')).toBe('true');
    expect(ok.headers.get('access-control-allow-headers')).toMatch(/x-krida-request/);
    expect(ok.headers.get('vary')).toMatch(/Origin/i);
    const bad = await raw('/api/host/login', { method: 'OPTIONS', origin: 'https://evil.example', headers: { 'access-control-request-method': 'POST' } });
    expect(bad.headers.get('access-control-allow-origin')).toBeNull();
    expect((await raw('/api/site/games', { origin: 'https://krida.test:5173.evil.example' })).headers.get('access-control-allow-origin')).toBeNull();
  });

  it('login from the web app sets an HttpOnly SameSite cookie; foreign-origin writes are refused; CSRF header still required', async () => {
    const res = await raw('/api/host/login', { method: 'POST', origin: WEB, headers: { 'content-type': 'application/json', 'x-krida-request': '1' }, body: JSON.stringify(ADMIN) });
    expect(res.status).toBe(200);
    expect(res.headers.get('access-control-allow-origin')).toBe(WEB);
    const sc = res.headers.getSetCookie().join('\n');
    expect(sc).toMatch(/krida_admin=.*HttpOnly/i);
    expect(sc).toMatch(/SameSite=Strict/i);
    expect(sc).not.toMatch(/Domain=/i);
    const evil = await raw('/api/host/login', { method: 'POST', origin: 'https://evil.example', headers: { 'content-type': 'application/json', 'x-krida-request': '1' }, body: JSON.stringify(ADMIN) });
    expect(evil.status).toBe(403);
    const noHeader = await raw('/api/host/login', { method: 'POST', origin: WEB, headers: { 'content-type': 'application/json' }, body: JSON.stringify(ADMIN) });
    expect(noHeader.status).toBe(403);
  });

  it('join, QR, TV and practice links point at the web app; practice entry hits the API then redirects to the web app', async () => {
    const god = await hostClient(srv.base);
    const b = (await god.post('/api/host/games', { name: 'Split', maxPlayers: 10, patterns: ['ONE_LINE'] })).data;
    const hs = (await god.get(`/api/host/games/${b.id}`)).data;
    expect(hs.joinUrl.startsWith(`${WEB}/join?game=`)).toBe(true);
    expect(hs.tvUrl.startsWith(`${WEB}/tv?t=`)).toBe(true); // query form works on a static host
    const qr = await god.get(`/api/host/games/${b.id}/qr.svg`);
    expect(qr.status).toBe(200);
    const m = (await god.post('/api/mafia/host/games', { title: 'Split M', totalPlayers: 6, mafiaCount: 1, doctorCount: 1, detectiveCount: 1, discussionSeconds: 60, votingSeconds: 30,
      roleRevealEnabled: true, doctorSelfSaveEnabled: true, doctorConsecutiveProtectionEnabled: false, tieRule: 'REVOTE_THEN_NONE', selfVoteEnabled: false, voteChangeEnabled: true, mafiaChatEnabled: false, mafiaDecisionRule: 'MAJORITY' })).data;
    const gv = (await god.get(`/api/mafia/host/games/${m.id}`)).data;
    expect(gv.joinUrl.startsWith(`${WEB}/mafia/join?game=`)).toBe(true);
    expect(gv.tvUrl.startsWith(`${WEB}/mafia/tv?t=`)).toBe(true);
    await god.post(`/api/mafia/host/games/${m.id}/practice-players`, { count: 6 });
    const pid = (await god.get(`/api/mafia/host/games/${m.id}`)).data.players[0].id;
    config.API_PUBLIC_URL = srv.base;
    const link = (await god.post(`/api/mafia/host/games/${m.id}/players/${pid}/practice-session`)).data.url as string;
    expect(link.startsWith(`${srv.base}/api/mafia/practice/enter?code=`)).toBe(true);
    const enter = await raw(new URL(link).pathname + new URL(link).search);
    expect(enter.status).toBe(302);
    expect(enter.headers.get('location')).toBe(`${WEB}/mafia/play`);
    expect(enter.headers.getSetCookie().join('\n')).toMatch(/krida_mafia=.*HttpOnly.*SameSite=Lax/i);
  });

  it('API-only: no web pages served, CORP same-site (QR image allowed), no HSTS, health reports db + version', async () => {
    const root = await raw('/');
    expect(root.status).toBe(200); // tiny JSON (browsers are redirected to the web app; see root.test.ts)
    expect(await root.json()).toEqual({ ok: true, name: 'Krida API' });
    const join = await raw('/join');
    expect(join.status).toBe(404);
    expect(await join.text()).not.toMatch(/<html|Cannot GET/i);
    const h = await raw('/api/health');
    expect(h.status).toBe(200);
    expect(h.headers.get('cross-origin-resource-policy')).toBe('same-site');
    expect(h.headers.get('strict-transport-security')).toBeNull();
    const body = await h.json();
    expect(body).toMatchObject({ ok: true, status: 'ok', db: 'ok' });
    expect(body.version).toMatch(/^\d+\.\d+\.\d+/);
  });

  it('Socket.IO: the web app origin may connect with credentials; a foreign origin is refused', async () => {
    const god = await hostClient(srv.base);
    const b = (await god.post('/api/host/games', { name: 'Sock', maxPlayers: 10, patterns: ['ONE_LINE'] })).data;
    const connect = (origin: string) => new Promise<boolean>((resolve) => {
      const s = ioClient(srv.base, { path: '/socket.io', transports: ['websocket'], forceNew: true, reconnection: false, auth: { role: 'host', gameId: b.id }, extraHeaders: { origin, cookie: god.cookieHeader() } });
      s.on('hello', () => { s.close(); resolve(true); });
      s.on('connect_error', () => { s.close(); resolve(false); });
      setTimeout(() => { s.close(); resolve(false); }, 3000);
    });
    expect(await connect(WEB)).toBe(true);
    expect(await connect('https://evil.example')).toBe(false);
  });
});
