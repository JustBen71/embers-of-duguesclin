import { randomInt } from 'node:crypto';
import { ObjectId } from 'mongodb';
import type { Server, Socket } from 'socket.io';
import { z } from 'zod';
import { env } from '../config/env';
import { col } from '../db/mongo';
import { keys, TTL } from '../db/keys';
import { redis } from '../db/redis';
import { AppError } from '../errors';
import { log } from '../log';
import { games } from '../game/engine';
import { EndSummary, Game, PlayerInit } from '../game/room';
import { catalog } from '../services/catalog';
import { getBalance } from '../services/config';
import * as group from '../services/group';
import { isoWeek, submitScore } from '../services/leaderboard';
import { allowInput } from '../services/rateLimit';
import { saveGameEnd, saveStep } from '../services/save';
import { on, sessionOf } from './index';
import { broadcast } from './lobby';

type Op = 'input' | 'upgrade' | 'loot' | 'disconnect' | 'rejoin' | 'leave';
interface HostMsg { gid: string; op: Op; pid: string; data?: any }

function apply(g: Game, m: HostMsg) {
  switch (m.op) {
    case 'input': return g.handleInput(m.pid, m.data);
    case 'upgrade': return g.chooseUpgrade(m.pid, m.data);
    case 'loot': return g.chooseLoot(m.pid, m.data);
    case 'disconnect': return g.setDisconnected(m.pid);
    case 'rejoin': return g.rejoin(m.pid);
    case 'leave': return g.leave(m.pid);
  }
}

/**
 * La partie vit en mémoire sur UNE instance. Un joueur connecté à une autre instance (ENF-17)
 * voit ses actions relayées par l'adaptateur Redis (serverSideEmit).
 */
export async function hostOp(io: Server, gid: string, op: Op, pid: string, data?: unknown) {
  const g = games.get(gid);
  if (g) apply(g, { gid, op, pid, data });
  else io.serverSideEmit('host', { gid, op, pid, data });
}

export function setupHost(io: Server) {
  io.on('host', (m: HostMsg) => {
    const g = games.get(m.gid);
    if (g) apply(g, m);
  });
  // Pendant la partie, le groupe et l'hébergement ne doivent pas expirer.
  setInterval(() => {
    for (const g of games.values()) {
      const pids = [...g.players.keys()];
      group.touch(g.groupCode, ...pids).catch(() => {});
      redis().expire(keys.gameInstance(g.id), TTL.gameInstance).catch(() => {});
    }
  }, 60_000).unref();
}

/** gameId courant d'un joueur (mis en cache 2 s sur le socket pour ne pas interroger Redis à chaque entrée). */
async function currentGame(socket: Socket, pid: string): Promise<string | null> {
  const c = socket.data.game as { gid: string | null; until: number } | undefined;
  if (c && c.until > Date.now()) return c.gid;
  const code = await group.groupOf(pid);
  const s = code ? await group.state(code) : null;
  const gid = s?.state === 'in_game' ? s.gameId : null;
  socket.data.game = { gid, until: Date.now() + 2000 };
  return gid;
}

const vec = z.tuple([z.number().finite(), z.number().finite()]);
const inputSchema = z.object({
  seq: z.number().int().nonnegative(),
  dir: vec,
  aim: vec,
  attack: z.boolean(),
  skill: z.union([z.literal(1), z.literal(2), z.null()]),
  item: z.union([z.literal(3), z.literal(4), z.null()]),
});

export function registerPlay(io: Server, socket: Socket) {
  const pid = sessionOf(socket).playerId;

  on(socket, 'game:input', inputSchema, async (input) => {
    if (!(await allowInput(pid))) throw new AppError('RATE_LIMITED', 'Trop d’entrées');
    const gid = await currentGame(socket, pid);
    if (gid) await hostOp(io, gid, 'input', pid, input);
  });

  on(socket, 'game:loot', z.object({ itemId: z.string().max(32) }), async ({ itemId }) => {
    const gid = await currentGame(socket, pid);
    if (gid) await hostOp(io, gid, 'loot', pid, itemId);
  });

  on(socket, 'game:upgrade', z.object({ upgradeId: z.string().max(32) }), async ({ upgradeId }) => {
    const gid = await currentGame(socket, pid);
    if (gid) await hostOp(io, gid, 'upgrade', pid, upgradeId);
  });
}

/** Reconnexion dans les 60 s : le joueur retrouve sa partie, sur n'importe quelle instance. */
export async function onPlayConnect(io: Server, socket: Socket, pid: string) {
  const rc = await redis().hgetall(keys.reconnect(pid));
  const code = await group.groupOf(pid);
  const s = code ? await group.state(code) : null;
  const gid = rc.gameId || (s?.state === 'in_game' ? s.gameId : null);
  if (!gid) return;
  socket.join(`game:${gid}`);
  await redis().del(keys.reconnect(pid));
  await hostOp(io, gid, 'rejoin', pid);
}

export async function onPlayDisconnect(io: Server, pid: string) {
  const code = await group.groupOf(pid);
  const s = code ? await group.state(code) : null;
  if (s?.state !== 'in_game' || !s.gameId) return;
  const host = (await redis().get(keys.gameInstance(s.gameId))) ?? env.INSTANCE_ID;
  const cls = s.members.find((m) => m.pid === pid)?.class ?? 'warrior';
  await redis().multi()
    .hset(keys.reconnect(pid), { gameId: s.gameId, instanceId: host, class: cls })
    .expire(keys.reconnect(pid), TTL.reconnect)
    .exec();
  await hostOp(io, s.gameId, 'disconnect', pid);
}

/** Enregistrement des coups (UC-14) : paquets de 500 entrées écrits en arrière-plan. */
function recorder(gid: string, seed: number) {
  let buf: unknown[] = [];
  let chunk = 0;
  const flush = () => {
    if (!buf.length) return;
    const inputs = buf;
    buf = [];
    col.gameRecords()
      .insertOne({ gameId: new ObjectId(gid), chunk: chunk++, seed, inputs, createdAt: new Date() })
      .catch((e) => log.warn({ err: e, gid }, 'gameRecords : paquet perdu'));
  };
  return {
    record: (entry: unknown) => { buf.push(entry); if (buf.length >= 500) flush(); },
    flush,
  };
}

export async function startGame(io: Server, s: NonNullable<Awaited<ReturnType<typeof group.state>>>) {
  const cat = await catalog();
  const ids = s.members.map((m) => new ObjectId(m.pid));
  const docs = await col.players().find({ _id: { $in: ids } }, { projection: { pseudo: 1, level: 1, xp: 1, equipment: 1, inventory: 1 } }).toArray();
  const inits: PlayerInit[] = s.members.map((m) => {
    const p = docs.find((d) => d._id.toHexString() === m.pid);
    if (!p) throw new AppError('PLAYER_UNKNOWN', `Compte introuvable : ${m.pseudo}`);
    const eq = p.equipment[m.class];
    const weapon = eq.weapon ? cat.get(eq.weapon) : undefined;
    const armor = eq.armor ? cat.get(eq.armor) : undefined;
    const count = (id: string) => p.inventory.filter((i) => i.itemId === id).reduce((a, i) => a + i.qty, 0);
    return {
      pid: m.pid, pseudo: p.pseudo, cls: m.class, level: p.level, xp: p.xp,
      equip: { hp: armor?.bonus.hp ?? 0, att: (weapon?.bonus.att ?? 0) + (armor?.bonus.att ?? 0), def: armor?.bonus.def ?? 0 },
      potions: count('potion_heal'), elixirs: count('elixir_strength'),
    };
  });

  const _id = new ObjectId();
  const gid = _id.toHexString();
  const seed = randomInt(2 ** 31);
  await col.games().insertOne({
    _id, seed, groupCode: s.code, instanceId: env.INSTANCE_ID, status: 'in_progress', currentStep: 0,
    startedAt: new Date(), endedAt: null, durationSec: null, steps: [], version: 0,
    players: inits.map((i) => ({
      playerId: new ObjectId(i.pid), pseudo: i.pseudo, class: i.cls, levelAtStart: i.level, upgrade: null,
      kills: 0, score: 0, xpGained: 0, goldGained: 0, loot: [], leftAt: null,
    })),
  });

  const rec = recorder(gid, seed);
  const room = `game:${gid}`;
  const game = new Game(gid, seed, s.code, inits, [...cat.values()], getBalance(), {
    all: (ev, data) => (ev === 'game:snapshot' ? io.to(room).volatile.emit(ev, data) : io.to(room).emit(ev, data)),
    one: (p, ev, data) => io.to(`player:${p}`).emit(ev, data),
    save: (step, gains) => saveStep(step, gains),
    record: rec.record,
    log: (level, obj, msg) => log[level](obj, msg),
    finish: (g, summary) => finishGame(io, g, summary, rec.flush),
  });

  games.set(gid, game);
  await redis().set(keys.gameInstance(gid), env.INSTANCE_ID, 'EX', TTL.gameInstance);
  await group.setInGame(s.code, gid);
  io.in(`group:${s.code}`).socketsJoin(room);
  // Envoi par joueur : socketsJoin passe par Redis et peut arriver après ce message.
  for (const i of inits) io.to(`player:${i.pid}`).emit('game:start', game.startPayload());
  await broadcast(io, s.code);
  log.info({ gid, players: inits.length, seed }, 'partie lancée');
}

async function finishGame(io: Server, g: Game, summary: EndSummary, flushRecords: () => void) {
  flushRecords();
  const endedAt = new Date();
  await saveGameEnd({
    gameId: g.id, result: summary.result, endedAt: endedAt.toISOString(), durationSec: summary.durationSec,
    players: summary.players.map((p) => ({
      playerId: p.pid, pseudo: p.pseudo, class: p.cls, levelAtStart: p.levelAtStart, upgrade: p.upgrade,
      kills: p.kills, score: p.score, xpGained: p.xpGained, goldGained: p.goldGained, loot: p.loot,
      leftAt: p.leftAt?.toISOString() ?? null,
    })),
  });

  const ranks: Record<string, { rankGlobal: number | null; rankWeekly: number | null }> = {};
  const r = redis();
  for (const p of summary.players) {
    await submitScore(p.pid, p.pseudo, p.score, endedAt);
    const [rg, rw] = await Promise.all([r.zrevrank(keys.lbGlobal, p.pid), r.zrevrank(keys.lbWeek(isoWeek(endedAt)), p.pid)]);
    ranks[p.pid] = { rankGlobal: rg === null ? null : rg + 1, rankWeekly: rw === null ? null : rw + 1 };
    await r.del(keys.reconnect(p.pid));
  }
  await r.del(keys.gameInstance(g.id));
  await group.setInGame(g.groupCode, null);
  io.in(`game:${g.id}`).socketsLeave(`game:${g.id}`);
  await broadcast(io, g.groupCode);
  log.info({ gid: g.id, result: summary.result, durationSec: summary.durationSec }, 'partie terminée');
  return ranks;
}
