import Phaser from 'phaser';
import { api } from '../net/api';
import { CLASS_NAMES, state } from '../state';
import { $, esc, itemLabel, itemName, rarityTag, render, run, shortName } from '../ui';
import { switchTo } from '../main';
import { backdrop } from './common';

export interface InvView {
  inventory: { slot: number; itemId: string; qty: number }[];
  equipment: Record<string, { weapon: string | null; armor: string | null }>;
  stats: Record<string, { hp: number; att: number; def: number }>;
  gold: number; level: number;
}

/** Grille de 30 emplacements + équipement + statistiques (aussi utilisée en lecture seule pendant le combat). */
export function inventoryHtml(v: InvView, cls: string, selected: number | null, readOnly: boolean) {
  const bySlot = new Map(v.inventory.map((e) => [e.slot, e]));
  const cells = Array.from({ length: 30 }, (_, slot) => {
    const e = bySlot.get(slot);
    const it = e && state.catalog.get(e.itemId);
    return `<div class="slot ${it ? 'b-' + it.rarity : ''} ${selected === slot ? 'sel' : ''}" data-slot="${slot}" title="${it ? esc(it.name) : ''}">
      ${it ? `<span class="r-${it.rarity}">${esc(shortName(it))}</span>${e!.qty > 1 ? `<span class="q">${e!.qty}</span>` : ''}` : ''}</div>`;
  }).join('');
  const eq = v.equipment[cls];
  const st = v.stats[cls];
  const eqRow = (kind: 'weapon' | 'armor', label: string) => {
    const id = eq[kind];
    const it = id ? state.catalog.get(id) : null;
    return `<div class="row" style="justify-content:space-between"><span>${label} : ${it ? `<b class="r-${it.rarity}">${esc(it.name)}</b> <span class="muted">(${itemLabel(it)})</span>` : '<span class="muted">aucun</span>'}</span>
      ${it && !readOnly ? `<button class="secondary" data-unequip="${kind}">Retirer</button>` : ''}</div>`;
  };
  const sel = selected !== null ? bySlot.get(selected) : undefined;
  const selIt = sel && state.catalog.get(sel.itemId);
  const canEquip = selIt && selIt.type !== 'consumable' && selIt.class === cls;
  return `
    <div class="tabs">${Object.keys(CLASS_NAMES).map((c) => `<button data-cls="${c}" class="${c === cls ? 'on' : ''}">${CLASS_NAMES[c]}</button>`).join('')}</div>
    <div class="row" style="align-items:flex-start;gap:20px">
      <div class="grid">${cells}</div>
      <div class="col" style="min-width:260px;max-width:340px">
        <h2>${CLASS_NAMES[cls]} · niveau ${v.level}</h2>
        <div>PV <b>${st.hp}</b> · Attaque <b>${st.att}</b> · Défense <b>${st.def}</b></div>
        ${eqRow('weapon', 'Arme')}${eqRow('armor', 'Armure')}
        <hr style="border-color:#3a2a20;width:100%">
        ${selIt ? `<div><b class="r-${selIt.rarity}">${esc(selIt.name)}</b> ${rarityTag(selIt.rarity)}<br><span class="muted">${selIt.class ? CLASS_NAMES[selIt.class] + ' · ' : ''}${itemLabel(selIt)} · valeur ${selIt.value}</span></div>
          ${readOnly ? '' : `<div class="row">${canEquip ? '<button id="equip">Équiper</button>' : ''}
            <input id="qty" type="number" min="1" max="${sel!.qty}" value="${sel!.qty}" style="width:64px" ${sel!.qty > 1 ? '' : 'hidden'}>
            <button class="danger" id="discard">Jeter</button></div>`}`
          : '<span class="muted">Sélectionnez un objet.</span>'}
        <div class="status" id="status"></div>
      </div>
    </div>`;
}

export class Inventory extends Phaser.Scene {
  private view!: InvView;
  private cls = 'warrior';
  private selected: number | null = null;

  constructor() { super('Inventory'); }

  async create() {
    backdrop(this);
    render('<div class="center"><div class="panel">Chargement de l’inventaire…</div></div>');
    try { this.view = await api('GET', '/inventory'); } catch (e: any) { render(`<div class="center"><div class="panel err">${esc(e.message)} <button id="back">Retour</button></div></div>`); $('#back').onclick = () => switchTo('Menu'); return; }
    this.draw();
  }

  private draw(msg?: string) {
    render(`<div class="center"><div class="panel">
      <div class="row" style="justify-content:space-between"><h1>Inventaire</h1><span style="color:var(--legendary)">${this.view.gold} or</span></div>
      <div id="inv">${inventoryHtml(this.view, this.cls, this.selected, false)}</div>
      <div class="row" style="margin-top:12px"><button class="secondary" id="back">Retour au menu</button></div>
    </div></div>`);
    if (msg) { $('#status').className = 'status ok'; $('#status').textContent = msg; }
    $('#back').onclick = () => switchTo('Menu');
    for (const b of document.querySelectorAll<HTMLElement>('[data-cls]')) b.onclick = () => { this.cls = b.dataset.cls!; this.selected = null; this.draw(); };
    for (const s of document.querySelectorAll<HTMLElement>('[data-slot]')) s.onclick = () => { this.selected = Number(s.dataset.slot); this.draw(); };
    const act = (btn: HTMLButtonElement, path: string, body: object, ok: string) =>
      run(btn, $('#status'), async () => { this.view = await api('POST', path, body); this.selected = null; this.draw(ok); });
    $<HTMLButtonElement>('#equip')?.addEventListener('click', (e) => act(e.target as HTMLButtonElement, '/inventory/equip', { class: this.cls, slot: this.selected }, 'Équipé'));
    $<HTMLButtonElement>('#discard')?.addEventListener('click', (e) => {
      const qty = Number($<HTMLInputElement>('#qty').value) || 1;
      const id = this.view.inventory.find((x) => x.slot === this.selected)?.itemId;
      if (id && confirm(`Jeter ${qty} × ${itemName(id)} ?`)) act(e.target as HTMLButtonElement, '/inventory/discard', { slot: this.selected, qty }, 'Objet jeté');
    });
    for (const b of document.querySelectorAll<HTMLButtonElement>('[data-unequip]'))
      b.onclick = () => act(b, '/inventory/unequip', { class: this.cls, kind: b.dataset.unequip }, 'Retiré');
  }
}
