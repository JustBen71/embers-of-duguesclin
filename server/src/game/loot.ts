import cfg from '../../seed/gameConfig.json';
import type { ClassId, ItemDoc, Rarity } from '../db/mongo';
import type { Rng } from './rng';

const RARITIES: Rarity[] = ['common', 'rare', 'epic', 'legendary'];

/** Tire une rareté ; multiplicateurButinRare s'applique sur rare et plus, puis renormalisation. */
export function rollRarity(rng: Rng, table: Record<Rarity, number>, rareMult = 1, minRare = false): Rarity {
  const w = RARITIES.map((r) => (minRare && r === 'common' ? 0 : table[r] * (r === 'common' ? 1 : rareMult)));
  let x = rng() * w.reduce((a, b) => a + b, 0);
  for (let i = 0; i < w.length; i++) if ((x -= w[i]) < 0) return RARITIES[i];
  return 'legendary';
}

function rollItem(rng: Rng, cls: ClassId, table: Record<Rarity, number>, catalog: ItemDoc[], rareMult: number, forceEquipRare = false): ItemDoc {
  const t = cfg.loot.typeWeights;
  const x = rng();
  const type = forceEquipRare ? (x < 0.5 ? 'weapon' : 'armor') : x < t.weapon ? 'weapon' : x < t.weapon + t.armor ? 'armor' : 'consumable';
  if (type === 'consumable') {
    const id = cfg.loot.consumables[rng() < 0.5 ? 0 : 1]; // tiré UNE fois, hors du find
    return catalog.find((i) => i._id === id)!;
  }
  const rarity = rollRarity(rng, table, rareMult, forceEquipRare);
  return catalog.find((i) => i.type === type && i.class === cls && i.rarity === rarity)!;
}

/** Butin individuel : 2 objets par salle ; 3 après le Gardien dont au moins un rare ou mieux. */
export function rollLoot(rng: Rng, cls: ClassId, kind: 'room' | 'guardian', catalog: ItemDoc[], rareMult = 1): ItemDoc[] {
  const table = cfg.loot.rarity[kind] as Record<Rarity, number>;
  const n = kind === 'guardian' ? cfg.loot.perGuardian : cfg.loot.perRoom;
  const out = Array.from({ length: n }, () => rollItem(rng, cls, table, catalog, rareMult));
  if (kind === 'guardian' && !out.some((i) => i.rarity !== 'common')) out[0] = rollItem(rng, cls, table, catalog, rareMult, true);
  return out;
}
