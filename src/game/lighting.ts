import { WALL_SEGMENTS } from './mapData';

const RAY_COUNT = 72;
const polyX = new Float32Array(RAY_COUNT);
const polyY = new Float32Array(RAY_COUNT);

function intersectRaySegment(
  ox: number,
  oy: number,
  dx: number,
  dy: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  maxDist: number
): number {
  const sx = x2 - x1;
  const sy = y2 - y1;
  const denom = dx * sy - dy * sx;
  if (Math.abs(denom) < 1e-6) return maxDist;
  const qpx = x1 - ox;
  const qpy = y1 - oy;
  const t = (qpx * sy - qpy * sx) / denom;
  const u = (qpx * dy - qpy * dx) / denom;
  if (t >= 0 && t < maxDist && u >= 0 && u <= 1) return t;
  return maxDist;
}

/**
 * Checks clean line-of-sight between two world points against station walls.
 */
export function hasLineOfSight(ax: number, ay: number, bx: number, by: number): boolean {
  const vx = bx - ax;
  const vy = by - ay;
  const dist = Math.hypot(vx, vy);
  if (dist < 1) return true;
  const dx = vx / dist;
  const dy = vy / dist;
  for (let i = 0; i < WALL_SEGMENTS.length; i++) {
    const s = WALL_SEGMENTS[i];
    if (intersectRaySegment(ax, ay, dx, dy, s.x1, s.y1, s.x2, s.y2, dist) < dist - 2) {
      return false;
    }
  }
  return true;
}

/**
 * Computes a reusable 72-ray visibility polygon around the player with zero allocations.
 */
export function computeVisibilityPolygon(
  ox: number,
  oy: number,
  radius: number
): { xs: Float32Array; ys: Float32Array; count: number } {
  const rPad = radius + 40;
  for (let i = 0; i < RAY_COUNT; i++) {
    const angle = (Math.PI * 2 * i) / RAY_COUNT;
    const dx = Math.cos(angle);
    const dy = Math.sin(angle);
    let best = radius;
    for (let j = 0; j < WALL_SEGMENTS.length; j++) {
      const s = WALL_SEGMENTS[j];
      // Cheap bounding-box reject before segment intersection
      if (
        (s.x1 < ox - rPad && s.x2 < ox - rPad) ||
        (s.x1 > ox + rPad && s.x2 > ox + rPad) ||
        (s.y1 < oy - rPad && s.y2 < oy - rPad) ||
        (s.y1 > oy + rPad && s.y2 > oy + rPad)
      ) {
        continue;
      }
      const d = intersectRaySegment(ox, oy, dx, dy, s.x1, s.y1, s.x2, s.y2, best);
      if (d < best) best = d;
    }
    polyX[i] = ox + dx * best;
    polyY[i] = oy + dy * best;
  }
  return { xs: polyX, ys: polyY, count: RAY_COUNT };
}
