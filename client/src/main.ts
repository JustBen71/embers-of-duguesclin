// Phase 0 : page de contrôle. Le jeu Phaser arrive en phase 2.
const app = document.getElementById('app')!;
app.innerHTML = '<h1>Embers of Duguesclin</h1><p id="health">Vérification du serveur…</p>';
fetch('/api/health')
  .then((r) => r.json())
  .then((h) => (document.getElementById('health')!.textContent = JSON.stringify(h)))
  .catch(() => (document.getElementById('health')!.textContent = 'Serveur injoignable'));
