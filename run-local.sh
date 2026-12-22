#!/usr/bin/env bash
# Box-local convenience: starts the local MySQL 8 (if needed) and Krida on port 8080 in the background,
# serving the API *and* the built web app from one origin (CLIENT_DIST). Production uses two hosts; see deploy/DEPLOY.md.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")" && pwd)"
cd "$ROOT"
if ! /opt/mysql/bin/mysqladmin --defaults-file=/opt/mysql/my.cnf -uroot ping >/dev/null 2>&1; then
  nohup /opt/mysql/bin/mysqld --defaults-file=/opt/mysql/my.cnf >/var/lib/bingo-mysql/stdout.log 2>&1 &
  for i in $(seq 1 30); do /opt/mysql/bin/mysqladmin --defaults-file=/opt/mysql/my.cnf -uroot ping >/dev/null 2>&1 && break; sleep 1; done
fi
pkill -f "node dist/index.js" 2>/dev/null || true
cd server
CLIENT_DIST="$ROOT/client/dist" nohup node dist/index.js >> "$ROOT/server.log" 2>&1 &
sleep 2
curl -fsS http://127.0.0.1:8080/api/health && echo " — running on http://localhost:8080"
