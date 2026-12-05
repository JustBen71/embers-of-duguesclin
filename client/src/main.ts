import Phaser from 'phaser';
import { connect, disconnect, on } from './net/socket';
import { setToken, state } from './state';
import { toast } from './ui';
import { Boot } from './scenes/Boot';
import { Login } from './scenes/Login';
import { Intro } from './scenes/Intro';
import { Menu } from './scenes/Menu';
import { Inventory } from './scenes/Inventory';
import { Shop } from './scenes/Shop';
import { Leaderboard } from './scenes/Leaderboard';
import { Lobby } from './scenes/Lobby';
import { Game } from './scenes/Game';
import { Upgrade } from './scenes/Upgrade';
import { Results } from './scenes/Results';
import { Ending } from './scenes/Ending';

export const game = new Phaser.Game({
  type: Phaser.AUTO,
  parent: 'game',
  backgroundColor: '#120d0a',
  scale: { mode: Phaser.Scale.RESIZE, width: window.innerWidth, height: window.innerHeight },
  fps: { target: 60 },
  scene: [Boot, Login, Intro, Menu, Inventory, Shop, Leaderboard, Lobby, Game, Upgrade, Results, Ending],
});

/** Arrête toutes les scènes actives puis démarre la scène demandée. */
export function switchTo(key: string, data?: object) {
  for (const s of game.scene.getScenes(true)) s.scene.stop();
  game.scene.start(key, data);
}

export function connectSocket() {
  const s = connect(state.token!);
  s.on('connect', () => window.dispatchEvent(new Event('net:up')));
  s.on('disconnect', (reason) => { if (reason !== 'io client disconnect') window.dispatchEvent(new Event('net:down')); });
  s.on('connect_error', (e) => { if (/Jeton|Session/.test(e.message)) logoutLocal('Session expirée, reconnectez-vous'); });
}

export function logoutLocal(msg?: string) {
  disconnect();
  setToken(null);
  state.me = null;
  state.lobby = null;
  state.chat = [];
  switchTo('Login');
  if (msg) toast(msg);
}

// Événements valables dans toutes les scènes.
on('lobby:state', (s) => { state.lobby = s; window.dispatchEvent(new Event('lobby')); });
on('game:start', (d) => { state.gameStart = d; switchTo('Game'); });
on('session:revoked', ({ reason }) =>
  logoutLocal(reason === 'suspended' ? 'Votre compte a été suspendu' : reason === 'account_deleted' ? 'Compte supprimé' : 'Session terminée'));
on('error', (e) => toast(e.message ?? 'Erreur'));
const pushChat = () => window.dispatchEvent(new Event('chat'));
on('chat:message', (m) => { state.chat.push(m); if (state.chat.length > 100) state.chat.shift(); pushChat(); });
on('chat:history', (list) => { state.chat = list; pushChat(); });
window.addEventListener('auth:lost', (e) => logoutLocal((e as CustomEvent).detail ?? 'Session expirée'));
