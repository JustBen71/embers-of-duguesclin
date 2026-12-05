# Modèle de données

Les schémas complets (champs, exemples) sont dans le README, section 4. Ce document explique les
**choix** de modélisation. Sources de vérité dans le code : `server/src/db/mongo.ts` (validateurs),
`server/src/db/indexes.ts` (index), `server/src/db/keys.ts` (clés Redis).

## MongoDB

| Collection | Granularité | Index | Rétention |
|---|---|---|---|
| `players` | 1 doc / joueur (compte + progression + inventaire + équipement) | `pseudoLower` unique, `bestScore.value` -1 | tant que le compte existe |
| `items` | 26 docs, `_id` lisible (`sword_steel`) | `_id` | statique (seed) |
| `gameConfig` | 1 doc / domaine de règles + `balance` | `_id` | relu toutes les 60 s |
| `games` | 1 doc / partie, joueurs **embarqués** | `players.playerId`+`endedAt`, `endedAt`, `status` | indéfinie |
| `gameRecords` | bucket de 500 entrées | `gameId`+`chunk` unique, **TTL 30 j** | 30 jours |
| `chatMessages` | 1 doc / message | `groupCode`+`sentAt`, `playerId`, **TTL 7 j** | 7 jours |
| `merchantTransactions` | 1 doc / achat ou vente | `playerId`+`at` | indéfinie |
| `adminActions` | 1 doc / action | `at` | indéfinie |

### Choix

- **Inventaire et équipement embarqués dans `players`** : toujours lus et écrits avec le joueur ;
  taille bornée (30 emplacements, validée par `$jsonSchema`). Une seule lecture pour le profil, une
  seule écriture atomique pour la sauvegarde de fin de salle.
- **Verrou optimiste `version`** : chaque écriture filtre sur `{_id, version}` et fait `$inc version`.
  Deux écritures concurrentes → une seule passe ; l'autre relit et réessaie (sauvegarde) ou renvoie
  `VERSION_CONFLICT` (marchand).
- **Transaction multi-documents** pour le marchand : `players` + `merchantTransactions` dans
  `withTransaction()` ; d'où le replica set obligatoire.
- **`games.players` embarqués** (≤ 4) : l'historique d'un joueur est une seule requête indexée
  sur `players.playerId` (index multiclé) triée par `endedAt`.
- **Bucket pattern pour `gameRecords`** : 500 entrées par document au lieu d'un document par entrée
  → ~1 000× moins de documents et d'entrées d'index ; écrit hors de la boucle de tick.
- **Index TTL** plutôt que des tâches de purge : le chat (7 j) et les enregistrements (30 j)
  expirent seuls (ENF-08).
- **`pseudoLower`** : unicité insensible à la casse par un index unique simple.
- **`passwordHash`** exclu de toutes les projections sauf au login (`publicProjection`).
- **Suppression de compte** : suppression de `players`, `chatMessages`, `merchantTransactions` ;
  anonymisation (`playerId:null`, `pseudo:"[supprimé]"`) dans `games` pour garder les parties des autres.

## Redis

| Clé | Type | TTL | Rôle |
|---|---|---|---|
| `session:{sid}` | HASH | 24 h | session ; vérifiée (`EXISTS`) à chaque requête et handshake |
| `player:{pid}:session` | STRING | 24 h | session active du joueur (révocation) |
| `presence:{pid}` | STRING | 30 s (renouvelé / 10 s) | `SET NX` : une seule connexion par compte |
| `presence:online` | ZSET | – | joueurs en ligne (score = dernier signe de vie) |
| `group:{code}`, `group:{code}:members` | HASH | 10 min (renouvelé en partie) | salon |
| `player:{pid}:group` | STRING | 10 min | groupe courant |
| `game:{gid}:instance` | STRING | 2 h | instance hôte de la partie |
| `reconnect:{pid}` | HASH | 60 s | fenêtre de reconnexion |
| `rate:input:{pid}`, `rate:chat:{pid}` | STRING (INCR) | 1 s / 10 s | limites de débit (`MULTI` INCR+EXPIRE) |
| `lb:global`, `lb:week:{YYYY-Www}` | ZSET | – / 12 sem. | classements (`ZADD GT`) |
| `lb:names` | HASH | – | pseudo par pid pour l'affichage |
| `saves:pending` | STREAM | – | sauvegardes en attente si MongoDB est indisponible |

### Choix

- **Redis ne contient rien d'irremplaçable** : les sessions se recréent au login, les classements se
  reconstruisent depuis MongoDB (`npm run rebuild:leaderboards`, et automatiquement au démarrage si
  `lb:global` est vide). Seul `saves:pending` est critique, d'où `appendonly yes`.
- **ZSET + `ZADD GT`** : le meilleur score est conservé sans lecture préalable ; top 10 et rang en O(log n).
- **TTL partout où la donnée est temporaire** : pas de nettoyage applicatif à écrire ni à oublier.
