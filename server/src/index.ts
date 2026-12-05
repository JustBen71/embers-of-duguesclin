import { env } from './config/env';
import { connectMongo } from './db/mongo';
import { ensureSchema } from './db/indexes';
import { connectRedis, redis } from './db/redis';
import { keys } from './db/keys';
import { log } from './log';
import { createApp } from './app';
import { startConfigReload } from './services/config';
import { rebuildLeaderboards } from './services/leaderboard';
import { startSavesWorker } from './services/save';
import { startEngine } from './game/engine';

async function main() {
  connectRedis();
  await connectMongo();
  await ensureSchema();
  if (!(await redis().exists(keys.lbGlobal))) await rebuildLeaderboards();
  await startConfigReload();
  startSavesWorker();
  startEngine();
  const { http } = await createApp();
  http.listen(env.PORT, () => log.info({ port: env.PORT }, 'serveur démarré'));
}

main().catch((e) => {
  log.fatal({ err: e }, 'démarrage impossible');
  process.exit(1);
});
