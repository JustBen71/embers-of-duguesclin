import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { randomUUID } from 'node:crypto';
import { MongoServerError, ObjectId } from 'mongodb';
import { z } from 'zod';
import { env } from '../config/env';
import { col, PlayerDoc } from '../db/mongo';
import { channels, keys, TTL } from '../db/keys';
import { redis } from '../db/redis';
import { AppError } from '../errors';

export const credentials = z.object({
  pseudo: z.string().regex(/^[A-Za-z0-9_-]{3,16}$/, '3 à 16 caractères : lettres, chiffres, _ ou -'),
  password: z.string().min(8, '8 caractères minimum').max(72),
});

export interface Session { sid: string; playerId: string; pseudo: string; role: 'player' | 'admin' }

/** Projection par défaut : jamais le hash du mot de passe. */
export const publicProjection = { passwordHash: 0 } as const;

export function newPlayer(pseudo: string, passwordHash: string, role: PlayerDoc['role'] = 'player'): PlayerDoc {
  const noEquip = { weapon: null, armor: null };
  return {
    _id: new ObjectId(), pseudo, pseudoLower: pseudo.toLowerCase(), passwordHash, role,
    status: 'active', suspension: null, introSeen: false,
    level: 1, xp: 0, gold: 0, inventory: [],
    equipment: { warrior: { ...noEquip }, mage: { ...noEquip }, archer: { ...noEquip } },
    bestScore: { value: 0, at: null, gameId: null },
    stats: { gamesPlayed: 0, victories: 0 },
    version: 0, createdAt: new Date(), lastLoginAt: null,
  };
}

export async function register(input: unknown, role: PlayerDoc['role'] = 'player') {
  const { pseudo, password } = credentials.parse(input);
  const doc = newPlayer(pseudo, await bcrypt.hash(password, 10), role);
  try {
    await col.players().insertOne(doc);
  } catch (e) {
    if (e instanceof MongoServerError && e.code === 11000) throw new AppError('PSEUDO_TAKEN', 'Pseudo déjà utilisé', 409);
    throw e;
  }
  const { passwordHash, ...player } = doc;
  return player;
}

export async function login(input: unknown) {
  const { pseudo, password } = credentials.parse(input);
  const p = await col.players().findOne({ pseudoLower: pseudo.toLowerCase() });
  if (!p || !(await bcrypt.compare(password, p.passwordHash))) throw new AppError('BAD_CREDENTIALS', 'Pseudo ou mot de passe incorrect', 401);
  if (p.status === 'suspended') throw new AppError('ACCOUNT_SUSPENDED', 'Compte suspendu', 403);

  const pid = p._id.toHexString();
  const r = redis();
  const ok = await r.set(keys.presence(pid), `${env.INSTANCE_ID}:login`, 'EX', TTL.presence, 'NX');
  if (!ok) throw new AppError('ALREADY_CONNECTED', 'Ce compte est déjà connecté', 409);

  const sid = randomUUID();
  const old = await r.get(keys.playerSession(pid));
  const m = r.multi();
  if (old) m.del(keys.session(old)); // une seule session active par compte
  await m
    .hset(keys.session(sid), { playerId: pid, pseudo: p.pseudo, role: p.role, instanceId: env.INSTANCE_ID, createdAt: Date.now() })
    .expire(keys.session(sid), TTL.session)
    .set(keys.playerSession(pid), sid, 'EX', TTL.session)
    .zadd(keys.presenceOnline, Date.now(), pid)
    .exec();
  await col.players().updateOne({ _id: p._id }, { $set: { lastLoginAt: new Date() } });

  const token = jwt.sign({ sub: pid, sid }, env.JWT_SECRET, { expiresIn: '24h' });
  const reconnect = await r.hgetall(keys.reconnect(pid));
  const { passwordHash, ...player } = p;
  return { token, player, ...(reconnect.gameId ? { reconnect } : {}) };
}

/** JWT valide ET session encore présente dans Redis (révocation immédiate). */
export async function verifyToken(token: string | undefined): Promise<Session> {
  let claims: { sub: string; sid: string };
  try {
    claims = jwt.verify(token ?? '', env.JWT_SECRET) as typeof claims;
  } catch {
    throw new AppError('UNAUTHORIZED', 'Jeton invalide', 401);
  }
  const s = await redis().hgetall(keys.session(claims.sid));
  if (s.playerId !== claims.sub) throw new AppError('UNAUTHORIZED', 'Session expirée ou révoquée', 401);
  return { sid: claims.sid, playerId: s.playerId, pseudo: s.pseudo, role: s.role as Session['role'] };
}

export async function logout(s: Session) {
  await redis().del(keys.session(s.sid), keys.playerSession(s.playerId), keys.presence(s.playerId));
  await redis().zrem(keys.presenceOnline, s.playerId);
}

/**
 * Révoque la session active d'un joueur (suspension, suppression de compte) :
 * DEL de la session puis publication pour que l'instance qui tient le socket le coupe (< 1 s, EF-19).
 */
export async function revokePlayer(pid: string, reason: string) {
  const r = redis();
  const sid = await r.get(keys.playerSession(pid));
  await r.del(keys.playerSession(pid), keys.presence(pid), ...(sid ? [keys.session(sid)] : []));
  await r.zrem(keys.presenceOnline, pid);
  await r.publish(channels.sessionRevoked, JSON.stringify({ pid, sid, reason }));
}
