import { Vec2 } from '../types';
import { GRID_COLS, GRID_ROWS, GRID_SIZE, isGridWalkable } from './mapData';

const DIRS: ReadonlyArray<[number, number]> = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
];

// Reusable typed arrays for zero-allocation BFS pathfinding across 24+ hours
const TOTAL = GRID_COLS * GRID_ROWS;
const visited = new Uint32Array(TOTAL);
const parent = new Int32Array(TOTAL);
const queue = new Int32Array(TOTAL);
let stamp = 0;

function toCell(x: number, y: number): [number, number] {
  const cx = Number.isFinite(x) ? Math.floor(x / GRID_SIZE) : 0;
  const cy = Number.isFinite(y) ? Math.floor(y / GRID_SIZE) : 0;
  return [
    Math.max(0, Math.min(GRID_COLS - 1, cx)),
    Math.max(0, Math.min(GRID_ROWS - 1, cy)),
  ];
}

function findNearestWalkable(col: number, row: number): [number, number] {
  if (isGridWalkable(col, row)) return [col, row];
  for (let rad = 1; rad <= 5; rad++) {
    for (let dy = -rad; dy <= rad; dy++) {
      for (let dx = -rad; dx <= rad; dx++) {
        const nc = col + dx;
        const nr = row + dy;
        if (isGridWalkable(nc, nr)) return [nc, nr];
      }
    }
  }
  return [col, row];
}

/**
 * Fast zero-GC grid BFS returning world-space waypoints (decimated for smooth AI steering).
 */
export function findPath(startX: number, startY: number, goalX: number, goalY: number): Vec2[] {
  const [sc0, sr0] = toCell(startX, startY);
  const [gc0, gr0] = toCell(goalX, goalY);
  const [sc, sr] = findNearestWalkable(sc0, sr0);
  const [gc, gr] = findNearestWalkable(gc0, gr0);

  const startIdx = sr * GRID_COLS + sc;
  const goalIdx = gr * GRID_COLS + gc;
  if (startIdx === goalIdx) {
    return [{ x: goalX, y: goalY }];
  }

  stamp = (stamp + 1) >>> 0;
  if (stamp === 0) {
    visited.fill(0);
    stamp = 1;
  }

  let head = 0;
  let tail = 0;
  queue[tail++] = startIdx;
  visited[startIdx] = stamp;
  parent[startIdx] = -1;

  let found = false;
  while (head < tail) {
    const cur = queue[head++];
    if (cur === goalIdx) {
      found = true;
      break;
    }
    const c = cur % GRID_COLS;
    const r = (cur - c) / GRID_COLS;
    for (let i = 0; i < 4; i++) {
      const nc = c + DIRS[i][0];
      const nr = r + DIRS[i][1];
      if (!isGridWalkable(nc, nr)) continue;
      const nIdx = nr * GRID_COLS + nc;
      if (visited[nIdx] === stamp) continue;
      visited[nIdx] = stamp;
      parent[nIdx] = cur;
      queue[tail++] = nIdx;
    }
  }

  if (!found) {
    return [{ x: goalX, y: goalY }];
  }

  const raw: Array<{ c: number; r: number }> = [];
  let cur = goalIdx;
  while (cur !== -1 && cur !== startIdx) {
    const c = cur % GRID_COLS;
    const r = (cur - c) / GRID_COLS;
    raw.push({ c, r });
    cur = parent[cur];
  }
  raw.reverse();

  // Keep every 2nd waypoint while preserving turn points that avoid cutting unwalkable corners
  const out: Vec2[] = [];
  if (raw.length > 0) {
    out.push({
      x: raw[0].c * GRID_SIZE + GRID_SIZE / 2,
      y: raw[0].r * GRID_SIZE + GRID_SIZE / 2,
    });
    let prev = raw[0];
    for (let i = 2; i < raw.length; i += 2) {
      const cell = raw[i];
      if (prev.c !== cell.c && prev.r !== cell.r) {
        if (!isGridWalkable(prev.c, cell.r) || !isGridWalkable(cell.c, prev.r)) {
          const mid = raw[i - 1];
          out.push({
            x: mid.c * GRID_SIZE + GRID_SIZE / 2,
            y: mid.r * GRID_SIZE + GRID_SIZE / 2,
          });
        }
      }
      out.push({
        x: cell.c * GRID_SIZE + GRID_SIZE / 2,
        y: cell.r * GRID_SIZE + GRID_SIZE / 2,
      });
      prev = cell;
    }
  }
  out.push({ x: goalX, y: goalY });
  return out;
}
