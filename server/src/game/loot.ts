import cfg from '../../seed/gameConfig.json';
import type { ClassId, Rarity } from '../db/mongo';
import type { Rng } from './rng';

export interface RunItem { id: string; name: string; class: ClassId | null; rarity: Rarity; bonus: { att: number; def: number; hp: number } }

/** Objets de partie : choisis entre deux salles, valables pour la partie seulement (jamais dans l'inventaire). */
export const RUN_ITEMS = cfg.loot.runItems as RunItem[];
export const runItem = (id: string) => RUN_ITEMS.find((i) => i.id === id);

/**
 * Propose `choices` objets distincts (génériques ou de la classe, pas déjà pris), tirés sans remise
 * selon le poids de leur rareté ; multiplicateurButinRare s'applique à épique et légendaire.
 */
export function rollChoices(rng: Rng, cls: ClassId, taken: string[], rareMult = 1, n = cfg.loot.choices): string[] {
  const weights = cfg.loot.rarity as Record<string, number>;
  const pool = RUN_ITEMS.filter((i) => (i.class === null || i.class === cls) && !taken.includes(i.id))
    .map((i) => ({ id: i.id, w: weights[i.rarity] * (i.rarity === 'rare' ? 1 : rareMult) }));
  const out: string[] = [];
  while (out.length < n && pool.length) {
    let x = rng() * pool.reduce((a, b) => a + b.w, 0);
    let k = pool.findIndex((p) => (x -= p.w) < 0);
    if (k < 0) k = pool.length - 1;
    out.push(pool.splice(k, 1)[0].id);
  }
  return out;
}
