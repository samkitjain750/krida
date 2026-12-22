/**
 * Captures real screenshots of the running app with headless Chrome (Playwright).
 *   BASE_URL=http://localhost:8081 E2E_ADMIN_EMAIL=... E2E_ADMIN_PASSWORD=... CHROME_PATH=/usr/bin/google-chrome npx tsx scripts/screenshots.ts
 */
import path from 'node:path';
import fs from 'node:fs';
import { chromium, type Page } from 'playwright-core';
import { HttpClient } from './lib/client';
import { verifyPattern } from '../src/game/engine';

const BASE = process.env.BASE_URL ?? 'http://localhost:8081';
const OUT = process.env.OUT_DIR ?? path.resolve(import.meta.dirname, '../../screenshots');
const EMAIL = process.env.E2E_ADMIN_EMAIL!;
const PASSWORD = process.env.E2E_ADMIN_PASSWORD!;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const GUESTS = ['Minh Pham', 'Hoa Tran', 'Tuan Le', 'Mai Do', 'Duc Vo', 'Linh Bui', 'Quang Ho', 'Thao Ngo', 'Bao Dang', 'Ngoc Ly', 'Huy Truong', 'Trang Vu', 'Khanh Ha', 'Phuong Mai', 'Long Dinh', 'Yen Lam', 'Son Cao', 'Vy Phan', 'Nam Duong', 'Thu Trinh', 'Margaret Wilson', 'Robert Chen', 'Susan Clarke'];

async function shot(page: Page, name: string) {
  await sleep(900);
  const file = path.join(OUT, name);
  await page.screenshot({ path: file, fullPage: false });
  console.log('saved', file);
}

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome', args: ['--no-sandbox', '--disable-dev-shm-usage', '--autoplay-policy=no-user-gesture-required'] });

  // Welcome page (mobile + desktop)
  const mobile = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const welcome = await mobile.newPage();
  await welcome.goto(`${BASE}/`, { waitUntil: 'networkidle' });
  await shot(welcome, '01-welcome-mobile.png');
  const desk = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const welcomeD = await desk.newPage();
  await welcomeD.goto(`${BASE}/`, { waitUntil: 'networkidle' });
  await shot(welcomeD, '01-welcome-desktop.png');

  // Host signs in through the real login form and creates a game in the UI.
  const hostCtx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  const hostPage = await hostCtx.newPage();
  await hostPage.goto(`${BASE}/host/login`, { waitUntil: 'networkidle' });
  await hostPage.fill('#email', EMAIL);
  await hostPage.fill('#password', PASSWORD);
  await hostPage.click('button[type=submit]');
  await hostPage.waitForURL(`${BASE}/host`);
  await hostPage.fill('#gname', 'Family Bingo Night');
  await hostPage.click('button[type=submit]');
  await hostPage.waitForURL(/\/host\/games\/\d+/);
  const gameId = Number(hostPage.url().split('/').pop());
  const host = new HttpClient(BASE);
  await host.post('/api/host/login', { email: EMAIL, password: PASSWORD });
  const hs = (await host.get(`/api/host/games/${gameId}`)).data;
  const pin: string = hs.pin;

  // TV display — lobby with QR + PIN
  const tvCtx = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
  const tv = await tvCtx.newPage();
  await tv.goto(`${BASE}/tv/${hs.game.displayToken}`, { waitUntil: 'networkidle' });

  // Player joins on a phone through the QR link
  const phone = await mobile.newPage();
  await phone.goto(hs.joinUrl.replace(/^https?:\/\/[^/]+/, BASE), { waitUntil: 'networkidle' });
  await phone.fill('#pin', pin);
  await phone.fill('#name', 'Lan Nguyễn');
  await shot(phone, '02-join-mobile.png');
  await phone.click('button[type=submit]');
  await phone.waitForURL(`${BASE}/play`);
  await shot(phone, '03-player-lobby-mobile.png');

  const guests: HttpClient[] = [];
  for (const g of GUESTS) { const c = new HttpClient(BASE); await c.post('/api/player/join', { pin, name: g, gameCode: hs.game.code }); guests.push(c); }
  await sleep(800);
  await shot(tv, '04-tv-lobby-1920x1080.png');
  await shot(hostPage, '05-host-lobby.png');

  // Start and call numbers
  await host.post(`/api/host/games/${gameId}/status/start`);
  const grids = await Promise.all(guests.map(async (c) => (await c.get('/api/player/state')).data.ticket.grid));
  const called: number[] = [];
  let claimed = false;
  for (let i = 0; i < 75; i++) {
    const r = await host.post(`/api/host/games/${gameId}/call`, { expectedCalls: called.length });
    called.push(r.data.number);
    const set = new Set(called);
    const idx = grids.findIndex((g) => verifyPattern('ONE_LINE', g, set).valid);
    if (called.length >= 16 && idx >= 0) {
      await guests[idx].post('/api/player/claims', { pattern: 'ONE_LINE' });
      claimed = true;
      break;
    }
  }
  console.log('calls', called.length, 'claim', claimed);

  // The phone player taps every called number on their ticket (real manual marking in the UI)
  await phone.reload({ waitUntil: 'networkidle' });
  const st = await (await phone.request.get(`${BASE}/api/player/state`)).json();
  for (const n of st.ticket.grid.flat().filter((x: number) => x && called.includes(x))) {
    await phone.click(`button[aria-label="${n}"]`);
    await sleep(120);
  }
  await phone.evaluate(() => window.scrollTo(0, 0));
  await shot(phone, '06-player-ticket-mobile.png');
  await phone.screenshot({ path: path.join(OUT, '06b-player-ticket-mobile-full.png'), fullPage: true });

  await hostPage.reload({ waitUntil: 'networkidle' });
  await shot(hostPage, '07-host-dashboard.png');
  await hostPage.screenshot({ path: path.join(OUT, '07b-host-dashboard-full.png'), fullPage: true });
  await shot(tv, '08-tv-in-progress-1920x1080.png');

  // Host confirms the claim → winner celebration on TV and phones
  const pending = (await host.get(`/api/host/games/${gameId}`)).data.claims.find((c: any) => c.status === 'PENDING');
  if (pending) {
    await host.post(`/api/host/games/${gameId}/claims/${pending.id}/confirm`);
    await sleep(1800);
    await shot(tv, '09-tv-winner-1920x1080.png');
    await shot(phone, '10-player-winner-mobile.png');
  }
  await sleep(500);
  await host.post(`/api/host/games/${gameId}/status/complete`);
  await sleep(1500);
  await tv.mouse.click(960, 540); // dismiss the winner overlay (it auto-closes after 12 s)
  await phone.mouse.click(195, 400);
  await shot(tv, '11-tv-results-1920x1080.png');
  await phone.reload({ waitUntil: 'networkidle' });
  await shot(phone, '12-player-results-mobile.png');
  await hostPage.reload({ waitUntil: 'networkidle' });
  await shot(hostPage, '13-host-results.png');

  // Installable app icons
  const iconCtx = await browser.newContext({ viewport: { width: 512, height: 512 } });
  const iconPage = await iconCtx.newPage();
  const svg = fs.readFileSync(path.resolve(import.meta.dirname, '../../client/public/icon.svg'), 'utf8');
  for (const size of [192, 512]) {
    await iconPage.setViewportSize({ width: size, height: size });
    await iconPage.setContent(`<html><body style="margin:0;background:#0B1B3A">${svg.replace('<svg ', `<svg width="${size}" height="${size}" `)}</body></html>`);
    await iconPage.screenshot({ path: path.resolve(import.meta.dirname, `../../client/public/icon-${size}.png`), omitBackground: false });
  }
  await browser.close();
}

main().catch((e) => { console.error(e); process.exit(1); });
