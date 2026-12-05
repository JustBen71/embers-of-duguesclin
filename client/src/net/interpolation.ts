/**
 * Interpolation des autres entités : on affiche l'état du serveur avec ~100 ms de retard,
 * en interpolant entre les deux instantanés qui encadrent ce moment (ENF-01, ENF-03).
 */
interface Entity { id: string | number; x: number; y: number }
interface Snap { at: number; data: any }

export class Interpolator {
  private buf: Snap[] = [];
  constructor(public delayMs = 100) {}

  push(data: any) {
    this.buf.push({ at: performance.now(), data });
    if (this.buf.length > 40) this.buf.shift();
  }

  clear() { this.buf = []; }

  latest() { return this.buf.at(-1)?.data ?? null; }

  /** Positions interpolées d'une liste ('players' | 'enemies' | 'projectiles'). */
  sample<T extends Entity>(key: string): T[] {
    const t = performance.now() - this.delayMs;
    const b = this.buf;
    if (!b.length) return [];
    let i = b.length - 1;
    while (i > 0 && b[i - 1].at > t) i--;
    const next = b[i], prev = b[Math.max(0, i - 1)];
    if (prev === next || next.at <= t) return next.data[key];
    const a = Math.min(1, Math.max(0, (t - prev.at) / (next.at - prev.at)));
    const before = new Map<string | number, Entity>(prev.data[key].map((e: Entity) => [e.id, e]));
    return next.data[key].map((e: T) => {
      const p = before.get(e.id);
      return p ? { ...e, x: p.x + (e.x - p.x) * a, y: p.y + (e.y - p.y) * a } : e;
    });
  }
}
