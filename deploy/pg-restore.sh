#!/usr/bin/env bash
set -euo pipefail

if [[ $# -lt 1 ]]; then
  echo "Usage: $0 <path-to-backup.dump>" >&2
  exit 1
fi

BACKUP_FILE="$1"
PG_USER="${POSTGRES_USER:-yavar}"
PG_DB="${POSTGRES_DB:-yavar}"

if [[ ! -f "$BACKUP_FILE" ]]; then
  echo "Backup file not found: $BACKUP_FILE" >&2
  exit 1
fi

docker compose exec -T db pg_restore --list < "$BACKUP_FILE" >/dev/null
docker compose exec -T db pg_restore -U "$PG_USER" -d "$PG_DB" --clean --if-exists --no-owner --no-privileges < "$BACKUP_FILE"

echo "Restored PostgreSQL database '${PG_DB}' from ${BACKUP_FILE}"
