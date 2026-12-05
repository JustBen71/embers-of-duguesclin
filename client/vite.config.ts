import { defineConfig } from 'vite';
// En développement, relaie l'API et Socket.IO vers le serveur local.
export default defineConfig({
  server: { proxy: { '/api': 'http://localhost:3000', '/admin': 'http://localhost:3000', '/socket.io': { target: 'ws://localhost:3000', ws: true } } },
  build: { chunkSizeWarningLimit: 2000 },
});
