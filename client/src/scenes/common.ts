import Phaser from 'phaser';
import { on } from '../net/socket';
import { clear } from '../ui';

/** Abonnement socket / fenêtre retiré automatiquement quand la scène s'arrête. */
export function listen(scene: Phaser.Scene, ev: string, fn: (d: any) => void) {
  const off = on(ev, fn);
  scene.events.once('shutdown', off);
}
export function listenWindow(scene: Phaser.Scene, ev: string, fn: (e: Event) => void) {
  window.addEventListener(ev, fn);
  scene.events.once('shutdown', () => window.removeEventListener(ev, fn));
}

/** Fond animé des menus : braises qui montent. Vide la couche HTML à la sortie de la scène. */
export function backdrop(scene: Phaser.Scene, tint = 0xff8a2b) {
  scene.events.once('shutdown', clear);
  const { width, height } = scene.scale;
  scene.add.rectangle(0, 0, width * 2, height * 2, 0x120d0a).setOrigin(0);
  scene.add.particles(0, 0, 'spark', {
    x: { min: 0, max: Math.max(width, 1920) }, y: height + 10,
    speedY: { min: -30, max: -90 }, speedX: { min: -15, max: 15 },
    scale: { start: 0.6, end: 0 }, alpha: { start: 0.9, end: 0 }, lifespan: 9000, frequency: 120, tint,
    blendMode: 'ADD',
  });
}
