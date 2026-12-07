import Phaser from 'phaser';
import { api } from '../net/api';
import { Interpolator } from '../net/interpolation';
import { emit } from '../net/socket';
import { CLASS_NAMES, state } from '../state';
import { play } from '../sfx';
import { TILE } from '../textures';
import { esc, toast } from '../ui';
import { switchTo } from '../main';
import { listen, listenWindow } from './common';
import { mountChat } from './chat';
import { inventoryHtml } from './Inventory';

interface Rect { x: number; y: number; w: number; h: number }
interface Room { step: number; kind: string; zone: 'green' | 'ember'; w: number; h: number; obstacles: Rect[]; doors: Rect[] }

const STEP_NAMES = ['Salle 1', 'Salle 2', 'Araignée géante', 'Choix d’amélioration', 'Salle 3', 'Salle 4', 'Gardien des Braises'];
const INPUT_MS = 50; // 20 entrées/s, comme le tick serveur
const R_PLAYER = 0.35;

/** Même règle de collision que le serveur (prédiction locale). */
function moveCircle(e: { x: number; y: number }, dx: number, dy: number, room: Room) {
  const hit = (x: number, y: number) =>
    room.obstacles.some((o) => {
      const nx = Math.max(o.x, Math.min(x, o.x + o.w)), ny = Math.max(o.y, Math.min(y, o.y + o.h));
      return (x - nx) ** 2 + (y - ny) ** 2 < R_PLAYER * R_PLAYER;
    });
  const clampX = (x: number) => Math.max(R_PLAYER, Math.min(room.w - R_PLAYER, x));
  const clampY = (y: number) => Math.max(R_PLAYER, Math.min(room.h - R_PLAYER, y));
  if (dx) { const x = clampX(e.x + dx); if (!hit(x, e.y)) e.x = x; }
  if (dy) { const y = clampY(e.y + dy); if (!hit(e.x, y)) e.y = y; }
}

export class Game extends Phaser.Scene {
  private room!: Room | null;
  private me = '';
  private roster = new Map<string, { pseudo: string; class: string }>();
  private interp = new Interpolator(100);
  private world!: Phaser.GameObjects.Container;
  private door!: Phaser.GameObjects.Rectangle;
  private sprites = new Map<string | number, Phaser.GameObjects.Sprite>();
  private labels = new Map<string, Phaser.GameObjects.Text>();
  private bars!: Phaser.GameObjects.Graphics;
  private fx!: Phaser.GameObjects.Graphics;
  private arrow!: Phaser.GameObjects.Graphics;
  private telegraphs: { until: number; start: number; draw: (g: Phaser.GameObjects.Graphics, p: number) => void }[] = [];
  private windups = new Map<number, number>();
  private lastPos = new Map<number, { x: number; y: number }>();
  // prédiction du joueur local
  private pred = { x: 0, y: 0 };
  private prevPred = { x: 0, y: 0 };
  private offset = { x: 0, y: 0 };
  private hist: { seq: number; x: number; y: number }[] = [];
  private seq = 0;
  private acc = 0;
  private queuedSkill: 1 | 2 | null = null;
  private queuedItem: 3 | 4 | null = null;
  private keys!: Record<string, Phaser.Input.Keyboard.Key>;
  private chat!: { typing(): boolean };
  private snap: any = null;
  private gameGold = 0;
  private status = new Map<string, string>();
  private doorOpen = false;
  private hudAt = 0;
  private showFps = false;
  private invOpen: HTMLElement | null = null;
  private followed: Phaser.GameObjects.Image | null = null;

  constructor() { super('Game'); }

  create() {
    const d = state.gameStart;
    this.me = state.me!._id;
    this.roster = new Map(d.players.map((p: any) => [p.pid, { pseudo: p.pseudo, class: p.class }]));
    this.sprites.clear(); this.labels.clear(); this.lastPos.clear(); this.windups.clear();
    this.telegraphs = []; this.hist = []; this.seq = Date.now() % 1e9; this.gameGold = 0; this.snap = null; this.invOpen = null;
    this.interp.clear();
    this.cameras.main.setBackgroundColor('#0c0806');

    this.mountHud();
    this.chat = mountChat(this, false);
    this.setupInput();
    this.bars = this.add.graphics().setDepth(20);
    this.fx = this.add.graphics().setDepth(5);
    this.arrow = this.add.graphics().setScrollFactor(0).setDepth(30);
    this.setupRoom(d.room);

    listen(this, 'game:snapshot', (s) => this.onSnapshot(s));
    listen(this, 'game:events', (list) => list.forEach((e: any) => this.onEvent(e)));
    listen(this, 'game:nextRoom', ({ room }) => { this.scene.stop('Upgrade'); this.setupRoom(room); });
    listen(this, 'game:roomCleared', (r) => {
      this.gameGold += r.gold;
      toast(`${STEP_NAMES[r.step]} terminée : +${r.xp} XP, +${r.gold} or`, 'info');
    });
    listen(this, 'game:upgradeChoice', (c) => { this.setupRoom(null); this.scene.launch('Upgrade', c); });
    listen(this, 'game:lootChoice', (c) => { this.setupRoom(null); this.scene.launch('Upgrade', { ...c, loot: true }); });
    listen(this, 'player:status', ({ pid, status }) => {
      this.status.set(pid, status);
      if (status === 'left') toast(`${this.roster.get(pid)?.pseudo ?? 'Un joueur'} a quitté la partie`, 'info');
    });
    listen(this, 'game:end', (end) => {
      state.lastEnd = end;
      this.scene.stop('Upgrade');
      if (end.result === 'victory') switchTo('Ending');
      else {
        this.cameras.main.fadeOut(1200, 0, 0, 0);
        this.time.delayedCall(1300, () => switchTo('Results'));
      }
    });
    const banner = document.createElement('div');
    banner.className = 'banner';
    banner.hidden = true;
    document.body.appendChild(banner);
    let downTimer = 0;
    listenWindow(this, 'net:down', () => {
      let left = 60;
      banner.hidden = false;
      banner.textContent = `Connexion perdue — reconnexion… (${left} s)`;
      clearInterval(downTimer);
      downTimer = window.setInterval(() => { left = Math.max(0, left - 1); banner.textContent = `Connexion perdue — reconnexion… (${left} s)`; }, 1000);
    });
    listenWindow(this, 'net:up', () => { banner.hidden = true; clearInterval(downTimer); });
    this.events.once('shutdown', () => { banner.remove(); clearInterval(downTimer); this.invOpen?.remove(); document.querySelector('.hud-root')?.remove(); });
  }

  // ---------- salle ----------

  private setupRoom(room: Room | null) {
    this.room = room;
    this.world?.destroy();
    for (const s of this.sprites.values()) s.destroy();
    for (const l of this.labels.values()) l.destroy();
    this.sprites.clear(); this.labels.clear();
    this.interp.clear();
    this.telegraphs = [];
    this.doorOpen = false;
    if (!room) return;
    const W = room.w * TILE, H = room.h * TILE;
    this.world = this.add.container(0, 0).setDepth(0);
    this.world.add(this.add.rectangle(-TILE, -TILE, W + 2 * TILE, H + 2 * TILE, 0x1a1410).setOrigin(0));
    this.world.add(this.add.tileSprite(0, 0, W, H, `floor_${room.zone}`).setOrigin(0));
    for (const o of room.obstacles) this.world.add(this.add.tileSprite(o.x * TILE, o.y * TILE, o.w * TILE, o.h * TILE, `rock_${room.zone}`).setOrigin(0));
    const d = room.doors[0];
    this.door = this.add.rectangle(d.x * TILE, d.y * TILE, d.w * TILE, d.h * TILE, 0x8a1e1e).setOrigin(0).setStrokeStyle(3, 0x000000);
    this.world.add(this.door);
    this.cameras.main.setBounds(-TILE, -TILE, W + 2 * TILE, H + 2 * TILE);
    this.cameras.main.fadeIn(300);
    this.hist = [];
    this.pred.x = -1; // recalé au premier instantané
  }

  // ---------- réseau ----------

  private onSnapshot(s: any) {
    this.snap = s;
    this.interp.push(s);
    const mine = s.players.find((p: any) => p.id === this.me);
    if (!mine) return;
    if (this.pred.x < 0 || mine.state !== 'alive') {
      this.pred = { x: mine.x, y: mine.y };
      this.prevPred = { ...this.pred };
      this.hist = [];
      return;
    }
    // Réconciliation : on compare à la position prédite pour la dernière entrée acquittée.
    const i = this.hist.findIndex((h) => h.seq === mine.seq);
    if (i < 0) return;
    const ex = mine.x - this.hist[i].x, ey = mine.y - this.hist[i].y;
    this.hist = this.hist.slice(i + 1);
    if (Math.abs(ex) < 1e-3 && Math.abs(ey) < 1e-3) return;
    if (Math.hypot(ex, ey) > 3) { this.pred = { x: mine.x, y: mine.y }; this.prevPred = { ...this.pred }; this.offset = { x: 0, y: 0 }; this.hist = []; return; }
    this.pred.x += ex; this.pred.y += ey;
    this.prevPred.x += ex; this.prevPred.y += ey;
    for (const h of this.hist) { h.x += ex; h.y += ey; }
    this.offset.x -= ex; this.offset.y -= ey; // l'affichage rattrape en douceur
  }

  private sendInput() {
    const typing = this.chat.typing();
    const k = this.keys;
    let dx = 0, dy = 0;
    if (!typing) {
      if (k.left.isDown || k.q.isDown) dx -= 1;
      if (k.right.isDown || k.d.isDown) dx += 1;
      if (k.up.isDown || k.z.isDown) dy -= 1;
      if (k.down.isDown || k.s.isDown) dy += 1;
    }
    const l = Math.hypot(dx, dy) || 1;
    const dir: [number, number] = [dx / l, dy / l];
    const ptr = this.input.activePointer;
    const wp = this.cameras.main.getWorldPoint(ptr.x, ptr.y);
    const aim: [number, number] = [wp.x / TILE, wp.y / TILE];
    const attack = !typing && !this.invOpen && ((ptr.leftButtonDown() && ptr.downElement?.tagName === 'CANVAS') || k.space.isDown);
    this.seq++;
    emit('game:input', { seq: this.seq, dir, aim, attack, skill: this.queuedSkill, item: this.queuedItem });
    this.queuedSkill = null;
    this.queuedItem = null;

    // Prédiction locale.
    const mine = this.snap?.players.find((p: any) => p.id === this.me);
    this.prevPred = { ...this.pred };
    if (this.room && mine?.state === 'alive' && this.pred.x >= 0) {
      const up = state.myUpgrade ? state.config.upgrades.list[this.roster.get(this.me)!.class].find((u: any) => u.id === state.myUpgrade) : null;
      const speed = state.config.classes.moveSpeed * (up?.speedMult ?? 1) * (mine.buffs.slow > 0 ? 0.5 : 1);
      moveCircle(this.pred, dir[0] * speed * INPUT_MS / 1000, dir[1] * speed * INPUT_MS / 1000, this.room);
      this.hist.push({ seq: this.seq, x: this.pred.x, y: this.pred.y });
      if (this.hist.length > 60) this.hist.shift();
    }
  }

  private setupInput() {
    const kb = this.input.keyboard!;
    // enableCapture = false : les touches restent utilisables dans le chat.
    this.keys = kb.addKeys({ z: 'Z', q: 'Q', s: 'S', d: 'D', up: 'UP', down: 'DOWN', left: 'LEFT', right: 'RIGHT', space: 'SPACE' }, false) as any;
    kb.on('keydown', (e: KeyboardEvent) => {
      if (this.chat.typing()) return;
      if (e.key === '1' || e.key === '&') this.queuedSkill = 1;
      if (e.key === '2' || e.key === 'é') this.queuedSkill = 2;
      if (e.key === '3' || e.key === '"') this.queuedItem = 3;
      if (e.key === '4' || e.key === "'") this.queuedItem = 4;
      if (e.key === 'i' || e.key === 'I') this.toggleInventory();
      if (e.key === 'Escape' && this.invOpen) this.toggleInventory();
      if (e.key === 'F3') { e.preventDefault(); this.showFps = !this.showFps; }
    });
    this.input.mouse?.disableContextMenu();
  }

  private async toggleInventory() {
    if (this.invOpen) { this.invOpen.remove(); this.invOpen = null; return; }
    const modal = document.createElement('div');
    modal.className = 'modal';
    modal.innerHTML = '<div class="panel">Chargement…</div>';
    document.body.appendChild(modal);
    this.invOpen = modal;
    modal.onclick = (e) => { if (e.target === modal) this.toggleInventory(); };
    try {
      const v = await api('GET', '/inventory');
      if (this.invOpen === modal)
        modal.innerHTML = `<div class="panel"><h1>Inventaire <span class="muted" style="font-size:14px">(lecture seule en combat — I pour fermer)</span></h1>${inventoryHtml(v, this.roster.get(this.me)!.class, null, true)}</div>`;
    } catch { modal.innerHTML = '<div class="panel err">Inventaire indisponible</div>'; }
  }

  // ---------- effets ----------

  private toPx = (v: number) => v * TILE;

  private floatText(x: number, y: number, text: string, color: string, size = 18) {
    const t = this.add.text(this.toPx(x), this.toPx(y) - 20, text, { fontSize: `${size}px`, fontStyle: 'bold', color, stroke: '#000', strokeThickness: 3 }).setOrigin(0.5).setDepth(40);
    this.tweens.add({ targets: t, y: t.y - 40, alpha: 0, duration: 900, onComplete: () => t.destroy() });
  }

  private ring(x: number, y: number, r: number, color: number, ms = 300) {
    const c = this.add.circle(this.toPx(x), this.toPx(y), this.toPx(r), color, 0.35).setDepth(6).setStrokeStyle(3, color);
    c.setScale(0.3);
    this.tweens.add({ targets: c, scale: 1, alpha: 0, duration: ms, onComplete: () => c.destroy() });
  }

  private onEvent(e: any) {
    const now = this.time.now;
    switch (e.type) {
      case 'damage': {
        const isPlayer = typeof e.target === 'string';
        this.floatText(e.x, e.y, String(e.amount), isPlayer ? '#ff5050' : '#ffe680');
        const s = this.sprites.get(e.target);
        if (s) { s.setTintFill(0xffffff); this.time.delayedCall(70, () => s.clearTint()); }
        if (e.target === this.me) { this.cameras.main.shake(120, 0.006); play('hurt'); } else if (!isPlayer) play('hit');
        break;
      }
      case 'heal': this.floatText(e.x, e.y, `+${e.amount}`, '#6fd08c'); if (e.target === this.me) play('heal'); break;
      case 'death':
        this.ring(e.x, e.y, 0.8, typeof e.target === 'string' ? 0x8888ff : 0xff8a2b, 400);
        play('death');
        break;
      case 'spawn': this.ring(e.x, e.y, 0.7, 0xaa66ff, 400); break;
      case 'skill': {
        if (e.skill === 'basic' && e.r) {
          const a = Math.atan2(e.dir[1], e.dir[0]);
          this.telegraphs.push({ start: now, until: now + 150, draw: (g, p) => { g.lineStyle(4, 0xffffff, 1 - p).beginPath().arc(this.toPx(e.x), this.toPx(e.y), this.toPx(e.r), a - 1, a + 1).strokePath(); } });
        } else if (e.skill === 'power_strike') {
          const a = Math.atan2(e.dir[1], e.dir[0]), half = (e.arc / 2) * Math.PI / 180;
          this.telegraphs.push({ start: now, until: now + 250, draw: (g, p) => { g.fillStyle(0xffd34d, 0.5 * (1 - p)).slice(this.toPx(e.x), this.toPx(e.y), this.toPx(e.r), a - half, a + half).fillPath(); } });
          this.cameras.main.shake(80, 0.004);
        } else if (e.skill === 'war_cry') this.ring(e.x, e.y, 4, 0xff4040, 500);
        else if (e.skill === 'arcane_shield') this.ring(e.x, e.y, 1, 0x7cc7ff, 500);
        else if (e.skill === 'elixir') this.ring(e.x, e.y, 1, 0xffae2b, 500);
        play(e.skill === 'basic' ? 'shoot' : 'skill');
        break;
      }
      case 'telegraph':
        if (e.shape === 'enemy') this.windups.set(e.id, now + e.ms);
        else if (e.shape === 'circle') {
          const color = e.friendly ? 0x6fd0ff : 0xff3030;
          this.telegraphs.push({ start: now, until: now + e.ms, draw: (g, p) => {
            g.fillStyle(color, 0.12 + 0.25 * p).fillCircle(this.toPx(e.x), this.toPx(e.y), this.toPx(e.r));
            g.lineStyle(2, color, 0.9).strokeCircle(this.toPx(e.x), this.toPx(e.y), this.toPx(e.r) * (e.friendly ? 1 : p));
          } });
        } else if (e.shape === 'line') {
          this.telegraphs.push({ start: now, until: now + e.ms, draw: (g, p) => {
            g.lineStyle(this.toPx(e.w), 0xff3030, 0.15 + 0.3 * p).lineBetween(this.toPx(e.x), this.toPx(e.y), this.toPx(e.x2), this.toPx(e.y2));
          } });
        }
        break;
      case 'impact': this.ring(e.x, e.y, e.r, e.kind === 'rain' ? 0x9ef0ff : e.kind === 'fireball' ? 0xff6a00 : 0xff3030, 350); if (e.kind !== 'rain') this.cameras.main.shake(100, 0.004); break;
      case 'phase':
        this.cameras.main.shake(600, 0.02);
        this.cameras.main.flash(400, 255, 120, 20);
        play('phase');
        toast('Le Gardien s’embrase !', 'info');
        break;
      case 'levelUp':
        if (e.target === this.me) {
          const c = this.cameras.main;
          const t = this.add.text(c.width / 2, c.height / 3, `Niveau ${e.level} !`, { fontSize: '42px', color: '#ffd34d', fontStyle: 'bold', stroke: '#000', strokeThickness: 5 }).setOrigin(0.5).setScrollFactor(0).setDepth(50);
          this.tweens.add({ targets: t, scale: 1.3, alpha: 0, duration: 1800, onComplete: () => t.destroy() });
          play('level');
        }
        break;
      case 'doorOpen':
        this.doorOpen = true;
        this.door?.setFillStyle(0x2f9a4a);
        play('door');
        break;
    }
  }

  // ---------- rendu ----------

  private sprite(id: string | number, key: string, sizeTiles: number) {
    let s = this.sprites.get(id);
    if (!s) {
      s = this.add.sprite(0, 0, key).setDepth(10);
      s.setDisplaySize(this.toPx(sizeTiles), this.toPx(sizeTiles) * (s.height / s.width));
      this.sprites.set(id, s);
    }
    return s;
  }

  /** Déplace le sprite ; si sa planche est animée, joue course/repos et l'oriente selon le mouvement. */
  private moveTo(s: Phaser.GameObjects.Sprite, key: string, x: number, y: number) {
    const dx = x - s.x, moving = Math.abs(dx) + Math.abs(y - s.y) > 0.3;
    if (Math.abs(dx) > 0.3) s.setFlipX(dx < 0);
    const anim = `${key}:${moving ? 'run' : 'idle'}`;
    if (this.anims.exists(anim)) s.play(anim, true);
    s.setPosition(x, y);
  }

  update(_time: number, delta: number) {
    if (!this.room) return;
    this.acc += delta;
    while (this.acc >= INPUT_MS) { this.acc -= INPUT_MS; this.sendInput(); }
    if (!this.snap) return;
    const seen = new Set<string | number>();
    const now = this.time.now;

    // Joueur local : position prédite, lissée entre deux pas + correction qui s'amortit.
    const alpha = this.acc / INPUT_MS;
    this.offset.x *= 0.85; this.offset.y *= 0.85;
    const myX = this.prevPred.x + (this.pred.x - this.prevPred.x) * alpha + this.offset.x;
    const myY = this.prevPred.y + (this.pred.y - this.prevPred.y) * alpha + this.offset.y;

    for (const p of this.interp.sample<any>('players')) {
      const info = this.roster.get(p.id);
      const key = info?.class ?? 'warrior';
      const s = this.sprite(p.id, key, 0.75);
      const mine = p.id === this.me;
      const x = mine && p.state === 'alive' ? myX : p.x, y = mine && p.state === 'alive' ? myY : p.y;
      this.moveTo(s, key, this.toPx(x), this.toPx(y));
      s.setAlpha(p.state === 'alive' ? 1 : 0.35).setDepth(mine ? 12 : 11);
      if (p.state === 'down') s.setAngle(90); else s.setAngle(0);
      let label = this.labels.get(p.id);
      if (!label) {
        label = this.add.text(0, 0, info?.pseudo ?? '?', { fontSize: '13px', color: mine ? '#ffd34d' : '#ffffff', stroke: '#000', strokeThickness: 3 }).setOrigin(0.5).setDepth(21);
        this.labels.set(p.id, label);
      }
      label.setPosition(this.toPx(x), this.toPx(y) - 36).setText(`${info?.pseudo ?? '?'}${p.state === 'disconnected' ? ' (déconnecté)' : p.state === 'down' ? ' (hors combat)' : ''}`);
      if (mine && this.followed !== s) { this.cameras.main.startFollow(s, true, 0.15, 0.15); this.followed = s; }
      seen.add(p.id);
    }

    this.bars.clear();
    for (const e of this.interp.sample<any>('enemies')) {
      const boss = e.kind === 'spider' || e.kind === 'guardian';
      const key = boss ? e.kind : `${e.kind}_${this.room.zone}`;
      const s = this.sprite(e.id, key, e.r * 2.4);
      this.moveTo(s, key, this.toPx(e.x), this.toPx(e.y));
      const wind = this.windups.get(e.id);
      if (wind && wind > now) s.setTint(Math.floor(now / 80) % 2 ? 0xff3030 : 0xffffff);
      else if (wind) { s.clearTint(); this.windups.delete(e.id); }
      if (!boss) {
        const w = 40, x = this.toPx(e.x) - w / 2, y = this.toPx(e.y) - this.toPx(e.r) - 14;
        this.bars.fillStyle(0x000000, 0.6).fillRect(x - 1, y - 1, w + 2, 7);
        this.bars.fillStyle(e.active ? 0xe04848 : 0x888888).fillRect(x, y, w * Math.max(0, e.hp / e.maxHp), 5);
      }
      seen.add(e.id);
    }

    for (const pr of this.interp.sample<any>('projectiles')) {
      const s = this.sprite(pr.id, pr.kind, pr.kind === 'fireball' ? 0.5 : pr.kind.includes('arrow') || pr.kind === 'pierce' ? 0.45 : 0.3);
      const last = this.lastPos.get(pr.id);
      if (last && (last.x !== pr.x || last.y !== pr.y)) s.setRotation(Math.atan2(pr.y - last.y, pr.x - last.x));
      this.lastPos.set(pr.id, { x: pr.x, y: pr.y });
      s.setPosition(this.toPx(pr.x), this.toPx(pr.y)).setDepth(15);
      seen.add(pr.id);
    }

    for (const [id, s] of this.sprites) if (!seen.has(id)) { s.destroy(); this.sprites.delete(id); this.lastPos.delete(id as number); }
    for (const [id, l] of this.labels) if (!seen.has(id)) { l.destroy(); this.labels.delete(id); }

    // Annonces (cercles, lignes, arcs).
    this.fx.clear();
    this.telegraphs = this.telegraphs.filter((t) => t.until > now);
    for (const t of this.telegraphs) t.draw(this.fx, Math.min(1, (now - t.start) / (t.until - t.start)));

    this.drawDoorArrow(myX, myY);
    if (now - this.hudAt > 100) { this.hudAt = now; this.updateHud(); }
  }

  private drawDoorArrow(x: number, y: number) {
    this.arrow.clear();
    if (!this.doorOpen || !this.room) return;
    const d = this.room.doors[0];
    const tx = d.x + d.w / 2, ty = d.y + d.h / 2;
    const cam = this.cameras.main;
    const sx = this.toPx(tx) - cam.worldView.x, sy = this.toPx(ty) - cam.worldView.y;
    if (sx > 0 && sx < cam.width && sy > 0 && sy < cam.height) return;
    const a = Math.atan2(ty - y, tx - x);
    const cx = cam.width / 2 + Math.cos(a) * (Math.min(cam.width, cam.height) / 2 - 40);
    const cy = cam.height / 2 + Math.sin(a) * (Math.min(cam.width, cam.height) / 2 - 40);
    this.arrow.fillStyle(0x6fd08c, 0.9).fillTriangle(
      cx + Math.cos(a) * 18, cy + Math.sin(a) * 18,
      cx + Math.cos(a + 2.5) * 14, cy + Math.sin(a + 2.5) * 14,
      cx + Math.cos(a - 2.5) * 14, cy + Math.sin(a - 2.5) * 14);
  }

  // ---------- HUD (DOM, mis à jour à 10 Hz) ----------

  private mountHud() {
    document.querySelector('.hud-root')?.remove();
    const el = document.createElement('div');
    el.className = 'hud-root';
    const cls = this.roster.get(this.me)?.class ?? 'warrior';
    const c = state.config.classes.list[cls];
    el.innerHTML = `
      <div class="hud hud-tl panel"><div class="row" style="justify-content:space-between"><b>${esc(state.me!.pseudo)}</b><span id="h-lvl"></span></div>
        <div class="hpbar" id="h-hp" style="margin:6px 0"><i></i><b></b></div>
        <div class="muted" id="h-misc"></div></div>
      <div class="hud hud-team panel" id="h-team"></div>
      <div class="hud hud-tc" id="h-boss" hidden><div style="text-align:center;font-weight:bold" id="h-bossname"></div><div class="hpbar bossbar"><i></i><b></b></div></div>
      <div class="hud hud-tr panel"><div id="h-step"></div><div id="h-left" class="muted"></div><div id="h-time"></div><div id="h-fps" class="muted"></div></div>
      <div class="hud hud-bc"><div class="skills">
        <div class="skill" id="sk-basic"><span class="k">clic</span>Attaque<div class="cd" hidden></div></div>
        <div class="skill" id="sk-s1"><span class="k">1</span>${esc(c.skills[0].name)}<div class="cd" hidden></div></div>
        <div class="skill" id="sk-s2" title="Niveau ${c.skills[1].level}"><span class="k">2</span>${esc(c.skills[1].name)}<div class="cd" hidden></div></div>
        <div class="skill" id="sk-pot"><span class="k">3</span>Potion <b id="n-pot"></b><div class="cd" hidden></div></div>
        <div class="skill" id="sk-eli"><span class="k">4</span>Élixir <b id="n-eli"></b><div class="cd" hidden></div></div>
      </div></div>`;
    document.body.appendChild(el);
  }

  private updateHud() {
    const s = this.snap;
    const mine = s?.players.find((p: any) => p.id === this.me);
    const q = (sel: string) => document.querySelector(sel) as HTMLElement;
    if (!mine) return;
    const bar = (sel: string, hp: number, max: number, extra = '') => {
      q(`${sel} > i`).style.width = `${Math.max(0, (hp / max) * 100)}%`;
      q(`${sel} > b`).textContent = `${Math.max(0, hp)} / ${max}${extra}`;
    };
    bar('#h-hp', mine.hp, mine.maxHp, mine.buffs.shield ? ` (+${mine.buffs.shield})` : '');
    q('#h-hp').classList.toggle('shield', mine.buffs.shield > 0);
    q('#h-lvl').textContent = `${CLASS_NAMES[this.roster.get(this.me)!.class]} niv. ${mine.level}`;
    const buffs = [mine.buffs.strength && `force ${mine.buffs.strength}s`, mine.buffs.warcry && `cri ${mine.buffs.warcry}s`, mine.buffs.slow && 'ralenti'].filter(Boolean).join(' · ');
    q('#h-misc').innerHTML = `<span style="color:var(--legendary)">${this.gameGold} or</span>${buffs ? ' · ' + buffs : ''}${mine.state === 'down' ? ' · <span class="err">hors combat</span>' : ''}`;
    const cd = (id: string, v: number, locked = false) => {
      const el = q(id);
      el.classList.toggle('locked', locked);
      const o = el.querySelector('.cd') as HTMLElement;
      o.hidden = !(v > 0);
      o.textContent = v > 0 ? v.toFixed(v < 1 ? 1 : 0) : '';
    };
    const lvl2 = state.config.classes.list[this.roster.get(this.me)!.class].skills[1].level;
    cd('#sk-basic', mine.cooldowns.basic); cd('#sk-s1', mine.cooldowns.s1); cd('#sk-s2', mine.cooldowns.s2, mine.level < lvl2);
    cd('#sk-pot', mine.cooldowns.potion, mine.potions === 0); cd('#sk-eli', mine.buffs.strength, mine.elixirs === 0);
    q('#n-pot').textContent = `×${mine.potions}`; q('#n-eli').textContent = `×${mine.elixirs}`;
    q('#h-team').innerHTML = s.players.filter((p: any) => p.id !== this.me).map((p: any) =>
      `<div>${esc(this.roster.get(p.id)?.pseudo ?? '?')} <span class="muted">${p.state === 'disconnected' ? 'déconnecté' : p.state === 'down' ? 'hors combat' : ''}</span>
        <div class="hpbar" style="height:8px"><i style="width:${(p.hp / p.maxHp) * 100}%"></i></div></div>`).join('') || '<span class="muted">Seul</span>';
    q('#h-team').hidden = s.players.length < 2;
    const boss = q('#h-boss');
    boss.hidden = !s.boss;
    if (s.boss) {
      q('#h-bossname').textContent = `${state.config.bosses[s.boss.kind].name}${s.boss.phase === 2 ? ' — phase 2' : ''}`;
      bar('#h-boss .hpbar', s.boss.hp, s.boss.maxHp);
    }
    q('#h-step').textContent = `${STEP_NAMES[s.step]} (${s.step + 1}/7)`;
    q('#h-left').textContent = s.door ? 'Porte ouverte → allez-y tous' : `${s.remaining} ennemi(s)`;
    const t = Math.floor(s.time);
    q('#h-time').textContent = `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
    q('#h-fps').textContent = this.showFps ? `${Math.round(this.game.loop.actualFps)} i/s` : '';
  }
}
