import Phaser from 'phaser';
import { api } from '../net/api';
import { state } from '../state';
import { render, $ } from '../ui';
import { switchTo } from '../main';
import { backdrop } from './common';

const LINES = [
  'Il y a longtemps, la flamme de Duguesclin veillait sur les vallées vertes du royaume.',
  'Une nuit, le Gardien des Braises s’en empara. Le feu sacré devint brasier.',
  'Les forêts se changèrent en cendres, les bêtes en monstres, les villages en ruines.',
  'Au bord de la zone verte, une poignée de héros se lève : guerriers, mages, archers.',
  'Traversez les salles, terrassez l’araignée géante, affrontez le Gardien…',
  '…et rendez au monde sa couleur.',
];

/** Intro de ~25 s, passable, vue une fois par compte ; rejouable depuis Options. */
export class Intro extends Phaser.Scene {
  constructor() { super('Intro'); }

  create(data: { replay?: boolean }) {
    backdrop(this, 0xff5a1a);
    const { width, height } = this.scale;
    const text = this.add.text(width / 2, height / 2, '', { fontSize: '26px', color: '#f1e6d8', align: 'center', wordWrap: { width: Math.min(800, width - 40) } }).setOrigin(0.5);
    render('<div style="position:fixed;right:16px;bottom:16px"><button id="skip" class="secondary">Passer ▸</button></div>');
    const done = async () => {
      if (!data?.replay && state.me && !state.me.introSeen) {
        state.me.introSeen = true;
        api('POST', '/me/intro-seen').catch(() => {});
      }
      switchTo('Menu');
    };
    $('#skip').onclick = done;
    this.input.keyboard?.once('keydown-ESC', done);
    let i = 0;
    const next = () => {
      if (i >= LINES.length) return done();
      text.setText(LINES[i++]).setAlpha(0);
      this.tweens.add({ targets: text, alpha: 1, duration: 800, yoyo: true, hold: 2600, onComplete: next });
    };
    next();
  }
}
