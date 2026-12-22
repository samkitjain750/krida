# Krida – QA audit (Bingo + Mafia)

> Written before the rename to Krida; names of cookies, headers and caches below are the current ones.

Date: 11 Nov 2026 (IST). The audit itself changed no app code; the fixes that followed are listed in **Fix status** below.
Build under test: the current `client/dist` bundle, served by the production server (`NODE_ENV=production`, **rate limits ON**) on a local MySQL 8 database.
Tools: Node HTTP clients with separate cookie jars, and headless Chrome (puppeteer-core) with mobile emulation.
The scripts are in `screenshots/audit/scripts/` (re-runnable) and the screenshots are in `screenshots/audit/`.

Severity levels used below:
- **Critical:** data loss, security breach or the game can't be played.
- **High:** a real game night will hit it.
- **Medium:** noticeable, with a workaround.
- **Low:** polish.

Effort: S = under 2 h, M = half to one day, L = more than one day.

| Severity | Count |
|---|---|
| Critical | 0 |
| High | 4 |
| Medium | 11 |
| Low | 13 |

Every finding below was **reproduced** unless it is marked *(unverified)*.

---

## Fix status (follow-up round, 11 Nov 2026 IST)

All findings were worked on after the audit. **Fixed** means changed in code *and* re-checked by a test or by re-running the audit scripts (the "Verified by" column says which). **Partial** and **Skipped** give the reason.

| ID | Finding | Status | What changed · Verified by |
|---|---|---|---|
| H1 | Host / God / demo pages wider than a phone | **Fixed** | Header rows wrap; grids use `grid-cols-1` / `minmax(0,1fr)` + `min-w-0`; the number board shrinks on phones and sits in its own `overflow-x-auto` box; God's Previous/Repeat/Next is a 1 + 2 grid; step chips wrap; the demo screen tabs are a 3-column grid. · `ui.mjs`: layout width = viewport on **all 177 page × viewport runs** (before: 537–602 px at 360/390). |
| H2 | Venue Wi-Fi lock-out on wrong PINs | **Fixed** | `middleware/guess-limit.ts`: only wrong guesses (404) are counted; a PIN of a live game is never blocked; 300 wrong PINs / 10 min / IP; wrong recovery codes 10 / 10 min per game + PIN + name; `429` carries `Retry-After`. · `fixes.test.ts`, plus a live run with limits ON: 50 simultaneous joins → 50 × 201 (before: 20 × 429); 60 wrong PINs then the correct PIN → 201. |
| H3 | A known-wrong claim blocks the prize for everyone | **Fixed** | The "claim in review" lock only counts PENDING claims whose server check is valid. The player still isn't told the verdict at claim time; the host sees the claim flagged **WRONG — not complete**. The host page warns when a correct claim is waiting. · New test in `api.test.ts`; `pend.mjs` → the other player's claim is accepted (before: `409 CLAIM_IN_REVIEW`). |
| H4 | Mafia TV roster hides players above ~24 | **Fixed** | 1 column up to 12 players, 2 up to 20, 3 above 20; wider panel. · `m30check.mjs`: 30/30 visible, 0 clipped at 1920×1080 and 1280×720 (short "Practice N" names). |
| M1 | Pattern rules disagree | **Fixed** | One wording everywhere: "Any one complete row or column (diagonals don't count)". The Bingo TV lobby adds "A line is a full row or column. Diagonals don't count." Same in the README. |
| M2 | NFD accented names rejected | **Fixed** | NFC before validation (`guestName` / `lookupName` in `lib/schemas.ts`), in Bingo and Mafia join and recover. · `fixes.test.ts`. |
| M3 | Host login lock-out from shared Wi-Fi | **Fixed** | Failures are counted per email + IP (10 / 15 min) and per email (100 / h). Above the limit, one attempt per 30 s is still checked; a success resets the count. · `fixes.test.ts`; live run: 10 × 401 then 429; the correct password 31 s later → 200. **Note:** the correct password typed *immediately* after the 10th failure gets 429 for up to 30 s. |
| M4 | No wake-lock / vibration | **Fixed** (not run on a real phone) | `hooks/useWakeLock.ts` on Bingo play, Mafia play, both TV pages; re-acquired on `visibilitychange` and the first tap; silently skipped when unsupported. `lib/haptics.ts` buzzes on a new number, my win, my Mafia turn, elimination; skipped where unsupported (iPhone) or before the first tap. · Type-checked and built only. |
| M5 | Tap targets < 44 px | **Fixed** | Header/icon buttons `size-11`; small buttons `h-11`; links `min-h-11`; Reset link padded; Mafia steppers `size-11`; switch and checkbox hit areas extended to ≥ 44 px with `::before`. · `ui.mjs`: 0 small targets on all phone/host/God/player pages. The only remaining ones are the two TV corner buttons at 768 px (the 1920 px TV stage is scaled down; 48 px at 1280). |
| M6 | Small text on the host dashboard | **Fixed** | Brand subtitles 12 px; mini-ball letters ≥ 12 px; the compact claim ticket shows a star instead of 10 px "FREE"; lists use `text-sm`. · `ui.mjs`: 0 text nodes under 12 px (before: 8.8 px letters). The host live page still has some 12–13 px labels. |
| M7 | Delete is permanent, no export, players not told | **Partial** | **Added:** results CSV for Bingo and Mafia (results screen, God's ended screen, and a "Download results first" button in the delete dialog); a "This game has been closed" screen for players in both games (live `deleted` / `removed` event, or a 401 for a phone that was in a game in the last 24 h). **Skipped:** archive / soft-delete. Every query and the host list would need an `archived` filter, and that risk is too big for this round. The CSV keeps the results. · CSV is covered by `fixes.test.ts`; the closed screen is type-checked and built only. |
| M8 | One 640 kB bundle | **Fixed** | Host, God, demo, TV and all Mafia pages are `React.lazy` with a themed loader. Guest Bingo pages stay in the main bundle. Cyrillic/Greek font files dropped. · `vite build`: main JS 394 kB (123 kB gzip), no 500 kB warning; 0 cyrillic/greek files in `dist`. Slow-3G timing was not re-measured. |
| M9 | Landscape ticket below the fold | **Fixed** | Phones held sideways (≤ 560 px tall) get the name, ball and claims on the left and the whole ticket pinned on the right. · `phone.mjs` at 844×390: ticket at y 69–377 of 390, cells 48×48. |
| M10 | Long names truncated in host lists | **Fixed** | Names wrap to 2 lines (`line-clamp-2`) in the Bingo roster and claims, the God lobby and players, the host home game list, and the player header. |
| M11 | Personal data kept forever | **Fixed** | `services/maintenance.ts`: at start-up and every 6 h, host sessions are deleted 7 days after they expire or are revoked, and IPs in `audit_logs` / `mafia_game_events` are blanked after `IP_RETENTION_DAYS` (30). Names and results stay until the host deletes the game. · `fixes.test.ts`. |
| L1 | Page titles / manifest | **Fixed** | Per-route `document.title`; `index.html`, manifest name "Krida", short name "Krida", orientation `any`. |
| L2 | Join `maxLength` 30 vs 40 | **Fixed** | 40 on Join and Recover (Mafia was already 40). |
| L3 | Accent-insensitive duplicate message | **Fixed** | "This name, or one that looks the same without accents, is already taken…" (Bingo and Mafia). |
| L4 | One device, two players | **Skipped** | The UI already warns or redirects. Couples or families sharing one phone is a legitimate case, and blocking it in the API would break that. |
| L5 | Unlabelled inputs | **Fixed** | `aria-label` on the Mafia chat input and on the "Winners" number inputs. · `ui.mjs`: no unlabelled inputs. |
| L6 | Bad TV token → 400 | **Fixed** | Now 404 in both games. · `fixes.test.ts`. |
| L7 | Default scrollbars; 5,000 px host page | **Fixed** | Global thin themed scrollbars (gold thumb, transparent/navy track, `scrollbar-width: thin` + `::-webkit-scrollbar`). Every Radix dialog now scrolls **inside** its rounded box (inner body, `scrollbar-gutter: stable`, `overscroll-contain`), with the body locked behind it. The win/draw overlays also lock the body. Host Bingo on phones has **Call / Claims / Players** tabs. · `ui.mjs`: 0 scroll containers with default (`auto`) scrollbar styles; `ba.mjs`: the dialog's scroller sits inside the box, 20 px gap under the heading, body locked. |
| L8 | Speech language | **Fixed** | `utterance.lang = 'en-US'` and an English voice when the device has one. Not heard on a real device. |
| L9 | Service-worker cache grows | **Fixed** | Cache renamed `krida-v1` (old caches deleted on activate) and capped at 80 assets. |
| L10 | TV on a portrait tablet | **Skipped** | The TV view is designed for a landscape screen. A portrait layout would be a separate design. |
| L11 | No request log | **Fixed** | One line per API write, error or slow (> 1 s) request, with tokens masked; `LOG_REQUESTS=false` turns it off. |
| L12 | Single instance only | **Skipped (info)** | Unchanged and documented. Limiter counters are in memory, so a restart clears them. |
| L13 | Co-host / password change in UI | **Skipped (product)** | Needs a roles model and account UI. The password still changes from the CLI. |

**Also done (from "add/remove"):**
- "Test visuals" moved off the live game header; it stays on the host home page.
- **Reject** and **Reject & tell all** merged into one **Reject…** button with an "Also tell everyone" checkbox. The API is unchanged: it still posts `{announce: true}` or `{}`.
- The Bingo TV lobby shows the line rule.

**Not done:**
- PWA offline mode.
- Real-device testing.
- Archive (see M7).

**Re-check status:**
- Tests: 125 / 125 pass. That is the 111 earlier tests unchanged, 1 new in `api.test.ts` and 13 in `fixes.test.ts`.
- Re-run audit scripts: `screenshots/audit/scripts/`.
- Before/after screenshots: `screenshots/audit/after/`.

---

## What works well (verified, not flaws)

- **No horizontal overflow on any guest page.** Checked Welcome, Join, Recover, Play, Mafia home/join/play and both TV screens at 360, 390, landscape 844×390, 768, 1280, 1440 and 1920.
- **Server-side rule enforcement held up against every break test:**
  - double-click on Call / Confirm / Start / Next is applied exactly once (the second click gets 409);
  - pause blocks calls, and no calls are allowed after Complete;
  - a re-claim of an already-won prize is refused;
  - the host cannot confirm a claim the server checked as invalid (`CLAIM_INVALID`);
  - wrong recovery code is rejected; logout kills the session; deep links while logged out go to `/host/login`, and Back after sign-out stays on the login page;
  - player cookies cannot read the host API; requests without the `x-krida-request` header get 403;
  - Mafia blocks actions out of turn or by the wrong role (403/409), and Mafia cannot target a teammate;
  - a player's `/me` and the TV state never contain other players' roles;
  - Mafia chat HTML (`<img onerror>`) is shown as plain text.
- **Capacity and joining:**
  - 30 simultaneous Bingo joins took 138 ms in total; the 31st got `GAME_FULL`; joining after start gets `GAME_STARTED`;
  - `<script>`, emoji and blank names are rejected with a clear message;
  - the 40-character limit is enforced.
- **Live updates and reconnect:**
  - a phone updated about 0.7 s after a call;
  - with the network cut for 4 s, the phone showed "Reconnecting…" and caught up 0.25 s after coming back;
  - the scroll position did not jump on live updates;
  - 50 phones re-fetching after each of 10 calls: p50 24 ms, p95 35 ms.
- **Dialogs:** the confirm dialog locks body scroll, takes focus and closes on Esc. A visible focus ring is shown when tabbing.
- **Fonts:**
  - Fonts (now Inter + Fredoka, Latin subsets) are bundled locally, so the app works without internet fonts;
  - Accented names render correctly on tickets, the TV, rosters and the Mafia chat.
- **Security setup:**
  - helmet CSP, no CORS headers for foreign origins;
  - cookies are HttpOnly, with SameSite=Strict for the host;
  - brotli compression; immutable caching for hashed assets;
  - **no secrets and no source maps** in `dist`.

---

## High

### H1. Host Bingo and God screens are wider than a phone, so buttons get cut off
- **Where:**
  - `/host` lays out at 537 px;
  - `/host/demo` at 549 px;
  - `/host/games/:id` at 568–584 px;
  - `/host/mafia/:id` (God) at 602 px.

  All four were measured at a 360 or 390 px viewport. All player screens fit.
- **What:** the layout viewport is wider than the screen.
  - In our run, the right side was clipped: "Pause", "Cancel", the participant count, the **Next** button and the step chips.
  - The PIN in the header was pushed off the left edge.
  - On a real phone the browser will either zoom the page out (tiny text) or pan sideways *(the exact behaviour on real iOS Safari / Android Chrome is unverified)*.
  - Screenshots: `01`, `02`, `03`, `04`, `05`.
- **Causes found:**
  - **Header action rows don't wrap.** These are the "Mafia games / Test visuals / Sign out" row on `/host` and the status-pill + button row on the game page. The buttons are `whitespace-nowrap`.
  - **The 75-ball number board** (15 fixed columns) sets the width of the single-column page grid on the host page and on Demo.
  - **God page:** the Previous / Repeat / Next row and the night step chips.
- **Repro:** open any of these pages at 390×844 in device mode. `document.documentElement.scrollWidth` is greater than 390.
- **Fix:**
  - add `flex-wrap` to the header rows;
  - add `min-w-0` to the grid children and use `grid-cols-1` / `minmax(0,1fr)` tracks;
  - on phones, either let the number board shrink or put it inside an `overflow-x-auto` strip;
  - stack Prev / Repeat / Next as a 2+1 grid.
- **Effort:** M.

### H2. Mistyped PINs on the venue Wi-Fi can lock out every guest for up to 10 minutes
- **Where:** `server/src/middleware/security.ts`, the `join` limiter (40 failed attempts per 10 minutes per IP). Bingo join/recover and Mafia join/recover share it.
- **What:** at a hotel or venue, all phones usually share **one public IP**.
  - After 40 mistyped PINs or recovery codes across the room, **every** guest gets "Too many attempts", including guests with the correct PIN.
  - This lasted 571 s (the `Retry-After` value).
  - Separately, 50 simultaneous joins from one IP: **20 got 429** (30 succeeded).
- **Repro:**
  1. Send 40 wrong-PIN joins.
  2. Then join with the correct PIN: you get `429 RATE_LIMITED`. A Mafia join from the same IP also gets 429.
- **Fix:**
  - Key the limiter on IP **plus the game code or PIN being tried**, or use a per-device cookie.
  - Raise the IP-wide cap (for example 300 per 10 minutes) and limit wrong guesses per PIN instead.
  - Never count a request that carries a valid PIN.
  - Show a countdown instead of a generic error.
- **Effort:** S–M.

### H3. A claim the server already knows is wrong still blocks that prize for everyone
- **Where:** `server/src/services/claims.ts` (`CLAIM_IN_REVIEW` lock), `pages/Play.tsx`.
- **What:**
  - A false claim made on call 0 is stored as PENDING (the server check says valid = false).
  - 5 s later, every other player's button shows "Someone has claimed this — host is checking" and the API returns `409 CLAIM_IN_REVIEW`.
  - Meanwhile the host **can keep calling numbers** (verified: 200). A genuine winner is held back and loses the "same call" tie.
  - Each of 30 players can do this once per prize.
- **Repro:** run `scripts/pend.mjs`.
- **Fix:**
  - Auto-reject, or at least don't lock on, claims whose server check is invalid. Keep them in a "wrong claims" list for the host.
  - Optionally warn or block "Call next" while a *valid* claim is pending.
- **Effort:** S.

### H4. The Mafia TV roster hides players beyond about 24
- **Where:** `/mafia/tv/:token`, the "The Village" panel.
- **What:**
  - In a 30-player game, rows 25–30 are cut off at both 1920×1080 and 1280×720, with no scrolling (screenshots `06`, `07`).
  - Eliminated / alive status for those players is invisible to the room.
- **Fix:** switch the chips to 3 columns and a smaller size above 20 players, or auto-scale the panel to fit. Test with 30 names of 40 characters.
- **Effort:** S.

---

## Medium

### M1. The pattern rules say two different things
- **What:**
  - The host "Create game" form says One Line = "Any one complete row **across**" and Two Lines = "two complete rows across" (`client/src/lib/types.ts` `PATTERN_META`).
  - The server engine, the player phones and the actual win check accept **rows or columns** (`server/src/game/engine.ts`).
  - Diagonals never count. Standard 75-ball usually counts them, so this needs a decision.
- **Fix:** take the descriptions from the server (or share one constant), decide on diagonals, and show the rule on the TV lobby.
- **Effort:** S.

### M2. Accented names typed with combining accents are rejected
- **What:**
  - Name validation runs **before** NFC normalisation, and the regex `[\p{L}\p{N} .'\-]` has no `\p{M}`.
  - So `"Nguyễn Văn An".normalize("NFD")` gets "Use letters, numbers, spaces…" (400), for both Bingo and Mafia.
  - Some keyboard input methods produce decomposed (combining-accent) text. *How often real phones do this is unverified.*
- **Fix:** add `z.string().transform(s => s.normalize('NFC'))` before the regex, or allow `\p{M}`.
- **Effort:** S.

### M3. Failed logins from the venue Wi-Fi lock the host out
- **What:** after 10 failed logins from one IP (the shared venue Wi-Fi), even the correct password gets 429 for up to 15 minutes. This was hit during the audit.
- **Fix:** key on email + IP, and let a correct password through (or keep the lockout per email only).
- **Effort:** S.

### M4. No screen wake-lock and no vibration cues
- **What:**
  - Phones auto-lock between calls and during Mafia nights. Reconnect works, but players miss calls and turns.
  - `navigator.wakeLock` and `navigator.vibrate` are not used anywhere (checked in the bundle).
- **Fix:**
  - request a wake lock on Play, MafiaPlay and the TV pages, and re-acquire it on `visibilitychange`;
  - vibrate on "your turn", "you won" and "you were eliminated".
- **Effort:** S.

### M5. Many host and God tap targets are smaller than 44 px
- **What:**
  - Header buttons are 40 px tall.
  - Recovery-code and eliminate icon buttons are 28×28.
  - The God "Reset" link is 48×16.
  - "Recover my ticket / place" links are 21–28 px tall.
  - Switches are 56×32.
  - Player ticket cells are fine.
- **Fix:** use `min-h-11` / `size-11` and pad the links.
- **Effort:** S.

### M6. Small text on the host Bingo dashboard
- **What:**
  - At 390 px, 136–211 text nodes are under 14 px.
  - The claim ticket preview letters are 8.8 px.
  - The brand subtitle is 10 px on most pages.
- **Fix:** use at least 12 px for labels and at least 14 px for content.
- **Effort:** S.

### M7. Deleting a game is permanent, with no export, and players aren't told
- **What:**
  - Deleting a *completed* game returns 200; its results and audit log are gone (`/audit` then errors).
  - There is no CSV export of results anywhere.
  - A player on `/play` whose game is deleted is silently moved to the Join form with no message (screenshot `10`).
- **Fix:**
  - archive (soft-delete) instead of delete;
  - add "Download results (CSV)";
  - show a "This game was closed by the host" screen.
- **Effort:** M.

### M8. One 640 kB JS bundle for every page
- **What:**
  - Every phone downloads the Bingo, Mafia, host, God and demo code: 187 kB brotli.
  - First visit: Join form usable after 1.5 s on emulated Fast 3G and 5.0 s on Slow 3G (fonts ready at 7.0 s).
- **Fix:** split host, God, demo and Mafia into `React.lazy` routes. Vite's 500 kB warning goes away.
- **Effort:** M.

### M9. On a landscape phone the ticket starts below the fold
- **What:** at 844×390 only the BINGO header row of the ticket is visible (screenshot `13`), so players scroll on every call.
- **Fix:** in landscape, show the current ball on the left and the ticket on the right, or show a "rotate your phone" hint.
- **Effort:** M.

### M10. Long names are cut off in host lists
- **What:**
  - "Nguyễn Thị Minh Khai", "Phạm Ngọc Thạch" and "Dương Vân Nga · Ticket 13" are truncated with "…" in the host Bingo roster and claims at 768–1440 px.
  - The host reads these names aloud and needs them for recovery codes.
- **Fix:** allow 2 lines, add a tooltip, or widen the roster column.
- **Effort:** S.

### M11. Personal data is kept forever
- **What:** player names, audit IPs and user-agents, and admin session rows stay indefinitely; there is no cleanup job. *(Retention was checked by reading the code, not over time.)*
- **Fix:** run a nightly job that purges expired sessions and anonymises IPs after N days. Document the policy.
- **Effort:** S.

---

## Low / polish

1. **Page titles:** every page, including Mafia, God and the TV, had the same Bingo-only title, and the PWA manifest is Bingo-only. *Fix:* set the title per route. (S)
2. **Join name length mismatch:** the Join input has `maxLength=30`, but the server allows 40. (S)
3. **Accent-insensitive duplicate names:** "Thư" is refused when "Thu" exists, and "Nguyen Van An" when "Nguyễn Văn An" exists. This is good against impersonation, but the message makes it look like a typo. *Fix:* the message should say "a very similar name is taken — add an initial". (S)
4. **One device, two players:** the same phone or cookie can join a second time under another name through the API. The first player is orphaned but keeps a seat. The Bingo `/join` UI warns "You are already playing as …" and Mafia redirects, so this is mainly a second-tab or API case. (S)
5. **Unlabelled inputs:** the Mafia chat input and one host-home input have no `<label>` / `aria-label`. (S)
6. **Bad TV token code:** an invalid TV token returns 400 rather than 404. (S)
7. **Scrollbars:** none are styled, so you get the default grey scrollbar on navy (headless Chrome hides scrollbars, so the look is *unverified*). The host page on a phone is about 5,000 px of one column with no jump links. (S)
8. **Text-to-speech language:** `speechSynthesis` sets no `lang`, so the voice depends on the device *(unverified on real devices)*. (S)
9. **Service-worker cache:** it never removes old hashed assets inside the old cache, so the cache grows with every deploy. (S)
10. **TV on a portrait tablet:** it letterboxes the 16:9 TV view, wasting about 60% of the screen. (S)
11. **Ops logging:** there is no HTTP access log or structured log, only about 11 `console` calls. That makes debugging a live night hard. (S)
12. **Single-instance only:** the rate-limit store and Socket.IO rooms are in-process. This is documented. A restart resets the limits. (info)
13. **Host account management:** the host password can only be changed from the CLI; there is a single admin and no co-host role; sessions last 12 h. (product)

---

## What to add
1. Auto-reject server-invalid claims, plus a "wrong claims" list for the host (H3).
2. Per-game / per-PIN join limiting (H2).
3. Screen wake-lock and vibration on phones (M4).
4. Results CSV export, an archive instead of delete, and a "game closed" screen (M7).
5. An auto-fitting TV roster for 20–30 players (H4).
6. Rule cards on the TV lobby (what counts as a line; whether diagonals count) (M1).
7. A per-route page title and a Mafia-aware manifest name.
8. A landscape layout for the player ticket.
9. A co-host or second-device host login (one host running the TV, one confirming claims), with a password change in the UI.
10. A request log and a nightly cleanup job.

## What to remove or simplify
1. **"Test visuals":** move this button off the live game header onto the host home page. It is one of the elements that makes the header wider than a phone.
2. **Host page on phones:** collapse the phone layout to *Call / Claims / Players* tabs instead of one 5,000 px scroll.
3. **Reject buttons:** "Reject" and "Reject & tell all" are two buttons for one decision. Use one Reject button with an "announce" checkbox.
4. **Unused font files:** the Cyrillic and Greek subsets in `dist` are never downloaded by guests (because of unicode-range), but they add files. Import only the subsets that are used (now done: latin and latin-ext only).

---

## Tested vs not tested

**Tested (actually run):**
- All guest, host, God and TV screens at 7 viewports, with programmatic checks for:
  - overflow and layout width;
  - tap targets under 44 px;
  - text under 14 px;
  - scroll areas;
  - truncation;
  - loaded fonts;
  - unlabelled controls.
- Bingo end to end through the API and the UI:
  - create / edit / delete;
  - 30 concurrent joins; capacity;
  - calls, pause and complete;
  - marks, claims, confirm, reject and double-confirm;
  - results and TV.
- Mafia through the API:
  - config validation, duplicate names, join after start, double start / next;
  - role guards, turn guards, chat XSS;
  - role privacy on `/me` and the TV;
  - 30-player lobby → night with practice players.
- Rate limits (join, login, claims), CSRF, cookies, headers, compression, secrets in the bundle.
- Reconnect after a network cut, live-update latency, scroll stability, modal behaviour, keyboard focus.
- Fast / Slow 3G first load (emulated).

**Not tested:**
- Real iPhones or Android phones (iOS Safari, Android Chrome specifics, notch safe areas, keyboard covering inputs, real phone lock and unlock, audio unlock).
- A real TV browser or Chromecast.
- Venue Wi-Fi / NAT behaviour, or a real reverse proxy with HTTPS and WebSocket upgrade.
- Screen readers (VoiceOver / TalkBack).
- Colour contrast measured with a tool (it was only judged visually).
- A full 30-human Mafia game through the UI (the earlier phases' 111 automated tests cover the rules, but they were not re-run in this audit).
- Long-running memory or leak behaviour.
