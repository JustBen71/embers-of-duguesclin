import cfg from '../../seed/gameConfig.json';
import { col } from '../db/mongo';
import { channels } from '../db/keys';
import { duplicate } from '../db/redis';
import { log } from '../log';

export type Balance = typeof cfg.balance;
let balance: Balance = { ...cfg.balance };
export const getBalance = () => balance;

export async function reloadBalance() {
  const doc = await col.gameConfig().findOne({ _id: 'balance' });
  if (doc) balance = { ...cfg.balance, ...doc.data };
  return balance;
}

/** Relit balance toutes les 60 s et immédiatement sur config:reload (EF-18). */
export async function startConfigReload() {
  await reloadBalance();
  const sub = duplicate();
  await sub.subscribe(channels.configReload);
  sub.on('message', () => reloadBalance().then(() => log.info('balance rechargée (pub/sub)')).catch((e) => log.error({ err: e })));
  return setInterval(() => reloadBalance().catch((e) => log.error({ err: e }, 'rechargement balance')), 60_000);
}
