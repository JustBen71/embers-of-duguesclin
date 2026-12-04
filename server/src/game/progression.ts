import type { ClassId } from '../db/mongo';
import cfg from '../../seed/gameConfig.json';

export const MAX_LEVEL = cfg.progression.maxLevel;

/** XP cumulée nécessaire pour atteindre le niveau n : 100 × (n − 1)². */
export const xpForLevel = (n: number) => cfg.progression.xpPerLevelSq * (n - 1) ** 2;

export function levelForXp(xp: number): number {
  let n = 1;
  while (n < MAX_LEVEL && xp >= xpForLevel(n + 1)) n++;
  return n;
}

/** Statistique au niveau n = floor(base + croissance × (n − 1)). */
export function classStats(cls: ClassId, level: number) {
  const c = cfg.classes.list[cls];
  const s = (k: 'hp' | 'att' | 'def') => Math.floor(c.base[k] + c.growth[k] * (level - 1));
  return { hp: s('hp'), att: s('att'), def: s('def') };
}
