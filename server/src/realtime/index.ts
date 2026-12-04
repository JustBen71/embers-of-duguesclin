import { Server as HttpServer } from 'node:http';
import { Server } from 'socket.io';
import { createAdapter } from '@socket.io/redis-adapter';
import { env } from '../config/env';
import { channels, keys, TTL } from '../db/keys';
import { duplicate, redis } from '../db/redis';
import { log } from '../log';
import { Session, verifyToken } from '../services/auth';

export async function createRealtime(http: HttpServer) {
  const io = new Server(http, { serveClient: false });
  io.adapter(createAdapter(duplicate(), duplicate()));

  // Handshake : JWT valide ET session présente dans Redis (ENF-10).
  io.use((socket, next) => {
    verifyToken(socket.handshake.auth?.token).then((s) => { socket.data.session = s; next(); }, (e) => next(e));
  });

  // Révocation (suspension, suppression) : l'instance qui tient le socket le coupe.
  const sub = duplicate();
  await sub.subscribe(channels.sessionRevoked);
  sub.on('message', async (_ch, msg) => {
    const { pid, reason } = JSON.parse(msg);
    for (const s of await io.in(`player:${pid}`).local.fetchSockets()) {
      s.emit('session:revoked', { reason });
      s.disconnect(true);
    }
  });

  io.on('connection', (socket) => {
    const s = socket.data.session as Session;
    const pid = s.playerId;
    const presenceValue = `${env.INSTANCE_ID}:${socket.id}`;
    socket.join(`player:${pid}`);

    const beat = () =>
      redis().multi()
        .set(keys.presence(pid), presenceValue, 'EX', TTL.presence)
        .zadd(keys.presenceOnline, Date.now(), pid)
        .exec();
    beat();
    const timer = setInterval(async () => {
      // La session a disparu (expirée / révoquée sur une instance qui a raté le message) : on coupe.
      if (!(await redis().exists(keys.session(s.sid)))) {
        socket.emit('session:revoked', { reason: 'expired' });
        return socket.disconnect(true);
      }
      beat();
    }, TTL.presenceRefresh * 1000);

    socket.on('disconnect', async () => {
      clearInterval(timer);
      // Ne supprime la présence que si c'est encore la nôtre.
      if ((await redis().get(keys.presence(pid))) === presenceValue) {
        await redis().multi().del(keys.presence(pid)).zrem(keys.presenceOnline, pid).exec();
      }
    });
    log.debug({ pid }, 'socket connecté');
  });

  // Nettoyage de presence:online (> 30 s sans signe de vie).
  setInterval(() => redis().zremrangebyscore(keys.presenceOnline, '-inf', Date.now() - TTL.presence * 1000).catch(() => {}), 10_000).unref();
  return io;
}
