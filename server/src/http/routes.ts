import express, { NextFunction, Request, Response } from 'express';
import { ObjectId } from 'mongodb';
import { z, ZodError } from 'zod';
import { env } from '../config/env';
import { col, db } from '../db/mongo';
import { keys } from '../db/keys';
import { redis } from '../db/redis';
import { AppError } from '../errors';
import { log } from '../log';
import { login, logout, publicProjection, register, Session, verifyToken } from '../services/auth';
import { deleteAccount } from '../services/account';
import { catalog } from '../services/catalog';
import { top } from '../services/leaderboard';
import { buy, sell } from '../services/merchant';
import { metrics } from '../metrics';
import gameCfg from '../../seed/gameConfig.json';
import { getBalance, reloadBalance } from '../services/config';
import { discard, equip, inventoryView, unequip } from '../services/equipment';
import { balanceSchema, searchPlayers, setBalance, setSuspended } from '../services/admin';

const classEnum = z.enum(['warrior', 'mage', 'archer']);

type Authed = Request & { session: Session };
const wrap = (fn: (req: Authed, res: Response) => Promise<unknown>) => (req: Request, res: Response, next: NextFunction) =>
  fn(req as Authed, res).then((body) => body !== undefined && res.json(body), next);

/** JWT + EXISTS session à chaque requête. */
const authMw = (req: Request, _res: Response, next: NextFunction) =>
  verifyToken(req.headers.authorization?.replace(/^Bearer /, '')).then((s) => { (req as Authed).session = s; next(); }, next);

async function notInGame(pid: string) {
  const code = await redis().get(keys.playerGroup(pid));
  const state = code ? await redis().hget(keys.group(code), 'state') : null;
  if (state === 'in_game' || (await redis().exists(keys.reconnect(pid))))
    throw new AppError('IN_GAME', 'Action impossible pendant une partie', 409);
}

const buySchema = z.object({ itemId: z.string(), qty: z.number().int().min(1).max(10) });
const sellSchema = z.object({ slot: z.number().int().min(0).max(29), qty: z.number().int().min(1).max(10) });

export function apiRouter() {
  const r = express.Router();
  r.use(express.json({ limit: '16kb' }));

  r.get('/health', wrap(async () => {
    const [mongo, rds] = await Promise.all([
      db().command({ ping: 1 }).then(() => 'ok', () => 'down'),
      redis().ping().then(() => 'ok', () => 'down'),
    ]);
    return { mongo, redis: rds, instance: env.INSTANCE_ID };
  }));
  r.get('/metrics', wrap(async () => ({
    instance: env.INSTANCE_ID,
    online: await redis().zcount(keys.presenceOnline, Date.now() - 30_000, '+inf'),
    ...metrics(),
  })));

  r.post('/auth/register', wrap(async (req, res) => { res.status(201); return { player: await register(req.body) }; }));
  r.post('/auth/login', wrap((req) => login(req.body)));
  r.post('/auth/logout', authMw, wrap(async (req) => { await logout(req.session); return { ok: true }; }));

  r.get('/me', authMw, wrap(async (req) => {
    const p = await col.players().findOne({ _id: new ObjectId(req.session.playerId) }, { projection: publicProjection });
    if (!p) throw new AppError('PLAYER_UNKNOWN', 'Compte introuvable', 404);
    return p;
  }));
  r.delete('/me', authMw, wrap(async (req) => {
    z.object({ confirm: z.literal('SUPPRIMER') }).parse(req.body);
    await deleteAccount(req.session.playerId);
    return { ok: true };
  }));

  r.get('/catalog', wrap(async () => [...(await catalog()).values()]));

  r.post('/shop/buy', authMw, wrap(async (req) => {
    const { itemId, qty } = buySchema.parse(req.body);
    await notInGame(req.session.playerId);
    return buy(new ObjectId(req.session.playerId), itemId, qty);
  }));
  r.post('/shop/sell', authMw, wrap(async (req) => {
    const { slot, qty } = sellSchema.parse(req.body);
    await notInGame(req.session.playerId);
    return sell(new ObjectId(req.session.playerId), slot, qty);
  }));

  r.get('/leaderboard/global', authMw, wrap((req) => top('global', req.session.playerId)));
  r.get('/leaderboard/weekly', authMw, wrap((req) => top('weekly', req.session.playerId)));

  r.post('/me/intro-seen', authMw, wrap(async (req) => {
    await col.players().updateOne({ _id: new ObjectId(req.session.playerId) }, { $set: { introSeen: true } });
    return { ok: true };
  }));

  r.get('/config', wrap(async () => ({
    classes: gameCfg.classes, enemies: gameCfg.enemies, bosses: gameCfg.bosses, upgrades: gameCfg.upgrades,
    dungeon: gameCfg.dungeon, progression: gameCfg.progression, loot: gameCfg.loot, score: gameCfg.score, balance: getBalance(),
  })));

  r.get('/inventory', authMw, wrap((req) => inventoryView(req.session.playerId)));
  r.post('/inventory/equip', authMw, wrap(async (req) => {
    const { class: cls, slot } = z.object({ class: classEnum, slot: z.number().int().min(0).max(29) }).parse(req.body);
    await notInGame(req.session.playerId);
    return equip(req.session.playerId, cls, slot);
  }));
  r.post('/inventory/unequip', authMw, wrap(async (req) => {
    const { class: cls, kind } = z.object({ class: classEnum, kind: z.enum(['weapon', 'armor']) }).parse(req.body);
    await notInGame(req.session.playerId);
    return unequip(req.session.playerId, cls, kind);
  }));
  r.post('/inventory/discard', authMw, wrap(async (req) => {
    const { slot, qty } = sellSchema.parse(req.body);
    await notInGame(req.session.playerId);
    return discard(req.session.playerId, slot, qty);
  }));

  r.get('/shop', wrap(async () => [...(await catalog()).values()].filter((i) => i.buyable)));

  r.get('/games/history', authMw, wrap(async (req) =>
    col.games()
      .find({ 'players.playerId': new ObjectId(req.session.playerId), endedAt: { $ne: null } })
      .sort({ endedAt: -1 })
      .limit(20)
      .project({ status: 1, endedAt: 1, durationSec: 1, currentStep: 1, players: { pseudo: 1, class: 1, kills: 1, score: 1, playerId: 1 } })
      .toArray()));

  // ---------- administration (UC-10, EF-18) ----------
  const adminMw = (req: Request, _res: Response, next: NextFunction) =>
    next((req as Authed).session.role === 'admin' ? undefined : new AppError('FORBIDDEN', 'Réservé aux administrateurs', 403));
  r.get('/admin/players', authMw, adminMw, wrap(async (req) => searchPlayers(z.string().max(16).parse(req.query.pseudo ?? ''))));
  r.post('/admin/players/:id/suspend', authMw, adminMw, wrap(async (req) => {
    const id = z.string().regex(/^[0-9a-f]{24}$/).parse(req.params.id);
    const { suspend, reason } = z.object({ suspend: z.boolean(), reason: z.string().max(200).default('') }).parse(req.body);
    return setSuspended(req.session.playerId, id, suspend, reason);
  }));
  r.get('/admin/balance', authMw, adminMw, wrap(() => reloadBalance()));
  r.put('/admin/balance', authMw, adminMw, wrap(async (req) => setBalance(req.session.playerId, balanceSchema.parse(req.body))));

  r.use((_req: Request, res: Response) => res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Route inconnue' } }));
  r.use((e: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (e instanceof AppError) return res.status(e.status).json({ error: { code: e.code, message: e.message } });
    if (e instanceof ZodError) return res.status(400).json({ error: { code: 'INVALID_INPUT', message: e.issues.map((i) => i.message).join(' ; ') } });
    log.error({ err: e }, 'erreur interne');
    res.status(500).json({ error: { code: 'INTERNAL', message: 'Erreur interne' } });
  });
  return r;
}
