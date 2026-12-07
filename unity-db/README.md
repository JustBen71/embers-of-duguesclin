# Bases Embers (MongoDB + Redis) pour le projet Unity

Même schéma que la version web : 8 collections MongoDB avec validateurs, index (dont les TTL du chat et des enregistrements),
configuration du jeu et catalogue de 26 objets. Les clés Redis suivent les mêmes conventions (voir README principal §4.3).

`docker-compose.yml` est autonome (init, schéma, config et catalogue intégrés) : il peut être copié seul.

```bash
docker compose up -d      # mongo + redis ; mongo-init prépare la base puis s'arrête
```

Mots de passe par défaut `change-me` : les changer via des variables d'environnement ou un `.env` à côté
(`MONGO_ROOT_USER`, `MONGO_ROOT_PASSWORD`, `MONGO_DB`, `REDIS_PASSWORD`, `DB_BIND=0.0.0.0` pour ouvrir au réseau).

Connexions (depuis la machine hôte) :
- MongoDB : `mongodb://admin:<MONGO_ROOT_PASSWORD>@localhost:27017/embers?authSource=admin&directConnection=true`
  (`directConnection=true` est nécessaire : le replica set s'annonce sous le nom interne `mongo`). Transactions disponibles.
- Redis : `localhost:6379`, mot de passe `REDIS_PASSWORD`.

Les blocs `validators.json`, `gameConfig.json` et `items.json` (section `configs:`) sont extraits du serveur web
(`server/src/db/mongo.ts`, `server/seed/`). Les recopier si le schéma change là-bas.
Réinitialiser complètement : `docker compose down -v`.
