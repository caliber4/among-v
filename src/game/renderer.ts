import {
  ActionAvailability,
  CameraDef,
  DownedBody,
  EjectionState,
  GamePhase,
  Player,
  PropDef,
  RoomDef,
  SUIT_PALETTES,
  ScreenMode,
  SuitAccessory,
  SuitEmblem,
  VISOR_TINTS,
} from '../types';
import { GameEngine } from './engine';
import { computeVisibilityPolygon, hasLineOfSight } from './lighting';
import { FloatingNameLabel } from '../ui/floatingNames';
import {
  CAMERAS,
  CONSOLES,
  CORRIDORS,
  DOORS,
  EMERGENCY_POS,
  PROPS,
  ROOMS,
  TASK_STATIONS,
  VENTS,
  WORLD_H,
  WORLD_W,
  getRoomAt,
  isPointInFloor,
} from './mapData';

const INK = '#0a0e14';
const WALL_FACE_H = 44;
const WALL_CAP_H = 26;
const WALL_GRID = 10;

interface Star {
  x: number;
  y: number;
  r: number;
  alpha: number;
  speed: number;
  phase: number;
}

interface Floater {
  suitIndex: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  rot: number;
  vrot: number;
  scale: number;
}

interface DustMote {
  x: number;
  y: number;
  r: number;
  vx: number;
  vy: number;
  phase: number;
}

interface WallSpan {
  x1: number;
  x2: number;
  y: number;
}

export class GameRenderer {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private shadowCanvas: HTMLCanvasElement;
  private shadowCtx: CanvasRenderingContext2D;
  private mapCanvas: HTMLCanvasElement;
  private width = 1280;
  private height = 720;
  private dpr = 1;
  private camX = EMERGENCY_POS.x;
  private camY = EMERGENCY_POS.y;
  private stars: Star[] = [];
  private floaters: Floater[] = [];
  private dustMotes: DustMote[] = [];
  private worldOffset = 0;
  private lastRenderSec = 0;
  private activeTaskStationIds = new Set<string>();
  private floatingLabels: FloatingNameLabel[] = [];

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) throw new Error('Canvas 2D context unavailable');
    this.ctx = ctx;

    this.shadowCanvas = document.createElement('canvas');
    const sCtx = this.shadowCanvas.getContext('2d');
    if (!sCtx) throw new Error('Shadow Canvas 2D context unavailable');
    this.shadowCtx = sCtx;

    // Pre-bake static 3/4 architecture, floors, wall faces, cables & decals once
    this.mapCanvas = document.createElement('canvas');
    this.mapCanvas.width = WORLD_W;
    this.mapCanvas.height = WORLD_H;
    const mCtx = this.mapCanvas.getContext('2d');
    if (mCtx) {
      this.bakeStationMap(mCtx);
    }

    for (let i = 0; i < 140; i++) {
      this.stars.push({
        x: Math.random(),
        y: Math.random(),
        r: 0.65 + Math.random() * 1.9,
        alpha: 0.28 + Math.random() * 0.72,
        speed: 0.002 + Math.random() * 0.01,
        phase: Math.random() * Math.PI * 2,
      });
    }
    for (let i = 0; i < 7; i++) {
      this.floaters.push({
        suitIndex: (i * 2) % SUIT_PALETTES.length,
        x: 0.1 + Math.random() * 0.85,
        y: 0.12 + Math.random() * 0.76,
        vx: (Math.random() - 0.5) * 0.02,
        vy: (Math.random() - 0.5) * 0.014,
        rot: Math.random() * Math.PI * 2,
        vrot: (Math.random() - 0.5) * 0.3,
        scale: 0.88 + Math.random() * 0.5,
      });
    }
    for (let i = 0; i < 36; i++) {
      this.dustMotes.push({
        x: 180 + Math.random() * (WORLD_W - 360),
        y: 120 + Math.random() * (WORLD_H - 240),
        r: 1.2 + Math.random() * 1.8,
        vx: 7 + Math.random() * 8,
        vy: -3 + Math.random() * 6,
        phase: Math.random() * Math.PI * 2,
      });
    }
    this.resize();
  }

  resize(): void {
    const parent = this.canvas.parentElement;
    const w = parent ? parent.clientWidth : window.innerWidth;
    const h = parent ? parent.clientHeight : window.innerHeight;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.width = Math.max(320, w);
    this.height = Math.max(240, h);
    this.canvas.width = Math.round(this.width * this.dpr);
    this.canvas.height = Math.round(this.height * this.dpr);
    this.shadowCanvas.width = Math.round(this.width * this.dpr);
    this.shadowCanvas.height = Math.round(this.height * this.dpr);
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
  }

  snapCamera(x: number, y: number): void {
    this.camX = x;
    this.camY = y;
  }

  render(
    screen: ScreenMode,
    phase: GamePhase,
    engine: GameEngine,
    avail: ActionAvailability,
    nowMs: number,
    showColorblindLabels: boolean,
    ejectionProgress = 0,
    followTarget?: Player
  ): void {
    const t = nowMs / 1000;
    const frameDt = this.lastRenderSec > 0 ? Math.min(0.05, Math.max(0, t - this.lastRenderSec)) : 0.016;
    this.lastRenderSec = t;
    this.worldOffset = t;
    this.floatingLabels.length = 0;

    if (screen === 'MENU') {
      this.renderSpaceBackdrop(t, true, frameDt);
      return;
    }

    if (phase === 'EJECTION' && engine.ejection) {
      this.renderEjectionScene(t, engine.ejection, ejectionProgress);
      return;
    }

    const local = engine.localPlayer;
    const camTarget = followTarget ?? local;
    const zoom = this.computeZoom();
    if (camTarget) {
      // Shift camera slightly right in Lobby on desktop so ALL 6 Atrium crewmates stay clear of the right dock
      const lobbyOffsetX = screen === 'LOBBY' && this.width > 760 ? 182 / zoom : 0;
      const targetX = camTarget.x + camTarget.vx * 0.07 + lobbyOffsetX;
      const targetY = camTarget.y + camTarget.vy * 0.07;
      const lerpAlpha = 1 - Math.exp(-9.5 * frameDt);
      this.camX += (targetX - this.camX) * lerpAlpha;
      this.camY += (targetY - this.camY) * lerpAlpha;
    }

    const shakeX = engine.screenShake > 0 ? (Math.random() - 0.5) * 14 * engine.screenShake : 0;
    const shakeY = engine.screenShake > 0 ? (Math.random() - 0.5) * 14 * engine.screenShake : 0;

    this.renderSpaceBackdrop(t, false);

    const ctx = this.ctx;
    ctx.save();
    ctx.translate(this.width / 2 + shakeX, this.height / 2 + shakeY);
    ctx.scale(zoom, zoom);
    ctx.translate(-this.camX, -this.camY);

    // Animated thruster plasma plumes outside the west Thrusters hull
    this.drawExternalPlumes(ctx, t);

    // Single fast blit of pre-baked 3/4 walls, floors, cables, bulkheads & signage
    ctx.drawImage(this.mapCanvas, 0, 0);

    // Subtle animated north viewport star twinkle in Atrium
    this.drawAtriumViewport(ctx, t);

    const useFog = screen === 'GAME' && phase === 'PLAYING' && Boolean(local && local.alive);
    const baseVision =
      engine.sabotage?.id === 'lights' && local?.role === 'CREW'
        ? 195 * engine.settings.visionMultiplier
        : 445 * engine.settings.visionMultiplier;
    const isVisible =
      useFog && local
        ? (x: number, y: number, pad = 22): boolean => {
            const d = Math.hypot(x - local.x, y - local.y);
            return d <= baseVision + pad && hasLineOfSight(local.x, local.y, x, y, engine.doors);
          }
        : undefined;

    // Animated airlock doors
    this.drawDoors(ctx, engine, t);

    // Vents with animated sliding louver hatches
    this.drawVents(
      ctx,
      engine,
      local?.role === 'IMPOSTOR' || local?.subRole === 'ENGINEER',
      avail.ventTarget?.id ?? null,
      isVisible
    );

    // Subtle pooled footprints
    this.drawFootprints(ctx, engine, isVisible);

    // Task stations (integrated hardware panels + comic highlight ring only when active)
    this.drawTaskStations(ctx, engine, local, avail, t);

    // Consoles (Security / Admin)
    this.drawConsoles(ctx, avail, t);

    // Sabotage fix beacons (supports dual CORE locks A & B)
    if (engine.sabotage) {
      if (!engine.sabotage.fixedA) {
        this.drawSabotageBeacon(ctx, engine.sabotage.fixX, engine.sabotage.fixY, engine.sabotage.id, 'A', t);
      }
      if (!engine.sabotage.fixedB && engine.sabotage.fixBX !== undefined && engine.sabotage.fixBY !== undefined) {
        this.drawSabotageBeacon(ctx, engine.sabotage.fixBX, engine.sabotage.fixBY, engine.sabotage.id, 'B', t);
      }
    }

    // Floor pods
    for (const p of PROPS) {
      if (p.kind === 'pod') this.drawProp(ctx, p, t, local, engine.players);
    }
    this.drawEmergencyTableDetail(ctx, engine, t);

    // Y-sorted renderables
    const drawList: Array<{ y: number; draw: () => void }> = [];
    for (const p of PROPS) {
      if (p.kind === 'pod' || p.kind === 'roundTable') continue;
      drawList.push({ y: p.y + p.h, draw: () => this.drawProp(ctx, p, t, local, engine.players) });
    }

    for (const body of engine.bodies) {
      if (isVisible && !isVisible(body.x, body.y, 30)) continue;
      const isHighlight = avail.reportTarget?.id === body.id;
      drawList.push({ y: body.y + 12, draw: () => this.drawDownedBody(ctx, body, isHighlight, t, nowMs) });
    }

    const visiblePlayers: Array<{ p: Player; disguiseTarget?: Player }> = [];
    for (const p of engine.players) {
      if (!p.alive && !(local && !local.alive)) continue;
      if (p.inVentId && p.id !== local?.id) continue;
      if (isVisible && local && p.id !== local.id && !isVisible(p.x, p.y, 20)) continue;
      const isTarget = avail.eliminateTarget?.id === p.id;
      const disguiseTarget = p.disguisePlayerId
        ? engine.players.find((o) => o.id === p.disguisePlayerId)
        : undefined;
      visiblePlayers.push({ p, disguiseTarget });
      drawList.push({
        y: p.y + 20,
        draw: () => this.drawCharacter(ctx, p, isTarget, local, showColorblindLabels, t, disguiseTarget, false),
      });
    }

    drawList.sort((a, b) => a.y - b.y);
    for (let i = 0; i < drawList.length; i++) drawList[i].draw();

    // Sweeping security cameras (drawn below player nameplates so names never clip behind mounts)
    this.drawCameras(ctx, t, engine.camWatchingCount > 0);

    // Floating crisp player nameplates rendered cleanly above cameras & props
    // Players with a live Free4Talk ID emit screen-space coordinates for their official profile iframe
    for (let i = 0; i < visiblePlayers.length; i++) {
      const vp = visiblePlayers[i];
      const visualPlayer = vp.disguiseTarget ?? vp.p.disguiseLook ?? vp.p;
      if (visualPlayer.f4tId) {
        const lungeOffset = vp.p.lungeTimer > 0 ? Math.sin((vp.p.lungeTimer / 0.24) * Math.PI) * 18 : 0;
        const nameY = visualPlayer.hat === 'none' ? -40 : -46;
        const wx = vp.p.x + vp.p.lungeDirX * lungeOffset;
        const wy = vp.p.y + vp.p.lungeDirY * lungeOffset + (vp.p.alive ? 0 : -4) + nameY;
        const sx = (wx - this.camX) * zoom + this.width / 2 + shakeX;
        const sy = (wy - this.camY) * zoom + this.height / 2 + shakeY;
        if (sx >= -120 && sx <= this.width + 120 && sy >= -40 && sy <= this.height + 40) {
          const isAllyImp =
            local?.role === 'IMPOSTOR' &&
            vp.p.role === 'IMPOSTOR' &&
            !vp.p.isLocal &&
            !vp.disguiseTarget &&
            !vp.p.disguiseLook;
          const suit = SUIT_PALETTES[visualPlayer.suitIndex] ?? SUIT_PALETTES[0];
          this.floatingLabels.push({
            key: vp.p.id,
            f4tId: visualPlayer.f4tId,
            screenX: sx,
            screenY: sy,
            isAllyImp,
            ghost: !vp.p.alive,
            suitLabel: showColorblindLabels ? suit.name : undefined,
          });
          continue;
        }
      }
      this.drawCharacterNameplate(ctx, vp.p, local, showColorblindLabels, vp.disguiseTarget);
    }

    // Gentle floating cabin dust motes
    this.drawDustMotes(ctx, t);

    // Pooled particles & callouts
    this.drawParticles(ctx, engine, isVisible);

    ctx.restore();

    // Razor-sharp vertex-raycast shadow wedges (bypassed for ghosts)
    if (useFog && local) {
      this.drawFogOfWar(
        local.x,
        local.y,
        baseVision,
        zoom,
        engine.sabotage?.id === 'lights',
        engine.doors,
        shakeX,
        shakeY
      );
    }

    // Ghost tint
    if (screen === 'GAME' && local && !local.alive) {
      ctx.fillStyle = 'rgba(14, 165, 233, 0.08)';
      ctx.fillRect(0, 0, this.width, this.height);
    }

    // Impact flash on elimination
    if (engine.chromaticTimer > 0) {
      const a = Math.min(0.32, engine.chromaticTimer * 1.1);
      ctx.save();
      ctx.strokeStyle = `rgba(239, 68, 68, ${a.toFixed(3)})`;
      ctx.lineWidth = 24;
      ctx.strokeRect(0, 0, this.width, this.height);
      ctx.strokeStyle = `rgba(56, 189, 248, ${(a * 0.65).toFixed(3)})`;
      ctx.lineWidth = 10;
      ctx.strokeRect(6, 6, this.width - 12, this.height - 12);
      ctx.restore();
    }

    // Core alert pulse
    if (screen === 'GAME' && engine.sabotage?.id === 'reactor') {
      const pulse = (Math.sin(t * 7) * 0.5 + 0.5) * 0.3;
      const g = ctx.createRadialGradient(
        this.width / 2,
        this.height / 2,
        Math.min(this.width, this.height) * 0.25,
        this.width / 2,
        this.height / 2,
        Math.max(this.width, this.height) * 0.72
      );
      g.addColorStop(0, 'rgba(239, 68, 68, 0)');
      g.addColorStop(1, `rgba(239, 68, 68, ${pulse.toFixed(3)})`);
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, this.width, this.height);
    }

    // Directional edge pointer
    if (screen === 'GAME' && phase === 'PLAYING' && local) {
      this.drawEdgePointers(ctx, engine, local, zoom, t);
    }

    // Subtle bottom-left room badge (stays completely clear of the action buttons on every aspect ratio)
    if (screen === 'GAME' && local) {
      const room = getRoomAt(local.x, local.y);
      if (room) {
        ctx.save();
        const isNarrow = this.width <= 760;
        ctx.font = '900 13px ui-rounded, system-ui, -apple-system, sans-serif';
        ctx.textAlign = isNarrow ? 'center' : 'left';
        ctx.lineJoin = 'round';
        ctx.lineWidth = 4;
        ctx.strokeStyle = INK;
        const txt = local.alive ? room.name : `${room.name} (GHOST)`;
        const rx = isNarrow ? this.width / 2 : 18;
        const ry = isNarrow ? this.height - 18 : this.height - 20;
        ctx.strokeText(txt, rx, ry);
        ctx.fillStyle = '#f8fafc';
        ctx.fillText(txt, rx, ry);
        ctx.restore();
      }
    }
  }

  /** Renders a live cropped security camera feed into an external canvas. */
  renderCameraFeed(
    targetCanvas: HTMLCanvasElement,
    cam: CameraDef,
    engine: GameEngine,
    nowMs: number,
    showColorblindLabels = false
  ): void {
    const ctx = targetCanvas.getContext('2d');
    if (!ctx) return;
    const w = targetCanvas.width;
    const h = targetCanvas.height;
    const t = nowMs / 1000;
    const camCanSee = (x: number, y: number): boolean => hasLineOfSight(cam.x, cam.y, x, y, engine.doors);

    ctx.fillStyle = '#09111e';
    ctx.fillRect(0, 0, w, h);

    ctx.save();
    ctx.translate(w / 2, h / 2);
    ctx.scale(0.86, 0.86);
    ctx.translate(-cam.x, -cam.y);

    ctx.drawImage(this.mapCanvas, 0, 0);
    this.drawDoors(ctx, engine, t);
    this.drawVents(ctx, engine, false, null, camCanSee);

    for (const p of PROPS) {
      if (p.kind === 'pod') this.drawProp(ctx, p, t, undefined, engine.players);
    }
    this.drawEmergencyTableDetail(ctx, engine, t);

    const drawList: Array<{ y: number; draw: () => void }> = [];
    for (const p of PROPS) {
      if (p.kind === 'pod' || p.kind === 'roundTable') continue;
      drawList.push({ y: p.y + p.h, draw: () => this.drawProp(ctx, p, t, undefined, engine.players) });
    }
    for (const b of engine.bodies) {
      if (!camCanSee(b.x, b.y)) continue;
      drawList.push({ y: b.y + 12, draw: () => this.drawDownedBody(ctx, b, false, t, nowMs) });
    }
    for (const p of engine.players) {
      if (!p.alive || p.inVentId) continue;
      if (!camCanSee(p.x, p.y)) continue;
      const disguiseTarget = p.disguisePlayerId
        ? engine.players.find((o) => o.id === p.disguisePlayerId)
        : undefined;
      drawList.push({
        y: p.y + 20,
        draw: () => this.drawCharacter(ctx, p, false, undefined, showColorblindLabels, t, disguiseTarget),
      });
    }
    drawList.sort((a, b) => a.y - b.y);
    for (let i = 0; i < drawList.length; i++) drawList[i].draw();
    ctx.restore();

    if (engine.sabotage?.id === 'lights') {
      ctx.fillStyle = 'rgba(2, 6, 23, 0.56)';
      ctx.fillRect(0, 0, w, h);
    }

    ctx.fillStyle = 'rgba(20, 184, 166, 0.08)';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = 'rgba(2, 6, 23, 0.22)';
    for (let y = 0; y < h; y += 4) ctx.fillRect(0, y, w, 1.5);
  }

  /** Full Canvas Airlock Ejection Cinema across parallax stars. */
  private renderEjectionScene(t: number, ej: EjectionState, progress: number): void {
    const ctx = this.ctx;
    this.renderSpaceBackdrop(t, false);

    ctx.save();
    ctx.translate(-progress * 95, this.height * 0.5);
    ctx.fillStyle = '#253140';
    ctx.strokeStyle = INK;
    ctx.lineWidth = 6;
    this.roundRect(ctx, -180, -140, 260, 280, 28);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#475569';
    this.roundRect(ctx, -162, -122, 224, 244, 18);
    ctx.fill();
    ctx.fillStyle = '#0ea5e9';
    ctx.globalAlpha = 0.25 + 0.15 * Math.sin(t * 6);
    ctx.fillRect(62, -55, 22, 110);
    ctx.restore();

    if (ej.ejectedSuitIndex !== null) {
      const x = this.width * (0.15 + progress * 0.78);
      const y = this.height * 0.48 + Math.sin(progress * Math.PI * 2) * 28;
      const rot = progress * Math.PI * 3.8;

      for (let i = 0; i < 12; i++) {
        const px = x - i * 16;
        const py = y + Math.sin(t * 5 + i) * 6;
        ctx.fillStyle = 'rgba(186, 230, 253, 0.35)';
        ctx.globalAlpha = Math.max(0, 1 - i / 12) * 0.6;
        ctx.beginPath();
        ctx.arc(px, py, 3 + (12 - i) * 0.25, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;

      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(rot);
      ctx.scale(1.4, 1.4);
      this.drawSuitVector(
        ctx,
        ej.ejectedSuitIndex,
        0,
        0,
        1,
        0,
        true,
        ej.ejectedVisorTint ?? 'sky',
        ej.ejectedHat ?? undefined
      );
      ctx.restore();
    }
  }

  private computeZoom(): number {
    const minDim = Math.min(this.width, this.height);
    if (minDim < 520) return 0.78;
    if (minDim < 740) return 0.96;
    return 1.04;
  }

  /**
   * Pre-bakes the entire illustrated 3/4 perspective station onto an offscreen canvas:
   * - Matte charcoal hull bulkheads with thick comic ink borders
   * - Hand-crafted room floor textures & ribbed corridor grating
   * - Snaking floor cables in Power/Core & painted doorway room transitions
   * - 3/4 extruded south-facing vertical wall panels with rivets, vents, pipes & breakers
   */
  private bakeStationMap(ctx: CanvasRenderingContext2D): void {
    const cols = Math.ceil(WORLD_W / WALL_GRID);
    const rows = Math.ceil(WORLD_H / WALL_GRID);
    const floorMask = new Uint8Array(cols * rows);

    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        if (isPointInFloor(c * WALL_GRID + 5, r * WALL_GRID + 5)) {
          floorMask[r * cols + c] = 1;
        }
      }
    }

    const isFloor = (c: number, r: number): boolean => {
      if (c < 0 || r < 0 || c >= cols || r >= rows) return false;
      return floorMask[r * cols + c] === 1;
    };

    // 1. Exterior hull drop shadow & thick solid wall cap shell
    // Expand floor mask upward more generously so the 3/4 vertical front wall face fits cleanly inside the cap
    const capPadUp = Math.ceil((WALL_FACE_H + WALL_CAP_H) / WALL_GRID);
    const capPadSide = Math.ceil(WALL_CAP_H / WALL_GRID);
    const capPadDown = Math.ceil(24 / WALL_GRID);
    const wallMask = new Uint8Array(cols * rows);

    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        if (!floorMask[r * cols + c]) continue;
        const r0 = Math.max(0, r - capPadUp);
        const r1 = Math.min(rows - 1, r + capPadDown);
        const c0 = Math.max(0, c - capPadSide);
        const c1 = Math.min(cols - 1, c + capPadSide);
        for (let rr = r0; rr <= r1; rr++) {
          for (let cc = c0; cc <= c1; cc++) {
            wallMask[rr * cols + cc] = 1;
          }
        }
      }
    }

    // Soft outer hull drop shadow over space
    ctx.fillStyle = 'rgba(2, 5, 10, 0.72)';
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        if (wallMask[r * cols + c]) {
          ctx.fillRect(c * WALL_GRID + 10, r * WALL_GRID + 14, WALL_GRID + 1, WALL_GRID + 1);
        }
      }
    }

    // Matte slate outer bulkhead fill (top wall cap surface)
    ctx.fillStyle = '#4c5760';
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        if (wallMask[r * cols + c]) {
          ctx.fillRect(c * WALL_GRID, r * WALL_GRID, WALL_GRID + 1, WALL_GRID + 1);
        }
      }
    }

    // Subtle brushed variation on top wall cap
    ctx.fillStyle = '#55616b';
    for (let r = 0; r < rows; r += 2) {
      for (let c = 0; c < cols; c += 2) {
        if (wallMask[r * cols + c] && !floorMask[r * cols + c] && ((c + r) % 6 === 0)) {
          ctx.fillRect(c * WALL_GRID, r * WALL_GRID, WALL_GRID * 2, WALL_GRID * 2);
        }
      }
    }

    // Thick outer comic ink silhouette around the entire hull cap
    ctx.fillStyle = INK;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        if (!wallMask[r * cols + c]) continue;
        const x = c * WALL_GRID;
        const y = r * WALL_GRID;
        if (r === 0 || !wallMask[(r - 1) * cols + c]) ctx.fillRect(x - 2, y - 5, WALL_GRID + 4, 7);
        if (r === rows - 1 || !wallMask[(r + 1) * cols + c]) ctx.fillRect(x - 2, y + WALL_GRID - 2, WALL_GRID + 4, 7);
        if (c === 0 || !wallMask[r * cols + c - 1]) ctx.fillRect(x - 5, y - 2, 7, WALL_GRID + 4);
        if (c === cols - 1 || !wallMask[r * cols + c + 1]) ctx.fillRect(x + WALL_GRID - 2, y - 2, 7, WALL_GRID + 4);
      }
    }

    // 2. Render Corridors (ribbed corrugated steel decking) first, then Rooms
    for (const c of CORRIDORS) {
      this.bakeCorridorFloor(ctx, c.x, c.y, c.w, c.h);
    }
    for (const rm of ROOMS) {
      this.bakeRoomFloor(ctx, rm);
    }

    // 3. Doorway bulkhead thresholds with yellow/black safety chevrons
    for (const d of DOORS) {
      this.bakeDoorThreshold(ctx, d.x, d.y, d.w, d.h, d.vertical);
    }

    // 4. Snaking floor cables in Power & Core + environmental floor storytelling
    this.bakeFloorCables(ctx);
    this.bakeRoomFloorLabels(ctx);
    this.bakeDecorativeEdgeProps(ctx);

    // 5. Extract contiguous horizontal north wall spans (!above && below) for 3/4 vertical wall faces!
    const northSpans: WallSpan[] = [];
    for (let r = 0; r <= rows; r++) {
      let start = -1;
      for (let c = 0; c <= cols; c++) {
        const isNorthFace = !isFloor(c, r - 1) && isFloor(c, r);
        if (isNorthFace && start === -1) start = c;
        if (!isNorthFace && start !== -1) {
          northSpans.push({ x1: start * WALL_GRID, x2: c * WALL_GRID, y: r * WALL_GRID });
          start = -1;
        }
      }
    }

    // Draw soft wall-base shadow cast onto floor beneath north walls
    for (const sp of northSpans) {
      const sg = ctx.createLinearGradient(0, sp.y, 0, sp.y + 20);
      sg.addColorStop(0, 'rgba(8, 12, 18, 0.42)');
      sg.addColorStop(1, 'rgba(8, 12, 18, 0)');
      ctx.fillStyle = sg;
      ctx.fillRect(sp.x1, sp.y, sp.x2 - sp.x1, 20);
    }

    // Draw extruded 3/4 vertical front wall panels with rivets, light vents, pipes & breakers
    for (const sp of northSpans) {
      this.bakeVerticalWallFace(ctx, sp.x1, sp.x2, sp.y);
    }

    // 6. Thick crisp black ink inner wall outlines along EVERY floor perimeter edge
    ctx.fillStyle = INK;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        if (!isFloor(c, r)) continue;
        const x = c * WALL_GRID;
        const y = r * WALL_GRID;
        // Top of vertical north wall cap (raised by WALL_FACE_H)
        if (!isFloor(c, r - 1)) {
          ctx.fillRect(x - 3, y - WALL_FACE_H - 4, WALL_GRID + 6, 7);
          // Bottom baseboard seam where front wall meets floor
          ctx.fillRect(x - 1, y - 3, WALL_GRID + 2, 4);
        }
        // South floor boundary
        if (!isFloor(c, r + 1)) {
          ctx.fillRect(x - 4, y + WALL_GRID - 2, WALL_GRID + 8, 7);
        }
        // Left wall edge
        if (!isFloor(c - 1, r)) {
          ctx.fillRect(x - 5, y - 3, 7, WALL_GRID + 6);
        }
        // Right wall edge
        if (!isFloor(c + 1, r)) {
          ctx.fillRect(x + WALL_GRID - 2, y - 3, 7, WALL_GRID + 6);
        }
      }
    }

    // Clean vertical wall bevel strips up past north corner joins
    for (const sp of northSpans) {
      ctx.fillStyle = INK;
      ctx.fillRect(sp.x1 - 5, sp.y - WALL_FACE_H - 4, 7, WALL_FACE_H + 8);
      ctx.fillRect(sp.x2 - 2, sp.y - WALL_FACE_H - 4, 7, WALL_FACE_H + 8);
    }

    // Painted room transition floor signs inside key corridors
    this.bakeCorridorSignage(ctx);

    // Subtle overall warm-cool comic rim pass on inner top cap edges
    ctx.fillStyle = 'rgba(226, 232, 240, 0.14)';
    for (const sp of northSpans) {
      ctx.fillRect(sp.x1, sp.y - WALL_FACE_H - 8, sp.x2 - sp.x1, 4);
    }
  }

  private bakeCorridorFloor(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number): void {
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, y, w, h);
    ctx.clip();

    const horiz = w >= h;
    // Base brushed steel grating
    ctx.fillStyle = '#737f8c';
    ctx.fillRect(x, y, w, h);

    // Subtle side edge shading
    const sideGrad = horiz
      ? ctx.createLinearGradient(0, y, 0, y + h)
      : ctx.createLinearGradient(x, 0, x + w, 0);
    sideGrad.addColorStop(0, 'rgba(15, 23, 35, 0.25)');
    sideGrad.addColorStop(0.18, 'rgba(255, 255, 255, 0.08)');
    sideGrad.addColorStop(0.82, 'rgba(255, 255, 255, 0.05)');
    sideGrad.addColorStop(1, 'rgba(15, 23, 35, 0.28)');
    ctx.fillStyle = sideGrad;
    ctx.fillRect(x, y, w, h);

    // Ribbed corrugated steel panel slabs
    const step = 100;
    if (horiz) {
      for (let sx = x; sx < x + w; sx += step) {
        // Vertical seam groove
        ctx.fillStyle = '#252e38';
        ctx.fillRect(sx, y, 3, h);
        ctx.fillStyle = '#9aa6b2';
        ctx.fillRect(sx + 3, y, 2, h);

        // Corrugated ribs inside each slab
        for (let rx = sx + 14; rx < Math.min(sx + step - 8, x + w); rx += 10) {
          ctx.fillStyle = 'rgba(25, 33, 42, 0.16)';
          ctx.fillRect(rx, y + 12, 3, h - 24);
          ctx.fillStyle = 'rgba(235, 242, 248, 0.14)';
          ctx.fillRect(rx + 3, y + 12, 2, h - 24);
        }
        // Rivets along top/bottom corridor rim
        ctx.fillStyle = '#3c4652';
        for (let rvx = sx + 12; rvx < Math.min(sx + step - 6, x + w); rvx += 24) {
          ctx.beginPath();
          ctx.arc(rvx, y + 8, 2.2, 0, Math.PI * 2);
          ctx.arc(rvx, y + h - 8, 2.2, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      // Subtle center brushed runner strip
      ctx.fillStyle = 'rgba(255, 255, 255, 0.08)';
      ctx.fillRect(x, y + h / 2 - 18, w, 36);
      ctx.strokeStyle = 'rgba(30, 38, 48, 0.25)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(x, y + h / 2 - 18);
      ctx.lineTo(x + w, y + h / 2 - 18);
      ctx.moveTo(x, y + h / 2 + 18);
      ctx.lineTo(x + w, y + h / 2 + 18);
      ctx.stroke();
    } else {
      for (let sy = y; sy < y + h; sy += step) {
        ctx.fillStyle = '#252e38';
        ctx.fillRect(x, sy, w, 3);
        ctx.fillStyle = '#9aa6b2';
        ctx.fillRect(x, sy + 3, w, 2);

        for (let ry = sy + 14; ry < Math.min(sy + step - 8, y + h); ry += 10) {
          ctx.fillStyle = 'rgba(25, 33, 42, 0.16)';
          ctx.fillRect(x + 12, ry, w - 24, 3);
          ctx.fillStyle = 'rgba(235, 242, 248, 0.14)';
          ctx.fillRect(x + 12, ry + 3, w - 24, 2);
        }
        ctx.fillStyle = '#3c4652';
        for (let rvy = sy + 12; rvy < Math.min(sy + step - 6, y + h); rvy += 24) {
          ctx.beginPath();
          ctx.arc(x + 8, rvy, 2.2, 0, Math.PI * 2);
          ctx.arc(x + w - 8, rvy, 2.2, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      ctx.fillStyle = 'rgba(255, 255, 255, 0.08)';
      ctx.fillRect(x + w / 2 - 18, y, 36, h);
    }

    ctx.restore();
  }

  private bakeRoomFloor(ctx: CanvasRenderingContext2D, rm: RoomDef): void {
    const { x, y, w, h } = rm.rect;
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, y, w, h);
    ctx.clip();

    // Base material per room for instant landmark readability
    const bases: Record<string, string> = {
      atrium: '#6b7582',
      engine: '#535866',
      bridge: '#456173',
      medbay: '#c6d8d7',
      lab: '#44685f',
      power: '#5c584a',
      reactor: '#4a435d',
      cargo: '#6b737b',
    };
    ctx.fillStyle = bases[rm.id] ?? rm.floorColor;
    ctx.fillRect(x, y, w, h);

    if (rm.id === 'cargo') {
      // Classic warehouse steel tiles with warm ochre-yellow safety border seams (echoing Storage feel)
      const step = 64;
      for (let gy = y; gy < y + h; gy += step) {
        for (let gx = x; gx < x + w; gx += step) {
          const alt = ((gx - x) / step + (gy - y) / step) % 2 === 0;
          ctx.fillStyle = alt ? '#6f7780' : '#666e77';
          ctx.fillRect(gx, gy, step, step);
          ctx.strokeStyle = '#b59a4a';
          ctx.lineWidth = 4;
          ctx.strokeRect(gx + 2, gy + 2, step - 4, step - 4);
          ctx.strokeStyle = 'rgba(10, 14, 20, 0.25)';
          ctx.lineWidth = 1.5;
          ctx.strokeRect(gx, gy, step, step);
        }
      }
      // Subtle painted floor pallet markings
      ctx.strokeStyle = 'rgba(234, 179, 8, 0.35)';
      ctx.lineWidth = 3;
      ctx.setLineDash([12, 8]);
      ctx.strokeRect(x + 36, y + 36, 128, 120);
      ctx.setLineDash([]);
    } else if (rm.id === 'atrium') {
      // Clean beveled steel slate tile slabs
      const step = 68;
      for (let gy = y; gy < y + h; gy += step) {
        for (let gx = x; gx < x + w; gx += step) {
          const alt = ((gx - x) / step + (gy - y) / step) % 2 === 0;
          ctx.fillStyle = alt ? '#737e8c' : '#68727f';
          ctx.fillRect(gx, gy, step, step);
          ctx.strokeStyle = '#47505b';
          ctx.lineWidth = 2.5;
          ctx.strokeRect(gx, gy, step, step);
          ctx.fillStyle = 'rgba(255, 255, 255, 0.08)';
          ctx.fillRect(gx + 3, gy + 3, step - 6, 3);
        }
      }
      // Bold circular cafeteria deck inlay around Emergency Table
      ctx.save();
      ctx.translate(EMERGENCY_POS.x, EMERGENCY_POS.y);
      ctx.fillStyle = '#56606d';
      ctx.strokeStyle = '#252c36';
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.arc(0, 0, 146, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.strokeStyle = 'rgba(229, 193, 92, 0.45)';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.arc(0, 0, 134, 0, Math.PI * 2);
      ctx.stroke();
      // Directional deck spokes
      ctx.strokeStyle = 'rgba(30, 38, 48, 0.35)';
      ctx.lineWidth = 4;
      for (let i = 0; i < 4; i++) {
        ctx.save();
        ctx.rotate((i * Math.PI) / 2);
        ctx.beginPath();
        ctx.moveTo(108, 0);
        ctx.lineTo(144, 0);
        ctx.stroke();
        ctx.restore();
      }
      ctx.restore();
    } else if (rm.id === 'medbay') {
      // Clinical bright porcelain tile grid with teal cross floor emblem
      const step = 48;
      for (let gy = y; gy < y + h; gy += step) {
        for (let gx = x; gx < x + w; gx += step) {
          const alt = ((gx - x) / step + (gy - y) / step) % 2 === 0;
          ctx.fillStyle = alt ? '#d3e2e1' : '#c4d6d5';
          ctx.fillRect(gx, gy, step, step);
          ctx.strokeStyle = '#99b4b3';
          ctx.lineWidth = 1.8;
          ctx.strokeRect(gx, gy, step, step);
        }
      }
      // Subtle painted medical cross in center floor
      ctx.fillStyle = 'rgba(20, 184, 166, 0.22)';
      ctx.fillRect(x + w / 2 - 14, y + h / 2 - 44, 28, 88);
      ctx.fillRect(x + w / 2 - 44, y + h / 2 - 14, 88, 28);
      // Clinical teal perimeter stripe
      ctx.strokeStyle = 'rgba(20, 184, 166, 0.45)';
      ctx.lineWidth = 5;
      ctx.strokeRect(x + 14, y + 14, w - 28, h - 28);
    } else if (rm.id === 'power') {
      // Industrial muted concrete/steel deck with recessed seams
      const step = 64;
      for (let gy = y; gy < y + h; gy += step) {
        for (let gx = x; gx < x + w; gx += step) {
          ctx.fillStyle = ((gx + gy) / step) % 2 === 0 ? '#605b4d' : '#575346';
          ctx.fillRect(gx, gy, step, step);
          ctx.strokeStyle = '#38342b';
          ctx.lineWidth = 2.5;
          ctx.strokeRect(gx, gy, step, step);
        }
      }
      // Hazard border near breaker panel
      ctx.fillStyle = '#c49b34';
      ctx.fillRect(x + 18, y + 12, 160, 8);
      ctx.fillStyle = '#24221d';
      for (let hx = x + 18; hx < x + 178; hx += 24) {
        ctx.fillRect(hx, y + 12, 12, 8);
      }
    } else if (rm.id === 'engine') {
      // Heavy ribbed propulsion deck with bold yellow/black safety stripes
      const step = 60;
      for (let gy = y; gy < y + h; gy += step) {
        for (let gx = x; gx < x + w; gx += step) {
          ctx.fillStyle = ((gx + gy) / step) % 2 === 0 ? '#5b606f' : '#515664';
          ctx.fillRect(gx, gy, step, step);
          ctx.strokeStyle = '#2e333e';
          ctx.lineWidth = 2.5;
          ctx.strokeRect(gx, gy, step, step);
        }
      }
      // Diagonal hazard band on west thruster edge
      ctx.save();
      ctx.beginPath();
      ctx.rect(x, y, 24, h);
      ctx.clip();
      ctx.fillStyle = '#d4a12a';
      ctx.fillRect(x, y, 24, h);
      ctx.fillStyle = '#1b1f26';
      for (let sy = y - 24; sy < y + h + 24; sy += 26) {
        ctx.beginPath();
        ctx.moveTo(x, sy);
        ctx.lineTo(x + 24, sy + 14);
        ctx.lineTo(x + 24, sy + 26);
        ctx.lineTo(x, sy + 12);
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();
    } else if (rm.id === 'reactor') {
      // Reinforced violet-slate alloy panels with radial cyan conduit lines
      const step = 56;
      for (let gy = y; gy < y + h; gy += step) {
        for (let gx = x; gx < x + w; gx += step) {
          ctx.fillStyle = ((gx + gy) / step) % 2 === 0 ? '#4e4663' : '#453e59';
          ctx.fillRect(gx, gy, step, step);
          ctx.strokeStyle = '#2b2638';
          ctx.lineWidth = 2.2;
          ctx.strokeRect(gx, gy, step, step);
        }
      }
      const cx = x + w / 2;
      const cy = y + h / 2 + 4;
      ctx.strokeStyle = 'rgba(34, 211, 238, 0.35)';
      ctx.lineWidth = 6;
      ctx.beginPath();
      ctx.moveTo(x + 40, cy);
      ctx.lineTo(x + w - 40, cy);
      ctx.moveTo(cx, y + 32);
      ctx.lineTo(cx, y + h - 32);
      ctx.stroke();
      ctx.strokeStyle = INK;
      ctx.lineWidth = 2;
      ctx.strokeRect(x + 24, y + 20, w - 48, h - 40);
    } else if (rm.id === 'lab') {
      // Teal research bay steel tiles with recessed rivets
      const step = 62;
      for (let gy = y; gy < y + h; gy += step) {
        for (let gx = x; gx < x + w; gx += step) {
          ctx.fillStyle = ((gx + gy) / step) % 2 === 0 ? '#496e65' : '#40625a';
          ctx.fillRect(gx, gy, step, step);
          ctx.strokeStyle = '#273f3a';
          ctx.lineWidth = 2.2;
          ctx.strokeRect(gx, gy, step, step);
          ctx.fillStyle = '#2a453f';
          ctx.fillRect(gx + 6, gy + 6, 3, 3);
          ctx.fillRect(gx + step - 9, gy + step - 9, 3, 3);
        }
      }
      // Bio containment stripe border
      ctx.strokeStyle = 'rgba(16, 185, 129, 0.32)';
      ctx.lineWidth = 4;
      ctx.strokeRect(x + 18, y + 18, w - 36, h - 36);
    } else {
      // Bridge command deck plating with crisp nav grid
      const step = 60;
      for (let gy = y; gy < y + h; gy += step) {
        for (let gx = x; gx < x + w; gx += step) {
          ctx.fillStyle = ((gx + gy) / step) % 2 === 0 ? '#4a687b' : '#405b6d';
          ctx.fillRect(gx, gy, step, step);
          ctx.strokeStyle = '#283c49';
          ctx.lineWidth = 2.2;
          ctx.strokeRect(gx, gy, step, step);
        }
      }
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.25)';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(x + 28, y + 28);
      ctx.lineTo(x + w - 28, y + 28);
      ctx.moveTo(x + 28, y + h - 28);
      ctx.lineTo(x + w - 28, y + h - 28);
      ctx.stroke();
    }

    // Deterministic subtle floor scuff marks for lived-in spacecraft texture
    ctx.fillStyle = 'rgba(10, 14, 20, 0.09)';
    let seed = rm.id.charCodeAt(0) * 131 + rm.rect.x;
    for (let i = 0; i < 14; i++) {
      seed = (seed * 16807) % 2147483647;
      const fx = x + 28 + (seed % Math.max(40, w - 56));
      seed = (seed * 16807) % 2147483647;
      const fy = y + 28 + (seed % Math.max(40, h - 56));
      const fw = 6 + (seed % 14);
      ctx.beginPath();
      ctx.ellipse(fx, fy, fw, 2.2, ((seed % 6) - 3) * 0.25, 0, Math.PI * 2);
      ctx.fill();
    }

    // Subtle soft ambient corner darkening (no muddy overdone radial blur)
    const vignette = ctx.createRadialGradient(
      x + w / 2,
      y + h / 2,
      Math.min(w, h) * 0.28,
      x + w / 2,
      y + h / 2,
      Math.max(w, h) * 0.72
    );
    vignette.addColorStop(0, 'rgba(255, 255, 255, 0.05)');
    vignette.addColorStop(1, 'rgba(10, 14, 20, 0.16)');
    ctx.fillStyle = vignette;
    ctx.fillRect(x, y, w, h);

    ctx.restore();
  }

  private bakeVerticalWallFace(ctx: CanvasRenderingContext2D, x1: number, x2: number, floorY: number): void {
    const topY = floorY - WALL_FACE_H;
    const width = x2 - x1;
    if (width <= 0) return;

    // Room-matched steel wall tint for distinct room mood
    const midRoom = getRoomAt((x1 + x2) * 0.5, floorY + 24);
    let wallMain = '#637887';
    let wallShade = '#4d606d';
    let trimCol = '#c89b32';
    if (midRoom?.id === 'medbay') {
      wallMain = '#d1e0df';
      wallShade = '#a9c0bf';
      trimCol = '#14b8a6';
    } else if (midRoom?.id === 'cargo') {
      wallMain = '#6d7780';
      wallShade = '#515b63';
      trimCol = '#c4962f';
    } else if (midRoom?.id === 'power') {
      wallMain = '#575852';
      wallShade = '#3f403b';
      trimCol = '#e2a32b';
    } else if (midRoom?.id === 'reactor') {
      wallMain = '#554d69';
      wallShade = '#3d364d';
      trimCol = '#22d3ee';
    } else if (midRoom?.id === 'lab') {
      wallMain = '#52736b';
      wallShade = '#3b544e';
      trimCol = '#34d399';
    } else if (midRoom?.id === 'bridge') {
      wallMain = '#536f82';
      wallShade = '#3c5261';
      trimCol = '#38bdf8';
    }

    // Main front vertical wall panel
    ctx.fillStyle = wallMain;
    ctx.fillRect(x1, topY, width, WALL_FACE_H);

    // Lower baseboard / dado shadow strip
    ctx.fillStyle = wallShade;
    ctx.fillRect(x1, floorY - 12, width, 12);

    // Accent trim stripe along dado top edge
    ctx.fillStyle = trimCol;
    ctx.globalAlpha = 0.65;
    ctx.fillRect(x1, floorY - 14, width, 3);
    ctx.globalAlpha = 1;

    // Top overhang highlight under wall cap
    ctx.fillStyle = 'rgba(255, 255, 255, 0.14)';
    ctx.fillRect(x1, topY + 2, width, 3);

    // Modular panel seams, bolts & recessed vertical vent slots every ~86px
    const panelW = 86;
    for (let px = x1; px < x2; px += panelW) {
      const pw = Math.min(panelW, x2 - px);
      if (px > x1) {
        ctx.fillStyle = INK;
        ctx.fillRect(px - 1, topY, 2.5, WALL_FACE_H);
        ctx.fillStyle = 'rgba(255, 255, 255, 0.16)';
        ctx.fillRect(px + 2, topY + 3, 2, WALL_FACE_H - 16);
      }

      if (pw >= 52) {
        // Corner rivets
        ctx.fillStyle = 'rgba(10, 14, 20, 0.55)';
        ctx.fillRect(px + 7, topY + 6, 3, 3);
        ctx.fillRect(px + pw - 10, topY + 6, 3, 3);
        ctx.fillRect(px + 7, floorY - 19, 3, 3);
        ctx.fillRect(px + pw - 10, floorY - 19, 3, 3);

        const slotIndex = Math.floor(px / panelW) % 3;
        if (slotIndex === 0) {
          // Recessed horizontal steel conduit pipe
          ctx.fillStyle = '#334150';
          ctx.strokeStyle = INK;
          ctx.lineWidth = 2;
          ctx.fillRect(px + 14, topY + 13, pw - 28, 7);
          ctx.strokeRect(px + 14, topY + 13, pw - 28, 7);
          ctx.fillStyle = 'rgba(255, 255, 255, 0.25)';
          ctx.fillRect(px + 16, topY + 14, pw - 32, 2);
        } else if (slotIndex === 1) {
          // Recessed vertical light vent capsule (like corridor bulkhead lights)
          const cx = px + pw * 0.5;
          ctx.fillStyle = '#242f3a';
          ctx.strokeStyle = INK;
          ctx.lineWidth = 2;
          this.roundRect(ctx, cx - 7, topY + 8, 14, 20, 4);
          ctx.fill();
          ctx.stroke();
          ctx.fillStyle = midRoom?.id === 'reactor' ? '#67e8f9' : '#e2f1f8';
          ctx.fillRect(cx - 3.5, topY + 11, 7, 14);
        } else if (midRoom?.id === 'power' || midRoom?.id === 'cargo') {
          // Wall breaker/warning placard
          const bx = px + pw * 0.5 - 12;
          ctx.fillStyle = '#2a333d';
          ctx.strokeStyle = INK;
          ctx.lineWidth = 2;
          ctx.fillRect(bx, topY + 9, 24, 18);
          ctx.strokeRect(bx, topY + 9, 24, 18);
          ctx.fillStyle = '#eab308';
          ctx.beginPath();
          ctx.moveTo(bx + 12, topY + 12);
          ctx.lineTo(bx + 18, topY + 23);
          ctx.lineTo(bx + 6, topY + 23);
          ctx.closePath();
          ctx.fill();
        }
      }
    }
  }

  private bakeDoorThreshold(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    h: number,
    vertical: boolean
  ): void {
    ctx.save();
    // Recessed dark metal track plate
    ctx.fillStyle = '#333d47';
    ctx.fillRect(x - 4, y - 4, w + 8, h + 8);
    ctx.strokeStyle = INK;
    ctx.lineWidth = 2.5;
    ctx.strokeRect(x - 4, y - 4, w + 8, h + 8);

    // Subtle chevron directional strip painted on floor threshold
    ctx.strokeStyle = 'rgba(234, 179, 8, 0.55)';
    ctx.lineWidth = 2.5;
    if (vertical) {
      for (let cy = y + 12; cy < y + h - 8; cy += 16) {
        ctx.beginPath();
        ctx.moveTo(x + 4, cy - 4);
        ctx.lineTo(x + w / 2, cy + 2);
        ctx.lineTo(x + w - 4, cy - 4);
        ctx.stroke();
      }
    } else {
      for (let cx = x + 12; cx < x + w - 8; cx += 16) {
        ctx.beginPath();
        ctx.moveTo(cx - 4, y + 4);
        ctx.lineTo(cx + 2, y + h / 2);
        ctx.lineTo(cx - 4, y + h - 4);
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  private bakeFloorCables(ctx: CanvasRenderingContext2D): void {
    const drawCable = (pts: Array<[number, number]>, color: string, width = 6.5): void => {
      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      // Ink outline underneath
      ctx.strokeStyle = INK;
      ctx.lineWidth = width + 4;
      ctx.beginPath();
      pts.forEach(([px, py], i) => (i === 0 ? ctx.moveTo(px, py) : ctx.lineTo(px, py)));
      ctx.stroke();
      // Main colored cable body
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.stroke();
      // Subtle top highlight
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.25)';
      ctx.lineWidth = 1.6;
      ctx.stroke();
      ctx.restore();
    };

    // Power room snaking electrical cables (iconic lived-in storytelling)
    drawCable([[270, 1062], [295, 1110], [360, 1140], [420, 1190], [490, 1165], [560, 1235]], '#dc2626', 6);
    drawCable([[310, 1062], [350, 1098], [410, 1120], [460, 1220], [520, 1275], [578, 1265]], '#2563eb', 5.5);
    drawCable([[440, 1062], [430, 1150], [390, 1220], [450, 1295], [540, 1315]], '#eab308', 6.5);
    drawCable([[222, 1225], [270, 1245], [310, 1280], [365, 1320], [470, 1345]], '#1e293b', 7);

    // Core coolant/power leads
    drawCable([[920, 1082], [955, 1155], [1020, 1210], [1072, 1240]], '#06b6d4', 5.5);
    drawCable([[1330, 1082], [1295, 1165], [1240, 1205], [1186, 1235]], '#06b6d4', 5.5);
  }

  private bakeDecorativeEdgeProps(ctx: CanvasRenderingContext2D): void {
    // Inked non-colliding barrels/mop buckets tucked neatly against corners
    const drawBarrel = (bx: number, by: number, bodyCol: string, bandCol: string): void => {
      ctx.save();
      ctx.translate(bx, by);
      // Contact shadow
      ctx.fillStyle = 'rgba(8, 12, 18, 0.38)';
      ctx.beginPath();
      ctx.ellipse(2, 15, 16, 8, 0, 0, Math.PI * 2);
      ctx.fill();
      // Cylinder side
      ctx.fillStyle = bodyCol;
      ctx.strokeStyle = INK;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.ellipse(0, 10, 14, 7.5, 0, 0, Math.PI);
      ctx.lineTo(-14, -12);
      ctx.lineTo(14, -12);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      // Painted band stripe
      ctx.fillStyle = bandCol;
      ctx.fillRect(-12.5, -2, 25, 7);
      // Side cel shadow
      ctx.fillStyle = 'rgba(0, 0, 0, 0.18)';
      ctx.fillRect(5, -10, 7.5, 22);
      // Top circular lid
      ctx.fillStyle = '#9aa8b8';
      ctx.beginPath();
      ctx.ellipse(0, -12, 14, 7.5, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      // Bung cap
      ctx.fillStyle = '#334155';
      ctx.beginPath();
      ctx.arc(-5, -12, 2.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    };

    // Cargo oil drums along upper-left corner
    drawBarrel(1606, 1245, '#59758d', '#b91c1c');
    drawBarrel(1606, 1290, '#59758d', '#b91c1c');
    // Thrusters fuel drums
    drawBarrel(230, 355, '#52606e', '#d97706');
    drawBarrel(272, 355, '#52606e', '#d97706');
    // Atrium tucked utility mop bucket in north-east corner near wall
    ctx.save();
    ctx.translate(1514, 444);
    ctx.fillStyle = 'rgba(8, 12, 18, 0.32)';
    ctx.beginPath();
    ctx.ellipse(2, 10, 10, 5, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#d4dbe0';
    ctx.strokeStyle = INK;
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.moveTo(-8, -4);
    ctx.lineTo(8, -4);
    ctx.lineTo(6, 9);
    ctx.lineTo(-6, 9);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.strokeStyle = '#7c5338';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(-2, 4);
    ctx.lineTo(8, -22);
    ctx.stroke();
    ctx.restore();
  }

  private bakeRoomFloorLabels(ctx: CanvasRenderingContext2D): void {
    ctx.save();
    ctx.font = '900 22px ui-rounded, system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const rm of ROOMS) {
      const darkLabel = rm.id === 'medbay';
      ctx.fillStyle = darkLabel ? 'rgba(15, 23, 42, 0.25)' : 'rgba(248, 250, 252, 0.22)';
      ctx.fillText(rm.name, rm.labelPos.x, rm.labelPos.y + 8);
    }
    ctx.restore();
  }

  private bakeCorridorSignage(ctx: CanvasRenderingContext2D): void {
    // Painted glowing floor signage with crisp dark outline for instant readability over ribbed steel
    const signs: Array<{ x: number; y: number; text: string; color: string }> = [
      { x: 760, y: 748, text: 'MEDBAY  <', color: '#5eead4' },
      { x: 1620, y: 748, text: '>  BIOSCI', color: '#6ee7b7' },
      { x: 1200, y: 1032, text: 'CORE', color: '#7dd3fc' },
      { x: 440, y: 952, text: 'POWER', color: '#fcd34d' },
      { x: 440, y: 452, text: 'THRUSTERS', color: '#fcd34d' },
    ];
    ctx.save();
    ctx.font = '900 13.5px ui-rounded, system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.lineWidth = 4;
    for (const s of signs) {
      ctx.globalAlpha = 0.88;
      ctx.strokeStyle = INK;
      ctx.strokeText(s.text, s.x, s.y);
      ctx.fillStyle = s.color;
      ctx.fillText(s.text, s.x, s.y);
    }
    ctx.globalAlpha = 1;
    ctx.restore();
  }

  private drawAtriumViewport(ctx: CanvasRenderingContext2D, t: number): void {
    // Panoramic starfield window embedded cleanly in the Atrium north vertical wall face
    ctx.save();
    const wx = 1090;
    const wy = 384;
    const ww = 220;
    const wh = 26;
    ctx.fillStyle = '#060c18';
    ctx.strokeStyle = INK;
    ctx.lineWidth = 3.5;
    this.roundRect(ctx, wx, wy, ww, wh, 6);
    ctx.fill();
    ctx.stroke();

    // Window frame dividers
    ctx.fillStyle = '#334155';
    ctx.fillRect(wx + ww * 0.33, wy, 4, wh);
    ctx.fillRect(wx + ww * 0.66, wy, 4, wh);

    // Subtle twinkling stars
    const stars = [
      [1118, 394],
      [1146, 402],
      [1196, 392],
      [1224, 401],
      [1265, 393],
      [1292, 400],
    ];
    for (let i = 0; i < stars.length; i++) {
      ctx.globalAlpha = 0.45 + 0.55 * Math.sin(t * 2.2 + i * 1.4);
      ctx.fillStyle = '#dbeafe';
      ctx.beginPath();
      ctx.arc(stars[i][0], stars[i][1], 1.7, 0, Math.PI * 2);
      ctx.fill();
    }
    // Glass diagonal sheen
    ctx.globalAlpha = 0.14;
    ctx.fillStyle = '#bae6fd';
    ctx.beginPath();
    ctx.moveTo(wx + 12, wy + 2);
    ctx.lineTo(wx + 44, wy + 2);
    ctx.lineTo(wx + 24, wy + wh - 2);
    ctx.lineTo(wx + 4, wy + wh - 2);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  private renderSpaceBackdrop(t: number, withFloaters: boolean, dt = 0.016): void {
    const ctx = this.ctx;
    const bg = ctx.createLinearGradient(0, 0, this.width, this.height);
    bg.addColorStop(0, '#04070d');
    bg.addColorStop(0.55, '#070d18');
    bg.addColorStop(1, '#0c1526');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, this.width, this.height);

    // Subtle warm-indigo nebula wash for depth
    const neb = ctx.createRadialGradient(
      this.width * 0.22,
      this.height * 0.72,
      20,
      this.width * 0.22,
      this.height * 0.72,
      Math.max(this.width, this.height) * 0.55
    );
    neb.addColorStop(0, 'rgba(30, 58, 138, 0.18)');
    neb.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = neb;
    ctx.fillRect(0, 0, this.width, this.height);

    // Draw distant stars BEFORE the planet so the solid sphere cleanly occludes stars behind it
    for (let i = 0; i < this.stars.length; i++) {
      const s = this.stars[i];
      const sx = ((s.x + t * s.speed * 0.45) % 1) * this.width;
      const sy = s.y * this.height;
      const tw = 0.65 + 0.35 * Math.sin(t * 2 + s.phase);
      ctx.globalAlpha = s.alpha * tw;
      ctx.fillStyle = i % 7 === 0 ? '#bae6fd' : '#f1f5f9';
      ctx.beginPath();
      ctx.arc(sx, sy, s.r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    // Ringed cel-shaded exoplanet (matches crewmate bold-ink comic style)
    const px = this.width * (withFloaters ? 0.77 : 0.8);
    const py = this.height * (withFloaters ? 0.36 : 0.24);
    const pr = Math.min(this.width, this.height) * (withFloaters ? 0.155 : 0.08);

    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(-0.22);

    // Back ring half
    ctx.beginPath();
    ctx.ellipse(0, 0, pr * 1.98, pr * 0.34, 0, Math.PI, Math.PI * 2);
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.34)';
    ctx.lineWidth = pr * 0.16;
    ctx.stroke();
    ctx.strokeStyle = INK;
    ctx.lineWidth = withFloaters ? 3 : 1.5;
    ctx.stroke();

    // Planet body with crisp hard two-tone cel shadow & cloud bands
    ctx.save();
    ctx.beginPath();
    ctx.arc(0, 0, pr, 0, Math.PI * 2);
    ctx.clip();

    ctx.fillStyle = '#2563eb';
    ctx.fillRect(-pr, -pr, pr * 2, pr * 2);

    // Subtle curved cloud bands
    ctx.fillStyle = '#3b82f6';
    ctx.fillRect(-pr, -pr * 0.48, pr * 2, pr * 0.22);
    ctx.fillRect(-pr, pr * 0.06, pr * 2, pr * 0.18);
    ctx.fillStyle = '#60a5fa';
    ctx.fillRect(-pr, -pr * 0.72, pr * 2, pr * 0.12);

    // Hard cel-shaded night terminator crescent
    ctx.fillStyle = '#0f275c';
    ctx.beginPath();
    ctx.arc(pr * 0.34, pr * 0.22, pr * 1.02, 0, Math.PI * 2);
    ctx.fill();

    // Crisp rim highlight on lit side
    ctx.fillStyle = 'rgba(186, 230, 253, 0.38)';
    ctx.beginPath();
    ctx.ellipse(-pr * 0.42, -pr * 0.42, pr * 0.28, pr * 0.14, -0.7, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // Bold comic planet ink contour
    ctx.beginPath();
    ctx.arc(0, 0, pr, 0, Math.PI * 2);
    ctx.strokeStyle = INK;
    ctx.lineWidth = withFloaters ? 4.5 : 2.2;
    ctx.stroke();

    // Front ring half
    ctx.beginPath();
    ctx.ellipse(0, 0, pr * 1.98, pr * 0.34, 0, 0, Math.PI);
    ctx.strokeStyle = 'rgba(186, 230, 253, 0.48)';
    ctx.lineWidth = pr * 0.14;
    ctx.stroke();
    ctx.beginPath();
    ctx.ellipse(0, 0, pr * 1.72, pr * 0.29, 0, 0, Math.PI);
    ctx.strokeStyle = 'rgba(224, 242, 254, 0.28)';
    ctx.lineWidth = pr * 0.05;
    ctx.stroke();
    ctx.restore();

    if (withFloaters) {
      for (const f of this.floaters) {
        f.x += f.vx * dt;
        f.y += f.vy * dt;
        f.rot += f.vrot * dt;
        if (f.x < -0.06) f.x = 1.06;
        if (f.x > 1.06) f.x = -0.06;
        if (f.y < -0.06) f.y = 1.06;
        if (f.y > 1.06) f.y = -0.06;

        ctx.save();
        ctx.translate(f.x * this.width, f.y * this.height);
        ctx.rotate(f.rot);
        ctx.scale(f.scale, f.scale);
        this.drawSuitVector(ctx, f.suitIndex, 0, 0, 1, 0, true, 'sky');
        ctx.restore();
      }
    }
  }

  private drawExternalPlumes(ctx: CanvasRenderingContext2D, t: number): void {
    const nozzles = [
      { x: 174, y: 175 },
      { x: 174, y: 295 },
    ];
    for (const n of nozzles) {
      const flicker = 0.82 + 0.22 * Math.sin(t * 18 + n.y);
      const len = 148 * flicker;
      const grad = ctx.createLinearGradient(n.x, n.y, n.x - len, n.y);
      grad.addColorStop(0, 'rgba(186, 230, 253, 0.96)');
      grad.addColorStop(0.38, 'rgba(56, 189, 248, 0.52)');
      grad.addColorStop(1, 'rgba(14, 165, 233, 0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.moveTo(n.x, n.y - 26);
      ctx.lineTo(n.x - len, n.y);
      ctx.lineTo(n.x, n.y + 26);
      ctx.closePath();
      ctx.fill();

      ctx.fillStyle = '#334155';
      ctx.strokeStyle = INK;
      ctx.lineWidth = 4;
      this.roundRect(ctx, n.x - 10, n.y - 30, 22, 60, 5);
      ctx.fill();
      ctx.stroke();
    }
  }

  private drawDoors(ctx: CanvasRenderingContext2D, engine: GameEngine, t: number): void {
    for (let i = 0; i < DOORS.length; i++) {
      const def = DOORS[i];
      const st = engine.doors[i];
      const prog = st ? st.progress : 0;

      ctx.save();
      if (prog > 0.02) {
        const half = def.vertical ? (def.h / 2) * prog : (def.w / 2) * prog;
        ctx.fillStyle = '#52606e';
        ctx.strokeStyle = INK;
        ctx.lineWidth = 3;
        if (def.vertical) {
          ctx.fillRect(def.x, def.y, def.w, half);
          ctx.fillRect(def.x, def.y + def.h - half, def.w, half);
          ctx.strokeRect(def.x, def.y, def.w, half);
          ctx.strokeRect(def.x, def.y + def.h - half, def.w, half);
        } else {
          ctx.fillRect(def.x, def.y, half, def.h);
          ctx.fillRect(def.x + def.w - half, def.y, half, def.h);
          ctx.strokeRect(def.x, def.y, half, def.h);
          ctx.strokeRect(def.x + def.w - half, def.y, half, def.h);
        }

        if (prog > 0.65) {
          ctx.fillStyle = `rgba(239, 68, 68, ${(0.65 + 0.35 * Math.sin(t * 10)).toFixed(2)})`;
          if (def.vertical) ctx.fillRect(def.x + def.w / 2 - 3, def.y + 8, 6, def.h - 16);
          else ctx.fillRect(def.x + 8, def.y + def.h / 2 - 3, def.w - 16, 6);
        }
      }
      ctx.restore();
    }
  }

  private drawConsoles(ctx: CanvasRenderingContext2D, avail: ActionAvailability, t: number): void {
    const pulse = 0.5 + 0.5 * Math.sin(t * 4);
    for (const c of CONSOLES) {
      const isNear = avail.useTarget?.kind === 'console' && avail.useTarget.consoleDef.id === c.id;
      const col = c.kind === 'security' ? '#38bdf8' : '#a78bfa';
      ctx.save();
      ctx.translate(c.x, c.y);

      // Contact shadow
      ctx.fillStyle = 'rgba(8, 12, 18, 0.42)';
      this.roundRect(ctx, -26, -12, 56, 36, 9);
      ctx.fill();

      // Comic highlight outline when near
      if (isNear) {
        ctx.strokeStyle = '#fde047';
        ctx.lineWidth = 6;
        this.roundRect(ctx, -28, -22, 56, 42, 10);
        ctx.stroke();
      }

      // 3/4 slanted monitor body
      ctx.fillStyle = '#3b4a59';
      ctx.strokeStyle = INK;
      ctx.lineWidth = 3.2;
      this.roundRect(ctx, -24, -18, 48, 34, 7);
      ctx.fill();
      ctx.stroke();

      // Recessed dark lower front face
      ctx.fillStyle = '#25303b';
      ctx.fillRect(-21, 5, 42, 9);

      // Monitor screen
      ctx.fillStyle = '#0c1520';
      this.roundRect(ctx, -18, -13, 36, 15, 3);
      ctx.fill();
      ctx.fillStyle = col;
      ctx.globalAlpha = 0.65 + pulse * 0.3;
      ctx.fillRect(-15, -10, 30, 9);
      ctx.globalAlpha = 1;

      // Crisp screen shine
      ctx.fillStyle = 'rgba(255, 255, 255, 0.4)';
      ctx.fillRect(-14, -9, 10, 2);

      // Compact outlined label below base so nearby character names never clip into it
      ctx.font = '900 10px ui-rounded, system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.lineJoin = 'round';
      ctx.lineWidth = 3.5;
      ctx.strokeStyle = INK;
      ctx.strokeText(c.label, 0, 26);
      ctx.fillStyle = isNear ? '#fde047' : '#e2e8f0';
      ctx.fillText(c.label, 0, 26);
      ctx.restore();
    }
  }

  private drawCameras(ctx: CanvasRenderingContext2D, t: number, activeWatch = false): void {
    const mountTargets: Record<string, [number, number]> = {
      'cam-west': [740, 636],
      'cam-east': [1640, 636],
      'cam-core': [1132, 1030],
      'cam-upper': [1200, 178],
    };
    for (const cam of CAMERAS) {
      const sweep = Math.sin(t * 0.9 + cam.x * 0.01) * 0.4;
      const ang = cam.angle + sweep;

      // Grounded steel wall-mount strut connecting camera back to nearest bulkhead wall
      const mt = mountTargets[cam.id];
      if (mt) {
        ctx.save();
        ctx.strokeStyle = INK;
        ctx.lineWidth = 8;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(mt[0], mt[1]);
        ctx.lineTo(cam.x, cam.y);
        ctx.stroke();
        ctx.strokeStyle = '#64748b';
        ctx.lineWidth = 3.5;
        ctx.stroke();
        ctx.fillStyle = '#334155';
        ctx.strokeStyle = INK;
        ctx.lineWidth = 2.4;
        ctx.beginPath();
        ctx.arc(mt[0], mt[1], 5, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      }

      ctx.save();
      ctx.translate(cam.x, cam.y);
      ctx.rotate(ang);
      const cone = ctx.createRadialGradient(0, 0, 8, 0, 0, 118);
      if (activeWatch) {
        cone.addColorStop(0, 'rgba(239, 68, 68, 0.34)');
        cone.addColorStop(1, 'rgba(239, 68, 68, 0)');
      } else {
        cone.addColorStop(0, 'rgba(56, 189, 248, 0.16)');
        cone.addColorStop(1, 'rgba(56, 189, 248, 0)');
      }
      ctx.fillStyle = cone;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.arc(0, 0, 118, -0.44, 0.44);
      ctx.closePath();
      ctx.fill();

      ctx.fillStyle = '#334155';
      ctx.strokeStyle = INK;
      ctx.lineWidth = 2.8;
      this.roundRect(ctx, -9, -8, 22, 16, 4);
      ctx.fill();
      ctx.stroke();

      const blinkOn = activeWatch && Math.sin(t * 7.5) > 0;
      if (blinkOn) {
        ctx.fillStyle = 'rgba(239, 68, 68, 0.5)';
        ctx.beginPath();
        ctx.arc(6, 0, 6.5, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = blinkOn ? '#ff4d4d' : '#450a0a';
      ctx.beginPath();
      ctx.arc(6, 0, 2.8, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  private drawDustMotes(ctx: CanvasRenderingContext2D, t: number): void {
    const spanX = WORLD_W - 360;
    ctx.save();
    ctx.fillStyle = 'rgba(226, 232, 240, 0.16)';
    for (let i = 0; i < this.dustMotes.length; i++) {
      const m = this.dustMotes[i];
      const mx = ((((m.x - 180 + t * m.vx) % spanX) + spanX) % spanX) + 180;
      const my = Math.max(120, Math.min(WORLD_H - 120, m.y + Math.sin(t * 0.8 + m.phase) * 18));
      ctx.beginPath();
      ctx.arc(mx, my, m.r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  private drawVents(
    ctx: CanvasRenderingContext2D,
    engine: GameEngine,
    canVent: boolean,
    highlightId: string | null,
    isVisible?: (x: number, y: number, pad?: number) => boolean
  ): void {
    for (const v of VENTS) {
      const hi = canVent && v.id === highlightId;
      const anim = isVisible && !isVisible(v.x, v.y, 26) ? 0 : Math.min(1, (engine.ventAnims.get(v.id) ?? 0) * 2.2);
      ctx.save();
      ctx.translate(v.x, v.y);

      // Dark shaft opening
      ctx.fillStyle = '#090d12';
      ctx.strokeStyle = INK;
      ctx.lineWidth = 3.2;
      this.roundRect(ctx, -26, -18, 52, 36, 7);
      ctx.fill();
      ctx.stroke();

      // Sliding metallic louver hatch
      ctx.save();
      ctx.translate(anim * 34, 0);
      ctx.fillStyle = '#60707e';
      ctx.strokeStyle = INK;
      ctx.lineWidth = 2.6;
      this.roundRect(ctx, -24, -16, 48, 32, 5);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#1f2832';
      for (let i = -9; i <= 9; i += 6) {
        ctx.fillRect(-17, i - 1.8, 34, 3.6);
      }
      ctx.restore();

      if (hi) {
        ctx.strokeStyle = '#fde047';
        ctx.lineWidth = 3.5;
        this.roundRect(ctx, -31, -23, 62, 46, 9);
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  private drawFootprints(
    ctx: CanvasRenderingContext2D,
    engine: GameEngine,
    isVisible?: (x: number, y: number, pad?: number) => boolean
  ): void {
    for (let i = 0; i < engine.effects.footprints.length; i++) {
      const f = engine.effects.footprints[i];
      if (!f.active) continue;
      if (isVisible && !isVisible(f.x, f.y, 12)) continue;
      ctx.save();
      ctx.translate(f.x, f.y);
      ctx.rotate(f.angle);
      ctx.globalAlpha = Math.max(0, (f.life / f.maxLife) * 0.2);
      ctx.fillStyle = INK;
      ctx.beginPath();
      ctx.ellipse(0, 0, 5, 2.8, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
    ctx.globalAlpha = 1;
  }

  /**
   * Renders tactile, inked floor hardware stations instead of floating debug circles.
   * Highlights brightly with a crisp comic outline ONLY when active for the local player.
   */
  private drawTaskStations(
    ctx: CanvasRenderingContext2D,
    engine: GameEngine,
    local: Player | undefined,
    avail: ActionAvailability,
    t: number
  ): void {
    this.activeTaskStationIds.clear();
    if (local && local.role === 'CREW') {
      for (let i = 0; i < local.tasks.length; i++) {
        const tk = local.tasks[i];
        if (!tk.completed) this.activeTaskStationIds.add(tk.stationId);
      }
    }

    for (const st of TASK_STATIONS) {
      const isMine = this.activeTaskStationIds.has(st.id);
      const isNear = avail.useTarget?.kind === 'task' && avail.useTarget.station.id === st.id;
      const pulse = 0.5 + 0.5 * Math.sin(t * 5);

      ctx.save();
      ctx.translate(st.x, st.y);

      // Subtle glowing halo ONLY for active tasks
      if (isMine && engine.sabotage?.id !== 'comms') {
        ctx.strokeStyle = isNear ? '#4ade80' : '#fde047';
        ctx.globalAlpha = isNear ? 0.95 : 0.55 + pulse * 0.4;
        ctx.lineWidth = isNear ? 5 : 3.5;
        this.roundRect(ctx, -25, -19, 50, 38, 9);
        ctx.stroke();
        ctx.globalAlpha = 1;
      }

      // Integrated metal floor access plate
      ctx.fillStyle = '#4f5d6b';
      ctx.strokeStyle = INK;
      ctx.lineWidth = 2.8;
      this.roundRect(ctx, -20, -14, 40, 28, 6);
      ctx.fill();
      ctx.stroke();

      // Inner recessed indicator panel
      ctx.fillStyle = '#252f3a';
      this.roundRect(ctx, -14, -9, 28, 18, 4);
      ctx.fill();

      // Station LED strip matching task status
      const ledColor = isNear ? '#4ade80' : isMine ? '#fde047' : '#64748b';
      ctx.fillStyle = ledColor;
      if (st.kind === 'wires' || st.kind === 'switches') {
        ctx.fillRect(-10, -4, 5, 8);
        ctx.fillRect(-2.5, -4, 5, 8);
        ctx.fillRect(5, -4, 5, 8);
      } else {
        ctx.beginPath();
        ctx.arc(0, 0, 5.2, 0, Math.PI * 2);
        ctx.fill();
      }

      // Crisp corner bolts
      ctx.fillStyle = INK;
      ctx.fillRect(-17, -11, 2.5, 2.5);
      ctx.fillRect(14.5, -11, 2.5, 2.5);
      ctx.fillRect(-17, 8.5, 2.5, 2.5);
      ctx.fillRect(14.5, 8.5, 2.5, 2.5);

      // Show crisp outlined task name only when actively assigned (or standing close)
      if ((isMine && engine.sabotage?.id !== 'comms') || isNear) {
        ctx.font = '900 10.5px ui-rounded, system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.lineJoin = 'round';
        ctx.lineWidth = 3.8;
        ctx.strokeStyle = INK;
        const label = st.label.toUpperCase();
        ctx.strokeText(label, 0, -24);
        ctx.fillStyle = isNear ? '#86efac' : '#fef08a';
        ctx.fillText(label, 0, -24);
      }

      ctx.restore();
    }
  }

  private drawSabotageBeacon(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    kind: 'lights' | 'reactor' | 'comms',
    node: 'A' | 'B',
    t: number
  ): void {
    const pulse = 0.5 + 0.5 * Math.sin(t * 9);
    const col = kind === 'reactor' ? '#ef4444' : kind === 'comms' ? '#38bdf8' : '#f59e0b';
    ctx.save();
    ctx.translate(x, y);
    ctx.strokeStyle = col;
    ctx.globalAlpha = 0.4 + pulse * 0.6;
    ctx.lineWidth = 4.5;
    ctx.beginPath();
    ctx.arc(0, 0, 24 + pulse * 24, 0, Math.PI * 2);
    ctx.stroke();

    ctx.globalAlpha = 1;
    ctx.font = '900 12.5px ui-rounded, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.lineJoin = 'round';
    ctx.lineWidth = 4;
    ctx.strokeStyle = INK;
    const text = kind === 'reactor' ? `FIX ${node}` : 'FIX';
    ctx.strokeText(text, 0, -36);
    ctx.fillStyle = col;
    ctx.fillText(text, 0, -36);
    ctx.restore();
  }

  private drawEmergencyTableDetail(ctx: CanvasRenderingContext2D, engine: GameEngine, t: number): void {
    const pulse = 0.5 + 0.5 * Math.sin(t * 3.5);
    const canCall = engine.meetingCooldown <= 0 && !engine.sabotage && engine.localPlayer?.emergenciesLeft !== 0;
    ctx.save();
    ctx.translate(EMERGENCY_POS.x, EMERGENCY_POS.y);

    // 4 solid curved padded benches with 3/4 vertical skirt
    const benchAngles = [0.22, Math.PI * 0.5 + 0.22, Math.PI + 0.22, Math.PI * 1.5 + 0.22];
    for (const a of benchAngles) {
      ctx.save();
      ctx.rotate(a);
      // Floor shadow
      ctx.fillStyle = 'rgba(8, 12, 18, 0.36)';
      ctx.beginPath();
      ctx.arc(0, 7, 102, 0, Math.PI * 0.36);
      ctx.arc(0, 7, 79, Math.PI * 0.36, 0, true);
      ctx.closePath();
      ctx.fill();

      // Bench body
      ctx.fillStyle = '#476582';
      ctx.strokeStyle = INK;
      ctx.lineWidth = 3.5;
      ctx.beginPath();
      ctx.arc(0, 0, 100, 0, Math.PI * 0.36);
      ctx.arc(0, 0, 79, Math.PI * 0.36, 0, true);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // Top cushion sheen
      ctx.strokeStyle = 'rgba(226, 232, 240, 0.28)';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(0, 0, 94, 0.05, Math.PI * 0.31);
      ctx.stroke();
      ctx.restore();
    }

    // Table pedestal cast shadow
    ctx.fillStyle = 'rgba(8, 12, 18, 0.44)';
    ctx.beginPath();
    ctx.arc(2, 11, 72, 0, Math.PI * 2);
    ctx.fill();

    // Thick side skirt edge for 3/4 solidity
    ctx.fillStyle = '#334a61';
    ctx.strokeStyle = INK;
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(0, 6, 70, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Top cafeteria tabletop
    ctx.fillStyle = '#5c7894';
    ctx.beginPath();
    ctx.arc(0, 0, 70, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Brushed top specular arc
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.28)';
    ctx.lineWidth = 3.5;
    ctx.beginPath();
    ctx.arc(0, -1, 62, Math.PI * 1.12, Math.PI * 1.88);
    ctx.stroke();

    // Inner recessed glass display well
    ctx.fillStyle = '#1e2c3d';
    ctx.strokeStyle = INK;
    ctx.lineWidth = 3.2;
    ctx.beginPath();
    ctx.arc(0, 0, 48, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Hazard-striped button collar
    ctx.fillStyle = '#eab308';
    ctx.beginPath();
    ctx.arc(0, 0, 30, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = INK;
    ctx.lineWidth = 2.8;
    ctx.stroke();
    ctx.fillStyle = INK;
    for (let i = 0; i < 6; i++) {
      ctx.save();
      ctx.rotate((i * Math.PI) / 3);
      ctx.fillRect(21, -3.5, 8, 7);
      ctx.restore();
    }

    // Center glossy red emergency button
    ctx.fillStyle = canCall ? '#dc2626' : '#64748b';
    ctx.strokeStyle = INK;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(0, 0, 21, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Glass dome glint
    ctx.fillStyle = 'rgba(255, 255, 255, 0.42)';
    ctx.beginPath();
    ctx.ellipse(-6, -7, 8, 4.2, -0.5, 0, Math.PI * 2);
    ctx.fill();

    if (canCall) {
      ctx.strokeStyle = `rgba(252, 165, 165, ${(0.45 + pulse * 0.5).toFixed(2)})`;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(0, 0, 33 + pulse * 4, 0, Math.PI * 2);
      ctx.stroke();
    }

    ctx.fillStyle = '#ffffff';
    ctx.font = '900 10px ui-rounded, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('CALL', 0, 1);
    ctx.restore();
  }

  private drawProp(
    ctx: CanvasRenderingContext2D,
    p: PropDef,
    t: number,
    local: Player | undefined,
    allPlayers: readonly Player[] = []
  ): void {
    if (p.kind === 'roundTable') return;
    ctx.save();
    ctx.translate(p.x, p.y);

    if (p.kind === 'pod') {
      const cx = p.w / 2;
      const cy = p.h / 2;
      const scanActive =
        allPlayers.length > 0
          ? allPlayers.some((pl) => pl.alive && pl.visualTaskTimer > 0 && Math.hypot(pl.x - (p.x + cx), pl.y - (p.y + cy)) < 110)
          : Boolean(local && local.visualTaskTimer > 0 && Math.hypot(local.x - (p.x + cx), local.y - (p.y + cy)) < 110);
      ctx.fillStyle = '#25323e';
      ctx.strokeStyle = INK;
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.arc(cx, cy, p.w * 0.45, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.strokeStyle = scanActive ? '#22c55e' : '#38bdf8';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(cx, cy, p.w * 0.37, 0, Math.PI * 2);
      ctx.stroke();

      ctx.strokeStyle = scanActive ? 'rgba(34, 197, 94, 0.9)' : 'rgba(56, 189, 248, 0.4)';
      ctx.lineWidth = scanActive ? 4 : 2.2;
      const ringR = p.w * (0.14 + ((t * (scanActive ? 2.1 : 0.7)) % 1) * 0.23);
      ctx.beginPath();
      ctx.arc(cx, cy, ringR, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
      return;
    }

    if (p.kind === 'holoGlobe') {
      const cx = p.w / 2;
      const cy = p.h / 2;
      ctx.fillStyle = 'rgba(8, 12, 18, 0.4)';
      ctx.beginPath();
      ctx.ellipse(cx + 2, cy + 12, p.w * 0.5, p.h * 0.38, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#273545';
      ctx.strokeStyle = INK;
      ctx.lineWidth = 3.5;
      ctx.beginPath();
      ctx.arc(cx, cy, p.w / 2, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.strokeStyle = '#2dd4bf';
      ctx.lineWidth = 2;
      const rx = Math.abs(Math.cos(t * 1.1)) * (p.w * 0.34) + 3;
      ctx.beginPath();
      ctx.ellipse(cx, cy, rx, p.h * 0.34, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.ellipse(cx, cy, p.w * 0.34, p.h * 0.14, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
      return;
    }

    if (p.kind === 'conveyor') {
      ctx.fillStyle = 'rgba(8, 12, 18, 0.4)';
      this.roundRect(ctx, 4, 8, p.w, p.h, 8);
      ctx.fill();
      ctx.fillStyle = '#3b4a59';
      ctx.strokeStyle = INK;
      ctx.lineWidth = 3.5;
      this.roundRect(ctx, 0, 0, p.w, p.h, 8);
      ctx.fill();
      ctx.stroke();

      ctx.save();
      this.roundRect(ctx, 6, 8, p.w - 12, p.h - 16, 4);
      ctx.clip();
      ctx.fillStyle = '#262f38';
      ctx.fillRect(6, 8, p.w - 12, p.h - 16);
      ctx.fillStyle = '#475569';
      const offset = (t * 44) % 28;
      for (let bx = -28 + offset; bx < p.w; bx += 28) {
        ctx.fillRect(bx, 8, 9, p.h - 16);
      }
      // Inked crate traveling on belt
      const boxX = ((t * 44) % (p.w + 40)) - 20;
      ctx.fillStyle = '#d97706';
      ctx.strokeStyle = INK;
      ctx.lineWidth = 2.6;
      this.roundRect(ctx, boxX, 13, 30, 30, 4);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#92400e';
      ctx.fillRect(boxX + 3, 28, 24, 12);
      ctx.restore();
      ctx.restore();
      return;
    }

    if (p.kind === 'reactorCore') {
      const cx = p.w / 2;
      const cy = p.h / 2;
      const glow = 0.65 + 0.35 * Math.sin(t * 3.8);
      ctx.fillStyle = 'rgba(8, 12, 18, 0.48)';
      ctx.beginPath();
      ctx.arc(cx + 3, cy + 10, p.w / 2, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#2a3342';
      ctx.strokeStyle = INK;
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.arc(cx, cy, p.w / 2, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(t * 1.4);
      ctx.strokeStyle = '#22d3ee';
      ctx.lineWidth = 4.5;
      ctx.beginPath();
      ctx.arc(0, 0, p.w * 0.41, 0, Math.PI * 0.6);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, 0, p.w * 0.41, Math.PI, Math.PI * 1.6);
      ctx.stroke();
      ctx.restore();

      const cg = ctx.createRadialGradient(cx, cy, 8, cx, cy, p.w * 0.38);
      cg.addColorStop(0, `rgba(165, 243, 252, ${(0.95 * glow).toFixed(2)})`);
      cg.addColorStop(0.55, 'rgba(6, 182, 212, 0.48)');
      cg.addColorStop(1, 'rgba(14, 116, 144, 0.08)');
      ctx.fillStyle = cg;
      ctx.beginPath();
      ctx.arc(cx, cy, p.w * 0.38, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      return;
    }

    // Contact shadow for standard 3/4 props
    ctx.fillStyle = 'rgba(8, 12, 18, 0.38)';
    this.roundRect(ctx, 4, 9, p.w, p.h, 8);
    ctx.fill();

    if (p.kind === 'crate') {
      // Iconic 3/4 olive-steel cargo crate with top lid & darker front face
      const lidH = Math.round(p.h * 0.48);
      ctx.fillStyle = '#384c3e'; // front vertical face
      ctx.strokeStyle = INK;
      ctx.lineWidth = 3.5;
      this.roundRect(ctx, 0, 0, p.w, p.h, 6);
      ctx.fill();
      ctx.stroke();

      // Lighter top lid face
      ctx.fillStyle = '#4e6956';
      this.roundRect(ctx, 0, 0, p.w, lidH, 6);
      ctx.fill();
      ctx.stroke();

      // Recessed inner stencil panel & rivets on front
      ctx.strokeStyle = 'rgba(10, 14, 20, 0.5)';
      ctx.lineWidth = 2.4;
      ctx.strokeRect(10, lidH + 7, p.w - 20, p.h - lidH - 14);
      ctx.fillStyle = p.accent ?? '#eab308';
      ctx.fillRect(10, 8, 14, 6);
      ctx.fillStyle = '#7da188';
      ctx.fillRect(6, 3, p.w - 12, 3);
      ctx.fillStyle = '#1f2b22';
      ctx.fillRect(8, lidH - 9, 4, 4);
      ctx.fillRect(p.w - 12, lidH - 9, 4, 4);
    } else if (p.kind === 'console' || p.kind === 'terminal') {
      const topH = Math.round(p.h * 0.62);
      // Lower cabinet front
      ctx.fillStyle = '#2d3b49';
      ctx.strokeStyle = INK;
      ctx.lineWidth = 3.5;
      this.roundRect(ctx, 0, 0, p.w, p.h, 8);
      ctx.fill();
      ctx.stroke();

      // Louver vents on lower cabinet
      ctx.fillStyle = '#1b242d';
      for (let ly = topH + 5; ly < p.h - 6; ly += 5) {
        ctx.fillRect(12, ly, Math.max(18, p.w - 48), 2.5);
      }

      // Slanted upper deck surface
      ctx.fillStyle = '#4c5f72';
      this.roundRect(ctx, 0, 0, p.w, topH, 8);
      ctx.fill();
      ctx.stroke();

      // Recessed monitor glass
      ctx.fillStyle = '#0c131d';
      this.roundRect(ctx, 10, 6, p.w - 20, Math.max(14, topH - 16), 5);
      ctx.fill();
      const accent = p.accent ?? '#38bdf8';
      ctx.strokeStyle = accent;
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      const wy = 6 + (topH - 16) * 0.5;
      for (let wx = 15; wx < p.w - 15; wx += 7) {
        const yy = wy + Math.sin(t * 5 + wx * 0.22) * 3.8;
        if (wx === 15) ctx.moveTo(wx, yy);
        else ctx.lineTo(wx, yy);
      }
      ctx.stroke();

      // Crisp physical LEDs
      ctx.fillStyle = Math.sin(t * 4 + p.x) > 0 ? '#22c55e' : '#14532d';
      ctx.beginPath();
      ctx.arc(p.w - 24, p.h - 10, 3.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = Math.sin(t * 6 + p.y) > 0.2 ? '#f59e0b' : '#78350f';
      ctx.beginPath();
      ctx.arc(p.w - 13, p.h - 10, 3.2, 0, Math.PI * 2);
      ctx.fill();
    } else if (p.kind === 'planter') {
      // Sturdy 3/4 ceramic planter pot
      ctx.fillStyle = '#5f6f7d';
      ctx.strokeStyle = INK;
      ctx.lineWidth = 3.2;
      this.roundRect(ctx, 0, 6, p.w, p.h - 6, 8);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#7e8f9e';
      this.roundRect(ctx, 0, 0, p.w, p.h - 14, 7);
      ctx.fill();
      ctx.stroke();
      // Rich dark soil bed
      ctx.fillStyle = '#3b261a';
      this.roundRect(ctx, 6, 5, p.w - 12, p.h - 24, 5);
      ctx.fill();
      // Hand-shaped inked botanical leaves with veins
      const drawLeaf = (lx: number, ly: number, ang: number, scale: number, col: string) => {
        ctx.save();
        ctx.translate(lx, ly);
        ctx.rotate(ang);
        ctx.scale(scale, scale);
        ctx.fillStyle = col;
        ctx.strokeStyle = INK;
        ctx.lineWidth = 2.4;
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.bezierCurveTo(-12, -8, -10, -24, 0, -28);
        ctx.bezierCurveTo(10, -24, 12, -8, 0, 0);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.28)';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(0, -3);
        ctx.lineTo(0, -21);
        ctx.stroke();
        ctx.restore();
      };
      drawLeaf(p.w * 0.34, p.h * 0.52, -0.75, 0.85, '#15803d');
      drawLeaf(p.w * 0.66, p.h * 0.5, 0.78, 0.88, '#16a34a');
      drawLeaf(p.w * 0.48, p.h * 0.48, -0.15, 0.96, '#22c55e');
      drawLeaf(p.w * 0.58, p.h * 0.44, 0.32, 0.72, '#4ade80');
    } else if (p.kind === 'bed') {
      // Clinical 3/4 hospital cot
      ctx.fillStyle = '#64748b';
      ctx.strokeStyle = INK;
      ctx.lineWidth = 3.2;
      this.roundRect(ctx, 0, 4, p.w, p.h - 4, 8);
      ctx.fill();
      ctx.stroke();
      // White mattress top
      ctx.fillStyle = '#f1f5f9';
      this.roundRect(ctx, 3, 0, p.w - 6, p.h - 10, 7);
      ctx.fill();
      ctx.stroke();
      // Pillow
      ctx.fillStyle = '#ffffff';
      this.roundRect(ctx, 8, 6, 26, p.h - 22, 6);
      ctx.fill();
      ctx.stroke();
      // Folded teal blanket
      ctx.fillStyle = p.accent ?? '#14b8a6';
      this.roundRect(ctx, 38, 1, p.w - 42, p.h - 12, 6);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#99f6e4';
      ctx.fillRect(40, 3, 10, p.h - 16);
    } else if (p.kind === 'tank') {
      // Cylindrical 3/4 bio-containment pod
      ctx.fillStyle = '#334155';
      ctx.strokeStyle = INK;
      ctx.lineWidth = 3.5;
      this.roundRect(ctx, 4, 0, p.w - 8, p.h, 12);
      ctx.fill();
      ctx.stroke();

      // Glass tube interior
      ctx.fillStyle = '#0f1f2b';
      this.roundRect(ctx, 11, 14, p.w - 22, p.h - 28, 10);
      ctx.fill();
      ctx.fillStyle = p.accent ?? '#10b981';
      ctx.globalAlpha = 0.78;
      this.roundRect(ctx, 14, 18, p.w - 28, p.h - 36, 8);
      ctx.fill();
      ctx.globalAlpha = 1;

      // Floating bubbles
      ctx.fillStyle = 'rgba(255, 255, 255, 0.75)';
      for (let b = 0; b < 4; b++) {
        const by = p.h - 22 - ((t * 28 + b * 18) % (p.h - 46));
        ctx.beginPath();
        ctx.arc(22 + b * 10, by, 2.5 + (b % 2), 0, Math.PI * 2);
        ctx.fill();
      }
      // Crisp vertical glass specular stripe
      ctx.fillStyle = 'rgba(255, 255, 255, 0.32)';
      ctx.fillRect(19, 20, 6, p.h - 40);

      // Top & bottom bolted steel caps
      ctx.fillStyle = '#5c6c7c';
      ctx.strokeStyle = INK;
      ctx.lineWidth = 3;
      this.roundRect(ctx, 6, 2, p.w - 12, 14, 5);
      ctx.fill();
      ctx.stroke();
      this.roundRect(ctx, 6, p.h - 16, p.w - 12, 14, 5);
      ctx.fill();
      ctx.stroke();
    } else if (p.kind === 'shelf') {
      // Heavy 3/4 supply rack
      ctx.fillStyle = '#334152';
      ctx.strokeStyle = INK;
      ctx.lineWidth = 3.2;
      this.roundRect(ctx, 0, 0, p.w, p.h, 6);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#4e6073';
      ctx.fillRect(2, 2, p.w - 4, 14);
      for (let i = 0; i < 4; i++) {
        ctx.fillStyle = i % 2 === 0 ? (p.accent ?? '#d97706') : '#38bdf8';
        ctx.strokeStyle = INK;
        ctx.lineWidth = 2.4;
        this.roundRect(ctx, 10 + i * ((p.w - 20) / 4), 10, 22, p.h - 20, 4);
        ctx.fill();
        ctx.stroke();
      }
    }

    ctx.restore();
  }

  private drawDownedBody(
    ctx: CanvasRenderingContext2D,
    body: DownedBody,
    highlight: boolean,
    t: number,
    nowMs = t * 1000
  ): void {
    const suit = SUIT_PALETTES[body.suitIndex] ?? SUIT_PALETTES[0];
    const pulse = 0.5 + 0.5 * Math.sin(t * 7);
    ctx.save();
    ctx.translate(body.x, body.y);

    if (body.noisemakerUntil && nowMs < body.noisemakerUntil) {
      const ringA = (t * 1.9) % 1;
      const ringB = (t * 1.9 + 0.5) % 1;
      ctx.strokeStyle = `rgba(239, 68, 68, ${(1 - ringA) * 0.85})`;
      ctx.lineWidth = 3.5;
      ctx.beginPath();
      ctx.arc(0, 0, 24 + ringA * 44, 0, Math.PI * 2);
      ctx.stroke();
      ctx.strokeStyle = `rgba(245, 158, 11, ${(1 - ringB) * 0.78})`;
      ctx.lineWidth = 2.8;
      ctx.beginPath();
      ctx.arc(0, 0, 24 + ringB * 44, 0, Math.PI * 2);
      ctx.stroke();
    }

    if (highlight) {
      ctx.strokeStyle = '#ef4444';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.arc(0, 0, 34 + pulse * 6, 0, Math.PI * 2);
      ctx.stroke();
    }

    ctx.fillStyle = 'rgba(8, 12, 18, 0.45)';
    ctx.beginPath();
    ctx.ellipse(0, 10, 26, 12, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.rotate(-0.65);
    ctx.fillStyle = suit.shade;
    this.roundRect(ctx, -20, -14, 40, 28, 12);
    ctx.fill();
    ctx.fillStyle = suit.body;
    ctx.strokeStyle = INK;
    ctx.lineWidth = 3.2;
    this.roundRect(ctx, -19, -15, 34, 24, 11);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#e2e8f0';
    this.roundRect(ctx, -2, -10, 15, 11, 5);
    ctx.fill();
    ctx.stroke();

    ctx.rotate(0.65);
    ctx.fillStyle = body.scanned ? '#38bdf8' : `rgba(245, 158, 11, ${(0.6 + pulse * 0.4).toFixed(2)})`;
    ctx.beginPath();
    ctx.arc(0, -24, 6, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  private drawCharacter(
    ctx: CanvasRenderingContext2D,
    p: Player,
    isEliminateTarget: boolean,
    local: Player | undefined,
    showColorblindLabels: boolean,
    t: number,
    disguiseTarget?: Player,
    includeNameplate = true
  ): void {
    const visualPlayer = disguiseTarget ?? p.disguiseLook ?? p;
    const moving = Math.hypot(p.vx, p.vy) > 12;
    const ghost = !p.alive;
    const lungeOffset = p.lungeTimer > 0 ? Math.sin((p.lungeTimer / 0.24) * Math.PI) * 18 : 0;

    ctx.save();
    ctx.translate(p.x + p.lungeDirX * lungeOffset, p.y + p.lungeDirY * lungeOffset);
    if (ghost) {
      ctx.globalAlpha = 0.5 + 0.08 * Math.sin(t * 4 + p.breathPhase);
      ctx.translate(0, Math.sin(t * 3.5 + p.breathPhase) * 5 - 4);
    }
    if (p.inVentId && p.id === local?.id) ctx.globalAlpha = 0.5;

    if (p.visualTaskTimer > 0 && !disguiseTarget && !p.disguiseLook) {
      ctx.strokeStyle = '#22c55e';
      ctx.lineWidth = 3.5;
      ctx.beginPath();
      ctx.arc(0, 0, 32 + Math.sin(t * 10) * 5, 0, Math.PI * 2);
      ctx.stroke();
    }

    if (isEliminateTarget) {
      ctx.strokeStyle = '#ef4444';
      ctx.lineWidth = 3.8;
      ctx.beginPath();
      ctx.arc(0, 0, 32, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Crisp grounded elliptical contact shadow
    ctx.fillStyle = ghost ? 'rgba(56, 189, 248, 0.2)' : 'rgba(8, 12, 18, 0.42)';
    ctx.beginPath();
    ctx.ellipse(-p.vx * 0.01, 21, ghost ? 15 : 20, 8.2, 0, 0, Math.PI * 2);
    ctx.fill();

    if (!moving && !ghost) {
      const breath = Math.sin(p.breathPhase) * 0.032;
      ctx.scale(1 - breath * 0.6, 1 + breath);
    } else if (moving && !ghost) {
      const lean = Math.max(-0.09, Math.min(0.09, p.vx / 2400));
      ctx.rotate(lean);
    }

    this.drawSuitVector(
      ctx,
      visualPlayer.suitIndex,
      0,
      0,
      p.facingX >= 0 ? 1 : -1,
      moving && !ghost ? p.walkPhase : 0,
      ghost,
      visualPlayer.visorTint,
      visualPlayer.hat
    );

    if (includeNameplate) {
      this.drawCharacterNameplate(ctx, p, local, showColorblindLabels, disguiseTarget, true);
    }
    ctx.restore();
  }

  private drawCharacterNameplate(
    ctx: CanvasRenderingContext2D,
    p: Player,
    local: Player | undefined,
    showColorblindLabels: boolean,
    disguiseTarget?: Player,
    alreadyTranslated = false
  ): void {
    const visualPlayer = disguiseTarget ?? p.disguiseLook ?? p;
    const suit = SUIT_PALETTES[visualPlayer.suitIndex] ?? SUIT_PALETTES[0];
    const ghost = !p.alive;
    const lungeOffset = p.lungeTimer > 0 ? Math.sin((p.lungeTimer / 0.24) * Math.PI) * 18 : 0;

    ctx.save();
    if (!alreadyTranslated) {
      ctx.translate(p.x + p.lungeDirX * lungeOffset, p.y + p.lungeDirY * lungeOffset);
      if (ghost) ctx.translate(0, -4);
    }
    const isAllyImp = local?.role === 'IMPOSTOR' && p.role === 'IMPOSTOR' && !p.isLocal && !disguiseTarget && !p.disguiseLook;
    ctx.globalAlpha = ghost ? 0.85 : 1;
    ctx.font = '900 13.5px ui-rounded, system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const label = showColorblindLabels ? `${visualPlayer.name} [${suit.name}]` : visualPlayer.name;
    const textColor = isAllyImp ? '#ff4d4d' : '#ffffff';
    const nameY = visualPlayer.hat === 'none' ? -45 : -51;

    if (visualPlayer.badgeStyle === 'solid' || visualPlayer.badgeStyle === 'glow') {
      const tw = ctx.measureText(label).width + 14;
      ctx.fillStyle = visualPlayer.badgeStyle === 'glow' ? '#0f766e' : '#0f172a';
      ctx.strokeStyle = visualPlayer.badgeStyle === 'glow' ? '#fde047' : INK;
      ctx.lineWidth = 2.6;
      this.roundRect(ctx, -tw / 2, nameY - 10, tw, 20, 6);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = textColor;
      ctx.fillText(label, 0, nameY);
    } else {
      ctx.lineJoin = 'round';
      ctx.miterLimit = 2;
      ctx.lineWidth = 4.8;
      ctx.strokeStyle = INK;
      ctx.strokeText(label, 0, nameY);
      ctx.fillStyle = textColor;
      ctx.fillText(label, 0, nameY);
    }
    ctx.restore();
  }

  private drawSuitVector(
    ctx: CanvasRenderingContext2D,
    suitIndex: number,
    x: number,
    y: number,
    dir: number,
    walkPhase: number,
    floating: boolean,
    visorTint: keyof typeof VISOR_TINTS,
    hat?: 'auto' | 'none' | SuitAccessory
  ): void {
    const suit = SUIT_PALETTES[suitIndex] ?? SUIT_PALETTES[0];
    const tint = VISOR_TINTS[visorTint] ?? VISOR_TINTS.sky;
    const isMoving = walkPhase !== 0;
    const bob = floating ? 0 : Math.abs(Math.sin(walkPhase)) * 4.2;
    const legSwing = floating ? 0 : Math.sin(walkPhase) * 7.5;
    const armSwing = floating ? 0.15 : -Math.sin(walkPhase) * 5;

    ctx.save();
    ctx.translate(x, y - bob);
    ctx.scale(dir, 1);

    // 1. Backpack with thick comic ink outline & hard cel shadow
    ctx.fillStyle = suit.shade;
    ctx.strokeStyle = INK;
    ctx.lineWidth = 3.5;
    this.roundRect(ctx, -26, -13, 15, 28, 6);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = suit.body;
    this.roundRect(ctx, -24, -11, 10, 14, 4);
    ctx.fill();
    ctx.fillStyle = isMoving ? '#4ade80' : '#38bdf8';
    ctx.fillRect(-20, 6, 4, 4);

    // 2. Rounded Chunky Striding Boots
    if (!floating) {
      ctx.fillStyle = suit.shade;
      ctx.strokeStyle = INK;
      ctx.lineWidth = 3.5;
      this.roundRect(ctx, -13 - legSwing * 0.48, 8, 12, 15, 6);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = suit.body;
      this.roundRect(ctx, 1 + legSwing * 0.48, 8, 12, 15, 6);
      ctx.fill();
      ctx.stroke();
    }

    // 3. Hard Two-Tone Cel-Shaded Suit Body
    this.traceSuitSilhouette(ctx, floating);
    ctx.fillStyle = suit.shade;
    ctx.fill();

    ctx.save();
    ctx.clip();
    // Sharp upper-right lit volume (classic comic cel shading!)
    ctx.fillStyle = suit.body;
    ctx.beginPath();
    ctx.ellipse(4, -5, 19, 23, -0.08, 0, Math.PI * 2);
    ctx.fill();

    // Soft bright top crown sheen
    ctx.fillStyle = suit.highlight;
    ctx.globalAlpha = 0.55;
    ctx.beginPath();
    ctx.ellipse(-3, -18, 9, 4.2, -0.22, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;

    if (!floating) {
      ctx.fillStyle = '#1e293b';
      ctx.fillRect(-18, 8, 36, 5.5);
      ctx.fillStyle = '#e2e8f0';
      ctx.fillRect(0, 7.5, 8, 6.5);
      ctx.strokeStyle = INK;
      ctx.lineWidth = 1.8;
      ctx.strokeRect(0, 7.5, 8, 6.5);
    }
    ctx.restore();

    // Bold crisp outer ink outline
    this.traceSuitSilhouette(ctx, floating);
    ctx.strokeStyle = INK;
    ctx.lineWidth = 3.6;
    ctx.stroke();

    // 4. Curved Bubble Helmet Visor with crisp dual glints
    ctx.fillStyle = INK;
    this.roundRect(ctx, -3, -15.5, 25, 16, 8);
    ctx.fill();
    ctx.fillStyle = tint.deep;
    this.roundRect(ctx, 0, -12.5, 19, 10, 5);
    ctx.fill();
    ctx.fillStyle = tint.mid;
    this.roundRect(ctx, 0, -12.5, 15, 7.2, 4);
    ctx.fill();
    ctx.fillStyle = 'rgba(255, 255, 255, 0.9)';
    this.roundRect(ctx, 2.5, -10.6, 8.5, 3, 1.5);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(14, -8.5, 1.6, 0, Math.PI * 2);
    ctx.fill();

    // 5. Colorblind mission patch emblem
    this.drawEmblem(ctx, suit.emblem, -5, 3, suit.id === 'chalk' ? '#0f172a' : '#ffffff');

    // 6. Subtle animated side hand
    if (!floating) {
      ctx.fillStyle = suit.body;
      ctx.strokeStyle = INK;
      ctx.lineWidth = 2.8;
      ctx.beginPath();
      ctx.arc(-11 + armSwing * 0.4, 7, 4.6, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    // 7. Snug inked hat
    if (hat !== 'none') {
      const chosenAcc = !hat || hat === 'auto' ? suit.accessory : hat;
      this.drawAccessory(ctx, chosenAcc, suit.highlight);
    }
    ctx.restore();
  }

  private traceSuitSilhouette(ctx: CanvasRenderingContext2D, floating: boolean): void {
    ctx.beginPath();
    if (floating) {
      ctx.moveTo(-17, -4);
      ctx.bezierCurveTo(-17, -27, 17, -27, 17, -4);
      ctx.lineTo(17, 13);
      ctx.quadraticCurveTo(12, 20, 6, 13);
      ctx.quadraticCurveTo(0, 21, -6, 13);
      ctx.quadraticCurveTo(-12, 20, -17, 13);
      ctx.closePath();
    } else {
      ctx.moveTo(-17, -4);
      ctx.bezierCurveTo(-17, -27, 17, -27, 17, -4);
      ctx.lineTo(17, 9);
      ctx.quadraticCurveTo(17, 16, 10, 16);
      ctx.lineTo(-10, 16);
      ctx.quadraticCurveTo(-17, 16, -17, 9);
      ctx.closePath();
    }
  }

  private drawEmblem(ctx: CanvasRenderingContext2D, emblem: SuitEmblem, cx: number, cy: number, color: string): void {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.globalAlpha = 0.85;
    ctx.fillStyle = color;
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.6;
    switch (emblem) {
      case 'triangle':
        ctx.beginPath(); ctx.moveTo(0, -4); ctx.lineTo(4, 3.5); ctx.lineTo(-4, 3.5); ctx.closePath(); ctx.fill(); break;
      case 'diamond':
        ctx.beginPath(); ctx.moveTo(0, -4.5); ctx.lineTo(4, 0); ctx.lineTo(0, 4.5); ctx.lineTo(-4, 0); ctx.closePath(); ctx.fill(); break;
      case 'circle':
        ctx.beginPath(); ctx.arc(0, 0, 3.6, 0, Math.PI * 2); ctx.fill(); break;
      case 'square':
        ctx.fillRect(-3.4, -3.4, 6.8, 6.8); break;
      case 'star':
        ctx.beginPath();
        for (let i = 0; i < 5; i++) {
          const a = (i * 4 * Math.PI) / 5 - Math.PI / 2;
          if (i === 0) ctx.moveTo(Math.cos(a) * 4.4, Math.sin(a) * 4.4);
          else ctx.lineTo(Math.cos(a) * 4.4, Math.sin(a) * 4.4);
        }
        ctx.closePath(); ctx.fill(); break;
      case 'hexagon':
        ctx.beginPath();
        for (let i = 0; i < 6; i++) {
          const a = (i * Math.PI) / 3;
          if (i === 0) ctx.moveTo(Math.cos(a) * 4, Math.sin(a) * 4);
          else ctx.lineTo(Math.cos(a) * 4, Math.sin(a) * 4);
        }
        ctx.closePath(); ctx.fill(); break;
      case 'cross':
        ctx.fillRect(-1.5, -4, 3, 8); ctx.fillRect(-4, -1.5, 8, 3); break;
      case 'ring':
        ctx.beginPath(); ctx.arc(0, 0, 3.3, 0, Math.PI * 2); ctx.stroke(); break;
      case 'chevron':
        ctx.beginPath(); ctx.moveTo(-3.5, 2); ctx.lineTo(0, -2.5); ctx.lineTo(3.5, 2); ctx.stroke(); break;
      case 'bars':
        ctx.fillRect(-3.5, -2.8, 7, 1.8); ctx.fillRect(-3.5, 1.2, 7, 1.8); break;
    }
    ctx.restore();
  }

  private drawAccessory(ctx: CanvasRenderingContext2D, acc: SuitAccessory, accent: string): void {
    ctx.save();
    ctx.strokeStyle = INK;
    ctx.lineWidth = 2.6;
    switch (acc) {
      case 'antenna':
        ctx.beginPath(); ctx.moveTo(-2, -23); ctx.lineTo(-2, -32); ctx.stroke();
        ctx.fillStyle = '#fde047'; ctx.beginPath(); ctx.arc(-2, -33, 3.8, 0, Math.PI * 2); ctx.fill(); ctx.stroke(); break;
      case 'crown':
        ctx.fillStyle = '#facc15';
        ctx.beginPath(); ctx.moveTo(-9, -20); ctx.lineTo(-10, -30); ctx.lineTo(-4, -25); ctx.lineTo(0, -32);
        ctx.lineTo(4, -25); ctx.lineTo(10, -30); ctx.lineTo(9, -20); ctx.closePath(); ctx.fill(); ctx.stroke(); break;
      case 'sprout':
        ctx.strokeStyle = '#15803d'; ctx.lineWidth = 2.6;
        ctx.beginPath(); ctx.moveTo(0, -23); ctx.lineTo(0, -30); ctx.stroke();
        ctx.fillStyle = '#4ade80'; ctx.strokeStyle = INK; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.ellipse(-5, -31, 5.2, 2.8, -0.4, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
        ctx.beginPath(); ctx.ellipse(5, -31, 5.2, 2.8, 0.4, 0, Math.PI * 2); ctx.fill(); ctx.stroke(); break;
      case 'halo':
        ctx.strokeStyle = '#fde047'; ctx.lineWidth = 3;
        ctx.beginPath(); ctx.ellipse(0, -30, 10, 3.2, 0, 0, Math.PI * 2); ctx.stroke(); break;
      case 'cap':
        ctx.fillStyle = '#f8fafc'; ctx.beginPath(); ctx.arc(0, -19, 12.5, Math.PI, 0); ctx.fill(); ctx.stroke();
        ctx.fillRect(2, -21, 14, 4.5); ctx.strokeRect(2, -21, 14, 4.5); break;
      case 'goggles':
        ctx.fillStyle = '#334155'; this.roundRect(ctx, -12, -25, 24, 6.5, 3); ctx.fill(); ctx.stroke();
        ctx.fillStyle = '#38bdf8'; ctx.beginPath(); ctx.arc(-5, -22, 4, 0, Math.PI * 2); ctx.arc(5, -22, 4, 0, Math.PI * 2); ctx.fill(); break;
      case 'headset':
        ctx.strokeStyle = '#1e293b'; ctx.lineWidth = 3.2;
        ctx.beginPath(); ctx.arc(0, -10, 17, Math.PI * 1.15, Math.PI * 1.85); ctx.stroke();
        ctx.fillStyle = '#14b8a6'; ctx.strokeStyle = INK; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(-16, -6, 4.5, 0, Math.PI * 2); ctx.fill(); ctx.stroke(); break;
      case 'band':
        ctx.fillStyle = accent; ctx.fillRect(-15, -20, 30, 5.5); ctx.strokeRect(-15, -20, 30, 5.5); break;
      case 'crest':
        ctx.fillStyle = '#38bdf8'; ctx.beginPath(); ctx.moveTo(-5, -22); ctx.lineTo(0, -33); ctx.lineTo(6, -22); ctx.closePath(); ctx.fill(); ctx.stroke(); break;
      case 'beanie':
        ctx.fillStyle = '#1e293b'; ctx.beginPath(); ctx.arc(0, -19, 13.5, Math.PI, 0); ctx.fill(); ctx.stroke();
        ctx.fillStyle = accent; ctx.beginPath(); ctx.arc(0, -33, 3.8, 0, Math.PI * 2); ctx.fill(); ctx.stroke(); break;
    }
    ctx.restore();
  }

  private drawParticles(
    ctx: CanvasRenderingContext2D,
    engine: GameEngine,
    isVisible?: (x: number, y: number, pad?: number) => boolean
  ): void {
    for (let i = 0; i < engine.effects.particles.length; i++) {
      const p = engine.effects.particles[i];
      if (!p.active) continue;
      if (isVisible && !isVisible(p.x, p.y, 24)) continue;
      const ratio = Math.max(0, p.life / p.maxLife);
      ctx.save();
      ctx.globalAlpha = p.kind === 'steam' || p.kind === 'ghost' ? ratio * 0.65 : ratio;
      if (p.kind === 'ring' || p.kind === 'shockwave') {
        const expand = p.kind === 'shockwave' ? 68 : 36;
        ctx.strokeStyle = p.color;
        ctx.lineWidth = (p.kind === 'shockwave' ? 6 : 3) * ratio;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size + (1 - ratio) * expand, 0, Math.PI * 2);
        ctx.stroke();
      } else {
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size * (p.kind === 'steam' ? 1.4 - ratio * 0.4 : ratio), 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    for (let i = 0; i < engine.effects.callouts.length; i++) {
      const c = engine.effects.callouts[i];
      if (!c.active) continue;
      if (isVisible && !isVisible(c.x, c.y, 24)) continue;
      const ratio = Math.max(0, c.life / c.maxLife);
      ctx.save();
      ctx.globalAlpha = ratio;
      ctx.font = '900 13px ui-rounded, system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.lineJoin = 'round';
      ctx.strokeStyle = INK;
      ctx.lineWidth = 4;
      ctx.strokeText(c.text, c.x, c.y - 16);
      ctx.fillStyle = c.color;
      ctx.fillText(c.text, c.x, c.y - 16);
      ctx.restore();
    }
  }

  /**
   * Draws razor-sharp architectural shadow wedges punched cleanly via vertex-targeted visibility polygon.
   */
  private drawFogOfWar(
    px: number,
    py: number,
    radius: number,
    zoom: number,
    lightsOut: boolean,
    doors?: GameEngine['doors'],
    shakeX = 0,
    shakeY = 0
  ): void {
    const sCtx = this.shadowCtx;
    const w = this.width;
    const h = this.height;

    sCtx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    sCtx.globalCompositeOperation = 'source-over';
    sCtx.clearRect(0, 0, w, h);
    sCtx.fillStyle = lightsOut ? 'rgba(3, 5, 10, 0.94)' : 'rgba(6, 9, 14, 0.72)';
    sCtx.fillRect(0, 0, w, h);

    const poly = computeVisibilityPolygon(px, py, radius, doors);
    sCtx.save();
    sCtx.translate(w / 2 + shakeX, h / 2 + shakeY);
    sCtx.scale(zoom, zoom);
    sCtx.translate(-this.camX, -this.camY);

    sCtx.globalCompositeOperation = 'destination-out';
    sCtx.beginPath();
    for (let i = 0; i < poly.count; i++) {
      if (i === 0) sCtx.moveTo(poly.xs[i], poly.ys[i]);
      else sCtx.lineTo(poly.xs[i], poly.ys[i]);
    }
    sCtx.closePath();

    // Hard clarity inside room/corridor, gentle feather ONLY at extreme outer vision radius
    const grad = sCtx.createRadialGradient(px, py, radius * 0.62, px, py, radius);
    grad.addColorStop(0, 'rgba(0,0,0,1)');
    grad.addColorStop(0.84, 'rgba(0,0,0,0.98)');
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    sCtx.fillStyle = grad;
    sCtx.fill();
    sCtx.restore();

    this.ctx.drawImage(this.shadowCanvas, 0, 0, this.width, this.height);
  }

  private drawEdgePointers(ctx: CanvasRenderingContext2D, engine: GameEngine, local: Player, zoom: number, t: number): void {
    let targetX: number | null = null;
    let targetY: number | null = null;
    let color = '#fde047';

    if (engine.sabotage?.id === 'reactor') {
      if (!engine.sabotage.fixedA) {
        targetX = engine.sabotage.fixX;
        targetY = engine.sabotage.fixY;
      } else if (!engine.sabotage.fixedB && engine.sabotage.fixBX !== undefined && engine.sabotage.fixBY !== undefined) {
        targetX = engine.sabotage.fixBX;
        targetY = engine.sabotage.fixBY;
      }
      color = '#ef4444';
    } else if (engine.noiseAlert && local.role === 'CREW') {
      targetX = engine.noiseAlert.x;
      targetY = engine.noiseAlert.y;
      color = '#ef4444';
    } else if (engine.sabotage) {
      if (!engine.sabotage.fixedA) {
        targetX = engine.sabotage.fixX;
        targetY = engine.sabotage.fixY;
      } else if (!engine.sabotage.fixedB && engine.sabotage.fixBX !== undefined && engine.sabotage.fixBY !== undefined) {
        targetX = engine.sabotage.fixBX;
        targetY = engine.sabotage.fixBY;
      }
      color = engine.sabotage.id === 'comms' ? '#38bdf8' : '#f59e0b';
    } else if (local.role === 'CREW') {
      let bestDist = Infinity;
      for (const tk of local.tasks) {
        if (tk.completed) continue;
        const st = TASK_STATIONS.find((s) => s.id === tk.stationId);
        if (!st) continue;
        const d = Math.hypot(st.x - local.x, st.y - local.y);
        if (d < bestDist) {
          bestDist = d;
          targetX = st.x;
          targetY = st.y;
        }
      }
      if (bestDist < 190) return;
    }

    if (targetX === null || targetY === null) return;
    const sx = (targetX - this.camX) * zoom + this.width / 2;
    const sy = (targetY - this.camY) * zoom + this.height / 2;
    if (sx > 48 && sx < this.width - 48 && sy > 48 && sy < this.height - 48) return;

    const ang = Math.atan2(targetY - this.camY, targetX - this.camX);
    const orbit = Math.min(this.width, this.height) * 0.25 + Math.sin(t * 5) * 4;
    const ax = this.width / 2 + Math.cos(ang) * orbit;
    const ay = this.height / 2 + Math.sin(ang) * orbit;

    ctx.save();
    ctx.translate(ax, ay);
    ctx.rotate(ang);
    ctx.fillStyle = color;
    ctx.strokeStyle = INK;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(13, 0);
    ctx.lineTo(-8, -8);
    ctx.lineTo(-4, 0);
    ctx.lineTo(-8, 8);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  private roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
    const rr = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rr, y);
    ctx.arcTo(x + w, y, x + w, y + h, rr);
    ctx.arcTo(x + w, y + h, x, y + h, rr);
    ctx.arcTo(x, y + h, x, y, rr);
    ctx.arcTo(x, y, x + w, y, rr);
    ctx.closePath();
  }

  getFloatingNameLabels(): readonly FloatingNameLabel[] {
    return this.floatingLabels;
  }

  getWorldScale(): { worldW: number; worldH: number; offset: number } {
    return { worldW: WORLD_W, worldH: WORLD_H, offset: this.worldOffset };
  }
}
