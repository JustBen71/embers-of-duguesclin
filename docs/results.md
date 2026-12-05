# Résultats mesurés

> Les tableaux ci-dessous sont remplis en collant la sortie des outils. Une cellule « à mesurer »
> signifie que la mesure n'a pas encore été faite sur le VPS.

Machine : _(CPU, RAM, disque du VPS)_ — Date : _à compléter_ — Commit : _à compléter_

Abréviation : `O="docker compose run --rm -T -v ./tools:/app/tools game-1"`

## ENF-02 : durée des ticks

Pendant le test de charge (ENF-04), relever `curl -s :8090/api/metrics` sur chaque instance
(ou les lignes de log `"msg":"ticks"` : `docker compose logs game-1 | grep ticks`).
Le test unitaire `performance (ENF-02)` vérifie déjà < 5 ms pour 4 joueurs et tous les ennemis actifs.

| Contexte | Parties | p50 | p95 | max |
|---|---|---|---|---|
| 1 partie de 4 joueurs | 1 | à mesurer | à mesurer | à mesurer |
| 50 groupes de 4 bots, par instance | ~25 | à mesurer | à mesurer | à mesurer |

## ENF-04 : 50 groupes de 4 bots (200 connexions)

```bash
$O npm run bots -- --groups 50 --minutes 5      # terminal 1
docker stats --no-stream embers-game-1-1 embers-game-2-1 embers-redis-1 embers-mongo-1   # terminal 2, plusieurs fois
```

Note : depuis un seul conteneur, `ip_hash` envoie tous les bots sur la même instance (pire cas).

| Mesure | Valeur |
|---|---|
| Connexions établies | à mesurer |
| Parties lancées / terminées | à mesurer |
| Snapshots reçus / s (attendu ≈ 200 × 20 = 4 000) | à mesurer |
| CPU game (max) | à mesurer (< 70 %) |
| CPU redis / mongo | à mesurer |
| Erreurs (`RATE_LIMITED`…) | à mesurer |

## ENF-05 : latence REST sous 200 clients

```bash
TOKEN=$(curl -s -XPOST :8090/api/auth/login -H 'content-type: application/json' \
  -d '{"pseudo":"bench_user","password":"bench-password"}' | jq -r .token)
npx autocannon -c 200 -d 30 -H "authorization: Bearer $TOKEN" http://localhost:8090/api/me
$O npm run bench     # ligne « Mongo sauvegarde fin de salle »
```

| Requête | Clients | Req/s | p50 | p97,5 | p99 |
|---|---|---|---|---|---|
| `GET /api/me` | 200 | à mesurer | à mesurer | à mesurer | à mesurer |

## ENF-16 : Redis (et sauvegarde Mongo)

```bash
$O npm run bench
```

| Opération | N | Concurrence | p50 | p95 | p99 |
|---|---|---|---|---|---|
| _(coller la sortie)_ | | | | | |

## ENF-06 : volumétrie

```bash
docker compose run --rm -T -v ./tools:/app/tools -e MONGO_DB=embers_vol game-1 \
  npm run volumetry -- --players 100000 --games 1000000 --chat 2000000
```

La base `embers_vol` est séparée de la base de jeu. « Avant » = même requête forcée en parcours
complet (`hint: {$natural: 1}`), « après » = plan choisi avec les index.

| Requête | Avant (parcours complet) | Après (index) | Plan |
|---|---|---|---|
| _(coller la sortie)_ | | | |

Durées d'insertion, reconstruction hebdomadaire et taille : _(coller la sortie)_

## ENF-08 : index TTL

```bash
docker compose exec mongo mongosh -u "$MONGO_ROOT_USER" -p "$MONGO_ROOT_PASSWORD" --quiet embers \
  --eval 'printjson([db.chatMessages.getIndexes(), db.gameRecords.getIndexes()])'
```

Attendu : `sentAt_1` avec `expireAfterSeconds: 604800`, `createdAt_1` avec `expireAfterSeconds: 2592000`
(vérifié par le test `TTL et index`). Sortie : _à coller_.

## ENF-09 : sauvegarde et restauration

```bash
tools/backup/backup.sh
tools/backup/restore.sh backups/embers-AAAAMMJJ-HHMMSS.archive.gz
```

| Base | Taille archive | Durée sauvegarde | Durée restauration |
|---|---|---|---|
| embers (jeu) | à mesurer | à mesurer | à mesurer |
