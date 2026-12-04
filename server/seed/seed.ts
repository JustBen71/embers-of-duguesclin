import bcrypt from 'bcryptjs';
import { env } from '../src/config/env';
import { closeMongo, col, connectMongo } from '../src/db/mongo';
import { ensureSchema } from '../src/db/indexes';
import { newPlayer } from '../src/services/auth';
import config from './gameConfig.json';
import items from './items.json';

/** Insère / met à jour config + catalogue + compte admin (idempotent). */
export async function seed() {
  await ensureSchema();
  const now = new Date();
  for (const [id, data] of Object.entries(config)) {
    // balance est modifiable par l'admin : un nouveau seed ne l'écrase pas.
    const update = id === 'balance'
      ? { $setOnInsert: { data, updatedAt: now, version: 1 } }
      : { $set: { data, updatedAt: now }, $inc: { version: 1 } };
    await col.gameConfig().updateOne({ _id: id }, update, { upsert: true });
  }
  for (const item of items as any[]) await col.items().replaceOne({ _id: item._id }, item, { upsert: true });
  if (env.ADMIN_PASSWORD && !(await col.players().findOne({ pseudoLower: env.ADMIN_PSEUDO.toLowerCase() }))) {
    await col.players().insertOne(newPlayer(env.ADMIN_PSEUDO, await bcrypt.hash(env.ADMIN_PASSWORD, 10), 'admin'));
  }
}

if (require.main === module) {
  connectMongo()
    .then(seed)
    .then(() => console.log(`seed OK : ${Object.keys(config).length} domaines, ${items.length} objets`))
    .finally(() => closeMongo());
}
