#!/usr/bin/env bash
# ENF-09 : restauration (remplace les collections existantes) et mesure de la durée.
# Usage : tools/backup/restore.sh backups/embers-AAAAMMJJ-HHMMSS.archive.gz
set -euo pipefail
cd "$(dirname "$0")/../.."
set -a; . ./.env; set +a
FILE="${1:?archive à restaurer}"
start=$(date +%s.%N)
docker compose exec -T mongo mongorestore --quiet --gzip --oplogReplay --drop --archive \
  -u "$MONGO_ROOT_USER" -p "$MONGO_ROOT_PASSWORD" --authenticationDatabase admin < "$FILE"
echo "restauration de $FILE en $(awk "BEGIN{printf \"%.1f\", $(date +%s.%N) - $start}") s"
