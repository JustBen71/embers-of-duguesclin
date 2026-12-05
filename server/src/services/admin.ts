import { ObjectId } from 'mongodb';
import { z } from 'zod';
import { col } from '../db/mongo';
import { channels } from '../db/keys';
import { redis } from '../db/redis';
import { AppError } from '../errors';
import { revokePlayer } from './auth';
import { reloadBalance } from './config';

export const balanceSchema = z.object({
  multiplicateurDegats: z.number().min(0.1).max(10),
  multiplicateurXP: z.number().min(0).max(10),
  multiplicateurButinRare: z.number().min(0).max(10),
  multiplicateurPVEnnemis: z.number().min(0.1).max(10),
  pvEnnemisParJoueurSupp: z.number().min(0).max(5),
  soinEntreSalles: z.number().min(0).max(1),
}).partial();

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function searchPlayers(pseudo: string) {
  return col.players()
    .find({ pseudoLower: { $regex: `^${escape(pseudo.toLowerCase())}` } }, { projection: { pseudo: 1, level: 1, gold: 1, status: 1, suspension: 1, role: 1, lastLoginAt: 1 } })
    .limit(20)
    .toArray();
}

export async function setSuspended(adminId: string, targetId: string, suspend: boolean, reason: string) {
  const _id = new ObjectId(targetId);
  const before = await col.players().findOne({ _id }, { projection: { status: 1, suspension: 1, role: 1 } });
  if (!before) throw new AppError('PLAYER_UNKNOWN', 'Joueur inconnu', 404);
  if (before.role === 'admin') throw new AppError('FORBIDDEN', 'Impossible de suspendre un administrateur', 403);
  const after = suspend
    ? { status: 'suspended' as const, suspension: { at: new Date(), by: new ObjectId(adminId), reason } }
    : { status: 'active' as const, suspension: null };
  await col.players().updateOne({ _id }, { $set: after });
  await col.adminActions().insertOne({ adminId: new ObjectId(adminId), action: suspend ? 'suspend' : 'unsuspend', targetId: _id, before, after, at: new Date() });
  if (suspend) await revokePlayer(targetId, 'suspended'); // socket coupé en < 1 s
  return after;
}

export async function setBalance(adminId: string, patch: z.infer<typeof balanceSchema>) {
  const before = await reloadBalance();
  const after = { ...before, ...patch };
  await col.gameConfig().updateOne(
    { _id: 'balance' },
    { $set: { data: after, updatedAt: new Date(), updatedBy: new ObjectId(adminId) }, $inc: { version: 1 } },
    { upsert: true },
  );
  await col.adminActions().insertOne({ adminId: new ObjectId(adminId), action: 'setParam', targetId: 'balance', before, after, at: new Date() });
  await redis().publish(channels.configReload, '1'); // toutes les instances rechargent tout de suite
  return after;
}
