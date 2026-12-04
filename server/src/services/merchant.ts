import { ObjectId } from 'mongodb';
import { col, mongoClient } from '../db/mongo';
import { AppError } from '../errors';
import { getItem } from './catalog';
import { addItem, removeFromSlot, sellPrice } from './inventory';

async function loadPlayer(pid: ObjectId) {
  const p = await col.players().findOne({ _id: pid }, { projection: { gold: 1, inventory: 1, version: 1 } });
  if (!p) throw new AppError('PLAYER_UNKNOWN', 'Joueur inconnu', 404);
  return p;
}

/**
 * Achat (EF-08, ENF-07) : transaction sur players + merchantTransactions, verrou optimiste.
 * La version est lue UNE fois avant la transaction : deux achats lancés sur la même version
 * ne peuvent pas réussir tous les deux (les reprises automatiques de withTransaction gardent cette version).
 */
export async function buy(pid: ObjectId, itemId: string, qty: number) {
  const item = await getItem(itemId);
  if (!item.buyable) throw new AppError('NOT_BUYABLE', 'Objet non vendu par le marchand');
  const p = await loadPlayer(pid);
  const total = item.value * qty;
  if (p.gold < total) throw new AppError('INSUFFICIENT_GOLD', 'Or insuffisant');
  const { inventory, overflow } = addItem(p.inventory, item, qty);
  if (overflow > 0) throw new AppError('INVENTORY_FULL', 'Inventaire plein');

  const session = mongoClient().startSession();
  try {
    await session.withTransaction(async () => {
      const r = await col.players().updateOne(
        { _id: pid, version: p.version, gold: { $gte: total } },
        { $inc: { gold: -total, version: 1 }, $set: { inventory } },
        { session },
      );
      if (r.modifiedCount !== 1) throw new AppError('VERSION_CONFLICT', 'Le profil a changé, réessayez', 409);
      await col.merchantTransactions().insertOne(
        { playerId: pid, kind: 'buy', itemId, qty, unitPrice: item.value, total, goldBefore: p.gold, goldAfter: p.gold - total, at: new Date() },
        { session },
      );
    });
  } finally {
    await session.endSession();
  }
  return { gold: p.gold - total, inventory, version: p.version + 1 };
}

/** Vente à 40 % de la valeur, même schéma transactionnel. */
export async function sell(pid: ObjectId, slot: number, qty: number) {
  const p = await loadPlayer(pid);
  const { inventory, itemId } = removeFromSlot(p.inventory, slot, qty);
  const item = await getItem(itemId);
  const unitPrice = sellPrice(item);
  const total = unitPrice * qty;

  const session = mongoClient().startSession();
  try {
    await session.withTransaction(async () => {
      const r = await col.players().updateOne(
        { _id: pid, version: p.version },
        { $inc: { gold: total, version: 1 }, $set: { inventory } },
        { session },
      );
      if (r.modifiedCount !== 1) throw new AppError('VERSION_CONFLICT', 'Le profil a changé, réessayez', 409);
      await col.merchantTransactions().insertOne(
        { playerId: pid, kind: 'sell', itemId, qty, unitPrice, total, goldBefore: p.gold, goldAfter: p.gold + total, at: new Date() },
        { session },
      );
    });
  } finally {
    await session.endSession();
  }
  return { gold: p.gold + total, inventory, version: p.version + 1 };
}
