// Exécuté par le service mongo-init à chaque `docker compose up` : idempotent.
// 1) replica set rs0 (requis pour les transactions), 2) collections + validateurs, 3) index, 4) config + catalogue.
const fs = require('fs');
const load = (f) => JSON.parse(fs.readFileSync(`/init/${f}`, 'utf8'));

try { rs.status(); } catch (e) { rs.initiate({ _id: 'rs0', members: [{ _id: 0, host: 'mongo:27017' }] }); }
while (!db.hello().isWritablePrimary) sleep(500);

const d = db.getSiblingDB(process.env.MONGO_DB || 'embers');
const existing = d.getCollectionNames();
for (const [name, schema] of Object.entries(load('validators.json'))) {
  const opts = { validator: { $jsonSchema: schema }, validationLevel: 'strict' };
  if (existing.includes(name)) d.runCommand({ collMod: name, ...opts });
  else d.createCollection(name, opts);
}

const DAY = 24 * 3600;
d.players.createIndex({ pseudoLower: 1 }, { unique: true });
d.players.createIndex({ 'bestScore.value': -1 });
d.games.createIndex({ 'players.playerId': 1, endedAt: -1 });
d.games.createIndex({ endedAt: -1 });
d.games.createIndex({ status: 1 });
d.gameRecords.createIndex({ gameId: 1, chunk: 1 }, { unique: true });
d.gameRecords.createIndex({ createdAt: 1 }, { expireAfterSeconds: 30 * DAY });
d.chatMessages.createIndex({ groupCode: 1, sentAt: 1 });
d.chatMessages.createIndex({ sentAt: 1 }, { expireAfterSeconds: 7 * DAY });
d.chatMessages.createIndex({ playerId: 1 });
d.merchantTransactions.createIndex({ playerId: 1, at: -1 });
d.adminActions.createIndex({ at: -1 });

const now = new Date();
for (const [id, data] of Object.entries(load('gameConfig.json'))) {
  // balance est modifiable par l'admin : on ne l'écrase pas après la première fois.
  const update = id === 'balance'
    ? { $setOnInsert: { data, updatedAt: now, version: 1 } }
    : { $set: { data, updatedAt: now }, $inc: { version: 1 } };
  d.gameConfig.updateOne({ _id: id }, update, { upsert: true });
}
const items = load('items.json');
for (const item of items) d.items.replaceOne({ _id: item._id }, item, { upsert: true });
print(`base ${d.getName()} prête : ${d.getCollectionNames().length} collections, ${items.length} objets`);
