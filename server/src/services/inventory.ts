import type { InvEntry, ItemDoc } from '../db/mongo';
import { AppError } from '../errors';

export const SLOTS = 30;

/**
 * Ajoute qty exemplaires d'un objet (empilement jusqu'à stackMax, puis premiers emplacements libres).
 * Renvoie un NOUVEL inventaire et le nombre d'exemplaires qui n'ont pas trouvé de place.
 */
export function addItem(inv: InvEntry[], item: ItemDoc, qty: number): { inventory: InvEntry[]; overflow: number } {
  const out = inv.map((e) => ({ ...e }));
  let left = qty;
  for (const e of out) {
    if (left === 0) break;
    if (e.itemId !== item._id || e.qty >= item.stackMax) continue;
    const n = Math.min(left, item.stackMax - e.qty);
    e.qty += n;
    left -= n;
  }
  const used = new Set(out.map((e) => e.slot));
  for (let slot = 0; slot < SLOTS && left > 0; slot++) {
    if (used.has(slot)) continue;
    const n = Math.min(left, item.stackMax);
    out.push({ slot, itemId: item._id, qty: n });
    left -= n;
  }
  out.sort((a, b) => a.slot - b.slot);
  return { inventory: out, overflow: left };
}

/** Retire qty exemplaires de l'emplacement slot. */
export function removeFromSlot(inv: InvEntry[], slot: number, qty: number): { inventory: InvEntry[]; itemId: string } {
  const e = inv.find((x) => x.slot === slot);
  if (!e) throw new AppError('SLOT_EMPTY', 'Emplacement vide');
  if (qty > e.qty) throw new AppError('NOT_ENOUGH_QTY', 'Quantité insuffisante');
  const inventory = inv.flatMap((x) => (x.slot !== slot ? [x] : x.qty === qty ? [] : [{ ...x, qty: x.qty - qty }]));
  return { inventory, itemId: e.itemId };
}

export const sellPrice = (item: ItemDoc) => Math.floor(item.value * 0.4);

