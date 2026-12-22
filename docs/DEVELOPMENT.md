# Krida – play together online

**Krida** is a website where friends and family play party games together, in the same room or from
different cities. Today it has two games – **Bingo** (75-ball, live) and **Mafia** (secret roles with a God
screen). The host runs the game from a laptop, a shared screen (TV, projector or a video call) shows the QR code,
PIN and the live game, and everyone plays on their own phone. The server checks every move.

Anyone can create a free host account at `/host/signup` (turn off with `HOST_SIGNUP_OPEN=false`).
Players still join with a PIN and never need an account. The same host can sign in on two devices, or
invite a co-host by email from a game’s dashboard.

* Live site: **https://krida.socialsolicitor.tech** (website) + **https://krida-api.socialsolicitor.tech** (API)
* Production deployment: **[deploy/DEPLOY.md](deploy/DEPLOY.md)**

The sections below describe the Bingo module first, then Mafia.

| Experience | URL | Who |
|---|---|---|
| Welcome page | `/` | everyone |
| Join (QR target) | `/join?game=CODE` | players – enter 6-digit PIN + name |
| Recover ticket | `/recover` | players who changed phone / cleared the browser |
| Player ticket | `/play` | players |
| Host login | `/host/login` | host |
| Host Bingo games list / create | `/host/bingo` (`/host` redirects here) | host |
| Host Bingo dashboard | `/host/bingo/game?id=` (or `/host/bingo/:id`) | host |
| TV / projector display | `/tv/:displayToken` (button "TV display" on the dashboard) | public screen |

---

## 1. How an event night works

1. Host opens `https://your-domain/host/login`, signs in, **Create game** (name, participant limit – default 30 –, winning patterns, how many winners each prize can have, and whether winners must be unique).
2. Host clicks **TV display** and drags that tab to the TV / projector (press the ⛶ button bottom-right for full screen; 🔊 turns on spoken numbers).
3. The TV shows a **QR code** and the **6-digit PIN**. Guests scan, type the PIN and their name → each gets a unique ticket and a 4-digit recovery code.
4. The host watches the lobby fill up (live count + names), can toggle **Joining open**, change the limit or patterns, then presses **Start game** (joining closes automatically).
5. **Call next number** – the number appears instantly on the TV, every phone and the dashboard. **Repeat** re-shows/announces the last number without calling a new one. **Pause / Resume** at any time.
6. Guests tap numbers on their ticket (marking is 100 % manual; any number can be marked even if it has not been called yet, so a premature or wrong mark can lead to a rejected claim; FREE is always marked). Only the current number is shown — recent numbers are hidden so players listen more carefully.
7. Guests can press **Claim** on any prize at any time, even if their ticket is not really complete. The claim goes to the host as pending; the guest is only told "Claim sent! The host is checking it". The server also checks the ticket against the official called numbers and shows the host a hint ("looks correct" or "not complete, still not called: …").
   * If the host **rejects** a wrong claim, that guest can never claim the same prize again in this game (other prizes stay open).
   * A claim the server flags as not complete cannot be confirmed; it can only be rejected.
   * Whenever someone claims, a banner appears on the TV and every phone ("Priya is calling Full House!"). The host can **reject and announce** a wrong claim, which shows a "not correct, the prize is still open" banner to everyone.
   * If more correct claims arrive between the same two number calls than there are places left (for example 3 players for the last place), the host presses **Start the random draw**. The server picks the winners with a secure random generator and the TV, phones and host screen all play the same animated draw.
8. Host presses **Confirm & announce** on a correct claim → the TV and all phones show a full-screen winner celebration.
9. **Complete** ends the game → final results on TV, phones and dashboard.

Winning patterns (host can enable/disable each before starting and type how many winners each prize can have): **One Line** (any row or column), **Two Lines** (any two rows or columns), **Four Corners**, **Full House** (all 24 numbers). Diagonals never count – the create screen, player phones and TV use the same wording.
A pattern stays open until it reaches the host’s winner limit. If **unique winners** is on, each player can win only one prize; if it is off, the same person can win more than one type (for example One Line and Full House).

---

## 2. Tech stack

* **Frontend:** React 19 + TypeScript + Vite + Tailwind CSS v4 + shadcn/ui-style components (Radix primitives, `components.json` included), lucide icons, Socket.IO client, PWA manifest + service worker.
* **Backend:** Node.js (≥ 20; tested on 24) + Express 5 + TypeScript + Socket.IO 4, Zod validation, bcrypt password hashing, helmet, express-rate-limit, `qrcode`.
* **Database:** MySQL 8 (tested on MySQL Community Server 8.4.7) via `mysql2`, SQL migrations, foreign keys, unique constraints and transactions with row locks.
* **Tests:** Vitest unit + integration tests, plus a 30-player Socket.IO end-to-end simulation and a Playwright screenshot script.

```
krida/
├── client/                 React app (Vite)
│   ├── src/components/ui   shadcn/ui components (button, card, dialog, input, switch, …)
│   ├── src/components/game Ticket, NumberBoard, CalledBall, Celebration, ResultsView
│   ├── src/pages           Welcome, Join, Recover, Play, HostLogin, HostHome, HostGame, Tv
│   └── src/hooks/useLive   REST + Socket.IO live-state hook (auto re-sync on reconnect)
├── server/
│   ├── src/game/engine.ts  pure Bingo engine (tickets, crypto shuffle, pattern verification, state machine)
│   ├── src/services        games, players, claims, admins (all DB logic, transactions)
│   ├── src/routes          REST API (host + public/player/TV)
│   ├── src/realtime        Socket.IO server (push-only), rooms, presence
│   ├── src/db/migrations   001_init.sql, 002_winner_settings.sql
│   ├── test/               Vitest suites
│   └── scripts/            e2e.ts (30-player simulation), screenshots.ts
├── deploy/               production set-up: nginx, PM2/systemd, env example, deploy + backup scripts, DEPLOY.md
├── Dockerfile, docker-compose.yml, .env.example
└── screenshots/
```

### Database tables
`admins`, `admin_sessions` (hashed host session tokens), `games`, `players`, `tickets`, `called_numbers`, `player_marks`,
`winning_patterns`, `win_claims`, `game_winners`, `audit_logs` (+ `schema_migrations`).
Key constraints: `tickets(game_id, layout_hash)` unique (no duplicate layouts per game), `tickets(player_id)` unique (one ticket per player),
`called_numbers(game_id, number)` and `(game_id, sequence_no)` unique (a number can never be called twice),
`player_marks(ticket_id, number)` unique, `game_winners(game_id, pattern_id, player_id)` and `(claim_id)` unique (no duplicate winners),
`players(game_id, name_key)` unique.

### Security summary
* Host passwords: bcrypt (cost 12). Sessions: random 256-bit tokens in **HttpOnly** cookies (`SameSite=Strict` for host, `Lax` for players, `Secure` when `COOKIE_SECURE=true`); only SHA-256 hashes are stored. Logout revokes the session.
* Game PIN stored as HMAC-SHA256 (lookup) + AES-256-GCM (so host/TV can display it). Player recovery codes stored as HMAC.
* CSRF: every state-changing API call needs the `X-Krida-Request: 1` header, which a browser only sends cross-origin after a CORS preflight. CORS allows exactly the origins in `CLIENT_ORIGIN` (with credentials); write requests from any other `Origin` get `403`, and Socket.IO refuses other origins too.
* Rate limits (built for a whole room sharing one venue Wi-Fi IP):
  * **Join / recover:** only *wrong* guesses (404s) are counted. A request with a PIN of a live game is never blocked, so 50 phones joining at once all get in. Wrong PINs: 300 per 10 min per IP (Bingo and Mafia counted separately). Wrong recovery codes: 10 per 10 min per game + PIN + name.
  * **Host login:** failures are counted per email + IP (10 / 15 min) and per email (100 / hour). Above the limit, one attempt every 30 s is still checked, so the right password gets in without waiting 15 minutes. A successful login clears the counter.
  * Claims 20 / min / player, marking 240 / min / player, practice links 120 / 10 min, global API 1500 / min / IP.
  * A refusal is `429` with a `Retry-After` header and a plain-language message.
* **Games shown to players** (host home page → "Games shown to players"): one switch per game, stored in `site_settings` (migration `006_site_settings.sql`, applied automatically on start; defaults **Bingo shown, Mafia hidden**). A hidden game is left off the landing page, `/mafia` redirects to `/`, and **new** joins (`POST /api/player/join`, `POST /api/mafia/join`) get `403 GAME_HIDDEN` "This game isn't open right now". Players already in a game, recovery, the TV and every host / God / practice tool keep working. API: `GET /api/site/games` (public) → `{ "bingo": true, "mafia": false }`; `GET`/`PUT /api/host/site/games` (host, body e.g. `{ "mafia": true }`). Changes are written to the audit log (`SITE_GAMES_VISIBILITY`).
* Results export: `GET /api/host/games/:id/results.csv` (Bingo) and `GET /api/mafia/host/games/:id/results.csv` (Mafia) – host only, UTF-8 with BOM so Excel shows accented names correctly; cells starting with = + - @ are prefixed with `'` (no formula injection). Deleting a game is still permanent, so download the CSV first (the delete dialog offers it).
* Data retention: every 6 h the server deletes expired/revoked host sessions older than 7 days and blanks IP addresses in audit logs and Mafia events older than `IP_RETENTION_DAYS` (default 30).
* Request log: one line per API request that changes something, fails (≥ 400) or is slow (> 1 s); tokens in URLs are masked. Turn off with `LOG_REQUESTS=false`.
* Zod validation on every input; parameterised SQL only; helmet CSP; JSON body limit 16 KB.
* Authorization: a host can only see/control games they created; players can only read/mark their own ticket; the TV display is read-only, uses an unguessable 32-char token, and never receives private player or host data (no tickets, marks, IDs, recovery codes, host details — only the PIN while joining is open, player count, called numbers and winner names).
* Call order: shuffled server-side with `crypto.randomInt` (Fisher–Yates) at game creation, stored in the DB, never sent to any client. "Remaining numbers" on the dashboard are shown sorted, not in call order.
* Call-next double-click protection: the client sends `expectedCalls`; the server locks the game row and refuses a second call for the same count (plus a short UI cool-down).
* Claims: every claim is stored as PENDING with the server's check against `called_numbers` (client marks are never proof) and reviewed by the host; a host-rejected claim locks that prize for that player. Serialised per pattern with `SELECT … FOR UPDATE` under READ COMMITTED isolation, duplicates refused. Migration `003_pending_claims.sql` adds the PENDING status.
* Audit log of host logins/logouts, game creation/settings/state changes, every number call/repeat, joins, recoveries, claims, confirmations, dismissals and announcements (host dashboard API: `GET /api/host/games/:id/audit`).

### Real-time & reconnection
Socket.IO is **push-only**: all changes go through the validated REST API and database transaction first, then are broadcast to rooms
(`host`, `tv`, `players`, per-player). On every (re)connect, network "online" event, tab focus and every 15–20 s, clients re-fetch the full
state from the API, so a phone that lost Wi-Fi catches up on every missed number, keeps its marks, and never loses confirmed winners.
A "Reconnecting…" badge is shown while offline.

---

## 3. Local setup

Requirements: **Node.js 20+**, **MySQL 8**.

```bash
# 1. MySQL: create database + user (adjust password)
mysql -uroot -p -e "CREATE DATABASE krida CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;
  CREATE USER 'krida'@'localhost' IDENTIFIED BY 'change-me';
  GRANT ALL ON krida.* TO 'krida'@'localhost';"
# (for tests also: CREATE DATABASE krida_test; GRANT ALL ON krida_test.* TO 'krida'@'localhost';)

# 2. Configure
cp .env.example .env
#   set DB_PASSWORD, APP_SECRET (openssl rand -hex 32), ADMIN_EMAIL
#   CLIENT_DIST=../client/dist makes the API serve the built website too (one address, simplest locally)
ln -s ../.env server/.env        # the server reads .env from its working directory

# 3. Install, build, run
npm run install:all
npm run build
npm start                        # runs migrations + seeds the host account; serves the API (+ the website if CLIENT_DIST is set)
# → http://localhost:8080
```

The first start creates the host account from `ADMIN_EMAIL`. If `ADMIN_PASSWORD` is empty, a strong password is generated and written to
`ADMIN_CREDENTIALS_FILE` (never printed to logs). To change a password (or add another host) later:
`npm --prefix server run set-host-password -- you@example.com` – it asks for the new password twice (hidden) and signs that host out everywhere.

**Development with hot reload:** `npm run dev:server` (port 8080) and `npm run dev:client` (Vite on 5174, proxies `/api` and `/socket.io`).

### Testing on phones over local Wi-Fi
With `CLIENT_DIST` set, set `PUBLIC_URL=http://<laptop-LAN-IP>:8080` and `COOKIE_SECURE=false`, restart, make sure the firewall allows port 8080, and join from a phone on the same Wi-Fi.
(Hotel/guest Wi-Fi often blocks device-to-device traffic – for the real event use public hosting below.)

### Environment variables
| Variable | Default | Purpose |
|---|---|---|
| `NODE_ENV` | development | `production` in real deployments |
| `PORT` / `HOST` | 8080 / 0.0.0.0 | listen address |
| `CLIENT_ORIGIN` | – | the website's exact origin(s), comma-separated, e.g. `https://krida.socialsolicitor.tech`. Enables CORS with credentials for these origins only, is checked on Socket.IO connections, and is used for join links / QR codes |
| `API_PUBLIC_URL` | request host | this API's public URL (practice-player links), e.g. `https://krida-api.socialsolicitor.tech` |
| `PUBLIC_URL` | request host | single-address set-ups only: base URL for join links when `CLIENT_ORIGIN` is empty |
| `TRUST_PROXY` | – | set `1` behind a reverse proxy / PaaS so HTTPS and client IPs are detected |
| `COOKIE_SECURE` | true in production | `Secure` cookies (requires HTTPS) |
| `DB_HOST` `DB_PORT` `DB_USER` `DB_PASSWORD` `DB_NAME` | 127.0.0.1 / 3306 / bingo / – / krida | MySQL connection (all connections use UTC) |
| `DB_POOL_SIZE` | 10 | MySQL connections per API process |
| `APP_SECRET` | **required** (≥ 32 chars) | key for PIN HMAC/encryption and recovery codes. Keep it stable – changing it invalidates existing PINs |
| `ADMIN_EMAIL` `ADMIN_NAME` `ADMIN_PASSWORD` | – | initial host account (seeded on start) |
| `ADMIN_CREDENTIALS_FILE` | ./ADMIN_CREDENTIALS.txt | where a generated host password is written (mode 600) |
| `ENV_FILE` | – | extra settings file(s) read before `./.env`, comma-separated, `~` allowed – e.g. `~/db.env` holding `DB_PASSWORD` |
| `CLIENT_DIST` | – (API only) | optional: also serve the built website from the API (single-address / local use) |
| `RATE_LIMIT_DISABLED` | false | only for load tests |
| `IP_RETENTION_DAYS` | 30 | IP addresses in logs are blanked after this many days |
| `LOG_REQUESTS` | true | `false` turns off the one-line API request log |

---

## 4. Tests

```bash
# unit + integration (uses database krida_test – it is wiped on each run)
npm test

# 30-player end-to-end simulation against a running server
BASE_URL=http://localhost:8080 E2E_ADMIN_EMAIL=host@… E2E_ADMIN_PASSWORD=… npm run e2e
#   (run it against a test instance; for a compressed-time run start that instance with RATE_LIMIT_DISABLED=true,
#    because 30 simulated phones from one IP exceed the per-IP API limit when numbers are called every few ms)

# screenshots (needs Chrome/Chromium)
BASE_URL=… E2E_ADMIN_EMAIL=… E2E_ADMIN_PASSWORD=… CHROME_PATH=/usr/bin/google-chrome npx --prefix server tsx server/scripts/screenshots.ts
```

Covered: ticket generation (2,000 random tickets: ranges, FREE, no duplicates), unique layouts (engine + DB constraint), shuffled 1–75 sequence,
calling all 75 with no repeats and stop at 75, double-click protection, repeat-last, manual marking rules (no auto-marking, only called numbers, own ticket only, FREE, persistence),
One Line / Two Lines / Four Corners / Full House verification (unit + API), invalid claims, injected marks not accepted as proof, duplicate & simultaneous claims,
shared win on the same call, late claims rejected, host dismiss, claims after completion, session recovery & session rotation, host-issued recovery codes,
host authentication / authorization / CSRF / rate limiting / logout, hashed secrets, HttpOnly cookies, state-machine transitions, capacity limit (36 concurrent joins → exactly 30),
TV privacy, Socket.IO live updates to players/TV/host, socket auth, reconnection after network loss, audit logs.

---

## 5. Deployment

**Production (CloudPanel: static site + Node API under PM2): see [deploy/DEPLOY.md](deploy/DEPLOY.md).** The website is plain static files
built with `VITE_API_URL=https://krida-api.socialsolicitor.tech` (it works on a static host without an SPA fallback); the API runs as one
Node process on 127.0.0.1:3008 behind CloudPanel's nginx.

The Docker option below is an alternative single-address set-up (website and API on one domain).

Phones must reach the site over the internet, so host it publicly with **HTTPS** (also needed for `Secure` cookies and for phone cameras to open the QR link smoothly).
Expect ~30 phones + 1 TV + 1 host per game: a 1 vCPU / 1 GB RAM server is plenty (the E2E run delivers each call to 30 phones in under 10 ms locally).

### Option A – VPS with Docker Compose (recommended; e.g. DigitalOcean, Hetzner, Lightsail, Vultr)
```bash
# on a fresh Ubuntu 22.04/24.04 server
curl -fsSL https://get.docker.com | sh
git clone <your repo> krida   # or upload & unzip the source archive
cd krida
cp .env.example .env
nano .env
#   DB_PASSWORD=<strong>  APP_SECRET=$(openssl rand -hex 32)  ADMIN_EMAIL=<you>
#   PUBLIC_URL=https://play.yourdomain.com  TRUST_PROXY=1  COOKIE_SECURE=true
#   DOMAIN=play.yourdomain.com
# DNS: create an A record play.yourdomain.com → server IP, then:
docker compose --profile https up -d --build
docker compose exec app cat /data/ADMIN_CREDENTIALS.txt   # generated host password (if ADMIN_PASSWORD was empty)
```
Caddy obtains a Let's Encrypt certificate automatically and proxies HTTP + WebSockets to the app. Without a domain you can test with
`docker compose up -d --build` on `http://SERVER_IP:8080` (set `COOKIE_SECURE=false`, `PUBLIC_URL=http://SERVER_IP:8080`).

Backups: `docker compose exec db mysqldump -ubingo -p krida > backup.sql`.

### Option B – VPS without Docker (Node + MySQL + nginx)
This is how krida.socialsolicitor.tech runs (on CloudPanel) – step by step in [deploy/DEPLOY.md](deploy/DEPLOY.md), with one-command
deploy scripts (health check + automatic rollback), a PM2 file, a nightly backup script, and example nginx / systemd files for servers
without CloudPanel. Run **one** API instance (Socket.IO rooms and presence are in-process).

### Option C – Managed platforms
Any host that runs a Docker image or a Node service with WebSockets works (Railway, Render, Fly.io, Google Cloud Run with session affinity …) together with a managed MySQL 8
(Railway MySQL, Aiven, PlanetScale-compatible MySQL, AWS RDS, DigitalOcean Managed MySQL). Use the `Dockerfile`, set the env vars from §3 (`TRUST_PROXY=1`, `COOKIE_SECURE=true`,
`PUBLIC_URL` = the platform URL or your domain), and keep it to a single instance. Serverless/edge functions (e.g. plain Vercel/Netlify functions) are **not** suitable because Socket.IO needs a long-running server.

### Event-day checklist
* Open the site on a phone over mobile data a day before (not only on your Wi-Fi).
* Host laptop: dashboard in one window, **TV display** in another on the TV (full screen). Spoken numbers: click 🔊 once on the TV page.
* Ask guests to keep the page open; if anyone loses their ticket: **Recover my ticket** (PIN + name + 4-digit code), or use the 🔑 button next to their name on the dashboard to give them a new code.
* After the event: **Complete** the game; results stay available on the dashboard.


## Test page

Development builds only (`npm run dev:client`; it is not included in production builds): open `/host/demo` (button **Test visuals** on the host pages) to preview the TV, a player's phone and the host dashboard, and to trigger every banner, the winner celebration and the random draw with buttons. It uses sample data and never touches a real game.

---

## Mafia (second game module)

Mafia lives next to Bingo in the same app, database, host login and Socket.IO server. Bingo is untouched apart from small, additive links (Welcome page card, “Mafia games” button on the host page). Design notes: `docs/ARCHITECTURE-MAFIA.md`.

### URLs
| Who | URL |
|---|---|
| Players (phones) | `/mafia` → `/mafia/join` (QR opens `/mafia/join?game=CODE`) → `/mafia/play` |
| God (host) | `/host/mafia` (set up + list) → `/host/mafia/:id` (God Mode) – same host login as Bingo |
| TV / projector | `/mafia/tv/:token` (button “Open TV” in God Mode) – public information only |

### How a game night works
1. **Set up** (`/host/mafia`): total players (6–30), Mafia / Doctor / Detective counts with a live role preview, timers and rules (doctor self-save, consecutive protection, tie rule, self-vote, vote change, Mafia chat, majority/unanimous Mafia decision).
2. **Join**: players scan the QR on the TV and type the 6-digit PIN + name. A phone that already played Bingo gets “Join as <name>”. Each player gets a 4-digit recovery code (“Recover my place”). Joining is blocked once the game starts. God can remove players, issue a new recovery code, or set the total to the number who actually joined.
3. **Start**: roles are assigned on the server (crypto-random Fisher–Yates). Each phone shows a private flip card; Mafia also see their teammates.
4. **Night** (God Mode): one big instruction at a time – *Everyone, close your eyes → Mafia wake… → Doctor… → Detective… → Everyone, wake up! → night result*. Buttons **Next / Previous / Repeat / Pause / Resume / End game**. Steps for roles with nobody alive are skipped automatically. Status chips show Waiting / Submitted; **Show secrets** shows God exactly who chose, protected and investigated whom (see “What God sees” below). Moving past an unfinished action requires an explicit override with a reason (Mafia: nobody attacked / use leading choice / God chooses; Doctor/Detective: continue without). Every override is in the history.
5. **Day**: the night result is announced (“Unfortunately, X has been eliminated. They were …” / “Nobody was eliminated last night.”), God starts the discussion timer, then voting.
6. **Voting**: private on phones; one vote per living player (change allowed if enabled). With Show secrets on, God sees every ballot live (who voted for whom). God closes voting (sees the totals privately), then reveals the totals to everyone. Tie → revote among the tied players → still tied: nobody is eliminated (or God decides with an audited tie override).
7. **Victory** is checked after every night, vote, manual eliminate and restore: Village wins when no Mafia are alive; Mafia win when living Mafia ≥ living non-Mafia. When the game ends (a team wins or God ends it) **every role is revealed automatically** – the TV and every phone show who was who. Roles are never shown to players or the TV before the game ends.

God can also eliminate or restore a player with a reason at any time, pause/resume (timers are extended on resume), toggle whether the narration text is shown on the TV, and view the full audit history.

### What God sees (who did what)
God is the host and sees everything; players and the TV never do. In God Mode press **Show secrets** (top bar; press again to hide before showing your screen to anyone):
- **Night cards** (Mafia / Doctor / Detective): each living Mafia member and whom they chose, plus the final target (“Target: X (locked)” / skipped); “<Doctor> protected <name>”; “<Detective> investigated <name> → MAFIA / NOT MAFIA”. Shown live and after the step is locked.
- **Players list**: every player's role, and what they did tonight (“chose X”, “protected X”, “checked X → Mafia”) or in the current vote (“voted X”).
- **Voting**: “Who voted for whom”, live while voting is open, and after closing / revealing, next to the totals.
- **What happened** panel (below the controls, and as “What happened – the full story” on the game-over screen): every step in order per night and day – Mafia choices per member, the Doctor's protection, the Detective's check and result, the night result (saved / eliminated <name> as <role>), discussion, each voting round with every ballot and change, totals, ties/revotes, eliminations, and overrides with their reasons. With Show secrets off it shows nothing secret. The raw audit log is still under **History**.

Privacy: these details exist only in the God API (`GET /api/mafia/host/games/:id`, host login required: `story`, `voting.ballots`, `players[].nightDetail/voteDetail`, `actions.MAFIA.members`). Player (`/api/mafia/me`) and TV projections are unchanged and are tested to contain none of it. Mafia phones see only their own team's picks, never the Doctor's or Detective's; the Detective sees only their own results; after a vote reveal, phones and TV get only the totals.

### How to test Mafia alone (practice mode)
You do not need 6 real phones. Practice players are normal players (they count for every rule, and the TV shows them by name). The only differences: God can make them act, and God can open their phones.

1. Log in as host → **Mafia games** (`/host/mafia`) → set up a game (you can type the numbers or use − / +), e.g. 6 players: 2 Mafia, 1 Doctor, 1 Detective → **Create game**.
2. In the lobby, in the **Practice players** card, press **Fill to total** (or type a number and press **Add practice players**). They are called “Practice 1”, “Practice 2”, … You can also mix: join with your own phone first, then fill the rest with practice players.
3. Press **Open TV** (opens the TV screen in a new tab) and **Start game**.
4. Press **Show secrets** to see who has which role. Next to a practice player, the phone icon (**Open this player’s phone**) gives a single-use link (valid 2 minutes). Paste it into a **private/incognito window** (or another browser), e.g. for the Doctor or a Mafia member, so you can see exactly what they see while you stay logged in as God. One browser window type = one player; use a second browser for a second practice phone.
5. Switch on **Auto-act** (top of God Mode). From now on practice players automatically mark their role as seen, make the Mafia / Doctor / Detective choices when God reaches the “choose” step, and vote when voting opens. They always follow the game rules (doctor self-save, no protecting the same person twice in a row unless allowed, no self-vote unless allowed, Mafia majority). Practice Mafia follow a real Mafia player’s choice if there is one. Or leave Auto-act off and press **Practice players act now** whenever you want.
   - Want to make a choice yourself on an open practice phone? Turn Auto-act off, tap on that phone first, then press **Practice players act now** for the others (anyone who already acted is skipped).
6. Run the game as normal: **Begin night 1** → **Next** through the night → **Start the day** → **Start voting** → **Close voting** → **Reveal result** → **Begin night 2** … until a team wins. Everyone then sees all roles.

Real players are never driven by these buttons, and the endpoints refuse non-practice players. Endpoints (God only): `POST /api/mafia/host/games/:id/practice-players {count}`, `POST …/practice-act`, `POST …/players/:pid/practice-session` → `{url}`; the link `GET /api/mafia/practice/enter?code=…` is single-use, sets the player cookie and redirects to `/mafia/play` (the session token is never put in a URL). Migration `005_mafia_practice.sql` adds `mafia_players.is_practice`.

### Database (migrations `004_mafia.sql` + `005_mafia_practice.sql`, applied automatically on server start)
`mafia_games`, `mafia_players`, `mafia_night_sequences`, `mafia_nights`, `mafia_actions`, `mafia_investigations`, `mafia_voting_rounds`, `mafia_votes`, `mafia_chat_messages`, `mafia_game_events` (audit log incl. overrides), `mafia_winners`. No existing Bingo table is changed.

### Server, privacy and real-time
- Code: `server/src/mafia/` – `engine.ts` (pure rules: config validation, role assignment, night sequence, night resolution, voting, victory), `service.ts` (transactions with a row lock on the game; the server is the only source of truth), `views.ts` (per-viewer projections), `routes.ts` (Zod-validated REST), `realtime.ts`.
- REST: host `/api/mafia/host/games…` (requires the host cookie), players `/api/mafia/…` (own cookie `krida_mafia`), TV `/api/mafia/tv/:token/…`.
- Roles, targets, investigation results and individual votes are never in player or TV responses (God sees all of them). Phones only receive their own role, living Mafia teammates (for Mafia), and their own results.
- Socket.IO events `mafia:*` are refresh hints sent to scoped rooms (`god`, `tv`, `players`, `team` = living Mafia only, one room per player); clients re-fetch their own projection, so reconnecting phones always get the correct state.

### Tests
```bash
cd server && npm test     # Bingo + Mafia: engine unit tests and API/socket integration tests (uses krida_test)
```
`test/mafia.engine.test.ts` (rules), `test/mafia.practice.test.ts` (practice mode, incl. a full solo game) and `test/mafia.api.test.ts` (setup, joining, privacy, a full 20-player 4/1/1 game, overrides, ties/revote, both win conditions, eliminate/restore, end game, socket scoping, reconnect/recovery, persistence).
Screenshots of the current screens (phone, laptop and TV sizes) are in `screenshots/`.
