import { recordTick } from '../metrics';
import { Game, TICK_HZ } from './room';

/** Toutes les parties hébergées par CETTE instance, avancées à 20 Hz. */
export const games = new Map<string, Game>();

let timer: NodeJS.Timeout | null = null;

export function startEngine() {
  timer ??= setInterval(() => {
    for (const [id, g] of games) {
      const t0 = performance.now();
      g.tick();
      recordTick(performance.now() - t0); // ENF-02
      if (g.ended) games.delete(id);
    }
  }, 1000 / TICK_HZ);
}

export function stopEngine() {
  if (timer) clearInterval(timer);
  timer = null;
}
