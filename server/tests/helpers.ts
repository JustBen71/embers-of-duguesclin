import { AddressInfo } from 'node:net';
import { env } from '../src/config/env';
import { closeMongo, connectMongo, db } from '../src/db/mongo';
import { connectRedis, redis } from '../src/db/redis';
import { createApp } from '../src/app';
import { resetCatalogCache } from '../src/services/catalog';
import { seed } from '../seed/seed';

/** Base embers_test + Redis db 1 : les tests ne touchent jamais aux vraies données. */
export async function setupDbs() {
  connectRedis(`${env.REDIS_URL}/1`);
  await connectMongo(env.MONGO_URI, 'embers_test');
  await db().dropDatabase();
  await redis().flushdb();
  resetCatalogCache();
  await seed();
}

export async function teardownDbs() {
  await redis().quit();
  await closeMongo();
}

export async function startServer() {
  const s = await createApp();
  await new Promise<void>((ok) => s.http.listen(0, ok));
  const url = `http://127.0.0.1:${(s.http.address() as AddressInfo).port}`;
  return { ...s, url, close: () => new Promise((ok) => { s.io.close(); s.http.close(ok); }) };
}

export async function api(url: string, method: string, path: string, body?: unknown, token?: string) {
  const res = await fetch(url + '/api' + path, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: (await res.json()) as any };
}

export const errCode = (p: Promise<unknown>) => p.then(() => 'OK', (e) => e.code ?? e.message);
