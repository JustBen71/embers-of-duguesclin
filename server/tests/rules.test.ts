/** Règles pures (README §7) : progression, statistiques, inventaire. */
import { describe, expect, it } from 'vitest';
import { classStats, levelForXp, xpForLevel } from '../src/game/progression';
import { addItem, removeFromSlot, sellPrice } from '../src/services/inventory';
import items from '../seed/items.json';
import type { ItemDoc } from '../src/db/mongo';

const item = (id: string) => (items as ItemDoc[]).find((i) => i._id === id)!;

describe('progression', () => {
  it('XP cumulée : niv. 5 = 1 600, niv. 10 = 8 100, niv. 20 = 36 100', () => {
    expect([xpForLevel(1), xpForLevel(5), xpForLevel(10), xpForLevel(20)]).toEqual([0, 1600, 8100, 36100]);
  });
  it('niveau depuis l’XP, plafonné à 20', () => {
    expect([levelForXp(0), levelForXp(99), levelForXp(100), levelForXp(1600), levelForXp(10 ** 9)]).toEqual([1, 1, 2, 5, 20]);
  });
  it('statistiques au niveau 20 (contrôle du README)', () => {
    expect(classStats('warrior', 20)).toEqual({ hp: 348, att: 29, def: 15 });
    expect(classStats('mage', 20)).toEqual({ hp: 184, att: 42, def: 6 });
    expect(classStats('archer', 20)).toEqual({ hp: 261, att: 35, def: 9 });
  });
});

describe('catalogue', () => {
  it('26 objets, épiques et légendaires non vendus', () => {
    expect(items).toHaveLength(26);
    expect((items as ItemDoc[]).filter((i) => i.buyable).every((i) => i.rarity === 'common' || i.rarity === 'rare')).toBe(true);
  });
});

describe('inventaire', () => {
  it('empile les consommables par 10', () => {
    const { inventory, overflow } = addItem([{ slot: 0, itemId: 'potion_heal', qty: 8 }], item('potion_heal'), 5);
    expect(overflow).toBe(0);
    expect(inventory).toEqual([{ slot: 0, itemId: 'potion_heal', qty: 10 }, { slot: 1, itemId: 'potion_heal', qty: 3 }]);
  });
  it('utilise le premier emplacement libre', () => {
    const { inventory } = addItem([{ slot: 0, itemId: 'sword_iron', qty: 1 }, { slot: 2, itemId: 'bow_short', qty: 1 }], item('staff_oak'), 1);
    expect(inventory.find((e) => e.itemId === 'staff_oak')!.slot).toBe(1);
  });
  it('signale le débordement quand tout est plein', () => {
    const full = Array.from({ length: 30 }, (_, slot) => ({ slot, itemId: 'sword_iron', qty: 1 }));
    expect(addItem(full, item('bow_short'), 1).overflow).toBe(1);
  });
  it('retire une partie d’une pile ou vide l’emplacement', () => {
    const inv = [{ slot: 4, itemId: 'potion_heal', qty: 3 }];
    expect(removeFromSlot(inv, 4, 1).inventory).toEqual([{ slot: 4, itemId: 'potion_heal', qty: 2 }]);
    expect(removeFromSlot(inv, 4, 3).inventory).toEqual([]);
    expect(() => removeFromSlot(inv, 4, 4)).toThrow();
    expect(() => removeFromSlot(inv, 5, 1)).toThrow();
  });
  it('rachat à 40 %', () => {
    expect(sellPrice(item('sword_steel'))).toBe(60);
    expect(sellPrice(item('potion_heal'))).toBe(8);
  });
});
