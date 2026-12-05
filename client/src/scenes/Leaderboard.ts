import Phaser from 'phaser';
import { api } from '../net/api';
import { CLASS_NAMES, state } from '../state';
import { $, esc, render } from '../ui';
import { switchTo } from '../main';
import { backdrop } from './common';

type Tab = 'global' | 'weekly' | 'history';

export class Leaderboard extends Phaser.Scene {
  constructor() { super('Leaderboard'); }

  create() {
    backdrop(this);
    this.show('global');
  }

  private async show(tab: Tab) {
    const shell = (body: string) => render(`<div class="center"><div class="panel" style="width:min(640px,100%)">
      <h1>Classements</h1>
      <div class="tabs">${(['global', 'weekly', 'history'] as Tab[]).map((t) => `<button data-tab="${t}" class="${t === tab ? 'on' : ''}">${{ global: 'Général', weekly: 'Cette semaine', history: 'Mes parties' }[t]}</button>`).join('')}</div>
      <div id="body">${body}</div>
      <button class="secondary" id="back" style="margin-top:12px">Retour au menu</button></div></div>`);
    const bind = () => {
      $('#back').onclick = () => switchTo('Menu');
      for (const b of document.querySelectorAll<HTMLElement>('[data-tab]')) b.onclick = () => this.show(b.dataset.tab as Tab);
    };
    shell('<span class="muted">Chargement…</span>');
    bind();
    try {
      if (tab === 'history') {
        const games = await api<any[]>('GET', '/games/history');
        const me = state.me!._id;
        $('#body').innerHTML = games.length ? `<table><tr><th>Date</th><th>Résultat</th><th>Classe</th><th>Ennemis</th><th>Score</th></tr>${games.map((g) => {
          const p = g.players.find((x: any) => x.playerId === me) ?? {};
          return `<tr><td>${new Date(g.endedAt).toLocaleString('fr-FR')}</td><td class="${g.status === 'victory' ? 'ok' : 'err'}">${g.status === 'victory' ? 'Victoire' : 'Défaite'}</td>
            <td>${CLASS_NAMES[p.class] ?? ''}</td><td>${p.kills ?? 0}</td><td>${p.score ?? 0}</td></tr>`;
        }).join('')}</table>` : '<span class="muted">Aucune partie terminée.</span>';
        return;
      }
      const lb = await api('GET', `/leaderboard/${tab}`);
      const me = state.me!._id;
      $('#body').innerHTML = (lb.entries.length ? `<table><tr><th>#</th><th>Joueur</th><th>Score</th></tr>${lb.entries.map((e: any) =>
        `<tr class="${e.pid === me ? 'me' : ''}"><td>${e.rank}</td><td>${esc(e.pseudo)}</td><td>${e.score}</td></tr>`).join('')}</table>` : '<span class="muted">Aucun score pour l’instant.</span>')
        + `<p>${lb.me ? `Votre rang : <b>${lb.me.rank}</b> (${lb.me.score} points)` : '<span class="muted">Vous n’êtes pas encore classé.</span>'}</p>`;
    } catch (e: any) {
      $('#body').innerHTML = `<span class="err">${esc(e.message)}</span>`;
    }
  }
}
