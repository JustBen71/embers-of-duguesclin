import type { ClassId, Rarity } from '../db/mongo';
import type { BossKind, EnemyKind } from './dungeon';
import type { Vec } from './geom';

export interface Input { seq: number; dir: Vec; aim: Vec; attack: boolean; skill: 1 | 2 | null; item: 3 | 4 | null }

export interface Player {
  pid: string; pseudo: string; cls: ClassId;
  level: number; levelAtStart: number; xp: number;
  equip: { hp: number; att: number; def: number }; // bonus d'équipement (fixés au départ)
  maxHp: number; hp: number; att: number; def: number;
  x: number; y: number; r: number;
  down: boolean; connected: boolean; disconnectedAt: number; leftAt: Date | null;
  input: Input; queuedSkill: 1 | 2 | null; queuedItem: 3 | 4 | null;
  ready: { basic: number; s1: number; s2: number; potion: number };
  buffs: { strength: number; warcry: number; shield: number; shieldUntil: number; slow: number };
  upgrade: string | null;
  kills: number; xpGained: number; goldGained: number;
  loot: { itemId: string; rarity: Rarity; convertedToGold: boolean }[];
  potions: number; elixirs: number;
  consumed: Record<string, number>;
}

export interface Enemy {
  id: number; kind: EnemyKind | BossKind; zone: 'green' | 'ember';
  x: number; y: number; r: number; speed: number;
  hp: number; maxHp: number; att: number; def: number; xp: number; gold: number;
  group: number; active: boolean;
  ready: number; windup: { until: number; target: Vec } | null;
  lastHitBy: string | null;
  detour: { until: number; dir: Vec } | null;
  // boss
  phase?: 1 | 2;
  timers?: Record<string, number>;
  dash?: { until: number; dir: Vec; hit: Set<string> } | null;
}

export interface Projectile {
  id: number; kind: string; fromPlayer: string | null;
  x: number; y: number; vx: number; vy: number; left: number; r: number;
  att: number; mult: number;
  pierce: boolean; hit: Set<number | string>;
  explode: number; // rayon d'explosion (0 = aucun)
  target: Vec | null; // point d'explosion (boule de feu)
  slow: number;
}

/** Effet de zone différé (cercle d'annonce puis impact). */
export interface Area {
  at: number; x: number; y: number; r: number;
  fromPlayer: string | null; att: number; mult: number; kind: string;
  onHit?: () => void;
}

export type GameEvent = { type: string; [k: string]: unknown };
