import { ApiError } from './net/api';
import { state, RARITY_NAMES, type Item } from './state';

/** Couche HTML au-dessus du canvas Phaser pour les menus (formulaires, listes, boutons). */
export const root = document.getElementById('ui')!;

export function render(html: string) {
  root.innerHTML = html;
  return root;
}
export const clear = () => { root.innerHTML = ''; };
export const $ = <T extends HTMLElement = HTMLElement>(sel: string) => root.querySelector(sel) as T;
export const $$ = <T extends HTMLElement = HTMLElement>(sel: string) => [...root.querySelectorAll(sel)] as T[];

export const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

let toastTimer = 0;
export function toast(msg: string, kind: 'err' | 'info' = 'err') {
  document.querySelector('.toast')?.remove();
  const el = document.createElement('div');
  el.className = `toast ${kind}`;
  el.textContent = msg;
  document.body.appendChild(el);
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => el.remove(), 3500);
}

/**
 * Trois états pour tout appel serveur : attente (bouton désactivé + message), succès, erreur lisible.
 */
export async function run<T>(btn: HTMLButtonElement | null, status: HTMLElement | null, fn: () => Promise<T>, okMsg?: string): Promise<T | undefined> {
  if (btn) btn.disabled = true;
  if (status) { status.className = 'status muted'; status.textContent = 'Patientez…'; }
  try {
    const r = await fn();
    if (status) { status.className = 'status ok'; status.textContent = okMsg ?? ''; }
    return r;
  } catch (e) {
    const msg = e instanceof ApiError ? e.message : 'Erreur inattendue';
    if (status) { status.className = 'status err'; status.textContent = msg; } else toast(msg);
  } finally {
    if (btn) btn.disabled = false;
  }
}

export function itemLabel(it: Item) {
  const b = it.bonus;
  const parts = [b.att && `att +${b.att}`, b.def && `déf +${b.def}`, b.hp && `PV +${b.hp}`].filter(Boolean);
  if (it.effect?.kind === 'heal') parts.push(`+${it.effect.pct * 100} % PV`);
  if (it.effect?.kind === 'strength') parts.push(`att +${it.effect.pct * 100} % ${it.effect.durationSec} s`);
  return parts.join(', ');
}

export const itemName = (id: string) => state.catalog.get(id)?.name ?? state.config?.loot.runItems.find((i: any) => i.id === id)?.name ?? id;
export const rarityTag = (r: string) => `<span class="r-${r}">${RARITY_NAMES[r] ?? r}</span>`;

/** Court nom affiché dans une case d'inventaire. */
export const shortName = (it: Item) => it.name.replace(/^(Épée|Bâton|Arc|Robe|Armure|Cuir|Manteau|Potion|Élixir) (de |d'|du |des )?/, '').slice(0, 14);
