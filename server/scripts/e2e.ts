/**
 * End-to-end simulation of a real event: 30 players on Socket.IO + TV display + host.
 *   BASE_URL=http://localhost:8081 E2E_ADMIN_EMAIL=... E2E_ADMIN_PASSWORD=... npm run e2e
 */
import { io, type Socket } from 'socket.io-client';
import { HttpClient } from './lib/client';
import { verifyPattern, ticketNumbers, type Grid, type PatternCode } from '../src/game/engine';

const BASE = process.env.BASE_URL ?? 'http://localhost:8081';
const EMAIL = process.env.E2E_ADMIN_EMAIL ?? '';
const PASSWORD = process.env.E2E_ADMIN_PASSWORD ?? '';
const N = Number(process.env.E2E_PLAYERS ?? 30);
const NAMES = ['Lan', 'Minh', 'Hoa', 'Tuan', 'Mai', 'Duc', 'Linh', 'Quang', 'Thao', 'Bao', 'Ngoc', 'Huy', 'Trang', 'Khanh', 'Phuong', 'Long', 'Yen', 'Son', 'Ha', 'Vy', 'Nam', 'Thu', 'Dung', 'Anh', 'Kim', 'Tam', 'Hung', 'Chi', 'Loan', 'Viet'];

let failures = 0;
const results: string[] = [];
function check(cond: boolean, msg: string) {
  results.push(`${cond ? 'PASS' : 'FAIL'}  ${msg}`);
  if (!cond) failures++;
  console.log(`${cond ? '  ✔' : '  ✘'} ${msg}`);
}

function connect(auth: Record<string, unknown>, cookie?: string): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const s = io(BASE, { path: '/socket.io', auth, transports: ['websocket'], extraHeaders: cookie ? { cookie } : undefined, forceNew: true, reconnection: false });
    const t = setTimeout(() => reject(new Error('socket timeout')), 5000);
    s.once('hello', () => { clearTimeout(t); resolve(s); });
    s.once('connect_error', (e) => { clearTimeout(t); reject(e); });
  });
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

interface Player { name: string; http: HttpClient; sock: Socket | null; grid: Grid; ticket: number; recovery: string; seen: number[]; announcements: string[]; claimed: Set<PatternCode> }

async function main() {
  console.log(`E2E against ${BASE} with ${N} players\n`);
  const host = new HttpClient(BASE);
  check((await host.post('/api/host/login', { email: EMAIL, password: PASSWORD })).status === 200, 'host logs in');
  const created = await host.post('/api/host/games', { name: 'E2E — Bingo Night', maxPlayers: 30, patterns: ['ONE_LINE', 'TWO_LINES', 'FOUR_CORNERS', 'FULL_HOUSE'] });
  check(created.status === 201, 'host creates game');
  const gameId = created.data.id;
  let hs = (await host.get(`/api/host/games/${gameId}`)).data;
  const { pin } = hs;
  check(/^\d{6}$/.test(pin), `6-digit PIN generated (${pin.replace(/\d/g, '•')})`);
  const qr = await host.get(`/api/host/games/${gameId}/qr.svg`);
  check(qr.status === 200 && String(qr.data).includes('<svg'), 'QR code generated for join URL');

  const hostSock = await connect({ role: 'host', gameId }, host.cookieHeader());
  const tvSock = await connect({ role: 'tv', token: hs.game.displayToken });
  let hostPlayerCount = 0, tvPlayerCount = 0;
  hostSock.on('players:update', (p) => { hostPlayerCount = Math.max(hostPlayerCount, p.count); });
  tvSock.on('players:count', (p) => { tvPlayerCount = Math.max(tvPlayerCount, p.count); });
  const tvCalls: number[] = [], hostCalls: number[] = [], tvWinners: string[] = [];
  tvSock.on('number:called', (p) => tvCalls.push(p.number));
  hostSock.on('number:called', (p) => hostCalls.push(p.number));
  tvSock.on('winner:announced', (p) => tvWinners.push(`${p.playerName}:${p.pattern}`));
  let tvStatus = 'LOBBY';
  tvSock.on('game:update', (p) => { if (p.status) tvStatus = p.status; });
  const claimQueue: number[] = [];
  hostSock.on('claim:new', (p) => { if (p.status === 'PENDING' && p.valid) claimQueue.push(p.id); });

  // ---- 30 players join simultaneously via the QR join link (game code + PIN) ----
  const t0 = Date.now();
  const joins = await Promise.all(Array.from({ length: N }, async (_, i) => {
    const http = new HttpClient(BASE);
    const r = await http.post('/api/player/join', { pin, name: `${NAMES[i % NAMES.length]} ${String.fromCharCode(65 + Math.floor(i / NAMES.length))}`, gameCode: hs.game.code });
    return { http, r, i };
  }));
  check(joins.every((j) => j.r.status === 201), `${N} players join concurrently (${Date.now() - t0} ms)`);
  const players: Player[] = [];
  for (const j of joins) {
    const st = (await j.http.get('/api/player/state')).data;
    const sock = await connect({ role: 'player' }, j.http.cookieHeader());
    const p: Player = { name: st.me.name, http: j.http, sock, grid: st.ticket.grid, ticket: st.ticket.number, recovery: j.r.data.recoveryCode, seen: [], announcements: [], claimed: new Set() };
    sock.on('number:called', (c) => p.seen.push(c.number));
    sock.on('winner:announced', (w) => p.announcements.push(`${w.playerName}:${w.pattern}`));
    players.push(p);
  }
  const overflow = await new HttpClient(BASE).post('/api/player/join', { pin, name: 'Player Thirty-One' });
  check(overflow.status === 409 && overflow.data.error.code === 'GAME_FULL', '31st player is refused (capacity limit 30)');
  await sleep(300);
  check(hostPlayerCount === N, `host dashboard received live participant count (${hostPlayerCount})`);
  check(tvPlayerCount === N, `TV display received live participant count (${tvPlayerCount})`);
  check(new Set(players.map((p) => JSON.stringify(p.grid))).size === N, 'every ticket layout is unique');
  check(new Set(players.map((p) => p.ticket)).size === N, 'every ticket number is unique');
  check(players.every((p) => p.grid[2][2] === 0), 'every ticket has the FREE centre');
  hs = (await host.get(`/api/host/games/${gameId}`)).data;
  check(hs.players.filter((p: any) => p.online).length === N, `host sees all ${N} players online`);

  // ---- start ----
  const startEvents = Promise.all(players.map((p) => new Promise((r) => p.sock!.once('game:update', r))));
  check((await host.post(`/api/host/games/${gameId}/status/start`)).status === 200, 'host starts the game');
  await Promise.race([startEvents, sleep(3000)]);
  check(tvStatus === 'IN_PROGRESS', 'TV notified that the game started');

  // ---- calling loop ----
  const officialCalls: number[] = [];
  const latencies: number[] = [];
  let doubleClickChecked = false, reconnectChecked = false, invalidClaimChecked = false, recoveryChecked = false;
  const dropped: Player[] = [];
  const winnersConfirmed: { name: string; pattern: string }[] = [];
  const patterns: PatternCode[] = ['ONE_LINE', 'TWO_LINES', 'FOUR_CORNERS', 'FULL_HOUSE'];
  const won = new Set<PatternCode>();
  let marksSaved = 0;

  for (let call = 0; call < 75 && !won.has('FULL_HOUSE'); call++) {
    if (call === 3 && !doubleClickChecked) {
      const two = await Promise.all([0, 1].map(() => host.post(`/api/host/games/${gameId}/call`, { expectedCalls: officialCalls.length })));
      check(two.filter((r) => r.status === 200).length === 1 && two.some((r) => r.status === 409), 'accidental double-click on "Call next" produces only one number');
      const ok = two.find((r) => r.status === 200)!;
      officialCalls.push(ok.data.number);
      doubleClickChecked = true;
    } else {
      const sent = Date.now();
      const r = await host.post(`/api/host/games/${gameId}/call`, { expectedCalls: officialCalls.length });
      if (r.status !== 200) { check(false, `call ${call + 1} failed: ${JSON.stringify(r.data)}`); break; }
      officialCalls.push(r.data.number);
      // wait for every connected player to receive it
      const connected = players.filter((p) => p.sock);
      for (let w = 0; w < 100 && !connected.every((p) => p.seen.at(-1) === r.data.number); w++) await sleep(10);
      latencies.push(Date.now() - sent);
    }
    const n = officialCalls.at(-1)!;

    // Network-loss simulation: 5 players drop at call 10, come back after 3 more calls.
    if (officialCalls.length === 10) {
      for (const p of players.slice(5, 10)) { p.sock!.close(); p.sock = null; dropped.push(p); }
    }
    if (officialCalls.length === 13 && !reconnectChecked) {
      for (const p of dropped) {
        p.sock = await connect({ role: 'player' }, p.http.cookieHeader());
        p.sock.on('number:called', (c) => p.seen.push(c.number));
        p.sock.on('winner:announced', (w) => p.announcements.push(`${w.playerName}:${w.pattern}`));
      }
      const states = await Promise.all(dropped.map((p) => p.http.get('/api/player/state')));
      const allSynced = states.every((s) => JSON.stringify(s.data.called.map((c: any) => c.number)) === JSON.stringify(officialCalls));
      const marksKept = states.every((s, i) => JSON.stringify([...s.data.marks].sort((a: number, b: number) => a - b)) === JSON.stringify([...markedBy(dropped[i])].sort((a, b) => a - b)));
      check(allSynced, '5 players who lost connection re-synced all missed numbers after reconnecting');
      check(marksKept, 'their manual marks were preserved across the disconnect');
      reconnectChecked = true;
    }

    // Each connected player manually taps the number if it is on their ticket.
    await Promise.all(players.map(async (p) => {
      if (!p.sock) return; // offline players can't tap until they reconnect
      const toMark = ticketNumbers(p.grid).filter((x) => officialCalls.includes(x) && !markedBy(p).has(x));
      for (const x of toMark) {
        const r = await p.http.post('/api/player/marks', { number: x, marked: true });
        if (r.status === 200) { markedBy(p).add(x); marksSaved++; }
      }
    }));

    // Deliberate invalid claim + marking an uncalled number.
    if (officialCalls.length === 5 && !invalidClaimChecked) {
      const p = players[0];
      const r = await p.http.post('/api/player/claims', { pattern: 'FULL_HOUSE' });
      check(r.status === 200 && r.data.claim.status === 'PENDING', 'premature Full House claim goes to the host as pending');
      const early = (await host.get(`/api/host/games/${gameId}`)).data.claims.find((c: any) => c.pattern === 'FULL_HOUSE' && c.status === 'PENDING');
      check(!!early && early.detail.valid === false, 'host sees the server flag the premature claim as not complete');
      const rej = await host.post(`/api/host/games/${gameId}/claims/${early.id}/dismiss`, {});
      check(rej.status === 200, 'host rejects the wrong claim');
      const relock = await p.http.post('/api/player/claims', { pattern: 'FULL_HOUSE' });
      check(relock.status === 409 && relock.data.error.code === 'CLAIM_LOCKED', 'a wrongly claimed prize cannot be claimed again');
      p.claimed.add('FULL_HOUSE');
      const uncalled = ticketNumbers(p.grid).find((x) => !officialCalls.includes(x))!;
      const m = await p.http.post('/api/player/marks', { number: uncalled, marked: true });
      check(m.status === 200 && Array.isArray(m.data.marks) && m.data.marks.includes(uncalled), 'marking an uncalled number is allowed');
      invalidClaimChecked = true;
    }

    // Session recovery on a "new phone" at call 20.
    if (officialCalls.length === 20 && !recoveryChecked) {
      const p = players[12];
      const before = (await p.http.get('/api/player/state')).data;
      const phone2 = new HttpClient(BASE);
      const r = await phone2.post('/api/player/recover', { pin, name: p.name, recoveryCode: p.recovery });
      const after = (await phone2.get('/api/player/state')).data;
      check(r.status === 200 && JSON.stringify(after.ticket) === JSON.stringify(before.ticket) && JSON.stringify(after.marks) === JSON.stringify(before.marks), 'player recovers the same ticket and marks on a new device');
      p.sock?.close();
      p.http = phone2;
      p.sock = await connect({ role: 'player' }, phone2.cookieHeader());
      p.sock.on('number:called', (c) => p.seen.push(c.number));
      p.sock.on('winner:announced', (w) => p.announcements.push(`${w.playerName}:${w.pattern}`));
      recoveryChecked = true;
    }

    // Players who completed a pattern press "Claim".
    const called = new Set(officialCalls);
    const claimers = players.flatMap((p) => patterns.filter((pt) => !won.has(pt) && !p.claimed.has(pt) && verifyPattern(pt, p.grid, called).valid).map((pt) => ({ p, pt })));
    const claimRes = await Promise.all(claimers.map(async ({ p, pt }) => { p.claimed.add(pt); return { p, pt, r: await p.http.post('/api/player/claims', { pattern: pt }) }; }));
    for (const c of claimRes) if (c.r.data.claim?.status !== 'PENDING') check(false, `valid claim by ${c.p.name} for ${c.pt} was not verified: ${JSON.stringify(c.r.data)}`);
    if (claimRes.length) {
      await sleep(150);
      // Host reviews claims in order and confirms them.
      hs = (await host.get(`/api/host/games/${gameId}`)).data;
      const pending = hs.claims.filter((c: any) => c.status === 'PENDING' && c.detail.valid).sort((a: any, b: any) => a.callsAtClaim - b.callsAtClaim);
      check(pending.length === claimRes.length && claimQueue.length >= claimRes.length, `host received ${claimRes.length} valid claim(s) live on call ${officialCalls.length} (${[...new Set(claimRes.map((c) => c.pt))].join(', ')})`);
      let usedDraw = false;
      for (const c of pending) {
        if (won.has(c.pattern)) continue; // a random draw already settled this prize
        const r = await host.post(`/api/host/games/${gameId}/claims/${c.id}/confirm`);
        if (r.status === 200) { winnersConfirmed.push({ name: c.playerName, pattern: c.pattern }); won.add(c.pattern); }
        else if (r.data.error?.code === 'NEEDS_DRAW') {
          const d = await host.post(`/api/host/games/${gameId}/draw`, { pattern: c.pattern });
          check(d.status === 200 && d.data.draw.winners.length >= 1, `tied claims for ${c.pattern} were settled by a random draw`);
          for (const name of d.data.draw?.winners ?? []) winnersConfirmed.push({ name, pattern: c.pattern });
          won.add(c.pattern);
          usedDraw = true;
        }
        else check(false, `confirm failed ${JSON.stringify(r.data)}`);
      }
      claimQueue.length = 0;
      await sleep(250);
      if (usedDraw) { claimQueue.length = 0; continue; }
      const lastWinner = winnersConfirmed.at(-1)!;
      const key = `${lastWinner.name}:${lastWinner.pattern}`;
      check(tvWinners.includes(key), `TV displayed winner announcement: ${lastWinner.name} — ${lastWinner.pattern}`);
      check(players.filter((p) => p.sock).every((p) => p.announcements.includes(key)), 'every connected player received the winner announcement');
    }
    void n;
  }

  // ---- after the game ----
  check(tvCalls.length === officialCalls.length && JSON.stringify(tvCalls) === JSON.stringify(officialCalls), `TV received all ${officialCalls.length} calls live, in order`);
  check(JSON.stringify(hostCalls) === JSON.stringify(officialCalls), 'host dashboard received all calls live, in order');
  check(new Set(officialCalls).size === officialCalls.length && officialCalls.every((x) => x >= 1 && x <= 75), 'no number was called twice; all within 1–75');
  const always = players.slice(0, 5).concat(players.slice(13));
  check(always.every((p) => JSON.stringify(p.seen) === JSON.stringify(officialCalls)), 'players who stayed connected received every call in order');
  check(won.has('ONE_LINE') && won.has('TWO_LINES') && won.has('FOUR_CORNERS') && won.has('FULL_HOUSE'), `all four patterns were won and confirmed (${winnersConfirmed.length} winner records)`);

  // Late claim for an already-won pattern after more numbers is rejected.
  const late = players.find((p) => !p.claimed.has('ONE_LINE') && verifyPattern('ONE_LINE', p.grid, new Set(officialCalls)).valid);
  if (late) {
    const r = await late.http.post('/api/player/claims', { pattern: 'ONE_LINE' });
    check(r.status === 409 && r.data.error?.code === 'ALREADY_WON', 'late One Line claim after it was already won is refused');
  }

  const complete = await host.post(`/api/host/games/${gameId}/status/complete`);
  check(complete.status === 200, 'host completes the game');
  await sleep(200);
  check(tvStatus === 'COMPLETED', 'TV switched to the results screen state');
  const afterCall = await host.post(`/api/host/games/${gameId}/call`, { expectedCalls: officialCalls.length });
  check(afterCall.status === 409, 'no more calls after completion');
  const afterClaim = await players[0].http.post('/api/player/claims', { pattern: 'ONE_LINE' });
  check(afterClaim.status === 409, 'no more claims after completion');
  const results = (await host.get(`/api/host/games/${gameId}/results`)).data;
  const resultWinners = results.patterns.reduce((a: number, p: any) => a + p.winners.length, 0);
  check(resultWinners === winnersConfirmed.length, `results screen lists ${resultWinners} confirmed winner(s)`);
  const tvState = (await new HttpClient(BASE).get(`/api/tv/${hs.game.displayToken}/state`)).data;
  check(tvState.game.status === 'COMPLETED' && tvState.pin === null, 'TV state is COMPLETED and no longer exposes the PIN');
  check(!JSON.stringify(tvState).match(/recovery|token|grid|email/i), 'TV state contains no private player/host data');

  // Server-side audit of winners vs official calls.
  for (const p of results.patterns) {
    for (const w of p.winners) {
      const pl = players.find((x) => x.name === w.playerName)!;
      const v = verifyPattern(p.code, pl.grid, new Set(officialCalls.slice(0, w.callsAtWin)));
      if (!v.valid) check(false, `winner ${w.playerName} ${p.code} does not verify`);
    }
  }
  check(true, 'every recorded winner re-verifies against the official calls at the time of the win');

  latencies.sort((a, b) => a - b);
  console.log(`\nCalls: ${officialCalls.length}; manual marks saved: ${marksSaved}; winners: ${winnersConfirmed.map((w) => `${w.name} (${w.pattern})`).join(', ')}`);
  console.log(`Call → all ${N} phones latency: median ${latencies[Math.floor(latencies.length / 2)]} ms, p95 ${latencies[Math.floor(latencies.length * 0.95)]} ms, max ${latencies.at(-1)} ms`);
  for (const p of players) p.sock?.close();
  hostSock.close(); tvSock.close();
  console.log(`\nE2E RESULT: ${failures === 0 ? 'ALL CHECKS PASSED' : `${failures} CHECK(S) FAILED`} (${resultsCount()} checks)`);
  process.exit(failures ? 1 : 0);
}

const marked = new WeakMap<Player, Set<number>>();
function markedBy(p: Player) { let s = marked.get(p); if (!s) { s = new Set(); marked.set(p, s); } return s; }
function resultsCount() { return results.length; }

main().catch((e) => { console.error(e); process.exit(1); });
