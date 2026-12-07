import cfg from '../../seed/gameConfig.json';
import type { ClassId, ItemDoc } from '../db/mongo';
import type { Balance } from '../services/config';
import type { PlayerGains, StepUpdate } from '../services/save';
import { damage } from './combat';
import { generateStep, publicRoom, RoomLayout, STEPS, LAST_STEP, EnemyKind, BossKind } from './dungeon';
import { dist, moveCircle, norm, pointInRect, Vec } from './geom';
import { rollChoices, runItem } from './loot';
import { classStats, levelForXp } from './progression';
import { mulberry32, Rng } from './rng';
import { computeScore } from './score';
import { useBasic, useSkill } from './classes';
import { updateEnemy } from './enemies';
import { updateBoss } from './bosses';
import type { Area, Enemy, GameEvent, Input, Player, Projectile } from './types';

export const TICK_HZ = 20;
export const DT = 1 / TICK_HZ;
const DISCONNECT_GRACE = 60;
const UPGRADES = cfg.upgrades.list as Record<ClassId, { id: string; [k: string]: unknown }[]>;

export interface PlayerInit {
  pid: string; pseudo: string; cls: ClassId; level: number; xp: number;
  equip: { hp: number; att: number; def: number }; potions: number; elixirs: number;
}

export interface EndSummary {
  result: 'victory' | 'defeat';
  durationSec: number;
  stepsDone: number;
  players: (Player & { score: number })[];
}

export interface GameDeps {
  all(event: string, data: unknown): void;
  one(pid: string, event: string, data: unknown): void;
  save(step: StepUpdate, gains: PlayerGains[]): Promise<unknown>;
  /** Écrit la fin de partie et renvoie les rangs de chaque joueur. */
  finish(game: Game, summary: EndSummary): Promise<Record<string, { rankGlobal: number | null; rankWeekly: number | null }>>;
  record?(entry: { tick: number; playerId: string; kind: string; [k: string]: unknown }): void;
  log?(level: 'warn' | 'error', obj: object, msg: string): void;
}

export class Game {
  tickN = 0;
  t = 0;
  step = 0;
  layout!: RoomLayout;
  players = new Map<string, Player>();
  departed: Player[] = [];
  enemies: Enemy[] = [];
  projectiles: Projectile[] = [];
  areas: Area[] = [];
  events: GameEvent[] = [];
  rng: Rng;
  nextId = 1;
  roomXp = 0;
  roomGold = 0;
  cleared = false;
  doorOpen = false;
  stepsDone = 0;
  guardianKilled = false;
  ended = false;
  rejectedInputs = 0;
  upgradeState: { deadline: number; chosen: Map<string, string> } | null = null;
  /** Choix d'objet de partie entre deux salles : 3 offres par joueur. */
  lootState: { deadline: number; offers: Map<string, string[]>; chosen: Map<string, string> } | null = null;
  private lootDoneStep = -1;
  private saving: Promise<unknown> = Promise.resolve();
  readonly startedAt = new Date();
  readonly coopHp: number;

  constructor(
    readonly id: string,
    readonly seed: number,
    readonly groupCode: string,
    inits: PlayerInit[],
    readonly catalog: ItemDoc[],
    public balance: Balance,
    readonly deps: GameDeps,
  ) {
    this.rng = mulberry32((seed ^ 0x5bd1e995) >>> 0);
    for (const i of inits) {
      const p: Player = {
        pid: i.pid, pseudo: i.pseudo, cls: i.cls, level: i.level, levelAtStart: i.level, xp: i.xp, equip: i.equip,
        maxHp: 0, hp: 0, att: 0, def: 0, x: 0, y: 0, r: 0.35,
        down: false, connected: true, disconnectedAt: 0, leftAt: null,
        input: { seq: 0, dir: [0, 0], aim: [0, 0], attack: false, skill: null, item: null }, queuedSkill: null, queuedItem: null,
        ready: { basic: 0, s1: 0, s2: 0, potion: 0 },
        buffs: { strength: 0, warcry: 0, shield: 0, shieldUntil: 0, slow: 0 },
        upgrade: null, kills: 0, xpGained: 0, goldGained: 0, loot: [],
        potions: i.potions, elixirs: i.elixirs, consumed: {},
      };
      this.applyStats(p);
      p.hp = p.maxHp;
      this.players.set(p.pid, p);
    }
    this.coopHp = (1 + balance.pvEnnemisParJoueurSupp * (inits.length - 1)) * balance.multiplicateurPVEnnemis;
    this.loadStep(0, false);
  }

  // ---------- helpers utilisés par classes / enemies / bosses ----------

  ev(e: GameEvent) { this.events.push(e); }

  upgradeOf(p: Player) {
    return p.upgrade ? UPGRADES[p.cls].find((u) => u.id === p.upgrade) ?? null : null;
  }

  /** Valeur d'un paramètre de compétence, modifiée par l'amélioration choisie. */
  param<T>(p: Player, skill: string, key: string, base: T): T {
    const u = this.upgradeOf(p);
    return u && u.skill === skill && key in u ? (u[key] as T) : base;
  }

  applyStats(p: Player) {
    const s = classStats(p.cls, p.level);
    const hpMult = (this.upgradeOf(p)?.maxHpMult as number | undefined) ?? 1;
    const before = p.maxHp;
    // Équipement permanent (boutique) + objets choisis pendant la partie.
    const run = p.loot.map((l) => runItem(l.itemId)?.bonus).filter((b) => !!b);
    const sum = (k: 'hp' | 'att' | 'def') => p.equip[k] + run.reduce((a, b) => a + b![k], 0);
    p.maxHp = Math.round((s.hp + sum('hp')) * hpMult);
    p.att = s.att + sum('att');
    p.def = s.def + sum('def');
    if (before && !p.down) p.hp = Math.min(p.maxHp, p.hp + Math.max(0, p.maxHp - before));
  }

  /** Joueurs qui peuvent agir et être ciblés. */
  active(): Player[] {
    return [...this.players.values()].filter((p) => !p.down && p.connected);
  }

  nearestPlayer(from: { x: number; y: number }): Player | null {
    let best: Player | null = null, bd = Infinity;
    for (const p of this.active()) {
      const d = dist(from, p);
      if (d < bd) { bd = d; best = p; }
    }
    return best;
  }

  activateGroup(group: number) {
    for (const e of this.enemies) if (e.group === group) e.active = true;
  }

  move(e: { x: number; y: number; r: number }, dx: number, dy: number) {
    return moveCircle(e, dx, dy, this.layout.w, this.layout.h, this.layout.obstacles);
  }

  hitEnemy(e: Enemy, att: number, mult: number, pid: string) {
    if (e.hp <= 0) return;
    const dmg = damage(att, mult, e.def, this.balance.multiplicateurDegats);
    e.hp -= dmg;
    e.lastHitBy = pid;
    e.active = true;
    this.activateGroup(e.group);
    this.ev({ type: 'damage', target: e.id, amount: dmg, x: e.x, y: e.y });
  }

  hitPlayer(p: Player, att: number, mult: number) {
    if (p.down || !p.connected) return;
    let dmg = damage(att, mult, p.def);
    if (p.buffs.warcry > this.t) dmg = Math.max(1, Math.round(dmg * (1 - 0.3)));
    if (p.buffs.shield > 0 && p.buffs.shieldUntil > this.t) {
      const absorbed = Math.min(p.buffs.shield, dmg);
      p.buffs.shield -= absorbed;
      dmg -= absorbed;
    }
    p.hp -= dmg;
    this.ev({ type: 'damage', target: p.pid, amount: dmg, x: p.x, y: p.y });
  }

  spawnEnemy(kind: EnemyKind | BossKind, x: number, y: number, factor: number, group: number, active: boolean) {
    const zone = this.layout.zone;
    let e: Enemy;
    const base = { id: this.nextId++, kind, zone, x, y, group, active, ready: this.t + 1, windup: null, lastHitBy: null, detour: null };
    if (kind === 'spider' || kind === 'guardian') {
      const b = cfg.bosses[kind];
      const hp = Math.round(b.hp * this.coopHp);
      e = { ...base, r: kind === 'spider' ? 1 : 1.2, speed: kind === 'spider' ? 2.5 : 2, hp, maxHp: hp, att: b.att, def: b.def, xp: 0, gold: 0, phase: 1, timers: {}, dash: null };
    } else {
      const d = cfg.enemies.list[kind];
      const hp = Math.round(d.hp * factor * this.coopHp);
      e = { ...base, r: 0.4, speed: kind === 'melee' ? 3 : kind === 'ranged' ? 2.5 : 2.2, hp, maxHp: hp, att: Math.round(d.att * factor), def: d.def, xp: d.xp, gold: d.gold };
    }
    this.enemies.push(e);
    this.ev({ type: 'spawn', id: e.id, kind, x, y });
    return e;
  }

  shoot(o: Omit<Projectile, 'id' | 'vx' | 'vy' | 'hit'> & { dir: Vec; speed: number }) {
    const { dir, speed, ...rest } = o;
    this.projectiles.push({ ...rest, id: this.nextId++, vx: dir[0] * speed, vy: dir[1] * speed, hit: new Set() });
  }

  // ---------- entrées ----------

  handleInput(pid: string, input: Input) {
    const p = this.players.get(pid);
    if (!p || !p.connected || this.ended) return false;
    // Anti-triche (ENF-11) : le client n'envoie qu'une direction ; une norme > 1 est un déplacement trop grand → ignoré.
    if (Math.hypot(input.dir[0], input.dir[1]) > 1.001 || input.seq <= p.input.seq) {
      this.rejectedInputs++;
      return false;
    }
    const prev = p.input;
    p.input = input;
    if (input.skill) p.queuedSkill = input.skill;
    if (input.item) p.queuedItem = input.item;
    const changed = input.attack || input.skill || input.item || prev.dir[0] !== input.dir[0] || prev.dir[1] !== input.dir[1];
    if (changed && this.deps.record) {
      const kind = input.skill ? 'skill' : input.item ? 'item' : input.attack ? 'attack' : 'move';
      this.deps.record({ tick: this.tickN, playerId: pid, kind, dir: input.dir, aim: input.aim, skill: input.skill, item: input.item });
    }
    return true;
  }

  chooseUpgrade(pid: string, upgradeId: string) {
    const p = this.players.get(pid);
    if (!this.upgradeState || !p || this.upgradeState.chosen.has(pid)) return false;
    if (!UPGRADES[p.cls].some((u) => u.id === upgradeId)) return false;
    this.upgradeState.chosen.set(pid, upgradeId);
    this.deps.record?.({ tick: this.tickN, playerId: pid, kind: 'upgrade', upgradeId });
    this.deps.all('game:upgradeProgress', { chosen: [...this.upgradeState.chosen.keys()] });
    return true;
  }

  chooseLoot(pid: string, itemId: string) {
    const st = this.lootState;
    const p = this.players.get(pid);
    if (!st || !p || st.chosen.has(pid) || !st.offers.get(pid)?.includes(itemId)) return false;
    st.chosen.set(pid, itemId);
    this.deps.record?.({ tick: this.tickN, playerId: pid, kind: 'loot', itemId });
    this.deps.all('game:lootProgress', { chosen: [...st.chosen.keys()] });
    return true;
  }

  setDisconnected(pid: string) {
    const p = this.players.get(pid);
    if (!p || !p.connected) return;
    p.connected = false;
    p.disconnectedAt = this.t;
    this.deps.all('player:status', { pid, status: 'disconnected' });
  }

  /** Retour dans les 60 s : renvoie l'état complet au joueur. */
  rejoin(pid: string) {
    const p = this.players.get(pid);
    if (!p) return false;
    p.connected = true;
    this.deps.all('player:status', { pid, status: p.down ? 'down' : 'alive' });
    this.deps.one(pid, 'game:start', this.startPayload());
    if (this.upgradeState) this.sendUpgradeChoice(p);
    if (this.lootState) this.sendLootChoice(p);
    return true;
  }

  leave(pid: string) {
    const p = this.players.get(pid);
    if (!p) return;
    p.leftAt = new Date();
    this.players.delete(pid);
    this.departed.push(p);
    this.deps.all('player:status', { pid, status: 'left' });
    if (this.players.size === 0) this.end('defeat');
  }

  startPayload() {
    return {
      gameId: this.id, seed: this.seed, step: this.step,
      room: this.upgradeState || this.lootState ? null : publicRoom(this.layout),
      players: [...this.players.values()].map((p) => ({ pid: p.pid, pseudo: p.pseudo, class: p.cls, level: p.level })),
    };
  }

  // ---------- boucle ----------

  tick() {
    if (this.ended) return;
    this.tickN++;
    this.t = this.tickN * DT;
    this.checkDisconnects();
    if (this.ended) return;
    if (this.lootState) return this.updateLoot();
    if (this.upgradeState) return this.updateUpgrade();

    for (const p of this.players.values()) this.updatePlayer(p);
    for (const e of [...this.enemies]) (e.kind === 'spider' || e.kind === 'guardian' ? updateBoss : updateEnemy)(this, e);
    this.separateEnemies();
    this.updateProjectiles();
    this.updateAreas();
    this.reap();
    if (!this.ended) this.checkRoom();
    this.flush();
  }

  private updatePlayer(p: Player) {
    if (p.down || !p.connected) return;
    const t = this.t;
    if (p.buffs.shieldUntil <= t) p.buffs.shield = 0;
    if (p.queuedItem === 3 && p.potions > 0 && p.ready.potion <= t && p.hp < p.maxHp) {
      const heal = Math.round(p.maxHp * 0.4);
      p.hp = Math.min(p.maxHp, p.hp + heal);
      p.potions--;
      p.consumed.potion_heal = (p.consumed.potion_heal ?? 0) + 1;
      p.ready.potion = t + 10;
      this.ev({ type: 'heal', target: p.pid, amount: heal, x: p.x, y: p.y });
    } else if (p.queuedItem === 4 && p.elixirs > 0 && p.buffs.strength <= t) {
      p.elixirs--;
      p.consumed.elixir_strength = (p.consumed.elixir_strength ?? 0) + 1;
      p.buffs.strength = t + 15;
      this.ev({ type: 'skill', pid: p.pid, skill: 'elixir', x: p.x, y: p.y });
    }
    p.queuedItem = null;
    if (p.queuedSkill) useSkill(this, p, p.queuedSkill);
    p.queuedSkill = null;

    const speed = cfg.classes.moveSpeed * ((this.upgradeOf(p)?.speedMult as number) ?? 1) * (p.buffs.slow > t ? 0.5 : 1);
    const [dx, dy] = p.input.dir;
    if (dx || dy) this.move(p, dx * speed * DT, dy * speed * DT);
    if (p.input.attack && p.ready.basic <= t) useBasic(this, p);
  }

  private separateEnemies() {
    const es = this.enemies;
    for (let i = 0; i < es.length; i++)
      for (let j = i + 1; j < es.length; j++) {
        const a = es[i], b = es[j];
        const d = dist(a, b), min = a.r + b.r;
        if (d > 0 && d < min) {
          const [nx, ny] = norm(b.x - a.x, b.y - a.y);
          const push = (min - d) / 2;
          this.move(a, -nx * push, -ny * push);
          this.move(b, nx * push, ny * push);
        }
      }
  }

  private explode(x: number, y: number, r: number, att: number, mult: number, pid: string, kind: string) {
    for (const e of this.enemies) if (Math.hypot(e.x - x, e.y - y) <= r + e.r) this.hitEnemy(e, att, mult, pid);
    this.ev({ type: 'impact', kind, x, y, r });
  }

  private updateProjectiles() {
    const { w, h, obstacles } = this.layout;
    const keep: Projectile[] = [];
    for (const pr of this.projectiles) {
      const nx = pr.x + pr.vx * DT, ny = pr.y + pr.vy * DT;
      const step = Math.hypot(pr.vx, pr.vy) * DT;
      let alive = true;
      // Point d'explosion visé atteint (boule de feu).
      if (pr.target && Math.hypot(pr.target[0] - pr.x, pr.target[1] - pr.y) <= step) {
        this.explode(pr.target[0], pr.target[1], pr.explode, pr.att, pr.mult, pr.fromPlayer!, pr.kind);
        continue;
      }
      pr.x = nx; pr.y = ny; pr.left -= step;
      if (nx < 0 || ny < 0 || nx > w || ny > h || obstacles.some((o) => pointInRect(nx, ny, o))) {
        if (pr.explode && pr.fromPlayer) this.explode(nx, ny, pr.explode, pr.att, pr.mult, pr.fromPlayer, pr.kind);
        continue;
      }
      if (pr.fromPlayer) {
        for (const e of this.enemies) {
          if (pr.hit.has(e.id) || Math.hypot(e.x - nx, e.y - ny) > e.r + pr.r) continue;
          if (pr.explode) { this.explode(nx, ny, pr.explode, pr.att, pr.mult, pr.fromPlayer, pr.kind); alive = false; break; }
          this.hitEnemy(e, pr.att, pr.mult, pr.fromPlayer);
          pr.hit.add(e.id);
          if (!pr.pierce) { alive = false; break; }
        }
      } else {
        for (const p of this.active()) {
          if (Math.hypot(p.x - nx, p.y - ny) > p.r + pr.r) continue;
          this.hitPlayer(p, pr.att, pr.mult);
          if (pr.slow) p.buffs.slow = this.t + pr.slow;
          alive = false;
          break;
        }
      }
      if (alive && pr.left <= 0) {
        if (pr.explode && pr.fromPlayer) this.explode(nx, ny, pr.explode, pr.att, pr.mult, pr.fromPlayer, pr.kind);
        alive = false;
      }
      if (alive) keep.push(pr);
    }
    this.projectiles = keep;
  }

  private updateAreas() {
    const due = this.areas.filter((a) => a.at <= this.t);
    if (!due.length) return;
    this.areas = this.areas.filter((a) => a.at > this.t);
    for (const a of due) {
      a.onHit?.();
      if (a.fromPlayer) this.explode(a.x, a.y, a.r, a.att, a.mult, a.fromPlayer, a.kind);
      else {
        for (const p of this.active()) if (Math.hypot(p.x - a.x, p.y - a.y) <= a.r + p.r) this.hitPlayer(p, a.att, a.mult);
        this.ev({ type: 'impact', kind: a.kind, x: a.x, y: a.y, r: a.r });
      }
    }
  }

  private reap() {
    const dead = this.enemies.filter((e) => e.hp <= 0);
    if (dead.length) {
      this.enemies = this.enemies.filter((e) => e.hp > 0);
      for (const e of dead) {
        const killer = e.lastHitBy ? this.players.get(e.lastHitBy) : undefined;
        if (killer) killer.kills++;
        this.roomXp += e.xp;
        this.roomGold += e.gold;
        this.ev({ type: 'death', target: e.id, kind: e.kind, x: e.x, y: e.y });
        if (e.kind === 'spider' || e.kind === 'guardian') {
          // Le boss vaincu emporte ses invocations.
          for (const add of this.enemies) this.ev({ type: 'death', target: add.id, kind: add.kind, x: add.x, y: add.y });
          this.enemies = [];
          if (e.kind === 'guardian') this.guardianKilled = true;
        }
      }
    }
    for (const p of this.players.values()) {
      if (!p.down && p.hp <= 0) {
        p.hp = 0;
        p.down = true;
        p.input = { ...p.input, dir: [0, 0], attack: false };
        this.ev({ type: 'death', target: p.pid, x: p.x, y: p.y });
        this.deps.all('player:status', { pid: p.pid, status: 'down' });
      }
    }
    // Échec : plus aucun joueur debout (un joueur déconnecté mais debout peut encore revenir).
    if (![...this.players.values()].some((p) => !p.down)) {
      this.flush();
      this.end('defeat');
    }
  }

  private checkRoom() {
    if (!this.cleared && this.enemies.length === 0) {
      this.cleared = true;
      this.onCleared();
      if (this.step === LAST_STEP) return this.end('victory');
      this.doorOpen = true;
      this.ev({ type: 'doorOpen' });
    }
    if (!this.doorOpen) return;
    const door = this.layout.doors[0];
    const cy = door.y + door.h / 2;
    const act = this.active();
    if (act.length && act.every((p) => p.x > this.layout.w - 3 && Math.abs(p.y - cy) < 3)) this.nextStep();
  }

  private onCleared() {
    const l = this.layout;
    const b = this.balance;
    const boss = l.boss ? cfg.bosses[l.boss.kind] : null;
    const xp = Math.round((this.roomXp * l.factor + (l.kind === 'room' ? cfg.progression.roomClearXp * l.factor : 0) + (boss?.xp ?? 0)) * b.multiplicateurXP);
    const gold = Math.round(this.roomGold * l.factor + (boss?.gold ?? 0));
    this.stepsDone++;
    const gains: PlayerGains[] = [];
    for (const p of this.players.values()) {
      // Plus aucun objet n'entre dans l'inventaire en partie : seuls l'XP, l'or et les consommables utilisés sont sauvegardés.
      gains.push({ pid: p.pid, xp, gold, items: [], consumed: p.consumed });
      p.consumed = {};
      p.xp += xp;
      p.xpGained += xp;
      p.goldGained += gold;
      const lvl = levelForXp(p.xp);
      if (lvl > p.level) {
        p.level = lvl;
        this.applyStats(p);
        this.ev({ type: 'levelUp', target: p.pid, level: lvl });
      }
    }
    const stepUpdate: StepUpdate = {
      gameId: this.id,
      step: { index: this.step, kind: l.kind, clearedAt: new Date().toISOString(), durationSec: Math.round(this.t - this.roomStartedAt) },
    };
    const step = this.step;
    const pids = gains.map((g) => g.pid);
    this.queueSave(stepUpdate, gains, () => {
      for (const pid of pids) this.deps.one(pid, 'game:roomCleared', { step, xp, gold });
    });
  }

  private queueSave(step: StepUpdate, gains: PlayerGains[], then?: (r: Record<string, unknown> | null) => void) {
    this.saving = this.saving
      .then(() => this.deps.save(step, gains))
      .then((r) => then?.(r as Record<string, unknown>))
      .catch((e) => {
        this.deps.log?.('error', { err: e, gameId: this.id }, 'sauvegarde de fin de salle échouée');
        then?.(null);
      });
  }

  private roomStartedAt = 0;

  private loadStep(index: number, announce = true) {
    this.step = index;
    this.layout = generateStep(this.seed, index)!;
    this.enemies = [];
    this.projectiles = [];
    this.areas = [];
    this.roomXp = this.roomGold = 0;
    this.cleared = this.doorOpen = false;
    this.roomStartedAt = this.t;
    const [sx, sy] = this.layout.playerSpawn;
    [...this.players.values()].forEach((p, i) => { p.x = sx; p.y = sy - 1.5 + i; });
    for (const s of this.layout.spawns) this.spawnEnemy(s.kind, s.x, s.y, this.layout.factor, s.group, false);
    if (this.layout.boss) this.spawnEnemy(this.layout.boss.kind, this.layout.boss.x, this.layout.boss.y, 1, 99, true);
    if (announce) this.deps.all('game:nextRoom', { step: index, room: publicRoom(this.layout) });
  }

  private nextStep() {
    for (const p of this.players.values()) {
      if (p.down) { p.down = false; p.hp = Math.round(p.maxHp * cfg.dungeon.downedReturnHpPct); }
      else p.hp = Math.min(p.maxHp, p.hp + Math.round(p.maxHp * this.balance.soinEntreSalles));
      this.deps.all('player:status', { pid: p.pid, status: p.connected ? 'alive' : 'disconnected' });
    }
    this.advance();
  }

  /** Après une salle : éventuel choix d'objet, puis éventuelle amélioration, puis salle suivante. */
  private advance() {
    if ((cfg.loot.choiceAfterSteps as number[]).includes(this.step) && this.lootDoneStep !== this.step) {
      this.lootState = { deadline: this.t + cfg.loot.choiceSec, offers: new Map(), chosen: new Map() };
      for (const p of this.players.values()) {
        this.lootState.offers.set(p.pid, rollChoices(this.rng, p.cls, p.loot.map((l) => l.itemId), this.balance.multiplicateurButinRare));
        this.sendLootChoice(p);
      }
      return;
    }
    const next = this.step + 1;
    if (STEPS[next].kind === 'upgrade') {
      this.step = next;
      this.upgradeState = { deadline: this.t + cfg.upgrades.choiceSec, chosen: new Map() };
      for (const p of this.players.values()) this.sendUpgradeChoice(p);
    } else this.loadStep(next);
  }

  private sendLootChoice(p: Player) {
    const st = this.lootState!;
    if (st.chosen.has(p.pid)) return;
    const left = Math.max(0, st.deadline - this.t);
    this.deps.one(p.pid, 'game:lootChoice', { choices: st.offers.get(p.pid) ?? [], deadline: Date.now() + left * 1000 });
    this.deps.one(p.pid, 'game:lootProgress', { chosen: [...st.chosen.keys()] });
  }

  private updateLoot() {
    const st = this.lootState!;
    const waiting = [...this.players.values()].filter((p) => p.connected && !st.chosen.has(p.pid));
    if (waiting.length && this.t < st.deadline) return;
    for (const p of this.players.values()) {
      const id = st.chosen.get(p.pid) ?? st.offers.get(p.pid)?.[0]; // sans choix : la première carte
      const item = id ? runItem(id) : null;
      if (!item) continue;
      p.loot.push({ itemId: item.id, rarity: item.rarity, convertedToGold: false });
      this.applyStats(p);
    }
    this.lootState = null;
    this.lootDoneStep = this.step;
    this.advance();
  }

  private sendUpgradeChoice(p: Player) {
    const left = Math.max(0, this.upgradeState!.deadline - this.t);
    this.deps.one(p.pid, 'game:upgradeChoice', { choices: UPGRADES[p.cls].map((u) => u.id), deadline: Date.now() + left * 1000 });
    this.deps.one(p.pid, 'game:upgradeProgress', { chosen: [...this.upgradeState!.chosen.keys()] });
  }

  private updateUpgrade() {
    const u = this.upgradeState!;
    const waiting = [...this.players.values()].filter((p) => p.connected && !u.chosen.has(p.pid));
    if (waiting.length && this.t < u.deadline) return;
    for (const p of this.players.values()) {
      p.upgrade = u.chosen.get(p.pid) ?? UPGRADES[p.cls][0].id; // sans choix : la première carte
      this.applyStats(p);
    }
    this.upgradeState = null;
    this.queueSave({ gameId: this.id, step: { index: this.step, kind: 'upgrade', clearedAt: new Date().toISOString(), durationSec: 0 } }, []);
    this.loadStep(this.step + 1);
  }

  private checkDisconnects() {
    for (const p of [...this.players.values()])
      if (!p.connected && this.t - p.disconnectedAt >= DISCONNECT_GRACE) this.leave(p.pid);
  }

  snapshot() {
    const r2 = (n: number) => Math.round(n * 100) / 100;
    const cd = (v: number) => Math.max(0, Math.round((v - this.t) * 10) / 10);
    const boss = this.enemies.find((e) => e.kind === 'spider' || e.kind === 'guardian');
    return {
      tick: this.tickN, time: r2(this.t), step: this.step, door: this.doorOpen, remaining: this.enemies.length,
      players: [...this.players.values()].map((p) => ({
        id: p.pid, x: r2(p.x), y: r2(p.y), hp: p.hp, maxHp: p.maxHp, level: p.level, seq: p.input.seq,
        state: !p.connected ? 'disconnected' : p.down ? 'down' : 'alive',
        cooldowns: { basic: cd(p.ready.basic), s1: cd(p.ready.s1), s2: cd(p.ready.s2), potion: cd(p.ready.potion) },
        buffs: { strength: cd(p.buffs.strength), warcry: cd(p.buffs.warcry), shield: p.buffs.shieldUntil > this.t ? p.buffs.shield : 0, slow: cd(p.buffs.slow) },
        potions: p.potions, elixirs: p.elixirs,
      })),
      enemies: this.enemies.map((e) => ({ id: e.id, kind: e.kind, x: r2(e.x), y: r2(e.y), hp: e.hp, maxHp: e.maxHp, active: e.active, r: e.r })),
      projectiles: this.projectiles.map((p) => ({ id: p.id, kind: p.kind, x: r2(p.x), y: r2(p.y) })),
      boss: boss ? { kind: boss.kind, hp: boss.hp, maxHp: boss.maxHp, phase: boss.phase } : null,
    };
  }

  private flush() {
    this.deps.all('game:snapshot', this.snapshot());
    if (this.events.length) {
      this.deps.all('game:events', this.events);
      this.events = [];
    }
  }

  end(result: 'victory' | 'defeat') {
    if (this.ended) return;
    this.ended = true;
    const durationSec = Math.round(this.t);
    const players = [...this.players.values(), ...this.departed].map((p) =>
      Object.assign(p, { score: computeScore(p.kills, this.stepsDone, this.guardianKilled, durationSec) }));
    const summary: EndSummary = { result, durationSec, stepsDone: this.stepsDone, players };
    this.saving
      .then(() => this.deps.finish(this, summary))
      .catch((e) => {
        this.deps.log?.('error', { err: e, gameId: this.id }, 'fin de partie : écriture échouée');
        return {} as Record<string, { rankGlobal: null; rankWeekly: null }>;
      })
      .then((ranks) => {
        const table = players.map((p) => ({ pid: p.pid, pseudo: p.pseudo, kills: p.kills, score: p.score }));
        for (const p of players) {
          this.deps.one(p.pid, 'game:end', {
            result, durationSec, players: table,
            me: {
              score: p.score, xp: p.xpGained, levelBefore: p.levelAtStart, levelAfter: p.level, gold: p.goldGained, items: p.loot,
              rankGlobal: ranks[p.pid]?.rankGlobal ?? null, rankWeekly: ranks[p.pid]?.rankWeekly ?? null,
            },
          });
        }
      });
  }
}
