# Mafia module – architecture note

## 1. What already existed (Bingo, inspected before any Mafia code was written)

| Area | Bingo implementation (unchanged) |
|---|---|
| Client | React 19 + TS + Vite 8 + Tailwind v4 + shadcn-style components (`client/src/components/ui`), react-router 7, sonner toasts, `useLive` hook (REST fetch + Socket.IO "refresh" pushes + polling). Design tokens: navy 600–950, gold 300–600, Fredoka display font, Inter body (bundled, Latin subsets), coral accent. |
| Server | Express 5 + TS (ESM), Zod validation, helmet CSP, CSRF header `X-Krida-Request: 1`, express-rate-limit, `AppError` helpers (`badRequest`, `conflict`, `notFound`, `forbidden`). |
| DB | MySQL 8 via `mysql2`, `pool.ts` (`query`, `execute`, `withTransaction` with deadlock retry, READ COMMITTED), SQL migrations applied in filename order (`001`, `002`, `003`). |
| Host auth | `admins` + `admin_sessions` (SHA-256 of a random token in HttpOnly cookie `krida_admin`), `requireAdmin` middleware. A host only sees games they created. |
| Players | **Per-game** rows in `players` (no global participant account): join with 6-digit PIN (HMAC-stored, AES-GCM for display) + name, HttpOnly cookie `krida_player`, 4-digit recovery code. |
| Real-time | Socket.IO is push-only. `realtime/bus.ts` rooms `game:{id}`, `game:{id}:host`, `:tv`, `:players`, `player:{id}`; socket auth from cookies in `realtime/socket.ts`. |
| TV | `/tv/:displayToken`, unguessable token, read-only public projection. |
| Audit | `audit_logs` (FK to Bingo `games`, so Mafia keeps its own `mafia_game_events`). |

## 2. Integration plan (how Mafia is added without touching Bingo behaviour)

* **Separate module**: `server/src/mafia/*` (engine, service, routes, realtime) and `client/src/mafia/*` (pages + components). Own tables (`004_mafia.sql`), own routes (`/api/mafia/...`), own socket roles (`mafia-player`, `mafia-god`, `mafia-tv`) and rooms (`mafia:{id}:…`).
* **Reused**: admin accounts/sessions + `requireAdmin`, CSRF/rate-limit/error middleware, `pool.ts` helpers & transactions, crypto helpers (`randomPin`, `hmac`, `encrypt`, `randomToken`, `randomCode`), PIN + QR joining pattern (`qrcode`), the Socket.IO server instance, UI kit, brand components, `useLive`.
* **Participant identity**: Bingo has no global participant table, so there is nothing to duplicate. Mafia gets its own roster (`mafia_players`) and its own session cookie `krida_mafia` (so a guest can be in a Bingo game and a Mafia game at the same time). If the guest's phone already has a Bingo session, the join page offers "Join as <Bingo name>" and stores the link in `mafia_players.bingo_player_id`.
* **Shared-file edits are additive only**: `app.ts` (mount 2 routers), `realtime/socket.ts` (3 new auth roles, handled before the Bingo branch), `realtime/bus.ts` (export `getIo`), `client/src/main.tsx` (new routes), Welcome & HostHome (a link to Mafia).

## 3. Rules engine (pure, unit-tested: `server/src/mafia/engine.ts`)
Config validation + role distribution, crypto Fisher–Yates role assignment, the 12-step night plan with auto-skip of absent Doctor/Detective, Mafia collective decision (majority / unanimous), Doctor & Detective validation, night resolution, vote validation/tally/tie/revote, victory check, and per-viewer privacy projections. The service layer (`service.ts`) only loads rows, calls these functions inside a transaction that holds `SELECT … FOR UPDATE` on the `mafia_games` row, and writes the result.

## 4. State machine
`LOBBY → ROLES → NIGHT(step 1…12) → DAY (discussion) → VOTING (round n) → VOTE_RESULT → NIGHT(n+1) … → ENDED`.
Victory is checked after night resolution, after a vote elimination, and after every manual eliminate/restore. Every override (advance without an action, reset an action, tie override, manual eliminate/restore, end game) needs a reason and writes a `mafia_game_events` row with `is_override = 1`.

## 5. Privacy
All state is fetched per viewer from REST: `godView` (everything), `playerView` (own role; Mafia also teammates; public reveals only), `tvView` (no roles until revealed). Socket pushes carry no secrets: they are refresh hints, scoped to `mafia:{id}:god`, `mafia:{id}:public`, `mafia:{id}:team` (living Mafia only) or `mafia-player:{id}`.


## Practice mode (testing alone)

Implementation: `server/src/mafia/practice.ts`. Practice players are rows in `mafia_players` with `is_practice = 1` (migration 005) and random, unknown session/recovery secrets. `practiceAct` loads the game, works out what is required on the current step (role seen; the Mafia/Doctor/Detective "choose" step; open voting round) and calls the same service functions as a phone (`markRoleSeen`, `mafiaVote`, `doctorProtect`, `detectiveInvestigate`, `castVote`) for each living practice player, so every rule and lock is enforced by the normal code paths. Choices are random among valid options (crypto RNG); practice Mafia follow the leading real-Mafia pick if any. Real players are never acted for. The phone link is a 24-byte single-use code stored only as a SHA-256 hash in server memory for 2 minutes (lost on restart; single instance); redeeming it rotates that practice player's session token and sets the `krida_mafia` cookie. Public/TV/player views do not include the practice flag; only God's view does.

### How to test Mafia alone (practice mode)
You do not need 6 real phones. Practice players are normal players (they count for every rule, and the TV shows them by name). The only differences: God can make them act, and God can open their phones.

1. Log in as host → **Mafia games** (`/host/mafia`) → set up a game (you can type the numbers or use − / +), e.g. 6 players: 2 Mafia, 1 Doctor, 1 Detective → **Create game**.
2. In the lobby, in the **Practice players** card, press **Fill to total** (or type a number and press **Add practice players**). They are called “Practice 1”, “Practice 2”, … You can also mix: join with your own phone first, then fill the rest with practice players.
3. Press **Open TV** (opens the TV screen in a new tab) and **Start game**.
4. Press **Show secrets** to see who has which role. Next to a practice player, the phone icon (**Open this player’s phone**) gives a single-use link (valid 2 minutes). Paste it into a **private/incognito window** (or another browser), e.g. for the Doctor or a Mafia member, so you can see exactly what they see while you stay logged in as God. One browser window type = one player; use a second browser for a second practice phone.
5. Switch on **Auto-act** (top of God Mode). From now on practice players automatically mark their role as seen, make the Mafia / Doctor / Detective choices when God reaches the “choose” step, and vote when voting opens. They always follow the game rules (doctor self-save, no protecting the same person twice in a row unless allowed, no self-vote unless allowed, Mafia majority). Practice Mafia follow a real Mafia player’s choice if there is one. Or leave Auto-act off and press **Practice players act now** whenever you want.
   - Want to make a choice yourself on an open practice phone? Turn Auto-act off, tap on that phone first, then press **Practice players act now** for the others (anyone who already acted is skipped).
6. Run the game as normal: **Begin night 1** → **Next** through the night → **Start the day** → **Start voting** → **Close voting** → **Reveal result** → **Begin night 2** … until a team wins. Then **Reveal all roles**.

Real players are never driven by these buttons, and the endpoints refuse non-practice players. Endpoints (God only): `POST /api/mafia/host/games/:id/practice-players {count}`, `POST …/practice-act`, `POST …/players/:pid/practice-session` → `{url}`; the link `GET /api/mafia/practice/enter?code=…` is single-use, sets the player cookie and redirects to `/mafia/play` (the session token is never put in a URL). Migration `005_mafia_practice.sql` adds `mafia_players.is_practice`.


## God visibility: who did what

God (the host) sees all secret actions and votes; players and the TV never do. `godView` adds `actions.MAFIA.members` (each living Mafia member and their pick) / `decided` / `mafiaStatus`, `players[].nightDetail` / `voteDetail`, `voting.ballots` (every ballot of the current round, live) and `story`, built by `server/src/mafia/story.ts` from `mafia_game_events` (each Mafia pick, Doctor protection, Detective check with result, vote cast/changed, resolution, overrides with reasons) plus `mafia_votes` for the final ballots per round. No migration was needed: these events were already recorded. The client shows the details only while **Show secrets** is on (the game-over story is always shown to God). `playerView` and `tvView` are unchanged; `test/mafia.secrets.test.ts` checks every role's phone and the TV for these fields while actions are open, after they are locked, during voting and after the reveal.
