/**
 * ENF-06 : volumétrie + mesure des requêtes critiques avant/après index.
 *
 * Exécution (dans le conteneur, le dossier tools/ monté dans /app/tools) :
 *   docker compose run --rm -T -v ./tools:/app/tools -e MONGO_DB=embers_vol game-1 \
 *     npx tsx tools/volumetry/volumetry.ts --players 100000 --games 1000000 --chat 2000000
 *   ... volumetry.ts --explain-only        # ne régénère pas, refait seulement les mesures
 *
 * « Avant index » = même requête forcée en parcours complet (hint {$natural:1}),
 * « après » = plan choisi par MongoDB avec les index de src/db/indexes.ts.
 */
import { ObjectId } from 'mongodb';
import { closeMongo, col, connectMongo, db } from '../../src/db/mongo';
import { ensureSchema } from '../../src/db/indexes';

const arg = (name: string, def: number) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? Number(process.argv[i + 1]) : def;
};
const N_PLAYERS = arg('players', 100_000);
const N_GAMES = arg('games', 1_000_000);
const N_CHAT = arg('chat', 2_000_000);
const EXPLAIN_ONLY = process.argv.includes('--explain-only');
const BATCH = 5_000;
const CLASSES = ['warrior', 'mage', 'archer'] as const;
const WORDS = ['à gauche', 'boss', 'potion ?', 'go go', 'attention', 'je tank', 'soin svp', 'bien joué', 'porte', 'araignée'];
// Hash bcrypt fixe (mot de passe « volumetry ») : calculer 100 000 hash prendrait des heures.
const HASH = '$2a$10$SIZfnQCioVnSE6u4tn6fu.GAlofTgDhhX9KWW9GtO7HdZITXmwBJG';

const pseudo = (i: number) => `vol_${String(i).padStart(6, '0')}`;
const pidOf = (i: number) => new ObjectId(i.toString(16).padStart(24, '0'));
const ALPHA = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const code = (i: number) => Array.from({ length: 6 }, (_, k) => ALPHA[Math.floor(i / 32 ** k) % 32]).join('');
const rnd = (n: number) => Math.floor(Math.random() * n);
const DAY = 86_400_000;

async function fill<T>(name: string, total: number, make: (i: number) => T, insert: (docs: T[]) => Promise<unknown>) {
  const t0 = Date.now();
  for (let i = 0; i < total; i += BATCH) {
    const docs = Array.from({ length: Math.min(BATCH, total - i) }, (_, k) => make(i + k));
    await insert(docs);
    if ((i / BATCH) % 20 === 0) process.stdout.write(`\r${name} ${i + docs.length}/${total}`);
  }
  console.log(`\r${name} ${total} insérés en ${((Date.now() - t0) / 1000).toFixed(1)} s`);
}

async function generate() {
  await db().dropDatabase();
  await ensureSchema();
  const now = Date.now();
  await fill('players', N_PLAYERS, (i) => ({
    _id: pidOf(i), pseudo: pseudo(i), pseudoLower: pseudo(i), passwordHash: HASH, role: 'player' as const, status: 'active' as const,
    suspension: null, introSeen: true, level: 1 + rnd(20), xp: rnd(50_000), gold: rnd(5_000),
    inventory: [{ slot: 0, itemId: 'potion_heal', qty: 1 + rnd(10) }],
    equipment: { warrior: { weapon: null, armor: null }, mage: { weapon: null, armor: null }, archer: { weapon: null, armor: null } },
    bestScore: { value: rnd(20_000), at: new Date(now - rnd(90) * DAY), gameId: null },
    stats: { gamesPlayed: rnd(100), victories: rnd(30) }, version: 0, createdAt: new Date(now - rnd(365) * DAY), lastLoginAt: null,
  }), (d) => col.players().insertMany(d as any, { ordered: false }));

  await fill('games', N_GAMES, (i) => {
    const size = 1 + rnd(4);
    const endedAt = new Date(now - rnd(120) * DAY - rnd(DAY));
    const victory = Math.random() < 0.3;
    return {
      seed: rnd(2 ** 31), groupCode: code(i), instanceId: `game-${1 + (i % 2)}`, status: victory ? 'victory' as const : 'defeat' as const,
      currentStep: victory ? 6 : rnd(7), startedAt: new Date(endedAt.getTime() - 900_000), endedAt, durationSec: 900,
      steps: [{ index: 0, kind: 'room' as const, clearedAt: endedAt, durationSec: 120 }],
      players: Array.from({ length: size }, () => {
        const p = rnd(N_PLAYERS);
        return { playerId: pidOf(p), pseudo: pseudo(p), class: CLASSES[rnd(3)], levelAtStart: 1 + rnd(20), upgrade: null,
          kills: rnd(80), score: rnd(20_000), xpGained: rnd(2_000), goldGained: rnd(500), loot: [], leftAt: null };
      }),
      version: 0,
    };
  }, (d) => col.games().insertMany(d as any, { ordered: false }));

  // Messages récents (< 7 jours) pour ne pas être purgés par le TTL pendant les mesures.
  const groups = Math.ceil(N_CHAT / 50);
  await fill('chatMessages', N_CHAT, (i) => {
    const p = rnd(N_PLAYERS);
    return { groupCode: code(i % groups), gameId: null, playerId: pidOf(p), pseudo: pseudo(p), text: WORDS[rnd(WORDS.length)], sentAt: new Date(now - rnd(6 * DAY)) };
  }, (d) => col.chatMessages().insertMany(d, { ordered: false }));
}

type Stats = { ms: number; docs: number; keys: number; stage: string };
const pick = (e: any): Stats => {
  const s = e.executionStats;
  const plan = JSON.stringify(e.queryPlanner?.winningPlan ?? {});
  return { ms: s.executionTimeMillis, docs: s.totalDocsExamined, keys: s.totalKeysExamined, stage: plan.includes('IXSCAN') ? 'IXSCAN' : plan.includes('IDHACK') || plan.includes('EXPRESS') ? 'IDHACK' : 'COLLSCAN' };
};
const explainFind = async (c: string, filter: object, sort?: object, limit?: number, natural = false) =>
  pick(await db().command({ explain: { find: c, filter, ...(sort && { sort }), ...(limit && { limit }), ...(natural && { hint: { $natural: 1 } }) }, verbosity: 'executionStats' }));
const explainUpdate = async (filter: object, natural = false) =>
  pick(await db().command({ explain: { update: 'players', updates: [{ q: filter, u: { $inc: { xp: 0 } }, ...(natural && { hint: { $natural: 1 } }) }] }, verbosity: 'executionStats' }));

async function measure() {
  const i = rnd(N_PLAYERS);
  const pid = pidOf(i);
  const grp = code(rnd(Math.ceil(N_CHAT / 50)));
  const since = new Date(Date.now() - 12 * 7 * DAY);
  const rows: [string, (natural: boolean) => Promise<Stats>][] = [
    ['Login par pseudo', (n) => explainFind('players', { pseudoLower: pseudo(i) }, undefined, 1, n)],
    ['Lecture du profil', (n) => explainFind('players', { _id: pid }, undefined, 1, n)],
    ['Sauvegarde fin de salle', (n) => explainUpdate({ _id: pid, version: 0 }, n)],
    ['Historique 20 parties', (n) => explainFind('games', { 'players.playerId': pid }, { endedAt: -1 }, 20, n)],
    ['50 derniers messages', (n) => explainFind('chatMessages', { groupCode: grp }, { sentAt: -1 }, 50, n)],
  ];
  console.log('\n| Requête | Avant (parcours complet) | Après (index) | Plan |');
  console.log('|---|---|---|---|');
  for (const [name, run] of rows) {
    const a = await run(true);
    const b = await run(false);
    console.log(`| ${name} | ${a.ms} ms, ${a.docs} docs | ${b.ms} ms, ${b.docs} docs / ${b.keys} clés | ${b.stage} |`);
  }
  // Agrégation du classement hebdomadaire (même pipeline que services/leaderboard.ts).
  const pipeline = [
    { $match: { endedAt: { $gte: since }, status: { $ne: 'in_progress' } } },
    { $unwind: '$players' },
    { $group: { _id: { y: { $isoWeekYear: '$endedAt' }, w: { $isoWeek: '$endedAt' }, pid: '$players.playerId' }, score: { $max: '$players.score' } } },
    { $count: 'n' },
  ];
  for (const natural of [true, false]) {
    const t0 = Date.now();
    await col.games().aggregate(pipeline, natural ? { hint: { $natural: 1 } } : {}).toArray();
    console.log(`Reconstruction hebdomadaire (${natural ? 'parcours complet' : 'index endedAt'}) : ${Date.now() - t0} ms`);
  }
  const s = await db().stats();
  console.log(`\nTaille : données ${(s.dataSize / 2 ** 30).toFixed(2)} Go, stockage ${(s.storageSize / 2 ** 30).toFixed(2)} Go, index ${(s.indexSize / 2 ** 30).toFixed(2)} Go`);
}

(async () => {
  await connectMongo();
  if (!EXPLAIN_ONLY) await generate();
  await measure();
  await closeMongo();
})().catch((e) => { console.error(e); process.exit(1); });
