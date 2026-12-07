/** Moteur de jeu (phase 2) : génération, combat, butin, anti-triche, salles. Aucune base nécessaire. */
import { describe, expect, it } from 'vitest';
import items from '../seed/items.json';
import cfg from '../seed/gameConfig.json';
import type { ItemDoc } from '../src/db/mongo';
import { damage, playerStats } from '../src/game/combat';
import { generateStep } from '../src/game/dungeon';
import { rectsOverlap } from '../src/game/geom';
import { RUN_ITEMS, rollChoices, runItem } from '../src/game/loot';
import { mulberry32 } from '../src/game/rng';
import { computeScore } from '../src/game/score';
import { Game, GameDeps, PlayerInit } from '../src/game/room';

const catalog = items as ItemDoc[];
const item = (id: string) => catalog.find((i) => i._id === id)!;

function makeGame(n = 1, over: Partial<PlayerInit> = {}) {
  const sent: { ev: string; data: any; to?: string }[] = [];
  const saves: any[] = [];
  let finished: any = null;
  const deps: GameDeps = {
    all: (ev, data) => sent.push({ ev, data }),
    one: (to, ev, data) => sent.push({ ev, data, to }),
    save: async (step, gains) => { saves.push({ step, gains }); return {}; },
    finish: async (_g, s) => { finished = s; return {}; },
  };
  const classes = ['warrior', 'mage', 'archer', 'warrior'] as const;
  const inits: PlayerInit[] = Array.from({ length: n }, (_, i) => ({
    pid: `p${i}`, pseudo: `J${i}`, cls: classes[i], level: 1, xp: 0, equip: { hp: 0, att: 0, def: 0 }, potions: 2, elixirs: 1, ...over,
  }));
  const g = new Game('g1', 12345, 'ABCDEF', inits, catalog, { ...cfg.balance }, deps);
  return { g, sent, saves, finished: () => finished };
}

const idle = { seq: 1, dir: [0, 0] as [number, number], aim: [0, 0] as [number, number], attack: false, skill: null, item: null };
const flushPromises = () => new Promise((r) => setTimeout(r, 0));

describe('génération du donjon', () => {
  it('même graine → même donjon', () => {
    expect(generateStep(42, 0)).toEqual(generateStep(42, 0));
    expect(generateStep(42, 4)).toEqual(generateStep(42, 4));
  });
  it('graines différentes → donjons différents', () => {
    expect(generateStep(1, 0)!.obstacles).not.toEqual(generateStep(2, 0)!.obstacles);
  });
  it('8 à 16 obstacles, ennemis conformes au tableau, hors obstacles', () => {
    for (let seed = 0; seed < 50; seed++) {
      for (const [step, total] of [[0, 6], [1, 8], [4, 10], [5, 12]]) {
        const l = generateStep(seed, step)!;
        expect(l.obstacles.length).toBeGreaterThanOrEqual(8);
        expect(l.obstacles.length).toBeLessThanOrEqual(16);
        expect(l.spawns).toHaveLength(total);
        for (const s of l.spawns) expect(l.obstacles.some((o) => rectsOverlap({ x: s.x - 0.4, y: s.y - 0.4, w: 0.8, h: 0.8 }, o))).toBe(false);
      }
    }
  });
  it('facteurs de salle 1 / 1,3 / 1,6 / 1,9 et étape 3 = choix', () => {
    expect([0, 1, 4, 5].map((s) => generateStep(7, s)!.factor)).toEqual([1, 1.3, 1.6, 1.9]);
    expect(generateStep(7, 3)).toBeNull();
    expect(generateStep(7, 6)!.boss!.kind).toBe('guardian');
  });
});

describe('combat', () => {
  it('formule de dégâts', () => {
    expect(damage(10, 1, 0)).toBe(10);
    expect(damage(29, 2, 8)).toBe(41);
    expect(damage(1, 0.5, 100)).toBe(1); // minimum 1
    expect(damage(10, 1, 0, 2)).toBe(20); // multiplicateurDegats
  });
  it('statistiques avec équipement (armure du mage : +att)', () => {
    expect(playerStats('mage', 1, item('staff_oak'), item('robe_linen'))).toEqual({ hp: 80, att: 20, def: 3 });
    expect(playerStats('warrior', 20, item('sword_ember'), item('armor_phoenix'))).toEqual({ hp: 408, att: 41, def: 27 });
  });
  it('score', () => {
    expect(computeScore(12, 7, true, 600)).toBe(12 * 10 + 700 + 500 - 300);
    expect(computeScore(0, 0, false, 1000)).toBe(0);
  });
});

describe('butin (objets de partie)', () => {
  it('3 offres distinctes, génériques ou de la classe, jamais déjà prises', () => {
    const rng = mulberry32(9);
    for (let i = 0; i < 500; i++) {
      const taken = rollChoices(rng, 'archer', [], 1, 2);
      const c = rollChoices(rng, 'archer', taken);
      expect(new Set(c).size).toBe(3);
      for (const id of c) {
        expect(taken).not.toContain(id);
        expect([null, 'archer']).toContain(runItem(id)!.class);
      }
    }
  });
  it('plus fort que la boutique : chaque objet de partie dépasse le meilleur commun', () => {
    for (const r of RUN_ITEMS) expect(r.bonus.att + r.bonus.def + r.bonus.hp / 10).toBeGreaterThanOrEqual(4);
    expect(RUN_ITEMS.some((r) => r.class === null)).toBe(true);
  });
  it('rareté : légendaires rares, supprimées avec multiplicateurButinRare = 0', () => {
    const rng = mulberry32(5);
    const c: Record<string, number> = { rare: 0, epic: 0, legendary: 0 };
    for (let i = 0; i < 5000; i++) c[runItem(rollChoices(rng, 'mage', [], 1, 1)[0])!.rarity]++;
    expect(c.legendary).toBeLessThan(c.epic);
    expect(c.epic).toBeLessThan(c.rare + c.epic);
    for (let i = 0; i < 200; i++) expect(runItem(rollChoices(rng, 'mage', [], 0, 1)[0])!.rarity).toBe('rare');
  });
});

describe('anti-triche (ENF-11)', () => {
  it('une direction de norme > 1 (téléportation) est ignorée', () => {
    const { g } = makeGame();
    const p = g.players.get('p0')!;
    const x0 = p.x;
    expect(g.handleInput('p0', { ...idle, dir: [50, 0] })).toBe(false);
    g.tick();
    expect(p.x).toBe(x0);
  });
  it('vitesse plafonnée à 4 cases/s', () => {
    const { g } = makeGame();
    const p = g.players.get('p0')!;
    const x0 = p.x;
    g.handleInput('p0', { ...idle, dir: [1, 0] });
    for (let i = 0; i < 20; i++) g.tick();
    expect(p.x - x0).toBeLessThanOrEqual(4.001);
  });
  it("cadence d'attaque imposée par le serveur (0,6 s pour le guerrier)", () => {
    const { g, sent } = makeGame();
    g.handleInput('p0', { ...idle, attack: true, aim: [30, 15] });
    for (let i = 0; i < 20; i++) g.tick(); // 1 s
    const swings = sent.filter((s) => s.ev === 'game:events').flatMap((s) => s.data).filter((e: any) => e.skill === 'basic');
    expect(swings).toHaveLength(2);
  });
  it('une entrée ancienne (seq déjà vu) est ignorée', () => {
    const { g } = makeGame();
    expect(g.handleInput('p0', { ...idle, seq: 5 })).toBe(true);
    expect(g.handleInput('p0', { ...idle, seq: 4, dir: [1, 0] })).toBe(false);
  });
  it('compétence 2 verrouillée avant le niveau 5', () => {
    const { g } = makeGame();
    g.handleInput('p0', { ...idle, skill: 2 });
    g.tick();
    expect(g.players.get('p0')!.buffs.warcry).toBe(0);
  });
});

describe('salles', () => {
  it('PV des ennemis × (1 + 0,5 × (joueurs − 1))', () => {
    const solo = makeGame(1).g.enemies[0];
    const duo = makeGame(2).g.enemies[0];
    expect(duo.maxHp).toBe(Math.round(solo.maxHp * 1.5));
  });
  it('salle vidée : sauvegarde, porte ouverte, passage quand tous sont devant', async () => {
    const { g, saves, sent } = makeGame(2);
    for (const e of g.enemies) { e.hp = 0; e.lastHitBy = 'p0'; }
    g.tick();
    expect(g.doorOpen).toBe(true);
    expect(g.players.get('p0')!.kills).toBe(6);
    await flushPromises();
    expect(saves).toHaveLength(1);
    // XP salle 1 : (4×15 + 2×20) × 1 + 50 = 150
    expect(saves[0].gains[0]).toMatchObject({ xp: 150, gold: 4 * 5 + 2 * 7 });
    expect(saves[0].gains[0].items).toEqual([]); // rien n'entre dans l'inventaire
    expect(sent.filter((s) => s.ev === 'game:roomCleared')).toHaveLength(2);
    for (const p of g.players.values()) { p.x = g.layout.w - 1; p.y = g.layout.h / 2; }
    g.tick();
    // Entre la salle 1 et la salle 2 : choix d'objet de partie.
    const offers = sent.filter((s) => s.ev === 'game:lootChoice');
    expect(offers).toHaveLength(2);
    const p0 = g.players.get('p0')!;
    const att = p0.att;
    const pick = offers.find((o) => o.to === 'p0')!.data.choices[0];
    expect(g.chooseLoot('p0', 'run_titan_plate_inexistant')).toBe(false);
    expect(g.chooseLoot('p0', pick)).toBe(true);
    expect(g.chooseLoot('p0', pick)).toBe(false); // un seul choix
    g.tick();
    expect(g.step).toBe(0); // p1 n'a pas encore choisi
    g.chooseLoot('p1', offers.find((o) => o.to === 'p1')!.data.choices[1]);
    g.tick();
    expect(g.step).toBe(1);
    expect(p0.loot.map((l) => l.itemId)).toEqual([pick]);
    expect(p0.att).toBe(att + runItem(pick)!.bonus.att);
    expect(sent.some((s) => s.ev === 'game:nextRoom')).toBe(true);
  });
  it("choix d'amélioration après l'araignée (Rempart : PV max +25 %)", () => {
    const { g, sent } = makeGame(1);
    (g as any).loadStep(2);
    g.enemies.forEach((e) => (e.hp = 0));
    g.tick();
    const p = g.players.get('p0')!;
    p.x = g.layout.w - 1; p.y = g.layout.h / 2;
    g.tick();
    expect(g.lootState).not.toBeNull(); // d'abord le choix d'objet…
    g.chooseLoot('p0', sent.find((s) => s.ev === 'game:lootChoice')!.data.choices[0]);
    g.tick();
    expect(g.step).toBe(3); // …puis l'amélioration
    expect(sent.find((s) => s.ev === 'game:upgradeChoice')!.data.choices).toEqual(['rempart', 'fureur', 'tourbillon']);
    const before = p.maxHp;
    expect(g.chooseUpgrade('p0', 'brasier')).toBe(false); // pas de sa classe
    expect(g.chooseUpgrade('p0', 'rempart')).toBe(true);
    g.tick();
    expect(g.step).toBe(4);
    expect(p.maxHp).toBe(Math.round(before * 1.25));
  });
  it('tous hors combat → défaite', async () => {
    const { g, finished } = makeGame(2);
    for (const p of g.players.values()) p.hp = 0;
    g.tick();
    expect(g.ended).toBe(true);
    await flushPromises();
    expect(finished().result).toBe('defeat');
  });
  it('déconnexion : retiré après 60 s', () => {
    const { g } = makeGame(2);
    g.setDisconnected('p1');
    for (let i = 0; i < 20 * 59; i++) g.tick();
    expect(g.players.has('p1')).toBe(true);
    expect(g.rejoin('p1')).toBe(true);
    g.setDisconnected('p1');
    for (let i = 0; i < 20 * 61; i++) g.tick();
    expect(g.players.has('p1')).toBe(false);
    expect(g.departed[0].leftAt).not.toBeNull();
  });
  it('potion : +40 % des PV max, consommée et comptée pour la sauvegarde', () => {
    const { g } = makeGame();
    const p = g.players.get('p0')!;
    p.hp = 10;
    g.handleInput('p0', { ...idle, item: 3 });
    g.tick();
    expect(p.hp).toBe(10 + Math.round(p.maxHp * 0.4));
    expect(p.potions).toBe(1);
    expect(p.consumed).toEqual({ potion_heal: 1 });
  });
  it('Gardien vaincu → victoire', async () => {
    const { g, finished } = makeGame(1);
    (g as any).loadStep(6);
    expect(g.enemies[0].kind).toBe('guardian');
    g.enemies[0].hp = 0;
    g.tick();
    await flushPromises();
    await flushPromises();
    expect(finished().result).toBe('victory');
    expect(g.guardianKilled).toBe(true);
  });
});

describe('performance (ENF-02)', () => {
  it('tick < 5 ms avec 4 joueurs et tous les ennemis actifs', () => {
    const { g } = makeGame(4);
    (g as any).loadStep(5); // salle 4 : 12 ennemis
    g.enemies.forEach((e) => (e.active = true));
    for (const p of g.players.values()) { p.hp = p.maxHp = 1e9; g.handleInput(p.pid, { ...idle, seq: 2, attack: true, aim: [30, 15], dir: [0.6, 0.8] }); }
    const times: number[] = [];
    for (let i = 0; i < 400; i++) {
      const t0 = performance.now();
      g.tick();
      times.push(performance.now() - t0);
    }
    times.sort((a, b) => a - b);
    expect(times[Math.floor(times.length * 0.95)]).toBeLessThan(5);
  });
});
