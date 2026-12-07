/** Critères d'acceptation de la phase 1 (README §4.4). */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { MongoNetworkError, ObjectId } from 'mongodb';
import { io as ioClient } from 'socket.io-client';
import { col, db } from '../src/db/mongo';
import { keys } from '../src/db/keys';
import { redis } from '../src/db/redis';
import { login, newPlayer, register, revokePlayer } from '../src/services/auth';
import { buy } from '../src/services/merchant';
import { allowChat, allowInput } from '../src/services/rateLimit';
import { isoWeek, rebuildLeaderboards, submitScore, top } from '../src/services/leaderboard';
import { applyGains, drainPending, saveStep } from '../src/services/save';
import { deleteAccount } from '../src/services/account';
import { api, errCode, setupDbs, startServer, teardownDbs } from './helpers';

beforeAll(setupDbs);
afterAll(teardownDbs);

const PWD = 'motdepasse';
let n = 0;
async function makePlayer(fields: Partial<ReturnType<typeof newPlayer>> = {}) {
  const p = { ...newPlayer(`joueur${++n}`, 'x'), ...fields };
  await col.players().insertOne(p);
  return p;
}

describe('validateurs $jsonSchema', () => {
  it('refuse un pseudo de 2 caractères', async () => {
    expect(await errCode(col.players().insertOne(newPlayer('ab', 'x')))).toBe(121);
  });
  it('refuse un inventaire de 31 emplacements', async () => {
    const inventory = Array.from({ length: 31 }, (_, i) => ({ slot: i % 30, itemId: 'potion_heal', qty: 1 }));
    expect(await errCode(col.players().insertOne({ ...newPlayer('trentetun', 'x'), inventory }))).toBe(121);
  });
  it('refuse une quantité de 11', async () => {
    const inventory = [{ slot: 0, itemId: 'potion_heal', qty: 11 }];
    expect(await errCode(col.players().insertOne({ ...newPlayer('qtyonze', 'x'), inventory }))).toBe(121);
  });
});

describe('inscription', () => {
  it('refuse un pseudo existant, même avec une casse différente', async () => {
    await register({ pseudo: 'Kaelis', password: PWD });
    expect(await errCode(register({ pseudo: 'kAELIS', password: PWD }))).toBe('PSEUDO_TAKEN');
  });
  it("n'expose jamais le hash du mot de passe", async () => {
    const p = await register({ pseudo: 'Secret_1', password: PWD });
    expect(p).not.toHaveProperty('passwordHash');
  });
});

describe('marchand (transaction + verrou optimiste)', () => {
  it('or insuffisant : rien ne change, aucune ligne merchantTransactions', async () => {
    const p = await makePlayer({ gold: 100 });
    expect(await errCode(buy(p._id, 'sword_steel', 1))).toBe('INSUFFICIENT_GOLD');
    const after = await col.players().findOne({ _id: p._id });
    expect(after).toMatchObject({ gold: 100, inventory: [], version: 0 });
    expect(await col.merchantTransactions().countDocuments({ playerId: p._id })).toBe(0);
  });
  it('deux achats concurrents sur la même version : un seul réussit', async () => {
    const p = await makePlayer({ gold: 1000 });
    const res = await Promise.all([errCode(buy(p._id, 'sword_iron', 1)), errCode(buy(p._id, 'bow_short', 1))]);
    expect(res.sort()).toEqual(['OK', 'VERSION_CONFLICT']);
    const after = await col.players().findOne({ _id: p._id });
    expect(after!.gold).toBe(950);
    expect(after!.inventory).toHaveLength(1);
    expect(await col.merchantTransactions().countDocuments({ playerId: p._id })).toBe(1);
  });
  it('inventaire plein : INVENTORY_FULL', async () => {
    const inventory = Array.from({ length: 30 }, (_, slot) => ({ slot, itemId: 'sword_iron', qty: 1 }));
    const p = await makePlayer({ gold: 1000, inventory });
    expect(await errCode(buy(p._id, 'bow_short', 1))).toBe('INVENTORY_FULL');
  });
});

describe('sauvegarde de fin de salle', () => {
  it('conflit de version détecté et réessayé', async () => {
    const p = await makePlayer();
    const pid = p._id.toHexString();
    const [a, b] = await Promise.all([
      applyGains({ pid, xp: 100, gold: 10, items: ['potion_heal'] }),
      applyGains({ pid, xp: 200, gold: 20, items: ['sword_iron'] }),
    ]);
    expect([a.retried, b.retried]).toContain(true);
    const after = await col.players().findOne({ _id: p._id });
    expect(after).toMatchObject({ xp: 300, gold: 30, level: 2, version: 2 });
    expect(after!.inventory.map((i) => i.itemId).sort()).toEqual(['potion_heal', 'sword_iron']);
  });
  it('inventaire plein : objet converti en or (40 %)', async () => {
    const inventory = Array.from({ length: 30 }, (_, slot) => ({ slot, itemId: 'sword_iron', qty: 1 }));
    const p = await makePlayer({ inventory });
    const r = await applyGains({ pid: p._id.toHexString(), xp: 0, gold: 0, items: ['sword_steel'] });
    expect(r.loot).toEqual([{ itemId: 'sword_steel', convertedToGold: true }]);
    expect((await col.players().findOne({ _id: p._id }))!.gold).toBe(60);
  });
  it('saves:pending : MongoDB indisponible → aucune perte après retour', async () => {
    const p = await makePlayer();
    const pid = p._id.toHexString();
    const game = await col.games().insertOne({
      _id: new ObjectId(), seed: 1, groupCode: 'ABCDEF', instanceId: 'test', status: 'in_progress', currentStep: 0,
      startedAt: new Date(), endedAt: null, durationSec: null, steps: [], version: 0,
      players: [{ playerId: p._id, pseudo: p.pseudo, class: 'mage', levelAtStart: 1, upgrade: null, kills: 0, score: 0, xpGained: 0, goldGained: 0, loot: [], leftAt: null }],
    });
    const down = () => { throw new MongoNetworkError('connexion perdue'); };
    const s1 = vi.spyOn(col, 'players').mockImplementation(down);
    const s2 = vi.spyOn(col, 'games').mockImplementation(down);
    const step = { gameId: game.insertedId.toHexString(), step: { index: 0, kind: 'room' as const, clearedAt: new Date().toISOString(), durationSec: 90 } };
    const res = await saveStep(step, [{ pid, xp: 150, gold: 25, items: ['potion_heal'] }]);
    expect(res[pid]).toBe('pending');
    expect(await redis().xlen(keys.savesPending)).toBe(2);
    s1.mockRestore();
    s2.mockRestore();

    expect(await drainPending()).toBe(2);
    expect(await redis().xlen(keys.savesPending)).toBe(0);
    expect(await col.players().findOne({ _id: p._id })).toMatchObject({ xp: 150, gold: 25, level: 2 });
    expect(await col.games().findOne({ _id: game.insertedId })).toMatchObject({ currentStep: 1, steps: [{ index: 0 }] });
  });
});

describe('sessions et présence (Redis)', () => {
  it('deuxième connexion refusée tant que presence existe', async () => {
    await register({ pseudo: 'Double', password: PWD });
    await login({ pseudo: 'Double', password: PWD });
    expect(await errCode(login({ pseudo: 'double', password: PWD }))).toBe('ALREADY_CONNECTED');
  });
  it('compte suspendu refusé', async () => {
    await makePlayer({ pseudo: 'Banni', pseudoLower: 'banni', passwordHash: (await import('bcryptjs')).hashSync(PWD, 4), status: 'suspended' });
    expect(await errCode(login({ pseudo: 'Banni', password: PWD }))).toBe('ACCOUNT_SUSPENDED');
  });
  it('session supprimée → jeton refusé en < 1 s (REST et socket)', async () => {
    const srv = await startServer();
    try {
      await register({ pseudo: 'Revoque', password: PWD });
      const { token, player } = await login({ pseudo: 'Revoque', password: PWD });
      expect((await api(srv.url, 'GET', '/me', undefined, token)).status).toBe(200);

      const sock = ioClient(srv.url, { auth: { token }, transports: ['websocket'] });
      await new Promise<void>((ok, ko) => { sock.on('connect', ok); sock.on('connect_error', ko); });
      const revoked = new Promise<number>((ok) => sock.on('session:revoked', () => ok(Date.now())));

      const t0 = Date.now();
      await revokePlayer(player._id.toHexString(), 'suspended');
      expect((await api(srv.url, 'GET', '/me', undefined, token)).status).toBe(401);
      expect((await revoked) - t0).toBeLessThan(1000);
      sock.close();

      // Un nouveau socket avec l'ancien jeton est refusé au handshake.
      const again = ioClient(srv.url, { auth: { token }, transports: ['websocket'] });
      const err = await new Promise<Error>((ok) => again.on('connect_error', ok));
      expect(err.message).toMatch(/révoquée|invalide/);
      again.close();
    } finally {
      await srv.close();
    }
  });
});

describe('limites de débit', () => {
  it('31ᵉ entrée en 1 s refusée', async () => {
    const res = [];
    for (let i = 0; i < 31; i++) res.push(await allowInput('rl-input'));
    expect(res.filter(Boolean)).toHaveLength(30);
    expect(res[30]).toBe(false);
  });
  it('6ᵉ message en 10 s refusé', async () => {
    const res = [];
    for (let i = 0; i < 6; i++) res.push(await allowChat('rl-chat'));
    expect(res).toEqual([true, true, true, true, true, false]);
  });
});

describe('classements', () => {
  it('FLUSH puis reconstruction → mêmes top 10 et rangs', async () => {
    const now = new Date();
    const lastWeek = new Date(now.getTime() - 7 * 86400_000);
    const ids: string[] = [];
    for (let i = 0; i < 15; i++) {
      const best = 100 + i * 37;
      const p = await makePlayer({ bestScore: { value: best, at: lastWeek, gameId: null } });
      const pid = p._id.toHexString();
      ids.push(pid);
      const thisWeek = i % 3 === 0 ? 0 : 50 + i * 11; // partie à 0 point cette semaine pour 1 joueur sur 3
      for (const [score, at] of [[best, lastWeek], [thisWeek, now]] as const) {
        await col.games().insertOne({
          _id: new ObjectId(), seed: i, groupCode: 'LBTEST', instanceId: 't', status: 'defeat', currentStep: 2,
          startedAt: at, endedAt: at, durationSec: 100, steps: [], version: 0,
          players: [{ playerId: p._id, pseudo: p.pseudo, class: 'archer', levelAtStart: 1, upgrade: null, kills: 0, score, xpGained: 0, goldGained: 0, loot: [], leftAt: null }],
        });
        await submitScore(pid, p.pseudo, score, at);
      }
    }
    const snapshot = async () => ({
      global: await top('global', ids[3]),
      weekly: await top('weekly', ids[4]),
      lastWeek: await top('weekly', ids[5], lastWeek),
      zero: await top('weekly', ids[3]),
    });
    const before = await snapshot();
    expect(before.zero.me).toBeNull(); // score 0 : absent du classement, avant comme après reconstruction
    expect(before.global.entries).toHaveLength(10);
    expect(before.weekly.me).not.toBeNull();

    await redis().flushdb();
    expect((await top('global')).entries).toHaveLength(0);
    await rebuildLeaderboards();
    expect(await snapshot()).toEqual(before);
  });
  it('semaine ISO identique à MongoDB', async () => {
    const d = new Date('2027-01-01T12:00:00Z');
    const [r] = await db().aggregate([{ $documents: [{ d }] }, { $project: { y: { $isoWeekYear: '$d' }, w: { $isoWeek: '$d' } } }]).toArray();
    expect(isoWeek(d)).toBe(`${r.y}-W${String(r.w).padStart(2, '0')}`);
  });
});

describe('TTL et index', () => {
  it('index TTL sur chatMessages.sentAt (7 j) et gameRecords.createdAt (30 j)', async () => {
    const ttl = async (c: string, field: string) =>
      (await db().collection(c).indexes()).find((i) => i.key[field] === 1 && Object.keys(i.key).length === 1)?.expireAfterSeconds;
    expect(await ttl('chatMessages', 'sentAt')).toBe(7 * 86400);
    expect(await ttl('gameRecords', 'createdAt')).toBe(30 * 86400);
  });
});

describe('suppression de compte', () => {
  it('supprime les données, anonymise les parties, retire des classements', async () => {
    await register({ pseudo: 'Partant', password: PWD });
    const { player } = await login({ pseudo: 'Partant', password: PWD });
    const _id = player._id;
    const pid = _id.toHexString();
    await col.chatMessages().insertOne({ groupCode: 'X', gameId: null, playerId: _id, pseudo: 'Partant', text: 'salut', sentAt: new Date() });
    await col.games().insertOne({
      _id: new ObjectId(), seed: 1, groupCode: 'X', instanceId: 't', status: 'victory', currentStep: 7,
      startedAt: new Date(), endedAt: new Date(), durationSec: 1, steps: [], version: 0,
      players: [{ playerId: _id, pseudo: 'Partant', class: 'warrior', levelAtStart: 1, upgrade: null, kills: 1, score: 9, xpGained: 0, goldGained: 0, loot: [], leftAt: null }],
    });
    await submitScore(pid, 'Partant', 9);
    await deleteAccount(pid);
    expect(await col.players().countDocuments({ _id })).toBe(0);
    expect(await col.chatMessages().countDocuments({ playerId: _id })).toBe(0);
    expect(await col.games().countDocuments({ 'players.pseudo': '[supprimé]', 'players.playerId': null })).toBe(1);
    expect(await redis().zscore(keys.lbGlobal, pid)).toBeNull();
    expect(await redis().exists(keys.presence(pid), keys.playerSession(pid))).toBe(0);
  });
});
