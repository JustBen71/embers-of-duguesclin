import cfg from '../../seed/gameConfig.json';
import { Rect, Vec, rectsOverlap } from './geom';
import { mulberry32, randInt } from './rng';

export type EnemyKind = 'melee' | 'ranged' | 'support';
export type BossKind = 'spider' | 'guardian';
export type Zone = 'green' | 'ember';

export interface RoomLayout {
  step: number;
  kind: 'room' | 'boss';
  zone: Zone;
  w: number;
  h: number;
  room: number | null; // n° de salle de combat (1..4) pour le facteur
  factor: number;
  obstacles: Rect[];
  doors: Rect[];
  playerSpawn: Vec;
  spawns: { kind: EnemyKind; x: number; y: number; group: number }[];
  boss: { kind: BossKind; x: number; y: number } | null;
}

export const STEPS = cfg.dungeon.steps;
export const LAST_STEP = STEPS.length - 1;

/** Facteur = 1 + 0,3 × (n° de salle − 1). */
export const roomFactor = (room: number | null) => (room ? 1 + cfg.dungeon.roomFactorPerRoom * (room - 1) : 1);

/** Génère une étape depuis la graine (déterministe). null pour l'écran de choix d'amélioration. */
export function generateStep(seed: number, index: number): RoomLayout | null {
  const s = STEPS[index] as (typeof STEPS)[number] & { w: number; h: number; zone: Zone; room?: number; boss?: BossKind };
  if (s.kind === 'upgrade') return null;
  const rng = mulberry32((seed ^ Math.imul(index + 1, 0x9e3779b1)) >>> 0);
  const { w, h } = s;
  const door: Rect = { x: w - 1, y: h / 2 - 1.5, w: 1, h: 3 };
  const playerSpawn: Vec = [2.5, h / 2];
  const safe: Rect[] = [{ x: 0, y: h / 2 - 3, w: 6, h: 6 }, { x: w - 5, y: h / 2 - 3, w: 5, h: 6 }];
  const obstacles: Rect[] = [];

  if (s.kind === 'boss') {
    // Arène : 4 piliers symétriques.
    for (const [x, y] of [[w * 0.3, h * 0.25], [w * 0.65, h * 0.25], [w * 0.3, h * 0.7], [w * 0.65, h * 0.7]])
      obstacles.push({ x: Math.round(x), y: Math.round(y), w: 2, h: 2 });
    return {
      step: index, kind: 'boss', zone: s.zone, w, h, room: null, factor: 1, obstacles, doors: [door], playerSpawn,
      spawns: [], boss: { kind: s.boss!, x: w - 6, y: h / 2 },
    };
  }

  const count = randInt(rng, cfg.dungeon.obstacles.min, cfg.dungeon.obstacles.max);
  for (let tries = 0; obstacles.length < count && tries < 500; tries++) {
    const o = { x: randInt(rng, 6, w - 9), y: randInt(rng, 1, h - 5), w: randInt(rng, 1, 4), h: randInt(rng, 1, 4) };
    if (!obstacles.some((p) => rectsOverlap(o, p, 1.5)) && !safe.some((p) => rectsOverlap(o, p))) obstacles.push(o);
  }

  const free = (x: number, y: number) =>
    x > 0.6 && y > 0.6 && x < w - 0.6 && y < h - 0.6 && !obstacles.some((o) => rectsOverlap({ x: x - 0.6, y: y - 0.6, w: 1.2, h: 1.2 }, o));
  const counts = cfg.enemies.rooms[s.room! - 1] as Record<EnemyKind, number>;
  const kinds = (Object.keys(counts) as EnemyKind[]).flatMap((k) => Array(counts[k]).fill(k) as EnemyKind[]);
  const groups = 3;
  const centers = Array.from({ length: groups }, (_, g) => [14 + ((w - 20) * (g + 0.5)) / groups, randInt(rng, 6, h - 7)]);
  const spawns = kinds.map((kind, i) => {
    const g = i % groups;
    let x = centers[g][0], y = centers[g][1];
    for (let t = 0; t < 100; t++) {
      const cx = centers[g][0] + (rng() * 2 - 1) * 3, cy = centers[g][1] + (rng() * 2 - 1) * 3;
      if (free(cx, cy)) { x = cx; y = cy; break; }
    }
    return { kind, x, y, group: g };
  });

  return {
    step: index, kind: 'room', zone: s.zone, w, h, room: s.room!, factor: roomFactor(s.room!), obstacles, doors: [door], playerSpawn,
    spawns, boss: null,
  };
}

/** Ce que le client reçoit (pas les positions d'apparition). */
export const publicRoom = (l: RoomLayout) => ({ step: l.step, kind: l.kind, zone: l.zone, w: l.w, h: l.h, obstacles: l.obstacles, doors: l.doors });
