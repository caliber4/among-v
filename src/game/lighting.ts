import { DoorState } from '../types';
import { DOORS, WALL_SEGMENTS } from './mapData';

// Pre-allocated buffers for zero-GC vertex-targeted visibility polygon.
// Casting rays directly at wall & door endpoints (+/- eps) produces razor-sharp
// architectural shadow wedges around corners and doorways.
const MAX_ACTIVE_SEGS = 256;
const MAX_RAYS = 512;
const PERIMETER_RAYS = 40;
const EPS = 0.00045;

const segX1 = new Float32Array(MAX_ACTIVE_SEGS);
const segY1 = new Float32Array(MAX_ACTIVE_SEGS);
const segX2 = new Float32Array(MAX_ACTIVE_SEGS);
const segY2 = new Float32Array(MAX_ACTIVE_SEGS);

const rayAngles = new Float32Array(MAX_RAYS);
const rayOrder = new Int32Array(MAX_RAYS);
const polyX = new Float32Array(MAX_RAYS);
const polyY = new Float32Array(MAX_RAYS);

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

function intersectClosedDoors(
  ox: number,
  oy: number,
  dx: number,
  dy: number,
  maxDist: number,
  doors?: readonly DoorState[]
): number {
  if (!doors) return maxDist;
  let best = maxDist;
  for (let i = 0; i < doors.length; i++) {
    const ds = doors[i];
    if (!ds.closed && ds.progress < 0.6) continue;
    const def = DOORS[i];
    if (!def) continue;
    const x1 = def.vertical ? def.x + def.w / 2 : def.x;
    const y1 = def.vertical ? def.y : def.y + def.h / 2;
    const x2 = def.vertical ? def.x + def.w / 2 : def.x + def.w;
    const y2 = def.vertical ? def.y + def.h : def.y + def.h / 2;
    const d = intersectRaySegment(ox, oy, dx, dy, x1, y1, x2, y2, best);
    if (d < best) best = d;
  }
  return best;
}

/**
 * Checks clean line-of-sight between two world points against station walls and sealed doors.
 */
export function hasLineOfSight(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  doors?: readonly DoorState[]
): boolean {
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
  if (intersectClosedDoors(ax, ay, dx, dy, dist, doors) < dist - 2) {
    return false;
  }
  return true;
}

/**
 * Computes a sharp vertex-targeted 2D visibility polygon around the player
 * with zero heap allocations per frame.
 */
export function computeVisibilityPolygon(
  ox: number,
  oy: number,
  radius: number,
  doors?: readonly DoorState[]
): { xs: Float32Array; ys: Float32Array; count: number } {
  const rPad = radius + 48;
  const rPadSq = rPad * rPad;
  let segCount = 0;
  let rayCount = 0;

  const pushAngle = (ang: number): void => {
    if (rayCount >= MAX_RAYS) return;
    rayAngles[rayCount] = ang;
    rayOrder[rayCount] = rayCount;
    rayCount++;
  };

  // Uniform outer perimeter rays keep circular vision boundary smooth
  for (let i = 0; i < PERIMETER_RAYS; i++) {
    pushAngle(-Math.PI + (Math.PI * 2 * i) / PERIMETER_RAYS);
  }

  // Gather nearby wall segments and aim rays directly at their corners
  for (let j = 0; j < WALL_SEGMENTS.length; j++) {
    const s = WALL_SEGMENTS[j];
    if (
      (s.x1 < ox - rPad && s.x2 < ox - rPad) ||
      (s.x1 > ox + rPad && s.x2 > ox + rPad) ||
      (s.y1 < oy - rPad && s.y2 < oy - rPad) ||
      (s.y1 > oy + rPad && s.y2 > oy + rPad)
    ) {
      continue;
    }
    if (segCount < MAX_ACTIVE_SEGS) {
      segX1[segCount] = s.x1;
      segY1[segCount] = s.y1;
      segX2[segCount] = s.x2;
      segY2[segCount] = s.y2;
      segCount++;
    }
    const d1x = s.x1 - ox;
    const d1y = s.y1 - oy;
    if (d1x * d1x + d1y * d1y <= rPadSq && rayCount + 3 < MAX_RAYS) {
      const a = Math.atan2(d1y, d1x);
      pushAngle(a - EPS);
      pushAngle(a);
      pushAngle(a + EPS);
    }
    const d2x = s.x2 - ox;
    const d2y = s.y2 - oy;
    if (d2x * d2x + d2y * d2y <= rPadSq && rayCount + 3 < MAX_RAYS) {
      const a = Math.atan2(d2y, d2x);
      pushAngle(a - EPS);
      pushAngle(a);
      pushAngle(a + EPS);
    }
  }

  // Include active closed doors in both occluders and corner rays
  if (doors) {
    for (let i = 0; i < doors.length; i++) {
      const ds = doors[i];
      if (!ds.closed && ds.progress < 0.6) continue;
      const def = DOORS[i];
      if (!def) continue;
      const x1 = def.vertical ? def.x + def.w / 2 : def.x;
      const y1 = def.vertical ? def.y : def.y + def.h / 2;
      const x2 = def.vertical ? def.x + def.w / 2 : def.x + def.w;
      const y2 = def.vertical ? def.y + def.h : def.y + def.h / 2;
      if (segCount < MAX_ACTIVE_SEGS) {
        segX1[segCount] = x1;
        segY1[segCount] = y1;
        segX2[segCount] = x2;
        segY2[segCount] = y2;
        segCount++;
      }
      if (rayCount + 6 < MAX_RAYS) {
        const a1 = Math.atan2(y1 - oy, x1 - ox);
        pushAngle(a1 - EPS);
        pushAngle(a1 + EPS);
        const a2 = Math.atan2(y2 - oy, x2 - ox);
        pushAngle(a2 - EPS);
        pushAngle(a2 + EPS);
      }
    }
  }

  // In-place insertion sort over rayOrder (fast for ~120-260 rays, zero GC)
  for (let i = 1; i < rayCount; i++) {
    const idx = rayOrder[i];
    const ang = rayAngles[idx];
    let j = i - 1;
    while (j >= 0 && rayAngles[rayOrder[j]] > ang) {
      rayOrder[j + 1] = rayOrder[j];
      j--;
    }
    rayOrder[j + 1] = idx;
  }

  // Cast sorted rays and deduplicate nearly identical angles
  let outCount = 0;
  let lastAngle = -999;
  for (let i = 0; i < rayCount; i++) {
    const ang = rayAngles[rayOrder[i]];
    if (ang - lastAngle < 0.00018) continue;
    lastAngle = ang;
    const dx = Math.cos(ang);
    const dy = Math.sin(ang);
    let best = radius;
    for (let s = 0; s < segCount; s++) {
      const d = intersectRaySegment(ox, oy, dx, dy, segX1[s], segY1[s], segX2[s], segY2[s], best);
      if (d < best) best = d;
    }
    polyX[outCount] = ox + dx * best;
    polyY[outCount] = oy + dy * best;
    outCount++;
  }

  return { xs: polyX, ys: polyY, count: outCount };
}
