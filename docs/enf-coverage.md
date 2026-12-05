# Couverture des exigences non fonctionnelles

Abréviation des commandes (à lancer depuis la racine du dépôt) :

```bash
# tests (base embers_test + Redis db 1)
T="docker compose run --rm -T -v ./server:/app -v /app/node_modules game-1"
# outils (tools/ monté dans /app/tools)
O="docker compose run --rm -T -v ./tools:/app/tools game-1"
```

| ENF | Exigence | Réalisation | Preuve |
|---|---|---|---|
| ENF-01 | 60 i/s côté client | Phaser à 60 i/s ; interpolation des entités distantes (`client/src/net/interpolation.ts`) | **F3** en jeu affiche les i/s (`scenes/Game.ts`) |
| ENF-02 | Tick < 5 ms (4 joueurs) | Moteur sans E/S (`server/src/game`) ; chaque tick chronométré (`game/engine.ts`) | `/api/metrics` (`tickMsP50/P95/Max`), log `ticks` chaque minute, test `performance (ENF-02)` ; `results.md` |
| ENF-03 | Jouable à 150 ms | Prédiction locale + recalage, interpolation 100 ms | `http://IP:8090/?lag=150` (latence simulée, `net/socket.ts`) ou `tc netem` ; vidéo |
| ENF-04 | 200 connexions, CPU < 70 % | 2 instances, adaptateur Redis, snapshots `volatile` | `$O npm run bots -- --groups 50` + `docker stats` ; `results.md` |
| ENF-05 | p95 < 100 ms sous 200 clients | Requêtes indexées, sessions Redis | `autocannon` sur `/api/me` + `npm run bench` (sauvegarde) ; `results.md` |
| ENF-06 | 100 000 joueurs, 1 M parties, 2 M messages ; requêtes < 50 ms | Index de `db/indexes.ts` | `$O npm run volumetry` (explain avant/après) ; `results.md` |
| ENF-07 | Cohérence de l'or et de l'inventaire | Transaction `withTransaction` + verrou optimiste `version` | tests `marchand (transaction + verrou optimiste)`, `sauvegarde de fin de salle` |
| ENF-08 | Purge automatique | Index TTL `chatMessages.sentAt` 7 j, `gameRecords.createdAt` 30 j | test `TTL et index` ; `getIndexes()` dans `results.md` |
| ENF-09 | Sauvegarde / restauration | `mongodump --oplog --gzip` / `mongorestore --oplogReplay --drop` | `tools/backup/backup.sh`, `restore.sh` (durée affichée) ; `results.md` |
| ENF-10 | Authentification | bcrypt (coût 10), JWT 24 h `{sub, sid}`, `EXISTS session` à chaque requête et au handshake | `services/auth.ts`, `realtime/index.ts` ; test `session supprimée → jeton refusé` |
| ENF-11 | Anti-triche | Serveur autoritaire : vitesse plafonnée, direction normalisée, cadence d'attaque, `seq` monotone, butin tiré côté serveur | tests `anti-triche (ENF-11)` |
| ENF-12 | Validation des entrées | zod sur toutes les routes REST et tous les événements Socket.IO (`realtime/index.ts`, `on()`) | code |
| ENF-13 | ≥ 30 tests | 53 tests vitest : progression, butin, donjon, combat, marchand, anti-triche, salles, Redis, temps réel | `$T npm test` |
| ENF-14 | Observabilité | Logs pino JSON (`instance` dans chaque ligne), `/api/metrics` (connectés, ticks), `/api/health` | `curl :8090/api/metrics` |
| ENF-15 | Documentation | README, `docs/architecture.md`, `docs/data-model.md`, `docs/results.md`, ce fichier | docs |
| ENF-16 | Redis : session < 1 ms, rang < 2 ms (p95) | HASH + ZSET | `$O npm run bench` ; `results.md` |
| ENF-17 | 2 instances | `@socket.io/redis-adapter`, partie hébergée sur une instance, entrées relayées par `serverSideEmit` | test `salon et partie (Socket.IO)` ; vidéo (2 navigateurs sur 2 instances) |
| ENF-18 | Résilience | Classements reconstruits depuis MongoDB (au démarrage si vides) ; `saves:pending` si MongoDB tombe | tests `classements`, `saves:pending` ; vidéo (`FLUSHALL`, `docker compose stop mongo`) |
