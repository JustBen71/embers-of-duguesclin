import { Db } from 'mongodb';
import { applyValidators, connectMongo, closeMongo, db } from './mongo';

const DAY = 24 * 3600;

/** Validateurs + tous les index (idempotent). */
export async function ensureSchema(d: Db = db()) {
  await applyValidators(d);
  await Promise.all([
    d.collection('players').createIndex({ pseudoLower: 1 }, { unique: true }),
    d.collection('players').createIndex({ 'bestScore.value': -1 }),
    d.collection('games').createIndex({ 'players.playerId': 1, endedAt: -1 }),
    d.collection('games').createIndex({ endedAt: -1 }),
    d.collection('games').createIndex({ status: 1 }),
    d.collection('gameRecords').createIndex({ gameId: 1, chunk: 1 }, { unique: true }),
    d.collection('gameRecords').createIndex({ createdAt: 1 }, { expireAfterSeconds: 30 * DAY }),
    d.collection('chatMessages').createIndex({ groupCode: 1, sentAt: 1 }),
    d.collection('chatMessages').createIndex({ sentAt: 1 }, { expireAfterSeconds: 7 * DAY }),
    d.collection('chatMessages').createIndex({ playerId: 1 }),
    d.collection('merchantTransactions').createIndex({ playerId: 1, at: -1 }),
    d.collection('adminActions').createIndex({ at: -1 }),
  ]);
}

if (require.main === module) {
  connectMongo()
    .then(() => ensureSchema())
    .then(() => console.log('validateurs et index OK'))
    .finally(() => closeMongo());
}
