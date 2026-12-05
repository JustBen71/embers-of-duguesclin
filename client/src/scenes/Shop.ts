import Phaser from 'phaser';
import { api } from '../net/api';
import { CLASS_NAMES, state, type Item } from '../state';
import { $, esc, itemLabel, rarityTag, render, run } from '../ui';
import { switchTo } from '../main';
import { backdrop } from './common';
import type { InvView } from './Inventory';

/** Nombre d'exemplaires qui tiennent encore dans l'inventaire (piles + emplacements libres). */
function room(v: InvView, it: Item) {
  const stacks = v.inventory.filter((e) => e.itemId === it._id).reduce((a, e) => a + (it.stackMax - e.qty), 0);
  return stacks + (30 - v.inventory.length) * it.stackMax;
}

export class Shop extends Phaser.Scene {
  private view!: InvView;
  private tab: 'buy' | 'sell' = 'buy';
  private stock: Item[] = [];

  constructor() { super('Shop'); }

  async create() {
    backdrop(this);
    render('<div class="center"><div class="panel">Le marchand déballe ses affaires…</div></div>');
    try {
      [this.view, this.stock] = await Promise.all([api('GET', '/inventory'), api('GET', '/shop')]);
    } catch (e: any) {
      render(`<div class="center"><div class="panel err">${esc(e.message)} <button id="back">Retour</button></div></div>`);
      $('#back').onclick = () => switchTo('Menu');
      return;
    }
    this.draw();
  }

  private draw(msg?: string) {
    const ratio = state.config.loot.sellRatio;
    const gold = this.view.gold;
    const rows = this.tab === 'buy'
      ? this.stock.map((it) => {
        const ok = gold >= it.value && room(this.view, it) > 0;
        return `<tr><td><b class="r-${it.rarity}">${esc(it.name)}</b><br><span class="muted">${rarityTag(it.rarity)}${it.class ? ' · ' + CLASS_NAMES[it.class] : ''} · ${itemLabel(it)}</span></td>
          <td>${it.value} or</td>
          <td>${it.stackMax > 1 ? `<input type="number" min="1" max="10" value="1" style="width:60px" data-q="${it._id}">` : ''}</td>
          <td><button data-buy="${it._id}" ${ok ? '' : 'disabled'} title="${gold < it.value ? 'Or insuffisant' : ok ? '' : 'Inventaire plein'}">Acheter</button></td></tr>`;
      })
      : this.view.inventory.map((e) => {
        const it = state.catalog.get(e.itemId)!;
        const price = Math.floor(it.value * ratio);
        return `<tr><td><b class="r-${it.rarity}">${esc(it.name)}</b> ${e.qty > 1 ? '× ' + e.qty : ''}<br><span class="muted">${itemLabel(it)}</span></td>
          <td>${price} or</td>
          <td>${e.qty > 1 ? `<input type="number" min="1" max="${e.qty}" value="1" style="width:60px" data-q="s${e.slot}">` : ''}</td>
          <td><button data-sell="${e.slot}">Vendre</button></td></tr>`;
      });
    render(`<div class="center"><div class="panel" style="width:min(720px,100%)">
      <div class="row" style="justify-content:space-between"><h1>Marchand</h1><span style="color:var(--legendary)">${gold} or · ${this.view.inventory.length}/30 places</span></div>
      <div class="tabs"><button data-tab="buy" class="${this.tab === 'buy' ? 'on' : ''}">Acheter</button><button data-tab="sell" class="${this.tab === 'sell' ? 'on' : ''}">Vendre</button></div>
      <div style="max-height:60vh;overflow:auto"><table>${rows.join('') || '<tr><td class="muted">Rien à vendre.</td></tr>'}</table></div>
      <div class="status" id="status"></div>
      <button class="secondary" id="back">Retour au menu</button>
    </div></div>`);
    if (msg) { $('#status').className = 'status ok'; $('#status').textContent = msg; }
    $('#back').onclick = () => switchTo('Menu');
    for (const b of document.querySelectorAll<HTMLElement>('[data-tab]')) b.onclick = () => { this.tab = b.dataset.tab as 'buy' | 'sell'; this.draw(); };
    const qty = (key: string) => Number(document.querySelector<HTMLInputElement>(`[data-q="${key}"]`)?.value) || 1;
    const refresh = async () => { this.view = await api('GET', '/inventory'); };
    for (const b of document.querySelectorAll<HTMLButtonElement>('[data-buy]'))
      b.onclick = () => run(b, $('#status'), async () => {
        await api('POST', '/shop/buy', { itemId: b.dataset.buy, qty: qty(b.dataset.buy!) });
        await refresh();
        this.draw('Achat effectué');
      });
    for (const b of document.querySelectorAll<HTMLButtonElement>('[data-sell]'))
      b.onclick = () => run(b, $('#status'), async () => {
        await api('POST', '/shop/sell', { slot: Number(b.dataset.sell), qty: qty('s' + b.dataset.sell) });
        await refresh();
        this.draw('Vente effectuée');
      });
  }
}
