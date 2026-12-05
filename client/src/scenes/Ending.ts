import Phaser from 'phaser';
import { $, render } from '../ui';
import { switchTo } from '../main';

/** Le monde reverdit (~7 s, passable). */
export class Ending extends Phaser.Scene {
  constructor() { super('Ending'); }

  create() {
    const { width, height } = this.scale;
    this.events.once('shutdown', () => render(''));
    const bg = this.add.rectangle(0, 0, width, height, 0x3a1408).setOrigin(0);
    this.tweens.addCounter({
      from: 0, to: 100, duration: 5000,
      onUpdate: (t) => {
        const c = Phaser.Display.Color.Interpolate.ColorWithColor(
          Phaser.Display.Color.ValueToColor(0x3a1408), Phaser.Display.Color.ValueToColor(0x2f6a2c), 100, t.getValue());
        bg.setFillStyle(Phaser.Display.Color.GetColor(c.r, c.g, c.b));
      },
    });
    for (let i = 0; i < 70; i++) {
      const x = Math.random() * width, y = height * 0.35 + Math.random() * height * 0.65;
      const sprout = this.add.triangle(x, y, 0, 24, 8, 0, 16, 24, 0x6fd08c).setScale(0).setAlpha(0.9);
      this.tweens.add({ targets: sprout, scale: 0.6 + Math.random(), delay: 800 + Math.random() * 4000, duration: 700, ease: 'Back.Out' });
    }
    const t = this.add.text(width / 2, height / 3, 'La flamme est apaisée.\nLe monde reverdit.', { fontSize: '34px', color: '#f1e6d8', align: 'center', stroke: '#000', strokeThickness: 4 }).setOrigin(0.5).setAlpha(0);
    this.tweens.add({ targets: t, alpha: 1, duration: 1500, delay: 500 });
    render('<div style="position:fixed;right:16px;bottom:16px"><button id="skip" class="secondary">Passer ▸</button></div>');
    const go = () => switchTo('Results');
    $('#skip').onclick = go;
    this.time.delayedCall(7500, go);
  }
}
