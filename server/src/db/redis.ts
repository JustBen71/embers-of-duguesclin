import Redis from 'ioredis';
import { env } from '../config/env';

let client: Redis | null = null;

export function connectRedis(url = env.REDIS_URL): Redis {
  client = new Redis(url, { maxRetriesPerRequest: 3 });
  return client;
}

export function redis(): Redis {
  if (!client) throw new Error('Redis non connecté');
  return client;
}

/** Nouvelle connexion (abonné pub/sub, adaptateur Socket.IO). */
export const duplicate = () => redis().duplicate();
