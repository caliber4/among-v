/**
 * Authoritative Among V WebSocket Multiplayer Server.
 * Features:
 * - HTTP GET /health endpoint on the same PORT for cloud host readiness checks
 * - 4-character room codes, unique suit auto-pick, session reconnect tokens
 * - Host controls (update_settings, kick_player, return_lobby) + auto host migration
 * - Server-side role & subrole (Medic/Engineer/Noisemaker/Shapeshifter) assignment with role secrecy
 * - Exact station coordinates matching src/game/mapData.ts (lights, reactor A/B, comms, tasks, vents)
 * - Validated move (speed-clamped), task_complete (against assigned tasks), eliminate, report, emergency
 * - Sabotage cooldowns, Ghost Impostor sabotage, Engineer 12s vent timer, Shapeshifter 12s morph revert
 * - Noisemaker alert beacons, confirmEjects impostorsRemaining, authoritative server bot AI
 * - Per-socket rate limiting, heartbeat ping/pong, lobby chat, 20m stale-room cleanup
 *
 * Run with: npm run server
 */
import crypto from 'node:crypto';
import http from 'node:http';
import { WebSocketServer } from 'ws';
import { chooseBotVote, emitBotStatements, observeBots, prepareBotMeeting, recordBotElimination, recordBotVent, recordBotVisual, resetBotRound } from './bot-deduction.mjs';

const PORT = Number(process.env.PORT || 8787);
const MAX_ROOMS = 200;
const MAX_CONNECTIONS = 1000;
const RESULTS_AUTO_RESET_MS = 20000;
const STALE_ROOM_MS = 1000 * 60 * 20;
const HEARTBEAT_INTERVAL_MS = 15000;
const CLEANUP_INTERVAL_MS = 60000;
const RATE_LIMIT_WINDOW_MS = 1000;
const MAX_MSGS_PER_WINDOW = 40;

const MEETING_BANNER_MS = 1600;
const VOTE_REVEAL_MS = 2500;
const EJECTION_MS = 4200;
const DOOR_SEAL_MS = 10000;
const NOISEMAKER_ALERT_MS = 6000;
const SHAPESHIFT_MS = 12000;
const SHAPESHIFT_CD_MS = 20000;
const ENGINEER_VENT_MS = 12000;
const ENGINEER_VENT_CD_MS = 18000;
const SABOTAGE_CD_MS = 22000;
const DOOR_CD_MS = 26000;
const CHAT_COOLDOWN_MS = 650;
const EMERGENCY_POS = { x: 1200, y: 720 };
const EMERGENCY_RADIUS = 88;
const BASE_SPEED = 240;

const BOT_NAMES = ['Nova', 'Orin', 'Vega', 'Kestrel', 'Luma', 'Taro', 'Sora', 'Miro', 'Juno', 'Aero'];
const VALID_VISORS = new Set(['sky', 'gold', 'rose', 'mint', 'violet']);
const VALID_BADGES = new Set(['solid', 'outline', 'glow']);
const VALID_HATS = new Set(['auto', 'none', 'antenna', 'crown', 'sprout', 'cap', 'halo', 'beanie', 'star', 'orbit', 'captain']);
const VALID_CARDS = new Set(['ivory', 'stripes', 'stars', 'grid', 'hazard', 'circuit']);
const CARD_LIST = ['ivory', 'stripes', 'stars', 'grid', 'hazard', 'circuit'];
const VALID_ICONS = new Set(['question', 'check', 'cross', 'alert', 'eye', 'shield', 'arrow', 'bolt', 'search', 'heart']);

const WORLD_W = 2400;
const WORLD_H = 1520;
const GRID_SIZE = 40;
const GRID_COLS = Math.ceil(WORLD_W / GRID_SIZE);
const GRID_ROWS = Math.ceil(WORLD_H / GRID_SIZE);

const ROOMS = [
  { id: 'atrium', name: 'ATRIUM', x: 860, y: 420, w: 680, h: 540 },
  { id: 'engine', name: 'THRUSTERS', x: 200, y: 100, w: 500, h: 280 },
  { id: 'bridge', name: 'BRIDGE', x: 1680, y: 100, w: 520, h: 360 },
  { id: 'medbay', name: 'MEDBAY', x: 200, y: 500, w: 480, h: 420 },
  { id: 'lab', name: 'BIOSCI', x: 1700, y: 560, w: 500, h: 400 },
  { id: 'power', name: 'POWER', x: 200, y: 1060, w: 500, h: 340 },
  { id: 'reactor', name: 'CORE', x: 860, y: 1080, w: 540, h: 320 },
  { id: 'cargo', name: 'CARGO', x: 1580, y: 1080, w: 580, h: 320 },
];

const CORRIDORS = [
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

const DOORS = [
  { id: 'd-atrium-w', x: 848, y: 640, w: 24, h: 140 },
  { id: 'd-atrium-e', x: 1528, y: 640, w: 24, h: 140 },
  { id: 'd-atrium-s', x: 1130, y: 948, w: 140, h: 24 },
  { id: 'd-med-pwr', x: 380, y: 988, w: 120, h: 24 },
  { id: 'd-core-w', x: 786, y: 1180, w: 24, h: 120 },
  { id: 'd-core-e', x: 1490, y: 1180, w: 24, h: 120 },
];

// Mirrors colliding PROPS from src/game/mapData.ts
const PROPS = [
  { kind: 'roundTable', x: 1132, y: 652, w: 136, h: 136 },
  { kind: 'planter', x: 900, y: 460, w: 72, h: 52 },
  { kind: 'planter', x: 1428, y: 460, w: 72, h: 52 },
  { kind: 'console', x: 900, y: 868, w: 130, h: 52 },
  { kind: 'console', x: 1370, y: 868, w: 130, h: 52 },
  { kind: 'tank', x: 236, y: 148, w: 76, h: 96 },
  { kind: 'console', x: 520, y: 132, w: 140, h: 56 },
  { kind: 'console', x: 1990, y: 210, w: 160, h: 90 },
  { kind: 'terminal', x: 1720, y: 136, w: 130, h: 54 },
  { kind: 'holoGlobe', x: 1850, y: 318, w: 68, h: 68 },
  { kind: 'bed', x: 232, y: 560, w: 112, h: 56 },
  { kind: 'bed', x: 232, y: 650, w: 112, h: 56 },
  { kind: 'tank', x: 2070, y: 610, w: 84, h: 92 },
  { kind: 'shelf', x: 1740, y: 856, w: 128, h: 56 },
  { kind: 'console', x: 236, y: 1120, w: 130, h: 58 },
  { kind: 'shelf', x: 500, y: 1304, w: 148, h: 52 },
  { kind: 'reactorCore', x: 1070, y: 1185, w: 116, h: 116 },
  { kind: 'crate', x: 1620, y: 1125, w: 84, h: 74 },
  { kind: 'crate', x: 1990, y: 1285, w: 98, h: 76 },
  { kind: 'conveyor', x: 1740, y: 1305, w: 200, h: 56 },
  { kind: 'terminal', x: 2010, y: 1110, w: 118, h: 52 },
];

const WALKABLE_RECTS = [...ROOMS, ...CORRIDORS];
const WALK_GRID = new Uint8Array(GRID_COLS * GRID_ROWS);
for (let r = 0; r < GRID_ROWS; r++) {
  for (let c = 0; c < GRID_COLS; c++) {
    const cx = c * GRID_SIZE + GRID_SIZE / 2;
    const cy = r * GRID_SIZE + GRID_SIZE / 2;
    if (isPointWalkable(cx, cy, false, 21)) WALK_GRID[r * GRID_COLS + c] = 1;
  }
}

const bfsVisited = new Uint32Array(GRID_COLS * GRID_ROWS);
const bfsParent = new Int32Array(GRID_COLS * GRID_ROWS);
const bfsQueue = new Int32Array(GRID_COLS * GRID_ROWS);
let bfsStamp = 1;

function isPointInFloor(x, y) {
  for (let i = 0; i < WALKABLE_RECTS.length; i++) {
    const r = WALKABLE_RECTS[i];
    if (x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h) return true;
  }
  return false;
}

// The 10px floor boundary mask matches the client renderer's line-of-sight walls.
const SIGHT_GRID = 10;
const sightCols = Math.ceil(WORLD_W / SIGHT_GRID);
const sightRows = Math.ceil(WORLD_H / SIGHT_GRID);
const sightFloor = new Uint8Array(sightCols * sightRows);
for (let row = 0; row < sightRows; row++) {
  for (let col = 0; col < sightCols; col++) {
    sightFloor[row * sightCols + col] = isPointInFloor(col * SIGHT_GRID + 5, row * SIGHT_GRID + 5) ? 1 : 0;
  }
}
const sightCell = (col, row) => col >= 0 && row >= 0 && col < sightCols && row < sightRows && sightFloor[row * sightCols + col] === 1;
const sightWalls = [];
for (let row = 0; row <= sightRows; row++) {
  let start = -1;
  for (let col = 0; col <= sightCols; col++) {
    const edge = col < sightCols && sightCell(col, row - 1) !== sightCell(col, row);
    if (edge && start < 0) start = col;
    if (!edge && start >= 0) { sightWalls.push([start * SIGHT_GRID, row * SIGHT_GRID, col * SIGHT_GRID, row * SIGHT_GRID]); start = -1; }
  }
}
for (let col = 0; col <= sightCols; col++) {
  let start = -1;
  for (let row = 0; row <= sightRows; row++) {
    const edge = row < sightRows && sightCell(col - 1, row) !== sightCell(col, row);
    if (edge && start < 0) start = row;
    if (!edge && start >= 0) { sightWalls.push([col * SIGHT_GRID, start * SIGHT_GRID, col * SIGHT_GRID, row * SIGHT_GRID]); start = -1; }
  }
}

function hasBotLineOfSight(ax, ay, bx, by, room, now) {
  const vx = bx - ax, vy = by - ay;
  const distance = Math.hypot(vx, vy);
  if (distance < 1) return true;
  const dx = vx / distance, dy = vy / distance;
  const blocked = (x1, y1, x2, y2) => {
    const sx = x2 - x1, sy = y2 - y1;
    const denominator = dx * sy - dy * sx;
    if (Math.abs(denominator) < 1e-6) return false;
    const qx = x1 - ax, qy = y1 - ay;
    const t = (qx * sy - qy * sx) / denominator;
    const u = (qx * dy - qy * dx) / denominator;
    return t >= 0 && t < distance - 2 && u >= 0 && u <= 1;
  };
  for (const wall of sightWalls) if (blocked(...wall)) return false;
  if (now < (room.doorsClosedUntil || 0)) {
    for (const door of DOORS) {
      const vertical = door.w < door.h;
      if (blocked(vertical ? door.x + door.w / 2 : door.x, vertical ? door.y : door.y + door.h / 2,
        vertical ? door.x + door.w / 2 : door.x + door.w, vertical ? door.y + door.h : door.y + door.h / 2)) return false;
    }
  }
  return true;
}

function markVentAnimation(room, ventId, now) {
  room.ventEvents ??= new Map();
  room.ventEvents.set(ventId, now + 550);
}

function isPointBlockedByDoor(x, y, radius, doorsClosed) {
  if (!doorsClosed) return false;
  for (let i = 0; i < DOORS.length; i++) {
    const d = DOORS[i];
    if (x + radius > d.x && x - radius < d.x + d.w && y + radius > d.y && y - radius < d.y + d.h) {
      return true;
    }
  }
  return false;
}

function isPointWalkable(x, y, doorsClosed, radius = 21) {
  const d = radius * 0.72;
  const pts = [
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
  if (isPointBlockedByDoor(x, y, radius, doorsClosed)) return false;
  const rPad = radius * 0.72;
  for (let i = 0; i < PROPS.length; i++) {
    const p = PROPS[i];
    if (p.kind === 'roundTable' || p.kind === 'reactorCore' || p.kind === 'holoGlobe') {
      const cx = p.x + p.w / 2;
      const cy = p.y + p.h / 2;
      const pr = p.w / 2;
      const dx = x - cx;
      const dy = y - cy;
      if (dx * dx + dy * dy < (pr + rPad) ** 2) return false;
    } else if (x + rPad > p.x && x - rPad < p.x + p.w && y + rPad > p.y && y - rPad < p.y + p.h) {
      return false;
    }
  }
  return true;
}

function findNearestWalkableCell(col, row) {
  const c0 = clamp(col, 0, GRID_COLS - 1);
  const r0 = clamp(row, 0, GRID_ROWS - 1);
  if (WALK_GRID[r0 * GRID_COLS + c0]) return r0 * GRID_COLS + c0;
  for (let rad = 1; rad <= 5; rad++) {
    for (let dr = -rad; dr <= rad; dr++) {
      for (let dc = -rad; dc <= rad; dc++) {
        const rr = r0 + dr;
        const cc = c0 + dc;
        if (rr >= 0 && rr < GRID_ROWS && cc >= 0 && cc < GRID_COLS && WALK_GRID[rr * GRID_COLS + cc]) {
          return rr * GRID_COLS + cc;
        }
      }
    }
  }
  return r0 * GRID_COLS + c0;
}

function findPathServer(sx, sy, gx, gy) {
  const start = findNearestWalkableCell(Math.floor(sx / GRID_SIZE), Math.floor(sy / GRID_SIZE));
  const goal = findNearestWalkableCell(Math.floor(gx / GRID_SIZE), Math.floor(gy / GRID_SIZE));
  if (start === goal) return [{ x: gx, y: gy }];

  bfsStamp++;
  let head = 0;
  let tail = 0;
  bfsQueue[tail++] = start;
  bfsVisited[start] = bfsStamp;
  bfsParent[start] = -1;

  const dirs = [1, -1, GRID_COLS, -GRID_COLS];
  let found = false;
  while (head < tail) {
    const cur = bfsQueue[head++];
    if (cur === goal) {
      found = true;
      break;
    }
    const cc = cur % GRID_COLS;
    for (let i = 0; i < 4; i++) {
      const next = cur + dirs[i];
      if (next < 0 || next >= WALK_GRID.length) continue;
      if (dirs[i] === 1 && cc === GRID_COLS - 1) continue;
      if (dirs[i] === -1 && cc === 0) continue;
      if (!WALK_GRID[next] || bfsVisited[next] === bfsStamp) continue;
      bfsVisited[next] = bfsStamp;
      bfsParent[next] = cur;
      bfsQueue[tail++] = next;
    }
  }

  if (!found) return [{ x: gx, y: gy }];
  const path = [];
  let node = goal;
  while (node !== -1 && node !== start) {
    const rr = Math.floor(node / GRID_COLS);
    const cc = node % GRID_COLS;
    path.push({ x: cc * GRID_SIZE + GRID_SIZE / 2, y: rr * GRID_SIZE + GRID_SIZE / 2 });
    node = bfsParent[node];
  }
  path.reverse();
  if (path.length > 0) path[path.length - 1] = { x: gx, y: gy };
  return path;
}

const SPAWN_POINTS = [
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

const TASK_STATIONS = [
  { id: 't-atrium-card', roomId: 'atrium', label: 'Keycard', kind: 'keycard', x: 1435, y: 830, common: true },
  { id: 't-atrium-debris', roomId: 'atrium', label: 'Clear Chute', kind: 'debris', x: 965, y: 830 },
  { id: 't-thrusters-fuel', roomId: 'engine', label: 'Fuel Cell', kind: 'fuel', x: 350, y: 215 },
  { id: 't-thrusters-wires', roomId: 'engine', label: 'Link Wires', kind: 'wires', x: 590, y: 215, common: true },
  { id: 't-bridge-dial', roomId: 'bridge', label: 'Tune Signal', kind: 'dial', x: 1945, y: 255 },
  { id: 't-bridge-seq', roomId: 'bridge', label: 'Nav Codes', kind: 'sequence', x: 1785, y: 222 },
  { id: 't-bridge-meteors', roomId: 'bridge', label: 'Meteor Shield', kind: 'meteors', x: 2065, y: 360 },
  { id: 't-medbay-seq', roomId: 'medbay', label: 'Bio Scan', kind: 'sequence', x: 566, y: 832 },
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
const VISUAL_TASK_IDS = new Set(['t-thrusters-fuel', 't-bridge-meteors', 't-medbay-seq']);

const VENTS = new Map([
  ['v-engine', { id: 'v-engine', x: 260, y: 318, links: ['v-medbay', 'v-bridge'] }],
  ['v-medbay', { id: 'v-medbay', x: 280, y: 840, links: ['v-engine', 'v-power'] }],
  ['v-power', { id: 'v-power', x: 635, y: 1125, links: ['v-medbay', 'v-core'] }],
  ['v-core', { id: 'v-core', x: 930, y: 1345, links: ['v-power', 'v-cargo'] }],
  ['v-cargo', { id: 'v-cargo', x: 1660, y: 1340, links: ['v-core', 'v-lab'] }],
  ['v-lab', { id: 'v-lab', x: 2130, y: 895, links: ['v-cargo', 'v-bridge'] }],
  ['v-bridge', { id: 'v-bridge', x: 2130, y: 400, links: ['v-lab', 'v-engine'] }],
]);

// Exact match with SABOTAGES in src/game/mapData.ts
const SABOTAGE_META = {
  lights: {
    id: 'lights',
    label: 'LIGHTS OUT',
    fixRoomId: 'power',
    fixX: 300,
    fixY: 1212,
    kind: 'switches',
    countdown: null,
  },
  reactor: {
    id: 'reactor',
    label: 'CORE ALERT',
    fixRoomId: 'reactor',
    fixX: 985,
    fixY: 1320,
    fixBX: 1275,
    fixBY: 1320,
    fixBRoomId: 'reactor',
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
    countdown: null,
  },
};

const rooms = new Map();

function makeCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  for (let attempt = 0; attempt < 200; attempt++) {
    let out = '';
    for (let i = 0; i < 4; i++) out += chars[Math.floor(Math.random() * chars.length)];
    if (!rooms.has(out)) return out;
  }
  return null;
}

function makeToken() {
  return crypto.randomBytes(12).toString('hex');
}

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function getRoomAt(x, y) {
  for (const r of ROOMS) {
    if (x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h) return r;
  }
  return { id: 'corridor', name: 'CORRIDOR' };
}

function getTagRadius(settings) {
  if (settings.tagDistance === 'short') return 82;
  if (settings.tagDistance === 'long') return 136;
  return 108;
}

function defaultSettings() {
  return {
    playerCount: 6,
    impostorCount: 1,
    tasksPerPlayer: 4,
    commonTasks: 1,
    visionMultiplier: 1.1,
    eliminateCooldown: 24,
    discussionTime: 10,
    votingTime: 45,
    speedMultiplier: 1,
    visualTasks: true,
    confirmEjects: true,
    anonymousVotes: false,
    taskBarUpdates: 'always',
    tagDistance: 'medium',
    emergencyMeetings: 1,
    botBackfill: true,
    enableCameras: false,
    enableMedic: false,
    enableEngineer: false,
    enableNoisemaker: false,
    enableShapeshifter: false,
  };
}

function sanitizeSettings(prev, patch = {}) {
  const next = { ...prev };
  if (patch.playerCount !== undefined) next.playerCount = clamp(Math.round(Number(patch.playerCount) || 6), 4, 10);
  const maxImp = Math.max(1, Math.min(3, Math.floor((next.playerCount - 1) / 2)));
  if (patch.impostorCount !== undefined) next.impostorCount = clamp(Math.round(Number(patch.impostorCount) || 1), 1, maxImp);
  else next.impostorCount = Math.min(next.impostorCount, maxImp);
  if (patch.tasksPerPlayer !== undefined) next.tasksPerPlayer = clamp(Math.round(Number(patch.tasksPerPlayer) || 4), 3, 7);
  if (patch.commonTasks !== undefined) next.commonTasks = clamp(Math.round(Number(patch.commonTasks) || 0), 0, 2);
  if (patch.visionMultiplier !== undefined) next.visionMultiplier = clamp(Number(patch.visionMultiplier) || 1, 0.6, 1.5);
  if (patch.eliminateCooldown !== undefined) next.eliminateCooldown = clamp(Math.round(Number(patch.eliminateCooldown) || 20), 10, 45);
  if (patch.discussionTime !== undefined) next.discussionTime = clamp(Math.round(Number(patch.discussionTime) || 0), 0, 30);
  if (patch.votingTime !== undefined) next.votingTime = clamp(Math.round(Number(patch.votingTime) || 40), 15, 90);
  if (patch.speedMultiplier !== undefined) next.speedMultiplier = clamp(Number(patch.speedMultiplier) || 1, 0.8, 1.4);
  if (patch.emergencyMeetings !== undefined) {
    const em = Number(patch.emergencyMeetings);
    next.emergencyMeetings = clamp(Math.round(Number.isFinite(em) ? em : 1), 0, 3);
  }
  if (['always', 'meetings', 'never'].includes(patch.taskBarUpdates)) next.taskBarUpdates = patch.taskBarUpdates;
  if (['short', 'medium', 'long'].includes(patch.tagDistance)) next.tagDistance = patch.tagDistance;
  for (const k of ['visualTasks', 'confirmEjects', 'anonymousVotes', 'botBackfill', 'enableCameras', 'enableMedic', 'enableEngineer', 'enableNoisemaker', 'enableShapeshifter']) {
    if (typeof patch[k] === 'boolean') next[k] = patch[k];
  }
  return next;
}

function pickUniqueSuit(room, preferred) {
  const used = new Set();
  for (const p of room.players.values()) used.add(p.suitIndex);
  const pref = clamp(Math.round(Number(preferred) || 0), 0, 9);
  if (!used.has(pref)) return pref;
  for (let i = 0; i < 10; i++) {
    if (!used.has(i)) return i;
  }
  return pref;
}

function assignTasks(targetCount, commonIds) {
  const commonSet = new Set(commonIds);
  const chosen = TASK_STATIONS.filter((s) => commonSet.has(s.id));
  const pool = TASK_STATIONS.filter((s) => !commonSet.has(s.id));
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  const seenKinds = new Set(chosen.map((s) => s.kind));
  for (const s of pool) {
    if (chosen.length >= targetCount) break;
    if (!seenKinds.has(s.kind)) {
      seenKinds.add(s.kind);
      chosen.push(s);
    }
  }
  for (const s of pool) {
    if (chosen.length >= targetCount) break;
    if (!chosen.includes(s)) chosen.push(s);
  }
  return chosen.map((s) => ({
    stationId: s.id,
    kind: s.kind,
    label: s.label,
    roomId: s.roomId,
    completed: false,
    common: commonSet.has(s.id),
  }));
}

function getFirstFreeSeat(room) {
  const maxSeats = clamp(Number(room.settings.playerCount) || 6, 4, 10);
  const used = new Set();
  for (const p of room.players.values()) {
    if (p.inMatch !== false && typeof p.seatIndex === 'number' && p.seatIndex >= 0 && p.seatIndex < maxSeats) {
      used.add(p.seatIndex);
    }
  }
  for (let i = 0; i < maxSeats; i++) {
    if (!used.has(i)) return i;
  }
  return -1;
}

function ensureRoomSeats(room) {
  const maxSeats = clamp(Number(room.settings.playerCount) || 6, 4, 10);
  const used = new Set();
  const overflow = [];
  for (const p of room.players.values()) {
    if (p.inMatch === false) {
      p.seatIndex = -1;
      continue;
    }
    if (typeof p.seatIndex === 'number' && p.seatIndex >= 0 && p.seatIndex < maxSeats && !used.has(p.seatIndex)) {
      used.add(p.seatIndex);
    } else {
      overflow.push(p);
    }
  }
  for (const p of overflow) {
    let assigned = -1;
    for (let i = 0; i < maxSeats; i++) {
      if (!used.has(i)) { assigned = i; break; }
    }
    if (assigned >= 0) {
      p.seatIndex = assigned;
      used.add(assigned);
    } else {
      p.inMatch = false;
      p.seatIndex = -1;
    }
  }
}

function resetPositionsToTable(room) {
  const now = Date.now();
  const cdSec = 10;
  let idx = 0;
  for (const p of room.players.values()) {
    if (p.inMatch === false) {
      p.x = EMERGENCY_POS.x;
      p.y = EMERGENCY_POS.y;
      p.vx = 0;
      p.vy = 0;
      p.alive = false;
      p.ejected = true;
      continue;
    }
    const seat = typeof p.seatIndex === 'number' && p.seatIndex >= 0 ? p.seatIndex : idx;
    const sp = SPAWN_POINTS[seat % SPAWN_POINTS.length];
    p.x = sp.x;
    p.y = sp.y;
    p.vx = 0;
    p.vy = 0;
    p.inVentId = null;
    p.ventExitAt = 0;
    p.disguisePlayerId = null;
    p.morphEndsAt = 0;
    p.visualTaskUntil = 0;
    p.botTarget = null;
    p.botPath = [];
    p.botVoteAt = 0;
    p.botActionUntil = 0;
    p.botGhostTaskAt = 0;
    p.botHuntAt = 0;
    p.botVentExitAt = 0;
    p.botSabCheckAt = 0;
    p.botStuckSince = 0;
    p.facingX = sp.x <= 1200 ? 1 : -1;
    p.killCdRemainMs = cdSec * 1000;
    p.eliminateCooldownUntil = now + p.killCdRemainMs;
    idx++;
  }
  room.meetingCooldownUntil = now + 12000;
}

function promoteQueuedSpectators(room) {
  for (const [pid, p] of room.players.entries()) {
    if (p.isBot) room.players.delete(pid);
  }
  ensureRoomSeats(room);
  for (const p of room.players.values()) {
    if (p.inMatch === false && p.wantsNextMatch) {
      const seat = getFirstFreeSeat(room);
      if (seat < 0) break;
      p.inMatch = true;
      p.wantsNextMatch = false;
      p.seatIndex = seat;
    }
  }
  for (const p of room.players.values()) {
    if (p.inMatch !== false) {
      p.alive = true;
      p.ejected = false;
      p.wantsNextMatch = false;
    }
  }
}

function returnRoomToLobby(room) {
  room.phase = 'LOBBY';
  room.phaseEndsAt = 0;
  room.bodies = [];
  room.noiseAlert = null;
  room.sabotage = null;
  room.meeting = null;
  room.ejection = null;
  room.result = null;
  room.doorsClosedUntil = 0;
  room.camViewers?.clear();
  promoteQueuedSpectators(room);
  resetPositionsToTable(room);
}

function assignRoles(room) {
  room.botMemories = new Map();
  room.ventEvents?.clear();
  ensureRoomSeats(room);
  const arr = Array.from(room.players.values()).filter((p) => p.inMatch !== false);
  for (const p of room.players.values()) {
    if (p.inMatch === false) {
      p.alive = false;
      p.ejected = true;
      p.inVentId = null;
      p.ventExitAt = 0;
      p.disguisePlayerId = null;
      p.morphEndsAt = 0;
      p.medicScanUsed = false;
      p.emergenciesLeft = 0;
      p.role = 'CREW';
      p.subRole = 'STANDARD';
      p.tasks = [];
    }
  }
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  const maxImp = Math.max(1, Math.min(3, Math.floor((arr.length - 1) / 2)));
  const impCount = Math.min(maxImp, Math.max(1, Number(room.settings.impostorCount) || 1));

  const commonPool = TASK_STATIONS.filter((s) => s.common);
  for (let i = commonPool.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [commonPool[i], commonPool[j]] = [commonPool[j], commonPool[i]];
  }
  const commonCount = clamp(Number(room.settings.commonTasks) || 0, 0, commonPool.length);
  const chosenCommonIds = commonPool.slice(0, commonCount).map((s) => s.id);
  const now = Date.now();

  arr.forEach((p, idx) => {
    p.alive = true;
    p.ejected = false;
    p.inVentId = null;
    p.ventExitAt = 0;
    p.ventCooldownUntil = 0;
    p.disguisePlayerId = null;
    p.morphEndsAt = 0;
    p.morphCooldownUntil = now + 12000;
    p.medicScanUsed = false;
    p.emergenciesLeft = room.settings.emergencyMeetings;
    p.role = idx < impCount ? 'IMPOSTOR' : 'CREW';
    p.subRole = 'STANDARD';
    p.tasks = assignTasks(room.settings.tasksPerPlayer, chosenCommonIds);
    p.botTarget = null;
    p.botWaitUntil = now + 2000 + Math.random() * 2500;
    p.killCdRemainMs = Math.max(8, room.settings.eliminateCooldown * 0.65) * 1000;
    p.eliminateCooldownUntil = now + p.killCdRemainMs;
  });

  const crew = arr.filter((p) => p.role === 'CREW');
  const imps = arr.filter((p) => p.role === 'IMPOSTOR');
  let cIdx = 0;
  if (room.settings.enableMedic && crew[cIdx]) crew[cIdx++].subRole = 'MEDIC';
  if (room.settings.enableEngineer && crew[cIdx]) crew[cIdx++].subRole = 'ENGINEER';
  if (room.settings.enableNoisemaker && crew[cIdx]) crew[cIdx++].subRole = 'NOISEMAKER';
  if (room.settings.enableShapeshifter && imps[0]) imps[0].subRole = 'SHAPESHIFTER';
  resetPositionsToTable(room);
}

function backfillBots(room) {
  if (room.settings.botBackfill === false) return;
  ensureRoomSeats(room);
  const target = clamp(Number(room.settings.playerCount) || 6, 4, 10);
  const usedNames = new Set(Array.from(room.players.values()).map((p) => p.name.toLowerCase()));
  let activeCount = Array.from(room.players.values()).filter((p) => p.inMatch !== false).length;
  let i = 0;
  while (activeCount < target && i < 20) {
    const seat = getFirstFreeSeat(room);
    if (seat < 0) break;
    const candidate = BOT_NAMES[i % BOT_NAMES.length];
    const name = usedNames.has(candidate.toLowerCase()) ? `Unit-${i + 1}` : candidate;
    usedNames.add(name.toLowerCase());
    const id = `bot-${Date.now()}-${i}`;
    const sp = SPAWN_POINTS[seat % SPAWN_POINTS.length];
    room.players.set(id, {
      id,
      token: null,
      name,
      suitIndex: pickUniqueSuit(room, seat),
      visorTint: ['sky', 'gold', 'rose', 'mint', 'violet'][seat % 5],
      badgeStyle: 'outline',
      hat: 'auto',
      cardStyle: CARD_LIST[seat % CARD_LIST.length],
      isBot: true,
      connected: true,
      inMatch: true,
      seatIndex: seat,
      role: 'CREW',
      subRole: 'STANDARD',
      x: sp.x,
      y: sp.y,
      vx: 0,
      vy: 0,
      facingX: sp.x <= 1200 ? 1 : -1,
      facingY: 0,
      alive: true,
      ejected: false,
      inVentId: null,
      ventExitAt: 0,
      ventCooldownUntil: 0,
      disguisePlayerId: null,
      morphEndsAt: 0,
      eliminateCooldownUntil: 0,
      killCdRemainMs: 0,
      emergenciesLeft: room.settings.emergencyMeetings,
      tasks: [],
      botTarget: null,
      botWaitUntil: 0,
      lastMoveAt: Date.now(),
    });
    activeCount++;
    i++;
  }
}

function countTasks(room) {
  let tasksDone = 0;
  let tasksTotal = 0;
  for (const p of room.players.values()) {
    if (p.inMatch === false || p.role !== 'CREW') continue;
    for (const t of p.tasks || []) {
      tasksTotal++;
      if (t.completed) tasksDone++;
    }
  }
  return { tasksDone, tasksTotal };
}

function makeSnapshot(room, viewerId) {
  const viewer = room.players.get(viewerId);
  const viewerIsSpectator = viewer?.inMatch === false;
  const viewerIsImp = !viewerIsSpectator && viewer?.role === 'IMPOSTOR';
  const revealAll = room.phase === 'RESULTS';
  const now = Date.now();
  const { tasksDone, tasksTotal } = countTasks(room);

  const players = [];
  const anonVotes = Boolean(room.settings.anonymousVotes);
  for (const p of room.players.values()) {
    const isSelf = p.id === viewerId;
    const canSeeRole = revealAll || (isSelf && !viewerIsSpectator) || (viewerIsImp && p.role === 'IMPOSTOR');
    const canSeeVent = revealAll || (isSelf && !viewerIsSpectator) || (viewerIsImp && p.role === 'IMPOSTOR');
    const canSeeDisguiseId = revealAll || (isSelf && !viewerIsSpectator) || (viewerIsImp && p.role === 'IMPOSTOR');
    const pDone = (p.tasks || []).filter((t) => t.completed).length;
    const pTotal = (p.tasks || []).length;

    let disguiseLook = null;
    if (p.disguisePlayerId && !canSeeDisguiseId) {
      const target = room.players.get(p.disguisePlayerId);
      if (target) {
        disguiseLook = {
          name: target.name,
          suitIndex: target.suitIndex,
          visorTint: target.visorTint || 'sky',
          badgeStyle: target.badgeStyle || 'outline',
          hat: target.hat || 'auto',
        };
      }
    }

    const hiddenInVent = Boolean(p.inVentId && !canSeeVent);
    players.push({
      id: p.id,
      name: p.name,
      suitIndex: p.suitIndex,
      visorTint: p.visorTint || 'sky',
      badgeStyle: p.badgeStyle || 'outline',
      hat: p.hat || 'auto',
      cardStyle: p.cardStyle || 'ivory',
      isBot: p.isBot,
      connected: p.connected,
      inMatch: p.inMatch !== false,
      wantsNextMatch: Boolean(p.wantsNextMatch),
      seatIndex: typeof p.seatIndex === 'number' ? p.seatIndex : -1,
      x: hiddenInVent ? -999 : Math.round(p.x),
      y: hiddenInVent ? -999 : Math.round(p.y),
      vx: hiddenInVent ? 0 : Math.round(p.vx),
      vy: hiddenInVent ? 0 : Math.round(p.vy),
      facingX: p.facingX,
      facingY: p.facingY,
      alive: p.alive,
      ejected: Boolean(p.ejected),
      inVentId: canSeeVent ? p.inVentId : null,
      disguisePlayerId: canSeeDisguiseId ? p.disguisePlayerId : null,
      disguiseLook,
      eliminateCooldown: isSelf
        ? Math.max(0, (p.inVentId ? (p.killCdRemainMs || 0) : ((p.eliminateCooldownUntil || 0) - now)) / 1000)
        : undefined,
      ventCooldown: isSelf ? Math.max(0, ((p.ventCooldownUntil || 0) - now) / 1000) : undefined,
      ventStayTimer: isSelf && p.inVentId && p.ventExitAt > 0 ? Math.max(0, (p.ventExitAt - now) / 1000) : undefined,
      morphCooldown: isSelf ? Math.max(0, ((p.morphCooldownUntil || 0) - now) / 1000) : undefined,
      morphTimer: isSelf && p.morphEndsAt > now ? Math.max(0, (p.morphEndsAt - now) / 1000) : undefined,
      emergenciesLeft: p.emergenciesLeft,
      medicScanUsed: isSelf || revealAll ? Boolean(p.medicScanUsed) : undefined,
      role: canSeeRole ? p.role : undefined,
      subRole: isSelf || revealAll ? p.subRole : undefined,
      tasks: isSelf ? p.tasks : undefined,
      tasksDone: pDone,
      tasksTotal: pTotal,
      visualTaskTimer: p.alive && viewer && (!viewer.alive || viewer.id === p.id ||
        (!viewer.inVentId && !p.inVentId && Math.hypot(viewer.x - p.x, viewer.y - p.y) <=
          (room.sabotage?.id === 'lights' && viewer.role === 'CREW' ? 195 : 445) * room.settings.visionMultiplier &&
          hasBotLineOfSight(viewer.x, viewer.y, p.x, p.y, room, now)))
        ? Math.max(0, ((p.visualTaskUntil || 0) - now) / 1000) : 0,
    });
  }

  let safeMeeting = null;
  if (room.meeting) {
    const viewerAlive = Boolean(viewer && viewer.alive);
    const hideGhostChat = viewerAlive || viewerIsSpectator;
    const filteredMessages = hideGhostChat
      ? room.meeting.messages.filter((m) => m.channel !== 'ghost')
      : room.meeting.messages;
    let safeVotes = room.meeting.votes;
    if (anonVotes && room.phase !== 'RESULTS') {
      safeVotes = {};
      if (room.phase === 'VOTE_REVEAL' || room.phase === 'EJECTION') {
        const targets = Object.values(room.meeting.votes).sort();
        targets.forEach((t, idx) => {
          safeVotes[`anon-${idx}`] = t;
        });
      } else {
        for (const [vid, tid] of Object.entries(room.meeting.votes)) {
          safeVotes[vid] = vid === viewerId ? tid : 'VOTED';
        }
      }
    }
    safeMeeting = {
      ...room.meeting,
      votes: safeVotes,
      messages: filteredMessages,
    };
  }

  let safeEjection = room.ejection;
  if (room.ejection && anonVotes && room.ejection.votesSnapshot) {
    const anonSnap = {};
    Object.values(room.ejection.votesSnapshot)
      .sort()
      .forEach((t, idx) => {
        anonSnap[`anon-${idx}`] = t;
      });
    safeEjection = { ...room.ejection, votesSnapshot: anonSnap };
  }

  return {
    code: room.code,
    hostId: room.hostId,
    matchId: room.matchStartTime || 0,
    phase: room.phase,
    phaseEndsAt: room.phaseEndsAt,
    settings: room.settings,
    players,
    bodies: room.bodies.map((b) => ({
      ...b,
      killerLook: viewer && b.playerId === viewer.id ? b.killerLook : undefined,
    })),
    noiseAlert: room.noiseAlert && now < room.noiseAlert.until ? room.noiseAlert : null,
    sabotage: room.sabotage,
    sabotageCooldown: Math.max(0, (room.sabotageCooldownUntil - now) / 1000),
    doorCooldown: Math.max(0, (room.doorCooldownUntil - now) / 1000),
    doorsClosedUntil: room.doorsClosedUntil,
    ventAnimations: [...(room.ventEvents ?? new Map()).entries()].flatMap(([id, until]) => {
      const vent = VENTS.get(id);
      if (!viewer || !vent || until <= now || (viewer.alive && viewer.inVentId)) return [];
      const visible = !viewer.alive || (Math.hypot(viewer.x - vent.x, viewer.y - vent.y) <=
        (room.sabotage?.id === 'lights' && viewer.role === 'CREW' ? 195 : 445) * room.settings.visionMultiplier &&
        hasBotLineOfSight(viewer.x, viewer.y, vent.x, vent.y, room, now));
      return visible ? [{ id, remaining: (until - now) / 1000 }] : [];
    }),
    camWatchingCount: room.camViewers ? room.camViewers.size : 0,
    tasksDone,
    tasksTotal,
    meeting: safeMeeting,
    ejection: safeEjection,
    result: room.result,
    lobbyMessages: room.lobbyMessages,
    serverTime: now,
  };
}

function broadcast(room) {
  for (const [pid, client] of room.sockets.entries()) {
    if (client.readyState === 1) {
      client.send(JSON.stringify({ type: 'snapshot', snapshot: makeSnapshot(room, pid) }));
    }
  }
}

function migrateHost(room) {
  if (room.sockets.has(room.hostId)) return;
  for (const [pid] of room.sockets.entries()) {
    room.hostId = pid;
    return;
  }
}

function checkWin(room) {
  let aliveCrew = 0;
  let aliveImp = 0;
  const impostorIds = [];
  for (const p of room.players.values()) {
    if (p.inMatch === false) continue;
    if (p.role === 'CREW') {
      if (p.alive) aliveCrew++;
    } else {
      impostorIds.push(p.id);
      if (p.alive) aliveImp++;
    }
  }
  const { tasksDone, tasksTotal } = countTasks(room);
  const durationSec = Math.max(1, Math.round((Date.now() - (room.matchStartTime || Date.now())) / 1000));
  if (aliveImp === 0) {
    room.phase = 'RESULTS';
    room.phaseEndsAt = Date.now() + RESULTS_AUTO_RESET_MS;
    room.result = { winner: 'CREW', reason: 'CREW_VOTE', impostorIds, tasksDone, tasksTotal, durationSec };
    return true;
  }
  if (tasksTotal > 0 && tasksDone >= tasksTotal) {
    room.phase = 'RESULTS';
    room.phaseEndsAt = Date.now() + RESULTS_AUTO_RESET_MS;
    room.result = { winner: 'CREW', reason: 'CREW_TASKS', impostorIds, tasksDone, tasksTotal, durationSec };
    return true;
  }
  if (aliveImp >= aliveCrew) {
    room.phase = 'RESULTS';
    room.phaseEndsAt = Date.now() + RESULTS_AUTO_RESET_MS;
    room.result = { winner: 'IMPOSTOR', reason: 'IMPOSTOR_OUTNUMBER', impostorIds, tasksDone, tasksTotal, durationSec };
    return true;
  }
  return false;
}

function startMeeting(room, caller, reason, body = null) {
  if (room.phase !== 'PLAYING') return;
  const now = Date.now();
  if (reason === 'emergency') {
    caller.emergenciesLeft = Math.max(0, (caller.emergenciesLeft || 0) - 1);
  }
  const roomName = body ? (getRoomAt(body.x, body.y).name || 'CORRIDOR') : 'ATRIUM';
  const text =
    reason === 'body' && body
      ? `${caller.name} found ${body.name} in ${roomName}.`
      : `${caller.name} called an emergency meeting.`;
  room.meeting = {
    callerId: caller.id,
    reason,
    bodyId: body?.id,
    bodySuitIndex: body?.suitIndex,
    bodyName: body?.name,
    bodyRoomName: roomName,
    votes: {},
    messages: [
      {
        id: `sys-${now}`,
        senderId: 'system',
        senderName: 'STATION',
        suitIndex: -1,
        text,
        timestamp: now,
        system: true,
        channel: 'all',
      },
    ],
    phaseEndsAt: now + MEETING_BANNER_MS + (Number(room.settings.discussionTime) || 0) * 1000,
  };
  prepareBotMeeting(room, now);
  room.ventEvents?.clear();
  if (room.sabotage?.id === 'reactor') room.sabotage = null;
  room.doorsClosedUntil = 0;
  room.noiseAlert = null;
  if (room.camViewers) room.camViewers.clear();
  for (const p of room.players.values()) {
    p.inVentId = null;
    p.ventExitAt = 0;
    if (p.disguisePlayerId || p.morphEndsAt > 0) {
      p.morphCooldownUntil = Math.max(p.morphCooldownUntil || 0, now + SHAPESHIFT_CD_MS);
    }
    p.disguisePlayerId = null;
    p.morphEndsAt = 0;
    p.botTarget = null;
    p.botPath = [];
    p.botActionUntil = 0;
    p.botGhostTaskAt = 0;
    p.botVentExitAt = 0;
    p.visualTaskUntil = 0;
    p.vx = 0;
    p.vy = 0;
  }
  room.phase = 'MEETING_BANNER';
  room.phaseEndsAt = now + MEETING_BANNER_MS;
  broadcast(room);
}

function resolveVotes(room) {
  const votesSnapshot = room.meeting ? { ...room.meeting.votes } : {};
  const tally = new Map();
  for (const target of Object.values(votesSnapshot)) {
    tally.set(target, (tally.get(target) || 0) + 1);
  }
  let topKey = 'SKIP';
  let topCount = 0;
  let isTie = false;
  for (const [key, count] of tally.entries()) {
    if (count > topCount) {
      topKey = key;
      topCount = count;
      isTie = false;
    } else if (count === topCount && count > 0) {
      isTie = true;
    }
  }
  if (topCount === 0 || isTie || topKey === 'SKIP') {
    room.ejection = {
      ejectedId: null,
      ejectedName: null,
      ejectedSuitIndex: null,
      wasImpostor: null,
      impostorsRemaining: Array.from(room.players.values()).filter((p) => p.alive && p.role === 'IMPOSTOR').length,
      reason: isTie && topCount > 0 ? 'tie' : 'skip',
      confirmed: Boolean(room.settings.confirmEjects),
      votesSnapshot,
    };
    return;
  }
  const target = room.players.get(topKey);
  if (!target) {
    room.ejection = {
      ejectedId: null,
      ejectedName: null,
      ejectedSuitIndex: null,
      wasImpostor: null,
      reason: 'skip',
      confirmed: Boolean(room.settings.confirmEjects),
      votesSnapshot,
    };
    return;
  }
  target.alive = false;
  target.ejected = true;
  const impostorsRemaining = Array.from(room.players.values()).filter((p) => p.alive && p.role === 'IMPOSTOR').length;
  room.ejection = {
    ejectedId: target.id,
    ejectedName: target.name,
    ejectedSuitIndex: target.suitIndex,
    ejectedVisorTint: target.visorTint || 'sky',
    ejectedHat: target.hat || 'auto',
    wasImpostor: target.role === 'IMPOSTOR',
    impostorsRemaining,
    reason: 'voted',
    confirmed: Boolean(room.settings.confirmEjects),
    votesSnapshot,
  };
}

function allAliveVoted(room) {
  if (!room.meeting) return false;
  for (const p of room.players.values()) {
    if (p.alive && !room.meeting.votes[p.id]) return false;
  }
  return true;
}

function visibleHuntTargets(room, bot, now) {
  const sight = 445 * room.settings.visionMultiplier;
  const visible = [...room.players.values()].filter((p) => p.inMatch !== false && p.alive && !p.inVentId && p.role === 'CREW' &&
    Math.hypot(p.x - bot.x, p.y - bot.y) <= sight && hasBotLineOfSight(bot.x, bot.y, p.x, p.y, room, now));
  return visible.map((player) => ({
    player,
    witnesses: visible.filter((other) => other.id !== player.id && Math.hypot(other.x - player.x, other.y - player.y) < 300 && hasBotLineOfSight(other.x, other.y, player.x, player.y, room, now)).length,
    distance: Math.hypot(player.x - bot.x, player.y - bot.y),
  })).sort((a, b) => a.witnesses - b.witnesses || a.distance - b.distance).map((entry) => entry.player);
}

function tickRoomBots(room, now, dt) {
  if (room.sockets.size === 0) return;
  if (room.phase === 'PLAYING') {
    let dirty = false;
    observeBots(room, now, dt, hasBotLineOfSight, getRoomAt);
    const speed = BASE_SPEED * (room.settings.speedMultiplier || 1);
    for (const bot of room.players.values()) {
      if (!bot.isBot) continue;

      if (!bot.alive) {
        if (bot.role === 'CREW') {
          const pending = (bot.tasks || []).find((t) => !t.completed);
          const station = pending && TASK_STATIONS.find((s) => s.id === pending.stationId);
          if (station) {
            const dx = station.x - bot.x;
            const dy = station.y - bot.y;
            const dist = Math.hypot(dx, dy);
            if (dist < 24) {
              bot.vx = 0;
              bot.vy = 0;
              if (!bot.botGhostTaskAt) bot.botGhostTaskAt = now + (room.settings.impostorCount > 1 ? 5000 : 7000);
              if (now >= bot.botGhostTaskAt) {
                pending.completed = true;
                bot.botGhostTaskAt = 0;
                if (checkWin(room)) { broadcast(room); return; }
                dirty = true;
              }
            } else {
              const move = Math.min(dist, speed * dt);
              bot.x += dx / dist * move;
              bot.y += dy / dist * move;
              bot.vx = dx / dist * speed;
              bot.vy = dy / dist * speed;
              dirty = true;
            }
          } else {
            bot.vx = 0;
            bot.vy = 0;
          }
        }
        continue;
      }

      if (bot.inVentId) {
        if (bot.role === 'IMPOSTOR' && bot.botVentExitAt && now >= bot.botVentExitAt) {
          markVentAnimation(room, bot.inVentId, now);
          bot.inVentId = null;
          bot.botVentExitAt = 0;
          bot.eliminateCooldownUntil = now + (bot.killCdRemainMs || 0);
          recordBotVent(room, bot, now, hasBotLineOfSight);
          dirty = true;
        }
        continue;
      }

      // Crew bots report nearby bodies
      if (bot.role === 'CREW' && room.bodies.length > 0) {
        const sight = (room.sabotage?.id === 'lights' ? 200 : 350) * room.settings.visionMultiplier;
        const body = room.bodies.find((b) => Math.hypot(b.x - bot.x, b.y - bot.y) <= Math.min(128, sight) && hasBotLineOfSight(bot.x, bot.y, b.x, b.y, room, now));
        if (body) {
          startMeeting(room, bot, 'body', body);
          return;
        }
      }

      // Impostor bots opportunistically eliminate isolated crew
      if (bot.role === 'IMPOSTOR' && now >= bot.eliminateCooldownUntil && !bot.inVentId) {
        const radius = getTagRadius(room.settings);
        const victim = Array.from(room.players.values()).find(
          (p) => p.alive && !p.inVentId && p.role === 'CREW' && Math.hypot(p.x - bot.x, p.y - bot.y) <= radius && hasBotLineOfSight(bot.x, bot.y, p.x, p.y, room, now)
        );
        const witnesses = victim ? [...room.players.values()].filter((p) =>
          p.alive && !p.inVentId && p.role === 'CREW' && p.id !== victim.id &&
          Math.hypot(p.x - bot.x, p.y - bot.y) <= (room.sabotage?.id === 'lights' ? 200 : 350) * room.settings.visionMultiplier &&
          Math.hypot(p.x - victim.x, p.y - victim.y) <= (room.sabotage?.id === 'lights' ? 200 : 350) * room.settings.visionMultiplier &&
          hasBotLineOfSight(p.x, p.y, bot.x, bot.y, room, now) && hasBotLineOfSight(p.x, p.y, victim.x, victim.y, room, now)).length : 0;
        if (victim && (witnesses === 0 || (witnesses === 1 && Math.random() < 0.12))) {
          victim.alive = false;
          recordBotElimination(room, bot, victim, now, hasBotLineOfSight);
          bot.eliminateCooldownUntil = now + room.settings.eliminateCooldown * 1000;
          const isNoise = victim.subRole === 'NOISEMAKER';
          const disguisedTarget = bot.disguisePlayerId ? room.players.get(bot.disguisePlayerId) : null;
          const killerSrc = disguisedTarget || bot;
          room.bodies.push({
            id: `b-${victim.id}-${now}`,
            playerId: victim.id,
            suitIndex: victim.suitIndex,
            name: victim.name,
            x: victim.x,
            y: victim.y,
            roomId: getRoomAt(victim.x, victim.y).id,
            spawnTime: now,
            scanned: false,
            noisemakerUntil: isNoise ? now + NOISEMAKER_ALERT_MS : undefined,
            killerLook: {
              suitIndex: killerSrc.suitIndex,
              visorTint: killerSrc.visorTint ?? 'sky',
              hat: killerSrc.hat ?? 'auto',
            },
          });
          if (isNoise) {
            room.noiseAlert = { x: victim.x, y: victim.y, roomName: getRoomAt(victim.x, victim.y).name, until: now + NOISEMAKER_ALERT_MS };
          }
          const vent = [...VENTS.values()].find((v) => Math.hypot(v.x - bot.x, v.y - bot.y) <= 90 && hasBotLineOfSight(bot.x, bot.y, v.x, v.y, room, now));
          if (vent && Math.random() < 0.65) {
            bot.x = vent.x; bot.y = vent.y; bot.inVentId = vent.id;
            markVentAnimation(room, vent.id, now);
            bot.killCdRemainMs = room.settings.eliminateCooldown * 1000;
            recordBotVent(room, bot, now, hasBotLineOfSight);
            const destination = VENTS.get(vent.links[Math.floor(Math.random() * vent.links.length)]);
            if (destination) { bot.inVentId = destination.id; bot.x = destination.x; bot.y = destination.y; }
            bot.botVentExitAt = now + 1400;
            bot.botTarget = null;
            bot.botPath = [];
          } else {
            const escape = [...ROOMS].sort((a, b) =>
              Math.hypot(b.x + b.w / 2 - victim.x, b.y + b.h / 2 - victim.y) -
              Math.hypot(a.x + a.w / 2 - victim.x, a.y + a.h / 2 - victim.y))[0];
            bot.botTarget = { x: escape.x + escape.w / 2, y: escape.y + escape.h / 2, kind: 'wander' };
            bot.botPath = findPathServer(bot.x, bot.y, bot.botTarget.x, bot.botTarget.y);
          }
          bot.botHuntAt = now + 7000;
          if (checkWin(room)) {
            broadcast(room);
            return;
          }
          dirty = true;
          continue;
        }
      }

      if (bot.role === 'IMPOSTOR' && Math.random() < 0.028 && !room.sabotage && now >= room.sabotageCooldownUntil) {
        const choices = ['lights', 'reactor', 'comms', 'doors'];
        const kind = choices[Math.floor(Math.random() * choices.length)];
        if (kind === 'doors' && now >= room.doorCooldownUntil) {
          room.doorCooldownUntil = now + DOOR_CD_MS;
          room.doorsClosedUntil = now + DOOR_SEAL_MS;
          dirty = true;
        } else if (kind !== 'doors') {
          const meta = SABOTAGE_META[kind];
          room.sabotage = { ...meta, startedAt: now, deadline: meta.countdown ? now + meta.countdown * 1000 : null, fixedA: false, fixedB: !meta.fixBX };
          room.sabotageCooldownUntil = now + SABOTAGE_CD_MS;
          dirty = true;
        }
      }

      if (bot.role === 'IMPOSTOR' && bot.subRole === 'SHAPESHIFTER' && !bot.disguisePlayerId && now >= (bot.morphCooldownUntil || 0) && Math.random() < 0.012) {
        const witnesses = [...room.players.values()].some((p) => p.alive && !p.inVentId && p.role === 'CREW' && Math.hypot(p.x - bot.x, p.y - bot.y) < 320 && hasBotLineOfSight(bot.x, bot.y, p.x, p.y, room, now));
        const targets = [...room.players.values()].filter((p) => p.alive && p.role === 'CREW');
        if (!witnesses && targets.length) {
          bot.disguisePlayerId = targets[Math.floor(Math.random() * targets.length)].id;
          bot.morphEndsAt = now + SHAPESHIFT_MS;
          dirty = true;
        }
      }

      if (bot.role === 'IMPOSTOR' && bot.eliminateCooldownUntil - now <= 4000 && now >= (bot.botHuntAt || 0)) {
        bot.botHuntAt = now + 2500;
        const targets = visibleHuntTargets(room, bot, now);
        if (targets[0]) {
          bot.botTarget = { x: targets[0].x, y: targets[0].y, kind: 'wander' };
          bot.botPath = findPathServer(bot.x, bot.y, bot.botTarget.x, bot.botTarget.y);
          bot.botActionUntil = 0;
          bot.botWaitUntil = 0;
        }
      }

      if (now < (bot.botWaitUntil || 0)) {
        bot.vx = 0;
        bot.vy = 0;
        continue;
      }

      if (bot.role === 'CREW' && room.sabotage && bot.botTarget?.kind !== 'sab' && !bot.botActionUntil && now >= (bot.botSabCheckAt || 0)) {
        bot.botSabCheckAt = now + 6000;
        if (Math.random() < (room.sabotage.id === 'reactor' ? 0.9 : 0.65)) {
          bot.botTarget = null;
          bot.botPath = [];
          bot.botActionUntil = 0;
        }
      }

      // Pick destination: sabotage fix, noisemaker alert, pending task, or random station
      if (!bot.botTarget) {
        if (room.sabotage && bot.role === 'CREW' && Math.random() < (room.sabotage.id === 'reactor' ? 0.9 : 0.65)) {
          if (!room.sabotage.fixedA) {
            bot.botTarget = { x: room.sabotage.fixX, y: room.sabotage.fixY, kind: 'sab', node: 'A' };
          } else if (room.sabotage.fixBX !== undefined && !room.sabotage.fixedB) {
            bot.botTarget = { x: room.sabotage.fixBX, y: room.sabotage.fixBY, kind: 'sab', node: 'B' };
          }
        } else if (room.noiseAlert && now < room.noiseAlert.until && bot.role === 'CREW') {
          bot.botTarget = { x: room.noiseAlert.x, y: room.noiseAlert.y, kind: 'alert' };
        } else if (bot.role === 'IMPOSTOR' && bot.eliminateCooldownUntil - now <= 4000 && Math.random() < 0.6 && visibleHuntTargets(room, bot, now).length > 0) {
          const target = visibleHuntTargets(room, bot, now)[0];
          if (target) bot.botTarget = { x: target.x, y: target.y, kind: 'wander' };
        } else {
          const pending = (bot.tasks || []).filter((t) => !t.completed);
          if (pending.length) {
            const task = pending[Math.floor(Math.random() * pending.length)];
            const st = TASK_STATIONS.find((s) => s.id === task.stationId);
            if (st) bot.botTarget = { x: st.x, y: st.y, kind: 'task', stationId: st.id };
          } else {
            const st = TASK_STATIONS[Math.floor(Math.random() * TASK_STATIONS.length)];
            bot.botTarget = { x: st.x, y: st.y, kind: 'wander' };
          }
        }
        if (bot.botTarget) {
          bot.botPath = findPathServer(bot.x, bot.y, bot.botTarget.x, bot.botTarget.y);
        }
      }

      if (!bot.botTarget) continue;
      if (bot.botTarget.kind === 'sab' && !room.sabotage) {
        bot.botTarget = null;
        bot.botPath = [];
        bot.botActionUntil = 0;
        continue;
      }
      if (!bot.botPath || bot.botPath.length === 0) {
        bot.botPath = [{ x: bot.botTarget.x, y: bot.botTarget.y }];
      }
      const wp = bot.botPath[0];
      const dx = wp.x - bot.x;
      const dy = wp.y - bot.y;
      const dist = Math.hypot(dx, dy);
      const interactionTarget = bot.botPath.length === 1 && (bot.botTarget.kind === 'task' || bot.botTarget.kind === 'sab');
      if (dist < (interactionTarget ? 85 : 24)) {
        if (interactionTarget) {
          if (!bot.botActionUntil) bot.botActionUntil = now + (bot.botTarget.kind === 'sab' ? 1400 : bot.role === 'CREW'
            ? (room.settings.impostorCount > 1 ? 2600 + Math.random() * 2200 : 4000 + Math.random() * 3000)
            : 1900 + Math.random() * 1700);
          bot.vx = 0;
          bot.vy = 0;
          if (now < bot.botActionUntil) continue;
          bot.botActionUntil = 0;
        }
        bot.botPath.shift();
        if (bot.botPath.length === 0) {
          if (bot.botTarget.kind === 'sab' && room.sabotage) {
            if (bot.botTarget.node === 'B' && room.sabotage.fixBX !== undefined) {
              room.sabotage.fixedB = true;
            } else {
              room.sabotage.fixedA = true;
            }
            if (room.sabotage.fixedA && room.sabotage.fixedB) {
              room.sabotage = null;
              room.sabotageCooldownUntil = now + SABOTAGE_CD_MS;
            }
          } else if (bot.botTarget.kind === 'task' && bot.role === 'CREW') {
            const task = (bot.tasks || []).find((t) => t.stationId === bot.botTarget.stationId && !t.completed);
            if (task) {
              task.completed = true;
              if (room.settings.visualTasks && VISUAL_TASK_IDS.has(task.stationId)) {
                bot.visualTaskUntil = now + 2600;
                recordBotVisual(room, bot, now, hasBotLineOfSight);
              }
            }
            if (checkWin(room)) {
              broadcast(room);
              return;
            }
          }
          bot.botTarget = null;
          bot.botPath = [];
          bot.botWaitUntil = now + 550 + Math.random() * 1250;
          bot.vx = 0;
          bot.vy = 0;
          dirty = true;
        }
      } else {
        const nx = dx / dist;
        const ny = dy / dist;
        const doorsClosed = now < (room.doorsClosedUntil || 0);
        const stepX = clamp(bot.x + nx * speed * dt, 80, WORLD_W - 80);
        const stepY = clamp(bot.y + ny * speed * dt, 60, WORLD_H - 60);
        if (isPointWalkable(stepX, stepY, doorsClosed, 16)) {
          bot.vx = nx * speed;
          bot.vy = ny * speed;
          bot.x = stepX;
          bot.y = stepY;
          if (Math.abs(nx) > 0.1) bot.facingX = nx >= 0 ? 1 : -1;
          dirty = true;
          bot.botStuckSince = 0;
        } else {
          if (isPointWalkable(stepX, bot.y, doorsClosed, 16)) {
            bot.x = stepX;
            bot.vx = nx * speed;
            bot.vy = 0;
            dirty = true;
          } else if (isPointWalkable(bot.x, stepY, doorsClosed, 16)) {
            bot.y = stepY;
            bot.vx = 0;
            bot.vy = ny * speed;
            dirty = true;
          } else {
            bot.vx = 0;
            bot.vy = 0;
          }
          if (!bot.botStuckSince) bot.botStuckSince = now;
          if (!doorsClosed && now - bot.botStuckSince > 1400) {
            bot.botTarget = null;
            bot.botPath = [];
            bot.botActionUntil = 0;
            bot.botStuckSince = 0;
          }
        }
      }
    }
    if (dirty) broadcast(room);
  } else if ((room.phase === 'MEETING' || room.phase === 'VOTING') && room.meeting) {
    let changed = emitBotStatements(room, now, ROOMS.map((r) => r.name));
    for (const bot of room.players.values()) {
      if (room.phase !== 'VOTING' || !bot.isBot || !bot.alive || room.meeting.votes[bot.id]) continue;
      if (!bot.botVoteAt) bot.botVoteAt = now + 2500 + Math.random() * Math.min(5500, room.settings.votingTime * 350);
      if (now >= bot.botVoteAt) {
        room.meeting.votes[bot.id] = chooseBotVote(room, bot);
        changed = true;
      }
    }
    if (changed) {
      if (allAliveVoted(room)) {
        resolveVotes(room);
        room.phase = 'VOTE_REVEAL';
        room.phaseEndsAt = now + VOTE_REVEAL_MS;
      }
      broadcast(room);
    }
  }
}

// HTTP server with readiness /health check for cloud deployments
const server = http.createServer((req, res) => {
  if (req.url?.split('?')[0] === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
    res.end(
      JSON.stringify({
        ok: true,
        rooms: rooms.size,
        clients: wss.clients.size,
        uptimeSec: Math.floor(process.uptime()),
      })
    );
    return;
  }
  res.writeHead(200, { 'Content-Type': 'text/plain' });
  res.end('Among V authoritative WebSocket server is running.');
});

const wss = new WebSocketServer({ server, maxPayload: 16384 });
wss.on('error', () => {});

wss.on('connection', (ws) => {
  ws.on('error', () => {});
  if (wss.clients.size > MAX_CONNECTIONS) {
    try { ws.close(1013, 'Server busy'); } catch {}
    return;
  }

  ws.isAlive = true;
  let currentRoom = null;
  let playerId = null;
  let windowStart = Date.now();
  let msgCount = 0;

  function leaveCurrentRoom(socket, isExplicitLeave = false) {
    if (!currentRoom || !playerId) return;
    if (currentRoom.sockets.get(playerId) !== socket) {
      currentRoom = null;
      playerId = null;
      return;
    }
    const room = currentRoom;
    const pid = playerId;
    currentRoom = null;
    playerId = null;
    room.sockets.delete(pid);
    room.camViewers?.delete(pid);
    if (!room.disconnectTimers) room.disconnectTimers = new Map();
    if (room.phase === 'LOBBY') {
      if (isExplicitLeave) {
        const oldTimer = room.disconnectTimers.get(pid);
        if (oldTimer) {
          clearTimeout(oldTimer);
          room.disconnectTimers.delete(pid);
        }
        room.players.delete(pid);
      } else {
        const p = room.players.get(pid);
        if (p) {
          p.connected = false;
          const oldTimer = room.disconnectTimers.get(pid);
          if (oldTimer) clearTimeout(oldTimer);
          const timer = setTimeout(() => {
            room.disconnectTimers?.delete(pid);
            const cur = room.players.get(pid);
            if (cur && !cur.connected && room.phase === 'LOBBY' && !room.sockets.has(pid)) {
              room.players.delete(pid);
              if (room.sockets.size > 0) broadcast(room);
            }
          }, 20000);
          timer.unref?.();
          room.disconnectTimers.set(pid, timer);
        }
      }
    } else {
      const p = room.players.get(pid);
      if (p) {
        p.connected = false;
        p.isBot = true;
        if (p.inVentId && !p.botVentExitAt) {
          p.botVentExitAt = Date.now() + 1800;
        }
      }
    }
    migrateHost(room);
    room.lastActivity = Date.now();
    if (room.sockets.size > 0) broadcast(room);
  }

  ws.on('pong', () => {
    ws.isAlive = true;
  });

  ws.on('message', (raw) => {
    const now = Date.now();
    if (now - windowStart > RATE_LIMIT_WINDOW_MS) {
      windowStart = now;
      msgCount = 0;
    }
    if (++msgCount > MAX_MSGS_PER_WINDOW) return;

    let msg;
    try {
      msg = JSON.parse(String(raw));
    } catch {
      return;
    }
    if (!msg || typeof msg !== 'object') return;

    if (msg.type === 'ping') {
      ws.isAlive = true;
      if (ws.readyState === 1 && typeof msg.t === 'number' && Number.isFinite(msg.t)) {
        ws.send(JSON.stringify({ type: 'pong', t: msg.t }));
      }
      return;
    }

    if (msg.type === 'create_room') {
      if (currentRoom) leaveCurrentRoom(ws);
      if (rooms.size >= MAX_ROOMS) {
        ws.send(JSON.stringify({ type: 'error', message: 'Server room limit reached.' }));
        return;
      }
      const code = makeCode();
      if (!code) {
        ws.send(JSON.stringify({ type: 'error', message: 'Unable to allocate room code.' }));
        return;
      }
      playerId = `p-${crypto.randomBytes(6).toString('hex')}`;
      const token = makeToken();
      currentRoom = {
        code,
        hostId: playerId,
        phase: 'LOBBY',
        phaseEndsAt: 0,
        matchStartTime: 0,
        lastActivity: now,
        settings: defaultSettings(),
        players: new Map(),
        sockets: new Map(),
        bodies: [],
        noiseAlert: null,
        sabotage: null,
        sabotageCooldownUntil: 0,
        doorCooldownUntil: 0,
        doorsClosedUntil: 0,
        meetingCooldownUntil: 0,
        bannedTokens: new Set(),
        camViewers: new Set(),
        meeting: null,
        ejection: null,
        result: null,
        lobbyMessages: [],
        lobbyMsgCounter: 0,
        posDirty: false,
      };
      currentRoom.players.set(playerId, {
        id: playerId,
        token,
        name: String(msg.name || 'Pilot').trim().slice(0, 14) || 'Pilot',
        suitIndex: clamp(Math.round(Number(msg.suitIndex) || 0), 0, 9),
        visorTint: VALID_VISORS.has(msg.visorTint) ? msg.visorTint : 'sky',
        badgeStyle: VALID_BADGES.has(msg.badgeStyle) ? msg.badgeStyle : 'outline',
        hat: VALID_HATS.has(msg.hat) ? msg.hat : 'auto',
        cardStyle: VALID_CARDS.has(msg.cardStyle) ? msg.cardStyle : 'ivory',
        isBot: false,
        connected: true,
        inMatch: true,
        seatIndex: 0,
        role: 'CREW',
        subRole: 'STANDARD',
        x: SPAWN_POINTS[0].x,
        y: SPAWN_POINTS[0].y,
        vx: 0,
        vy: 0,
        facingX: 1,
        facingY: 0,
        alive: true,
        ejected: false,
        inVentId: null,
        ventExitAt: 0,
        ventCooldownUntil: 0,
        disguisePlayerId: null,
        morphEndsAt: 0,
        eliminateCooldownUntil: 0,
        killCdRemainMs: 0,
        emergenciesLeft: 1,
        tasks: [],
        lastMoveAt: now,
      });
      currentRoom.sockets.set(playerId, ws);
      rooms.set(code, currentRoom);
      ws.send(JSON.stringify({ type: 'joined', playerId, token, snapshot: makeSnapshot(currentRoom, playerId) }));
      return;
    }

    if (msg.type === 'join_room') {
      if (currentRoom) leaveCurrentRoom(ws);
      const code = String(msg.code || '').toUpperCase().trim();
      const room = rooms.get(code);
      if (!room) {
        ws.send(JSON.stringify({ type: 'error', message: `Room ${code} not found.` }));
        return;
      }
      if (msg.token && room.bannedTokens && room.bannedTokens.has(msg.token)) {
        ws.send(JSON.stringify({ type: 'error', message: 'You were removed from this room.' }));
        return;
      }

      if (msg.token) {
        for (const p of room.players.values()) {
          if (p.token && p.token === msg.token) {
            const heldTimer = room.disconnectTimers?.get(p.id);
            if (heldTimer) {
              clearTimeout(heldTimer);
              room.disconnectTimers.delete(p.id);
            }
            p.connected = true;
            p.isBot = false;
            playerId = p.id;
            currentRoom = room;
            const oldWs = room.sockets.get(playerId);
            room.sockets.set(playerId, ws);
            if (oldWs && oldWs !== ws && oldWs.readyState <= 1) {
              try { oldWs.close(); } catch {}
            }
            migrateHost(room);
            ws.send(JSON.stringify({ type: 'joined', playerId, token: p.token, snapshot: makeSnapshot(room, playerId) }));
            broadcast(room);
            return;
          }
        }
      }

      const isLateSpectator = room.phase !== 'LOBBY';
      if (room.players.size >= 20) {
        ws.send(JSON.stringify({ type: 'error', message: 'Room is full.' }));
        return;
      }
      const seat = isLateSpectator ? -1 : getFirstFreeSeat(room);
      const joinInMatch = !isLateSpectator && seat >= 0;
      playerId = `p-${crypto.randomBytes(6).toString('hex')}`;
      const token = makeToken();
      currentRoom = room;
      room.lastActivity = now;
      const sp = joinInMatch ? SPAWN_POINTS[seat % SPAWN_POINTS.length] : EMERGENCY_POS;
      room.players.set(playerId, {
        id: playerId,
        token,
        name: String(msg.name || 'Crew').trim().slice(0, 14) || 'Crew',
        suitIndex: pickUniqueSuit(room, msg.suitIndex),
        visorTint: VALID_VISORS.has(msg.visorTint) ? msg.visorTint : 'sky',
        badgeStyle: VALID_BADGES.has(msg.badgeStyle) ? msg.badgeStyle : 'outline',
        hat: VALID_HATS.has(msg.hat) ? msg.hat : 'auto',
        cardStyle: VALID_CARDS.has(msg.cardStyle) ? msg.cardStyle : 'ivory',
        isBot: false,
        connected: true,
        inMatch: joinInMatch,
        seatIndex: joinInMatch ? seat : -1,
        role: 'CREW',
        subRole: 'STANDARD',
        x: sp.x,
        y: sp.y,
        vx: 0,
        vy: 0,
        facingX: sp.x <= 1200 ? 1 : -1,
        facingY: 0,
        alive: joinInMatch,
        ejected: !joinInMatch,
        inVentId: null,
        ventExitAt: 0,
        ventCooldownUntil: 0,
        disguisePlayerId: null,
        morphEndsAt: 0,
        eliminateCooldownUntil: 0,
        killCdRemainMs: 0,
        emergenciesLeft: joinInMatch ? room.settings.emergencyMeetings : 0,
        tasks: [],
        lastMoveAt: now,
      });
      room.sockets.set(playerId, ws);
      ws.send(JSON.stringify({ type: 'joined', playerId, token, snapshot: makeSnapshot(room, playerId) }));
      broadcast(room);
      return;
    }

    if (!currentRoom || !playerId) return;
    currentRoom.lastActivity = now;
    const player = currentRoom.players.get(playerId);
    if (!player) return;

    if (msg.type === 'leave_room') {
      leaveCurrentRoom(ws, true);
      return;
    }

    if (msg.type === 'update_profile' && currentRoom.phase === 'LOBBY') {
      if (typeof msg.name === 'string' && msg.name.trim()) player.name = msg.name.trim().slice(0, 14);
      if (msg.suitIndex !== undefined) {
        const rawSuit = Number(msg.suitIndex);
        if (Number.isFinite(rawSuit)) {
          const nextSuit = clamp(Math.round(rawSuit), 0, 9);
          const taken = Array.from(currentRoom.players.values()).some((o) => o.id !== player.id && o.suitIndex === nextSuit);
          if (!taken) player.suitIndex = nextSuit;
        }
      }
      if (VALID_VISORS.has(msg.visorTint)) player.visorTint = msg.visorTint;
      if (VALID_BADGES.has(msg.badgeStyle)) player.badgeStyle = msg.badgeStyle;
      if (VALID_HATS.has(msg.hat)) player.hat = msg.hat;
      if (VALID_CARDS.has(msg.cardStyle)) player.cardStyle = msg.cardStyle;
      broadcast(currentRoom);
    } else if (msg.type === 'lobby_chat') {
      if (now - (player.lastChatAt || 0) < CHAT_COOLDOWN_MS) return;
      player.lastChatAt = now;
      const text = String(msg.text || '').trim().slice(0, 100);
      if (!text) return;
      currentRoom.lobbyMsgCounter = (currentRoom.lobbyMsgCounter || 0) + 1;
      currentRoom.lobbyMessages.push({
        id: `lc-${now}-${currentRoom.lobbyMsgCounter}`,
        senderName: player.name,
        suitIndex: player.suitIndex,
        text,
      });
      if (currentRoom.lobbyMessages.length > 30) currentRoom.lobbyMessages.shift();
      broadcast(currentRoom);
    } else if (msg.type === 'update_settings' && playerId === currentRoom.hostId && currentRoom.phase === 'LOBBY') {
      currentRoom.settings = sanitizeSettings(currentRoom.settings, msg.settings);
      ensureRoomSeats(currentRoom);
      broadcast(currentRoom);
    } else if (msg.type === 'kick_out' && playerId === currentRoom.hostId && currentRoom.phase === 'LOBBY') {
      const targetId = String(msg.targetId || '');
      const targetP = currentRoom.players.get(targetId);
      if (targetP && targetId !== currentRoom.hostId) {
        targetP.inMatch = false;
        targetP.seatIndex = -1;
        targetP.vx = 0;
        targetP.vy = 0;
        broadcast(currentRoom);
      }
    } else if (msg.type === 'kick_in' && playerId === currentRoom.hostId && currentRoom.phase === 'LOBBY') {
      const targetId = String(msg.targetId || '');
      const targetP = currentRoom.players.get(targetId);
      if (targetP && targetP.inMatch === false) {
        const seat = getFirstFreeSeat(currentRoom);
        if (seat < 0) {
          ws.send(JSON.stringify({ type: 'error', message: 'No open seats left.' }));
          return;
        }
        targetP.inMatch = true;
        targetP.wantsNextMatch = false;
        targetP.seatIndex = seat;
        const sp = SPAWN_POINTS[seat % SPAWN_POINTS.length];
        targetP.x = sp.x;
        targetP.y = sp.y;
        targetP.facingX = sp.x <= 1200 ? 1 : -1;
        broadcast(currentRoom);
      }
    } else if (msg.type === 'join_next') {
      if (player.inMatch === false) {
        player.wantsNextMatch = Boolean(msg.queued);
        broadcast(currentRoom);
      }
    } else if (msg.type === 'switch_seat' && currentRoom.phase === 'LOBBY') {
      const maxSeats = clamp(Number(currentRoom.settings.playerCount) || 6, 4, 10);
      const toSeat = Math.round(Number(msg.toSeat));
      if (!Number.isInteger(toSeat) || toSeat < 0 || toSeat >= maxSeats) return;
      const isHost = playerId === currentRoom.hostId;
      const fromId = isHost && msg.fromId ? String(msg.fromId) : playerId;
      if (!isHost && fromId !== playerId) return;
      const mover = currentRoom.players.get(fromId);
      if (!mover) return;
      const occupant = Array.from(currentRoom.players.values()).find(
        (p) => p.id !== fromId && p.inMatch !== false && p.seatIndex === toSeat
      );
      if (!isHost && occupant) return;
      const prevSeat = mover.inMatch !== false && typeof mover.seatIndex === 'number' ? mover.seatIndex : -1;
      if (occupant) {
        if (prevSeat >= 0) {
          occupant.seatIndex = prevSeat;
          const osp = SPAWN_POINTS[prevSeat % SPAWN_POINTS.length];
          occupant.x = osp.x;
          occupant.y = osp.y;
          occupant.facingX = osp.x <= 1200 ? 1 : -1;
        } else {
          occupant.inMatch = false;
          occupant.seatIndex = -1;
        }
      }
      mover.inMatch = true;
      mover.seatIndex = toSeat;
      const msp = SPAWN_POINTS[toSeat % SPAWN_POINTS.length];
      mover.x = msp.x;
      mover.y = msp.y;
      mover.facingX = msp.x <= 1200 ? 1 : -1;
      broadcast(currentRoom);
    } else if (msg.type === 'kick_player' && playerId === currentRoom.hostId && currentRoom.phase === 'LOBBY') {
      const targetId = String(msg.targetId || '');
      if (targetId && targetId !== currentRoom.hostId && currentRoom.players.has(targetId)) {
        const targetP = currentRoom.players.get(targetId);
        if (targetP?.token) currentRoom.bannedTokens?.add(targetP.token);
        const tWs = currentRoom.sockets.get(targetId);
        if (tWs && tWs.readyState === 1) {
          tWs.send(JSON.stringify({ type: 'error', message: 'Removed from lobby by host.' }));
          tWs.close();
        }
        currentRoom.sockets.delete(targetId);
        currentRoom.camViewers?.delete(targetId);
        currentRoom.players.delete(targetId);
        broadcast(currentRoom);
      }
    } else if (msg.type === 'skip_phase' && playerId === currentRoom.hostId) {
      if (currentRoom.phase === 'MEETING') {
        currentRoom.phase = 'VOTING';
        currentRoom.phaseEndsAt = now + Math.max(5000, (Number(currentRoom.settings.votingTime) || 40) * 1000);
        if (currentRoom.meeting) currentRoom.meeting.phaseEndsAt = currentRoom.phaseEndsAt;
        broadcast(currentRoom);
      } else if (currentRoom.phase === 'VOTING') {
        resolveVotes(currentRoom);
        currentRoom.phase = 'VOTE_REVEAL';
        currentRoom.phaseEndsAt = now + VOTE_REVEAL_MS;
        broadcast(currentRoom);
      }
    } else if (msg.type === 'return_lobby' && playerId === currentRoom.hostId) {
      returnRoomToLobby(currentRoom);
      broadcast(currentRoom);
    } else if (msg.type === 'move' && (currentRoom.phase === 'LOBBY' || currentRoom.phase === 'PLAYING')) {
      if (player.inVentId) return;
      const dtSec = clamp((now - (player.lastMoveAt || now)) / 1000, 0.04, 0.6);
      player.lastMoveAt = now;
      const maxDist = BASE_SPEED * (currentRoom.settings.speedMultiplier || 1) * (player.alive ? 1.55 : 1.75) * dtSec + 32;
      const rawX = clamp(Number(msg.x) || player.x, 80, WORLD_W - 80);
      const rawY = clamp(Number(msg.y) || player.y, 60, WORLD_H - 60);
      const dist = Math.hypot(rawX - player.x, rawY - player.y);
      const scale = dist > maxDist ? maxDist / dist : 1;
      const targetX = player.x + (rawX - player.x) * scale;
      const targetY = player.y + (rawY - player.y) * scale;

      if (!player.alive) {
        // Ghosts phase through walls and doors
        player.x = targetX;
        player.y = targetY;
      } else {
        // Living players validated against station floors, props & sealed corridor doors in <= 16px steps
        const doorsClosed = now < (currentRoom.doorsClosedUntil || 0);
        const totalDx = targetX - player.x;
        const totalDy = targetY - player.y;
        const segDist = Math.hypot(totalDx, totalDy);
        const steps = Math.max(1, Math.ceil(segDist / 16));
        const stepDx = totalDx / steps;
        const stepDy = totalDy / steps;
        for (let i = 0; i < steps; i++) {
          const nextX = player.x + stepDx;
          if (isPointWalkable(nextX, player.y, doorsClosed)) player.x = nextX;
          const nextY = player.y + stepDy;
          if (isPointWalkable(player.x, nextY, doorsClosed)) player.y = nextY;
        }
      }
      player.vx = clamp(Number(msg.vx) || 0, -400, 400);
      player.vy = clamp(Number(msg.vy) || 0, -400, 400);
      if (Math.abs(player.vx) > 2) player.facingX = player.vx >= 0 ? 1 : -1;
      currentRoom.posDirty = true;
    } else if (
      msg.type === 'start_match' &&
      playerId === currentRoom.hostId &&
      (currentRoom.phase === 'LOBBY' || currentRoom.phase === 'RESULTS')
    ) {
      currentRoom.settings = sanitizeSettings(currentRoom.settings, msg.settings);
      if (currentRoom.phase === 'RESULTS') {
        promoteQueuedSpectators(currentRoom);
      }
      backfillBots(currentRoom);
      const activeCount = Array.from(currentRoom.players.values()).filter((p) => p.inMatch !== false).length;
      if (activeCount < 3) {
        if (ws.readyState === 1) {
          ws.send(JSON.stringify({ type: 'error', message: 'Need at least 3 seated players to start.' }));
        }
        return;
      }
      assignRoles(currentRoom);
      currentRoom.bodies = [];
      currentRoom.noiseAlert = null;
      currentRoom.sabotage = null;
      currentRoom.sabotageCooldownUntil = now + 12000;
      currentRoom.doorCooldownUntil = now + 8000;
      currentRoom.meetingCooldownUntil = now + 10000;
      currentRoom.camViewers?.clear();
      currentRoom.meeting = null;
      currentRoom.ejection = null;
      currentRoom.result = null;
      currentRoom.doorsClosedUntil = 0;
      currentRoom.matchStartTime = now;
      currentRoom.phase = 'ROLE_REVEAL';
      currentRoom.phaseEndsAt = now + 3200;
      broadcast(currentRoom);
    } else if (msg.type === 'task_complete' && player.inMatch !== false && currentRoom.phase === 'PLAYING' && player.role === 'CREW') {
      const stationId = String(msg.stationId || '');
      const task = (player.tasks || []).find((t) => t.stationId === stationId && !t.completed);
      if (!task) return;
      const st = TASK_STATIONS.find((s) => s.id === stationId);
      if (!st || Math.hypot(st.x - player.x, st.y - player.y) > 190 || (player.alive && !hasBotLineOfSight(player.x, player.y, st.x, st.y, currentRoom, now))) {
        ws.send(JSON.stringify({ type: 'error', message: 'Task not completed. Move closer and try again.' }));
        return;
      }
      task.completed = true;
      if (player.alive && currentRoom.settings.visualTasks && VISUAL_TASK_IDS.has(stationId)) {
        player.visualTaskUntil = now + 2600;
        recordBotVisual(currentRoom, player, now, hasBotLineOfSight);
      }
      checkWin(currentRoom);
      broadcast(currentRoom);
    } else if (msg.type === 'eliminate' && player.inMatch !== false && currentRoom.phase === 'PLAYING' && player.role === 'IMPOSTOR' && player.alive && !player.inVentId) {
      if (now < player.eliminateCooldownUntil) return;
      const victim = currentRoom.players.get(msg.targetId);
      if (victim && victim.alive && !victim.inVentId && victim.role === 'CREW') {
        const dist = Math.hypot(victim.x - player.x, victim.y - player.y);
        if (dist <= getTagRadius(currentRoom.settings) + 32 && hasBotLineOfSight(player.x, player.y, victim.x, victim.y, currentRoom, now)) {
          victim.alive = false;
          recordBotElimination(currentRoom, player, victim, now, hasBotLineOfSight);
          player.eliminateCooldownUntil = now + currentRoom.settings.eliminateCooldown * 1000;
          const isNoise = victim.subRole === 'NOISEMAKER';
          const rm = getRoomAt(victim.x, victim.y);
          const disguisedTarget = player.disguisePlayerId ? currentRoom.players.get(player.disguisePlayerId) : null;
          const killerSrc = disguisedTarget || player;
          currentRoom.bodies.push({
            id: `b-${victim.id}-${now}`,
            playerId: victim.id,
            suitIndex: victim.suitIndex,
            name: victim.name,
            x: victim.x,
            y: victim.y,
            roomId: rm.id,
            spawnTime: now,
            scanned: false,
            noisemakerUntil: isNoise ? now + NOISEMAKER_ALERT_MS : undefined,
            killerLook: {
              suitIndex: killerSrc.suitIndex,
              visorTint: killerSrc.visorTint ?? 'sky',
              hat: killerSrc.hat ?? 'auto',
            },
          });
          if (isNoise) {
            currentRoom.noiseAlert = {
              x: victim.x,
              y: victim.y,
              roomName: rm.name,
              until: now + NOISEMAKER_ALERT_MS,
            };
          }
          checkWin(currentRoom);
          broadcast(currentRoom);
        }
      }
    } else if (msg.type === 'sabotage' && player.inMatch !== false && currentRoom.phase === 'PLAYING' && player.role === 'IMPOSTOR') {
      if (msg.kind === 'doors') {
        if (now < currentRoom.doorCooldownUntil) return;
        currentRoom.doorCooldownUntil = now + DOOR_CD_MS;
        currentRoom.doorsClosedUntil = now + DOOR_SEAL_MS;
        broadcast(currentRoom);
      } else if (
        typeof msg.kind === 'string' &&
        Object.hasOwn(SABOTAGE_META, msg.kind) &&
        !currentRoom.sabotage &&
        now >= currentRoom.sabotageCooldownUntil
      ) {
        const meta = SABOTAGE_META[msg.kind];
        currentRoom.sabotage = {
          id: meta.id,
          label: meta.label,
          startedAt: now,
          deadline: meta.countdown ? now + meta.countdown * 1000 : null,
          fixX: meta.fixX,
          fixY: meta.fixY,
          fixRoomId: meta.fixRoomId,
          fixBX: meta.fixBX,
          fixBY: meta.fixBY,
          fixBRoomId: meta.fixBRoomId,
          fixedA: false,
          fixedB: !meta.fixBX,
          kind: meta.kind,
        };
        broadcast(currentRoom);
      }
    } else if (msg.type === 'fix_sabotage' && player.inMatch !== false && currentRoom.phase === 'PLAYING' && currentRoom.sabotage && player.alive && !player.inVentId) {
      const isNodeB = msg.node === 'B' && currentRoom.sabotage.fixBX !== undefined;
      const fx = isNodeB ? currentRoom.sabotage.fixBX : currentRoom.sabotage.fixX;
      const fy = isNodeB ? currentRoom.sabotage.fixBY : currentRoom.sabotage.fixY;
      if (Math.hypot(player.x - fx, player.y - fy) > 195 || !hasBotLineOfSight(player.x, player.y, fx, fy, currentRoom, now)) {
        ws.send(JSON.stringify({ type: 'error', message: 'Repair not completed. Move closer and try again.' }));
        return;
      }
      if (isNodeB) currentRoom.sabotage.fixedB = true;
      else currentRoom.sabotage.fixedA = true;
      if (currentRoom.sabotage.fixedA && currentRoom.sabotage.fixedB) {
        currentRoom.sabotage = null;
        currentRoom.sabotageCooldownUntil = now + SABOTAGE_CD_MS;
      }
      broadcast(currentRoom);
    } else if (msg.type === 'scan_body' && player.inMatch !== false && currentRoom.phase === 'PLAYING' && player.alive && !player.inVentId && player.subRole === 'MEDIC' && !player.medicScanUsed) {
      const body = currentRoom.bodies.find((b) => b.id === msg.bodyId);
      if (body && !body.scanned && Math.hypot(body.x - player.x, body.y - player.y) <= 220 && hasBotLineOfSight(player.x, player.y, body.x, body.y, currentRoom, now)) {
        body.scanned = true;
        player.medicScanUsed = true;
        broadcast(currentRoom);
      }
    } else if (msg.type === 'vent' && player.inMatch !== false && currentRoom.phase === 'PLAYING' && (player.role === 'IMPOSTOR' || player.subRole === 'ENGINEER') && player.alive) {
      const nextVentId = msg.ventId ? String(msg.ventId) : null;
      if (nextVentId && !VENTS.has(nextVentId)) return;
      if (!player.inVentId && nextVentId) {
        // Entering vent: verify proximity, line of sight, pause kill cooldown for Impostors, enforce cooldown for Engineers
        const v = VENTS.get(nextVentId);
        if (Math.hypot(v.x - player.x, v.y - player.y) > 120 || !hasBotLineOfSight(player.x, player.y, v.x, v.y, currentRoom, now)) return;
        if (player.subRole === 'ENGINEER' && player.role !== 'IMPOSTOR' && now < player.ventCooldownUntil) return;
        player.killCdRemainMs = Math.max(0, player.eliminateCooldownUntil - now);
        player.inVentId = nextVentId;
        player.ventExitAt = player.subRole === 'ENGINEER' && player.role !== 'IMPOSTOR' ? now + ENGINEER_VENT_MS : 0;
        player.x = v.x;
        player.y = v.y;
        markVentAnimation(currentRoom, nextVentId, now);
        recordBotVent(currentRoom, player, now, hasBotLineOfSight);
      } else if (player.inVentId && nextVentId) {
        const cur = VENTS.get(player.inVentId);
        if (!cur || !cur.links.includes(nextVentId)) return;
        const v = VENTS.get(nextVentId);
        player.inVentId = nextVentId;
        player.x = v.x;
        player.y = v.y;
      } else if (player.inVentId && !nextVentId) {
        // Exiting vent: resume kill cooldown
        markVentAnimation(currentRoom, player.inVentId, now);
        player.inVentId = null;
        player.ventExitAt = 0;
        recordBotVent(currentRoom, player, now, hasBotLineOfSight);
        if (player.role === 'IMPOSTOR') {
          player.eliminateCooldownUntil = now + (player.killCdRemainMs || 0);
        } else {
          player.ventCooldownUntil = now + ENGINEER_VENT_CD_MS;
        }
      }
      broadcast(currentRoom);
    } else if (msg.type === 'morph' && player.inMatch !== false && currentRoom.phase === 'PLAYING' && player.role === 'IMPOSTOR' && player.subRole === 'SHAPESHIFTER' && player.alive && !player.inVentId) {
      if (!msg.targetId) {
        if (!player.disguisePlayerId) return;
        player.disguisePlayerId = null;
        player.morphEndsAt = 0;
        player.morphCooldownUntil = now + SHAPESHIFT_CD_MS;
      } else {
        if (now < (player.morphCooldownUntil || 0) || player.morphEndsAt > now) return;
        const target = currentRoom.players.get(String(msg.targetId));
        if (!target || !target.alive || target.id === player.id) return;
        player.disguisePlayerId = target.id;
        player.morphEndsAt = now + SHAPESHIFT_MS;
      }
      broadcast(currentRoom);
    } else if (msg.type === 'report' && player.inMatch !== false && player.alive && !player.inVentId && currentRoom.phase === 'PLAYING') {
      const body = currentRoom.bodies.find((b) => b.id === msg.bodyId);
      if (body && Math.hypot(body.x - player.x, body.y - player.y) <= 220 && hasBotLineOfSight(player.x, player.y, body.x, body.y, currentRoom, now)) {
        startMeeting(currentRoom, player, 'body', body);
      }
    } else if (msg.type === 'watch_cams' && currentRoom.settings.enableCameras && player.inMatch !== false && currentRoom.phase === 'PLAYING' && player.alive && !player.inVentId) {
      if (!currentRoom.camViewers) currentRoom.camViewers = new Set();
      const prev = currentRoom.camViewers.size;
      if (msg.active) currentRoom.camViewers.add(playerId);
      else currentRoom.camViewers.delete(playerId);
      if (currentRoom.camViewers.size !== prev) broadcast(currentRoom);
    } else if (
      msg.type === 'emergency' &&
      player.inMatch !== false &&
      player.alive &&
      !player.inVentId &&
      currentRoom.phase === 'PLAYING' &&
      !currentRoom.sabotage &&
      now >= (currentRoom.meetingCooldownUntil || 0) &&
      (player.emergenciesLeft || 0) > 0
    ) {
      if (Math.hypot(player.x - EMERGENCY_POS.x, player.y - EMERGENCY_POS.y) <= EMERGENCY_RADIUS + 105) {
        startMeeting(currentRoom, player, 'emergency');
      }
    } else if (
      msg.type === 'chat' &&
      player.inMatch !== false &&
      currentRoom.meeting &&
      (currentRoom.phase === 'MEETING' || currentRoom.phase === 'VOTING' || currentRoom.phase === 'VOTE_REVEAL')
    ) {
      if (now - (player.lastChatAt || 0) < CHAT_COOLDOWN_MS) return;
      player.lastChatAt = now;
      const text = String(msg.text || '').trim().slice(0, 120);
      const iconId = VALID_ICONS.has(msg.iconId) ? msg.iconId : undefined;
      if (!text && !iconId) return;
      currentRoom.meeting.messages.push({
        id: `m-${now}-${Math.floor(Math.random() * 999)}`,
        senderId: player.id,
        senderName: player.name,
        suitIndex: player.suitIndex,
        text,
        iconId,
        timestamp: now,
        channel: player.alive ? 'all' : 'ghost',
      });
      if (currentRoom.meeting.messages.length > 72) currentRoom.meeting.messages.splice(1, 1);
      broadcast(currentRoom);
    } else if (msg.type === 'vote' && player.inMatch !== false && currentRoom.meeting && player.alive && currentRoom.phase === 'VOTING') {
      if (!currentRoom.meeting.votes[playerId]) {
        const targetId = String(msg.targetId || 'SKIP');
        if (targetId !== 'SKIP') {
          const targetPlayer = currentRoom.players.get(targetId);
          if (!targetPlayer || !targetPlayer.alive) return;
        }
        currentRoom.meeting.votes[playerId] = targetId;
        if (allAliveVoted(currentRoom)) {
          resolveVotes(currentRoom);
          currentRoom.phase = 'VOTE_REVEAL';
          currentRoom.phaseEndsAt = now + VOTE_REVEAL_MS;
        }
        broadcast(currentRoom);
      }
    }
  });

  ws.on('close', () => {
    leaveCurrentRoom(ws, false);
  });
});

// The same phase sweep is used by the server and deterministic match simulations.
export function advanceRoom(room, now, dt) {
  // Expire Engineer vent timers & Shapeshifter disguises
  let timedChanged = false;
  for (const p of room.players.values()) {
    if (p.inVentId && p.ventExitAt > 0 && now >= p.ventExitAt) {
        markVentAnimation(room, p.inVentId, now);
      p.inVentId = null;
      p.ventExitAt = 0;
      p.ventCooldownUntil = now + ENGINEER_VENT_CD_MS;
      if (room.phase === 'PLAYING') recordBotVent(room, p, now, hasBotLineOfSight);
      timedChanged = true;
    }
    if (p.disguisePlayerId && p.morphEndsAt > 0 && now >= p.morphEndsAt) {
      p.disguisePlayerId = null;
      p.morphEndsAt = 0;
      p.morphCooldownUntil = now + SHAPESHIFT_CD_MS;
      timedChanged = true;
    }
  }
  if (timedChanged || room.posDirty) {
    room.posDirty = false;
    broadcast(room);
  }

  if (room.phase === 'ROLE_REVEAL' && now >= room.phaseEndsAt) {
    room.phase = 'PLAYING';
    broadcast(room);
  } else if (room.phase === 'PLAYING') {
    if (room.sabotage?.id === 'reactor' && room.sabotage.deadline && now >= room.sabotage.deadline) {
      const { tasksDone, tasksTotal } = countTasks(room);
      const durationSec = Math.max(1, Math.round((now - (room.matchStartTime || now)) / 1000));
      room.phase = 'RESULTS';
      room.phaseEndsAt = now + RESULTS_AUTO_RESET_MS;
      room.result = {
        winner: 'IMPOSTOR',
        reason: 'IMPOSTOR_REACTOR',
        impostorIds: Array.from(room.players.values()).filter((p) => p.role === 'IMPOSTOR').map((p) => p.id),
        tasksDone,
        tasksTotal,
        durationSec,
      };
      broadcast(room);
    } else {
      tickRoomBots(room, now, dt);
    }
  } else if (room.phase === 'MEETING_BANNER' && now >= room.phaseEndsAt) {
    const discMs = Math.max(0, (Number(room.settings.discussionTime) || 0) * 1000);
    if (discMs === 0) {
      room.phase = 'VOTING';
      room.phaseEndsAt = now + Math.max(5000, (Number(room.settings.votingTime) || 40) * 1000);
    } else {
      room.phase = 'MEETING';
      room.phaseEndsAt = now + discMs;
    }
    if (room.meeting) room.meeting.phaseEndsAt = room.phaseEndsAt;
    broadcast(room);
  } else if (room.phase === 'MEETING' && now >= room.phaseEndsAt) {
    room.phase = 'VOTING';
    room.phaseEndsAt = now + Math.max(5000, (Number(room.settings.votingTime) || 40) * 1000);
    if (room.meeting) room.meeting.phaseEndsAt = room.phaseEndsAt;
    broadcast(room);
  } else if (room.phase === 'MEETING') {
    tickRoomBots(room, now, dt);
  } else if (room.phase === 'VOTING') {
    if (now >= room.phaseEndsAt) {
      resolveVotes(room);
      room.phase = 'VOTE_REVEAL';
      room.phaseEndsAt = now + VOTE_REVEAL_MS;
      broadcast(room);
    } else {
      tickRoomBots(room, now, dt);
    }
  } else if (room.phase === 'VOTE_REVEAL' && now >= room.phaseEndsAt) {
    room.phase = 'EJECTION';
    room.phaseEndsAt = now + EJECTION_MS;
    broadcast(room);
  } else if (room.phase === 'EJECTION' && now >= room.phaseEndsAt) {
    if (!checkWin(room)) {
      room.phase = 'PLAYING';
      room.bodies = [];
      room.meeting = null;
      room.ejection = null;
      resetPositionsToTable(room);
      resetBotRound(room);
    }
    broadcast(room);
  } else if (room.phase === 'RESULTS' && room.phaseEndsAt > 0 && now >= room.phaseEndsAt) {
    returnRoomToLobby(room);
    broadcast(room);
  }
}

let lastSweep = Date.now();
const phaseTimer = process.env.AMONG_V_TEST_MODE === '1' ? null : setInterval(() => {
  const now = Date.now();
  const dt = Math.min(0.4, (now - lastSweep) / 1000);
  lastSweep = now;
  for (const room of rooms.values()) advanceRoom(room, now, dt);
}, 200);

const hbTimer = process.env.AMONG_V_TEST_MODE === '1' ? null : setInterval(() => {
  for (const ws of wss.clients) {
    if (ws.isAlive === false) {
      ws.terminate();
      continue;
    }
    ws.isAlive = false;
    ws.ping();
  }
}, HEARTBEAT_INTERVAL_MS);

const cleanupTimer = process.env.AMONG_V_TEST_MODE === '1' ? null : setInterval(() => {
  const now = Date.now();
  for (const [code, room] of rooms.entries()) {
    if (room.sockets.size === 0 && now - room.lastActivity > STALE_ROOM_MS) {
      rooms.delete(code);
    }
  }
}, CLEANUP_INTERVAL_MS);

wss.on('close', () => {
  clearInterval(phaseTimer);
  clearInterval(hbTimer);
  clearInterval(cleanupTimer);
});

if (process.env.AMONG_V_TEST_MODE !== '1') {
  server.listen(PORT, () => {
    console.log(`[Among V Authoritative Server] HTTP /health & WS listening on :${PORT}`);
  });
}

export const serverTestApi = { defaultSettings, backfillBots, assignRoles, startMeeting, tickRoomBots, visibleHuntTargets, hasBotLineOfSight, isPointInFloor, markVentAnimation, makeSnapshot };
