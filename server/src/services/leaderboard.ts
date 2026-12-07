import { ObjectId } from 'mongodb';
import { closeMongo, col, connectMongo } from '../db/mongo';
import { keys, TTL } from '../db/keys';
import { connectRedis, redis } from '../db/redis';

/** Semaine ISO au format YYYY-Www (identique à $isoWeekYear / $isoWeek de MongoDB). */
export function isoWeek(d: Date): string {
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const day = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - day);
  const year = t.getUTCFullYear();
  const week = Math.ceil(((t.getTime() - Date.UTC(year, 0, 1)) / 86400000 + 1) / 7);
  return `${year}-W${String(week).padStart(2, '0')}`;
}

/** Fin de partie : ne garde que le meilleur score (ZADD GT). */
export async function submitScore(pid: string, pseudo: string, score: number, at = new Date()) {
  // Score nul : pas d'entrée (cohérent avec la reconstruction, qui ne lit que bestScore > 0).
  if (score <= 0) return;
  const wk = keys.lbWeek(isoWeek(at));
  await redis()
    .multi()
    .zadd(keys.lbGlobal, 'GT', score, pid)
    .zadd(wk, 'GT', score, pid)
    .expire(wk, TTL.lbWeek)
    .hset(keys.lbNames, pid, pseudo)
    .exec();
}

export async function top(kind: 'global' | 'weekly', pid?: string, at = new Date()) {
  const key = kind === 'global' ? keys.lbGlobal : keys.lbWeek(isoWeek(at));
  const r = redis();
  const raw = await r.zrevrange(key, 0, 9, 'WITHSCORES');
  const ids = raw.filter((_, i) => i % 2 === 0);
  const names = ids.length ? await r.hmget(keys.lbNames, ...ids) : [];
  const entries = ids.map((id, i) => ({ rank: i + 1, pid: id, pseudo: names[i] ?? '?', score: Number(raw[i * 2 + 1]) }));
  let me = null;
  if (pid) {
    const [rank, score] = await Promise.all([r.zrevrank(key, pid), r.zscore(key, pid)]);
    me = rank === null ? null : { rank: rank + 1, score: Number(score) };
  }
  return { entries, me };
}

export async function removeFromLeaderboards(pid: string) {
  const r = redis();
  const weeks: string[] = [];
  let cursor = '0';
  do {
    const [next, found] = await r.scan(cursor, 'MATCH', keys.lbWeek('*'), 'COUNT', 200);
    cursor = next;
    weeks.push(...found);
  } while (cursor !== '0');
  const m = r.multi().zrem(keys.lbGlobal, pid).hdel(keys.lbNames, pid);
  for (const w of weeks) m.zrem(w, pid);
  await m.exec();
}

/** Reconstruction : général depuis players.bestScore, hebdomadaires par agrégation sur games. */
export async function rebuildLeaderboards() {
  const r = redis();
  const BATCH = 1000;
  let m = r.multi();
  let n = 0;
  const flush = async () => { await m.exec(); m = r.multi(); n = 0; };

  const players = col.players().find({ 'bestScore.value': { $gt: 0 } }, { projection: { pseudo: 1, bestScore: 1 } });
  for await (const p of players) {
    m.zadd(keys.lbGlobal, 'GT', p.bestScore.value, p._id.toHexString()).hset(keys.lbNames, p._id.toHexString(), p.pseudo);
    if (++n >= BATCH) await flush();
  }
  const since = new Date(Date.now() - TTL.lbWeek * 1000);
  const weekly = col.games().aggregate<{ _id: { y: number; w: number; pid: ObjectId }; score: number }>([
    { $match: { endedAt: { $gte: since }, status: { $ne: 'in_progress' } } },
    { $unwind: '$players' },
    { $match: { 'players.playerId': { $ne: null }, 'players.score': { $gt: 0 } } },
    { $group: { _id: { y: { $isoWeekYear: '$endedAt' }, w: { $isoWeek: '$endedAt' }, pid: '$players.playerId' }, score: { $max: '$players.score' } } },
  ]);
  for await (const g of weekly) {
    const wk = keys.lbWeek(`${g._id.y}-W${String(g._id.w).padStart(2, '0')}`);
    m.zadd(wk, 'GT', g.score, g._id.pid.toHexString()).expire(wk, TTL.lbWeek);
    if (++n >= BATCH) await flush();
  }
  await flush();
}

if (require.main === module) {
  connectRedis();
  connectMongo()
    .then(rebuildLeaderboards)
    .then(() => console.log('classements reconstruits'))
    .finally(() => { closeMongo(); redis().quit(); });
}
