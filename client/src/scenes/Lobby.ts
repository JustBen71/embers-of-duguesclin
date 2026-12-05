import Phaser from 'phaser';
import { api } from '../net/api';
import { emit } from '../net/socket';
import { CLASS_NAMES, state } from '../state';
import { play } from '../sfx';
import { $, esc, render } from '../ui';
import { switchTo } from '../main';
import { backdrop, listenWindow } from './common';
import { mountChat } from './chat';

export class Lobby extends Phaser.Scene {
  private stats: Record<string, { hp: number; att: number; def: number }> = {};
  private chat: { destroy(): void } | null = null;

  constructor() { super('Lobby'); }

  async create() {
    this.chat = null;
    backdrop(this);
    this.stats = (await api('GET', '/inventory').catch(() => ({ stats: {} }))).stats;
    this.draw();
    listenWindow(this, 'lobby', () => this.draw());
  }

  private draw() {
    const l = state.lobby;
    if (!l) {
      this.chat?.destroy();
      this.chat = null;
      render(`<div class="center"><div class="panel" style="width:min(520px,100%)">
        <h1>Jouer</h1>
        <div class="row" style="align-items:stretch;gap:16px">
          <div class="col" style="flex:1"><h2>Nouveau groupe</h2><p class="muted">Seul ou avec jusqu'à 3 amis.</p><button id="create">Créer un groupe</button></div>
          <div class="col" style="flex:1"><h2>Rejoindre</h2><input id="code" maxlength="6" placeholder="CODE" style="text-transform:uppercase;letter-spacing:4px"><button id="join">Rejoindre</button></div>
        </div>
        <div class="status" id="status"></div>
        <button class="secondary" id="back" style="margin-top:12px">Retour au menu</button></div></div>`);
      const wait = (b: HTMLButtonElement) => { b.disabled = true; $('#status').className = 'status muted'; $('#status').textContent = 'Patientez…'; setTimeout(() => (b.disabled = false), 1500); };
      $('#create').onclick = (e) => { wait(e.target as HTMLButtonElement); emit('lobby:create'); };
      $('#join').onclick = (e) => { wait(e.target as HTMLButtonElement); emit('lobby:join', { code: $<HTMLInputElement>('#code').value.trim().toUpperCase() }); };
      $<HTMLInputElement>('#code').onkeydown = (e) => { if (e.key === 'Enter') $('#join').click(); };
      $('#back').onclick = () => switchTo('Menu');
      return;
    }
    const me = state.me!._id;
    const leader = l.leaderId === me;
    const mine = l.members.find((m) => m.pid === me);
    const allReady = l.members.every((m) => m.ready);
    render(`<div class="center"><div class="panel" style="width:min(620px,100%)">
      <h1>Salon</h1>
      <div class="row"><span class="code">${esc(l.code)}</span><button class="secondary" id="copy">Copier</button></div>
      <p class="muted">Partagez ce code (valable 10 minutes). ${l.members.length}/4 joueurs.</p>
      <table>${l.members.map((m) => `<tr><td>${m.pid === l.leaderId ? '👑 ' : ''}<b>${esc(m.pseudo)}</b></td><td>niv. ${m.level}</td>
        <td>${m.pid === me ? `<select id="cls">${Object.entries(CLASS_NAMES).map(([k, v]) => `<option value="${k}" ${k === m.class ? 'selected' : ''}>${v}</option>`).join('')}</select>` : CLASS_NAMES[m.class]}</td>
        <td class="${m.ready ? 'ok' : 'muted'}">${m.ready ? 'Prêt' : 'Pas prêt'}</td></tr>`).join('')}</table>
      ${mine && this.stats[mine.class] ? `<p class="muted">${CLASS_NAMES[mine.class]} : PV ${this.stats[mine.class].hp} · Attaque ${this.stats[mine.class].att} · Défense ${this.stats[mine.class].def}</p>` : ''}
      <div class="row" style="margin-top:12px">
        <button id="ready" class="${mine?.ready ? 'secondary' : ''}">${mine?.ready ? 'Pas prêt' : 'Prêt'}</button>
        ${leader ? `<button id="start" ${allReady ? '' : 'disabled'} title="${allReady ? '' : 'Tous les joueurs doivent être prêts'}">Lancer la partie</button>` : '<span class="muted">Le chef lance la partie.</span>'}
        <button class="secondary" id="leave">Quitter le groupe</button>
      </div></div></div>`);
    this.chat ??= mountChat(this, true);
    $('#copy').onclick = () => navigator.clipboard?.writeText(l.code).then(() => ($('#copy').textContent = 'Copié ✓'));
    $<HTMLSelectElement>('#cls').onchange = (e) => emit('lobby:class', { class: (e.target as HTMLSelectElement).value });
    $('#ready').onclick = () => { play('click'); emit('lobby:ready', { ready: !mine?.ready }); };
    $<HTMLButtonElement>('#start')?.addEventListener('click', (e) => { (e.target as HTMLButtonElement).disabled = true; emit('lobby:start'); });
    $('#leave').onclick = () => { emit('lobby:leave'); state.lobby = null; state.chat = []; this.draw(); };
  }
}
