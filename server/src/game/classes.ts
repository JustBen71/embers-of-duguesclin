import cfg from '../../seed/gameConfig.json';
import { angleTo, dist, norm, Vec } from './geom';
import type { Game } from './room';
import type { Player } from './types';

const DEG = Math.PI / 180;

function aim(p: Player): Vec {
  const d = norm(p.input.aim[0] - p.x, p.input.aim[1] - p.y);
  return d[0] || d[1] ? d : [1, 0];
}

/** Point visé, ramené à la portée maximale. */
function aimPoint(p: Player, range: number): Vec {
  const dx = p.input.aim[0] - p.x, dy = p.input.aim[1] - p.y;
  const d = Math.hypot(dx, dy);
  if (d <= range) return [p.input.aim[0], p.input.aim[1]];
  return [p.x + (dx / d) * range, p.y + (dy / d) * range];
}

const attackOf = (g: Game, p: Player) => p.att * (p.buffs.strength > g.t ? 1.25 : 1);

export function useBasic(g: Game, p: Player) {
  const c = cfg.classes.list[p.cls].basic;
  p.ready.basic = g.t + g.param(p, 'basic', 'cooldown', c.cooldown);
  const dir = aim(p);
  const att = attackOf(g, p);
  if (c.kind === 'melee') {
    let best = null, bd = Infinity;
    for (const e of g.enemies) {
      const d = dist(p, e);
      if (d <= c.range + e.r && angleTo(dir, p, e) <= 60 * DEG && d < bd) { bd = d; best = e; }
    }
    if (best) g.hitEnemy(best, att, c.mult, p.pid);
    g.ev({ type: 'skill', pid: p.pid, skill: 'basic', x: p.x, y: p.y, dir, r: c.range });
  } else {
    g.shoot({
      kind: p.cls === 'mage' ? 'bolt' : 'arrow', fromPlayer: p.pid, x: p.x, y: p.y, dir, speed: p.cls === 'mage' ? 11 : 14,
      left: c.range, r: 0.2, att, mult: c.mult, pierce: false, explode: 0, target: null, slow: 0,
    });
  }
}

export function useSkill(g: Game, p: Player, n: 1 | 2) {
  const s = cfg.classes.list[p.cls].skills[n - 1] as Record<string, any>;
  const key = n === 1 ? 's1' : 's2';
  if (p.level < s.level || p.ready[key] > g.t) return;
  p.ready[key] = g.t + g.param(p, s.id, 'cooldown', s.cooldown as number);
  const dir = aim(p);
  const att = attackOf(g, p);
  const ev = { type: 'skill', pid: p.pid, skill: s.id, x: p.x, y: p.y, dir } as Record<string, unknown>;

  switch (s.id) {
    case 'power_strike': {
      const arc = g.param(p, s.id, 'arcDeg', s.arcDeg as number);
      for (const e of g.enemies) if (dist(p, e) <= s.range + e.r && angleTo(dir, p, e) <= (arc / 2) * DEG) g.hitEnemy(e, att, s.mult, p.pid);
      Object.assign(ev, { r: s.range, arc });
      break;
    }
    case 'war_cry':
      for (const q of g.active()) q.buffs.warcry = g.t + s.duration;
      break;
    case 'fireball': {
      const radius = g.param(p, s.id, 'radius', s.radius as number);
      g.shoot({ kind: 'fireball', fromPlayer: p.pid, x: p.x, y: p.y, dir, speed: 10, left: s.range, r: 0.3, att, mult: s.mult, pierce: false, explode: radius, target: aimPoint(p, s.range), slow: 0 });
      ev.r = radius;
      break;
    }
    case 'arcane_shield':
      p.buffs.shield = Math.round(p.maxHp * s.absorbPctMaxHp);
      p.buffs.shieldUntil = g.t + s.duration;
      break;
    case 'precise_shot':
      g.shoot({ kind: 'pierce', fromPlayer: p.pid, x: p.x, y: p.y, dir, speed: 18, left: s.range, r: 0.25, att, mult: s.mult, pierce: g.param<number | string>(p, s.id, 'targets', 1) === 'line', explode: 0, target: null, slow: 0 });
      break;
    case 'arrow_rain': {
      const [x, y] = aimPoint(p, s.range);
      for (let i = 0; i < s.impacts; i++) g.areas.push({ at: g.t + 0.5 + i * s.interval, x, y, r: s.radius, fromPlayer: p.pid, att, mult: s.mult, kind: 'rain' });
      g.ev({ type: 'telegraph', shape: 'circle', x, y, r: s.radius, ms: (0.5 + (s.impacts - 1) * s.interval) * 1000, friendly: true });
      break;
    }
  }
  g.ev(ev as any);
}
