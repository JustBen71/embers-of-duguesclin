import Phaser from 'phaser';
import { emit } from '../net/socket';
import { state } from '../state';
import { esc } from '../ui';
import { listen } from './common';

const DESC: Record<string, (u: any) => string> = {
  defense: (u) => u.maxHpMult ? `PV max +${Math.round((u.maxHpMult - 1) * 100)} %` : '',
  mobility: (u) => `Vitesse +${Math.round((u.speedMult - 1) * 100)} %`,
  cadence: (u) => `Recharge ${u.skill === 'basic' ? 'de l’attaque de base' : 'de la compétence'} → ${u.cooldown} s`,
  zone: (u) => u.arcDeg ? `Arc ${u.arcDeg}°` : u.radius ? `Rayon ${u.radius} cases` : 'Touche toute la ligne',
};

const bonusText = (b: { att: number; def: number; hp: number }) =>
  [b.att && `att +${b.att}`, b.def && `déf +${b.def}`, b.hp && `PV +${b.hp}`].filter(Boolean).join(', ');

/**
 * 3 cartes, 20 s ; on voit qui a déjà choisi. Superposée à la scène Game.
 * Sert à l'amélioration de classe et au choix d'objet de partie (`loot: true`).
 */
export class Upgrade extends Phaser.Scene {
  constructor() { super('Upgrade'); }

  create(data: { choices: string[]; deadline: number; loot?: boolean }) {
    const cls = state.gameStart.players.find((p: any) => p.pid === state.me!._id)?.class ?? 'warrior';
    const list = state.config.upgrades.list[cls] as any[];
    const items = state.config.loot.runItems as any[];
    const card = (id: string) => {
      if (!data.loot) {
        const u = list.find((x) => x.id === id);
        return `<button class="card" data-up="${id}"><b>${esc(u.name)}</b><span class="muted">${esc(DESC[u.kind]?.(u) ?? '')}</span></button>`;
      }
      const it = items.find((x) => x.id === id);
      return `<button class="card r-${it.rarity}" data-up="${id}"><b>${esc(it.name)}</b><span>${esc(bonusText(it.bonus))}</span></button>`;
    };
    const modal = document.createElement('div');
    modal.className = 'modal';
    modal.innerHTML = `<div class="panel" style="text-align:center"><h1>${data.loot ? 'Choisissez un objet' : 'Choisissez une amélioration'}</h1>
      <p class="muted">${data.loot ? 'S’ajoute à votre équipement pour cette partie seulement.' : 'Valable pour cette partie.'} <b id="u-left"></b></p>
      <div class="cards">${data.choices.map(card).join('')}</div>
      <p id="u-progress" class="muted"></p></div>`;
    document.body.appendChild(modal);
    this.events.once('shutdown', () => { modal.remove(); clearInterval(timer); });
    const left = modal.querySelector('#u-left') as HTMLElement;
    const tick = () => { left.textContent = `${Math.max(0, Math.ceil((data.deadline - Date.now()) / 1000))} s`; };
    tick();
    const timer = window.setInterval(tick, 250);
    for (const b of modal.querySelectorAll<HTMLButtonElement>('[data-up]')) {
      b.onclick = () => {
        if (data.loot) emit('game:loot', { itemId: b.dataset.up });
        else {
          state.myUpgrade = b.dataset.up!;
          emit('game:upgrade', { upgradeId: b.dataset.up });
        }
        modal.querySelectorAll<HTMLButtonElement>('[data-up]').forEach((x) => { x.disabled = true; x.classList.toggle('chosen', x === b); });
      };
    }
    listen(this, data.loot ? 'game:lootProgress' : 'game:upgradeProgress', ({ chosen }) => {
      const names = (chosen as string[]).map((pid) => state.gameStart.players.find((p: any) => p.pid === pid)?.pseudo ?? '?');
      (modal.querySelector('#u-progress') as HTMLElement).textContent = names.length ? `Ont choisi : ${names.join(', ')}` : '';
    });
    // Sans choix avant la fin du délai, le serveur prend la première carte.
    if (!data.loot) this.time.delayedCall(Math.max(0, data.deadline - Date.now()) + 200, () => { state.myUpgrade ??= data.choices[0]; });
  }
}
