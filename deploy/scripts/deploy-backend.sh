#!/usr/bin/env bash
# Deploy the Krida API over SSH. Run it on your own computer (macOS or Linux), from the project
# folder or from the unpacked krida-backend bundle:
#
#   KRIDA_SSH_HOST=your.server KRIDA_ADMIN_EMAIL=you@example.com ./deploy/scripts/deploy-backend.sh
#
# On the server (user krida-backend, Node + PM2 via nvm) it:
#   uploads a release to ~/krida-api/releases/<time> -> creates ~/krida-api/shared/.env on the first
#   run -> npm ci --omit=dev -> database migrations -> switches ~/krida-api/current -> pm2 startOrReload
#   -> checks http://127.0.0.1:$PORT/api/health, and rolls back to the previous release if that fails.
#
# Settings (environment variables on your computer):
#   KRIDA_SSH_HOST       required  server address
#   KRIDA_BACKEND_USER   optional  SSH user, default krida-backend (KRIDA_SSH_USER also accepted)
#   KRIDA_SSH_KEY        optional  private key file (else ssh-agent / ~/.ssh/config); KRIDA_BACKEND_SSH_KEY overrides
#   KRIDA_SSH_PORT       optional  default 22
#   KRIDA_API_DIR        optional  default ~/krida-api (on the server)
#   KRIDA_DB_ENV         optional  secrets file on the server with DB_PASSWORD, default ~/db.env
#   KRIDA_ADMIN_EMAIL    optional  first host account email, written into a newly created shared/.env
#   KRIDA_API_URL        optional  default https://krida-api.socialsolicitor.tech (public health check)
#   KRIDA_KEEP           optional  releases to keep, default 5
set -euo pipefail

: "${KRIDA_SSH_HOST:?Set KRIDA_SSH_HOST (server address)}"
SSH_USER="${KRIDA_BACKEND_USER:-${KRIDA_SSH_USER:-krida-backend}}"
SSH_PORT="${KRIDA_SSH_PORT:-22}"
API_DIR="${KRIDA_API_DIR:-~/krida-api}"
DB_ENV="${KRIDA_DB_ENV:-~/db.env}"
ADMIN_EMAIL="${KRIDA_ADMIN_EMAIL:-}"
API_URL="${KRIDA_API_URL:-https://krida-api.socialsolicitor.tech}"
KEEP="${KRIDA_KEEP:-5}"
SSH_OPTS=(-p "$SSH_PORT" -o BatchMode=yes -o ServerAliveInterval=15)
SCP_OPTS=(-P "$SSH_PORT" -o BatchMode=yes)
KEY_IN="${KRIDA_BACKEND_SSH_KEY:-${KRIDA_SSH_KEY:-}}"
if [ -n "$KEY_IN" ]; then
  KEY="${KEY_IN/#\~/$HOME}"
  [ -f "$KEY" ] || { echo "SSH key not found: $KEY" >&2; exit 1; }
  SSH_OPTS+=(-i "$KEY" -o IdentitiesOnly=yes); SCP_OPTS+=(-i "$KEY" -o IdentitiesOnly=yes)
fi
TARGET="$SSH_USER@$KRIDA_SSH_HOST"

HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
WORK="$(mktemp -d)"; trap 'rm -rf "$WORK"' EXIT
STAGE="$WORK/release"; mkdir -p "$STAGE"

if [ -f "$ROOT/server/package.json" ]; then
  echo "==> Building the API from source ($ROOT/server)"
  (cd "$ROOT/server" && npm ci --include=dev --no-audit --no-fund && npm run build)
  SRC="$ROOT/server"
elif [ -f "$ROOT/dist/index.js" ]; then
  echo "==> Using the prebuilt API in $ROOT"
  SRC="$ROOT"
else
  echo "Could not find server/ (source folder) or dist/index.js (backend bundle) under $ROOT" >&2; exit 1
fi
[ -f "$SRC/package-lock.json" ] || { echo "package-lock.json missing in $SRC" >&2; exit 1; }
ls "$SRC/dist/db/migrations/"*.sql >/dev/null 2>&1 || { echo "dist/db/migrations/*.sql missing — run npm run build" >&2; exit 1; }
cp -R "$SRC/dist" "$STAGE/dist"
cp "$SRC/package.json" "$SRC/package-lock.json" "$STAGE/"
cp "$HERE/../ecosystem.config.cjs" "$HERE/../backend.env.example" "$STAGE/"
VERSION="$(node -p "require('$STAGE/package.json').version" 2>/dev/null || echo unknown)"
REL="$(date -u +%Y%m%d%H%M%S)"
# COPYFILE_DISABLE stops macOS tar from adding ._ resource-fork files
(cd "$STAGE" && COPYFILE_DISABLE=1 tar -czf "$WORK/krida-api-$REL.tar.gz" .)
echo "==> Release $REL (v$VERSION), $(du -h "$WORK/krida-api-$REL.tar.gz" | cut -f1)"

echo "==> Uploading to $TARGET"
scp "${SCP_OPTS[@]}" "$WORK/krida-api-$REL.tar.gz" "$TARGET:krida-api-$REL.tar.gz"

echo "==> Installing on the server"
# ssh joins arguments into one command line: quote each one (keeps empty values and spaces intact)
ssh "${SSH_OPTS[@]}" "$TARGET" "bash -s -- $(printf '%q ' "$API_DIR" "$REL" "$KEEP" "$DB_ENV" "$ADMIN_EMAIL")" <<'REMOTE'
# Node, npm and pm2 come from nvm for this user
export NVM_DIR="${NVM_DIR:-$HOME/.nvm}"
[ -s "$NVM_DIR/nvm.sh" ] && . "$NVM_DIR/nvm.sh" >/dev/null 2>&1
set -euo pipefail
export NPM_CONFIG_UPDATE_NOTIFIER=false NPM_CONFIG_FUND=false
API_DIR="${1/#\~/$HOME}"; REL="$2"; KEEP="$3"; DB_ENV="${4/#\~/$HOME}"; ADMIN_EMAIL="$5"
TARBALL="$HOME/krida-api-$REL.tar.gz"
RELDIR="$API_DIR/releases/$REL"
fail() { echo "!! $*" >&2; rm -f "$TARBALL"; exit 1; }
command -v node >/dev/null || fail "node not found (is nvm set up for $(whoami)?)"
NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
[ "$NODE_MAJOR" -ge 20 ] || fail "Node $(node -v) is too old; Krida needs Node 20.19+ (22 LTS recommended)"
command -v pm2 >/dev/null || fail "pm2 not found for $(whoami) (npm i -g pm2 under nvm)"
echo "--> node $(node -v), pm2 $(pm2 -v 2>/dev/null | tail -1)"
mkdir -p "$API_DIR/releases" "$API_DIR/shared/logs"
SHARED_ENV="$API_DIR/shared/.env"
if [ ! -f "$SHARED_ENV" ]; then
  tmpdir="$(mktemp -d)"; tar -xzf "$TARBALL" -C "$tmpdir"
  SECRET="$(node -e 'process.stdout.write(require("crypto").randomBytes(32).toString("hex"))')"
  sed -e "s|^APP_SECRET=.*|APP_SECRET=$SECRET|" \
      -e "s|^ADMIN_EMAIL=.*|ADMIN_EMAIL=$ADMIN_EMAIL|" \
      -e "s|^ADMIN_CREDENTIALS_FILE=.*|ADMIN_CREDENTIALS_FILE=$API_DIR/shared/ADMIN_CREDENTIALS.txt|" \
      "$tmpdir/backend.env.example" > "$SHARED_ENV"
  rm -rf "$tmpdir"
  echo "--> created $SHARED_ENV (new APP_SECRET${ADMIN_EMAIL:+, ADMIN_EMAIL=$ADMIN_EMAIL}) — review it once"
fi
chmod 600 "$SHARED_ENV"
ENV_FILES=""
if [ -f "$DB_ENV" ]; then chmod 600 "$DB_ENV" 2>/dev/null || true; ENV_FILES="$DB_ENV"
elif ! grep -qE '^DB_PASSWORD=.+' "$SHARED_ENV"; then fail "No DB password: create $DB_ENV containing DB_PASSWORD=… (chmod 600), then re-run"; fi
export ENV_FILE="$ENV_FILES" KRIDA_ENV_FILE="$ENV_FILES" KRIDA_API_DIR="$API_DIR"
[ -n "$ENV_FILE" ] || unset ENV_FILE

mkdir -p "$RELDIR"
tar -xzf "$TARBALL" -C "$RELDIR"; rm -f "$TARBALL"
ln -sfn "$SHARED_ENV" "$RELDIR/.env"
cd "$RELDIR"
echo "--> npm ci --omit=dev"
npm ci --omit=dev --no-audit --no-fund --loglevel=error
echo "--> database migrations"
node dist/db/migrate-cli.js
PREV="$(readlink "$API_DIR/current" 2>/dev/null || true)"
switch_to() { ln -sfn "$1" "$API_DIR/current.tmp" && mv -Tf "$API_DIR/current.tmp" "$API_DIR/current"; }
switch_to "$RELDIR"
cp "$RELDIR/ecosystem.config.cjs" "$API_DIR/ecosystem.config.cjs"
restart() {
  echo "--> pm2 startOrReload krida-api"
  (cd "$API_DIR/current" && pm2 startOrReload "$API_DIR/ecosystem.config.cjs" --update-env >/dev/null && pm2 save >/dev/null)
}
PORT="$(grep -E '^PORT=' "$SHARED_ENV" | tail -1 | cut -d= -f2 | tr -d "\"' ")"; PORT="${PORT:-3008}"
healthy() {
  for _ in $(seq 1 25); do
    if curl -fsS --max-time 3 "http://127.0.0.1:$PORT/api/health" 2>/dev/null | grep -q '"ok":true'; then return 0; fi
    sleep 1
  done
  return 1
}
if restart && healthy; then
  echo "--> healthy on 127.0.0.1:$PORT"
else
  echo "!! The new release did not pass its health check. Last log lines:" >&2
  tail -n 15 "$API_DIR/shared/logs/error.log" 2>/dev/null >&2 || true
  if [ -n "$PREV" ] && [ -d "$PREV" ]; then
    echo "!! Rolling back to $PREV" >&2
    switch_to "$PREV"
    if restart && healthy; then echo "!! Rolled back: the previous release is running and healthy." >&2
    else echo "!! The previous release is not healthy either — check: pm2 logs krida-api" >&2; fi
  fi
  exit 1
fi
# keep the newest $KEEP releases
ls -1dt "$API_DIR"/releases/*/ | tail -n +"$((KEEP + 1))" | while read -r old; do
  [ "$(readlink -f "$old")" = "$(readlink -f "$API_DIR/current")" ] || rm -rf "$old"
done
if [ -f "$API_DIR/shared/ADMIN_CREDENTIALS.txt" ]; then
  echo "--> First host password was generated: read $API_DIR/shared/ADMIN_CREDENTIALS.txt once, then delete it."
fi
REMOTE

echo "==> Public health check: $API_URL/api/health"
for _ in 1 2 3 4 5; do
  if out="$(curl -fsS --max-time 10 "$API_URL/api/health")"; then echo "$out"; echo "==> Done: API v$VERSION is live"; exit 0; fi
  sleep 3
done
echo "The API is healthy on the server but $API_URL is not reachable — check the CloudPanel site (reverse proxy to 127.0.0.1:3008), DNS and SSL." >&2
exit 1
