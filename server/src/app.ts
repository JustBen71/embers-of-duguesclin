import express from 'express';
import path from 'node:path';
import { createServer } from 'node:http';
import { apiRouter } from './http/routes';
import { createRealtime } from './realtime';

/** Express + Socket.IO sur un même serveur HTTP (bases déjà connectées). */
export async function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.use('/api', apiRouter());
  app.get(['/admin', '/admin/'], (_req, res) => res.sendFile(path.join(process.cwd(), 'src/admin/page.html')));
  const http = createServer(app);
  const io = await createRealtime(http);
  return { app, http, io };
}
