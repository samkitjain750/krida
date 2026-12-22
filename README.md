# Krida — Real-Time Multiplayer Party Games

> Play Bingo, Mafia, Ocho and more together online — the host runs the game, a TV shows the action, and everyone plays on their phone.

**Live demo:** https://krida.socialsolicitor.tech

Krida is a real-time party-game platform for friends, family and events. Players scan a QR code or enter a 6-digit PIN to join from their phone — no app, no account. The host controls the game from a laptop, and a shared screen (TV, projector or video call) shows the QR/PIN and the live game state. The server validates every move.

## Key features

- **Multiple games:** 75-ball Bingo, Mafia (secret roles with a "God"/narrator screen and practice mode), Ocho (a Plato-style Crazy 8s card game), NPAT and more.
- **QR / PIN join flow** for players, with ticket recovery if a player switches phones or clears the browser.
- **TV display** with QR code, PIN and live game board.
- **Host accounts** with sign-up, co-host invites by email, and multi-device sign-in.
- **Real-time sync** over Socket.IO with reconnection handling.
- **Server-side game logic** and automated winner/prize-claim verification.
- **Admin tools:** site settings, game visibility toggles, audit logs with IP retention.
- **Tested:** unit + integration tests (Vitest) and a 30-player end-to-end simulation.

## Tech stack

| Layer | Technology |
|---|---|
| Frontend | React 19, TypeScript, Vite, Tailwind CSS 4, React Router, Socket.IO client, PWA |
| Backend | Node.js, Express 5, TypeScript, Socket.IO, Zod |
| Database | MySQL 8 (mysql2) |
| Testing | Vitest, custom E2E simulation scripts |
| Deployment | Docker / Docker Compose, CloudPanel, nginx, PM2 |

## Project structure

```
client/        React frontend (player, host, TV screens)
server/        Express + Socket.IO API, game engines, DB migrations
deploy/        Deployment guide, nginx/systemd examples, deploy scripts
docs/          Architecture and QA notes
Dockerfile, docker-compose.yml
```

## Local setup

```bash
# 1. Install dependencies
npm run install:all

# 2. Configure environment
cp .env.example .env
#    edit .env: set DB_PASSWORD and APP_SECRET (openssl rand -hex 32)

# 3. Create the MySQL database + user (see docs/DEVELOPMENT.md)

# 4. Build and run
npm run build
npm start
# → http://localhost:8080
```

For local development with hot reload, run `npm run dev:server` and `npm run dev:client` in two terminals.

### Tests

```bash
npm test        # unit + integration tests (uses the krida_test database)
npm run e2e     # multi-player end-to-end simulation against a running server
```

Full development, testing and deployment notes: [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) and [deploy/DEPLOY.md](deploy/DEPLOY.md).

## Author

Built by **Samkit Jain**.
