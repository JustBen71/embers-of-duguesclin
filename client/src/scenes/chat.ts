import Phaser from 'phaser';
import { emit } from '../net/socket';
import { state } from '../state';
import { esc } from '../ui';

/**
 * Chat de groupe repliable. Entrée ouvre / envoie ; Échap referme.
 * Pendant la saisie, `typing()` renvoie vrai pour bloquer les touches de déplacement.
 */
export function mountChat(scene: Phaser.Scene, startOpen: boolean) {
  const el = document.createElement('div');
  el.className = `chat panel ${startOpen ? '' : 'closed'}`;
  el.style.padding = '8px';
  el.innerHTML = `<div class="msgs" id="chat-msgs"></div><input id="chat-in" maxlength="200" placeholder="Message (Entrée)…" autocomplete="off">
    <div class="muted" style="font-size:12px" id="chat-hint">Chat : Entrée</div>`;
  document.body.appendChild(el); // hors de #ui : survit aux re-rendus des menus
  const msgs = el.querySelector('#chat-msgs') as HTMLElement;
  const input = el.querySelector('#chat-in') as HTMLInputElement;
  const draw = () => {
    msgs.innerHTML = state.chat.map((m) => `<div><b>${esc(m.pseudo)}</b> : ${esc(m.text)}</div>`).join('');
    msgs.scrollTop = msgs.scrollHeight;
  };
  draw();
  emit('chat:history');
  window.addEventListener('chat', draw);
  const open = () => { el.classList.remove('closed'); input.focus(); };
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== 'Enter' || document.activeElement === input) return;
    e.preventDefault();
    open();
  };
  window.addEventListener('keydown', onKey);
  const destroy = () => { window.removeEventListener('keydown', onKey); window.removeEventListener('chat', draw); el.remove(); };
  scene.events.once('shutdown', destroy);
  input.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Escape') { input.blur(); if (!startOpen) el.classList.add('closed'); }
    if (e.key !== 'Enter') return;
    const text = input.value.trim();
    if (text) emit('chat:send', { text });
    input.value = '';
    if (!startOpen) { input.blur(); el.classList.add('closed'); }
  });
  return { typing: () => document.activeElement === input, destroy };
}
