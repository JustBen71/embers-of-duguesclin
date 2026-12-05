#!/usr/bin/env bash
# ENF-09 : sauvegarde MongoDB (mongodump --gzip --oplog, cohérente grâce au replica set).
# Usage : tools/backup/backup.sh [dossier]   (défaut : backups/)
set -euo pipefail
cd "$(dirname "$0")/../.."
set -a; . ./.env; set +a
OUT="${1:-backups}"; mkdir -p "$OUT"
FILE="$OUT/embers-$(date +%Y%m%d-%H%M%S).archive.gz"
start=$(date +%s.%N)
docker compose exec -T mongo mongodump --quiet --gzip --oplog --archive \
  -u "$MONGO_ROOT_USER" -p "$MONGO_ROOT_PASSWORD" --authenticationDatabase admin > "$FILE"
echo "$FILE ($(du -h "$FILE" | cut -f1)) en $(awk "BEGIN{printf \"%.1f\", $(date +%s.%N) - $start}") s"
