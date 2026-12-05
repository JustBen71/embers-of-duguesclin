/** Sons générés (WebAudio) : aucun fichier audio nécessaire. */
let ctx: AudioContext | null = null;
export let muted = localStorage.getItem('muted') === '1';

export function setMuted(m: boolean) {
  muted = m;
  try { localStorage.setItem('muted', m ? '1' : '0'); } catch { /* stockage indisponible */ }
}

const SOUNDS: Record<string, [OscillatorType, number, number, number, number]> = {
  // type, fréquence départ, fréquence fin, durée (s), volume
  hit: ['square', 220, 110, 0.08, 0.05],
  hurt: ['sawtooth', 160, 60, 0.15, 0.08],
  shoot: ['triangle', 700, 300, 0.07, 0.04],
  skill: ['sawtooth', 300, 900, 0.2, 0.05],
  heal: ['sine', 500, 900, 0.25, 0.06],
  door: ['triangle', 300, 600, 0.4, 0.07],
  level: ['square', 400, 1200, 0.5, 0.05],
  phase: ['sawtooth', 90, 40, 0.9, 0.12],
  death: ['sawtooth', 300, 40, 0.4, 0.06],
  click: ['sine', 800, 800, 0.03, 0.03],
};

export function play(name: keyof typeof SOUNDS) {
  if (muted) return;
  try {
    ctx ??= new AudioContext();
    const [type, f0, f1, dur, vol] = SOUNDS[name];
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(f0, ctx.currentTime);
    o.frequency.exponentialRampToValueAtTime(f1, ctx.currentTime + dur);
    g.gain.setValueAtTime(vol, ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + dur);
    o.connect(g).connect(ctx.destination);
    o.start();
    o.stop(ctx.currentTime + dur);
  } catch { /* audio indisponible */ }
}
