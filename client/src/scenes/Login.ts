import Phaser from 'phaser';
import { api } from '../net/api';
import { setToken, state } from '../state';
import { $, render, run } from '../ui';
import { connectSocket, switchTo } from '../main';
import { backdrop } from './common';

const PSEUDO = /^[A-Za-z0-9_-]{3,16}$/;

export class Login extends Phaser.Scene {
  constructor() { super('Login'); }

  create() {
    backdrop(this);
    render(`<div class="center"><form class="panel" style="width:360px" id="f">
      <h1>Embers of Duguesclin</h1>
      <p class="muted">Rallumez la flamme du royaume, seul ou à quatre.</p>
      <label for="pseudo">Pseudo</label><input id="pseudo" autocomplete="username" maxlength="16" required style="width:100%">
      <label for="pwd">Mot de passe</label><input id="pwd" type="password" autocomplete="current-password" maxlength="72" required style="width:100%">
      <div class="row" style="margin-top:14px"><button id="login" type="submit">Se connecter</button><button id="register" type="button" class="secondary">Créer un compte</button></div>
      <div class="status" id="status" role="status"></div>
    </form></div>`);
    const status = $('#status');
    const check = () => {
      const pseudo = $<HTMLInputElement>('#pseudo').value.trim();
      const password = $<HTMLInputElement>('#pwd').value;
      if (!PSEUDO.test(pseudo)) { status.className = 'status err'; status.textContent = 'Pseudo : 3 à 16 caractères (lettres, chiffres, _ ou -)'; return null; }
      if (password.length < 8) { status.className = 'status err'; status.textContent = 'Mot de passe : 8 caractères minimum'; return null; }
      return { pseudo, password };
    };
    const login = async (creds: { pseudo: string; password: string }) => {
      const r = await api('POST', '/auth/login', creds);
      setToken(r.token);
      state.me = r.player;
      connectSocket();
      // Avec une partie en cours (reconnect), le serveur renverra game:start dès la connexion du socket.
      if (!r.reconnect) switchTo(state.me!.introSeen ? 'Menu' : 'Intro');
    };
    $('#f').onsubmit = (e) => {
      e.preventDefault();
      const c = check();
      if (c) run($<HTMLButtonElement>('#login'), status, () => login(c), 'Connecté');
    };
    $('#register').onclick = () => {
      const c = check();
      if (c) run($<HTMLButtonElement>('#register'), status, async () => { await api('POST', '/auth/register', c); await login(c); }, 'Compte créé');
    };
    $<HTMLInputElement>('#pseudo').focus();
  }
}
