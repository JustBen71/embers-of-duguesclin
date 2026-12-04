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

  r.use((_req: Request, res: Response) => res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Route inconnue' } }));
  r.use((e: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (e instanceof AppError) return res.status(e.status).json({ error: { code: e.code, message: e.message } });
    if (e instanceof ZodError) return res.status(400).json({ error: { code: 'INVALID_INPUT', message: e.issues.map((i) => i.message).join(' ; ') } });
    log.error({ err: e }, 'erreur interne');
    res.status(500).json({ error: { code: 'INTERNAL', message: 'Erreur interne' } });
  });
  return r;
}
