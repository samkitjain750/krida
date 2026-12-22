import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startServer } from './helpers';
import { config } from '../src/config';

const WEB = 'https://krida.test';
let srv: Awaited<ReturnType<typeof startServer>>;
const saved = config.clientOrigins;
beforeAll(async () => { srv = await startServer(); });
afterAll(async () => { config.clientOrigins = saved; await srv.close(); });
const get = (path: string, accept?: string, method = 'GET') => fetch(srv.base + path, { method, redirect: 'manual', headers: accept ? { accept } : {} });
const BROWSER = 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8';

describe('API host root, favicon and unknown paths', () => {
  it('browser visiting / is redirected to the web app when CLIENT_ORIGIN is set (GET and HEAD)', async () => {
    config.clientOrigins = [WEB];
    const r = await get('/', BROWSER);
    expect(r.status).toBe(302);
    expect(r.headers.get('location')).toBe(`${WEB}/`);
    const h = await get('/', BROWSER, 'HEAD');
    expect(h.status).toBe(302);
    expect(h.headers.get('location')).toBe(`${WEB}/`);
  });

  it('non-browser clients (or no CLIENT_ORIGIN) get a tiny JSON answer', async () => {
    config.clientOrigins = [WEB];
    for (const accept of [undefined, 'application/json', '*/*']) {
      const r = await get('/', accept);
      expect(r.status).toBe(200);
      expect(await r.json()).toEqual({ ok: true, name: 'Krida API' });
    }
    config.clientOrigins = [];
    const r = await get('/', BROWSER);
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ ok: true, name: 'Krida API' });
    expect((await get('/', BROWSER, 'HEAD')).status).toBe(200);
  });

  it('favicon.ico is an empty 204 with a long cache', async () => {
    const r = await get('/favicon.ico', 'image/avif,image/webp,*/*');
    expect(r.status).toBe(204);
    expect(r.headers.get('cache-control')).toMatch(/max-age=31536000/);
  });

  it('unknown paths answer JSON 404s, never Express\'s HTML "Cannot GET"', async () => {
    for (const p of ['/nope', '/robots.txt', '/api/nope']) {
      const r = await get(p, BROWSER);
      expect(r.status).toBe(404);
      expect(r.headers.get('content-type')).toMatch(/application\/json/);
      const body = await r.text();
      expect(body).not.toMatch(/Cannot GET/);
      expect(JSON.parse(body).error.code).toBe('NOT_FOUND');
    }
    const post = await fetch(srv.base + '/', { method: 'POST' });
    expect(post.status).toBe(404);
    expect((await post.json()).error.code).toBe('NOT_FOUND');
  });

  it('health is unchanged', async () => {
    const r = await get('/api/health', BROWSER);
    expect(r.status).toBe(200);
    expect((await r.json()).ok).toBe(true);
  });
});
