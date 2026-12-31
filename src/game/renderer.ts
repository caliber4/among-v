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
} from './mapData';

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

export class GameRenderer {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private shadowCanvas: HTMLCanvasElement;
  private shadowCtx: CanvasRenderingContext2D;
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

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) throw new Error('Canvas 2D context unavailable');
    this.ctx = ctx;

    this.shadowCanvas = document.createElement('canvas');
    const sCtx = this.shadowCanvas.getContext('2d');
    if (!sCtx) throw new Error('Shadow Canvas 2D context unavailable');
    this.shadowCtx = sCtx;

    for (let i = 0; i < 120; i++) {
      this.stars.push({
        x: Math.random(),
        y: Math.random(),
        r: 0.7 + Math.random() * 1.9,
        alpha: 0.25 + Math.random() * 0.7,
        speed: 0.003 + Math.random() * 0.012,
        phase: Math.random() * Math.PI * 2,
      });
    }
    for (let i = 0; i < 6; i++) {
      this.floaters.push({
        suitIndex: (i * 2) % SUIT_PALETTES.length,
        x: 0.1 + Math.random() * 0.85,
        y: 0.12 + Math.random() * 0.76,
        vx: (Math.random() - 0.5) * 0.022,
        vy: (Math.random() - 0.5) * 0.015,
        rot: Math.random() * Math.PI * 2,
        vrot: (Math.random() - 0.5) * 0.32,
        scale: 0.85 + Math.random() * 0.55,
      });
    }
    for (let i = 0; i < 42; i++) {
      this.dustMotes.push({
        x: 180 + Math.random() * (WORLD_W - 360),
        y: 120 + Math.random() * (WORLD_H - 240),
        r: 1.5 + Math.random() * 2.2,
        vx: 8 + Math.random() * 10,
        vy: -4 + Math.random() * 8,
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
    if (camTarget) {
      const targetX = camTarget.x + camTarget.vx * 0.08;
      const targetY = camTarget.y + camTarget.vy * 0.08;
      const lerpAlpha = 1 - Math.exp(-9 * frameDt);
      this.camX += (targetX - this.camX) * lerpAlpha;
      this.camY += (targetY - this.camY) * lerpAlpha;
    }

    const zoom = this.computeZoom();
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

    // 2.5D layered station hull bulkheads & glowing conduits
    this.drawStationHull(ctx, t);

    // Floors & room-specific plating
    this.drawFloors(ctx, t);

    const useFog = screen === 'GAME' && phase === 'PLAYING' && Boolean(local && local.alive);
    const baseVision =
      engine.sabotage?.id === 'lights' && local?.role === 'CREW'
        ? 195 * engine.settings.visionMultiplier
        : 430 * engine.settings.visionMultiplier;
    const isVisible =
      useFog && local
        ? (x: number, y: number, pad = 20): boolean => {
            const d = Math.hypot(x - local.x, y - local.y);
            return d <= baseVision + pad && hasLineOfSight(local.x, local.y, x, y, engine.doors);
          }
        : undefined;

    // Animated airlock doors
    this.drawDoors(ctx, engine, t);

    // Vents with animated sliding hatches
    this.drawVents(
      ctx,
      engine,
      local?.role === 'IMPOSTOR' || local?.subRole === 'ENGINEER',
      avail.ventTarget?.id ?? null,
      isVisible
    );

    // Footprints from object pool
    this.drawFootprints(ctx, engine, isVisible);

    // Consoles (Security / Admin)
    this.drawConsoles(ctx, avail, t);

    // Task stations
    this.drawTaskStations(ctx, engine, local, avail, t);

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

    for (const p of engine.players) {
      if (!p.alive && !(local && !local.alive)) continue;
      if (p.inVentId && p.id !== local?.id) continue;
      if (isVisible && local && p.id !== local.id && !isVisible(p.x, p.y, 20)) continue;
      const isTarget = avail.eliminateTarget?.id === p.id;
      const disguiseTarget = p.disguisePlayerId
        ? engine.players.find((o) => o.id === p.disguisePlayerId)
        : undefined;
      drawList.push({
        y: p.y + 20,
        draw: () => this.drawCharacter(ctx, p, isTarget, local, showColorblindLabels, t, disguiseTarget),
      });
    }

    drawList.sort((a, b) => a.y - b.y);
    for (let i = 0; i < drawList.length; i++) drawList[i].draw();

    // Sweeping security cameras (blink red when actively watched)
    this.drawCameras(ctx, t, engine.camWatchingCount > 0);

    // Floating dust motes across skylight shafts
    this.drawDustMotes(ctx, t);

    // Pooled particles & callouts
    this.drawParticles(ctx, engine, isVisible);

    // Floor labels
    this.drawRoomLabels(ctx);

    ctx.restore();

    // Dynamic fog-of-war (bypassed for ghosts!)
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

    // Subtle ghost atmospheric tint when player is a ghost
    if (screen === 'GAME' && local && !local.alive) {
      ctx.fillStyle = 'rgba(14, 165, 233, 0.08)';
      ctx.fillRect(0, 0, this.width, this.height);
    }

    // Chromatic impact flash on elimination
    if (engine.chromaticTimer > 0) {
      const a = Math.min(0.32, engine.chromaticTimer * 1.1);
      ctx.save();
      ctx.strokeStyle = `rgba(239, 68, 68, ${a.toFixed(3)})`;
      ctx.lineWidth = 24;
      ctx.strokeRect(0, 0, this.width, this.height);
      ctx.strokeStyle = `rgba(56, 189, 248, ${(a * 0.7).toFixed(3)})`;
      ctx.lineWidth = 10;
      ctx.strokeRect(6, 6, this.width - 12, this.height - 12);
      ctx.restore();
    }

    // Reactor alert pulse
    if (screen === 'GAME' && engine.sabotage?.id === 'reactor') {
      const pulse = (Math.sin(t * 7) * 0.5 + 0.5) * 0.28;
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

    // Subtle bottom room label
    if (screen === 'GAME' && local) {
      const room = getRoomAt(local.x, local.y);
      if (room) {
        ctx.save();
        ctx.font = '700 12px ui-rounded, system-ui, -apple-system, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillStyle = 'rgba(226, 232, 240, 0.72)';
        ctx.fillText(local.alive ? room.name : `${room.name} (GHOST)`, this.width / 2, this.height - 20);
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
    ctx.scale(0.88, 0.88);
    ctx.translate(-cam.x, -cam.y);

    this.drawStationHull(ctx, t);
    this.drawFloors(ctx, t);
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

    // CRT scanline & cool surveillance tint
    ctx.fillStyle = 'rgba(20, 184, 166, 0.08)';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = 'rgba(2, 6, 23, 0.2)';
    for (let y = 0; y < h; y += 4) ctx.fillRect(0, y, w, 1.5);
  }

  /** Full Canvas Airlock Ejection Cinema across parallax stars. */
  private renderEjectionScene(t: number, ej: EjectionState, progress: number): void {
    const ctx = this.ctx;
    this.renderSpaceBackdrop(t, false);

    // Receding Aegis Station silhouette on left edge
    ctx.save();
    ctx.translate(-progress * 90, this.height * 0.5);
    ctx.fillStyle = '#182233';
    ctx.strokeStyle = '#33465e';
    ctx.lineWidth = 4;
    this.roundRect(ctx, -180, -140, 260, 280, 28);
    ctx.fill();
    ctx.stroke();
    // Open airlock glow
    ctx.fillStyle = '#0ea5e9';
    ctx.globalAlpha = 0.25 + 0.15 * Math.sin(t * 6);
    ctx.fillRect(62, -55, 22, 110);
    ctx.restore();

    if (ej.ejectedSuitIndex !== null) {
      const x = this.width * (0.15 + progress * 0.78);
      const y = this.height * 0.48 + Math.sin(progress * Math.PI * 2) * 28;
      const rot = progress * Math.PI * 3.8;

      // Trailing frost particles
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
      ctx.scale(1.35, 1.35);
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
    if (minDim < 740) return 0.92;
    return 1.05;
  }

  private renderSpaceBackdrop(t: number, withFloaters: boolean, dt = 0.016): void {
    const ctx = this.ctx;
    const bg = ctx.createLinearGradient(0, 0, this.width, this.height);
    bg.addColorStop(0, '#060b14');
    bg.addColorStop(0.5, '#0c1526');
    bg.addColorStop(1, '#111d32');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, this.width, this.height);

    // Subtle ringed exoplanet
    const px = this.width * 0.78;
    const py = this.height * 0.28;
    const pr = Math.min(this.width, this.height) * (withFloaters ? 0.14 : 0.09);

    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(-0.24);
    ctx.beginPath();
    ctx.ellipse(0, 0, pr * 1.9, pr * 0.34, 0, Math.PI, Math.PI * 2);
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.25)';
    ctx.lineWidth = pr * 0.14;
    ctx.stroke();

    const pg = ctx.createRadialGradient(-pr * 0.35, -pr * 0.3, pr * 0.1, 0, 0, pr);
    pg.addColorStop(0, '#38bdf8');
    pg.addColorStop(0.45, '#1e40af');
    pg.addColorStop(1, '#0f172a');
    ctx.beginPath();
    ctx.arc(0, 0, pr, 0, Math.PI * 2);
    ctx.fillStyle = pg;
    ctx.fill();

    ctx.beginPath();
    ctx.ellipse(0, 0, pr * 1.9, pr * 0.34, 0, 0, Math.PI);
    ctx.strokeStyle = 'rgba(125, 211, 252, 0.32)';
    ctx.lineWidth = pr * 0.13;
    ctx.stroke();
    ctx.restore();

    for (let i = 0; i < this.stars.length; i++) {
      const s = this.stars[i];
      const sx = ((s.x + t * s.speed * 0.4) % 1) * this.width;
      const sy = s.y * this.height;
      const tw = 0.65 + 0.35 * Math.sin(t * 2 + s.phase);
      ctx.globalAlpha = s.alpha * tw;
      ctx.fillStyle = '#e2e8f0';
      ctx.beginPath();
      ctx.arc(sx, sy, s.r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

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
      { x: 170, y: 175 },
      { x: 170, y: 295 },
    ];
    for (const n of nozzles) {
      const flicker = 0.8 + 0.25 * Math.sin(t * 18 + n.y);
      const len = 140 * flicker;
      const grad = ctx.createLinearGradient(n.x, n.y, n.x - len, n.y);
      grad.addColorStop(0, 'rgba(125, 211, 252, 0.92)');
      grad.addColorStop(0.4, 'rgba(56, 189, 248, 0.45)');
      grad.addColorStop(1, 'rgba(14, 165, 233, 0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.moveTo(n.x, n.y - 26);
      ctx.lineTo(n.x - len, n.y);
      ctx.lineTo(n.x, n.y + 26);
      ctx.closePath();
      ctx.fill();

      // Nozzle rim
      ctx.fillStyle = '#334155';
      ctx.strokeStyle = '#64748b';
      ctx.lineWidth = 3;
      this.roundRect(ctx, n.x - 10, n.y - 30, 22, 60, 5);
      ctx.fill();
      ctx.stroke();
    }
  }

  private drawStationHull(ctx: CanvasRenderingContext2D, t: number): void {
    const pad = 34;
    ctx.save();

    // Deep drop shadow under hull
    ctx.fillStyle = 'rgba(2, 6, 23, 0.65)';
    for (const rm of ROOMS) {
      this.roundRect(ctx, rm.rect.x - pad + 10, rm.rect.y - pad + 16, rm.rect.w + pad * 2, rm.rect.h + pad * 2, 28);
      ctx.fill();
    }

    // 2.5D outer bulkhead top cap
    ctx.fillStyle = '#111a28';
    ctx.strokeStyle = '#475569';
    ctx.lineWidth = 3.5;
    for (const r of CORRIDORS) {
      this.roundRect(ctx, r.x - pad, r.y - pad, r.w + pad * 2, r.h + pad * 2, 18);
      ctx.fill();
    }
    for (const rm of ROOMS) {
      this.roundRect(ctx, rm.rect.x - pad, rm.rect.y - pad, rm.rect.w + pad * 2, rm.rect.h + pad * 2, 26);
      ctx.fill();
      ctx.stroke();
    }

    // Lit front wall bevel rim
    ctx.fillStyle = '#243449';
    for (const rm of ROOMS) {
      this.roundRect(ctx, rm.rect.x - 14, rm.rect.y - 16, rm.rect.w + 28, rm.rect.h + 28, 16);
      ctx.fill();
    }

    // Pulsing wall conduit power LEDs
    const ledPulse = 0.55 + 0.45 * Math.sin(t * 2.8);
    ctx.fillStyle = `rgba(20, 184, 166, ${(0.45 * ledPulse).toFixed(2)})`;
    for (const rm of ROOMS) {
      if (rm.id === 'atrium') {
        // Place Atrium north conduit LEDs clear of corridor openings (900..1020, 1380..1500) and viewport (1080..1320)
        ctx.fillRect(1026, rm.rect.y - 10, 44, 3);
        ctx.fillRect(1330, rm.rect.y - 10, 44, 3);
      } else {
        ctx.fillRect(rm.rect.x + 24, rm.rect.y - 10, 48, 3);
        ctx.fillRect(rm.rect.x + rm.rect.w - 72, rm.rect.y - 10, 48, 3);
      }
    }

    // Panoramic starfield viewport window strip on north Atrium wall
    ctx.fillStyle = '#040812';
    ctx.strokeStyle = '#475569';
    ctx.lineWidth = 2.5;
    this.roundRect(ctx, 1080, 396, 240, 20, 6);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = 'rgba(186, 230, 253, 0.7)';
    ctx.beginPath();
    ctx.arc(1120, 405, 1.8, 0, Math.PI * 2);
    ctx.arc(1210, 409, 1.4, 0, Math.PI * 2);
    ctx.arc(1275, 403, 2, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();
  }

  private drawFloors(ctx: CanvasRenderingContext2D, _t: number): void {
    // Bold corridor deck plates
    for (const c of CORRIDORS) {
      ctx.fillStyle = '#364152';
      ctx.fillRect(c.x, c.y, c.w, c.h);
      ctx.fillStyle = 'rgba(226, 232, 240, 0.1)';
      for (let x = c.x + 20; x < c.x + c.w - 10; x += 48) {
        ctx.fillRect(x, c.y + 8, 3, c.h - 16);
      }
      ctx.fillStyle = 'rgba(45, 212, 191, 0.22)';
      if (c.w > c.h) ctx.fillRect(c.x + 8, c.y + c.h / 2 - 2, c.w - 16, 4);
      else ctx.fillRect(c.x + c.w / 2 - 2, c.y + 8, 4, c.h - 16);
    }

    for (const rm of ROOMS) {
      this.drawRoomFloor(ctx, rm);
    }
  }

  private drawRoomFloor(ctx: CanvasRenderingContext2D, rm: RoomDef): void {
    const { x, y, w, h } = rm.rect;
    ctx.save();
    this.roundRect(ctx, x, y, w, h, 14);
    ctx.clip();

    ctx.fillStyle = rm.floorColor;
    ctx.fillRect(x, y, w, h);

    ctx.strokeStyle = rm.floorAccent;
    ctx.lineWidth = 1.5;

    if (rm.tileStyle === 'grid' || rm.tileStyle === 'panel') {
      const step = rm.tileStyle === 'panel' ? 64 : 48;
      for (let gx = x; gx <= x + w; gx += step) {
        ctx.beginPath();
        ctx.moveTo(gx, y);
        ctx.lineTo(gx, y + h);
        ctx.stroke();
      }
      for (let gy = y; gy <= y + h; gy += step) {
        ctx.beginPath();
        ctx.moveTo(x, gy);
        ctx.lineTo(x + w, gy);
        ctx.stroke();
      }
    } else if (rm.tileStyle === 'diag') {
      ctx.fillStyle = rm.floorAccent;
      const step = 52;
      for (let gy = y; gy < y + h; gy += step) {
        for (let gx = x; gx < x + w; gx += step) {
          if (((gx - x) / step + (gy - y) / step) % 2 === 0) {
            ctx.fillRect(gx, gy, step, step);
          }
        }
      }
    } else if (rm.tileStyle === 'stripe') {
      ctx.fillStyle = 'rgba(245, 158, 11, 0.08)';
      for (let sx = x - h; sx < x + w + h; sx += 56) {
        ctx.beginPath();
        ctx.moveTo(sx, y);
        ctx.lineTo(sx + 20, y);
        ctx.lineTo(sx - h + 20, y + h);
        ctx.lineTo(sx - h, y + h);
        ctx.closePath();
        ctx.fill();
      }
    } else {
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.14)';
      for (let gy = y + 24; gy < y + h; gy += 56) {
        for (let gx = x + 28; gx < x + w; gx += 64) {
          ctx.beginPath();
          ctx.moveTo(gx, gy - 14);
          ctx.lineTo(gx + 16, gy);
          ctx.lineTo(gx, gy + 14);
          ctx.lineTo(gx - 16, gy);
          ctx.closePath();
          ctx.stroke();
        }
      }
    }

    // Recessed wall shadow along top edge
    const wallShadow = ctx.createLinearGradient(0, y, 0, y + 32);
    wallShadow.addColorStop(0, 'rgba(2, 6, 23, 0.45)');
    wallShadow.addColorStop(1, 'rgba(2, 6, 23, 0)');
    ctx.fillStyle = wallShadow;
    ctx.fillRect(x, y, w, 32);

    // Overhead skylight pool
    const pool = ctx.createRadialGradient(x + w / 2, y + h / 2, 20, x + w / 2, y + h / 2, Math.max(w, h) * 0.56);
    pool.addColorStop(0, 'rgba(226, 232, 240, 0.09)');
    pool.addColorStop(1, 'rgba(15, 23, 42, 0.22)');
    ctx.fillStyle = pool;
    ctx.fillRect(x, y, w, h);

    // Corner hazard trim accents
    ctx.fillStyle = 'rgba(245, 158, 11, 0.45)';
    ctx.fillRect(x + 4, y + 4, 22, 4);
    ctx.fillRect(x + w - 26, y + 4, 22, 4);

    ctx.strokeStyle = 'rgba(148, 163, 184, 0.2)';
    ctx.lineWidth = 3;
    this.roundRect(ctx, x + 2, y + 2, w - 4, h - 4, 12);
    ctx.stroke();
    ctx.restore();
  }

  private drawDoors(ctx: CanvasRenderingContext2D, engine: GameEngine, t: number): void {
    for (let i = 0; i < DOORS.length; i++) {
      const def = DOORS[i];
      const st = engine.doors[i];
      const prog = st ? st.progress : 0;

      ctx.save();
      // Frame pocket
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(def.x - 2, def.y - 2, def.w + 4, def.h + 4);

      if (prog > 0.02) {
        const half = def.vertical ? (def.h / 2) * prog : (def.w / 2) * prog;
        ctx.fillStyle = '#334155';
        ctx.strokeStyle = '#64748b';
        ctx.lineWidth = 2;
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

        // Red lock warning bar
        if (prog > 0.65) {
          ctx.fillStyle = `rgba(239, 68, 68, ${(0.6 + 0.4 * Math.sin(t * 10)).toFixed(2)})`;
          if (def.vertical) ctx.fillRect(def.x + def.w / 2 - 3, def.y + 8, 6, def.h - 16);
          else ctx.fillRect(def.x + 8, def.y + def.h / 2 - 3, def.w - 16, 6);
        }
      }
      ctx.restore();
    }
  }

  private drawConsoles(ctx: CanvasRenderingContext2D, avail: ActionAvailability, t: number): void {
    const pulse = 0.5 + 0.5 * Math.sin(t * 3.8);
    for (const c of CONSOLES) {
      const isNear = avail.useTarget?.kind === 'console' && avail.useTarget.consoleDef.id === c.id;
      const col = c.kind === 'security' ? '#38bdf8' : '#a78bfa';
      ctx.save();
      ctx.translate(c.x, c.y);

      ctx.fillStyle = 'rgba(2, 6, 23, 0.4)';
      this.roundRect(ctx, -26, -18, 52, 38, 9);
      ctx.fill();

      ctx.fillStyle = '#1e293b';
      ctx.strokeStyle = isNear ? '#4ade80' : col;
      ctx.lineWidth = isNear ? 3.5 : 2.2;
      this.roundRect(ctx, -24, -18, 48, 34, 8);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = col;
      ctx.globalAlpha = 0.55 + pulse * 0.35;
      ctx.fillRect(-16, -10, 32, 12);
      ctx.globalAlpha = 1;

      ctx.font = '800 9px ui-rounded, system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = '#e2e8f0';
      ctx.fillText(c.label, 0, -26);
      ctx.restore();
    }
  }

  private drawCameras(ctx: CanvasRenderingContext2D, t: number, activeWatch = false): void {
    for (const cam of CAMERAS) {
      const sweep = Math.sin(t * 0.9 + cam.x * 0.01) * 0.42;
      const ang = cam.angle + sweep;
      ctx.save();
      ctx.translate(cam.x, cam.y);
      // Translucent vision cone (turns warm crimson when someone is actively watching cams)
      ctx.rotate(ang);
      const cone = ctx.createRadialGradient(0, 0, 8, 0, 0, 120);
      if (activeWatch) {
        cone.addColorStop(0, 'rgba(239, 68, 68, 0.34)');
        cone.addColorStop(1, 'rgba(239, 68, 68, 0)');
      } else {
        cone.addColorStop(0, 'rgba(56, 189, 248, 0.22)');
        cone.addColorStop(1, 'rgba(56, 189, 248, 0)');
      }
      ctx.fillStyle = cone;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.arc(0, 0, 120, -0.45, 0.45);
      ctx.closePath();
      ctx.fill();

      // Camera housing
      ctx.fillStyle = '#0f172a';
      ctx.strokeStyle = activeWatch ? '#ef4444' : '#64748b';
      ctx.lineWidth = activeWatch ? 2.4 : 2;
      this.roundRect(ctx, -8, -7, 20, 14, 4);
      ctx.fill();
      ctx.stroke();

      // REC LED blinks brightly only when live surveillance is active
      const blinkOn = activeWatch && Math.sin(t * 7.5) > 0;
      if (blinkOn) {
        ctx.fillStyle = 'rgba(239, 68, 68, 0.45)';
        ctx.beginPath();
        ctx.arc(6, 0, 6.2, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = blinkOn ? '#ff4d4d' : '#450a0a';
      ctx.beginPath();
      ctx.arc(6, 0, 2.7, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  private drawDustMotes(ctx: CanvasRenderingContext2D, t: number): void {
    const spanX = WORLD_W - 360;
    ctx.save();
    ctx.fillStyle = 'rgba(226, 232, 240, 0.22)';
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

  private drawRoomLabels(ctx: CanvasRenderingContext2D): void {
    ctx.save();
    ctx.font = '900 18px ui-rounded, system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const rm of ROOMS) {
      const darkLabel = rm.id === 'medbay';
      ctx.fillStyle = darkLabel ? 'rgba(15, 23, 42, 0.34)' : 'rgba(248, 250, 252, 0.28)';
      ctx.fillText(rm.name, rm.labelPos.x, rm.labelPos.y);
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

      // Dark shaft hole
      ctx.fillStyle = '#020617';
      ctx.strokeStyle = hi ? '#f59e0b' : '#475569';
      ctx.lineWidth = hi ? 3.2 : 2;
      this.roundRect(ctx, -26, -18, 52, 36, 7);
      ctx.fill();
      ctx.stroke();

      // Sliding metallic grate hatch
      ctx.save();
      ctx.translate(anim * 34, 0);
      ctx.fillStyle = '#1e293b';
      this.roundRect(ctx, -24, -16, 48, 32, 5);
      ctx.fill();
      ctx.fillStyle = '#475569';
      for (let i = -10; i <= 10; i += 7) {
        ctx.fillRect(-18, i - 2, 36, 3.5);
      }
      ctx.restore();

      if (hi) {
        ctx.strokeStyle = 'rgba(245, 158, 11, 0.45)';
        ctx.lineWidth = 4;
        this.roundRect(ctx, -32, -24, 64, 48, 10);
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
      ctx.globalAlpha = Math.max(0, (f.life / f.maxLife) * 0.25);
      ctx.fillStyle = '#020617';
      ctx.beginPath();
      ctx.ellipse(0, 0, 5, 3, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
    ctx.globalAlpha = 1;
  }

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
      const pulse = 0.5 + 0.5 * Math.sin(t * 4.5);

      ctx.save();
      ctx.translate(st.x, st.y);
      ctx.fillStyle = isMine ? 'rgba(20, 184, 166, 0.22)' : 'rgba(71, 85, 105, 0.22)';
      ctx.beginPath();
      ctx.arc(0, 0, 22, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = isNear
        ? '#4ade80'
        : isMine
          ? `rgba(245, 158, 11, ${(0.55 + pulse * 0.45).toFixed(2)})`
          : 'rgba(148, 163, 184, 0.35)';
      ctx.lineWidth = isNear ? 3.5 : isMine ? 2.8 : 1.5;
      ctx.beginPath();
      ctx.arc(0, 0, isMine ? 22 + pulse * 6 : 18, 0, Math.PI * 2);
      ctx.stroke();

      ctx.fillStyle = isNear ? '#4ade80' : isMine ? '#fbbf24' : '#64748b';
      ctx.beginPath();
      ctx.arc(0, 0, 6, 0, Math.PI * 2);
      ctx.fill();

      if (isMine && !engine.sabotage) {
        ctx.font = '700 10px ui-rounded, system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillStyle = '#fde68a';
        ctx.fillText(st.label.toUpperCase(), 0, -30);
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
    ctx.globalAlpha = 0.35 + pulse * 0.6;
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(0, 0, 26 + pulse * 24, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = col;
    ctx.globalAlpha = 0.95;
    ctx.font = '800 12px ui-rounded, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(kind === 'reactor' ? `FIX ${node}` : 'FIX', 0, -40);
    ctx.restore();
  }

  private drawEmergencyTableDetail(ctx: CanvasRenderingContext2D, engine: GameEngine, t: number): void {
    const pulse = 0.5 + 0.5 * Math.sin(t * 3.5);
    const canCall = engine.meetingCooldown <= 0 && !engine.sabotage && engine.localPlayer?.emergenciesLeft !== 0;
    ctx.save();
    ctx.translate(EMERGENCY_POS.x, EMERGENCY_POS.y);

    // Curved surrounding benches (4 quadrants around table)
    const benchAngles = [0.22, Math.PI * 0.5 + 0.22, Math.PI + 0.22, Math.PI * 1.5 + 0.22];
    for (const a of benchAngles) {
      ctx.save();
      ctx.rotate(a);
      ctx.fillStyle = 'rgba(2, 6, 23, 0.34)';
      ctx.beginPath();
      ctx.arc(0, 6, 102, 0, Math.PI * 0.36);
      ctx.arc(0, 6, 80, Math.PI * 0.36, 0, true);
      ctx.closePath();
      ctx.fill();

      ctx.fillStyle = '#334e6b';
      ctx.strokeStyle = '#090f1a';
      ctx.lineWidth = 3.2;
      ctx.beginPath();
      ctx.arc(0, 0, 100, 0, Math.PI * 0.36);
      ctx.arc(0, 0, 79, Math.PI * 0.36, 0, true);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      ctx.strokeStyle = 'rgba(186, 230, 253, 0.28)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(0, 0, 94, 0.05, Math.PI * 0.31);
      ctx.stroke();
      ctx.restore();
    }

    // Table shadow
    ctx.fillStyle = 'rgba(2, 6, 23, 0.45)';
    ctx.beginPath();
    ctx.arc(0, 10, 72, 0, Math.PI * 2);
    ctx.fill();

    // Outer table hull rim
    ctx.fillStyle = '#3f5a78';
    ctx.strokeStyle = '#090f1a';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(0, 0, 70, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Top brushed highlight ring
    ctx.strokeStyle = 'rgba(226, 232, 240, 0.25)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(0, -1, 63, Math.PI * 1.1, Math.PI * 1.9);
    ctx.stroke();

    // Inner recessed dish
    ctx.fillStyle = '#1b283a';
    ctx.strokeStyle = '#090f1a';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(0, 0, 50, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Hazard ring housing around center call button
    ctx.fillStyle = '#eab308';
    ctx.beginPath();
    ctx.arc(0, 0, 29, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#090f1a';
    ctx.lineWidth = 2.5;
    ctx.stroke();

    ctx.fillStyle = '#0f172a';
    for (let i = 0; i < 6; i++) {
      ctx.save();
      ctx.rotate((i * Math.PI) / 3);
      ctx.fillRect(21, -3, 7, 6);
      ctx.restore();
    }

    // Center dome button
    ctx.fillStyle = canCall ? '#ef4444' : '#475569';
    ctx.strokeStyle = '#090f1a';
    ctx.lineWidth = 2.8;
    ctx.beginPath();
    ctx.arc(0, 0, 21, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Specular glass glint
    ctx.fillStyle = 'rgba(255, 255, 255, 0.35)';
    ctx.beginPath();
    ctx.ellipse(-6, -7, 8, 4.5, -0.5, 0, Math.PI * 2);
    ctx.fill();

    // Pulse beacon ring when ready
    if (canCall) {
      ctx.strokeStyle = `rgba(252, 165, 165, ${(0.45 + pulse * 0.5).toFixed(2)})`;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(0, 0, 32 + pulse * 5, 0, Math.PI * 2);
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
      ctx.fillStyle = '#1e293b';
      ctx.strokeStyle = scanActive ? '#22c55e' : '#38bdf8';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(cx, cy, p.w * 0.44, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Sweeping emerald scan ring
      ctx.strokeStyle = scanActive ? 'rgba(34, 197, 94, 0.85)' : 'rgba(56, 189, 248, 0.35)';
      ctx.lineWidth = scanActive ? 3.5 : 2;
      const ringR = p.w * (0.18 + ((t * (scanActive ? 2.1 : 0.7)) % 1) * 0.26);
      ctx.beginPath();
      ctx.arc(cx, cy, ringR, 0, Math.PI * 2);
      ctx.stroke();

      ctx.restore();
      return;
    }

    if (p.kind === 'holoGlobe') {
      const cx = p.w / 2;
      const cy = p.h / 2;
      ctx.fillStyle = '#0f172a';
      ctx.strokeStyle = '#14b8a6';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(cx, cy, p.w / 2, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.strokeStyle = 'rgba(45, 212, 191, 0.65)';
      ctx.lineWidth = 1.6;
      const rx = Math.abs(Math.cos(t * 1.1)) * (p.w * 0.36) + 3;
      ctx.beginPath();
      ctx.ellipse(cx, cy, rx, p.h * 0.36, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.ellipse(cx, cy, p.w * 0.36, p.h * 0.14, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
      return;
    }

    if (p.kind === 'conveyor') {
      ctx.fillStyle = '#1e293b';
      ctx.strokeStyle = '#475569';
      ctx.lineWidth = 2.5;
      this.roundRect(ctx, 0, 0, p.w, p.h, 8);
      ctx.fill();
      ctx.stroke();

      // Animated scrolling belt slats
      ctx.save();
      this.roundRect(ctx, 4, 6, p.w - 8, p.h - 12, 5);
      ctx.clip();
      ctx.fillStyle = '#334155';
      const offset = (t * 44) % 28;
      for (let bx = -28 + offset; bx < p.w; bx += 28) {
        ctx.fillRect(bx, 6, 8, p.h - 12);
      }
      // Moving cargo box on belt
      const boxX = (t * 44) % (p.w + 40) - 20;
      ctx.fillStyle = '#f97316';
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 2;
      this.roundRect(ctx, boxX, 14, 28, 28, 4);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
      ctx.restore();
      return;
    }

    // Contact shadow
    ctx.fillStyle = 'rgba(2, 6, 23, 0.38)';
    this.roundRect(ctx, 4, 8, p.w, p.h, 10);
    ctx.fill();

    if (p.kind === 'reactorCore') {
      const cx = p.w / 2;
      const cy = p.h / 2;
      const glow = 0.65 + 0.35 * Math.sin(t * 3.8);
      ctx.fillStyle = '#0f172a';
      ctx.strokeStyle = '#475569';
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.arc(cx, cy, p.w / 2, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Rotating containment arcs
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(t * 1.4);
      ctx.strokeStyle = '#22d3ee';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.arc(0, 0, p.w * 0.44, 0, Math.PI * 0.6);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, 0, p.w * 0.44, Math.PI, Math.PI * 1.6);
      ctx.stroke();
      ctx.restore();

      const cg = ctx.createRadialGradient(cx, cy, 8, cx, cy, p.w * 0.4);
      cg.addColorStop(0, `rgba(103, 232, 249, ${(0.9 * glow).toFixed(2)})`);
      cg.addColorStop(0.55, 'rgba(6, 182, 212, 0.45)');
      cg.addColorStop(1, 'rgba(14, 116, 144, 0.05)');
      ctx.fillStyle = cg;
      ctx.beginPath();
      ctx.arc(cx, cy, p.w * 0.4, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      return;
    }

    // Crisp high-contrast prop body with dark ink stroke
    ctx.fillStyle = p.kind === 'crate' ? '#7c5338' : '#2d3f56';
    ctx.strokeStyle = '#090f1a';
    ctx.lineWidth = 3.5;
    this.roundRect(ctx, 0, 0, p.w, p.h, 9);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,0.09)';
    ctx.fillRect(3, 3, p.w - 6, 5);

    if (p.kind === 'console' || p.kind === 'terminal') {
      // Recessed angled CRT screen
      ctx.fillStyle = '#090f1a';
      this.roundRect(ctx, 9, 7, p.w - 18, p.h * 0.5, 6);
      ctx.fill();
      ctx.fillStyle = '#0f2235';
      this.roundRect(ctx, 12, 10, p.w - 24, p.h * 0.42, 4);
      ctx.fill();

      // Animated waveform line on monitor
      const accent = p.accent ?? '#38bdf8';
      ctx.strokeStyle = accent;
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      const wy = 10 + p.h * 0.21;
      for (let wx = 16; wx < p.w - 16; wx += 7) {
        const yy = wy + Math.sin(t * 5 + wx * 0.22) * 4.5;
        if (wx === 16) ctx.moveTo(wx, yy);
        else ctx.lineTo(wx, yy);
      }
      ctx.stroke();

      // Blinking indicator LEDs + keyboard strip
      ctx.fillStyle = Math.sin(t * 4 + p.x) > 0 ? '#22c55e' : '#14532d';
      ctx.beginPath(); ctx.arc(16, p.h - 10, 3.2, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = Math.sin(t * 6 + p.y) > 0.2 ? '#f59e0b' : '#78350f';
      ctx.beginPath(); ctx.arc(26, p.h - 10, 3.2, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#475569';
      this.roundRect(ctx, 38, p.h - 14, Math.max(16, p.w - 50), 8, 3);
      ctx.fill();
    } else if (p.kind === 'planter') {
      ctx.fillStyle = '#5c4033';
      ctx.strokeStyle = '#090f1a';
      ctx.lineWidth = 2.2;
      this.roundRect(ctx, 7, 7, p.w - 14, p.h - 14, 6);
      ctx.fill();
      ctx.stroke();
      // Layered botanical leaves
      const leaves: Array<[number, number, number, string]> = [
        [p.w * 0.3, p.h * 0.5, 14, '#059669'],
        [p.w * 0.65, p.h * 0.48, 16, '#059669'],
        [p.w * 0.46, p.h * 0.42, 13, '#10b981'],
        [p.w * 0.35, p.h * 0.38, 8, '#34d399'],
      ];
      for (const [lx, ly, lr, lc] of leaves) {
        ctx.fillStyle = lc;
        ctx.strokeStyle = '#064e3b';
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.arc(lx, ly, lr, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
      // Small bright flower buds
      ctx.fillStyle = '#fde047';
      ctx.beginPath(); ctx.arc(p.w * 0.64, p.h * 0.38, 3.5, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#fbcfe8';
      ctx.beginPath(); ctx.arc(p.w * 0.28, p.h * 0.6, 3, 0, Math.PI * 2); ctx.fill();
    } else if (p.kind === 'bed') {
      // Crisp pillow with seam crease
      ctx.fillStyle = '#f8fafc';
      ctx.strokeStyle = '#090f1a';
      ctx.lineWidth = 2.2;
      this.roundRect(ctx, 7, 9, 26, p.h - 18, 6);
      ctx.fill();
      ctx.stroke();
      // Folded teal medical blanket
      ctx.fillStyle = p.accent ?? '#14b8a6';
      this.roundRect(ctx, 38, 7, p.w - 45, p.h - 14, 6);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#99f6e4';
      ctx.fillRect(40, 9, 10, p.h - 18);
    } else if (p.kind === 'tank') {
      // Steel end caps + glowing glass tube
      ctx.fillStyle = '#0e1624';
      this.roundRect(ctx, 10, 12, p.w - 20, p.h - 24, 12);
      ctx.fill();
      ctx.fillStyle = p.accent ?? '#10b981';
      ctx.globalAlpha = 0.72;
      this.roundRect(ctx, 13, 16, p.w - 26, p.h - 32, 10);
      ctx.fill();
      ctx.globalAlpha = 1;
      // Floating glowing bio-orb silhouette
      ctx.fillStyle = 'rgba(226, 252, 240, 0.55)';
      ctx.beginPath();
      ctx.arc(p.w / 2, p.h / 2 + Math.sin(t * 2.2 + p.x) * 6, 10, 0, Math.PI * 2);
      ctx.fill();
      // Animated rising bubbles
      ctx.fillStyle = 'rgba(255,255,255,0.7)';
      for (let b = 0; b < 4; b++) {
        const by = p.h - 20 - ((t * 28 + b * 18) % (p.h - 42));
        ctx.beginPath();
        ctx.arc(22 + b * 10, by, 2.5 + (b % 2), 0, Math.PI * 2);
        ctx.fill();
      }
      // Glass specular bar
      ctx.fillStyle = 'rgba(255,255,255,0.28)';
      ctx.fillRect(17, 18, 6, p.h - 36);
      // Bolted steel end caps
      ctx.fillStyle = '#475569';
      ctx.strokeStyle = '#090f1a';
      ctx.lineWidth = 2.5;
      this.roundRect(ctx, 6, 4, p.w - 12, 12, 4); ctx.fill(); ctx.stroke();
      this.roundRect(ctx, 6, p.h - 16, p.w - 12, 12, 4); ctx.fill(); ctx.stroke();
    } else if (p.kind === 'crate') {
      // Cross-braced cargo crate with iron corners
      ctx.strokeStyle = '#431407';
      ctx.lineWidth = 3.5;
      ctx.strokeRect(10, 10, p.w - 20, p.h - 20);
      ctx.beginPath();
      ctx.moveTo(10, 10); ctx.lineTo(p.w - 10, p.h - 10);
      ctx.moveTo(p.w - 10, 10); ctx.lineTo(10, p.h - 10);
      ctx.stroke();
      ctx.fillStyle = p.accent ?? '#f59e0b';
      ctx.fillRect(6, 6, 12, 6);
      ctx.fillRect(p.w - 18, p.h - 12, 12, 6);
    } else if (p.kind === 'shelf') {
      for (let i = 0; i < 4; i++) {
        ctx.fillStyle = i % 2 === 0 ? (p.accent ?? '#8b5cf6') : '#38bdf8';
        ctx.strokeStyle = '#090f1a';
        ctx.lineWidth = 2;
        this.roundRect(ctx, 12 + i * 26, 12, 20, p.h - 24, 4);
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
      ctx.lineWidth = 3.5;
      ctx.beginPath();
      ctx.arc(0, 0, 34 + pulse * 6, 0, Math.PI * 2);
      ctx.stroke();
    }

    ctx.fillStyle = 'rgba(2, 6, 23, 0.48)';
    ctx.beginPath();
    ctx.ellipse(0, 10, 26, 12, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.rotate(-0.65);
    ctx.fillStyle = suit.shade;
    this.roundRect(ctx, -20, -14, 40, 28, 12);
    ctx.fill();
    ctx.fillStyle = suit.body;
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 2.5;
    this.roundRect(ctx, -19, -15, 34, 24, 11);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#94a3b8';
    this.roundRect(ctx, -2, -10, 15, 11, 5);
    ctx.fill();

    ctx.rotate(0.65);
    ctx.fillStyle = body.scanned ? '#38bdf8' : `rgba(245, 158, 11, ${(0.55 + pulse * 0.45).toFixed(2)})`;
    ctx.beginPath();
    ctx.arc(0, -22, 6, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = body.scanned ? 'rgba(56, 189, 248, 0.55)' : 'rgba(245, 158, 11, 0.5)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(0, -22, 8 + pulse * 8, 0, Math.PI * 2);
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
    disguiseTarget?: Player
  ): void {
    const visualPlayer = disguiseTarget ?? p.disguiseLook ?? p;
    const suit = SUIT_PALETTES[visualPlayer.suitIndex] ?? SUIT_PALETTES[0];
    const moving = Math.hypot(p.vx, p.vy) > 12;
    const ghost = !p.alive;
    const lungeOffset = p.lungeTimer > 0 ? Math.sin((p.lungeTimer / 0.24) * Math.PI) * 18 : 0;

    ctx.save();
    ctx.translate(p.x + p.lungeDirX * lungeOffset, p.y + p.lungeDirY * lungeOffset);
    if (ghost) {
      ctx.globalAlpha = 0.48 + 0.08 * Math.sin(t * 4 + p.breathPhase);
      ctx.translate(0, Math.sin(t * 3.5 + p.breathPhase) * 5 - 4);
    }
    if (p.inVentId && p.id === local?.id) ctx.globalAlpha = 0.5;

    if (p.visualTaskTimer > 0 && !disguiseTarget && !p.disguiseLook) {
      ctx.strokeStyle = '#22c55e';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(0, 0, 32 + Math.sin(t * 10) * 5, 0, Math.PI * 2);
      ctx.stroke();
    }

    if (isEliminateTarget) {
      ctx.strokeStyle = '#ef4444';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(0, 0, 32, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Contact shadow skewed subtly with velocity
    ctx.fillStyle = ghost ? 'rgba(56, 189, 248, 0.22)' : 'rgba(2, 6, 23, 0.42)';
    ctx.beginPath();
    ctx.ellipse(-p.vx * 0.012, 20, ghost ? 15 : 19, 8, 0, 0, Math.PI * 2);
    ctx.fill();

    // Dynamic lean into walk direction + breathing squash/stretch
    if (!moving && !ghost) {
      const breath = Math.sin(p.breathPhase) * 0.036;
      ctx.scale(1 - breath * 0.65, 1 + breath);
    } else if (moving && !ghost) {
      const lean = Math.max(-0.1, Math.min(0.1, p.vx / 2200));
      ctx.rotate(lean);
    }

    // Shapeshifter disguise rendering (shows target suit/visor/name/hat to others)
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

    // Clean floating nameplate with thick rounded black outline (matches classic style)
    const isAllyImp = local?.role === 'IMPOSTOR' && p.role === 'IMPOSTOR' && !p.isLocal && !disguiseTarget && !p.disguiseLook;
    ctx.globalAlpha = ghost ? 0.85 : 1;
    ctx.font = '800 13.5px ui-rounded, system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const label = showColorblindLabels ? `${visualPlayer.name} [${suit.name}]` : visualPlayer.name;
    const textColor = isAllyImp ? '#ff4d4d' : '#ffffff';
    const nameY = visualPlayer.hat === 'none' ? -43 : -49;

    if (visualPlayer.badgeStyle === 'solid' || visualPlayer.badgeStyle === 'glow') {
      const tw = ctx.measureText(label).width + 14;
      ctx.fillStyle = visualPlayer.badgeStyle === 'glow' ? '#0f766e' : '#0f172a';
      ctx.strokeStyle = visualPlayer.badgeStyle === 'glow' ? '#fde047' : '#090f1a';
      ctx.lineWidth = 2.4;
      this.roundRect(ctx, -tw / 2, nameY - 10, tw, 20, 6);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = textColor;
      ctx.fillText(label, 0, nameY);
    } else {
      ctx.lineJoin = 'round';
      ctx.miterLimit = 2;
      ctx.lineWidth = 4.6;
      ctx.strokeStyle = '#000000';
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
    const bob = floating ? 0 : Math.abs(Math.sin(walkPhase)) * 3.8;
    const legSwing = floating ? 0 : Math.sin(walkPhase) * 7;
    const armSwing = floating ? 0.15 : -Math.sin(walkPhase) * 5.5;

    ctx.save();
    ctx.translate(x, y - bob);
    ctx.scale(dir, 1);

    // 1. Contoured Life-Support Backpack with vent glow
    ctx.fillStyle = suit.shade;
    ctx.strokeStyle = '#090f1a';
    ctx.lineWidth = 3;
    this.roundRect(ctx, -25, -13, 14, 27, 6);
    ctx.fill();
    ctx.stroke();
    // Backpack rim highlight & mini status LED
    ctx.fillStyle = suit.body;
    this.roundRect(ctx, -23, -11, 9, 13, 3);
    ctx.fill();
    ctx.fillStyle = isMoving ? '#4ade80' : '#38bdf8';
    ctx.fillRect(-20, 6, 4, 4);

    // 2. Chunky Boots (back leg first) or Ghost Wispy Tail
    if (!floating) {
      // Back leg + sole tread
      ctx.fillStyle = suit.shade;
      ctx.strokeStyle = '#090f1a';
      ctx.lineWidth = 3;
      this.roundRect(ctx, -12 - legSwing * 0.45, 9, 11, 13, 5);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#1e293b';
      ctx.fillRect(-11 - legSwing * 0.45, 18, 9, 4);

      // Front leg + sole tread
      ctx.fillStyle = suit.body;
      this.roundRect(ctx, 1 + legSwing * 0.45, 9, 11, 13, 5);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#1e293b';
      ctx.fillRect(2 + legSwing * 0.45, 18, 9, 4);
    }

    // 3. Sculpted Spacesuit Torso & Dome Helmet (one organic tapered silhouette)
    this.traceSuitSilhouette(ctx, floating);
    ctx.fillStyle = suit.shade;
    ctx.fill();

    // Inner bright body layer (cel-shaded shadow along lower-left curve)
    ctx.save();
    ctx.clip();
    ctx.fillStyle = suit.body;
    ctx.beginPath();
    ctx.ellipse(3, -5, 18, 22, 0, 0, Math.PI * 2);
    ctx.fill();

    // Soft bright top crown sheen
    ctx.fillStyle = suit.highlight;
    ctx.globalAlpha = 0.55;
    ctx.beginPath();
    ctx.ellipse(-4, -18, 9, 4.5, -0.25, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;

    // Utility Belt & Buckle separating chest from boots
    if (!floating) {
      ctx.fillStyle = '#1e293b';
      ctx.fillRect(-18, 8, 36, 6);
      ctx.fillStyle = '#cbd5e1';
      ctx.fillRect(0, 7.5, 8, 7);
      ctx.strokeStyle = '#090f1a';
      ctx.lineWidth = 1.6;
      ctx.strokeRect(0, 7.5, 8, 7);
    }
    ctx.restore();

    // Crisp outer ink stroke around whole suit (re-trace since restore() does not restore paths)
    this.traceSuitSilhouette(ctx, floating);
    ctx.strokeStyle = '#090f1a';
    ctx.lineWidth = 3.2;
    ctx.stroke();

    // 4. Curved Bubble Helmet Visor with bounce light & dual glints
    ctx.fillStyle = '#090f1a';
    this.roundRect(ctx, -3, -15, 24, 15, 7.5);
    ctx.fill();
    const vg = ctx.createLinearGradient(0, -14, 18, 0);
    vg.addColorStop(0, tint.top);
    vg.addColorStop(0.5, tint.mid);
    vg.addColorStop(1, tint.deep);
    ctx.fillStyle = vg;
    this.roundRect(ctx, -0.5, -12.5, 19, 10, 5);
    ctx.fill();
    // Primary specular crescent + tiny star glint
    ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
    this.roundRect(ctx, 2, -10.5, 9, 3.2, 1.6);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(14, -8.5, 1.7, 0, Math.PI * 2);
    ctx.fill();

    // 5. Colorblind-friendly Chest Emblem (above belt)
    this.drawEmblem(ctx, suit.emblem, -5, 3, suit.id === 'chalk' ? '#0f172a' : '#ffffff');

    // 6. Subtle Animated Side Glove/Arm swinging with walk cycle
    if (!floating) {
      ctx.fillStyle = suit.body;
      ctx.strokeStyle = '#090f1a';
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.arc(-11 + armSwing * 0.45, 7, 4.8, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    // 7. Signature Top Accessory or Selected Hat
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
      ctx.bezierCurveTo(-17, -26, 17, -26, 17, -4);
      ctx.lineTo(17, 13);
      ctx.quadraticCurveTo(12, 20, 6, 13);
      ctx.quadraticCurveTo(0, 21, -6, 13);
      ctx.quadraticCurveTo(-12, 20, -17, 13);
      ctx.closePath();
    } else {
      ctx.moveTo(-17, -4);
      ctx.bezierCurveTo(-17, -26, 17, -26, 17, -4);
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
    ctx.fillStyle = color;
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.6;
    switch (emblem) {
      case 'triangle':
        ctx.beginPath(); ctx.moveTo(0, -4.5); ctx.lineTo(4.5, 4); ctx.lineTo(-4.5, 4); ctx.closePath(); ctx.fill(); break;
      case 'diamond':
        ctx.beginPath(); ctx.moveTo(0, -5); ctx.lineTo(4.5, 0); ctx.lineTo(0, 5); ctx.lineTo(-4.5, 0); ctx.closePath(); ctx.fill(); break;
      case 'circle':
        ctx.beginPath(); ctx.arc(0, 0, 4, 0, Math.PI * 2); ctx.fill(); break;
      case 'square':
        ctx.fillRect(-3.8, -3.8, 7.6, 7.6); break;
      case 'star':
        ctx.beginPath();
        for (let i = 0; i < 5; i++) {
          const a = (i * 4 * Math.PI) / 5 - Math.PI / 2;
          if (i === 0) ctx.moveTo(Math.cos(a) * 4.8, Math.sin(a) * 4.8);
          else ctx.lineTo(Math.cos(a) * 4.8, Math.sin(a) * 4.8);
        }
        ctx.closePath(); ctx.fill(); break;
      case 'hexagon':
        ctx.beginPath();
        for (let i = 0; i < 6; i++) {
          const a = (i * Math.PI) / 3;
          if (i === 0) ctx.moveTo(Math.cos(a) * 4.5, Math.sin(a) * 4.5);
          else ctx.lineTo(Math.cos(a) * 4.5, Math.sin(a) * 4.5);
        }
        ctx.closePath(); ctx.fill(); break;
      case 'cross':
        ctx.fillRect(-1.6, -4.5, 3.2, 9); ctx.fillRect(-4.5, -1.6, 9, 3.2); break;
      case 'ring':
        ctx.beginPath(); ctx.arc(0, 0, 3.6, 0, Math.PI * 2); ctx.stroke(); break;
      case 'chevron':
        ctx.beginPath(); ctx.moveTo(-4, 2); ctx.lineTo(0, -3); ctx.lineTo(4, 2); ctx.stroke(); break;
      case 'bars':
        ctx.fillRect(-4, -3.2, 8, 2); ctx.fillRect(-4, 1.2, 8, 2); break;
    }
    ctx.restore();
  }

  private drawAccessory(ctx: CanvasRenderingContext2D, acc: SuitAccessory, accent: string): void {
    ctx.save();
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 2;
    switch (acc) {
      case 'antenna':
        ctx.beginPath(); ctx.moveTo(-2, -22); ctx.lineTo(-2, -31); ctx.stroke();
        ctx.fillStyle = '#fde047'; ctx.beginPath(); ctx.arc(-2, -32, 3.5, 0, Math.PI * 2); ctx.fill(); ctx.stroke(); break;
      case 'crown':
        ctx.fillStyle = '#facc15';
        ctx.beginPath(); ctx.moveTo(-9, -20); ctx.lineTo(-10, -29); ctx.lineTo(-4, -24); ctx.lineTo(0, -31);
        ctx.lineTo(4, -24); ctx.lineTo(10, -29); ctx.lineTo(9, -20); ctx.closePath(); ctx.fill(); ctx.stroke(); break;
      case 'sprout':
        ctx.strokeStyle = '#16a34a'; ctx.lineWidth = 2.5;
        ctx.beginPath(); ctx.moveTo(0, -22); ctx.lineTo(0, -29); ctx.stroke();
        ctx.fillStyle = '#4ade80';
        ctx.beginPath(); ctx.ellipse(-5, -30, 5, 2.8, -0.4, 0, Math.PI * 2);
        ctx.ellipse(5, -30, 5, 2.8, 0.4, 0, Math.PI * 2); ctx.fill(); break;
      case 'halo':
        ctx.strokeStyle = '#fde047'; ctx.lineWidth = 2.8;
        ctx.beginPath(); ctx.ellipse(0, -29, 10, 3.2, 0, 0, Math.PI * 2); ctx.stroke(); break;
      case 'cap':
        ctx.fillStyle = '#f8fafc'; ctx.beginPath(); ctx.arc(0, -19, 12, Math.PI, 0); ctx.fill(); ctx.stroke();
        ctx.fillRect(2, -21, 14, 4); ctx.strokeRect(2, -21, 14, 4); break;
      case 'goggles':
        ctx.fillStyle = '#334155'; this.roundRect(ctx, -12, -25, 24, 6, 3); ctx.fill(); ctx.stroke();
        ctx.fillStyle = '#38bdf8'; ctx.beginPath(); ctx.arc(-5, -22, 4, 0, Math.PI * 2); ctx.arc(5, -22, 4, 0, Math.PI * 2); ctx.fill(); break;
      case 'headset':
        ctx.strokeStyle = '#1e293b'; ctx.lineWidth = 3;
        ctx.beginPath(); ctx.arc(0, -10, 17, Math.PI * 1.15, Math.PI * 1.85); ctx.stroke();
        ctx.fillStyle = '#14b8a6'; ctx.beginPath(); ctx.arc(-16, -6, 4.5, 0, Math.PI * 2); ctx.fill(); break;
      case 'band':
        ctx.fillStyle = accent; ctx.fillRect(-15, -20, 30, 5); ctx.strokeRect(-15, -20, 30, 5); break;
      case 'crest':
        ctx.fillStyle = '#38bdf8'; ctx.beginPath(); ctx.moveTo(-5, -22); ctx.lineTo(0, -32); ctx.lineTo(6, -22); ctx.closePath(); ctx.fill(); ctx.stroke(); break;
      case 'beanie':
        ctx.fillStyle = '#1e293b'; ctx.beginPath(); ctx.arc(0, -19, 13, Math.PI, 0); ctx.fill(); ctx.stroke();
        ctx.fillStyle = accent; ctx.beginPath(); ctx.arc(0, -32, 3.6, 0, Math.PI * 2); ctx.fill(); break;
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
      ctx.font = '800 13px ui-rounded, system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.strokeStyle = 'rgba(15, 23, 42, 0.9)';
      ctx.lineWidth = 3;
      ctx.strokeText(c.text, c.x, c.y);
      ctx.fillStyle = c.color;
      ctx.fillText(c.text, c.x, c.y);
      ctx.restore();
    }
  }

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
    sCtx.fillStyle = lightsOut ? 'rgba(3, 6, 12, 0.96)' : 'rgba(5, 9, 18, 0.86)';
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

    const grad = sCtx.createRadialGradient(px, py, radius * 0.18, px, py, radius);
    grad.addColorStop(0, 'rgba(0,0,0,1)');
    grad.addColorStop(0.75, 'rgba(0,0,0,0.92)');
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    sCtx.fillStyle = grad;
    sCtx.fill();
    sCtx.restore();

    this.ctx.drawImage(this.shadowCanvas, 0, 0, this.width, this.height);
  }

  private drawEdgePointers(ctx: CanvasRenderingContext2D, engine: GameEngine, local: Player, zoom: number, t: number): void {
    let targetX: number | null = null;
    let targetY: number | null = null;
    let color = '#fbbf24';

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
    const orbit = Math.min(this.width, this.height) * 0.24 + Math.sin(t * 5) * 4;
    const ax = this.width / 2 + Math.cos(ang) * orbit;
    const ay = this.height / 2 + Math.sin(ang) * orbit;

    ctx.save();
    ctx.translate(ax, ay);
    ctx.rotate(ang);
    ctx.fillStyle = color;
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(11, 0);
    ctx.lineTo(-7, -7);
    ctx.lineTo(-4, 0);
    ctx.lineTo(-7, 7);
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

  getWorldScale(): { worldW: number; worldH: number; offset: number } {
    return { worldW: WORLD_W, worldH: WORLD_H, offset: this.worldOffset };
  }
}
