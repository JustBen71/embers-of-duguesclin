import cfg from '../../seed/gameConfig.json';

/** score = kills × 10 + étapes × 100 + Gardien × 500 − durée / 2 (minimum 0). */
export function computeScore(kills: number, steps: number, guardian: boolean, durationSec: number) {
  const s = cfg.score;
  return Math.max(0, Math.round(kills * s.perKill + steps * s.perStep + (guardian ? s.guardianBonus : 0) - durationSec * s.perSecondPenalty));
}
