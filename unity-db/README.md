# Bases Embers (MongoDB + Redis) pour le projet Unity

Même schéma que la version web : 8 collections MongoDB avec validateurs, index (dont les TTL du chat et des enregistrements),
configuration du jeu et catalogue de 26 objets. Les clés Redis suivent les mêmes conventions (voir README principal §4.3).

```bash
cp .env.example .env      # changer les mots de passe
docker compose up -d      # mongo + redis ; mongo-init prépare la base puis s'arrête
```

Connexions (depuis la machine hôte) :
- MongoDB : `mongodb://admin:<MONGO_ROOT_PASSWORD>@localhost:27017/embers?authSource=admin&directConnection=true`
  (`directConnection=true` est nécessaire : le replica set s'annonce sous le nom interne `mongo`). Transactions disponibles.
- Redis : `localhost:6379`, mot de passe `REDIS_PASSWORD`.

`mongo/validators.json`, `gameConfig.json` et `items.json` sont extraits du serveur web
(`server/src/db/mongo.ts`, `server/seed/`). Les recopier si le schéma change là-bas.
Réinitialiser complètement : `docker compose down -v`.
