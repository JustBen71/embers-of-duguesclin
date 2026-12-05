import Phaser from 'phaser';
import { api } from '../net/api';
import { emit } from '../net/socket';
import { state, xpForLevel } from '../state';
import { muted, play, setMuted } from '../sfx';
import { $, esc, render, run } from '../ui';
import { logoutLocal, switchTo } from '../main';
import { backdrop } from './common';

export class Menu extends Phaser.Scene {
  constructor() { super('Menu'); }

  async create() {
    backdrop(this);
    try { state.me = await api('GET', '/me'); } catch { return; }
    const me = state.me!;
    const max = state.config.progression.maxLevel;
    const lo = xpForLevel(me.level), hi = xpForLevel(Math.min(max, me.level + 1));
    const pct = me.level >= max ? 100 : Math.round(((me.xp - lo) / (hi - lo)) * 100);
    render(`<div class="center"><div class="panel" style="width:400px">
      <h1>Embers of Duguesclin</h1>
      <div class="row" style="justify-content:space-between"><b>${esc(me.pseudo)}</b><span>Niveau ${me.level} · <span style="color:var(--legendary)">${me.gold} or</span></span></div>
      <div class="bar" style="margin:6px 0 2px" title="${me.xp} XP"><i style="width:${pct}%"></i></div>
      <div class="muted" style="font-size:12px">${me.level >= max ? 'Niveau maximum' : `${me.xp - lo} / ${hi - lo} XP`} · ${me.stats.gamesPlayed} parties · ${me.stats.victories} victoires · record ${me.bestScore.value}</div>
      <div class="col" style="margin-top:16px">
        <button class="big" data-go="Lobby">Jouer</button>
        <button class="big secondary" data-go="Inventory">Inventaire</button>
        <button class="big secondary" data-go="Shop">Marchand</button>
        <button class="big secondary" data-go="Leaderboard">Classements</button>
        <button class="big secondary" id="opts">Options</button>
      </div>
    </div></div>`);
    for (const b of document.querySelectorAll<HTMLButtonElement>('[data-go]')) b.onclick = () => { play('click'); switchTo(b.dataset.go!); };
    $('#opts').onclick = () => this.options();
  }

  private options() {
    const modal = document.createElement('div');
    modal.className = 'modal';
    modal.innerHTML = `<div class="panel" style="width:380px">
      <h2>Options</h2>
      <div class="col">
        <button class="secondary" id="o-intro">Revoir l'introduction</button>
        <button class="secondary" id="o-sound">Son : ${muted ? 'coupé' : 'activé'}</button>
        <button class="secondary" id="o-logout">Se déconnecter</button>
        <hr style="border-color:#3a2a20;width:100%">
        <label for="o-confirm">Supprimer le compte : tapez <b>SUPPRIMER</b></label>
        <div class="row"><input id="o-confirm" autocomplete="off"><button class="danger" id="o-delete">Supprimer</button></div>
        <div class="status" id="o-status"></div>
        <button id="o-close">Fermer</button>
      </div></div>`;
    document.getElementById('ui')!.appendChild(modal);
    const q = (s: string) => modal.querySelector(s) as HTMLButtonElement;
    q('#o-close').onclick = () => modal.remove();
    q('#o-intro').onclick = () => switchTo('Intro', { replay: true });
    q('#o-sound').onclick = () => { setMuted(!muted); q('#o-sound').textContent = `Son : ${muted ? 'coupé' : 'activé'}`; };
    q('#o-logout').onclick = async () => {
      emit('lobby:leave');
      await api('POST', '/auth/logout').catch(() => {});
      logoutLocal();
    };
    q('#o-delete').onclick = () => {
      const confirm = (modal.querySelector('#o-confirm') as HTMLInputElement).value;
      run(q('#o-delete'), modal.querySelector('#o-status'), async () => {
        await api('DELETE', '/me', { confirm });
        logoutLocal('Compte supprimé');
      });
    };
  }
}
