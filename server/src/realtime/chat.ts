import { ObjectId } from 'mongodb';
import type { Server, Socket } from 'socket.io';
import { z } from 'zod';
import { col } from '../db/mongo';
import { AppError } from '../errors';
import * as group from '../services/group';
import { allowChat } from '../services/rateLimit';
import { on, sessionOf } from './index';

export function registerChat(io: Server, socket: Socket) {
  const s = sessionOf(socket);
  on(socket, 'chat:send', z.object({ text: z.string().trim().min(1).max(200, '200 caractères maximum') }), async ({ text }) => {
    if (!(await allowChat(s.playerId))) throw new AppError('RATE_LIMITED', 'Trop de messages, patientez');
    const code = await group.groupOf(s.playerId);
    if (!code) throw new AppError('NOT_IN_GROUP', "Vous n'êtes dans aucun groupe");
    const g = await group.state(code);
    const msg = { groupCode: code, gameId: g?.gameId ? new ObjectId(g.gameId) : null, playerId: new ObjectId(s.playerId), pseudo: s.pseudo, text, sentAt: new Date() };
    await col.chatMessages().insertOne(msg);
    io.to(`group:${code}`).emit('chat:message', { pid: s.playerId, pseudo: s.pseudo, text, sentAt: msg.sentAt });
  });

  // 50 derniers messages du groupe (affichés à l'entrée dans le salon).
  on(socket, 'chat:history', null, async () => {
    const code = await group.groupOf(s.playerId);
    if (!code) return;
    const list = await col.chatMessages().find({ groupCode: code }).sort({ sentAt: -1 }).limit(50).toArray();
    socket.emit('chat:history', list.reverse().map((m) => ({ pid: m.playerId.toHexString(), pseudo: m.pseudo, text: m.text, sentAt: m.sentAt })));
  });
}
