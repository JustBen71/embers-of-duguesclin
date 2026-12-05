/**
 * ENF-16 (lecture session < 1 ms, rang < 2 ms, p95) et ENF-05 (sauvegarde de fin de salle).
 * Mesure côté serveur, dans le réseau Docker (pas de saut Nginx) :
 *
 *   docker compose run --rm -T -v ./tools:/app/tools game-1 npx tsx tools/bench/bench.ts
 *
 * Utilise des clés et un joueur de test préfixés « bench » puis les supprime.
 */
import { ObjectId } from 'mongodb';
import { keys } from '../../src/db/keys';
import { connectRedis, redis } from '../../src/db/redis';
import { closeMongo, col, connectMongo } from '../../src/db/mongo';
import { newPlayer } from '../../src/services/auth';

const N = 5_000;
const p = (xs: number[], q: number) => xs.sort((a, b) => a - b)[Math.floor(xs.length * q)].toFixed(3);

async function time(label: string, fn: (i: number) => Promise<unknown>, n = N, concurrency = 1) {
  const xs: number[] = [];
  for (let i = 0; i < n; i += concurrency) {
    await Promise.all(Array.from({ length: concurrency }, async (_, k) => {
      const t = performance.now();
      await fn(i + k);
      xs.push(performance.now() - t);
    }));
  }
  console.log(`| ${label} | ${n} | ${concurrency} | ${p(xs, 0.5)} ms | ${p(xs, 0.95)} ms | ${p(xs, 0.99)} ms |`);
}

(async () => {
  connectRedis();
  await connectMongo();
  const r = redis();
  const sid = `bench-${Date.now()}`;
  await r.hset(keys.session(sid), { playerId: 'bench', pseudo: 'bench', role: 'player', instanceId: 'bench', createdAt: Date.now() });
  // Classement de taille réaliste si vide (base de mesure) : 100 000 membres.
  const lb = (await r.zcard(keys.lbGlobal)) > 1000 ? keys.lbGlobal : 'bench:lb';
  if (lb === 'bench:lb') {
    for (let i = 0; i < 100_000; i += 5000) {
      const m = r.multi();
      for (let k = i; k < i + 5000; k++) m.zadd(lb, Math.floor(Math.random() * 20000), `p${k}`);
      await m.exec();
    }
  }
  const members = await r.zrange(lb, 0, 999);
  const doc = newPlayer(`bench_${Date.now() % 1e6}`, 'x');
  await col.players().insertOne(doc);
  let version = 0;

  console.log('| Opération | N | Concurrence | p50 | p95 | p99 |\n|---|---|---|---|---|---|');
  await time('Redis HGETALL session (ENF-16)', () => r.hgetall(keys.session(sid)));
  await time('Redis EXISTS session (chaque requête)', () => r.exists(keys.session(sid)));
  await time(`Redis ZREVRANK + ZSCORE (${lb}, ENF-16)`, (i) => r.multi().zrevrank(lb, members[i % members.length]).zscore(lb, members[i % members.length]).exec());
  await time('Redis top 10 ZREVRANGE WITHSCORES', () => r.zrevrange(lb, 0, 9, 'WITHSCORES'));
  await time('Mongo sauvegarde fin de salle (updateOne + version)', async () => {
    const res = await col.players().updateOne({ _id: doc._id, version }, { $inc: { xp: 10, gold: 1, version: 1 }, $set: { level: 1 } });
    if (res.modifiedCount) version++;
  }, 2000);
  await time('Mongo lecture profil (findOne _id)', () => col.players().findOne({ _id: doc._id as ObjectId }, { projection: { passwordHash: 0 } }), 2000, 20);

  await r.del(keys.session(sid), 'bench:lb');
  await col.players().deleteOne({ _id: doc._id });
  r.disconnect();
  await closeMongo();
})().catch((e) => { console.error(e); process.exit(1); });
