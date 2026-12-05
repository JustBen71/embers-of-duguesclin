import { log } from '../log';
import { metrics, recordTick } from '../metrics';
import { Game, TICK_HZ } from './room';

/** Toutes les parties hébergées par CETTE instance, avancées à 20 Hz. */
export const games = new Map<string, Game>();

let timer: NodeJS.Timeout | null = null;
let logTimer: NodeJS.Timeout | null = null;

export function startEngine() {
  timer ??= setInterval(() => {
    for (const [id, g] of games) {
      const t0 = performance.now();
      g.tick();
      recordTick(performance.now() - t0); // ENF-02
      if (g.ended) games.delete(id);
    }
  }, 1000 / TICK_HZ);
  // ENF-02 / ENF-14 : durées de tick dans les logs, une ligne par minute quand des parties tournent.
  logTimer ??= setInterval(() => games.size && log.info({ games: games.size, ...metrics() }, 'ticks'), 60_000);
  logTimer.unref();
}

export function stopEngine() {
  if (timer) clearInterval(timer);
  if (logTimer) clearInterval(logTimer);
  timer = logTimer = null;
}
