import {
  ActionAvailability,
  ActiveSabotage,
  BadgeStyle,
  ChatMessage,
  ChatNameRef,
  DoorState,
  DownedBody,
  EjectionState,
  GameSettings,
  MatchResult,
  MeetingState,
  NoiseAlert,
  Player,
  PlayerTaskState,
  QuickIconId,
  Role,
  SUIT_PALETTES,
  SabotageKind,
  SubRole,
  VisorTint,
  WinReason,
} from '../types';
import {
  CONSOLES,
  DOORS,
  EMERGENCY_POS,
  EMERGENCY_RADIUS,
  INTERACT_RADIUS,
  PLAYER_RADIUS,
  REPORT_RADIUS,
  SABOTAGES,
  SPAWN_POINTS,
  TASK_STATIONS,
  VENTS,
  WORLD_H,
  WORLD_W,
  getRoomAt,
  getStationById,
  doorOverlapDepth,
  getVentById,
  isPointWalkable,
} from './mapData';
import { EffectsPool } from '../core/pools';
import { hasLineOfSight } from './lighting';

function getSuitPalette(suitIndex: number) {
  const idx = Number.isFinite(suitIndex)
    ? Math.max(0, Math.min(SUIT_PALETTES.length - 1, Math.floor(suitIndex)))
    : 0;
  return SUIT_PALETTES[idx];
}

const BOT_NAMES = [
  'Nova',
  'Orin',
  'Vega',
  'Kestrel',
  'Luma',
  'Taro',
  'Sora',
  'Miro',
  'Juno',
  'Aero',
];

const BASE_SPEED = 240;
const INITIAL_KILL_COOLDOWN = 10;
const ENGINEER_VENT_COOLDOWN = 18;
const ENGINEER_MAX_VENT_SEC = 12;
const SHAPESHIFT_DURATION = 12;
const SHAPESHIFT_COOLDOWN = 20;
const NOISEMAKER_ALERT_MS = 6000;
const DOOR_SEAL_MS = 10000;

export interface EngineCallbacks {
  onEliminate?: (killer: Player, victim: Player) => void;
  onNoisemaker?: (alert: NoiseAlert) => void;
  onMorph?: (player: Player) => void;
  onTaskComplete?: (player: Player, task: PlayerTaskState) => void;
  onMeetingStart?: (meeting: MeetingState) => void;
  onSabotage?: (sab: ActiveSabotage) => void;
  onDoorsSealed?: () => void;
  onSabotageFixed?: (id: 'lights' | 'reactor' | 'comms') => void;
  onVoteCast?: (voterId: string, targetId: string) => void;
  onVent?: (player: Player, toVentId: string, visible: boolean) => void;
  onStep?: (player: Player) => void;
  onVisualTask?: (player: Player) => void;
  onWin?: (result: MatchResult) => void;
}

/**
 * Authoritative local simulation engine for Among V.
 * Supports Ghost Mode, special roles (Medic/Engineer), Door/Lights/Dual-Core sabotages,
 * Security/Admin consoles, hit-stop juice, and strict transition validation.
 */
export class GameEngine {
  players: Player[] = [];
  bodies: DownedBody[] = [];
  doors: DoorState[] = [];
  noiseAlert: NoiseAlert | null = null;
  camWatchingCount = 0;
  meetingTaskRatio = 0; // Cached for Task Bar Updates: 'meetings'
  private netTasksDoneOverride: number | null = null;
  private netTasksTotalOverride: number | null = null;
  ventAnims = new Map<string, number>(); // ventId -> open progress timer (seconds)
  settings: GameSettings;
  sabotage: ActiveSabotage | null = null;
  sabotageCooldown = 0;
  doorCooldown = 0;
  meeting: MeetingState | null = null;
  ejection: EjectionState | null = null;
  result: MatchResult | null = null;
  matchStartTime = 0;
  meetingCooldown = 10;
  screenShake = 0;
  hitStopTimer = 0;
  chromaticTimer = 0;
  readonly effects: EffectsPool;
  private callbacks: EngineCallbacks;
  private msgCounter = 0;
  private lastTickPerfMs = 0;

  constructor(settings: GameSettings, effects: EffectsPool, callbacks: EngineCallbacks = {}) {
    this.settings = { ...settings };
    this.effects = effects;
    this.callbacks = callbacks;
    this.initDoors();
  }

  private initDoors(): void {
    this.doors = DOORS.map((d) => ({
      id: d.id,
      closed: false,
      progress: 0,
      closesAt: 0,
    }));
  }

  get localPlayer(): Player | undefined {
    return this.players.find((p) => p.isLocal);
  }

  getTagRadius(): number {
    if (this.settings.tagDistance === 'short') return 82;
    if (this.settings.tagDistance === 'long') return 136;
    return 108;
  }

  getDisplayedTaskRatio(): number | null {
    if (this.sabotage?.id === 'comms') return null;
    if (this.settings.taskBarUpdates === 'never') return null;
    if (this.settings.taskBarUpdates === 'meetings') return this.meetingTaskRatio;
    return this.getTaskProgress().ratio;
  }

  setNetTaskProgress(done: number | null, total: number | null): void {
    if (done === null || total === null || !Number.isFinite(done) || !Number.isFinite(total)) {
      this.netTasksDoneOverride = null;
      this.netTasksTotalOverride = null;
      return;
    }
    this.netTasksDoneOverride = Math.max(0, Math.round(done));
    this.netTasksTotalOverride = Math.max(0, Math.round(total));
  }

  getTaskProgress(): { done: number; total: number; ratio: number } {
    if (this.netTasksDoneOverride !== null && this.netTasksTotalOverride !== null) {
      const done = this.netTasksDoneOverride;
      const total = this.netTasksTotalOverride;
      return { done, total, ratio: total > 0 ? Math.min(1, done / total) : 0 };
    }
    let done = 0;
    let total = 0;
    for (const p of this.players) {
      if (p.inMatch === false || p.role !== 'CREW') continue;
      for (const t of p.tasks) {
        total++;
        if (t.completed) done++;
      }
    }
    return { done, total, ratio: total > 0 ? done / total : 0 };
  }

  setupLobbyRoster(
    localName: string,
    localSuitIndex: number,
    settings: GameSettings,
    localVisor: VisorTint = 'sky',
    localBadge: BadgeStyle = 'outline',
    localHat: Player['hat'] = 'auto',
    localCard: Player['cardStyle'] = 'ivory'
  ): void {
    this.settings = { ...settings };
    const count = Math.max(4, Math.min(10, Math.round(settings.playerCount)));
    this.players = [];
    this.bodies = [];
    this.noiseAlert = null;
    this.camWatchingCount = 0;
    this.meetingTaskRatio = 0;
    this.netTasksDoneOverride = null;
    this.netTasksTotalOverride = null;
    this.sabotage = null;
    this.sabotageCooldown = 0;
    this.doorCooldown = 0;
    this.meeting = null;
    this.ejection = null;
    this.result = null;
    this.meetingCooldown = 0;
    this.screenShake = 0;
    this.hitStopTimer = 0;
    this.chromaticTimer = 0;
    this.lastTickPerfMs = 0;
    this.ventAnims.clear();
    this.initDoors();
    this.effects.clear();

    const usedSuits = new Set<number>([localSuitIndex]);
    const availableNames = BOT_NAMES.filter((n) => n.toLowerCase() !== localName.trim().toLowerCase());
    const tints: VisorTint[] = ['sky', 'gold', 'rose', 'mint', 'violet'];

    const local: Player = {
      id: 'local',
      name: localName.trim().slice(0, 14) || 'Pilot',
      suitIndex: localSuitIndex,
      visorTint: localVisor,
      badgeStyle: localBadge,
      hat: localHat,
      cardStyle: localCard,
      role: 'CREW',
      subRole: 'STANDARD',
      isBot: false,
      isLocal: true,
      connected: true,
      inMatch: true,
      seatIndex: 0,
      x: SPAWN_POINTS[0].x,
      y: SPAWN_POINTS[0].y,
      vx: 0,
      vy: 0,
      lastDirX: 1,
      lastDirY: 0,
      facingX: 1,
      facingY: 0,
      walkPhase: 0,
      breathPhase: 0,
      alive: true,
      ejected: false,
      inVentId: null,
      ventStayTimer: 0,
      eliminateCooldown: 0,
      ventCooldown: 0,
      morphCooldown: 0,
      morphTimer: 0,
      disguisePlayerId: null,
      disguiseLook: null,
      emergenciesLeft: settings.emergencyMeetings,
      medicScanUsed: false,
      tasks: [],
      stepTimer: 0,
      flashTimer: 0,
      visualTaskTimer: 0,
      lungeTimer: 0,
      lungeDirX: 0,
      lungeDirY: 0,
      trailTimer: 0,
    };
    this.players.push(local);

    for (let i = 1; i < count; i++) {
      let suit = 0;
      for (let s = 0; s < SUIT_PALETTES.length; s++) {
        if (!usedSuits.has(s)) {
          suit = s;
          break;
        }
      }
      usedSuits.add(suit);
      const sp = SPAWN_POINTS[i % SPAWN_POINTS.length];
      this.players.push({
        id: `bot-${i}`,
        name: availableNames[(i - 1) % availableNames.length] ?? `Unit-${i}`,
        suitIndex: suit,
        visorTint: tints[i % tints.length],
        badgeStyle: 'outline',
        hat: 'auto',
        cardStyle: (['ivory', 'stripes', 'stars', 'grid', 'hazard', 'circuit'] as const)[i % 6],
        role: 'CREW',
        subRole: 'STANDARD',
        isBot: true,
        isLocal: false,
        connected: true,
        inMatch: true,
        seatIndex: i,
        x: sp.x,
        y: sp.y,
        vx: 0,
        vy: 0,
        lastDirX: sp.x < EMERGENCY_POS.x ? 1 : -1,
        lastDirY: 0,
        facingX: sp.x < EMERGENCY_POS.x ? 1 : -1,
        facingY: 0,
        walkPhase: 0,
        breathPhase: Math.random() * Math.PI * 2,
        alive: true,
        ejected: false,
        inVentId: null,
        ventStayTimer: 0,
        eliminateCooldown: 0,
        ventCooldown: 0,
        morphCooldown: 0,
        morphTimer: 0,
        disguisePlayerId: null,
        disguiseLook: null,
        emergenciesLeft: settings.emergencyMeetings,
        medicScanUsed: false,
        tasks: [],
        stepTimer: 0,
        flashTimer: 0,
        visualTaskTimer: 0,
        lungeTimer: 0,
        lungeDirX: 0,
        lungeDirY: 0,
        trailTimer: 0,
      });
    }
  }

  getFirstFreeSeat(): number {
    const maxSeats = Math.max(4, Math.min(10, Math.round(this.settings.playerCount)));
    const used = new Set<number>();
    for (const p of this.players) {
      if (p.inMatch !== false && typeof p.seatIndex === 'number' && p.seatIndex >= 0 && p.seatIndex < maxSeats) {
        used.add(p.seatIndex);
      }
    }
    for (let i = 0; i < maxSeats; i++) {
      if (!used.has(i)) return i;
    }
    return -1;
  }

  ensureSeats(): void {
    const maxSeats = Math.max(4, Math.min(10, Math.round(this.settings.playerCount)));
    const used = new Set<number>();
    const overflow: Player[] = [];
    for (const p of this.players) {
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
        if (!used.has(i)) {
          assigned = i;
          break;
        }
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

  kickOutPlayer(targetId: string): boolean {
    const p = this.players.find((pl) => pl.id === targetId);
    if (!p || p.inMatch === false) return false;
    p.inMatch = false;
    p.seatIndex = -1;
    p.vx = 0;
    p.vy = 0;
    return true;
  }

  kickInPlayer(targetId: string): boolean {
    const p = this.players.find((pl) => pl.id === targetId);
    if (!p || p.inMatch !== false) return false;
    const seat = this.getFirstFreeSeat();
    if (seat < 0) return false;
    p.inMatch = true;
    p.wantsNextMatch = false;
    p.seatIndex = seat;
    const sp = SPAWN_POINTS[seat % SPAWN_POINTS.length];
    p.x = sp.x;
    p.y = sp.y;
    p.vx = 0;
    p.vy = 0;
    p.facingX = sp.x <= EMERGENCY_POS.x ? 1 : -1;
    return true;
  }

  setJoinNext(playerId: string, queued: boolean): boolean {
    const p = this.players.find((pl) => pl.id === playerId);
    if (!p || p.inMatch !== false) return false;
    p.wantsNextMatch = Boolean(queued);
    return true;
  }

  seatQueuedSpectators(): number {
    let seated = 0;
    for (const p of this.players) {
      if (p.inMatch !== false || !p.wantsNextMatch) continue;
      let seat = this.getFirstFreeSeat();
      if (seat < 0) {
        const bot = this.players.find((b) => b.isBot && b.inMatch !== false && typeof b.seatIndex === 'number' && b.seatIndex >= 0);
        if (!bot) break;
        seat = bot.seatIndex!;
        bot.inMatch = false;
        bot.seatIndex = -1;
      }
      p.inMatch = true;
      p.wantsNextMatch = false;
      p.seatIndex = seat;
      const sp = SPAWN_POINTS[seat % SPAWN_POINTS.length];
      p.x = sp.x;
      p.y = sp.y;
      p.vx = 0;
      p.vy = 0;
      p.facingX = sp.x <= EMERGENCY_POS.x ? 1 : -1;
      seated++;
    }
    return seated;
  }

  switchSeat(fromId: string, toSeat: number): boolean {
    const maxSeats = Math.max(4, Math.min(10, Math.round(this.settings.playerCount)));
    if (!Number.isInteger(toSeat) || toSeat < 0 || toSeat >= maxSeats) return false;
    const mover = this.players.find((pl) => pl.id === fromId);
    if (!mover) return false;
    const occupant = this.players.find((pl) => pl.id !== fromId && pl.inMatch !== false && pl.seatIndex === toSeat);
    const prevSeat = mover.inMatch !== false && typeof mover.seatIndex === 'number' ? mover.seatIndex : -1;

    if (occupant) {
      if (prevSeat >= 0) {
        occupant.seatIndex = prevSeat;
        const osp = SPAWN_POINTS[prevSeat % SPAWN_POINTS.length];
        occupant.x = osp.x;
        occupant.y = osp.y;
        occupant.facingX = osp.x <= EMERGENCY_POS.x ? 1 : -1;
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
    mover.vx = 0;
    mover.vy = 0;
    mover.facingX = msp.x <= EMERGENCY_POS.x ? 1 : -1;
    return true;
  }

  startMatch(): void {
    this.ensureSeats();
    const activePlayers = this.players.filter((p) => p.inMatch !== false);
    const count = activePlayers.length;
    const maxImp = Math.max(1, Math.min(3, Math.floor((count - 1) / 2)));
    const impCount = Math.min(maxImp, Math.max(1, this.settings.impostorCount));

    this.bodies = [];
    this.noiseAlert = null;
    this.camWatchingCount = 0;
    this.meetingTaskRatio = 0;
    this.netTasksDoneOverride = null;
    this.netTasksTotalOverride = null;
    this.sabotage = null;
    this.sabotageCooldown = 12;
    this.doorCooldown = 8;
    this.meeting = null;
    this.ejection = null;
    this.result = null;
    this.meetingCooldown = 10;
    this.screenShake = 0;
    this.hitStopTimer = 0;
    this.chromaticTimer = 0;
    this.lastTickPerfMs = 0;
    this.ventAnims.clear();
    this.initDoors();
    this.matchStartTime = performance.now();
    this.effects.clear();

    const order = activePlayers.map((_, i) => i);
    for (let i = order.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [order[i], order[j]] = [order[j], order[i]];
    }
    const impIndices = new Set(order.slice(0, impCount));

    // Shared Common Task IDs (shuffled & identical for every player!)
    const commonPool = TASK_STATIONS.filter((s) => s.common);
    for (let i = commonPool.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [commonPool[i], commonPool[j]] = [commonPool[j], commonPool[i]];
    }
    const commonCount = Math.max(0, Math.min(commonPool.length, this.settings.commonTasks));
    const chosenCommonIds = commonPool.slice(0, commonCount).map((s) => s.id);

    // Optional special roles assigned cleanly
    const crewOrder = order.filter((idx) => !impIndices.has(idx));
    const impOrder = order.filter((idx) => impIndices.has(idx));
    let crewCursor = 0;
    const medicIdx = this.settings.enableMedic && crewOrder[crewCursor] !== undefined ? crewOrder[crewCursor++] : -1;
    const engineerIdx = this.settings.enableEngineer && crewOrder[crewCursor] !== undefined ? crewOrder[crewCursor++] : -1;
    const noiseIdx = this.settings.enableNoisemaker && crewOrder[crewCursor] !== undefined ? crewOrder[crewCursor++] : -1;
    const shifterIdx = this.settings.enableShapeshifter && impOrder[0] !== undefined ? impOrder[0] : -1;

    // Mark spectators inactive so they can watch cleanly without affecting roles or win checks
    for (const p of this.players) {
      if (p.inMatch === false) {
        p.role = 'CREW';
        p.subRole = 'STANDARD';
        p.alive = false;
        p.ejected = true;
        p.inVentId = null;
        p.ventStayTimer = 0;
        p.disguisePlayerId = null;
        p.disguiseLook = null;
        p.emergenciesLeft = 0;
        p.medicScanUsed = false;
        p.tasks = [];
        p.x = EMERGENCY_POS.x;
        p.y = EMERGENCY_POS.y;
        p.vx = 0;
        p.vy = 0;
      }
    }

    activePlayers.forEach((p, idx) => {
      const seat = typeof p.seatIndex === 'number' && p.seatIndex >= 0 ? p.seatIndex : idx;
      const sp = SPAWN_POINTS[seat % SPAWN_POINTS.length];
      p.role = impIndices.has(idx) ? 'IMPOSTOR' : 'CREW';
      let subRole: SubRole = 'STANDARD';
      if (idx === medicIdx) subRole = 'MEDIC';
      else if (idx === engineerIdx) subRole = 'ENGINEER';
      else if (idx === noiseIdx) subRole = 'NOISEMAKER';
      else if (idx === shifterIdx) subRole = 'SHAPESHIFTER';
      p.subRole = subRole;
      p.x = sp.x;
      p.y = sp.y;
      p.vx = 0;
      p.vy = 0;
      p.facingX = sp.x <= EMERGENCY_POS.x ? 1 : -1;
      p.facingY = 0;
      p.alive = true;
      p.ejected = false;
      p.inVentId = null;
      p.ventStayTimer = 0;
      p.eliminateCooldown = INITIAL_KILL_COOLDOWN;
      p.ventCooldown = 0;
      p.morphCooldown = 12;
      p.morphTimer = 0;
      p.disguisePlayerId = null;
      p.disguiseLook = null;
      p.emergenciesLeft = this.settings.emergencyMeetings;
      p.medicScanUsed = false;
      p.flashTimer = 0;
      p.visualTaskTimer = 0;
      p.lungeTimer = 0;
      p.tasks = this.assignTasks(this.settings.tasksPerPlayer, chosenCommonIds);
    });
  }

  private assignTasks(targetCount: number, commonIds: string[]): PlayerTaskState[] {
    const commonStations = commonIds
      .map((id) => getStationById(id))
      .filter((s): s is NonNullable<typeof s> => Boolean(s));
    const chosen = [...commonStations];

    const pool = TASK_STATIONS.filter((s) => !commonIds.includes(s.id));
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    const seenKinds = new Set<string>(chosen.map((s) => s.kind));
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
      common: commonIds.includes(s.id),
    }));
  }

  resetPlayersToTable(): void {
    this.players.forEach((p, idx) => {
      if (p.inMatch === false) {
        p.alive = false;
        p.ejected = true;
        p.vx = 0;
        p.vy = 0;
        return;
      }
      const seat = typeof p.seatIndex === 'number' && p.seatIndex >= 0 ? p.seatIndex : idx;
      const sp = SPAWN_POINTS[seat % SPAWN_POINTS.length];
      p.x = sp.x;
      p.y = sp.y;
      p.vx = 0;
      p.vy = 0;
      p.inVentId = null;
      p.ventStayTimer = 0;
      p.morphTimer = 0;
      p.morphCooldown = Math.max(p.morphCooldown, 12);
      p.disguisePlayerId = null;
      p.disguiseLook = null;
      p.eliminateCooldown = 10;
      p.ventCooldown = Math.min(p.ventCooldown, 6);
      p.facingX = sp.x <= EMERGENCY_POS.x ? 1 : -1;
      p.facingY = 0;
      p.flashTimer = 0;
      p.visualTaskTimer = 0;
      p.lungeTimer = 0;
    });
    this.bodies = [];
    this.lastTickPerfMs = 0;
    for (const d of this.doors) {
      d.closed = false;
      d.progress = 0;
      d.closesAt = 0;
    }
    this.meetingCooldown = 12;
  }

  movePlayer(player: Player, dirX: number, dirY: number, dt: number): void {
    if (player.inVentId) {
      player.vx = 0;
      player.vy = 0;
      return;
    }
    const len = Math.hypot(dirX, dirY);
    const nx = len > 0.001 ? dirX / Math.max(1, len) : 0;
    const ny = len > 0.001 ? dirY / Math.max(1, len) : 0;
    const safeSpeed = Math.max(0.5, Number.isFinite(this.settings.speedMultiplier) ? this.settings.speedMultiplier : 1);
    const spd = BASE_SPEED * safeSpeed * (player.alive ? 1 : 1.15);
    player.vx = nx * spd;
    player.vy = ny * spd;

    if (len > 0.05) {
      // Spawn crisp dust puffs on sharp direction reversals
      const dot = nx * player.lastDirX + ny * player.lastDirY;
      if (player.alive && dot < -0.35 && Math.hypot(player.lastDirX, player.lastDirY) > 0.4) {
        this.effects.spawnDust(player.x, player.y, player.vx, player.vy);
      }
      player.lastDirX = nx;
      player.lastDirY = ny;

      if (Math.abs(nx) > 0.12) player.facingX = nx >= 0 ? 1 : -1;
      player.facingY = ny;
      player.walkPhase += dt * 11.5 * Math.min(1.2, Math.hypot(nx, ny));

      if (player.alive) {
        player.stepTimer -= dt;
        if (player.stepTimer <= 0) {
          player.stepTimer = 0.34 / safeSpeed;
          this.effects.spawnFootprint(
            player.x + (Math.random() - 0.5) * 8,
            player.y + 18,
            Math.atan2(ny, nx),
            'rgba(15, 23, 42, 0.28)'
          );
          if (player.isLocal) {
            this.callbacks.onStep?.(player);
          }
        }
      } else {
        // Ghost trail particles
        player.trailTimer -= dt;
        if (player.trailTimer <= 0) {
          player.trailTimer = 0.09;
          this.effects.spawnGhostTrail(player.x, player.y, getSuitPalette(player.suitIndex).highlight);
        }
      }
    } else {
      player.stepTimer = 0.12;
    }

    const targetX = player.x + player.vx * dt;
    const targetY = player.y + player.vy * dt;

    if (!player.alive) {
      // Ghost mode: freely phase through walls and sealed doors within station bounds
      player.x = Math.max(80, Math.min(WORLD_W - 80, targetX));
      player.y = Math.max(60, Math.min(WORLD_H - 60, targetY));
      return;
    }

    // Axis-separated slide collision against walls, props, and sealed doors.
    // If a door seals while the player stands inside it, allow strictly escaping toward clear floor.
    const tryStep = (nx: number, ny: number): boolean => {
      if (isPointWalkable(nx, ny, PLAYER_RADIUS, this.doors)) return true;
      const curDepth = doorOverlapDepth(player.x, player.y, PLAYER_RADIUS, this.doors);
      if (curDepth > 0 && isPointWalkable(nx, ny, PLAYER_RADIUS)) {
        const nextDepth = doorOverlapDepth(nx, ny, PLAYER_RADIUS, this.doors);
        if (nextDepth < curDepth) return true;
      }
      return false;
    };

    if (tryStep(targetX, player.y)) {
      player.x = targetX;
    } else {
      const nudgeX = player.x + player.vx * dt * 0.4;
      if (tryStep(nudgeX, player.y)) player.x = nudgeX;
    }
    if (tryStep(player.x, targetY)) {
      player.y = targetY;
    } else {
      const nudgeY = player.y + player.vy * dt * 0.4;
      if (tryStep(player.x, nudgeY)) player.y = nudgeY;
    }
  }

  tickPlaying(dt: number, localInConsole = false): MatchResult | null {
    if (this.result) return this.result;

    const now = performance.now();
    if (this.lastTickPerfMs > 0) {
      const gap = now - this.lastTickPerfMs;
      if (gap > 250) {
        const shift = Math.max(0, gap - dt * 1000);
        for (const d of this.doors) {
          if (d.closed && d.closesAt > this.lastTickPerfMs) {
            d.closesAt += shift;
          }
        }
        if (this.noiseAlert && this.noiseAlert.until > this.lastTickPerfMs) {
          this.noiseAlert.until += shift;
        }
        if (this.sabotage && this.sabotage.deadline !== null && this.sabotage.deadline > this.lastTickPerfMs) {
          this.sabotage.deadline += shift;
        }
      }
    }
    this.lastTickPerfMs = now;

    // Brief hit-stop freeze frame on eliminations for punchy feel
    if (this.hitStopTimer > 0) {
      this.hitStopTimer = Math.max(0, this.hitStopTimer - dt);
      this.chromaticTimer = Math.max(0, this.chromaticTimer - dt);
      this.screenShake = Math.max(0, this.screenShake - dt * 1.6);
      this.effects.update(dt * 0.25);
      return null;
    }

    this.effects.update(dt);
    if (this.screenShake > 0) this.screenShake = Math.max(0, this.screenShake - dt * 2.8);
    if (this.chromaticTimer > 0) this.chromaticTimer = Math.max(0, this.chromaticTimer - dt);
    if (this.meetingCooldown > 0) this.meetingCooldown = Math.max(0, this.meetingCooldown - dt);
    if (this.sabotageCooldown > 0) this.sabotageCooldown = Math.max(0, this.sabotageCooldown - dt);
    if (this.doorCooldown > 0) this.doorCooldown = Math.max(0, this.doorCooldown - dt);

    for (const d of this.doors) {
      if (d.closed && now >= d.closesAt) {
        d.closed = false;
      }
      const target = d.closed ? 1 : 0;
      d.progress += (target - d.progress) * Math.min(1, dt * 8);
    }

    for (const [id, t] of this.ventAnims.entries()) {
      const next = t - dt;
      if (next <= 0) this.ventAnims.delete(id);
      else this.ventAnims.set(id, next);
    }

    if (this.noiseAlert && now >= this.noiseAlert.until) {
      this.noiseAlert = null;
    }

    for (const p of this.players) {
      p.breathPhase += dt * 2.6;
      // CLASSIC RULE: Impostor kill/tag cooldown PAUSES while in a vent or console!
      const paused = Boolean(p.inVentId) || (localInConsole && p.isLocal);
      if (!paused && p.eliminateCooldown > 0) {
        p.eliminateCooldown = Math.max(0, p.eliminateCooldown - dt);
      }
      if (p.ventCooldown > 0) p.ventCooldown = Math.max(0, p.ventCooldown - dt);
      if (p.morphCooldown > 0) p.morphCooldown = Math.max(0, p.morphCooldown - dt);
      if (p.morphTimer > 0) {
        p.morphTimer = Math.max(0, p.morphTimer - dt);
        if (p.morphTimer <= 0) {
          p.disguisePlayerId = null;
          p.disguiseLook = null;
          p.morphCooldown = SHAPESHIFT_COOLDOWN;
          this.effects.spawnSteam(p.x, p.y, 7);
        }
      }
      // CLASSIC RULE: Engineer max vent duration auto-ejects after 12s
      if (p.inVentId && p.subRole === 'ENGINEER' && p.role === 'CREW') {
        p.ventStayTimer -= dt;
        if (p.ventStayTimer <= 0) {
          this.toggleVent(p, p.inVentId);
        }
      }
      if (p.flashTimer > 0) p.flashTimer = Math.max(0, p.flashTimer - dt);
      if (p.visualTaskTimer > 0) p.visualTaskTimer = Math.max(0, p.visualTaskTimer - dt);
      if (p.lungeTimer > 0) p.lungeTimer = Math.max(0, p.lungeTimer - dt);
    }

    if (this.sabotage && this.sabotage.id === 'reactor' && this.sabotage.deadline !== null) {
      if (now >= this.sabotage.deadline) {
        return this.finishMatch('IMPOSTOR', 'IMPOSTOR_REACTOR');
      }
    }

    return this.checkWinCondition();
  }

  getActionAvailability(player: Player): ActionAvailability {
    const empty: ActionAvailability = {
      useTarget: null,
      reportTarget: null,
      scanTarget: null,
      eliminateTarget: null,
      ventTarget: null,
      canMorph: false,
      canSabotage: false,
      canSabotageSystem: false,
      canSabotageDoors: false,
      sabotageCooldown: this.sabotageCooldown,
      doorCooldown: this.doorCooldown,
    };

    // Ghosts: Crew ghosts finish tasks; Impostor ghosts can STILL sabotage!
    if (!player.alive) {
      if (player.role === 'CREW') {
        for (const task of player.tasks) {
          if (task.completed) continue;
          const station = getStationById(task.stationId);
          if (!station) continue;
          if (Math.hypot(station.x - player.x, station.y - player.y) < INTERACT_RADIUS + 14) {
            return { ...empty, useTarget: { kind: 'task', task, station } };
          }
        }
        return empty;
      }
      const sysOk = !this.sabotage && this.sabotageCooldown <= 0;
      const doorsOk = this.doorCooldown <= 0;
      return {
        ...empty,
        canSabotage: sysOk || doorsOk,
        canSabotageSystem: sysOk,
        canSabotageDoors: doorsOk,
      };
    }

    // Report downed crewmate & Medic scan
    let bestBody: DownedBody | null = null;
    let bestBodyDist = REPORT_RADIUS;
    for (const b of this.bodies) {
      const d = Math.hypot(b.x - player.x, b.y - player.y);
      if (d < bestBodyDist && hasLineOfSight(player.x, player.y, b.x, b.y, this.doors)) {
        bestBodyDist = d;
        bestBody = b;
      }
    }

    const scanTarget =
      player.subRole === 'MEDIC' && !player.medicScanUsed && bestBody && !bestBody.scanned
        ? bestBody
        : null;

    // Sabotage fix priority (dual nodes for CORE)
    let useTarget: ActionAvailability['useTarget'] = null;
    if (this.sabotage && !player.inVentId) {
      if (!this.sabotage.fixedA) {
        const dA = Math.hypot(this.sabotage.fixX - player.x, this.sabotage.fixY - player.y);
        if (dA < INTERACT_RADIUS + 20 && hasLineOfSight(player.x, player.y, this.sabotage.fixX, this.sabotage.fixY, this.doors)) {
          useTarget = { kind: 'sabotageFix', sabotage: this.sabotage, node: 'A' };
        }
      }
      if (!useTarget && this.sabotage.fixBX !== undefined && this.sabotage.fixBY !== undefined && !this.sabotage.fixedB) {
        const dB = Math.hypot(this.sabotage.fixBX - player.x, this.sabotage.fixBY - player.y);
        if (dB < INTERACT_RADIUS + 20 && hasLineOfSight(player.x, player.y, this.sabotage.fixBX, this.sabotage.fixBY, this.doors)) {
          useTarget = { kind: 'sabotageFix', sabotage: this.sabotage, node: 'B' };
        }
      }
    }

    // Emergency button
    if (!useTarget && !player.inVentId && this.meetingCooldown <= 0 && !this.sabotage && player.emergenciesLeft > 0) {
      const ed = Math.hypot(EMERGENCY_POS.x - player.x, EMERGENCY_POS.y - player.y);
      if (ed < EMERGENCY_RADIUS + 46) {
        useTarget = { kind: 'emergency' };
      }
    }

    // Security cameras (optional) / Admin sensor consoles
    if (!useTarget && !player.inVentId) {
      for (const c of CONSOLES) {
        if (c.kind === 'security' && !this.settings.enableCameras) continue;
        if (Math.hypot(c.x - player.x, c.y - player.y) < INTERACT_RADIUS - 8 && hasLineOfSight(player.x, player.y, c.x, c.y, this.doors)) {
          useTarget = { kind: 'console', consoleDef: c };
          break;
        }
      }
    }

    // Nearby task station
    if (!useTarget && !player.inVentId && player.role === 'CREW') {
      let bestDist = INTERACT_RADIUS;
      for (const task of player.tasks) {
        if (task.completed) continue;
        const station = getStationById(task.stationId);
        if (!station) continue;
        const d = Math.hypot(station.x - player.x, station.y - player.y);
        if (d < bestDist && hasLineOfSight(player.x, player.y, station.x, station.y, this.doors)) {
          bestDist = d;
          useTarget = { kind: 'task', task, station };
        }
      }
    }

    // Impostor actions + Engineer venting
    let eliminateTarget: Player | null = null;
    let ventTarget: ActionAvailability['ventTarget'] = null;
    let canSabotage = false;

    const canUseVents =
      player.role === 'IMPOSTOR' || (player.subRole === 'ENGINEER' && (player.inVentId !== null || player.ventCooldown <= 0));

    if (canUseVents) {
      if (player.inVentId) {
        ventTarget = getVentById(player.inVentId) ?? null;
      } else {
        let bestV = 78;
        for (const v of VENTS) {
          const d = Math.hypot(v.x - player.x, v.y - player.y);
          if (d < bestV) {
            bestV = d;
            ventTarget = v;
          }
        }
      }
    }

    let canMorph = false;
    if (player.role === 'IMPOSTOR') {
      const tagRadius = this.getTagRadius();
      if (!player.inVentId && player.eliminateCooldown <= 0) {
        let bestD = tagRadius;
        for (const other of this.players) {
          if (other.id === player.id || !other.alive || other.role === 'IMPOSTOR' || other.inVentId !== null) continue;
          const d = Math.hypot(other.x - player.x, other.y - player.y);
          if (d < bestD && hasLineOfSight(player.x, player.y, other.x, other.y, this.doors)) {
            bestD = d;
            eliminateTarget = other;
          }
        }
      }
      canSabotage = (!this.sabotage && this.sabotageCooldown <= 0) || this.doorCooldown <= 0;
      canMorph = player.subRole === 'SHAPESHIFTER' && !player.inVentId && player.morphCooldown <= 0 && player.morphTimer <= 0;
    }

    const canSabotageSystem = player.role === 'IMPOSTOR' && !this.sabotage && this.sabotageCooldown <= 0;
    const canSabotageDoors = player.role === 'IMPOSTOR' && this.doorCooldown <= 0;

    return {
      useTarget,
      reportTarget: player.inVentId ? null : bestBody,
      scanTarget: player.inVentId ? null : scanTarget,
      eliminateTarget,
      ventTarget,
      canMorph,
      canSabotage,
      canSabotageSystem,
      canSabotageDoors,
      sabotageCooldown: this.sabotageCooldown,
      doorCooldown: this.doorCooldown,
    };
  }

  scanBodyAsMedic(player: Player, body: DownedBody): string | null {
    if (!player.alive || player.subRole !== 'MEDIC' || player.medicScanUsed) return null;
    player.medicScanUsed = true;
    body.scanned = true;
    const ageSec = Math.max(0, Math.round((performance.now() - body.spawnTime) / 1000));
    const bucket = ageSec <= 5 ? '0-5s ago' : ageSec <= 15 ? '6-15s ago' : `${ageSec}s ago`;
    this.effects.spawnBurst(body.x, body.y, '#38bdf8', 16, 120);
    this.effects.spawnCallout(body.x, body.y - 34, bucket, '#7dd3fc', 2.4);
    return `${body.name} downed ${bucket}.`;
  }

  tryEliminate(killer: Player, victim: Player): boolean {
    if (!killer.alive || killer.role !== 'IMPOSTOR' || killer.inVentId) return false;
    if (!victim.alive || victim.role === 'IMPOSTOR' || victim.inVentId !== null) return false;
    if (killer.eliminateCooldown > 0) return false;
    const dist = Math.hypot(killer.x - victim.x, killer.y - victim.y);
    if (dist > this.getTagRadius() + 20) return false;
    if (!hasLineOfSight(killer.x, killer.y, victim.x, victim.y, this.doors)) return false;

    const dx = victim.x - killer.x;
    const dy = victim.y - killer.y;
    const d = Math.max(1, Math.hypot(dx, dy));

    victim.alive = false;
    victim.inVentId = null;
    victim.ventStayTimer = 0;
    victim.vx = 0;
    victim.vy = 0;
    killer.lungeTimer = 0.24;
    killer.lungeDirX = dx / d;
    killer.lungeDirY = dy / d;
    // Official game behavior: snap killer directly onto victim's position (fallback to 65% if blocked)
    if (isPointWalkable(victim.x, victim.y, PLAYER_RADIUS, this.doors)) {
      killer.x = victim.x;
      killer.y = victim.y;
    } else {
      const lungeX = victim.x * 0.65 + killer.x * 0.35;
      const lungeY = victim.y * 0.65 + killer.y * 0.35;
      if (isPointWalkable(lungeX, lungeY, PLAYER_RADIUS, this.doors)) {
        killer.x = lungeX;
        killer.y = lungeY;
      }
    }
    killer.eliminateCooldown = this.settings.eliminateCooldown;
    killer.flashTimer = 0.32;

    if (killer.isLocal || victim.isLocal) {
      this.hitStopTimer = 0.085;
      this.chromaticTimer = 0.28;
      this.screenShake = 0.85;
    } else {
      this.screenShake = Math.max(this.screenShake, 0.14);
    }

    const room = getRoomAt(victim.x, victim.y);
    const now = performance.now();
    const isNoise = victim.subRole === 'NOISEMAKER';
    const disguisedTarget = killer.disguisePlayerId
      ? this.players.find((o) => o.id === killer.disguisePlayerId)
      : undefined;
    const killerSrc = disguisedTarget ?? killer.disguiseLook ?? killer;
    this.bodies.push({
      id: `body-${victim.id}-${Date.now()}`,
      playerId: victim.id,
      f4tId: victim.f4tId,
      suitIndex: victim.suitIndex,
      name: victim.name,
      x: victim.x,
      y: victim.y,
      roomId: room?.id ?? 'corridor',
      spawnTime: now,
      scanned: false,
      noisemakerUntil: isNoise ? now + NOISEMAKER_ALERT_MS : undefined,
      killerLook: {
        suitIndex: killerSrc.suitIndex,
        visorTint: killerSrc.visorTint,
        hat: killerSrc.hat,
      },
    });

    if (isNoise) {
      const alert: NoiseAlert = {
        x: victim.x,
        y: victim.y,
        roomName: room?.name ?? 'CORRIDOR',
        until: now + NOISEMAKER_ALERT_MS,
      };
      this.noiseAlert = alert;
      this.callbacks.onNoisemaker?.(alert);
    }

    const victimColor = getSuitPalette(victim.suitIndex).body;
    this.effects.spawnShockwave(victim.x, victim.y, victimColor);
    this.effects.spawnBurst(victim.x, victim.y, victimColor, 20, 175);
    this.effects.spawnCallout(victim.x, victim.y - 28, isNoise ? 'ALERT!' : 'DOWN', '#ef4444');
    this.callbacks.onEliminate?.(killer, victim);
    return true;
  }

  morphInto(player: Player, targetId: string | null): boolean {
    if (!player.alive || player.role !== 'IMPOSTOR' || player.subRole !== 'SHAPESHIFTER') return false;
    if (!targetId) {
      player.disguisePlayerId = null;
      player.disguiseLook = null;
      player.morphTimer = 0;
      player.morphCooldown = SHAPESHIFT_COOLDOWN;
      this.effects.spawnSteam(player.x, player.y, 8);
      return true;
    }
    if (player.morphCooldown > 0 || player.morphTimer > 0) return false;
    const target = this.players.find((p) => p.id === targetId && p.alive && p.id !== player.id);
    if (!target) return false;
    player.disguisePlayerId = target.id;
    player.morphTimer = SHAPESHIFT_DURATION;
    this.effects.spawnBurst(player.x, player.y, getSuitPalette(target.suitIndex).body, 14, 120);
    this.callbacks.onMorph?.(player);
    return true;
  }

  completeTask(player: Player, stationId: string): boolean {
    if (player.role !== 'CREW') return false;
    const task = player.tasks.find((t) => t.stationId === stationId && !t.completed);
    if (!task) return false;
    task.completed = true;
    if (player.alive) {
      const station = getStationById(stationId);
      if (station?.visual && this.settings.visualTasks) {
        player.visualTaskTimer = 2.6;
        this.callbacks.onVisualTask?.(player);
      }
      this.effects.spawnBurst(player.x, player.y, '#22c55e', 16, 130);
      this.effects.spawnCallout(player.x, player.y - 34, 'DONE', '#4ade80');
    }
    this.callbacks.onTaskComplete?.(player, task);
    return true;
  }

  triggerSabotage(kind: SabotageKind): boolean {
    const now = performance.now();
    if (kind === 'doors') {
      if (this.doorCooldown > 0) return false;
      this.doorCooldown = 26;
      for (const d of this.doors) {
        d.closed = true;
        d.closesAt = now + DOOR_SEAL_MS;
      }
      this.screenShake = 0.25;
      this.callbacks.onDoorsSealed?.();
      return true;
    }

    if (this.sabotage || this.sabotageCooldown > 0) return false;
    const def = SABOTAGES[kind];
    this.sabotage = {
      id: kind,
      label: def.label,
      startedAt: now,
      deadline: def.countdown ? now + def.countdown * 1000 : null,
      fixX: def.fixX,
      fixY: def.fixY,
      fixRoomId: def.fixRoomId,
      fixBX: def.fixB?.x,
      fixBY: def.fixB?.y,
      fixBRoomId: def.fixB?.roomId,
      fixedA: false,
      fixedB: !def.fixB,
      kind: def.kind,
    };
    this.screenShake = 0.5;
    this.callbacks.onSabotage?.(this.sabotage);
    return true;
  }

  fixSabotageNode(node: 'A' | 'B' = 'A'): void {
    if (!this.sabotage) return;
    if (node === 'A') {
      if (this.sabotage.fixedA) return;
      this.sabotage.fixedA = true;
      this.effects.spawnBurst(this.sabotage.fixX, this.sabotage.fixY, '#14b8a6', 14, 120);
      this.effects.spawnCallout(this.sabotage.fixX, this.sabotage.fixY - 34, 'LOCK A OK', '#5eead4');
    } else if (this.sabotage.fixBX !== undefined && this.sabotage.fixBY !== undefined) {
      if (this.sabotage.fixedB) return;
      this.sabotage.fixedB = true;
      this.effects.spawnBurst(this.sabotage.fixBX, this.sabotage.fixBY, '#14b8a6', 14, 120);
      this.effects.spawnCallout(this.sabotage.fixBX, this.sabotage.fixBY - 34, 'LOCK B OK', '#5eead4');
    } else {
      return;
    }

    if (this.sabotage.fixedA && this.sabotage.fixedB) {
      this.completeSabotageRestore();
    }
  }

  private completeSabotageRestore(): void {
    if (!this.sabotage) return;
    const id = this.sabotage.id;
    const fx = this.sabotage.fixX;
    const fy = this.sabotage.fixY;
    this.sabotage = null;
    this.sabotageCooldown = 22;
    this.effects.spawnShockwave(fx, fy, '#22c55e');
    this.effects.spawnCallout(fx, fy - 42, 'RESTORED', '#4ade80');
    this.callbacks.onSabotageFixed?.(id);
  }

  fixSabotage(): void {
    if (!this.sabotage) return;
    this.sabotage.fixedA = true;
    this.sabotage.fixedB = true;
    this.completeSabotageRestore();
  }

  toggleVent(player: Player, ventId: string): boolean {
    if (!player.alive) return false;
    const isImp = player.role === 'IMPOSTOR';
    const isEng = player.subRole === 'ENGINEER';
    if (!isImp && !isEng) return false;

    const vent = getVentById(ventId);
    if (!vent) return false;

    if (player.inVentId === ventId) {
      player.inVentId = null;
      if (isEng && !isImp) player.ventCooldown = ENGINEER_VENT_COOLDOWN;
      this.ventAnims.set(ventId, 0.55);
      this.effects.spawnSteam(vent.x, vent.y, 10);
      this.callbacks.onVent?.(player, ventId, true);
      return true;
    }

    if (!player.inVentId) {
      if (isEng && !isImp && player.ventCooldown > 0) return false;
      if (Math.hypot(vent.x - player.x, vent.y - player.y) > 96) return false;
      if (!hasLineOfSight(player.x, player.y, vent.x, vent.y, this.doors)) return false;
      player.inVentId = ventId;
      player.ventStayTimer = isEng && !isImp ? ENGINEER_MAX_VENT_SEC : 999;
      player.x = vent.x;
      player.y = vent.y;
      player.vx = 0;
      player.vy = 0;
      this.ventAnims.set(ventId, 0.55);
      this.effects.spawnSteam(vent.x, vent.y, 10);
      this.callbacks.onVent?.(player, ventId, true);
      return true;
    }
    return false;
  }

  travelVent(player: Player, targetVentId: string): boolean {
    if (!player.alive || !player.inVentId) return false;
    if (player.role !== 'IMPOSTOR' && player.subRole !== 'ENGINEER') return false;
    const cur = getVentById(player.inVentId);
    const target = getVentById(targetVentId);
    if (!cur || !target || !cur.linksTo.includes(targetVentId)) return false;
    player.inVentId = target.id;
    player.x = target.x;
    player.y = target.y;
    this.ventAnims.set(target.id, 0.55);
    this.effects.spawnSteam(target.x, target.y, 8);
    this.callbacks.onVent?.(player, target.id, false);
    return true;
  }

  startMeeting(
    caller: Player,
    reason: 'emergency' | 'body',
    body?: DownedBody
  ): MeetingState {
    if (reason === 'emergency') {
      caller.emergenciesLeft = Math.max(0, caller.emergenciesLeft - 1);
    }
    const now = performance.now();
    const room = body ? getRoomAt(body.x, body.y) : null;
    const firstText =
      reason === 'body' && body
        ? `${caller.name} found ${body.name} in ${room?.name ?? 'CORRIDOR'}.`
        : `${caller.name} called an emergency meeting.`;

    const sysNameRefs: ChatNameRef[] = [];
    if (caller.f4tId) sysNameRefs.push({ name: caller.name, f4tId: caller.f4tId });
    if (reason === 'body' && body?.f4tId && !sysNameRefs.some((r) => r.f4tId === body.f4tId)) {
      sysNameRefs.push({ name: body.name, f4tId: body.f4tId });
    }

    this.meeting = {
      callerId: caller.id,
      callerF4tId: caller.f4tId,
      reason,
      bodyId: body?.id,
      bodyF4tId: body?.f4tId,
      bodySuitIndex: body?.suitIndex,
      bodyName: body?.name,
      bodyRoomName: room?.name ?? 'CORRIDOR',
      votes: {},
      messages: [
        {
          id: `sys-${++this.msgCounter}`,
          senderId: 'system',
          senderName: 'STATION',
          suitIndex: -1,
          text: firstText,
          nameRefs: sysNameRefs.length > 0 ? sysNameRefs : undefined,
          timestamp: now,
          system: true,
          channel: 'all',
        },
      ],
      phaseEndsAt: now + this.settings.discussionTime * 1000,
    };

    // Cache task bar progress snapshot for Task Bar Updates: 'meetings'
    this.meetingTaskRatio = this.getTaskProgress().ratio;

    this.noiseAlert = null;
    this.lastTickPerfMs = 0;

    for (const p of this.players) {
      p.vx = 0;
      p.vy = 0;
      p.inVentId = null;
      p.ventStayTimer = 0;
      if (p.disguisePlayerId || p.morphTimer > 0) {
        p.morphCooldown = Math.max(p.morphCooldown, SHAPESHIFT_COOLDOWN);
      }
      p.disguisePlayerId = null;
      p.disguiseLook = null;
      p.morphTimer = 0;
      p.flashTimer = 0;
      p.visualTaskTimer = 0;
    }

    if (this.sabotage?.id === 'reactor') {
      this.sabotage = null;
      this.sabotageCooldown = Math.max(this.sabotageCooldown, 12);
    }
    for (const d of this.doors) {
      d.closed = false;
      d.progress = 0;
      d.closesAt = 0;
    }

    this.callbacks.onMeetingStart?.(this.meeting);
    return this.meeting;
  }

  beginDiscussionTimer(): void {
    if (!this.meeting) return;
    this.meeting.phaseEndsAt = performance.now() + this.settings.discussionTime * 1000;
  }

  beginVotingPhase(): void {
    if (!this.meeting) return;
    this.meeting.phaseEndsAt = performance.now() + this.settings.votingTime * 1000;
  }

  addChatMessage(
    sender: Player,
    text: string,
    iconId?: QuickIconId,
    channel?: 'all' | 'ghost',
    nameRefs?: ChatNameRef[]
  ): ChatMessage | null {
    if (!this.meeting) return null;
    const clean = text.trim().slice(0, 120);
    if (!clean && !iconId) return null;
    const resolvedChannel: 'all' | 'ghost' = !sender.alive ? 'ghost' : channel ?? 'all';
    const msg: ChatMessage = {
      id: `m-${++this.msgCounter}`,
      senderId: sender.id,
      senderF4tId: sender.f4tId,
      senderName: sender.name,
      suitIndex: sender.suitIndex,
      text: clean,
      nameRefs: nameRefs && nameRefs.length > 0 ? nameRefs : undefined,
      iconId,
      timestamp: performance.now(),
      channel: resolvedChannel,
    };
    this.meeting.messages.push(msg);
    if (this.meeting.messages.length > 72) {
      this.meeting.messages.splice(1, this.meeting.messages.length - 72);
    }
    return msg;
  }

  castVote(voterId: string, targetId: string): boolean {
    if (!this.meeting) return false;
    const voter = this.players.find((p) => p.id === voterId && p.alive);
    if (!voter) return false;
    if (this.meeting.votes[voterId]) return false;
    if (targetId !== 'SKIP') {
      const target = this.players.find((p) => p.id === targetId && p.alive);
      if (!target) return false;
    }
    this.meeting.votes[voterId] = targetId;
    this.callbacks.onVoteCast?.(voterId, targetId);
    return true;
  }

  allAliveHaveVoted(): boolean {
    if (!this.meeting) return false;
    const alive = this.players.filter((p) => p.alive);
    return alive.every((p) => Boolean(this.meeting!.votes[p.id]));
  }

  resolveVotes(): EjectionState {
    if (!this.meeting) {
      this.ejection = {
        ejectedId: null,
        ejectedName: null,
        ejectedSuitIndex: null,
        wasImpostor: null,
        reason: 'skip',
        confirmed: this.settings.confirmEjects,
        votesSnapshot: {},
      };
      return this.ejection;
    }

    const votesSnapshot = { ...this.meeting.votes };
    const tally = new Map<string, number>();
    for (const target of Object.values(votesSnapshot)) {
      tally.set(target, (tally.get(target) ?? 0) + 1);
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
      this.ejection = {
        ejectedId: null,
        ejectedName: null,
        ejectedSuitIndex: null,
        wasImpostor: null,
        reason: isTie && topCount > 0 ? 'tie' : 'skip',
        confirmed: this.settings.confirmEjects,
        votesSnapshot,
      };
      return this.ejection;
    }

    const target = this.players.find((p) => p.id === topKey && p.alive);
    if (!target) {
      this.ejection = {
        ejectedId: null,
        ejectedName: null,
        ejectedSuitIndex: null,
        wasImpostor: null,
        reason: 'skip',
        confirmed: this.settings.confirmEjects,
        votesSnapshot,
      };
      return this.ejection;
    }

    target.alive = false;
    target.ejected = true;
    const impostorsRemaining = this.players.filter((p) => p.alive && p.role === 'IMPOSTOR').length;
    this.ejection = {
      ejectedId: target.id,
      ejectedF4tId: target.f4tId ?? null,
      ejectedName: target.name,
      ejectedSuitIndex: target.suitIndex,
      ejectedVisorTint: target.visorTint,
      ejectedHat: target.hat,
      wasImpostor: target.role === 'IMPOSTOR',
      impostorsRemaining,
      reason: 'voted',
      confirmed: this.settings.confirmEjects,
      votesSnapshot,
    };
    return this.ejection;
  }

  checkWinCondition(): MatchResult | null {
    if (this.result) return this.result;
    const aliveCrew = this.players.filter((p) => p.alive && p.role === 'CREW').length;
    const aliveImp = this.players.filter((p) => p.alive && p.role === 'IMPOSTOR').length;
    const tasks = this.getTaskProgress();

    if (aliveImp === 0) {
      return this.finishMatch('CREW', 'CREW_VOTE');
    }
    if (tasks.total > 0 && tasks.done >= tasks.total) {
      return this.finishMatch('CREW', 'CREW_TASKS');
    }
    if (aliveImp >= aliveCrew && aliveCrew >= 0) {
      return this.finishMatch('IMPOSTOR', 'IMPOSTOR_OUTNUMBER');
    }
    return null;
  }

  finishMatch(winner: Role, reason: WinReason): MatchResult {
    const tasks = this.getTaskProgress();
    const res: MatchResult = {
      winner,
      reason,
      impostorIds: this.players.filter((p) => p.inMatch !== false && p.role === 'IMPOSTOR').map((p) => p.id),
      tasksDone: tasks.done,
      tasksTotal: tasks.total,
      durationSec: Math.max(1, Math.round((performance.now() - this.matchStartTime) / 1000)),
    };
    this.result = res;
    this.callbacks.onWin?.(res);
    return res;
  }
}
