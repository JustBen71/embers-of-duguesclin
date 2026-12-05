import cfg from '../../seed/gameConfig.json';
import { dist, norm, Vec } from './geom';
import { pick } from './rng';
import { DT, type Game } from './room';
import { steer } from './enemies';
import type { Enemy } from './types';

const atk = (kind: 'spider' | 'guardian', id: string, phase = 1) => {
  const list = kind === 'spider' ? cfg.bosses.spider.attacks : cfg.bosses.guardian.phases[String(phase) as '1' | '2'];
  return list.find((a) => a.id === id) as Record<string, any>;
};

export function updateBoss(g: Game, e: Enemy) {
  const tm = e.timers!;
  const target = g.nearestPlayer(e);
  if (!target) return;
  if (e.kind === 'spider') return spider(g, e, tm, target);
  return guardian(g, e, tm, target);
}

function summon(g: Game, e: Enemy, count: number) {
  for (let i = 0; i < count; i++) {
    const a = (i / count) * Math.PI * 2;
    const add = g.spawnEnemy('melee', e.x + Math.cos(a) * (e.r + 1), e.y + Math.sin(a) * (e.r + 1), 1, e.group, true);
    g.move(add, 0, 0);
  }
}

function spider(g: Game, e: Enemy, tm: Record<string, number>, target: { x: number; y: number }) {
  tm.leap ??= g.t + 3; tm.web ??= g.t + 2; tm.spawn ??= g.t + 15; tm.busyUntil ??= 0;
  if (g.t < tm.busyUntil) return;
  if (dist(e, target) > 2.5) steer(g, e, target.x, target.y);

  if (g.t >= tm.leap) {
    const a = atk('spider', 'leap');
    const victim = pick(g.rng, g.active());
    const x = victim.x, y = victim.y;
    g.ev({ type: 'telegraph', shape: 'circle', x, y, r: 1.5, ms: a.telegraph * 1000 });
    g.areas.push({ at: g.t + a.telegraph, x, y, r: 1.5, fromPlayer: null, att: e.att, mult: a.mult, kind: 'leap', onHit: () => { e.x = x; e.y = y; g.move(e, 0, 0); } });
    tm.busyUntil = g.t + a.telegraph;
    tm.leap = g.t + a.interval;
  } else if (g.t >= tm.web) {
    const a = atk('spider', 'web');
    g.shoot({ kind: 'web', fromPlayer: null, x: e.x, y: e.y, dir: norm(target.x - e.x, target.y - e.y), speed: 8, left: 10, r: 0.3, att: e.att, mult: a.mult, pierce: false, explode: 0, target: null, slow: a.slowDuration });
    tm.web = g.t + a.interval;
  } else if (g.t >= tm.spawn) {
    const a = atk('spider', 'spawn');
    summon(g, e, a.count);
    tm.spawn = g.t + a.interval;
  }
}

function guardian(g: Game, e: Enemy, tm: Record<string, number>, target: { x: number; y: number }) {
  const G = cfg.bosses.guardian;
  if (e.phase === 1 && e.hp < e.maxHp * G.phase2Below) {
    e.phase = 2;
    e.speed *= G.phase2SpeedMult;
    tm.charge = g.t + 1.5; tm.nova = g.t + 3; tm.summon = g.t + 5;
    g.ev({ type: 'phase', id: e.id, phase: 2 });
  }
  tm.charge ??= g.t + 2; tm.volley ??= g.t + 3; tm.busyUntil ??= 0;

  // Charge en cours.
  if (e.dash) {
    const sp = 14 * DT;
    const moved = g.move(e, e.dash.dir[0] * sp, e.dash.dir[1] * sp);
    for (const p of g.active()) {
      if (!e.dash.hit.has(p.pid) && dist(e, p) <= e.r + p.r + 0.2) {
        e.dash.hit.add(p.pid);
        g.hitPlayer(p, e.att, atk('guardian', 'charge', e.phase).mult);
      }
    }
    if (!moved || g.t >= e.dash.until) e.dash = null;
    return;
  }
  if (e.windup) {
    if (g.t < e.windup.until) return;
    const dir = norm(e.windup.target[0] - e.x, e.windup.target[1] - e.y) as Vec;
    e.dash = { until: g.t + 0.7, dir, hit: new Set() };
    e.windup = null;
    return;
  }
  if (g.t < tm.busyUntil) return;
  if (dist(e, target) > 2) steer(g, e, target.x, target.y);

  const ph = e.phase as 1 | 2;
  if (g.t >= tm.charge) {
    const a = atk('guardian', 'charge', ph);
    const [dx, dy] = norm(target.x - e.x, target.y - e.y);
    e.windup = { until: g.t + 0.6, target: [target.x, target.y] };
    g.ev({ type: 'telegraph', shape: 'line', x: e.x, y: e.y, x2: e.x + dx * 10, y2: e.y + dy * 10, w: e.r * 2, ms: 600 });
    tm.charge = g.t + a.interval;
  } else if (ph === 1 && g.t >= tm.volley) {
    const a = atk('guardian', 'ember_volley', 1);
    const base = Math.atan2(target.y - e.y, target.x - e.x);
    for (let i = 0; i < a.projectiles; i++) {
      const ang = base + (i - (a.projectiles - 1) / 2) * 0.26;
      g.shoot({ kind: 'ember', fromPlayer: null, x: e.x, y: e.y, dir: [Math.cos(ang), Math.sin(ang)], speed: 8, left: 12, r: 0.3, att: e.att, mult: a.mult, pierce: false, explode: 0, target: null, slow: 0 });
    }
    tm.volley = g.t + a.interval;
  } else if (ph === 2 && g.t >= tm.nova) {
    const a = atk('guardian', 'fire_nova', 2);
    const r = e.r + 2.5;
    g.ev({ type: 'telegraph', shape: 'circle', x: e.x, y: e.y, r, ms: a.telegraph * 1000 });
    g.areas.push({ at: g.t + a.telegraph, x: e.x, y: e.y, r, fromPlayer: null, att: e.att, mult: a.mult, kind: 'nova' });
    tm.busyUntil = g.t + a.telegraph; // immobile pendant l'annonce
    tm.nova = g.t + a.interval;
  } else if (ph === 2 && g.t >= tm.summon) {
    const a = atk('guardian', 'summon', 2);
    summon(g, e, a.count);
    tm.summon = g.t + a.interval;
  }
}
