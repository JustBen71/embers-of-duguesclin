import type { ClassId, ItemDoc } from '../db/mongo';
import { classStats } from './progression';

/** dégâts = max(1, round(attaque × mult × multDegats × 100 / (100 + 5 × défense))) — multDegats pour les joueurs seulement. */
export function damage(att: number, mult: number, def: number, multDegats = 1) {
  return Math.max(1, Math.round((att * mult * multDegats * 100) / (100 + 5 * def)));
}

/** Statistiques d'un joueur : classe au niveau + arme + armure (l'armure du mage donne aussi de l'attaque). */
export function playerStats(cls: ClassId, level: number, weapon?: ItemDoc | null, armor?: ItemDoc | null) {
  const s = classStats(cls, level);
  return {
    hp: s.hp + (armor?.bonus.hp ?? 0),
    att: s.att + (weapon?.bonus.att ?? 0) + (armor?.bonus.att ?? 0),
    def: s.def + (armor?.bonus.def ?? 0),
  };
}
