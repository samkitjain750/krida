#!/usr/bin/env bash
# Nightly MySQL / Percona backup for Krida. Runs ON THE SERVER as user krida-backend (from cron).
#
# Login details are read from the same files the API uses: DB_PASSWORD (and optionally DB_USER, DB_HOST,
# DB_PORT, DB_NAME) from ~/db.env, the rest from ~/krida-api/shared/.env. Nothing extra to set up.
#
#   cp backup-db.sh ~/krida-api/backup-db.sh && chmod 700 ~/krida-api/backup-db.sh
#   crontab -e      # every night at 03:15 server time, keeps 14 days:
#   15 3 * * * $HOME/krida-api/backup-db.sh >> $HOME/krida-api/shared/logs/backup.log 2>&1
#
# Restore one backup:
#   gunzip < ~/backups/krida/krida-YYYYmmdd-HHMM.sql.gz | mysql -h 127.0.0.1 -u krida -p krida
# Optional settings: KRIDA_BACKUP_DIR (default ~/backups/krida), KRIDA_BACKUP_DAYS (14),
#   KRIDA_DB_ENV (~/db.env), KRIDA_APP_ENV (~/krida-api/shared/.env)
set -euo pipefail
umask 077
DB_ENV="${KRIDA_DB_ENV:-$HOME/db.env}"
APP_ENV="${KRIDA_APP_ENV:-$HOME/krida-api/shared/.env}"
DEST="${KRIDA_BACKUP_DIR:-$HOME/backups/krida}"
DAYS="${KRIDA_BACKUP_DAYS:-14}"
# read KEY from the env files without executing them (db.env first, like the API)
val() {
  local f v
  for f in "$DB_ENV" "$APP_ENV"; do
    [ -f "$f" ] || continue
    v="$(grep -E "^[[:space:]]*(export[[:space:]]+)?$1=" "$f" | tail -1 | sed -E "s/^[[:space:]]*(export[[:space:]]+)?$1=//; s/^[\"'](.*)[\"'][[:space:]]*$/\1/")"
    [ -n "$v" ] && { printf '%s' "$v"; return; }
  done
  printf '%s' "${2:-}"
}
DB_NAME="$(val DB_NAME krida)"; DB_USER="$(val DB_USER krida)"; DB_HOST="$(val DB_HOST 127.0.0.1)"; DB_PORT="$(val DB_PORT 3306)"
DB_PASSWORD="$(val DB_PASSWORD)"
[ -n "$DB_PASSWORD" ] || { echo "$(date -Is) backup FAILED: no DB_PASSWORD in $DB_ENV" >&2; exit 1; }
CNF="$(mktemp)"; trap 'rm -f "$CNF" "${FILE:-}.part"' EXIT
esc() { printf '%s' "$1" | sed 's/\\/\\\\/g; s/"/\\"/g'; }
printf '[client]\nuser="%s"\npassword="%s"\nhost="%s"\nport=%s\n' "$(esc "$DB_USER")" "$(esc "$DB_PASSWORD")" "$(esc "$DB_HOST")" "$DB_PORT" > "$CNF"
mkdir -p "$DEST"
FILE="$DEST/$DB_NAME-$(date +%Y%m%d-%H%M).sql.gz"
# --single-transaction: consistent snapshot of the InnoDB tables without locking live games
mysqldump --defaults-extra-file="$CNF" --single-transaction --quick \
  --default-character-set=utf8mb4 --no-tablespaces "$DB_NAME" | gzip -9 > "$FILE.part"
mv "$FILE.part" "$FILE"
find "$DEST" -name "$DB_NAME-*.sql.gz" -mtime +"$DAYS" -delete
echo "$(date -Is) backup ok: $FILE ($(du -h "$FILE" | cut -f1))"
