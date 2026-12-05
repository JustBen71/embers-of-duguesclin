import { ObjectId } from 'mongodb';
import type { Server, Socket } from 'socket.io';
import { z } from 'zod';
import { col } from '../db/mongo';
import { keys } from '../db/keys';
import { redis } from '../db/redis';
import { AppError } from '../errors';
import * as group from '../services/group';
import { on, sessionOf } from './index';
import { hostOp, startGame } from './play';

const publicState = (s: NonNullable<Awaited<ReturnType<typeof group.state>>>) => ({
  code: s.code, leaderId: s.leaderId, state: s.state,
  members: s.members.map((m) => ({ pid: m.pid, pseudo: m.pseudo, level: m.level, class: m.class, ready: m.ready })),
});

export async function broadcast(io: Server, code: string) {
  const s = await group.state(code);
  if (s) io.to(`group:${code}`).emit('lobby:state', publicState(s));
}

/** À la (re)connexion : rattache le socket à son groupe et lui envoie l'état. */
export async function sendLobbyState(io: Server, socket: Socket, pid: string) {
  const code = await group.groupOf(pid);
  const s = code ? await group.state(code) : null;
  if (!s || !s.members.some((m) => m.pid === pid)) return;
  socket.join(`group:${s.code}`);
  socket.emit('lobby:state', publicState(s));
}

/** Coupure dans le salon : si le joueur ne revient pas sous 5 s, il quitte le groupe. */
export async function onLobbyDisconnect(io: Server, pid: string) {
  const code = await group.groupOf(pid);
  if (!code) return;
  setTimeout(async () => {
    if (await redis().exists(keys.presence(pid))) return;
    const s = await group.state(code);
    if (s?.state !== 'lobby') return;
    await group.leave(code, pid);
    await broadcast(io, code);
  }, 5000).unref();
}

async function memberInfo(pid: string) {
  const p = await col.players().findOne({ _id: new ObjectId(pid) }, { projection: { pseudo: 1, level: 1 } });
  if (!p) throw new AppError('PLAYER_UNKNOWN', 'Compte introuvable');
  return { pseudo: p.pseudo, level: p.level };
}

async function leaveCurrent(io: Server, socket: Socket, pid: string) {
  const code = await group.groupOf(pid);
  if (!code) return;
  const s = await group.state(code);
  if (s?.state === 'in_game' && s.gameId) await hostOp(io, s.gameId, 'leave', pid);
  socket.leave(`group:${code}`);
  await group.leave(code, pid);
  await broadcast(io, code);
}

const classSchema = z.object({ class: z.enum(['warrior', 'mage', 'archer']) });

export function registerLobby(io: Server, socket: Socket) {
  const pid = sessionOf(socket).playerId;
  const myGroup = async () => {
    const code = await group.groupOf(pid);
    if (!code) throw new AppError('NOT_IN_GROUP', "Vous n'êtes dans aucun groupe");
    return code;
  };

  on(socket, 'lobby:create', null, async () => {
    await leaveCurrent(io, socket, pid);
    const code = await group.create(pid, await memberInfo(pid));
    socket.join(`group:${code}`);
    await broadcast(io, code);
  });

  on(socket, 'lobby:join', z.object({ code: z.string().trim().toUpperCase().regex(/^[A-HJ-NP-Z2-9]{6}$/, 'Code invalide') }), async ({ code }) => {
    if ((await group.groupOf(pid)) !== code) await leaveCurrent(io, socket, pid);
    await group.join(code, pid, await memberInfo(pid));
    socket.join(`group:${code}`);
    await broadcast(io, code);
  });

  on(socket, 'lobby:leave', null, () => leaveCurrent(io, socket, pid));

  on(socket, 'lobby:class', classSchema, async (d) => {
    const code = await myGroup();
    await group.updateMember(code, pid, { class: d.class });
    await broadcast(io, code);
  });

  on(socket, 'lobby:ready', z.object({ ready: z.boolean() }), async ({ ready }) => {
    const code = await myGroup();
    await group.updateMember(code, pid, { ready });
    await broadcast(io, code);
  });

  on(socket, 'lobby:start', null, async () => {
    const code = await myGroup();
    const s = await group.state(code);
    if (!s) throw new AppError('CODE_UNKNOWN', 'Groupe expiré');
    if (s.leaderId !== pid) throw new AppError('NOT_LEADER', 'Seul le chef peut lancer la partie');
    if (s.state !== 'lobby') throw new AppError('GROUP_IN_GAME', 'Partie déjà lancée');
    if (!s.members.every((m) => m.ready)) throw new AppError('NOT_READY', 'Tous les joueurs doivent être prêts');
    await startGame(io, s);
  });
}
