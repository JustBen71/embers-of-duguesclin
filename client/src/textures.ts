import Phaser from 'phaser';

export const TILE = 64;

/**
 * Textures de remplacement générées. Si client/public/assets/licensed/manifest.json existe
 * (pack Tiny Swords importé par tools/assets/tiny-swords.sh), ses images sont chargées sous les mêmes clés et prennent le dessus.
 * Une entrée objet est une planche animée : animations `${clé}:idle` et `${clé}:run`.
 */
type Sheet = { file: string; size: number; idle: [number, number]; run: [number, number] };
export async function loadLicensed(scene: Phaser.Scene) {
  try {
    const r = await fetch('assets/licensed/manifest.json');
    if (!r.ok) return;
    const manifest = (await r.json()) as Record<string, string | Sheet>;
    for (const [key, v] of Object.entries(manifest)) {
      if (typeof v === 'string') scene.load.image(key, `assets/licensed/${v}`);
      else scene.load.spritesheet(key, `assets/licensed/${v.file}`, { frameWidth: v.size, frameHeight: v.size });
    }
    await new Promise<void>((ok) => { scene.load.once('complete', () => ok()); scene.load.start(); });
    for (const [key, v] of Object.entries(manifest)) {
      if (typeof v === 'string') continue;
      for (const a of ['idle', 'run'] as const)
        scene.anims.create({ key: `${key}:${a}`, frames: scene.anims.generateFrameNumbers(key, { start: v[a][0], end: v[a][1] }), frameRate: 10, repeat: -1 });
    }
  } catch { /* pas de pack : placeholders */ }
}

export function makePlaceholders(scene: Phaser.Scene) {
  const make = (key: string, w: number, h: number, draw: (g: Phaser.GameObjects.Graphics) => void) => {
    if (scene.textures.exists(key)) return;
    const g = scene.make.graphics({ x: 0, y: 0 }, false);
    draw(g);
    g.generateTexture(key, w, h);
    g.destroy();
  };
  const floor = (key: string, base: number, speck: number) =>
    make(key, TILE, TILE, (g) => {
      g.fillStyle(base).fillRect(0, 0, TILE, TILE);
      g.fillStyle(speck, 0.5);
      for (let i = 0; i < 10; i++) g.fillRect((i * 37) % TILE, (i * 23 + 7) % TILE, 3, 3);
      g.lineStyle(1, 0x000000, 0.12).strokeRect(0, 0, TILE, TILE);
    });
  floor('floor_green', 0x2f5a2c, 0x4d7e3d);
  floor('floor_ember', 0x3a2420, 0x7a3a1c);
  make('rock_green', TILE, TILE, (g) => { g.fillStyle(0x5b5e57).fillRect(0, 0, TILE, TILE); g.fillStyle(0x7b7f75).fillRect(4, 4, TILE - 8, TILE - 16); });
  make('rock_ember', TILE, TILE, (g) => { g.fillStyle(0x2a1a16).fillRect(0, 0, TILE, TILE); g.fillStyle(0x6b2a14).fillRect(4, 4, TILE - 8, TILE - 16); });
  make('wall', TILE, TILE, (g) => { g.fillStyle(0x1a1410).fillRect(0, 0, TILE, TILE); });

  const hero = (key: string, color: number, mark: (g: Phaser.GameObjects.Graphics) => void) =>
    make(key, 48, 48, (g) => {
      g.fillStyle(0x000000, 0.3).fillEllipse(24, 42, 34, 10);
      g.fillStyle(color).fillCircle(24, 22, 18);
      g.lineStyle(3, 0xffffff, 0.9).strokeCircle(24, 22, 18);
      mark(g);
    });
  hero('warrior', 0x3b6fd8, (g) => { g.fillStyle(0xdddddd).fillRect(21, 8, 6, 26); g.fillRect(14, 26, 20, 4); });
  hero('mage', 0x8a3bd8, (g) => { g.fillStyle(0xffd34d).fillTriangle(24, 6, 14, 30, 34, 30); });
  hero('archer', 0x2f9a4a, (g) => { g.lineStyle(3, 0xe8d3a0).beginPath().arc(20, 22, 12, -1.2, 1.2).strokePath(); g.lineBetween(26, 10, 26, 34); });

  const foe = (key: string, color: number, shape: 'tri' | 'sq' | 'dia') =>
    make(key, 40, 40, (g) => {
      g.fillStyle(0x000000, 0.3).fillEllipse(20, 35, 28, 8);
      g.fillStyle(color);
      if (shape === 'tri') g.fillTriangle(20, 3, 3, 33, 37, 33);
      else if (shape === 'sq') g.fillRect(6, 6, 28, 28);
      else g.fillPoints([new Phaser.Math.Vector2(20, 2), new Phaser.Math.Vector2(37, 18), new Phaser.Math.Vector2(20, 34), new Phaser.Math.Vector2(3, 18)], true);
      g.fillStyle(0xffffff).fillCircle(15, 17, 3).fillCircle(25, 17, 3);
      g.fillStyle(0x000000).fillCircle(15, 17, 1.5).fillCircle(25, 17, 1.5);
    });
  foe('melee_green', 0x8a8a8a, 'tri'); foe('ranged_green', 0x6aa832, 'sq'); foe('support_green', 0x3ac4b4, 'dia');
  foe('melee_ember', 0xd2541e, 'tri'); foe('ranged_ember', 0x9c4a2c, 'sq'); foe('support_ember', 0xe0a43a, 'dia');

  make('spider', 128, 128, (g) => {
    g.lineStyle(6, 0x2b1d2e);
    for (let i = 0; i < 8; i++) { const a = (i / 8) * Math.PI * 2 + 0.2; g.lineBetween(64, 64, 64 + Math.cos(a) * 62, 64 + Math.sin(a) * 50); }
    g.fillStyle(0x4b2f55).fillCircle(64, 64, 40); g.fillStyle(0x6d4580).fillCircle(64, 44, 22);
    g.fillStyle(0xff3030); for (let i = 0; i < 4; i++) g.fillCircle(54 + i * 7, 40, 3);
  });
  make('guardian', 160, 160, (g) => {
    g.fillStyle(0xff7a1a, 0.25).fillCircle(80, 80, 78);
    g.fillStyle(0x5a1d0c).fillCircle(80, 80, 60); g.fillStyle(0xb8420f).fillCircle(80, 80, 44);
    g.fillStyle(0xffd34d).fillCircle(64, 70, 8).fillCircle(96, 70, 8);
    g.fillStyle(0x2a0d05).fillTriangle(40, 30, 54, 0, 66, 34).fillTriangle(94, 34, 106, 0, 120, 30);
  });

  const dot = (key: string, color: number, r: number, glow = 0) =>
    make(key, r * 2 + glow * 2, r * 2 + glow * 2, (g) => {
      if (glow) g.fillStyle(color, 0.3).fillCircle(r + glow, r + glow, r + glow);
      g.fillStyle(color).fillCircle(r + glow, r + glow, r);
    });
  dot('bolt', 0xc77dff, 6, 4); dot('fireball', 0xff6a00, 10, 6); dot('enemy_bolt', 0x3ad4c4, 6, 3);
  dot('ember', 0xffa43a, 8, 5); dot('web', 0xeeeeee, 8, 2);
  const shaft = (key: string, color: number, len: number) => make(key, len, 6, (g) => { g.fillStyle(color).fillRect(0, 2, len, 2); g.fillTriangle(len, 3, len - 8, 0, len - 8, 6); });
  shaft('arrow', 0xe8d3a0, 24); shaft('pierce', 0x9ef0ff, 32); shaft('enemy_arrow', 0xff5555, 22);
  make('spark', 8, 8, (g) => g.fillStyle(0xffffff).fillCircle(4, 4, 4));
}
