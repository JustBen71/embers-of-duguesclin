import Phaser from 'phaser';
import { emit } from '../net/socket';
import { state } from '../state';
import { play } from '../sfx';
import { $, esc, itemName, render } from '../ui';
import { switchTo } from '../main';
import { backdrop } from './common';

export class Results extends Phaser.Scene {
  constructor() { super('Results'); }

  create() {
    backdrop(this, state.lastEnd?.result === 'victory' ? 0x6fd08c : 0xff8a2b);
    const e = state.lastEnd;
    state.myUpgrade = null;
    if (!e) return switchTo('Menu');
    const me = e.me;
    const win = e.result === 'victory';
    render(`<div class="center"><div class="panel" style="width:min(600px,100%)">
      <h1 class="${win ? 'ok' : 'err'}">${win ? 'Victoire !' : 'Défaite'}</h1>
      <p class="muted">Durée ${Math.floor(e.durationSec / 60)} min ${e.durationSec % 60} s</p>
      <table><tr><th>Joueur</th><th>Ennemis vaincus</th><th>Score</th></tr>${e.players.map((p: any) =>
        `<tr class="${p.pid === state.me!._id ? 'me' : ''}"><td>${esc(p.pseudo)}</td><td>${p.kills}</td><td>${p.score}</td></tr>`).join('')}</table>
      <h2 style="margin-top:14px">Vos gains</h2>
      <div>XP : <b id="xp">0</b> ${me.levelAfter > me.levelBefore ? `<span class="ok" id="lvl" style="opacity:0">— niveau ${me.levelBefore} → ${me.levelAfter} !</span>` : ''}</div>
      <div>Or : <b style="color:var(--legendary)">${me.gold}</b></div>
      <div>Objets de la partie <span class="muted">(non conservés)</span> : ${me.items.length ? me.items.map((i: any) => `<span class="r-${i.rarity}">${esc(itemName(i.itemId))}</span>${i.convertedToGold ? ' <span class="muted">(→ or)</span>' : ''}`).join(', ') : '<span class="muted">aucun</span>'}</div>
      <div>Classement général : <b>${me.rankGlobal ?? '–'}</b> · hebdomadaire : <b>${me.rankWeekly ?? '–'}</b></div>
      <div class="row" style="margin-top:16px"><button id="again">Rejouer</button><button class="secondary" id="menu">Menu</button></div>
    </div></div>`);
    this.tweens.addCounter({
      from: 0, to: me.xp, duration: 1500, ease: 'Cubic.Out',
      onUpdate: (t) => { const el = document.getElementById('xp'); if (el) el.textContent = `+${Math.round(t.getValue())}`; },
      onComplete: () => { const l = document.getElementById('lvl'); if (l) { l.style.opacity = '1'; play('level'); } },
    });
    $('#again').onclick = () => switchTo('Lobby');
    $('#menu').onclick = () => { emit('lobby:leave'); state.lobby = null; state.chat = []; switchTo('Menu'); };
  }
}
