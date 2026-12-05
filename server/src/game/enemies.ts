import cfg from '../../seed/gameConfig.json';
import { dist, norm } from './geom';
import { DT, type Game } from './room';
import type { Enemy } from './types';

const WINDUP = 0.4; // signal visible avant chaque attaque

/** Avance vers (ou fuit) un point ; si bloqué par un obstacle, contourne pendant 0,6 s. */
export function steer(g: Game, e: Enemy, tx: number, ty: number, away = false, speedMult = 1) {
  let [dx, dy] = norm(tx - e.x, ty - e.y);
  if (away) { dx = -dx; dy = -dy; }
  if (e.detour && e.detour.until > g.t) [dx, dy] = e.detour.dir;
  const sp = e.speed * speedMult * DT;
  const ox = e.x, oy = e.y;
  g.move(e, dx * sp, dy * sp);
  if (Math.hypot(e.x - ox, e.y - oy) < sp * 0.3 && !(e.detour && e.detour.until > g.t))
    e.detour = { until: g.t + 0.6, dir: g.rng() < 0.5 ? [-dy, dx] : [dy, -dx] };
}

export function updateEnemy(g: Game, e: Enemy) {
  const def = cfg.enemies.list[e.kind as 'melee' | 'ranged' | 'support'];
  const target = g.nearestPlayer(e);
  if (!target) return;
  const d = dist(e, target);
  if (!e.active) {
    if (d > cfg.enemies.aggroRange) return;
    g.activateGroup(e.group);
  }

  if (e.windup) {
    if (g.t < e.windup.until) return; // immobile pendant le signal
    e.windup = null;
    e.ready = g.t + def.cooldown;
    if (e.kind === 'melee') {
      if (d <= def.range + e.r + target.r + 0.3) g.hitPlayer(target, e.att, 1);
    } else {
      g.shoot({
        kind: e.kind === 'ranged' ? 'enemy_arrow' : 'enemy_bolt', fromPlayer: null, x: e.x, y: e.y, dir: norm(target.x - e.x, target.y - e.y),
        speed: 8, left: def.range + 1, r: 0.2, att: e.att, mult: 1, pierce: false, explode: 0, target: null, slow: 0,
      });
    }
    return;
  }

  const startWindup = () => {
    e.windup = { until: g.t + WINDUP, target: [target.x, target.y] };
    g.ev({ type: 'telegraph', id: e.id, shape: 'enemy', ms: WINDUP * 1000 });
  };

  if (e.kind === 'melee') {
    if (d > def.range + e.r + target.r) steer(g, e, target.x, target.y);
    else if (e.ready <= g.t) startWindup();
    return;
  }

  if (e.kind === 'support' && e.ready <= g.t) {
    // Soigne l'ennemi le plus blessé (en proportion) de 15 % de ses PV max.
    let worst: Enemy | null = null;
    for (const o of g.enemies) if (o.hp < o.maxHp && (!worst || o.hp / o.maxHp < worst.hp / worst.maxHp)) worst = o;
    if (worst) {
      const amount = Math.min(worst.maxHp - worst.hp, Math.round(worst.maxHp * (def as typeof cfg.enemies.list.support).healPct));
      worst.hp += amount;
      e.ready = g.t + def.cooldown;
      g.ev({ type: 'heal', target: worst.id, from: e.id, amount, x: worst.x, y: worst.y });
      return;
    }
  }

  // Distance et soutien : restent entre 4 et 6 cases, reculent si on s'approche.
  if (d < 4) steer(g, e, target.x, target.y, true);
  else if (d > 6) steer(g, e, target.x, target.y);
  if (d <= def.range + 0.5 && e.ready <= g.t) startWindup();
}
