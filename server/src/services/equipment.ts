import { ObjectId } from 'mongodb';
import { col, type ClassId, type PlayerDoc } from '../db/mongo';
import { playerStats } from '../game/combat';
import { catalog } from './catalog';
import { AppError } from '../errors';
import { addItem, removeFromSlot } from './inventory';

// ---------- opérations sur le compte (verrou optimiste, ENF-07) ----------

const CLASSES: ClassId[] = ['warrior', 'mage', 'archer'];

async function load(pid: string) {
  const p = await col.players().findOne({ _id: new ObjectId(pid) }, { projection: { passwordHash: 0 } });
  if (!p) throw new AppError('PLAYER_UNKNOWN', 'Compte introuvable', 404);
  return p;
}

async function write(p: PlayerDoc, set: Partial<PlayerDoc>) {
  const r = await col.players().updateOne({ _id: p._id, version: p.version }, { $set: set, $inc: { version: 1 } });
  if (r.modifiedCount !== 1) throw new AppError('VERSION_CONFLICT', 'Le profil a changé, réessayez', 409);
}

/** Inventaire + équipement + statistiques calculées pour chaque classe. */
export async function inventoryView(pid: string) {
  const p = await load(pid);
  const cat = await catalog();
  const stats = Object.fromEntries(CLASSES.map((c) => {
    const e = p.equipment[c];
    return [c, playerStats(c, p.level, e.weapon ? cat.get(e.weapon) : null, e.armor ? cat.get(e.armor) : null)];
  }));
  return { inventory: p.inventory, equipment: p.equipment, stats, gold: p.gold, level: p.level, version: p.version };
}

/** Équipe l'objet de l'emplacement ; l'ancien équipement reprend cet emplacement. */
export async function equip(pid: string, cls: ClassId, slot: number) {
  const p = await load(pid);
  const entry = p.inventory.find((e) => e.slot === slot);
  if (!entry) throw new AppError('SLOT_EMPTY', 'Emplacement vide');
  const item = (await catalog()).get(entry.itemId)!;
  if (item.type === 'consumable' || item.class !== cls) throw new AppError('NOT_EQUIPPABLE', 'Objet non équipable pour cette classe');
  const kind = item.type as 'weapon' | 'armor';
  const prev = p.equipment[cls][kind];
  const inventory = p.inventory.filter((e) => e.slot !== slot);
  if (prev) inventory.push({ slot, itemId: prev, qty: 1 });
  inventory.sort((a, b) => a.slot - b.slot);
  await write(p, { inventory, equipment: { ...p.equipment, [cls]: { ...p.equipment[cls], [kind]: item._id } } });
  return inventoryView(pid);
}

export async function unequip(pid: string, cls: ClassId, kind: 'weapon' | 'armor') {
  const p = await load(pid);
  const id = p.equipment[cls][kind];
  if (!id) throw new AppError('NOTHING_EQUIPPED', 'Rien à retirer');
  const { inventory, overflow } = addItem(p.inventory, (await catalog()).get(id)!, 1);
  if (overflow) throw new AppError('INVENTORY_FULL', 'Inventaire plein');
  await write(p, { inventory, equipment: { ...p.equipment, [cls]: { ...p.equipment[cls], [kind]: null } } });
  return inventoryView(pid);
}

export async function discard(pid: string, slot: number, qty: number) {
  const p = await load(pid);
  await write(p, { inventory: removeFromSlot(p.inventory, slot, qty).inventory });
  return inventoryView(pid);
}
