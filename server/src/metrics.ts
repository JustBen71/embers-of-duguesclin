/** Durées de tick (ENF-02, ENF-14) : fenêtre glissante des 1 200 derniers ticks (~1 min à 20 Hz). */
const ticks: number[] = [];

export function recordTick(ms: number) {
  ticks.push(ms);
  if (ticks.length > 1200) ticks.shift();
}

export function metrics() {
  const s = [...ticks].sort((a, b) => a - b);
  const p = (q: number) => (s.length ? s[Math.min(s.length - 1, Math.floor(q * s.length))] : 0);
  return { ticks: s.length, tickMsP50: p(0.5), tickMsP95: p(0.95), tickMsMax: s.at(-1) ?? 0 };
}
