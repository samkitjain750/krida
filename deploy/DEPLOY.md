# Deploying Krida (CloudPanel server)

| What | Address | On the server |
|---|---|---|
| Website (static files) | https://krida.socialsolicitor.tech | CloudPanel static site, user **krida-frontend**, folder `~/htdocs/krida.socialsolicitor.tech` |
| API + live updates | https://krida-api.socialsolicitor.tech | CloudPanel nginx → `127.0.0.1:3008` → Node (PM2), user **krida-backend**, folder `~/krida-api` |
| Database | MySQL protocol on 127.0.0.1:3306 | Percona 8.4, database `krida`, user `krida` |

Both deploy scripts run **on your computer** (macOS or Linux) and use SSH. Nothing in CloudPanel's nginx
needs to change.

```
/home/krida-backend/
├── db.env                       you create this: DB_PASSWORD=…   (chmod 600)
├── krida-api/
│   ├── shared/.env              settings (made by the first deploy; contains APP_SECRET)
│   ├── shared/logs/             out.log, error.log (PM2), backup.log
│   ├── ecosystem.config.cjs     PM2 file (refreshed on each deploy)
│   ├── releases/<time>/         dist/, package.json, package-lock.json, node_modules/, .env -> ../../shared/.env
│   └── current -> releases/<time>
└── backups/krida/               nightly dumps (if you enable the cron job)
/home/krida-frontend/
├── htdocs/krida.socialsolicitor.tech/   what visitors get (the deploy copies files in)
└── krida-web-releases/<time>/           last 5 uploads (used for safe clean-up and roll-back)
```

## 1. Requirements

- **Server:** Node **20.19+** (you have Node 22 via nvm — good) and PM2 for user `krida-backend`, loaded with
  `. ~/.nvm/nvm.sh` (the deploy script does this itself). **MySQL 8.0+ or Percona Server 8.0/8.4**, `utf8mb4`.
  `curl` on the server (used for the health check).
- **Your computer:** `bash`, `ssh`, `scp`, `tar`, `curl` (all built into macOS), and Node 20.19+ when deploying
  from the source folder (it builds first). SSH keys for **both** users `krida-backend` and `krida-frontend`.
- **CloudPanel:** the API site's reverse proxy points to `http://127.0.0.1:3008`; SSL certificates for both names.
  (CloudPanel's "Reverse Proxy" sites pass WebSocket upgrade headers; if live updates ever show "Reconnecting…",
  check that site's vhost has `proxy_set_header Upgrade $http_upgrade;` and `Connection "upgrade"`.)

## 2. One-time set-up

1. **Database** (CloudPanel → Databases, or already done): database `krida`, user `krida`.
   The app needs on `krida.*` at least: `SELECT, INSERT, UPDATE, DELETE, CREATE, ALTER, INDEX, REFERENCES`
   (+ `LOCK TABLES, SHOW VIEW, TRIGGER` for the backup script). CloudPanel's default (all privileges on the database) is fine.
   The tables are created automatically by the first deploy. No time-zone tables are needed (the app uses UTC on every connection).
2. **DB password file** as `krida-backend`:
   ```bash
   ssh krida-backend@SERVER
   printf 'DB_PASSWORD=%s\n' 'the-database-password' > ~/db.env && chmod 600 ~/db.env
   ```
   (`DB_USER`, `DB_HOST`, `DB_PORT`, `DB_NAME` may also go in this file; they override `shared/.env`.)
3. That's it — the first backend deploy creates `~/krida-api/shared/.env` (port 3008, the two site addresses,
   a fresh random `APP_SECRET`, the admin email you pass). Look at it once afterwards: `cat ~/krida-api/shared/.env`.

## 3. Deploying

From the project folder on your computer (or from the unpacked `krida-backend` bundle for the API):

```bash
export KRIDA_SSH_HOST=SERVER_IP_OR_NAME
# export KRIDA_SSH_KEY=~/.ssh/id_ed25519          # if ssh-agent / ~/.ssh/config doesn't already pick the key
# (or separate keys: KRIDA_BACKEND_SSH_KEY=…  KRIDA_FRONTEND_SSH_KEY=…)

KRIDA_ADMIN_EMAIL=you@example.com ./deploy/scripts/deploy-backend.sh    # API first
./deploy/scripts/deploy-frontend.sh                                     # then the website
```
`KRIDA_ADMIN_EMAIL` only matters on the very first deploy (it goes into the new `shared/.env`).

To upload the prebuilt website bundle instead of building it:
```bash
mkdir -p /tmp/krida-frontend && tar -xzf krida-frontend.tar.gz -C /tmp
KRIDA_FRONTEND_DIST=/tmp/krida-frontend ./deploy/scripts/deploy-frontend.sh
```

**deploy-backend.sh** — builds `server/` (or uses the bundle's `dist/`), uploads a release, `npm ci --omit=dev`,
runs the database migrations, switches `current`, `pm2 startOrReload`, `pm2 save`, then checks
`http://127.0.0.1:3008/api/health` on the server and `https://krida-api.socialsolicitor.tech/api/health` from your computer.
**If the new release isn't healthy within ~25 s it switches back to the previous release by itself** and prints the last log lines.

**deploy-frontend.sh** — builds `client/` with `VITE_API_URL=https://krida-api.socialsolicitor.tech`, uploads it and copies it
into the site folder in a safe order (new hashed files first, `index.html` last). Files left over from the previous
Krida release are removed; anything else in the folder is not touched. It then loads `/`, `/join`, `/host/login`, `/tv`.

| Variable (on your computer) | Default | |
|---|---|---|
| `KRIDA_SSH_HOST` | — (required) | server address |
| `KRIDA_SSH_PORT` | 22 | |
| `KRIDA_SSH_KEY` | ssh-agent / `~/.ssh/config` | key for both users; `KRIDA_BACKEND_SSH_KEY` / `KRIDA_FRONTEND_SSH_KEY` override per script |
| `KRIDA_BACKEND_USER` / `KRIDA_FRONTEND_USER` | `krida-backend` / `krida-frontend` | SSH users |
| `KRIDA_API_DIR` | `~/krida-api` | on the server (backend user) |
| `KRIDA_DB_ENV` | `~/db.env` | DB password file on the server |
| `KRIDA_ADMIN_EMAIL` | — | first host account (first deploy only) |
| `KRIDA_WEB_DIR` | `~/htdocs/krida.socialsolicitor.tech` | on the server (frontend user) |
| `KRIDA_API_URL` | `https://krida-api.socialsolicitor.tech` | baked into the website build; public health check |
| `KRIDA_SITE_URL` | `https://krida.socialsolicitor.tech` | |
| `KRIDA_FRONTEND_DIST` | — | upload this built folder instead of building |
| `KRIDA_KEEP` | 5 | releases kept on the server |

### First host login
If `ADMIN_PASSWORD` is empty (default), the first start writes a generated password to
`~/krida-api/shared/ADMIN_CREDENTIALS.txt` (the deploy prints a reminder). Read it once and delete it:
```bash
ssh krida-backend@SERVER 'cat ~/krida-api/shared/ADMIN_CREDENTIALS.txt && rm ~/krida-api/shared/ADMIN_CREDENTIALS.txt'
```

### Set or change a host password (also creates a new host)
```bash
ssh -t krida-backend@SERVER '. ~/.nvm/nvm.sh && cd ~/krida-api/current && ENV_FILE=~/db.env npm run set-host-password -- you@example.com'
```
Asks twice (hidden), at least 12 characters, signs that host out everywhere. `--name "Sam"` sets the display name.

### Useful commands on the server (as krida-backend, after `. ~/.nvm/nvm.sh`)
`pm2 status` · `pm2 logs krida-api` · `pm2 restart krida-api` · `curl http://127.0.0.1:3008/api/health`
After the first deploy run `pm2 save` once more and, if PM2 isn't started on boot for this user yet, `pm2 startup` (it prints one command for root/CloudPanel admin to run).

### Going back to an earlier release
```bash
# API
ls -t ~/krida-api/releases
ln -sfn ~/krida-api/releases/<older> ~/krida-api/current && pm2 reload krida-api
# Website: re-deploy an older build, e.g.
KRIDA_FRONTEND_DIST=/path/to/older/dist ./deploy/scripts/deploy-frontend.sh
```
Database changes are only ever additive, so an older API works with the newer tables.

## 4. Links that survive a refresh on a static site (no SPA fallback needed)

CloudPanel's default static-site rule is `try_files $uri $uri/ =404` — unknown paths get a 404 instead of the app. Krida
works with that as it is:
- every page with a fixed address has its own copy of the app: `join/index.html`, `host/login/index.html`, `tv/index.html`, …
  (13 folders, written by the build), plus `404.html`;
- pages for one game use a query string instead of a path: `/host/game?id=12`, `/host/mafia/game?id=3`, `/tv?t=…`,
  `/mafia/tv?t=…` (the QR/TV links the server makes use these);
- the service worker (installed on the first visit) re-checks every page load and, if the host answers 404 for an old
  path-style link such as `/host/games/12`, serves the app instead.

Optional: if you can edit the site's vhost in CloudPanel, switching that line to `try_files $uri $uri/ /index.html;`
makes the old path-style links work for first-time visitors too. Not required.

## 5. Backups
```bash
scp deploy/scripts/backup-db.sh krida-backend@SERVER:krida-api/backup-db.sh
ssh krida-backend@SERVER 'chmod 700 ~/krida-api/backup-db.sh && ~/krida-api/backup-db.sh'   # test once
# then: crontab -e   (as krida-backend)
15 3 * * * $HOME/krida-api/backup-db.sh >> $HOME/krida-api/shared/logs/backup.log 2>&1
```
It reads the DB login from `~/db.env` + `shared/.env`, writes `~/backups/krida/krida-YYYYmmdd-HHMM.sql.gz` with
`mysqldump --single-transaction` (no locks on live games) and keeps 14 days. Copy backups off the server now and then.

## 6. API settings reference (`~/krida-api/shared/.env`, `~/db.env`)

Read in this order (first wins): real environment → `ENV_FILE` files (PM2 sets `ENV_FILE=~/db.env`) → `./.env` (= `shared/.env`).
Empty values (`ADMIN_PASSWORD=`) count as "not set".

| Variable | Value here | Notes |
|---|---|---|
| `NODE_ENV` | `production` | |
| `HOST` / `PORT` | `127.0.0.1` / `3008` | CloudPanel's nginx proxies to this |
| `TRUST_PROXY` | `1` | one proxy hop (CloudPanel nginx). Use `2` if you put Cloudflare-proxy in front |
| `COOKIE_SECURE` | `true` | |
| `CLIENT_ORIGIN` | `https://krida.socialsolicitor.tech` | exact, no trailing slash; comma-separate several |
| `API_PUBLIC_URL` | `https://krida-api.socialsolicitor.tech` | |
| `DB_HOST` `DB_PORT` `DB_NAME` `DB_USER` | `127.0.0.1` `3306` `krida` `krida` | |
| `DB_PASSWORD` | in `~/db.env` | |
| `DB_POOL_SIZE` | `10` | |
| `APP_SECRET` | 64 hex chars (generated) | **never change** – existing PINs/recovery codes depend on it |
| `ADMIN_EMAIL` `ADMIN_NAME` `ADMIN_PASSWORD` `ADMIN_CREDENTIALS_FILE` | your email, `Host`, empty, `…/shared/ADMIN_CREDENTIALS.txt` | first host account only |
| `IP_RETENTION_DAYS` `LOG_REQUESTS` `RATE_LIMIT_DISABLED` | `30` `true` `false` | |
| `ENV_FILE` | set by PM2 | extra settings files, comma-separated, `~` allowed |

Website build settings (the deploy script sets them): `VITE_API_URL=https://krida-api.socialsolicitor.tech`,
`VITE_SITE_URL=https://krida.socialsolicitor.tech`.

## 7. Troubleshooting

| Symptom | Fix |
|---|---|
| Deploy stops with "node not found" | nvm isn't at `~/.nvm` for krida-backend; set `NVM_DIR` in that user's environment or install nvm there. |
| "No DB password" | create `~/db.env` with `DB_PASSWORD=…` (step 2.2). |
| Health check fails, rollback happened | the deploy printed the last error lines; also `pm2 logs krida-api`. "Invalid environment configuration" names the bad setting. |
| Site loads, every action fails, console says CORS | `CLIENT_ORIGIN` must be exactly `https://krida.socialsolicitor.tech`; then `pm2 restart krida-api --update-env`. |
| Logged out on every click | `COOKIE_SECURE=true` needs HTTPS on the API site; keep `TRUST_PROXY=1`. |
| "Reconnecting…" stays on | WebSocket upgrade not passed by the API site's proxy (see section 1). Polling still keeps the game in sync. |
| `/api/health` says `"db":"down"` | wrong DB settings/password, or MySQL not running. |

`deploy/examples/` holds nginx and systemd files for a server **without** CloudPanel; they are not used here.
