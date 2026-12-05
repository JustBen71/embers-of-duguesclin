# Architecture

## Vue d'ensemble

```
Navigateur (Phaser 3, 60 i/s)
   │ HTTP /api  +  WebSocket /socket.io
   ▼
Nginx :GAME_PORT  ── seul port publié ; sert client/dist ; ip_hash vers game-1 / game-2
   │
   ├── game-1 ─┐   Node 20 : Express (REST) + Socket.IO + moteur 20 Hz
   └── game-2 ─┤   (état des parties en cours en mémoire)
               │
      Redis 7 ─┤   sessions, présence, groupes, rate limit, classements, saves:pending,
               │   pub/sub (config:reload, session:revoked, adaptateur Socket.IO)
   MongoDB 7 ──┘   replica set rs0 : comptes, inventaires, parties, catalogue, config, chat
```

MongoDB et Redis n'ont **aucun port publié** ; ils sont joignables uniquement sur le réseau Docker
interne, avec authentification (`MONGO_ROOT_*`, keyfile) et `requirepass`.

## Répartition des responsabilités

| Couche | Données | Pourquoi |
|---|---|---|
| Mémoire de l'instance hôte | État d'une partie (positions, PV, projectiles, IA) | Tick < 5 ms (ENF-02) : aucune E/S dans la boucle |
| Redis | Tout ce qui est éphémère **et partagé entre instances** | < 1 ms, TTL natif, ZSET, pub/sub |
| MongoDB | Tout ce qui doit survivre | Documents riches, `$jsonSchema`, transactions, index TTL |

## Serveur (`server/src`)

| Dossier | Rôle |
|---|---|
| `config/env.ts` | Variables d'environnement validées par zod |
| `db/` | Connexions, validateurs `$jsonSchema`, index (idempotent), clés Redis centralisées (`keys.ts`) |
| `services/` | Logique métier : auth, sessions, présence, groupes, rate limit, classements, inventaire, marchand, sauvegarde, config, admin, suppression de compte |
| `game/` | Moteur pur (sans E/S) : PRNG mulberry32, donjon, combat, classes, ennemis, boss, butin, score, `room.ts` (une partie) |
| `http/routes.ts` | API REST (`/api`), validation zod, erreurs `{error:{code,message}}` |
| `realtime/` | Socket.IO : handshake JWT + session, salon, jeu, chat |
| `admin/page.html` | Page d'administration (recherche, suspension, paramètres d'équilibrage) |

Le moteur (`game/room.ts`) ne connaît ni Socket.IO ni MongoDB : il reçoit des `deps`
(`all`, `one`, `save`, `end`) injectés par `realtime/play.ts`. C'est ce qui permet de le tester
sans base (`tests/game.test.ts`).

## Multi-instance (ENF-17)

- Le client se connecte à n'importe quelle instance ; Nginx (`ip_hash`) garde un même client sur la même.
- `@socket.io/redis-adapter` : `io.to(room).emit()` atteint les sockets de **toutes** les instances.
- Une partie vit sur **une** instance (`game:{gid}:instance` dans Redis). Une entrée reçue par une
  autre instance est relayée par `io.serverSideEmit('host', …)` (`realtime/play.ts`, `hostOp`).
- Les snapshots partent de l'hôte vers la room `game:{gid}` et l'adaptateur les distribue.
- Révocation de session : publication sur `session:revoked` ; l'instance qui tient le socket le coupe.

## Flux d'une partie

1. `lobby:start` (chef, tous prêts) → document `games` (`in_progress`), `group.state = in_game`,
   `game:{gid}:instance`, création de `Game` sur l'instance du chef, `game:start` à chacun.
2. Boucle 20 Hz : entrées appliquées (vitesse et cadence vérifiées), IA, projectiles, collisions,
   `game:snapshot` (volatile) + `game:events`.
3. Entrées enregistrées par paquets de 500 dans `gameRecords` en arrière-plan (UC-14).
4. Salle vidée → `saveStep` : par joueur, `updateOne({_id, version})` avec réessai ; puis `games.steps`.
   MongoDB injoignable → `XADD saves:pending`, rejoué par un worker (ENF-18).
5. Fin → `saveGameEnd`, `ZADD GT` sur `lb:global` et `lb:week:{YYYY-Www}`, `game:end` individuel.

## Déconnexion et reconnexion (UC-08)

À la coupure : `reconnect:{pid}` (60 s) et le joueur passe `disconnected` dans la partie.
À la reconnexion (login ou nouveau socket) : `rejoin` relayé à l'hôte, `game:start` renvoyé avec l'état
courant. Passé 60 s, le joueur est retiré de la partie.

## Client (`client/src`)

Phaser 3 + Vite. Scènes : Boot, Login, Intro, Menu, Inventory, Shop, Leaderboard, Lobby, Game, Upgrade,
Results, Ending. Le client ne contient aucune valeur de jeu : classes, objets et ennemis viennent de
`/api/config` et `/api/catalog`. Le joueur local est prédit puis recalé ; les autres entités sont
interpolées avec ~100 ms de retard (`net/interpolation.ts`). F3 affiche le compteur d'images (ENF-01).
