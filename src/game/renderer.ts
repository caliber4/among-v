import { drawCritter, drawHalfCritter } from './critters';
import {
  paintDeck, paintPassage, paintRoomNames, paintWayfinding, paintViewport,
  paintGlyph, paintInstrument, paintEngineBells, paintSpecimen,
} from './stationArt';
import {
  ActionAvailability,
  CameraDef,
  DownedBody,
  EjectionState,
  GamePhase,
  Player,
  PropDef,
  SUIT_PALETTES,
  ScreenMode,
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
  private readonly strides = new WeakMap<Player, { last: number; phase: number; weight: number }>();
  private readonly ghostSpawnAt = new WeakMap<Player, number>();
  private readonly reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private shadowCanvas: HTMLCanvasElement;
  private shadowCtx: CanvasRenderingContext2D;
  private mapCanvas: HTMLCanvasElement;
  private width = 1280;
  private height = 720;
  private dpr = 1;
  private lastRoom = 'atrium';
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
    followTarget?: Player,
    trackedTaskId: string | null = null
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
    const zoom = screen === 'LOBBY' ? Math.min(1.04, this.computeZoom()) : this.computeZoom();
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

    // Single fast blit of pre-baked walls, floors, cables, bulkheads and signage
    ctx.drawImage(this.mapCanvas, 0, 0);
    // Keep the approach direction stable while the camera crosses a passage.
    if (camTarget) this.lastRoom = getRoomAt(camTarget.x, camTarget.y)?.id ?? this.lastRoom;
    paintWayfinding(ctx, this.lastRoom);

    // Living players get their own fog; spectators following a living player see only that player's fog (spoiler-free)
    const spectatingLive = Boolean(
      screen === 'GAME' &&
      phase === 'PLAYING' &&
      local &&
      local.inMatch === false &&
      followTarget &&
      followTarget.alive
    );
    const fogOrigin =
      spectatingLive && followTarget
        ? followTarget
        : local && local.alive
          ? local
          : undefined;
    const useFog = screen === 'GAME' && phase === 'PLAYING' && Boolean(fogOrigin);
    const baseVision =
      engine.sabotage?.id === 'lights' && (spectatingLive || local?.role === 'CREW')
        ? 195 * engine.settings.visionMultiplier
        : 445 * engine.settings.visionMultiplier;
    const isVisible =
      useFog && fogOrigin
        ? (x: number, y: number, pad = 22): boolean => {
            const d = Math.hypot(x - fogOrigin.x, y - fogOrigin.y);
            return d <= baseVision + pad && hasLineOfSight(fogOrigin.x, fogOrigin.y, x, y, engine.doors);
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

    // Consoles (Security optional / Admin)
    this.drawConsoles(ctx, avail, t, Boolean(engine.settings.enableCameras));

    // Sabotage fix beacons (supports dual CORE locks A & B)
    if (engine.sabotage && local?.alive) {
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
    this.drawTaskStations(ctx, engine, local, avail, t, trackedTaskId);
    this.drawEmergencyTableDetail(ctx, engine, t);

    if (engine.settings.enableCameras) {
      this.drawCameras(ctx, t, engine.camWatchingCount > 0);
    }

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
      if (!p.alive && (spectatingLive || !(local && !local.alive))) continue;
      if (p.inVentId && p.id !== local?.id) continue;
      if (isVisible && fogOrigin && p.id !== fogOrigin.id && !isVisible(p.x, p.y, 20)) continue;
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


    this.drawTaskLabels(ctx, engine, avail, visiblePlayers);

    // Floating crisp player nameplates rendered cleanly above cameras & props
    // Players with a live Free4Talk ID emit screen-space coordinates for their official profile iframe
    for (let i = 0; i < visiblePlayers.length; i++) {
      const vp = visiblePlayers[i];
      const visualPlayer = vp.disguiseTarget ?? vp.p.disguiseLook ?? vp.p;
      if (visualPlayer.f4tId) {
        const lungeOffset = vp.p.lungeTimer > 0 ? Math.sin((vp.p.lungeTimer / 0.24) * Math.PI) * 18 : 0;
        const nameY = visualPlayer.hat === 'none' ? -49 : -54;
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
          this.floatingLabels.push({
            key: vp.p.id,
            f4tId: visualPlayer.f4tId,
            screenX: sx,
            screenY: sy,
            isAllyImp,
            ghost: !vp.p.alive,
            dc: !vp.p.connected,
          });
        }
        // Never fall back to drawing suit color text on canvas for a Free4Talk participant
        continue;
      }
      this.drawCharacterNameplate(ctx, vp.p, local, showColorblindLabels, vp.disguiseTarget);
    }

    // Gentle floating cabin dust motes
    this.drawDustMotes(ctx, t);

    // Pooled particles & callouts
    this.drawParticles(ctx, engine, isVisible);

    ctx.restore();

    // Razor-sharp vertex-raycast shadow wedges (bypassed for ghosts, applied to spectators watching live players)
    if (useFog && fogOrigin) {
      this.drawFogOfWar(
        fogOrigin.x,
        fogOrigin.y,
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
    if (screen === 'GAME' && phase === 'PLAYING' && local && !followTarget) {
      this.drawEdgePointers(ctx, engine, local, zoom, t, trackedTaskId, useFog);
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
      drawCritter(
        ctx,
        ej.ejectedSuitIndex,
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
    return Math.max(0.88, Math.min(1.25, minDim / 660));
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
    ctx.fillStyle = '#354453';
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        if (wallMask[r * cols + c]) {
          ctx.fillRect(c * WALL_GRID, r * WALL_GRID, WALL_GRID + 1, WALL_GRID + 1);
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

    // Paint through intersections before adding room-specific deck plates.
    for (const c of CORRIDORS) {
      paintPassage(ctx, c.x, c.y, c.w, c.h);
    }
    for (const rm of ROOMS) {
      paintDeck(ctx, rm);
    }

    // 3. Recessed door tracks
    for (const d of DOORS) {
      this.bakeDoorThreshold(ctx, d.x, d.y, d.w, d.h, d.vertical);
    }

    // 4. Utilities and edge props
    this.bakeFloorCables(ctx);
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

    // Continuous metal lip and a narrow contact shadow, interrupted at openings.
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        if (!isFloor(c, r)) continue;
        const x = c * WALL_GRID;
        const y = r * WALL_GRID;
        for (const side of [-1, 1]) {
          if (isFloor(c + side, r)) continue;
          ctx.save();
          ctx.translate(x + (side > 0 ? WALL_GRID : 0), y);
          ctx.scale(side, 1);
          ctx.fillStyle = '#15243b40';
          ctx.fillRect(-11, 0, 11, WALL_GRID);
          ctx.fillStyle = '#768696';
          ctx.fillRect(4, 0, 12, WALL_GRID);
          ctx.fillStyle = '#a8bac7';
          ctx.fillRect(5, 0, 3, WALL_GRID);
          if (r % 8 === 0) {
            ctx.fillStyle = '#18222e';
            ctx.fillRect(4, 0, 13, 3);
          }
          ctx.restore();
        }
        if (!isFloor(c, r+1)) {
          ctx.fillStyle = '#15243b40';
          ctx.fillRect(x, y, WALL_GRID, WALL_GRID);
          ctx.fillStyle = '#8296a5';
          ctx.fillRect(x, y + WALL_GRID + 4, WALL_GRID, 12);
          ctx.fillStyle = '#bfd3dd';
          ctx.fillRect(x, y + WALL_GRID + 5, WALL_GRID, 3);
        }
      }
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
    paintRoomNames(ctx);
    paintViewport(ctx, 1040, 382, 320);
    paintViewport(ctx, 1730, 62, 420);

    // Upper edge of the wall cap
    ctx.fillStyle = 'rgba(226, 232, 240, 0.14)';
    for (const sp of northSpans) {
      ctx.fillRect(sp.x1, sp.y - WALL_FACE_H - 8, sp.x2 - sp.x1, 4);
    }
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
    // Flush runners leave the route open. Only the moving shutters span it.
    ctx.translate(x + w / 2, y + h / 2);
    if (!vertical) ctx.rotate(Math.PI / 2);
    const span = vertical ? h : w;
    for (const side of [-1, 1]) {
      ctx.fillStyle = '#34445788';
      ctx.fillRect(side * 8 - 1, -span / 2, 2, span);
      const edge = side * (span / 2 - 7);
      ctx.fillStyle = INK;
      ctx.fillRect(-17, edge - 8, 34, 16);
      ctx.fillStyle = '#647584';
      ctx.fillRect(-14, edge - 5, 28, 10);
      ctx.fillStyle = '#c4efe9';
      ctx.fillRect(-9, edge - 2, 18, 4);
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

    // Cable runs stay against the equipment, leaving the middle aisle clear.
    drawCable([[270,1062],[270,1100],[290,1124]], '#ca5943', 6);
    drawCable([[300,1175],[300,1212]], '#567aca', 6);
    drawCable([[575,1265],[575,1306]], '#e3af45', 6);
    drawCable([[366,1146],[396,1146],[428,1114],[523,1114],[575,1166],[575,1265]], '#323746', 6);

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

    // Keep the west Cargo entrance clear.
    drawBarrel(2129, 1367, '#59758d', '#b91c1c');
    drawBarrel(2129, 1321, '#59758d', '#b91c1c');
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
      const depth = withFloaters ? 0 : s.r * 0.055;
      const sx = ((s.x + t * s.speed * 0.45 + 2 - this.camX * depth / this.width) % 1) * this.width;
      const sy = ((s.y + 2 - this.camY * depth / this.height) % 1) * this.height;
      const tw = 0.65 + 0.35 * Math.sin(t * 2 + s.phase);
      ctx.globalAlpha = s.alpha * tw;
      ctx.fillStyle = i % 7 === 0 ? '#bae6fd' : '#f1f5f9';
      ctx.beginPath();
      ctx.arc(sx, sy, s.r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    // Ringed cel-shaded exoplanet (matches crewmate bold-ink comic style)
    const px = withFloaters ? this.width * 0.77 : this.width * 0.84 - (this.camX - 1200) * 0.065;
    const py = withFloaters ? this.height * 0.36 : this.height * 0.23 - (this.camY - 720) * 0.065;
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
        drawCritter(ctx, f.suitIndex, 1, 0, false, 'sky', 'auto', this.reducedMotion.matches ? 0 : t);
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

      paintEngineBells(ctx, n.x, n.y);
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
        ctx.fillStyle = '#8f4146';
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

  private drawConsoles(ctx: CanvasRenderingContext2D, avail: ActionAvailability, t: number, showCameras = false): void {
    const pulse = 0.5 + 0.5 * Math.sin(t * 4);
    for (const c of CONSOLES) {
      if (c.kind === 'security' && !showCameras) continue;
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
      if (!mt) continue;
      const mountX = mt[0] + (cam.x - mt[0]) * 0.25;
      const mountY = mt[1] + (cam.y - mt[1]) * 0.25;
      {
        ctx.save();
        ctx.strokeStyle = INK;
        ctx.lineWidth = 8;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(mt[0], mt[1]);
        ctx.lineTo(mountX, mountY);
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
      ctx.translate(mountX, mountY);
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
    t: number,
    trackedTaskId: string | null = null
  ): void {
    this.activeTaskStationIds.clear();
    if (local && local.role === 'CREW') {
      for (let i = 0; i < local.tasks.length; i++) {
        const tk = local.tasks[i];
        if (!tk.completed) this.activeTaskStationIds.add(tk.stationId);
      }
    }

    for (const st of TASK_STATIONS) {
      const isMine = this.activeTaskStationIds.has(st.id) && engine.sabotage?.id !== 'comms';
      const isNear = avail.useTarget?.kind === 'task' && avail.useTarget.station.id === st.id;
      const isTracked = isMine && trackedTaskId === st.id;
      const pulse = 0.5 + 0.5 * Math.sin(t * (isTracked ? 7 : 5));

      ctx.save();
      ctx.translate(st.x, st.y);

      // Outline assigned tasks only.
      if (isMine) {
        ctx.strokeStyle = isNear ? '#4ade80' : isTracked ? '#fde047' : '#facc15';
        ctx.globalAlpha = isNear ? 1 : isTracked ? 0.8 + pulse * 0.2 : 0.55 + pulse * 0.4;
        ctx.lineWidth = isNear ? 5.5 : isTracked ? 5 : 3.5;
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

      paintGlyph(ctx, st.kind, isNear ? '#6bffbf' : isMine ? '#ffe375' : '#96adbd');

      // Crisp corner bolts
      ctx.fillStyle = INK;
      ctx.fillRect(-17, -11, 2.5, 2.5);
      ctx.fillRect(14.5, -11, 2.5, 2.5);
      ctx.fillRect(-17, 8.5, 2.5, 2.5);
      ctx.fillRect(14.5, 8.5, 2.5, 2.5);

      // Bobbing downward chevron directly above active assigned task stations
      if (isMine) {
        const bob = Math.sin(t * 6.5 + st.x * 0.02) * 3.5;
        ctx.save();
        ctx.translate(0, -24 + bob);
        ctx.fillStyle = isNear ? '#4ade80' : '#fde047';
        ctx.strokeStyle = INK;
        ctx.lineWidth = 2.8;
        ctx.lineJoin = 'round';
        ctx.beginPath();
        ctx.moveTo(0, 7);
        ctx.lineTo(-8, -5);
        ctx.lineTo(8, -5);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      }

      ctx.restore();
    }
  }

  private drawTaskLabels(
    ctx: CanvasRenderingContext2D,
    engine: GameEngine,
    avail: ActionAvailability,
    visible: readonly { p: Player }[]
  ): void {
    if (engine.sabotage?.id === 'comms') return;
    ctx.save();
    ctx.font = '900 13px ui-rounded, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.lineWidth = 4;
    ctx.strokeStyle = INK;
    for (const st of TASK_STATIONS) {
      const isNear = avail.useTarget?.kind === 'task' && avail.useTarget.station.id === st.id;
      if (!this.activeTaskStationIds.has(st.id) && !isNear) continue;
      const label = st.label.toUpperCase();
      const halfWidth = ctx.measureText(label).width / 2;
      // Only visible suits may displace a label. Hidden players must leave no clues.
      const occupied = (y: number) => visible.some(({ p }) =>
        Math.abs(p.x - st.x) < halfWidth + 26 && y > p.y - 66 && y < p.y + 34
      );
      const cabinetAbove = PROPS.some(p => p.roomId === st.roomId && st.x >= p.x && st.x <= p.x + p.w &&
        p.y + p.h <= st.y && st.y - p.y - p.h < 46);
      const hasChevron = this.activeTaskStationIds.has(st.id);
      const first = cabinetAbove ? 31 : hasChevron ? -46 : -31;
      let y = st.y + first;
      if (occupied(y)) y = st.y - first;
      if (occupied(y)) continue;
      ctx.strokeText(label, st.x, y);
      ctx.fillStyle = isNear ? '#86efac' : '#fef08a';
      ctx.fillText(label, st.x, y);
    }
    ctx.restore();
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
    const canCall = engine.localPlayer?.alive && engine.meetingCooldown <= 0 && !engine.sabotage && engine.localPlayer?.emergenciesLeft !== 0;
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

    // Tabletop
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

    // Radial status lights around the call switch.
    ctx.save();
    for (let i = 0; i < 12; i++) {
      ctx.rotate(Math.PI / 6);
      ctx.fillStyle = canCall ? '#72deca' : '#7493ae';
      ctx.fillRect(-4, 39, 8, 3);
    }
    ctx.restore();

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

      for (const x of [12, p.w - 20]) {
        ctx.fillStyle = '#23372e';
        ctx.fillRect(x, 2, 8, p.h - 4);
        ctx.fillStyle = '#aab9ae';
        ctx.fillRect(x - 1, lidH - 5, 10, 10);
      }
      ctx.fillStyle = '#eedab1';
      ctx.fillRect(p.w / 2 - 13, lidH + 12, 26, 13);
      ctx.fillStyle = '#263434';
      for (let i = 0; i < 7; i++) ctx.fillRect(p.w / 2 - 10 + i * 3, lidH + 14, 1 + i % 2, 8);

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

      paintInstrument(ctx, p.w, topH, p.accent ?? '#38bdf8', p.id === 'brg-helm', t);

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
      drawLeaf(28, 24, -1.05, 1.14, '#277757');
      drawLeaf(43, 20, 0.63, 1.32, '#30835c');
      drawLeaf(36, 21, -0.31, 1.5, '#56b86d');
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
      ctx.fillStyle = '#128c89';
      ctx.fillRect(50, 35, 59, 7);
      ctx.fillStyle = '#edfffa';
      ctx.fillRect(79, 17, 20, 6);
      ctx.fillRect(86, 10, 6, 20);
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

      if (p.roomId === 'lab') paintSpecimen(ctx, p.w / 2, p.h / 2 + Math.sin(t * 1.5) * 2);
      else {
        ctx.fillStyle = '#834724';
        for (let i = 0; i < 6; i++) ctx.fillRect(p.w - 31, 27 + i * 8, i % 2 ? 9 : 14, 3);
      }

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
    const pulse = 0.5 + 0.5 * Math.sin(t * 7);
    const ageSec = Math.max(0, (nowMs - body.spawnTime) / 1000);
    const dropT = Math.min(1, ageSec / 0.24);
    const bounce = dropT < 1 ? Math.sin(dropT * Math.PI) : 0;
    const facing = body.id.charCodeAt(body.id.length - 1) % 2 === 0 ? 1 : -1;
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

    // Brief splatter ring pop on fresh elimination
    if (ageSec < 0.35) {
      const p = ageSec / 0.35;
      ctx.strokeStyle = `rgba(220, 38, 38, ${(1 - p) * 0.75})`;
      ctx.lineWidth = 4 * (1 - p * 0.5);
      ctx.beginPath();
      ctx.ellipse(0, 14, 18 + p * 34, 9 + p * 16, 0, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Grounded contact shadow + stylized crimson splatter pool for instant crime-scene readability
    ctx.fillStyle = 'rgba(8, 12, 18, 0.44)';
    ctx.beginPath();
    ctx.ellipse(0, 16, 25, 10.5, 0, 0, Math.PI * 2);
    ctx.fill();

    const poolScale = 0.72 + Math.min(0.28, ageSec * 1.4);
    ctx.save();
    ctx.translate(0, 14);
    ctx.scale(poolScale, poolScale);
    ctx.fillStyle = 'rgba(127, 29, 29, 0.86)';
    ctx.beginPath();
    ctx.ellipse(0, 0, 22, 8.5, 0, 0, Math.PI * 2);
    ctx.ellipse(-14 * facing, 3.5, 9, 4.2, -0.2 * facing, 0, Math.PI * 2);
    ctx.ellipse(15 * facing, 2.5, 8, 3.8, 0.15 * facing, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(185, 28, 28, 0.65)';
    ctx.beginPath();
    ctx.ellipse(-3 * facing, -1, 13, 4.2, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // Iconic severed lower-half critter with protruding vertical white bone
    ctx.save();
    ctx.translate(0, -1 - bounce * 4);
    ctx.scale(1.06 + bounce * 0.14, 1.04 - bounce * 0.14);
    drawHalfCritter(ctx, body.suitIndex, facing);
    ctx.restore();

    // Subtle status beacon floating cleanly above the bone knuckles
    ctx.fillStyle = body.scanned ? '#38bdf8' : `rgba(245, 158, 11, ${(0.62 + pulse * 0.38).toFixed(2)})`;
    ctx.strokeStyle = INK;
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.arc(0, -32, 5.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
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
      let gSpawn = this.ghostSpawnAt.get(p);
      if (gSpawn === undefined) {
        gSpawn = t;
        this.ghostSpawnAt.set(p, gSpawn);
      }
      const gAge = Math.max(0, t - gSpawn);
      const pop = !this.reducedMotion.matches && gAge < 0.42 ? 1 - gAge / 0.42 : 0;
      const easeOut = 1 - pop * pop;
      ctx.globalAlpha = (0.5 + 0.08 * Math.sin(t * 4 + p.breathPhase)) * (0.25 + 0.75 * easeOut);
      ctx.translate(0, Math.sin(t * 3.5 + p.breathPhase) * 5 - 4 + pop * 18);
      if (pop > 0) {
        const sc = 0.72 + 0.28 * easeOut;
        ctx.scale(sc, sc);
      }
    } else {
      this.ghostSpawnAt.delete(p);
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
      const kPulse = 0.5 + 0.5 * Math.sin(t * 11);
      const r = 32 + kPulse * 4;
      ctx.save();
      ctx.fillStyle = `rgba(239, 68, 68, ${(0.12 + kPulse * 0.1).toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = INK;
      ctx.lineWidth = 7;
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.stroke();
      ctx.strokeStyle = '#ff3b3b';
      ctx.lineWidth = 3.8;
      ctx.stroke();
      // Crisp 4-point target ticks around rim
      for (let i = 0; i < 4; i++) {
        ctx.save();
        ctx.rotate((i * Math.PI) / 2);
        ctx.fillStyle = '#ff4d4d';
        ctx.strokeStyle = INK;
        ctx.lineWidth = 2;
        ctx.fillRect(r - 4, -2.5, 10, 5);
        ctx.strokeRect(r - 4, -2.5, 10, 5);
        ctx.restore();
      }
      ctx.restore();
    }

    // Crisp grounded elliptical contact shadow
    ctx.fillStyle = ghost ? 'rgba(56, 189, 248, 0.2)' : 'rgba(8, 12, 18, 0.42)';
    ctx.beginPath();
    ctx.ellipse(-p.vx * 0.01, 21, ghost ? 15 : 20, 8.2, 0, 0, Math.PI * 2);
    ctx.fill();

    if (p.isLocal && !p.inVentId && !includeNameplate) {
      ctx.beginPath();
      ctx.ellipse(0, 21, 23, 10, 0, 0, Math.PI * 2);
      ctx.strokeStyle = INK;
      ctx.lineWidth = 5;
      ctx.stroke();
      ctx.strokeStyle = '#f4fbff';
      ctx.lineWidth = 2.5;
      ctx.stroke();
    }

    // Ease in and out of a gait even if a network snapshot resets walkPhase.
    // A second draw at the same time (security cameras) leaves the clock unchanged.
    let stride = this.strides.get(p);
    if (!stride) {
      stride = { last: t, phase: p.walkPhase, weight: moving ? 1 : 0 };
      this.strides.set(p, stride);
    }
    const dt = Math.min(0.1, Math.max(0, t - stride.last));
    stride.last = t;
    const active = moving && !ghost && !p.inVentId;
    stride.weight += ((active ? 1 : 0) - stride.weight) * (1 - Math.exp(-19 * dt));
    if (stride.weight < 0.01 && !active) {
      stride.weight = 0;
      stride.phase = 0;
    } else {
      stride.phase += dt * 11.5 * stride.weight;
    }
    const reduced = this.reducedMotion.matches;
    drawCritter(
      ctx,
      visualPlayer.suitIndex,
      p.facingX >= 0 ? 1 : -1,
      stride.phase,
      ghost,
      visualPlayer.visorTint,
      visualPlayer.hat,
      reduced ? 0 : t,
      false,
      stride.weight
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
    const baseLabel = showColorblindLabels ? `${visualPlayer.name} [${suit.name}]` : visualPlayer.name;
    const label = !p.connected ? `${baseLabel} [DC]` : baseLabel;
    const textColor = isAllyImp ? '#ff4d4d' : '#ffffff';
    const nameY = visualPlayer.hat === 'none' ? -51 : -56;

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
    sCtx.fillStyle = lightsOut ? 'rgba(3, 5, 10, 0.94)' : 'rgba(6, 12, 26, 0.51)';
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

  private drawEdgePointers(
    ctx: CanvasRenderingContext2D,
    engine: GameEngine,
    local: Player,
    zoom: number,
    t: number,
    trackedTaskId: string | null = null,
    useFog = false
  ): void {
    const drawArrow = (
      tx: number,
      ty: number,
      color: string,
      orbitBase: number,
      scale: number,
      alpha: number,
      pulseAmp: number
    ): void => {
      const ang = Math.atan2(ty - local.y, tx - local.x);
      const px = (local.x - this.camX) * zoom + this.width / 2;
      const py = (local.y - this.camY) * zoom + this.height / 2;
      const orbit = orbitBase + Math.sin(t * 5.2) * pulseAmp;
      const margin = 32;
      const ax = Math.max(margin, Math.min(this.width - margin, px + Math.cos(ang) * orbit));
      const ay = Math.max(margin, Math.min(this.height - margin, py + Math.sin(ang) * orbit));

      ctx.save();
      ctx.translate(ax, ay);
      ctx.rotate(ang);
      ctx.scale(scale, scale);
      ctx.globalAlpha = alpha;
      ctx.fillStyle = color;
      ctx.strokeStyle = INK;
      ctx.lineWidth = 3;
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(14, 0);
      ctx.lineTo(-9, -9);
      ctx.lineTo(-5, 0);
      ctx.lineTo(-9, 9);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    };

    const isClearlyVisibleOnScreen = (tx: number, ty: number, minHideDist: number): boolean => {
      const d = Math.hypot(tx - local.x, ty - local.y);
      if (d <= minHideDist) return true;
      if (d > 260) return false;
      const sx = (tx - this.camX) * zoom + this.width / 2;
      const sy = (ty - this.camY) * zoom + this.height / 2;
      if (sx < 56 || sx > this.width - 56 || sy < 56 || sy > this.height - 56) return false;
      if (!useFog) return true;
      return hasLineOfSight(local.x, local.y, tx, ty, engine.doors);
    };

    // 1. Noisemaker alert for living Crew (when no Reactor emergency overrides it)
    const repair = local.alive ? engine.sabotage : null;
    if (local.alive && engine.noiseAlert && local.role === 'CREW' && repair?.id !== 'reactor') {
      if (!isClearlyVisibleOnScreen(engine.noiseAlert.x, engine.noiseAlert.y, 130)) {
        drawArrow(engine.noiseAlert.x, engine.noiseAlert.y, '#ef4444', repair ? 104 : 86, 1.12, 0.96, 5);
      }
    }

    // 2. Active sabotage nodes: show ALL unfixed locks simultaneously (A + B for Core!)
    if (repair) {
      const sabColor = repair.id === 'reactor' ? '#ef4444' : repair.id === 'comms' ? '#38bdf8' : '#f59e0b';
      if (!repair.fixedA && !isClearlyVisibleOnScreen(repair.fixX, repair.fixY, 120)) {
        drawArrow(repair.fixX, repair.fixY, sabColor, 82, 1.16, 0.98, 5);
      }
      if (
        !repair.fixedB &&
        repair.fixBX !== undefined &&
        repair.fixBY !== undefined &&
        !isClearlyVisibleOnScreen(repair.fixBX, repair.fixBY, 120)
      ) {
        drawArrow(repair.fixBX, repair.fixBY, sabColor, 82, 1.16, 0.98, 5);
      }
      return;
    }

    // 3. Crewmate incomplete tasks (including Crew ghosts), hidden when Comms is down
    if (local.role === 'CREW' && engine.sabotage?.id !== 'comms') {
      const candidates: Array<{ stationId: string; x: number; y: number; dist: number; tracked: boolean }> = [];
      for (const tk of local.tasks) {
        if (tk.completed) continue;
        const st = TASK_STATIONS.find((s) => s.id === tk.stationId);
        if (!st) continue;
        if (isClearlyVisibleOnScreen(st.x, st.y, 115)) continue;
        candidates.push({
          stationId: st.id,
          x: st.x,
          y: st.y,
          dist: Math.hypot(st.x - local.x, st.y - local.y),
          tracked: trackedTaskId === st.id,
        });
      }
      if (candidates.length === 0) return;

      candidates.sort((a, b) => {
        if (a.tracked !== b.tracked) return a.tracked ? -1 : 1;
        return a.dist - b.dist;
      });

      // Draw secondary arrows first (subtle smaller gold), then primary (nearest or pinned) on top
      const maxSecondary = Math.min(candidates.length, 4);
      for (let i = maxSecondary - 1; i >= 1; i--) {
        const c = candidates[i];
        drawArrow(c.x, c.y, '#facc15', 70, 0.72, 0.56, 2);
      }
      const primary = candidates[0];
      drawArrow(
        primary.x,
        primary.y,
        primary.tracked ? '#4ade80' : '#fde047',
        primary.tracked ? 82 : 76,
        primary.tracked ? 1.14 : 1.0,
        0.96,
        4
      );
    }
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
