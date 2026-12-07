# Embers of Duguesclin

Action-RPG coopératif en 2D vue de dessus (1 à 4 joueurs), jouable dans le navigateur.
Projet d'étude de cas « Bases de données documentaires et clé/valeur » : **MongoDB** (base documentaire) + **Redis** (base clé/valeur) + **Socket.IO** (temps réel).

Ce README est le cahier des charges complet destiné à l'agent (ou au développeur) qui construit le projet sur le VPS. Il se suffit à lui-même : toutes les règles et tous les chiffres du jeu sont dedans.

---

## 0. Consignes pour l'agent qui réalise le projet

1. **Ordre de travail imposé** : Phase 0 (infra) → **Phase 1 (bases de données, la plus importante)** → Phase 2 (jeu) → Phase 3 (preuves des exigences et documentation). Ne pas commencer la phase 2 tant que les critères d'acceptation de la phase 1 ne passent pas.
2. **Priorités** : les exigences **M** (indispensables) d'abord, puis les **S** (souhaitables). Les éléments marqués **[Proposition]** viennent après les M.
3. **Le serveur décide de tout** : le client n'envoie que des intentions. Aucune valeur de jeu codée en dur dans le client : il reçoit classes, objets et ennemis du serveur.
4. **Sécurité du VPS** :
   - seul le port du jeu (`GAME_PORT`, 8080 par défaut) est exposé publiquement ;
   - MongoDB (27017) et Redis (6379) restent sur le réseau Docker interne, jamais publiés sur l'hôte ;
   - MongoDB avec authentification, Redis avec mot de passe (`requirepass`) ;
   - tous les secrets dans `.env` (jamais commité), un `.env.example` est fourni.
5. **Assets graphiques** : pack *Tiny Swords* (Pixel Frog, version « old » sous licence CC0). `tools/assets/tiny-swords.sh` le télécharge depuis itch.io, découpe les planches (ImageMagick) et écrit `client/public/assets/licensed/` + `manifest.json` (dossier ignoré par git ; relancer le script sur chaque poste, puis `docker compose up -d --build nginx`). Sans ce dossier, le client retombe sur des formes générées (placeholders).
6. **Git** : un commit par étape terminée, messages clairs. Le dépôt doit rester privé.
7. À la fin de chaque phase, mettre à jour la section « État d'avancement » en bas de ce fichier.

---

## 1. Stack technique

| Couche | Choix | Rôle |
|---|---|---|
| Serveur | Node.js 20 + TypeScript, Express, Socket.IO 4 | API REST, temps réel, moteur de jeu à 20 Hz |
| Client | Phaser 3 + TypeScript, Vite | Rendu 2D à 60 images/s, interface, menus |
| Base documentaire | **MongoDB 7** en replica set (`rs0`, un nœud suffit) | Données durables. Le replica set est **obligatoire** pour les transactions multi-documents |
| Base clé/valeur | **Redis 7** | Sessions, présence, groupes, limites de débit, classements, pub/sub |
| Multi-instance | `@socket.io/redis-adapter` + 2 instances `game` derrière Nginx (`ip_hash` pour sessions collantes) | ENF-17 |
| Reverse proxy | Nginx | Seul service exposé, sur `GAME_PORT` ; sert le client et relaie `/api` et `/socket.io` |
| Validation | `zod` (REST et Socket.IO) | ENF-12 |
| Auth | `bcrypt` + JWT (durée 24 h) | ENF-10 |
| Logs | `pino` (JSON) | ENF-14 |
| Tests | `vitest` | ENF-13 |
| Charge | script de bots Socket.IO (`tools/bots`) + `autocannon` | ENF-04, ENF-05 |

### Architecture

```
            Navigateur (Phaser)
                   │  HTTP + WebSocket
                   ▼
        ┌──── Nginx :GAME_PORT ────┐   (seul port public)
        │   /        → client      │
        │   /api     → game-1/2    │
        │   /socket.io → game-1/2  │ (ip_hash)
        └───────┬──────────┬───────┘
                ▼          ▼
            game-1      game-2      (Node : REST + Socket.IO + moteur 20 Hz,
                │  \      /  │       état des parties en mémoire)
                │   Redis    │      (sessions, présence, groupes, rate limit,
                │  (pub/sub) │       classements, adaptateur Socket.IO)
                └── MongoDB ─┘      (replica set rs0 : comptes, inventaires,
                                     parties, catalogue, config, chat)
```

---

## 2. Arborescence attendue

```
embers-of-duguesclin/
├── docker-compose.yml
├── .env.example
├── nginx/nginx.conf
├── mongo/
│   ├── init-replica.js          # rs.initiate()
│   └── keyfile                  # généré au premier lancement, pas commité
├── server/
│   ├── src/
│   │   ├── index.ts             # démarrage Express + Socket.IO
│   │   ├── config/env.ts
│   │   ├── db/
│   │   │   ├── mongo.ts         # connexion, collections, validateurs $jsonSchema
│   │   │   ├── indexes.ts       # création de tous les index (idempotent)
│   │   │   ├── redis.ts         # connexion + helpers de clés
│   │   │   └── keys.ts          # TOUTES les clés Redis centralisées
│   │   ├── repositories/        # players, items, games, gameRecords, chat, merchant, admin
│   │   ├── services/            # auth, session, presence, group, rateLimit, leaderboard,
│   │   │                        # inventory, merchant, save, config (rechargement 60 s)
│   │   ├── game/
│   │   │   ├── engine.ts        # boucle 20 Hz
│   │   │   ├── rng.ts           # PRNG à graine (mulberry32)
│   │   │   ├── dungeon.ts       # génération depuis la graine
│   │   │   ├── combat.ts        # formule de dégâts
│   │   │   ├── classes.ts, enemies.ts, bosses.ts, loot.ts, progression.ts, score.ts
│   │   │   └── room.ts          # une instance de partie
│   │   ├── http/                # routes REST
│   │   ├── realtime/            # handlers Socket.IO
│   │   └── admin/               # page web d'administration (HTML simple)
│   ├── seed/
│   │   ├── gameConfig.json      # règles (section 7 de ce README)
│   │   ├── items.json           # catalogue des 26 objets
│   │   └── seed.ts              # insère config + items + compte admin
│   └── tests/
├── client/
│   ├── src/scenes/              # Boot, Login, Intro, Menu, Inventory, Shop, Leaderboard,
│   │                            # Lobby, Game, Upgrade, Results, Ending
│   ├── src/net/                 # api.ts (REST), socket.ts, interpolation.ts
│   └── public/assets/           # placeholders ; licensed/ ignoré par git
├── tools/
│   ├── volumetry/               # génération 100 000 joueurs / 1 M parties / 2 M messages
│   ├── bots/                    # bots de charge Socket.IO
│   └── backup/                  # mongodump / mongorestore
└── docs/
    ├── architecture.md
    ├── data-model.md
    ├── enf-coverage.md
    └── results.md               # mesures chiffrées
```

---

## 3. Phase 0 : infrastructure sur le VPS

### `.env.example`
```
GAME_PORT=8080
MONGO_ROOT_USER=admin
MONGO_ROOT_PASSWORD=change-me
MONGO_DB=embers
MONGO_URI=mongodb://admin:change-me@mongo:27017/embers?replicaSet=rs0&authSource=admin
REDIS_PASSWORD=change-me
REDIS_URL=redis://:change-me@redis:6379
JWT_SECRET=change-me-long-random
ADMIN_PSEUDO=admin
ADMIN_PASSWORD=change-me
INSTANCE_ID=game-1
```

### `docker-compose.yml` (services)
- `mongo` : `mongo:7`, `--replSet rs0 --keyFile /data/keyfile --bind_ip_all`, volume persistant, **pas de `ports:`**. Un service `mongo-init` exécute `rs.initiate()` une fois.
- `redis` : `redis:7`, `--requirepass ${REDIS_PASSWORD} --appendonly yes`, volume persistant, **pas de `ports:`**.
- `game-1`, `game-2` : build de `server/`, `INSTANCE_ID` différent, dépendent de mongo et redis.
- `nginx` : sert `client/dist`, relaie `/api` et `/socket.io` (upgrade WebSocket, `ip_hash`), **seul service avec `ports: ["${GAME_PORT}:80"]`**.

### Commandes
```bash
cp .env.example .env            # puis remplacer tous les change-me
openssl rand -base64 756 > mongo/keyfile && chmod 400 mongo/keyfile
docker compose up -d --build
docker compose exec game-1 npm run seed
# Jeu : http://IP_DU_VPS:8080      Admin : http://IP_DU_VPS:8080/admin
```
Pare-feu (ufw) : autoriser SSH et `GAME_PORT` uniquement.

**Critère** : `curl http://IP:8080/api/health` renvoie `{mongo:"ok", redis:"ok", instance:"game-1|game-2"}` ; `nc -z IP 27017` et `nc -z IP 6379` échouent depuis l'extérieur.

---

## 4. Phase 1 : bases de données (priorité absolue)

### 4.1 Répartition des données

| | MongoDB | Redis | Mémoire serveur |
|---|---|---|---|
| Rôle | Durable : comptes, progression, inventaire, catalogue, config, parties, chat | Éphémère partagé entre instances : sessions, présence, groupes, rate limit, classements | État d'une partie en cours (20 Hz) |
| Pourquoi | Documents riches lus en une requête ; transactions ; verrou optimiste | < 1 ms, TTL natif, sorted sets, pub/sub | < 5 ms par tick (ENF-02) |

Pendant une partie, rien n'est écrit en base pendant le combat. Écritures MongoDB : fin de chaque salle et fin de partie (EF-16), plus l'enregistrement des coups par paquets.

### 4.2 MongoDB : collections

Chaque collection a un **validateur `$jsonSchema`** créé au démarrage (idempotent).

**`players`** (compte + progression, un document par joueur) — EF-01, 02, 06, 07
```js
{
  _id: ObjectId,
  pseudo: "Kaelis",                  // unique, 3–16 caractères, [A-Za-z0-9_-]
  pseudoLower: "kaelis",             // pour l'unicité insensible à la casse
  passwordHash: "$2b$10$...",
  role: "player" | "admin",
  status: "active" | "suspended",
  suspension: { at, by, reason } | null,
  introSeen: false,
  level: 1, xp: 0, gold: 0,          // un niveau par compte
  inventory: [ { slot: 0..29, itemId: "potion_heal", qty: 1..10 } ],
  equipment: {
    warrior: { weapon: null, armor: null },
    mage:    { weapon: null, armor: null },
    archer:  { weapon: null, armor: null }
  },
  bestScore: { value: 0, at: null, gameId: null },
  stats: { gamesPlayed: 0, victories: 0 },
  version: 0,                        // verrou optimiste (ENF-07)
  createdAt, lastLoginAt
}
```
Index : `{pseudoLower:1}` unique ; `{"bestScore.value":-1}`.
`passwordHash` est exclu de toutes les projections sauf au login.

**`items`** (catalogue, 26 documents, section 7.8)
```js
{ _id: "sword_steel", type: "weapon"|"armor"|"consumable", class: "warrior"|"mage"|"archer"|null,
  rarity: "common"|"rare"|"epic"|"legendary", name: "Épée d'acier",
  bonus: { att: 6, def: 0, hp: 0 }, value: 150, stackMax: 1, buyable: true,
  effect: null | { kind: "heal", pct: 0.4, cooldownSec: 10 } | { kind: "strength", pct: 0.25, durationSec: 15 } }
```

**`gameConfig`** (règles chargées au démarrage, un document par domaine) — section 13 des règles
```js
{ _id: "classes" | "enemies" | "bosses" | "dungeon" | "upgrades" | "loot" | "progression" | "score",
  data: { ... }, version: 1, updatedAt }
{ _id: "balance", data: {
    multiplicateurDegats: 1.0, multiplicateurXP: 1.0, multiplicateurButinRare: 1.0,
    multiplicateurPVEnnemis: 1.0, pvEnnemisParJoueurSupp: 0.5, soinEntreSalles: 0.3 },
  version: 1, updatedBy, updatedAt }
```
Le serveur relit `balance` **toutes les 60 s** (EF-18) et immédiatement sur message pub/sub `config:reload`.

**`games`** (résumé de partie, conservé indéfiniment) — EF-15, 16, 17, UC-09
```js
{
  _id: ObjectId, seed: 918273645, groupCode: "K7P2QX", instanceId: "game-1",
  status: "in_progress" | "victory" | "defeat",
  currentStep: 0,                    // 0 salle1, 1 salle2, 2 araignée, 3 choix, 4 salle3, 5 salle4, 6 Gardien
  startedAt, endedAt, durationSec,
  steps: [ { index, kind: "room"|"boss"|"upgrade", clearedAt, durationSec } ],
  players: [ {
    playerId, pseudo, class, levelAtStart,
    upgrade: null | "brasier",       // vaut pour la partie seulement
    kills: 0, score: 0, xpGained: 0, goldGained: 0,
    loot: [ { itemId, rarity, convertedToGold: false } ],
    leftAt: null
  } ],
  version: 0
}
```
Index : `{"players.playerId":1, endedAt:-1}` ; `{endedAt:-1}` ; `{status:1}`.

**`gameRecords`** (tous les coups, UC-14, conservés 30 jours) — bucket pattern
```js
{ gameId, chunk: 0, seed,
  inputs: [ { tick, playerId, kind: "move"|"attack"|"skill"|"item"|"upgrade", dir:[x,y], aim:[x,y], skill, item } ],
  createdAt }
```
Un document par paquet de 500 entrées (écrit en arrière-plan, jamais dans la boucle de tick).
Index : `{gameId:1, chunk:1}` unique ; **TTL 30 jours** sur `createdAt` (ENF-08).

**`chatMessages`** — EF-14
```js
{ groupCode, gameId: null, playerId, pseudo, text /* ≤ 200 */, sentAt }
```
Index : `{groupCode:1, sentAt:1}` ; **TTL 7 jours** sur `sentAt` (ENF-08).

**`merchantTransactions`** — EF-08, ENF-07
```js
{ playerId, kind: "buy"|"sell", itemId, qty, unitPrice, total, goldBefore, goldAfter, at }
```
Index : `{playerId:1, at:-1}`.

**`adminActions`** — EF-18
```js
{ adminId, action: "suspend"|"unsuspend"|"setParam", targetId, before, after, at }
```

#### Écritures critiques (à implémenter exactement ainsi)
- **Achat / vente** : `session.withTransaction()` sur deux documents :
  1. `players.updateOne({_id, version, gold: {$gte: total}}, {$inc:{gold:-total, version:1}, $set:{inventory}})` ;
  2. `merchantTransactions.insertOne(...)`.
  Si fonds, place ou version incorrects : abort, aucune modification, erreur explicite (`INSUFFICIENT_GOLD`, `INVENTORY_FULL`, `VERSION_CONFLICT`).
- **Sauvegarde de fin de salle** : pour chaque joueur, `updateOne({_id, version}, {$inc:{xp, gold, version:1}, $set:{level, inventory}})`. Si 0 document modifié : relire, recalculer, réessayer une fois, puis log `error` (UC-09). Puis mise à jour de `games` (`steps`, `currentStep`).
- **Si MongoDB est indisponible** : la sauvegarde est poussée dans le stream Redis `saves:pending` et rejouée par un worker au retour de la base (ENF-18).
- **Suppression de compte (EF-02)** : supprime `players`, `chatMessages` et `merchantTransactions` du joueur ; anonymise ses entrées dans `games.players` (`playerId:null, pseudo:"[supprimé]"`) ; supprime ses clés Redis et le retire des classements.

### 4.3 Redis : clés

Toutes les clés sont définies dans `server/src/db/keys.ts`.

| Clé | Type | TTL | Contenu | Exigence |
|---|---|---|---|---|
| `session:{sid}` | HASH | 24 h | `playerId, pseudo, role, instanceId, createdAt` | EF-19, ENF-16 |
| `player:{pid}:session` | STRING | 24 h | `sid` actif | EF-19 |
| `presence:{pid}` | STRING | 30 s, renouvelé toutes les 10 s | `instanceId:socketId`, posé avec `SET NX` | EF-20 |
| `presence:online` | ZSET | – | `pid` → timestamp dernier signe de vie (nettoyé > 30 s) | ENF-14 |
| `group:{code}` | HASH | 10 min | `leaderId, state (lobby/in_game), gameId, createdAt` | EF-09, 10 |
| `group:{code}:members` | HASH | 10 min | `pid` → JSON `{pseudo, level, class, ready, joinedAt}` | EF-10 |
| `player:{pid}:group` | STRING | 10 min | `code` | UC-02 |
| `game:{gid}:instance` | STRING | 2 h | instance qui héberge la partie | ENF-17 |
| `reconnect:{pid}` | HASH | 60 s | `gameId, instanceId, class` | EF-13 |
| `rate:input:{pid}` | STRING (INCR) | 1 s | ≤ 30 entrées | EF-21 |
| `rate:chat:{pid}` | STRING (INCR) | 10 s | ≤ 5 messages | EF-21 |
| `lb:global` | ZSET | aucun | `pid` → meilleur score (`ZADD GT`) | EF-17 |
| `lb:week:{YYYY-Www}` | ZSET | 12 semaines | `pid` → meilleur score de la semaine | EF-17 |
| `lb:names` | HASH | aucun | `pid` → pseudo | EF-17 |
| `saves:pending` | STREAM | – | sauvegardes en attente | ENF-18 |
| canal `config:reload` | PUB/SUB | – | rechargement des paramètres | EF-18 |
| canaux `socket.io#…` | PUB/SUB | – | adaptateur Socket.IO | EF-11, ENF-17 |

Pendant que le groupe est en partie, les TTL de `group:*` sont renouvelés (le code de 10 min ne sert qu'à rejoindre).

#### Flux
- **Inscription** : validation zod → bcrypt → insert `players` (erreur `PSEUDO_TAKEN` sur clé dupliquée).
- **Connexion** :
  1. vérif bcrypt, refus si `status: suspended` (`ACCOUNT_SUSPENDED`) ;
  2. `SET presence:{pid} … NX EX 30` ; si échec → `ALREADY_CONNECTED` ;
  3. création `session:{sid}` + `player:{pid}:session`, JWT `{sub: pid, sid}` ;
  4. réponse avec `reconnect` si `reconnect:{pid}` existe.
- **Chaque requête REST et chaque connexion Socket.IO** : JWT valide **et** `EXISTS session:{sid}`. Sinon 401 / événement `session:revoked`.
- **Déconnexion** : `DEL session:{sid}`, `DEL presence:{pid}`.
- **Suspension** : `DEL session:{sid}` + publication sur `session:revoked` → l'instance concernée coupe le socket en < 1 s (EF-19).
- **Rate limit** : `INCR` + `EXPIRE` (si nouvelle clé) dans un `MULTI`. Au-delà : entrée ignorée, `error {code:"RATE_LIMITED"}`.
- **Classements** : en fin de partie, `ZADD lb:global GT pid score` et `ZADD lb:week:{semaine} GT pid score`, `EXPIRE` 12 semaines. Lecture : `ZREVRANGE 0 9 WITHSCORES` + `ZREVRANK pid` + `ZSCORE pid`.
- **Reconstruction des classements** (`npm run rebuild:leaderboards`, aussi au démarrage si `lb:global` est vide) : général depuis `players.bestScore`, hebdomadaires par agrégation sur `games` (`$unwind players`, `$group` par semaine ISO et joueur, `$max score`).

### 4.4 Critères d'acceptation de la phase 1 (tests automatisés)
- [x] Les validateurs refusent un document invalide (pseudo de 2 caractères, inventaire de 31 emplacements, qty 11).
- [x] Un pseudo existant (même casse différente) est refusé.
- [x] Achat avec or insuffisant : rien ne change, aucune ligne dans `merchantTransactions`.
- [x] Deux achats concurrents sur la même version : un seul réussit.
- [x] Sauvegarde concurrente : le conflit de version est détecté et réessayé.
- [x] Session supprimée → jeton refusé en < 1 s (REST et socket).
- [x] Deuxième connexion du même compte refusée tant que `presence` existe.
- [x] 31ᵉ entrée en 1 s et 6ᵉ message en 10 s refusés.
- [x] Classements : `FLUSHALL` puis reconstruction → mêmes top 10 et rangs.
- [x] TTL : index TTL présents sur `chatMessages.sentAt` (7 j) et `gameRecords.createdAt` (30 j).
- [x] `saves:pending` : MongoDB arrêté pendant une sauvegarde → aucune perte après redémarrage.

---

## 5. Phase 2 : le jeu (site web, accessible sur `http://IP:GAME_PORT`)

### 5.1 API REST (préfixe `/api`, JSON, erreurs `{error:{code,message}}`)

| Méthode | Route | Rôle | UC / EF |
|---|---|---|---|
| POST | `/auth/register` | Créer un compte | UC-01, EF-01 |
| POST | `/auth/login` | Connexion → `{token, player, reconnect?}` | UC-01, UC-13 |
| POST | `/auth/logout` | Révoque la session | UC-13 |
| GET | `/me` | Profil, niveau, XP, or, stats calculées | |
| POST | `/me/intro-seen` | Mémorise l'intro vue | [Proposition] |
| DELETE | `/me` | Suppression du compte (body `{confirm:"SUPPRIMER"}`) | UC-12, EF-02 |
| GET | `/config` | Classes, ennemis, améliorations (pour l'affichage) | |
| GET | `/catalog` | Les 26 objets | |
| GET | `/inventory` | Inventaire + équipement + stats par classe | UC-06 |
| POST | `/inventory/equip` | `{class, slot}` | UC-06, EF-07 |
| POST | `/inventory/unequip` | `{class, kind}` | UC-06 |
| POST | `/inventory/discard` | `{slot, qty}` | UC-06 |
| GET | `/shop` | Stock du marchand | UC-07 |
| POST | `/shop/buy` | `{itemId, qty}` | UC-07, EF-08 |
| POST | `/shop/sell` | `{slot, qty}` | UC-07, EF-08 |
| GET | `/leaderboard/global` | Top 10 + rang du joueur | EF-17 |
| GET | `/leaderboard/weekly` | Top 10 + rang du joueur | EF-17 |
| GET | `/games/history` | 20 dernières parties | |
| GET | `/admin/players?pseudo=` | Recherche (admin) | UC-10 |
| POST | `/admin/players/:id/suspend` | Suspendre / réactiver (admin) | UC-10, EF-18 |
| GET/PUT | `/admin/balance` | Lire / modifier les paramètres (admin) | EF-18 |
| GET | `/health`, `/metrics` | Santé, joueurs connectés, durée des ticks | ENF-14 |

Le marchand et l'inventaire modifiable sont refusés pendant une partie (`IN_GAME`).

### 5.2 Protocole Socket.IO

Connexion : `io({ auth: { token } })`. Toutes les charges utiles sont validées par zod.

**Client → serveur**

| Événement | Charge | Rôle |
|---|---|---|
| `lobby:create` | – | Crée un groupe → code à 6 caractères (A-Z sans O/I, 2-9) |
| `lobby:join` | `{code}` | Rejoint (`CODE_UNKNOWN`, `GROUP_FULL`, `GROUP_IN_GAME`) |
| `lobby:leave` | – | Quitte ; si chef, le plus ancien membre devient chef |
| `lobby:class` | `{class}` | Choix de classe |
| `lobby:ready` | `{ready}` | Prêt / pas prêt |
| `lobby:start` | – | Chef uniquement, tous prêts |
| `game:input` | `{seq, dir:[x,y], aim:[x,y], attack, skill: 1|2|null, item: 3|4|null}` | Intentions (≤ 30/s) |
| `game:upgrade` | `{upgradeId}` | Choix d'amélioration |
| `chat:send` | `{text}` | ≤ 200 caractères, ≤ 5 / 10 s |

**Serveur → client**

| Événement | Charge |
|---|---|
| `lobby:state` | `{code, leaderId, members:[{pid, pseudo, level, class, ready}]}` |
| `game:start` | `{gameId, seed, step, room:{w, h, obstacles, doors, zone}, players}` |
| `game:snapshot` | 20 Hz : `{tick, ackSeq, players:[{id,x,y,hp,maxHp,state,cooldowns,buffs}], enemies:[...], projectiles:[...], boss?}` |
| `game:events` | `[{type:"damage"|"heal"|"death"|"skill"|"telegraph"|"phase"|"spawn"|"levelUp", ...}]` |
| `game:roomCleared` | `{step, loot:[{itemId, rarity, convertedToGold}], xp, gold}` (individuel) |
| `game:nextRoom` | `{step, room}` |
| `game:upgradeChoice` | `{choices:[3 ids], deadline}` + `game:upgradeProgress {chosen:[pid]}` |
| `game:end` | `{result, players:[{pid, kills, score}], me:{xp, levelBefore, levelAfter, gold, items, rankGlobal, rankWeekly}}` |
| `player:status` | `{pid, status:"alive"|"down"|"disconnected"}` |
| `chat:message` | `{pid, pseudo, text, sentAt}` |
| `session:revoked` | `{reason}` |
| `error` | `{code, message}` |

### 5.3 Moteur serveur
- Boucle à **20 Hz** (50 ms) par partie. Mesurer la durée de chaque tick (ENF-02 : < 5 ms pour 4 joueurs).
- **PRNG à graine** (mulberry32) : une même graine redonne le même donjon (obstacles, positions d'apparition des ennemis).
- Vitesse maximale vérifiée (4 cases/s, ×1,2 avec l'amélioration *Pas léger*) : un déplacement plus grand est ignoré (ENF-11).
- Collisions cercle/rectangle contre obstacles et bords ; projectiles réels qui peuvent être esquivés.
- Ennemis par groupes, activés quand un joueur approche à moins de **10 cases** ou les attaque.
- **Client** : prédiction du joueur local puis recalage en douceur sur le serveur ; autres entités interpolées avec ~100 ms de retard (ENF-01, ENF-03).

### 5.4 Écrans du client (scènes Phaser)
1. **Login** : pseudo + mot de passe, contrôles de longueur, erreurs lisibles ; trois états (attente, succès, erreur) sur tout écran qui parle au serveur.
2. **Intro** [Proposition] : 20–30 s, passable, une seule fois par compte, rejouable depuis Options.
3. **Menu** : pseudo, niveau, barre d'XP, or ; Jouer, Inventaire, Marchand, Classements, Options (revoir l'intro, supprimer le compte, se déconnecter).
4. **Inventaire** : 30 emplacements, cadre coloré par rareté, sélecteur de classe, équiper / jeter, statistiques renvoyées par le serveur.
5. **Marchand** : onglets Acheter / Vendre, boutons grisés si or ou place insuffisants.
6. **Classements** : général et hebdomadaire, top 10 + rang du joueur.
7. **Groupe et salon** : créer (code en grand + copier) ou rejoindre ; membres, classe, prêt, couronne du chef ; « Lancer » chez le chef seulement.
8. **Jeu** : caméra qui suit le joueur et s'arrête aux bords ; HUD (PV, niveau, or de la partie, 2 compétences avec recharge, compteurs potion/élixir, coéquipiers, barres de PV ennemis, grande barre de boss, salle, ennemis restants, chrono, flèche vers la porte) ; chat repliable (Entrée), les touches de déplacement sont bloquées pendant la saisie ; bandeau « reconnexion » pendant 60 s en cas de coupure.
9. **Amélioration** : 3 cartes, compte à rebours de 20 s, on voit qui a choisi.
10. **Résultats** : victoire/défaite, ennemis vaincus et score de chacun, XP animée, montée de niveau, or, objets, rangs ; « Rejouer » (même groupe) et « Menu ».
11. **Fin** [Proposition] : le monde reverdit (5–10 s, passable). En cas d'échec, simple fondu.

Contrôles : ZQSD ou flèches ; clic gauche ou espace (visée souris) ; 1 et 2 compétences ; 3 potion ; 4 élixir ; I inventaire (lecture seule en combat) ; Entrée chat.

### 5.5 Ordre de réalisation de la phase 2
1. Un personnage qui se déplace à plusieurs, piloté par le serveur.
2. Une salle de combat : ennemis de mêlée, attaque de base, mort, porte.
3. Connexion, groupe, salon, lancement.
4. Les trois classes et leurs compétences ; les trois comportements d'ennemis.
5. Enchaînement des salles, butin, sauvegarde, écran de résultats, classements.
6. Gardien des Braises.
7. Inventaire et marchand.
— *Les étapes 1 à 7 couvrent toutes les exigences M.* —
8. Araignée et choix d'amélioration [Proposition].
9. Chat, reconnexion 60 s, administration, suppression de compte.
10. Effets visuels (flash, chiffres de dégâts, tremblement, cercles d'annonce), intro et fin, son.

---

## 6. Phase 3 : preuves des exigences non fonctionnelles et documentation

| ENF | Preuve attendue | Où |
|---|---|---|
| ENF-01 | Compteur FPS en jeu (touche F3), 60 i/s | client |
| ENF-02 | Durée des ticks dans `/metrics` et les logs, < 5 ms pour 4 joueurs | `docs/results.md` |
| ENF-03 | Test à 150 ms de latence simulée (`tc netem` ou option du client) | vidéo |
| ENF-04 | `tools/bots` : 50 groupes de 4 bots (200 connexions), CPU < 70 % | `docs/results.md` |
| ENF-05 | `autocannon` sur `/me` et sauvegarde, 200 clients, p95 < 100 ms | `docs/results.md` |
| ENF-06 | `tools/volumetry` : 100 000 joueurs, 1 M parties, 2 M messages (~2 Go) ; `explain("executionStats")` avant/après index, requêtes critiques < 50 ms | `docs/results.md` |
| ENF-07 | Tests transaction marchand + verrou optimiste | tests |
| ENF-08 | Index TTL listés (`getIndexes()`) | `docs/results.md` |
| ENF-09 | `tools/backup/backup.sh` et `restore.sh`, durée de restauration mesurée | `docs/results.md` |
| ENF-10 | bcrypt, JWT 24 h, jeton vérifié au handshake Socket.IO | code |
| ENF-11 | Tests anti-triche (téléportation, cadence d'attaque, butin) | tests |
| ENF-12 | Schémas zod sur toutes les entrées | code |
| ENF-13 | **≥ 30 tests** : progression, butin, génération du donjon, marchand, anti-triche, salles | `npm test` |
| ENF-14 | Logs pino JSON, compteur de connectés, durée des ticks | `/metrics` |
| ENF-15 | README, `docs/architecture.md`, `docs/data-model.md`, `docs/results.md` | docs |
| ENF-16 | Benchmark lecture session < 1 ms, rang < 2 ms (p95) | `docs/results.md` |
| ENF-17 | 2 instances : un groupe dont les joueurs sont sur des instances différentes joue et discute | vidéo |
| ENF-18 | `FLUSHALL` Redis → classements reconstruits ; arrêt de MongoDB pendant une partie → aucune perte | vidéo |

Requêtes critiques à mesurer pour ENF-06 : login par pseudo, lecture du profil, sauvegarde de fin de salle, historique des 20 dernières parties d'un joueur, 50 derniers messages d'un groupe, reconstruction du classement hebdomadaire.

---

## 7. Règles du jeu (données à mettre dans `seed/gameConfig.json` et `seed/items.json`)

Unité : la **case** = 64 px. Les éléments **[Proposition]** sont des ajouts de l'équipe aux règles v1.0.

### 7.1 Parcours d'une partie

| Étape | Lieu | Taille (cases) | Facteur de difficulté |
|---|---|---|---|
| 0 Salle 1 | Zone verte | 40 × 30 | ×1 |
| 1 Salle 2 | Zone verte | 40 × 30 | ×1,3 |
| 2 Araignée géante [Proposition] | Zone verte | 24 × 18 | – |
| 3 Choix d'amélioration [Proposition] | écran | – | – |
| 4 Salle 3 | Zone de braise | 40 × 30 | ×1,6 |
| 5 Salle 4 | Zone de braise | 40 × 30 | ×1,9 |
| 6 Gardien des Braises | Zone de braise | 24 × 18 | – |

- Facteur = `1 + 0,3 × (n° de salle − 1)` : multiplie PV et attaque des ennemis, XP et or gagnés.
- Obstacles par salle de combat : 8 à 16 (règles : 3 à 8 pour 20 × 15, doublé pour la nouvelle taille).
- La porte s'ouvre quand tous les ennemis sont vaincus ; on passe quand tous les joueurs vivants sont devant.
- Entre deux étapes : +30 % des PV max (`soinEntreSalles`) ; un joueur hors combat revient avec 50 %.
- Sauvegarde à la fin de chaque salle et de chaque boss.
- Réussite si le Gardien est vaincu ; échec si tous les joueurs sont hors combat en même temps (gains des salles terminées conservés).

### 7.2 Classes
Statistique au niveau n = `floor(base + croissance × (n − 1))`.

| Classe | PV | Attaque | Défense | Rôle |
|---|---|---|---|---|
| Guerrier | 120 (+12) | 10 (+1) | 6 (+0,5) | Mêlée, solide |
| Mage | 70 (+6) | 14 (+1,5) | 2 (+0,25) | Zone à distance, fragile |
| Archer | 90 (+9) | 12 (+1,25) | 3 (+0,35) | Distance soutenue, mobile |

Contrôle (tests) — niveau 20 : Guerrier 348 PV / 29 att / 15 déf ; Mage 184 / 42 / 6 ; Archer 261 / 35 / 9.

| Classe | Action | Effet | Dégâts | Recharge | Niv. |
|---|---|---|---|---|---|
| Guerrier | Attaque de base | Mêlée, portée 1,5 case | ×1 | 0,6 s | 1 |
| Guerrier | Coup puissant | Arc de 90° devant le joueur | ×2 | 6 s | 1 |
| Guerrier | Cri de guerre | −30 % de dégâts reçus pour tout le groupe pendant 5 s | – | 15 s | 5 |
| Mage | Attaque de base | Projectile, portée 7 cases | ×0,9 | 0,8 s | 1 |
| Mage | Boule de feu | Explosion, rayon 2 cases | ×1,8 | 5 s | 1 |
| Mage | Bouclier arcanique | Absorbe 25 % des PV max pendant 6 s | – | 14 s | 5 |
| Archer | Attaque de base | Projectile, portée 8 cases | ×0,9 | 0,7 s | 1 |
| Archer | Tir précis | Flèche perforante, une cible | ×2 | 4 s | 1 |
| Archer | Pluie de flèches | 3 impacts (1/s), rayon 3 cases | ×1,2 | 12 s | 5 |

Vitesse de déplacement : 4 cases/s.

### 7.3 Combat
```
dégâts = max(1, round(attaque × multiplicateur × multiplicateurDegats × 100 / (100 + 5 × défense_cible)))
```
(`multiplicateurDegats` ne s'applique qu'aux dégâts infligés par les joueurs.)
- Attaque joueur = attaque de classe + bonus arme (+ bonus att. de l'armure du mage), ×1,25 sous élixir.
- Défense joueur = défense de classe + bonus armure. PV max = PV de classe + bonus armure.
- Potion de soin : +40 % des PV max, 10 s entre deux potions. Élixir de force : +25 % d'attaque pendant 15 s.
- À 0 PV : hors combat jusqu'à la fin de la salle, reçoit quand même XP, or et butin de la salle.

### 7.4 Progression
- XP cumulée pour le niveau n : `100 × (n − 1)²`, niveau max 20 (niv. 5 = 1 600 ; niv. 10 = 8 100 ; niv. 20 = 36 100).
- XP = ennemis vaincus × facteur + 50 × facteur par salle terminée + boss, le tout × `multiplicateurXP`.
- Compétence 2 débloquée au niveau 5.

### 7.5 Ennemis
| Comportement | PV | Att. | Déf. | Portée | Cadence | XP | Or | Zone verte [Proposition] | Zone de braise |
|---|---|---|---|---|---|---|---|---|---|
| Mêlée | 40 | 12 | 3 | 1,2 case | 1,2 s | 15 | 5 | Loup | Brûlegriffe |
| Distance | 30 | 10 | 1 | 6 cases | 2 s | 20 | 7 | Gobelin lanceur | Archer cendré |
| Soutien | 35 | 6 | 2 | 5 cases | 3 s | 25 | 10 | Chaman | Prêtre des cendres |

- Mêlée : fonce sur le joueur le plus proche.
- Distance : reste à 4–6 cases, tire sur le plus proche, recule si on s'approche.
- Soutien : reste derrière, soigne l'ennemi le plus blessé de 15 % de ses PV max toutes les 3 s.
- Signal visible avant chaque attaque.

| Salle | Mêlée | Distance | Soutien | Total |
|---|---|---|---|---|
| 1 | 4 | 2 | 0 | 6 |
| 2 | 4 | 3 | 1 | 8 |
| 3 | 4 | 4 | 2 | 10 |
| 4 | 5 | 4 | 3 | 12 |

Coopération : PV des ennemis et des boss × `(1 + pvEnnemisParJoueurSupp × (joueurs − 1))` × `multiplicateurPVEnnemis`.

### 7.6 Boss
**Araignée géante** [Proposition] — une phase. PV 500, Att. 18, Déf. 5. Rapporte 150 XP et 100 or à chaque joueur ; butin d'une salle normale ; compte comme une salle terminée pour le score.

| Attaque | Description | Dégâts | Intervalle |
|---|---|---|---|
| Bond | Saute sur un joueur ; cercle au sol 1 s avant l'impact | ×1,2 | 6 s |
| Jet de toile | Projectile, ralentit la cible de 50 % pendant 2 s | ×0,5 | 4 s |
| Ponte | 2 ennemis de mêlée | – | 15 s |

**Gardien des Braises** — PV 800 (×1,5 à 2 joueurs, ×2 à 3, ×2,5 à 4), Att. 25, Déf. 8. Rapporte 300 XP et 200 or à chaque joueur.

| Phase | Attaque | Description | Dégâts | Intervalle |
|---|---|---|---|---|
| 1 (100–50 %) | Charge | Fonce sur un joueur, frappe en mêlée | ×1 | 5 s |
| 1 | Salve de braises | 3 projectiles en éventail | ×0,6 | 4 s |
| 2 (< 50 %, vitesse +30 %) | Charge | Plus rapide | ×1 | 4 s |
| 2 | Nova de feu | Zone autour du boss, cercle d'annonce 1,5 s | ×1,5 | 8 s |
| 2 | Invocation | 2 Brûlegriffes | – | 15 s |

Passage en phase 2 instantané, annoncé par un effet visuel et sonore.

### 7.7 Améliorations de classe [Proposition]
Après l'araignée, 1 choix parmi 3, valable pour la partie seulement. 20 s ; sans choix, la première carte est prise.

| Classe | Défensive | Cadence | Zone / mobilité |
|---|---|---|---|
| Guerrier | Rempart : PV max +25 % | Fureur : Coup puissant 6 → 4 s | Tourbillon : arc 90° → 180° |
| Mage | Robe renforcée : PV max +30 % | Concentration : Boule de feu 5 → 3,5 s | Brasier : rayon 2 → 3 cases |
| Archer | Pas léger : vitesse +20 % | Tir rapide : attaque de base 0,7 → 0,5 s | Flèche perçante : Tir précis touche toute la ligne |

### 7.8 Butin et catalogue
- Fin de chaque salle (et araignée) : 2 objets par joueur, tirés pour lui seul. Après le Gardien : 3 objets dont au moins un rare ou mieux.
- Type : arme 35 %, armure 35 %, consommable 30 %. Arme et armure de la classe jouée. Consommables toujours communs (potion ou élixir, 50/50).
- Rareté (× `multiplicateurButinRare` sur rare et plus, puis renormalisation) :

| Rareté | Salles | Gardien | Valeur (×) |
|---|---|---|---|
| Commun | 60 % | 30 % | ×1 |
| Rare | 28 % | 40 % | ×3 |
| Épique | 10 % | 22 % | ×8 |
| Légendaire | 2 % | 8 % | ×20 |

- Inventaire : 30 emplacements, consommables empilables par 10. Inventaire plein : l'objet est converti en or à sa valeur de rachat (40 %).
- Les bonus du catalogue ci-dessous sont les valeurs finales (pas de multiplicateur supplémentaire).

| id | Nom | Type | Classe | Rareté | Bonus | Valeur |
|---|---|---|---|---|---|---|
| sword_iron | Épée en fer | arme | guerrier | commun | att +4 | 50 |
| sword_steel | Épée d'acier | arme | guerrier | rare | att +6 | 150 |
| sword_rune | Épée runique | arme | guerrier | épique | att +8 | 400 |
| sword_ember | Lame des Braises | arme | guerrier | légendaire | att +12 | 1000 |
| staff_oak | Bâton de chêne | arme | mage | commun | att +5 | 50 |
| staff_crystal | Bâton de cristal | arme | mage | rare | att +8 | 150 |
| staff_arcane | Bâton arcanique | arme | mage | épique | att +10 | 400 |
| scepter_aldor | Sceptre d'Aldor | arme | mage | légendaire | att +15 | 1000 |
| bow_short | Arc court | arme | archer | commun | att +4 | 50 |
| bow_long | Arc long | arme | archer | rare | att +6 | 150 |
| bow_wind | Arc des vents | arme | archer | épique | att +8 | 400 |
| bow_dawn | Arc de l'Aube ardente | arme | archer | légendaire | att +12 | 1000 |
| armor_chain | Cotte de mailles | armure | guerrier | commun | déf +4, PV +20 | 40 |
| armor_steel | Plastron d'acier | armure | guerrier | rare | déf +6, PV +30 | 120 |
| armor_rune | Armure runique | armure | guerrier | épique | déf +8, PV +40 | 320 |
| armor_phoenix | Armure du Phénix | armure | guerrier | légendaire | déf +12, PV +60 | 800 |
| robe_linen | Robe de lin | armure | mage | commun | déf +1, PV +10, att +1 | 40 |
| robe_embroidered | Robe brodée | armure | mage | rare | déf +2, PV +15, att +2 | 120 |
| robe_arcane | Robe arcanique | armure | mage | épique | déf +2, PV +20, att +2 | 320 |
| robe_ashes | Robe des Cendres | armure | mage | légendaire | déf +3, PV +30, att +3 | 800 |
| leather_vest | Veste de cuir | armure | archer | commun | déf +2, PV +15 | 40 |
| leather_reinforced | Cuir renforcé | armure | archer | rare | déf +3, PV +23 | 120 |
| leather_scale | Cuir d'écailles | armure | archer | épique | déf +4, PV +30 | 320 |
| cloak_hunter | Manteau du Chasseur | armure | archer | légendaire | déf +6, PV +45 | 800 |
| potion_heal | Potion de soin | consommable | – | commun | +40 % PV, délai 10 s | 20 |
| elixir_strength | Élixir de force | consommable | – | commun | att +25 % pendant 15 s | 35 |

### 7.9 Économie
- Or des ennemis : 5 / 7 / 10 × facteur de salle ; araignée 100 ; Gardien 200.
- Marchand (hors partie uniquement) : achat à la valeur, vente à 40 %. Stock illimité : équipements communs et rares des 3 classes, potions, élixirs. Épiques et légendaires : butin uniquement.

### 7.10 Coopération
- Groupe de 1 à 4 joueurs, code de 6 caractères valable 10 minutes. Jouer seul = groupe d'un joueur.
- Récompenses individuelles (XP, or, butin), y compris pour les joueurs hors combat.
- Déconnexion : le personnage reste 60 s marqué « déconnecté » ; s'il revient, il retrouve la partie ; sinon il est retiré et ses gains sont sauvegardés.

### 7.11 Score
```
score = ennemis vaincus × 10 + étapes terminées × 100 + Gardien vaincu × 500 − durée (s) / 2   (minimum 0)
```
Ennemis vaincus : personnel. Salles terminées (araignée comprise) et Gardien : collectifs. Le meilleur score de chaque joueur alimente le classement général et le classement hebdomadaire.

---

## 8. Correspondance cas d'utilisation → réalisation

| UC | Titre | Priorité des EF liées | Bases utilisées |
|---|---|---|---|
| UC-01 | S'inscrire et se connecter | M | Mongo `players` ; Redis `session`, `presence` |
| UC-02 | Créer ou rejoindre un groupe | M | Redis `group:*` |
| UC-03 | Préparer et lancer la partie | M | Redis `group:*` ; Mongo `games` |
| UC-04 | Combattre en coopération | M | Mémoire ; Redis `rate:input` ; adaptateur |
| UC-05 | Récupérer du butin | M | Mongo `players.inventory` |
| UC-06 | Gérer son inventaire | M | Mongo `players` |
| UC-07 | Marchand | M | Mongo transaction `players` + `merchantTransactions` |
| UC-08 | Déconnexion / reconnexion | S | Redis `reconnect`, `game:{gid}:instance` |
| UC-09 | Terminer un donjon | M | Mongo `games`, `players` ; Redis `lb:*` |
| UC-10 | Administrer | S | Mongo `players`, `gameConfig.balance`, `adminActions` ; Redis pub/sub |
| UC-11 | Chat de groupe | S | Mongo `chatMessages` ; Redis `rate:chat`, pub/sub |
| UC-12 | Supprimer son compte | S | Mongo + Redis |
| UC-13 | Session et présence | M | Redis `session`, `presence`, `rate:*` |
| UC-14 | Enregistrer une partie | – | Mongo `gameRecords` |

Chaque UC fera l'objet d'une vidéo de démonstration de 5 minutes.

---

## 9. Scripts npm (serveur)

```
npm run dev                    # serveur en développement
npm run build && npm start
npm run seed                   # gameConfig + items + compte admin
npm run db:indexes             # crée validateurs et index
npm run rebuild:leaderboards
npm test                       # ≥ 30 tests
npm run volumetry -- --players 100000 --games 1000000 --chat 2000000   # tools/ monté dans /app/tools
npm run bots -- --groups 50
npm run bench                  # ENF-16
```

---

## 10. État d'avancement

| Phase | Statut | Notes |
|---|---|---|
| 0 Infrastructure | terminé | Stack `embers` (mongo rs0, redis, game-1/2, nginx). Sur ce VPS `GAME_PORT=8090` (8080 est déjà pris par un autre projet). `/api/health` OK depuis l'IP publique ; 27017 et 6379 fermés. ufw n'est pas installé : pare-feu non modifié (autres services en production sur la machine). |
| 1 Bases de données | terminé | 29 tests (`docker compose run --rm -T -v ./server:/app -v /app/node_modules game-1 npm test`), base `embers_test` + Redis db 1. Le critère « FLUSHALL » est testé avec `FLUSHDB` sur la base de test. `saves:pending` aussi vérifié avec un vrai `docker compose stop mongo` : mise en attente en ~10 s, rejeu sans perte. bcrypt via `bcryptjs` (même algorithme, sans compilation native sous Alpine). |
| 2 Jeu | code terminé, à valider sur la stack | API REST complète (section 5.1), protocole Socket.IO complet (section 5.2), moteur 20 Hz, 12 scènes Phaser, page `/admin`. 32 tests unitaires sans base (`npx vitest run tests/game.test.ts tests/rules.test.ts`) + `tests/realtime.test.ts` (nécessite Mongo/Redis). Reste à faire : `docker compose up -d --build` puis partie complète à 2 instances. |
| 3 Preuves ENF et docs | outils et docs faits, mesures à relever | `tools/volumetry` (génération + explain avant/après via `hint $natural`), `tools/bots` (N groupes de 4 bots qui jouent), `tools/bench` (ENF-16 + sauvegarde), `tools/backup` (mongodump/restore chronométrés). Docs : `architecture.md`, `data-model.md`, `enf-coverage.md`, `results.md` (tableaux « à mesurer »). Les outils se lancent dans le conteneur avec `-v ./tools:/app/tools` (voir `docs/enf-coverage.md`). Durées de tick loguées chaque minute. |
