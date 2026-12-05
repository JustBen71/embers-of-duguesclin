export type Vec = [number, number];
export interface Rect { x: number; y: number; w: number; h: number }
export interface Circle { x: number; y: number; r: number }

export const dist = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);

export function norm(x: number, y: number): Vec {
  const l = Math.hypot(x, y);
  return l > 1e-6 ? [x / l, y / l] : [0, 0];
}

export function circleRect(c: Circle, r: Rect) {
  const nx = Math.max(r.x, Math.min(c.x, r.x + r.w));
  const ny = Math.max(r.y, Math.min(c.y, r.y + r.h));
  return (c.x - nx) ** 2 + (c.y - ny) ** 2 < c.r * c.r;
}

export const pointInRect = (x: number, y: number, r: Rect) => x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h;

export const rectsOverlap = (a: Rect, b: Rect, margin = 0) =>
  a.x - margin < b.x + b.w && a.x + a.w + margin > b.x && a.y - margin < b.y + b.h && a.y + a.h + margin > b.y;

/** Angle (radians, 0..π) entre la direction (dx,dy) et le vecteur vers la cible. */
export function angleTo(dir: Vec, from: { x: number; y: number }, to: { x: number; y: number }) {
  const [tx, ty] = norm(to.x - from.x, to.y - from.y);
  return Math.acos(Math.max(-1, Math.min(1, dir[0] * tx + dir[1] * ty)));
}

/**
 * Déplace un cercle de (dx,dy) en glissant le long des obstacles et des bords.
 * Axe par axe : simple et suffisant pour des rectangles alignés.
 */
export function moveCircle(e: Circle, dx: number, dy: number, w: number, h: number, obstacles: Rect[]) {
  const tryAxis = (nx: number, ny: number) => {
    const c = { x: Math.max(e.r, Math.min(w - e.r, nx)), y: Math.max(e.r, Math.min(h - e.r, ny)), r: e.r };
    if (obstacles.some((o) => circleRect(c, o))) return false;
    e.x = c.x;
    e.y = c.y;
    return true;
  };
  const okX = dx === 0 || tryAxis(e.x + dx, e.y);
  const okY = dy === 0 || tryAxis(e.x, e.y + dy);
  return okX && okY;
}
