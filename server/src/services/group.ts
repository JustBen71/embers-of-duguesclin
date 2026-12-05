import { randomInt } from 'node:crypto';
import type { ClassId } from '../db/mongo';
import { keys, TTL } from '../db/keys';
import { redis } from '../db/redis';
import { AppError } from '../errors';

export interface Member { pseudo: string; level: number; class: ClassId; ready: boolean; joinedAt: number }
export const MAX_MEMBERS = 4;
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // sans O ni I

export const newCode = () => Array.from({ length: 6 }, () => ALPHABET[randomInt(ALPHABET.length)]).join('');

/** Rejoint de façon atomique (pas de 5ᵉ membre même si deux joueurs entrent en même temps). */
const JOIN = `
if redis.call('EXISTS', KEYS[1]) == 0 then return 'CODE_UNKNOWN' end
if redis.call('HGET', KEYS[1], 'state') ~= 'lobby' then return 'GROUP_IN_GAME' end
if redis.call('HEXISTS', KEYS[2], ARGV[1]) == 0 then
  if redis.call('HLEN', KEYS[2]) >= tonumber(ARGV[4]) then return 'GROUP_FULL' end
  redis.call('HSET', KEYS[2], ARGV[1], ARGV[2])
end
redis.call('SET', KEYS[3], ARGV[5], 'EX', ARGV[3])
redis.call('EXPIRE', KEYS[1], ARGV[3])
redis.call('EXPIRE', KEYS[2], ARGV[3])
return 'OK'`;

export async function touch(code: string, ...pids: string[]) {
  const m = redis().multi().expire(keys.group(code), TTL.group).expire(keys.groupMembers(code), TTL.group);
  for (const pid of pids) m.expire(keys.playerGroup(pid), TTL.group);
  await m.exec();
}

export async function create(pid: string, member: Omit<Member, 'ready' | 'joinedAt' | 'class'> & { class?: ClassId }) {
  for (let i = 0; i < 10; i++) {
    const code = newCode();
    if (!(await redis().hsetnx(keys.group(code), 'leaderId', pid))) continue;
    await redis().multi()
      .hset(keys.group(code), { state: 'lobby', gameId: '', createdAt: Date.now() })
      .hset(keys.groupMembers(code), pid, JSON.stringify({ class: 'warrior', ...member, ready: false, joinedAt: Date.now() }))
      .set(keys.playerGroup(pid), code, 'EX', TTL.group)
      .exec();
    await touch(code);
    return code;
  }
  throw new AppError('CODE_EXHAUSTED', 'Impossible de générer un code', 500);
}

export async function join(code: string, pid: string, member: Omit<Member, 'ready' | 'joinedAt' | 'class'>) {
  const m: Member = { class: 'warrior', ...member, ready: false, joinedAt: Date.now() };
  const res = await redis().eval(JOIN, 3, keys.group(code), keys.groupMembers(code), keys.playerGroup(pid), pid, JSON.stringify(m), TTL.group, MAX_MEMBERS, code);
  if (res !== 'OK') throw new AppError(res as string, res === 'CODE_UNKNOWN' ? 'Code inconnu' : res === 'GROUP_FULL' ? 'Groupe complet' : 'Partie déjà lancée');
}

export async function state(code: string) {
  const [g, raw] = await Promise.all([redis().hgetall(keys.group(code)), redis().hgetall(keys.groupMembers(code))]);
  if (!g.leaderId) return null;
  const members = Object.entries(raw)
    .map(([pid, json]) => ({ pid, ...(JSON.parse(json) as Member) }))
    .sort((a, b) => a.joinedAt - b.joinedAt);
  return { code, leaderId: g.leaderId, state: g.state as 'lobby' | 'in_game', gameId: g.gameId || null, members };
}

export async function updateMember(code: string, pid: string, patch: Partial<Member>) {
  const raw = await redis().hget(keys.groupMembers(code), pid);
  if (!raw) throw new AppError('NOT_IN_GROUP', "Vous n'êtes pas dans ce groupe");
  await redis().hset(keys.groupMembers(code), pid, JSON.stringify({ ...JSON.parse(raw), ...patch }));
  await touch(code, pid);
}

/** Quitte ; si c'était le chef, le plus ancien membre restant devient chef. Supprime le groupe vide. */
export async function leave(code: string, pid: string) {
  await redis().multi().hdel(keys.groupMembers(code), pid).del(keys.playerGroup(pid)).exec();
  const s = await state(code);
  if (!s) return null;
  if (!s.members.length) {
    await redis().del(keys.group(code), keys.groupMembers(code));
    return null;
  }
  if (s.leaderId === pid) {
    await redis().hset(keys.group(code), 'leaderId', s.members[0].pid);
    s.leaderId = s.members[0].pid;
  }
  return s;
}

export async function setInGame(code: string, gameId: string | null) {
  const s = await state(code);
  if (!s) return;
  const m = redis().multi().hset(keys.group(code), { state: gameId ? 'in_game' : 'lobby', gameId: gameId ?? '' });
  // Retour au salon : tout le monde redevient « pas prêt ».
  if (!gameId) for (const mem of s.members) m.hset(keys.groupMembers(code), mem.pid, JSON.stringify({ ...mem, pid: undefined, ready: false }));
  await m.exec();
  await touch(code, ...s.members.map((x) => x.pid));
}

export const groupOf = (pid: string) => redis().get(keys.playerGroup(pid));
