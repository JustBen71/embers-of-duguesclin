import express from 'express';
import { createServer } from 'node:http';
import { apiRouter } from './http/routes';
import { createRealtime } from './realtime';

/** Express + Socket.IO sur un même serveur HTTP (bases déjà connectées). */
export async function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.use('/api', apiRouter());
  const http = createServer(app);
  const io = await createRealtime(http);
  return { app, http, io };
}
