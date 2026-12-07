#!/usr/bin/env bash
set -euo pipefail

BACKUP_DIR="${BACKUP_DIR:-./backups}"
KEEP="${KEEP:-14}"
PG_USER="${POSTGRES_USER:-yavar}"
PG_DB="${POSTGRES_DB:-yavar}"

mkdir -p "$BACKUP_DIR"
STAMP="$(date -u +%Y%m%d-%H%M%S)"
DEST="${BACKUP_DIR}/yavar-pg-${STAMP}.dump"
TMP="${DEST}.tmp"

docker compose exec -T db pg_dump -U "$PG_USER" -d "$PG_DB" --format=custom --no-owner --no-privileges > "$TMP"
docker compose exec -T db pg_restore --list < "$TMP" >/dev/null
mv "$TMP" "$DEST"

mapfile -t ALL_BACKUPS < <(ls -1 "$BACKUP_DIR"/yavar-pg-*.dump 2>/dev/null | sort)
COUNT="${#ALL_BACKUPS[@]}"
if (( COUNT > KEEP )); then
  REMOVE_COUNT=$(( COUNT - KEEP ))
  for (( i=0; i<REMOVE_COUNT; i++ )); do
    rm -f "${ALL_BACKUPS[$i]}"
  done
fi

echo "Created PostgreSQL backup: $DEST (kept max $KEEP)"
