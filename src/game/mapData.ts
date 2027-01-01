import {
  CameraDef,
  ConsoleDef,
  DoorDef,
  DoorState,
  PropDef,
  Rect,
  RoomDef,
  SabotageDef,
  TaskStationDef,
  VentDef,
  WallSegment,
} from '../types';

export const WORLD_W = 2400;
export const WORLD_H = 1520;
export const PLAYER_RADIUS = 21;
export const GRID_SIZE = 40;
export const EMERGENCY_POS = { x: 1200, y: 720 };
export const EMERGENCY_RADIUS = 88;
export const INTERACT_RADIUS = 92;
export const REPORT_RADIUS = 128;
export const ELIMINATE_RADIUS = 104;

export const ROOMS: readonly RoomDef[] = [
  {
    id: 'atrium',
    name: 'ATRIUM',
    rect: { x: 860, y: 420, w: 680, h: 540 },
    floorColor: '#485260',
    floorAccent: '#556171',
    labelPos: { x: 1200, y: 468 },
    tileStyle: 'diag',
  },
  {
    id: 'engine',
    name: 'THRUSTERS',
    rect: { x: 200, y: 100, w: 500, h: 280 },
    floorColor: '#3f4252',
    floorAccent: '#52576b',
    labelPos: { x: 450, y: 142 },
    tileStyle: 'stripe',
  },
  {
    id: 'bridge',
    name: 'BRIDGE',
    rect: { x: 1680, y: 100, w: 520, h: 360 },
    floorColor: '#2c4c5d',
    floorAccent: '#396277',
    labelPos: { x: 1940, y: 142 },
    tileStyle: 'hex',
  },
  {
    id: 'medbay',
    name: 'MEDBAY',
    rect: { x: 200, y: 500, w: 480, h: 420 },
    floorColor: '#c3d5d7',
    floorAccent: '#a9c1c4',
    labelPos: { x: 440, y: 542 },
    tileStyle: 'grid',
  },
  {
    id: 'lab',
    name: 'BIOSCI',
    rect: { x: 1700, y: 560, w: 500, h: 400 },
    floorColor: '#315149',
    floorAccent: '#3f685e',
    labelPos: { x: 1950, y: 602 },
    tileStyle: 'panel',
  },
  {
    id: 'power',
    name: 'POWER',
    rect: { x: 200, y: 1060, w: 500, h: 340 },
    floorColor: '#4c463b',
    floorAccent: '#615847',
    labelPos: { x: 450, y: 1102 },
    tileStyle: 'stripe',
  },
  {
    id: 'reactor',
    name: 'CORE',
    rect: { x: 860, y: 1080, w: 540, h: 320 },
    floorColor: '#3c3152',
    floorAccent: '#4f406b',
    labelPos: { x: 1130, y: 1122 },
    tileStyle: 'hex',
  },
  {
    id: 'cargo',
    name: 'CARGO',
    rect: { x: 1580, y: 1080, w: 580, h: 320 },
    floorColor: '#584438',
    floorAccent: '#6c5446',
    labelPos: { x: 1870, y: 1122 },
    tileStyle: 'grid',
  },
];

// Wide, generous corridors connecting all rooms with zero pinch points
export const CORRIDORS: readonly Rect[] = [
  { x: 700, y: 200, w: 320, h: 120 },
  { x: 900, y: 300, w: 120, h: 140 },
  { x: 1380, y: 200, w: 320, h: 120 },
  { x: 1380, y: 300, w: 120, h: 140 },
  { x: 700, y: 180, w: 1000, h: 100 },
  { x: 380, y: 380, w: 120, h: 140 },
  { x: 660, y: 640, w: 220, h: 140 },
  { x: 1520, y: 640, w: 200, h: 140 },
  { x: 1880, y: 460, w: 120, h: 120 },
  { x: 380, y: 920, w: 120, h: 160 },
  { x: 700, y: 1180, w: 180, h: 120 },
  { x: 1130, y: 940, w: 140, h: 160 },
  { x: 1400, y: 1180, w: 200, h: 120 },
  { x: 1880, y: 960, w: 120, h: 140 },
];

export const DOORS: readonly DoorDef[] = [
  { id: 'd-atrium-w', x: 848, y: 640, w: 24, h: 140, vertical: true, roomId: 'atrium' },
  { id: 'd-atrium-e', x: 1528, y: 640, w: 24, h: 140, vertical: true, roomId: 'atrium' },
  { id: 'd-atrium-s', x: 1130, y: 948, w: 140, h: 24, vertical: false, roomId: 'atrium' },
  { id: 'd-med-pwr', x: 380, y: 988, w: 120, h: 24, vertical: false, roomId: 'medbay' },
  { id: 'd-core-w', x: 786, y: 1180, w: 24, h: 120, vertical: true, roomId: 'reactor' },
  { id: 'd-core-e', x: 1490, y: 1180, w: 24, h: 120, vertical: true, roomId: 'reactor' },
];

export const CAMERAS: readonly CameraDef[] = [
  { id: 'cam-west', label: 'CAM 01 - MED HALL', x: 740, y: 710, angle: Math.PI },
  { id: 'cam-east', label: 'CAM 02 - BIOSCI HALL', x: 1640, y: 710, angle: 0 },
  { id: 'cam-core', label: 'CAM 03 - CORE ENTRY', x: 1195, y: 1030, angle: Math.PI / 2 },
  { id: 'cam-upper', label: 'CAM 04 - UPPER TRANSIT', x: 1200, y: 230, angle: 0 },
];

export const CONSOLES: readonly ConsoleDef[] = [
  { id: 'con-sec-atrium', kind: 'security', label: 'CAMERAS', roomId: 'atrium', x: 960, y: 582 },
  { id: 'con-sec-bridge', kind: 'security', label: 'CAMERAS', roomId: 'bridge', x: 1755, y: 365 },
  { id: 'con-admin-bridge', kind: 'admin', label: 'SENSORS', roomId: 'bridge', x: 1900, y: 404 },
];

export const WALKABLE_RECTS: readonly Rect[] = [
  ...ROOMS.map((r) => r.rect),
  ...CORRIDORS,
];

export const PROPS: readonly PropDef[] = [
  // Atrium central table
  { id: 'atrium-table', roomId: 'atrium', kind: 'roundTable', x: 1132, y: 652, w: 136, h: 136, collides: true, accent: '#0ea5e9' },
  { id: 'atrium-plant-l', roomId: 'atrium', kind: 'planter', x: 900, y: 460, w: 72, h: 52, collides: true, accent: '#10b981' },
  { id: 'atrium-plant-r', roomId: 'atrium', kind: 'planter', x: 1428, y: 460, w: 72, h: 52, collides: true, accent: '#10b981' },
  { id: 'atrium-console-b', roomId: 'atrium', kind: 'console', x: 900, y: 868, w: 130, h: 52, collides: true, accent: '#38bdf8' },
  { id: 'atrium-console-r', roomId: 'atrium', kind: 'console', x: 1370, y: 868, w: 130, h: 52, collides: true, accent: '#22c55e' },

  // Thrusters
  { id: 'eng-tank-1', roomId: 'engine', kind: 'tank', x: 236, y: 148, w: 76, h: 96, collides: true, accent: '#f59e0b' },
  { id: 'eng-console', roomId: 'engine', kind: 'console', x: 520, y: 132, w: 140, h: 56, collides: true, accent: '#38bdf8' },

  // Bridge
  { id: 'brg-helm', roomId: 'bridge', kind: 'console', x: 1990, y: 210, w: 160, h: 90, collides: true, accent: '#14b8a6' },
  { id: 'brg-desk', roomId: 'bridge', kind: 'terminal', x: 1720, y: 136, w: 130, h: 54, collides: true, accent: '#38bdf8' },
  { id: 'brg-globe', roomId: 'bridge', kind: 'holoGlobe', x: 1850, y: 318, w: 68, h: 68, collides: true, accent: '#2dd4bf' },

  // MedBay
  { id: 'med-bed-1', roomId: 'medbay', kind: 'bed', x: 232, y: 560, w: 112, h: 56, collides: true, accent: '#2dd4bf' },
  { id: 'med-bed-2', roomId: 'medbay', kind: 'bed', x: 232, y: 650, w: 112, h: 56, collides: true, accent: '#2dd4bf' },
  { id: 'med-pod', roomId: 'medbay', kind: 'pod', x: 516, y: 782, w: 100, h: 100, collides: false, accent: '#22c55e' },

  // BioSci
  { id: 'lab-tank-1', roomId: 'lab', kind: 'tank', x: 2070, y: 610, w: 84, h: 92, collides: true, accent: '#10b981' },
  { id: 'lab-shelf', roomId: 'lab', kind: 'shelf', x: 1740, y: 856, w: 128, h: 56, collides: true, accent: '#8b5cf6' },

  // Power
  { id: 'pwr-console', roomId: 'power', kind: 'console', x: 236, y: 1120, w: 130, h: 58, collides: true, accent: '#f59e0b' },
  { id: 'pwr-shelf', roomId: 'power', kind: 'shelf', x: 500, y: 1304, w: 148, h: 52, collides: true, accent: '#eab308' },

  // Core
  { id: 'core-pillar', roomId: 'reactor', kind: 'reactorCore', x: 1070, y: 1185, w: 116, h: 116, collides: true, accent: '#06b6d4' },

  // Cargo
  { id: 'crg-crate-1', roomId: 'cargo', kind: 'crate', x: 1620, y: 1125, w: 84, h: 74, collides: true, accent: '#f97316' },
  { id: 'crg-crate-2', roomId: 'cargo', kind: 'crate', x: 1990, y: 1285, w: 98, h: 76, collides: true, accent: '#eab308' },
  { id: 'crg-conveyor', roomId: 'cargo', kind: 'conveyor', x: 1740, y: 1305, w: 200, h: 56, collides: true, accent: '#38bdf8' },
  { id: 'crg-terminal', roomId: 'cargo', kind: 'terminal', x: 2010, y: 1110, w: 118, h: 52, collides: true, accent: '#14b8a6' },
];

export const TASK_STATIONS: readonly TaskStationDef[] = [
  { id: 't-atrium-card', roomId: 'atrium', label: 'Keycard', kind: 'keycard', x: 1435, y: 830, common: true },
  { id: 't-atrium-debris', roomId: 'atrium', label: 'Clear Chute', kind: 'debris', x: 965, y: 830 },
  { id: 't-thrusters-fuel', roomId: 'engine', label: 'Fuel Cell', kind: 'fuel', x: 350, y: 215, visual: true },
  { id: 't-thrusters-wires', roomId: 'engine', label: 'Link Wires', kind: 'wires', x: 590, y: 215, common: true },
  { id: 't-bridge-dial', roomId: 'bridge', label: 'Tune Signal', kind: 'dial', x: 1945, y: 255 },
  { id: 't-bridge-seq', roomId: 'bridge', label: 'Nav Codes', kind: 'sequence', x: 1785, y: 222 },
  { id: 't-bridge-meteors', roomId: 'bridge', label: 'Meteor Shield', kind: 'meteors', x: 2065, y: 360, visual: true },
  { id: 't-medbay-seq', roomId: 'medbay', label: 'Bio Scan', kind: 'sequence', x: 566, y: 832, visual: true },
  { id: 't-medbay-wires', roomId: 'medbay', label: 'Med Wires', kind: 'wires', x: 565, y: 580 },
  { id: 't-medbay-centrifuge', roomId: 'medbay', label: 'Centrifuge', kind: 'centrifuge', x: 392, y: 690 },
  { id: 't-lab-dial', roomId: 'lab', label: 'Calibrate', kind: 'dial', x: 2010, y: 660 },
  { id: 't-lab-fuel', roomId: 'lab', label: 'Bio Fluid', kind: 'fuel', x: 1804, y: 816 },
  { id: 't-lab-signal', roomId: 'lab', label: 'Wave Sync', kind: 'signal', x: 1860, y: 655 },
  { id: 't-power-switches', roomId: 'power', label: 'Breakers', kind: 'switches', x: 300, y: 1212 },
  { id: 't-power-wires', roomId: 'power', label: 'Grid Wires', kind: 'wires', x: 575, y: 1265 },
  { id: 't-core-switches', roomId: 'reactor', label: 'Core Locks', kind: 'switches', x: 960, y: 1245 },
  { id: 't-core-dial', roomId: 'reactor', label: 'Phase Sync', kind: 'dial', x: 1280, y: 1245 },
  { id: 't-cargo-debris', roomId: 'cargo', label: 'Sort Cargo', kind: 'debris', x: 1765, y: 1200 },
  { id: 't-cargo-card', roomId: 'cargo', label: 'Pass Swipe', kind: 'keycard', x: 2065, y: 1190 },
];

export const VENTS: readonly VentDef[] = [
  { id: 'v-engine', roomId: 'engine', x: 260, y: 318, linksTo: ['v-medbay', 'v-bridge'] },
  { id: 'v-medbay', roomId: 'medbay', x: 280, y: 840, linksTo: ['v-engine', 'v-power'] },
  { id: 'v-power', roomId: 'power', x: 635, y: 1125, linksTo: ['v-medbay', 'v-core'] },
  { id: 'v-core', roomId: 'reactor', x: 930, y: 1345, linksTo: ['v-power', 'v-cargo'] },
  { id: 'v-cargo', roomId: 'cargo', x: 1660, y: 1340, linksTo: ['v-core', 'v-lab'] },
  { id: 'v-lab', roomId: 'lab', x: 2130, y: 895, linksTo: ['v-cargo', 'v-bridge'] },
  { id: 'v-bridge', roomId: 'bridge', x: 2130, y: 400, linksTo: ['v-lab', 'v-engine'] },
];

export const SABOTAGES: Record<'lights' | 'reactor' | 'comms', SabotageDef> = {
  lights: {
    id: 'lights',
    label: 'LIGHTS OUT',
    fixRoomId: 'power',
    fixX: 300,
    fixY: 1212,
    kind: 'switches',
  },
  reactor: {
    id: 'reactor',
    label: 'CORE ALERT',
    fixRoomId: 'reactor',
    fixX: 985,
    fixY: 1320,
    fixB: { x: 1275, y: 1320, roomId: 'reactor' },
    kind: 'sequence',
    countdown: 38,
  },
  comms: {
    id: 'comms',
    label: 'COMMS DOWN',
    fixRoomId: 'bridge',
    fixX: 1872,
    fixY: 196,
    kind: 'signal',
  },
};

export const SPAWN_POINTS = [
  { x: 1060, y: 630 },
  { x: 1200, y: 585 },
  { x: 1340, y: 630 },
  { x: 1380, y: 740 },
  { x: 1330, y: 840 },
  { x: 1200, y: 870 },
  { x: 1070, y: 840 },
  { x: 1020, y: 740 },
  { x: 1120, y: 590 },
  { x: 1280, y: 590 },
];

export const GRID_COLS = Math.ceil(WORLD_W / GRID_SIZE);
export const GRID_ROWS = Math.ceil(WORLD_H / GRID_SIZE);
export const WALK_GRID: Uint8Array = new Uint8Array(GRID_COLS * GRID_ROWS);
export const WALL_SEGMENTS: WallSegment[] = [];

function rectContains(r: Rect, x: number, y: number, pad = 0): boolean {
  return x >= r.x + pad && x <= r.x + r.w - pad && y >= r.y + pad && y <= r.y + r.h - pad;
}

export function isPointInFloor(x: number, y: number): boolean {
  for (let i = 0; i < WALKABLE_RECTS.length; i++) {
    const r = WALKABLE_RECTS[i];
    if (x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h) return true;
  }
  return false;
}

export function doorOverlapDepth(
  x: number,
  y: number,
  radius: number,
  doors?: readonly DoorState[]
): number {
  if (!doors) return 0;
  const r = radius * 0.7;
  let maxDepth = 0;
  for (let i = 0; i < doors.length; i++) {
    const ds = doors[i];
    if (!ds.closed && ds.progress < 0.4) continue;
    const def = DOORS[i];
    if (!def) continue;
    const ox = Math.min(x + r - def.x, def.x + def.w - (x - r));
    const oy = Math.min(y + r - def.y, def.y + def.h - (y - r));
    if (ox > 0 && oy > 0) {
      const depth = Math.min(ox, oy);
      if (depth > maxDepth) maxDepth = depth;
    }
  }
  return maxDepth;
}

export function isPointBlockedByDoor(
  x: number,
  y: number,
  radius: number,
  doors?: readonly DoorState[]
): boolean {
  return doorOverlapDepth(x, y, radius, doors) > 0;
}

export function isPointWalkable(
  x: number,
  y: number,
  radius = PLAYER_RADIUS,
  doors?: readonly DoorState[]
): boolean {
  const d = radius * 0.72;
  const pts: Array<[number, number]> = [
    [x, y],
    [x - radius, y],
    [x + radius, y],
    [x, y - radius],
    [x, y + radius],
    [x - d, y - d],
    [x + d, y - d],
    [x - d, y + d],
    [x + d, y + d],
  ];
  for (let i = 0; i < pts.length; i++) {
    if (!isPointInFloor(pts[i][0], pts[i][1])) return false;
  }
  if (isPointBlockedByDoor(x, y, radius, doors)) return false;

  for (let i = 0; i < PROPS.length; i++) {
    const p = PROPS[i];
    if (!p.collides) continue;
    if (p.kind === 'roundTable' || p.kind === 'reactorCore' || p.kind === 'holoGlobe') {
      const cx = p.x + p.w / 2;
      const cy = p.y + p.h / 2;
      const pr = p.w / 2;
      const dx = x - cx;
      const dy = y - cy;
      if (dx * dx + dy * dy < (pr + radius * 0.72) ** 2) return false;
    } else {
      if (
        x + radius * 0.72 > p.x &&
        x - radius * 0.72 < p.x + p.w &&
        y + radius * 0.72 > p.y &&
        y - radius * 0.72 < p.y + p.h
      ) {
        return false;
      }
    }
  }
  return true;
}

export function getRoomAt(x: number, y: number): RoomDef | null {
  for (let i = 0; i < ROOMS.length; i++) {
    if (rectContains(ROOMS[i].rect, x, y, 0)) return ROOMS[i];
  }
  return null;
}

export function getRoomById(id: string): RoomDef | undefined {
  return ROOMS.find((r) => r.id === id);
}

export function getStationById(id: string): TaskStationDef | undefined {
  return TASK_STATIONS.find((s) => s.id === id);
}

export function getVentById(id: string): VentDef | undefined {
  return VENTS.find((v) => v.id === id);
}

export function isGridWalkable(col: number, row: number): boolean {
  if (col < 0 || row < 0 || col >= GRID_COLS || row >= GRID_ROWS) return false;
  return WALK_GRID[row * GRID_COLS + col] === 1;
}

(function buildGeometry() {
  for (let r = 0; r < GRID_ROWS; r++) {
    for (let c = 0; c < GRID_COLS; c++) {
      const cx = c * GRID_SIZE + GRID_SIZE / 2;
      const cy = r * GRID_SIZE + GRID_SIZE / 2;
      WALK_GRID[r * GRID_COLS + c] = isPointWalkable(cx, cy, PLAYER_RADIUS) ? 1 : 0;
    }
  }

  // Extract wall segments on a fine 10px mask using half-open bounds so every
  // segment aligns exactly with rendered room and corridor boundaries.
  const WALL_GRID = 10;
  const wallCols = Math.ceil(WORLD_W / WALL_GRID);
  const wallRows = Math.ceil(WORLD_H / WALL_GRID);
  const floorMask = new Uint8Array(wallCols * wallRows);
  for (let i = 0; i < WALKABLE_RECTS.length; i++) {
    const rect = WALKABLE_RECTS[i];
    const c0 = Math.max(0, Math.floor(rect.x / WALL_GRID));
    const c1 = Math.min(wallCols, Math.ceil((rect.x + rect.w) / WALL_GRID));
    const r0 = Math.max(0, Math.floor(rect.y / WALL_GRID));
    const r1 = Math.min(wallRows, Math.ceil((rect.y + rect.h) / WALL_GRID));
    for (let r = r0; r < r1; r++) {
      const cy = r * WALL_GRID + WALL_GRID * 0.5;
      if (cy < rect.y || cy >= rect.y + rect.h) continue;
      for (let c = c0; c < c1; c++) {
        const cx = c * WALL_GRID + WALL_GRID * 0.5;
        if (cx >= rect.x && cx < rect.x + rect.w) {
          floorMask[r * wallCols + c] = 1;
        }
      }
    }
  }

  const isFloorCell = (c: number, r: number): boolean => {
    if (c < 0 || r < 0 || c >= wallCols || r >= wallRows) return false;
    return floorMask[r * wallCols + c] === 1;
  };

  for (let r = 0; r <= wallRows; r++) {
    let startTop = -1;
    let startBot = -1;
    for (let c = 0; c <= wallCols; c++) {
      const above = isFloorCell(c, r - 1);
      const below = isFloorCell(c, r);
      const topEdge = above && !below;
      const botEdge = !above && below;
      if (topEdge && startTop === -1) startTop = c;
      if (!topEdge && startTop !== -1) {
        WALL_SEGMENTS.push({ x1: startTop * WALL_GRID, y1: r * WALL_GRID, x2: c * WALL_GRID, y2: r * WALL_GRID });
        startTop = -1;
      }
      if (botEdge && startBot === -1) startBot = c;
      if (!botEdge && startBot !== -1) {
        WALL_SEGMENTS.push({ x1: startBot * WALL_GRID, y1: r * WALL_GRID, x2: c * WALL_GRID, y2: r * WALL_GRID });
        startBot = -1;
      }
    }
  }

  for (let c = 0; c <= wallCols; c++) {
    let startLeft = -1;
    let startRight = -1;
    for (let r = 0; r <= wallRows; r++) {
      const left = isFloorCell(c - 1, r);
      const right = isFloorCell(c, r);
      const leftEdge = left && !right;
      const rightEdge = !left && right;
      if (leftEdge && startLeft === -1) startLeft = r;
      if (!leftEdge && startLeft !== -1) {
        WALL_SEGMENTS.push({ x1: c * WALL_GRID, y1: startLeft * WALL_GRID, x2: c * WALL_GRID, y2: r * WALL_GRID });
        startLeft = -1;
      }
      if (rightEdge && startRight === -1) startRight = r;
      if (!rightEdge && startRight !== -1) {
        WALL_SEGMENTS.push({ x1: c * WALL_GRID, y1: startRight * WALL_GRID, x2: c * WALL_GRID, y2: r * WALL_GRID });
        startRight = -1;
      }
    }
  }
})();
