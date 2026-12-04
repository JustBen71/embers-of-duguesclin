import { Db, MongoClient, ObjectId, MongoError } from 'mongodb';
import { env } from '../config/env';

export type ClassId = 'warrior' | 'mage' | 'archer';
export type Rarity = 'common' | 'rare' | 'epic' | 'legendary';
export interface InvEntry { slot: number; itemId: string; qty: number }
export interface Equip { weapon: string | null; armor: string | null }

export interface PlayerDoc {
  _id: ObjectId;
  pseudo: string;
  pseudoLower: string;
  passwordHash: string;
  role: 'player' | 'admin';
  status: 'active' | 'suspended';
  suspension: { at: Date; by: ObjectId; reason: string } | null;
  introSeen: boolean;
  level: number; xp: number; gold: number;
  inventory: InvEntry[];
  equipment: Record<ClassId, Equip>;
  bestScore: { value: number; at: Date | null; gameId: ObjectId | null };
  stats: { gamesPlayed: number; victories: number };
  version: number;
  createdAt: Date;
  lastLoginAt: Date | null;
}

export interface ItemDoc {
  _id: string;
  type: 'weapon' | 'armor' | 'consumable';
  class: ClassId | null;
  rarity: Rarity;
  name: string;
  bonus: { att: number; def: number; hp: number };
  value: number;
  stackMax: number;
  buyable: boolean;
  effect: null | { kind: 'heal'; pct: number; cooldownSec: number } | { kind: 'strength'; pct: number; durationSec: number };
}

export interface GameDoc {
  _id: ObjectId;
  seed: number; groupCode: string; instanceId: string;
  status: 'in_progress' | 'victory' | 'defeat';
  currentStep: number;
  startedAt: Date; endedAt: Date | null; durationSec: number | null;
  steps: { index: number; kind: 'room' | 'boss' | 'upgrade'; clearedAt: Date; durationSec: number }[];
  players: {
    playerId: ObjectId | null; pseudo: string; class: ClassId; levelAtStart: number;
    upgrade: string | null; kills: number; score: number; xpGained: number; goldGained: number;
    loot: { itemId: string; rarity: Rarity; convertedToGold: boolean }[];
    leftAt: Date | null;
  }[];
  version: number;
}

let client: MongoClient | null = null;
let database: Db | null = null;

export async function connectMongo(uri = env.MONGO_URI, dbName = env.MONGO_DB): Promise<Db> {
  // 5 s au lieu de 30 : une base indisponible doit vite basculer sur saves:pending (ENF-18).
  client = new MongoClient(uri, { serverSelectionTimeoutMS: 5000 });
  await client.connect();
  database = client.db(dbName);
  return database;
}

export function db(): Db {
  if (!database) throw new Error('MongoDB non connecté');
  return database;
}
export const mongoClient = () => client!;
export const closeMongo = () => client?.close();

export const col = {
  players: () => db().collection<PlayerDoc>('players'),
  items: () => db().collection<ItemDoc>('items'),
  gameConfig: () => db().collection<{ _id: string; data: any; version: number; updatedAt: Date; updatedBy?: ObjectId }>('gameConfig'),
  games: () => db().collection<GameDoc>('games'),
  gameRecords: () => db().collection('gameRecords'),
  chatMessages: () => db().collection('chatMessages'),
  merchantTransactions: () => db().collection('merchantTransactions'),
  adminActions: () => db().collection('adminActions'),
};

/** Erreur réseau / base injoignable (≠ erreur de validation ou de doublon). */
export function isMongoDown(e: unknown): boolean {
  return e instanceof MongoError && /Network|ServerSelection|Topology|NotConnected|PoolClear/.test(e.name);
}

const str = { bsonType: 'string' };
const int = { bsonType: ['int', 'long', 'double'] };
const date = { bsonType: 'date' };
const oid = { bsonType: 'objectId' };
const nullable = (t: object) => ({ oneOf: [{ bsonType: 'null' }, t] });
const classes = ['warrior', 'mage', 'archer'];
const rarities = ['common', 'rare', 'epic', 'legendary'];
const equip = { bsonType: 'object', required: ['weapon', 'armor'], properties: { weapon: nullable(str), armor: nullable(str) } };

export const validators: Record<string, object> = {
  players: {
    bsonType: 'object',
    required: ['pseudo', 'pseudoLower', 'passwordHash', 'role', 'status', 'level', 'xp', 'gold', 'inventory', 'equipment', 'bestScore', 'stats', 'version', 'createdAt'],
    properties: {
      pseudo: { bsonType: 'string', pattern: '^[A-Za-z0-9_-]{3,16}$' },
      pseudoLower: { bsonType: 'string', pattern: '^[a-z0-9_-]{3,16}$' },
      passwordHash: str,
      role: { enum: ['player', 'admin'] },
      status: { enum: ['active', 'suspended'] },
      suspension: nullable({ bsonType: 'object', required: ['at', 'by', 'reason'] }),
      introSeen: { bsonType: 'bool' },
      level: { ...int, minimum: 1, maximum: 20 },
      xp: { ...int, minimum: 0 },
      gold: { ...int, minimum: 0 },
      inventory: {
        bsonType: 'array', maxItems: 30,
        items: {
          bsonType: 'object', required: ['slot', 'itemId', 'qty'], additionalProperties: false,
          properties: { slot: { ...int, minimum: 0, maximum: 29 }, itemId: str, qty: { ...int, minimum: 1, maximum: 10 } },
        },
      },
      equipment: { bsonType: 'object', required: classes, properties: { warrior: equip, mage: equip, archer: equip } },
      bestScore: { bsonType: 'object', required: ['value'], properties: { value: { ...int, minimum: 0 } } },
      version: { ...int, minimum: 0 },
    },
  },
  items: {
    bsonType: 'object',
    required: ['type', 'class', 'rarity', 'name', 'bonus', 'value', 'stackMax', 'buyable', 'effect'],
    properties: {
      type: { enum: ['weapon', 'armor', 'consumable'] },
      class: { enum: [...classes, null] },
      rarity: { enum: rarities },
      value: { ...int, minimum: 0 },
      stackMax: { ...int, minimum: 1, maximum: 10 },
    },
  },
  gameConfig: { bsonType: 'object', required: ['data', 'version', 'updatedAt'] },
  games: {
    bsonType: 'object',
    required: ['seed', 'groupCode', 'instanceId', 'status', 'currentStep', 'startedAt', 'steps', 'players', 'version'],
    properties: {
      status: { enum: ['in_progress', 'victory', 'defeat'] },
      currentStep: { ...int, minimum: 0, maximum: 7 },
      players: {
        bsonType: 'array', minItems: 1, maxItems: 4,
        items: { bsonType: 'object', required: ['playerId', 'pseudo', 'class', 'score'], properties: { class: { enum: classes } } },
      },
    },
  },
  gameRecords: { bsonType: 'object', required: ['gameId', 'chunk', 'inputs', 'createdAt'], properties: { inputs: { bsonType: 'array', maxItems: 500 }, createdAt: date } },
  chatMessages: {
    bsonType: 'object', required: ['groupCode', 'playerId', 'pseudo', 'text', 'sentAt'],
    properties: { text: { bsonType: 'string', minLength: 1, maxLength: 200 }, sentAt: date, playerId: oid },
  },
  merchantTransactions: {
    bsonType: 'object', required: ['playerId', 'kind', 'itemId', 'qty', 'unitPrice', 'total', 'goldBefore', 'goldAfter', 'at'],
    properties: { kind: { enum: ['buy', 'sell'] }, qty: { ...int, minimum: 1 }, goldAfter: { ...int, minimum: 0 } },
  },
  adminActions: {
    bsonType: 'object', required: ['adminId', 'action', 'at'],
    properties: { action: { enum: ['suspend', 'unsuspend', 'setParam'] } },
  },
};

/** Crée les collections ou met à jour leur validateur (idempotent). */
export async function applyValidators(d: Db = db()) {
  const existing = new Set((await d.listCollections({}, { nameOnly: true }).toArray()).map((c) => c.name));
  for (const [name, schema] of Object.entries(validators)) {
    const validator = { $jsonSchema: schema };
    if (existing.has(name)) await d.command({ collMod: name, validator, validationLevel: 'strict' });
    else await d.createCollection(name, { validator, validationLevel: 'strict' });
  }
}
