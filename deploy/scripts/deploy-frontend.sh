#!/usr/bin/env bash
# Deploy the Krida website (static files) over SSH to the CloudPanel static site. Run it on your own computer:
#
#   KRIDA_SSH_HOST=your.server ./deploy/scripts/deploy-frontend.sh
#
# Builds client/ with VITE_API_URL (from the source folder), or uploads a ready build given in
# KRIDA_FRONTEND_DIST (e.g. the unpacked krida-frontend bundle). On the server (user krida-frontend) the
# build is unpacked to ~/krida-web-releases/<time> and then copied into the site folder in a safe order:
# new hashed assets first, then the other files, index.html last. Files from the previous Krida release
# that are gone are removed (hashed assets one release later, so open tabs keep working); files
# Krida never put there (e.g. .well-known) are not touched.
#
# Settings (environment variables on your computer):
#   KRIDA_SSH_HOST        required
#   KRIDA_FRONTEND_USER   optional  SSH user, default krida-frontend
#   KRIDA_SSH_KEY         optional  (KRIDA_FRONTEND_SSH_KEY overrides);  KRIDA_SSH_PORT optional, default 22
#   KRIDA_WEB_DIR         optional  default ~/htdocs/krida.socialsolicitor.tech (on the server)
#   KRIDA_SITE_URL        optional  default https://krida.socialsolicitor.tech
#   KRIDA_API_URL         optional  default https://krida-api.socialsolicitor.tech (baked into the build)
#   KRIDA_FRONTEND_DIST   optional  upload this prebuilt folder instead of building
#   KRIDA_KEEP            optional  releases kept in ~/krida-web-releases, default 5
set -euo pipefail

: "${KRIDA_SSH_HOST:?Set KRIDA_SSH_HOST (server address)}"
SSH_USER="${KRIDA_FRONTEND_USER:-krida-frontend}"
SSH_PORT="${KRIDA_SSH_PORT:-22}"
WEB_ROOT="${KRIDA_WEB_DIR:-${KRIDA_WEB_ROOT:-~/htdocs/krida.socialsolicitor.tech}}"
SITE_URL="${KRIDA_SITE_URL:-https://krida.socialsolicitor.tech}"
API_URL="${KRIDA_API_URL:-https://krida-api.socialsolicitor.tech}"
KEEP="${KRIDA_KEEP:-5}"
SSH_OPTS=(-p "$SSH_PORT" -o BatchMode=yes -o ServerAliveInterval=15)
SCP_OPTS=(-P "$SSH_PORT" -o BatchMode=yes)
KEY_IN="${KRIDA_FRONTEND_SSH_KEY:-${KRIDA_SSH_KEY:-}}"
if [ -n "$KEY_IN" ]; then
  KEY="${KEY_IN/#\~/$HOME}"
  [ -f "$KEY" ] || { echo "SSH key not found: $KEY" >&2; exit 1; }
  SSH_OPTS+=(-i "$KEY" -o IdentitiesOnly=yes); SCP_OPTS+=(-i "$KEY" -o IdentitiesOnly=yes)
fi
TARGET="$SSH_USER@$KRIDA_SSH_HOST"
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
WORK="$(mktemp -d)"; trap 'rm -rf "$WORK"' EXIT

if [ -n "${KRIDA_FRONTEND_DIST:-}" ]; then
  DIST="$(cd "$KRIDA_FRONTEND_DIST" && pwd)"
  echo "==> Using prebuilt site in $DIST"
elif [ -f "$ROOT/client/package.json" ]; then
  echo "==> Building the site with VITE_API_URL=$API_URL"
  (cd "$ROOT/client" && npm ci --include=dev --no-audit --no-fund && VITE_API_URL="$API_URL" VITE_SITE_URL="$SITE_URL" npm run build)
  DIST="$ROOT/client/dist"
elif [ -f "$ROOT/index.html" ] && [ -d "$ROOT/assets" ]; then
  DIST="$ROOT"; echo "==> Using the prebuilt site in $DIST"
else
  echo "No client/ folder found; set KRIDA_FRONTEND_DIST to a built site folder" >&2; exit 1
fi
[ -f "$DIST/index.html" ] || { echo "$DIST/index.html missing" >&2; exit 1; }
grep -rqF "$API_URL" "$DIST/assets" || { echo "!! $API_URL is not in this build — build it with VITE_API_URL=$API_URL" >&2; exit 1; }
REL="$(date -u +%Y%m%d%H%M%S)"
# only the site files (not this deploy/ folder when uploading the unpacked bundle)
(cd "$DIST" && COPYFILE_DISABLE=1 tar --exclude=./deploy -czf "$WORK/krida-web-$REL.tar.gz" .)
echo "==> Release $REL, $(du -h "$WORK/krida-web-$REL.tar.gz" | cut -f1)"

echo "==> Uploading to $TARGET"
scp "${SCP_OPTS[@]}" "$WORK/krida-web-$REL.tar.gz" "$TARGET:krida-web-$REL.tar.gz"
ssh "${SSH_OPTS[@]}" "$TARGET" bash -s -- "$WEB_ROOT" "$REL" "$KEEP" <<'REMOTE'
set -euo pipefail
WEB_ROOT="${1/#\~/$HOME}"; REL="$2"; KEEP="$3"
STORE="$HOME/krida-web-releases"; NEW="$STORE/$REL"
[ -d "$WEB_ROOT" ] || { echo "!! Site folder $WEB_ROOT does not exist (create the static site in CloudPanel first)" >&2; exit 1; }
mkdir -p "$NEW"
tar -xzf "$HOME/krida-web-$REL.tar.gz" -C "$NEW"; rm -f "$HOME/krida-web-$REL.tar.gz"
chmod -R a+rX "$NEW"
# previous releases (newest first), to know which files Krida put in the site folder before
PREV="$(ls -1dt "$STORE"/*/ 2>/dev/null | sed 's#/$##' | grep -vx "$NEW" | sed -n 1p || true)"
PREV2="$(ls -1dt "$STORE"/*/ 2>/dev/null | sed 's#/$##' | grep -vx "$NEW" | sed -n 2p || true)"
put() { # copy one file into the site folder via a temp name + rename (no half-written files)
  mkdir -p "$WEB_ROOT/$(dirname "$1")"
  cp "$NEW/$1" "$WEB_ROOT/$1.krida-tmp" && chmod a+r "$WEB_ROOT/$1.krida-tmp" && mv -f "$WEB_ROOT/$1.krida-tmp" "$WEB_ROOT/$1"
}
cd "$NEW"
find . -type f -path './assets/*' | while read -r f; do put "$f"; done                                   # 1. hashed assets
find . -type f ! -path './assets/*' ! -name '*.html' | while read -r f; do put "$f"; done                # 2. icons, manifest, sw.js …
find . -type f -name '*.html' ! -path './index.html' | while read -r f; do put "$f"; done               # 3. route copies, 404.html
put ./index.html                                                                                          # 4. the app shell
find "$WEB_ROOT" -type d -exec chmod a+rx {} + 2>/dev/null || true
# remove what an earlier Krida release left behind (never anything else)
if [ -n "$PREV" ]; then
  (cd "$PREV" && find . -type f ! -path './assets/*') | while read -r f; do [ -e "$NEW/$f" ] || rm -f "$WEB_ROOT/$f"; done
fi
if [ -n "$PREV2" ]; then
  (cd "$PREV2" && find . -type f -path './assets/*') | while read -r f; do [ -e "$NEW/$f" ] || [ -e "$PREV/$f" ] || rm -f "$WEB_ROOT/$f"; done
fi
ls -1dt "$STORE"/*/ | tail -n +"$((KEEP + 1))" | while read -r old; do rm -rf "$old"; done
echo "--> $WEB_ROOT now serves release $REL"
REMOTE

echo "==> Checking $SITE_URL"
ok=1
for path in / /join /admin/login /tv; do
  # -L follows trailing-slash redirects (CloudPanel often 301s /join → /join/)
  code="$(curl -sS -L -o "$WORK/page.html" -w '%{http_code}' --max-time 10 "$SITE_URL$path" || true)"
  if [ "$code" = "200" ] && grep -q '<title>Krida' "$WORK/page.html"; then echo "    $path -> 200"; else echo "!! $SITE_URL$path answered HTTP $code" >&2; ok=0; fi
done
[ "$ok" = 1 ] && echo "==> Done: $SITE_URL is serving the new build" || { echo "Uploaded, but some pages did not load — check the CloudPanel site, DNS and SSL." >&2; exit 1; }
