import { ObjectId } from 'mongodb';
import { col, isMongoDown, Rarity } from '../db/mongo';
import { keys } from '../db/keys';
import { redis } from '../db/redis';
import { log } from '../log';
import { levelForXp } from '../game/progression';
import { getItem } from './catalog';
import { addItem, sellPrice } from './inventory';

export interface PlayerGains { pid: string; xp: number; gold: number; items: string[]; consumed?: Record<string, number> }
export interface StepUpdate {
  gameId: string;
  step: { index: number; kind: 'room' | 'boss' | 'upgrade'; clearedAt: string; durationSec: number };
}
export interface GameEnd {
  gameId: string; result: 'victory' | 'defeat'; endedAt: string; durationSec: number;
  players: {
    playerId: string; pseudo: string; class: 'warrior' | 'mage' | 'archer'; levelAtStart: number; upgrade: string | null;
    kills: number; score: number; xpGained: number; goldGained: number;
    loot: { itemId: string; rarity: Rarity; convertedToGold: boolean }[]; leftAt: string | null;
  }[];
}
type Pending = { kind: 'player'; data: PlayerGains } | { kind: 'game'; data: StepUpdate } | { kind: 'end'; data: GameEnd };

/** Une tentative : lit le joueur, calcule, écrit sous condition de version. null si conflit. */
async function tryApplyGains(g: PlayerGains) {
  const _id = new ObjectId(g.pid);
  const p = await col.players().findOne({ _id }, { projection: { xp: 1, level: 1, inventory: 1, version: 1 } });
  if (!p) return { skipped: true as const }; // compte supprimé entre-temps
  let inventory = p.inventory;
  let gold = g.gold;
  // Consommables utilisés en combat : retirés des piles.
  for (const [itemId, n] of Object.entries(g.consumed ?? {})) {
    let left = n;
    inventory = inventory.flatMap((e) => {
      if (e.itemId !== itemId || left === 0) return [e];
      const take = Math.min(left, e.qty);
      left -= take;
      return e.qty === take ? [] : [{ ...e, qty: e.qty - take }];
    });
  }
  const loot: { itemId: string; convertedToGold: boolean }[] = [];
  for (const id of g.items) {
    const item = await getItem(id);
    const r = addItem(inventory, item, 1);
    if (r.overflow) gold += sellPrice(item); // inventaire plein : converti en or (40 %)
    else inventory = r.inventory;
    loot.push({ itemId: id, convertedToGold: r.overflow > 0 });
  }
  const level = levelForXp(p.xp + g.xp);
  const res = await col.players().updateOne(
    { _id, version: p.version },
    { $inc: { xp: g.xp, gold, version: 1 }, $set: { level, inventory } },
  );
  if (res.modifiedCount !== 1) return null;
  return { levelBefore: p.level, levelAfter: level, gold, loot };
}

/** Écrit les gains d'un joueur ; conflit de version → relit, recalcule, réessaie une fois (UC-09). */
export async function applyGains(g: PlayerGains) {
  const first = await tryApplyGains(g);
  if (first) return { ...first, retried: false };
  const second = await tryApplyGains(g);
  if (second) return { ...second, retried: true };
  log.error({ save: g }, 'conflit de version persistant sur la sauvegarde');
  throw new Error('VERSION_CONFLICT');
}

async function applyStep(u: StepUpdate) {
  await col.games().updateOne(
    { _id: new ObjectId(u.gameId) },
    { $push: { steps: { ...u.step, clearedAt: new Date(u.step.clearedAt) } }, $set: { currentStep: u.step.index + 1 }, $inc: { version: 1 } },
  );
}

async function enqueue(p: Pending) {
  await redis().xadd(keys.savesPending, '*', 'payload', JSON.stringify(p));
  log.warn({ kind: p.kind }, 'MongoDB indisponible : sauvegarde mise en attente dans saves:pending');
}

/**
 * Sauvegarde de fin de salle / boss. Chaque écriture est indépendante :
 * si MongoDB est injoignable, elle part dans le stream Redis saves:pending (ENF-18).
 */
export async function saveStep(step: StepUpdate, gains: PlayerGains[]) {
  const results: Record<string, Awaited<ReturnType<typeof applyGains>> | 'pending'> = {};
  for (const g of gains) {
    try {
      results[g.pid] = await applyGains(g);
    } catch (e) {
      if (!isMongoDown(e)) throw e;
      await enqueue({ kind: 'player', data: g });
      results[g.pid] = 'pending';
    }
  }
  try {
    await applyStep(step);
  } catch (e) {
    if (!isMongoDown(e)) throw e;
    await enqueue({ kind: 'game', data: step });
  }
  return results;
}

/** Fin de partie : résumé dans games, statistiques et meilleur score dans players. */
async function applyGameEnd(d: GameEnd) {
  const endedAt = new Date(d.endedAt);
  const _id = new ObjectId(d.gameId);
  await col.games().updateOne({ _id }, {
    $set: {
      status: d.result, endedAt, durationSec: d.durationSec,
      players: d.players.map((p) => ({ ...p, playerId: new ObjectId(p.playerId), leftAt: p.leftAt ? new Date(p.leftAt) : null })),
    },
    $inc: { version: 1 },
  });
  for (const p of d.players) {
    const pid = new ObjectId(p.playerId);
    await col.players().updateOne({ _id: pid }, { $inc: { 'stats.gamesPlayed': 1, 'stats.victories': d.result === 'victory' ? 1 : 0 } });
    await col.players().updateOne({ _id: pid, 'bestScore.value': { $lt: p.score } }, { $set: { bestScore: { value: p.score, at: endedAt, gameId: _id } } });
  }
}

export async function saveGameEnd(d: GameEnd) {
  try {
    await applyGameEnd(d);
  } catch (e) {
    if (!isMongoDown(e)) throw e;
    await enqueue({ kind: 'end', data: d });
  }
}

/** Rejoue les sauvegardes en attente. Un verrou Redis évite que deux instances rejouent la même entrée. */
export async function drainPending(): Promise<number> {
  const r = redis();
  if (!(await r.set(keys.savesWorkerLock, '1', 'EX', 30, 'NX'))) return 0;
  let done = 0;
  try {
    for (;;) {
      const entries = await r.xrange(keys.savesPending, '-', '+', 'COUNT', 100);
      if (!entries.length) break;
      for (const [id, fields] of entries) {
        const p = JSON.parse(fields[1]) as Pending;
        try {
          if (p.kind === 'player') await applyGains(p.data);
          else if (p.kind === 'game') await applyStep(p.data);
          else await applyGameEnd(p.data);
        } catch (e) {
          if (isMongoDown(e)) return done; // on réessaiera au prochain passage
          log.error({ err: e, pending: p }, 'sauvegarde en attente impossible à rejouer, abandonnée');
        }
        await r.xdel(keys.savesPending, id);
        done++;
      }
    }
  } finally {
    await r.del(keys.savesWorkerLock);
  }
  if (done) log.info({ done }, 'sauvegardes en attente rejouées');
  return done;
}

export function startSavesWorker(everyMs = 5000) {
  return setInterval(() => drainPending().catch((e) => log.error({ err: e }, 'worker saves:pending')), everyMs);
}
