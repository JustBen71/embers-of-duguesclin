import { Server as HttpServer } from 'node:http';
import { Server, Socket } from 'socket.io';
import { createAdapter } from '@socket.io/redis-adapter';
import { ZodError, ZodType } from 'zod';
import { env } from '../config/env';
import { channels, keys, TTL } from '../db/keys';
import { duplicate, redis } from '../db/redis';
import { AppError } from '../errors';
import { log } from '../log';
import { Session, verifyToken } from '../services/auth';
import { registerChat } from './chat';
import { registerLobby, onLobbyDisconnect, sendLobbyState } from './lobby';
import { registerPlay, onPlayConnect, onPlayDisconnect, setupHost } from './play';

/** Enregistre un handler validé par zod ; les erreurs partent en événement `error`. */
export function on<T>(socket: Socket, event: string, schema: ZodType<T> | null, fn: (data: T) => Promise<unknown> | unknown) {
  socket.on(event, async (raw: unknown) => {
    try {
      await fn(schema ? schema.parse(raw ?? {}) : (undefined as T));
    } catch (e) {
      if (e instanceof AppError) socket.emit('error', { code: e.code, message: e.message });
      else if (e instanceof ZodError) socket.emit('error', { code: 'INVALID_INPUT', message: e.issues[0]?.message ?? 'Entrée invalide' });
      else {
        log.error({ err: e, event }, 'erreur socket');
        socket.emit('error', { code: 'INTERNAL', message: 'Erreur interne' });
      }
    }
  });
}

export const sessionOf = (socket: Socket) => socket.data.session as Session;

export async function createRealtime(http: HttpServer) {
  const io = new Server(http, { serveClient: false });
  io.adapter(createAdapter(duplicate(), duplicate()));
  setupHost(io);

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

  io.on('connection', async (socket) => {
    const s = sessionOf(socket);
    const pid = s.playerId;
    const presenceValue = `${env.INSTANCE_ID}:${socket.id}`;
    socket.join(`player:${pid}`);

    const beat = () => redis().multi().set(keys.presence(pid), presenceValue, 'EX', TTL.presence).zadd(keys.presenceOnline, Date.now(), pid).exec();
    beat();
    const timer = setInterval(async () => {
      // Session disparue (expirée, ou message de révocation manqué) : on coupe.
      if (!(await redis().exists(keys.session(s.sid)))) {
        socket.emit('session:revoked', { reason: 'expired' });
        return socket.disconnect(true);
      }
      beat();
    }, TTL.presenceRefresh * 1000);

    registerLobby(io, socket);
    registerPlay(io, socket);
    registerChat(io, socket);

    socket.on('disconnect', async () => {
      clearInterval(timer);
      try {
        if ((await redis().get(keys.presence(pid))) === presenceValue)
          await redis().multi().del(keys.presence(pid)).zrem(keys.presenceOnline, pid).exec();
        await onPlayDisconnect(io, pid);
        await onLobbyDisconnect(io, pid);
      } catch (e) {
        log.error({ err: e }, 'déconnexion');
      }
    });

    try {
      await sendLobbyState(io, socket, pid);
      await onPlayConnect(io, socket, pid);
    } catch (e) {
      log.error({ err: e }, 'connexion');
    }
  });

  setInterval(() => redis().zremrangebyscore(keys.presenceOnline, '-inf', Date.now() - TTL.presence * 1000).catch(() => {}), 10_000).unref();
  return io;
}
