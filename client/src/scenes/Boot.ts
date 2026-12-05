import Phaser from 'phaser';
import { api } from '../net/api';
import { state, type Item } from '../state';
import { loadLicensed, makePlaceholders } from '../textures';
import { render } from '../ui';
import { connectSocket, switchTo } from '../main';

export class Boot extends Phaser.Scene {
  constructor() { super('Boot'); }

  async create() {
    render('<div class="center"><div class="panel">Chargement…</div></div>');
    await loadLicensed(this);
    makePlaceholders(this);
    try {
      const [config, catalog] = await Promise.all([api('GET', '/config'), api<Item[]>('GET', '/catalog')]);
      state.config = config;
      state.catalog = new Map(catalog.map((i) => [i._id, i]));
    } catch {
      render('<div class="center"><div class="panel err">Serveur injoignable. Rechargez la page dans un instant.</div></div>');
      return;
    }
    if (!state.token) return switchTo('Login');
    try {
      state.me = await api('GET', '/me');
      connectSocket();
      switchTo(state.me!.introSeen ? 'Menu' : 'Intro');
    } catch {
      switchTo('Login');
    }
  }
}
