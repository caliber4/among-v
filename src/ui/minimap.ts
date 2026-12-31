import { GameEngine } from '../game/engine';
import {
  CONSOLES,
  CORRIDORS,
  EMERGENCY_POS,
  ROOMS,
  TASK_STATIONS,
  WORLD_H,
  WORLD_W,
} from '../game/mapData';
import { iconSvg } from './icons';

/**
 * Interactive station minimap overlay showing rooms, corridors, active task beacons,
 * sabotage alerts, and the local player position.
 */
export class MinimapOverlay {
  private el: HTMLDivElement;
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private visible = false;
  private onClose: () => void;

  constructor(parent: HTMLElement, onClose: () => void) {
    this.onClose = onClose;
    this.el = document.createElement('div');
    this.el.className = 'modal-backdrop hidden';
    this.el.setAttribute('role', 'dialog');
    this.el.setAttribute('aria-modal', 'true');
    this.el.setAttribute('aria-label', 'Aegis Station map dialog');
    this.el.innerHTML = `
      <div class="minimap-card">
        <div class="modal-header">
          <span class="modal-title">AEGIS STATION MAP</span>
          <button type="button" class="icon-btn" data-close aria-label="Close map">${iconSvg('close', 20)}</button>
        </div>
        <canvas class="minimap-canvas" width="720" height="456"></canvas>
        <div class="minimap-legend">
          <span><i class="dot dot-you"></i>You</span>
          <span><i class="dot dot-task"></i>Task</span>
          <span><i class="dot dot-common"></i>Shared</span>
          <span><i class="dot dot-visual"></i>Visual</span>
          <span><i class="dot dot-call"></i>Emergency</span>
          <span><i class="dot dot-cam"></i>Cameras</span>
          <span><i class="dot dot-admin"></i>Admin</span>
          <span><i class="dot dot-alert"></i>Sabotage</span>
          <span class="legend-key">M / ESC to close</span>
        </div>
      </div>
    `;
    parent.appendChild(this.el);
    this.canvas = this.el.querySelector('canvas')!;
    const ctx = this.canvas.getContext('2d');
    if (!ctx) throw new Error('Minimap canvas unavailable');
    this.ctx = ctx;

    this.el.querySelector('[data-close]')?.addEventListener('click', () => this.onClose());
    this.el.addEventListener('click', (e) => {
      if (e.target === this.el) this.onClose();
    });
  }

  get isOpen(): boolean {
    return this.visible;
  }

  toggle(show: boolean): void {
    this.visible = show;
    this.el.classList.toggle('hidden', !show);
  }

  draw(engine: GameEngine, nowMs: number): void {
    if (!this.visible) return;
    const ctx = this.ctx;
    const w = this.canvas.width;
    const h = this.canvas.height;
    const sx = w / WORLD_W;
    const sy = h / WORLD_H;
    const pulse = 0.5 + 0.5 * Math.sin(nowMs / 170);

    ctx.fillStyle = '#0a1220';
    ctx.fillRect(0, 0, w, h);

    // Corridors
    ctx.fillStyle = '#243347';
    for (const c of CORRIDORS) {
      ctx.fillRect(c.x * sx, c.y * sy, c.w * sx, c.h * sy);
    }

    // Rooms
    for (const rm of ROOMS) {
      ctx.fillStyle = '#2f435c';
      ctx.strokeStyle = '#64748b';
      ctx.lineWidth = 2;
      ctx.fillRect(rm.rect.x * sx, rm.rect.y * sy, rm.rect.w * sx, rm.rect.h * sy);
      ctx.strokeRect(rm.rect.x * sx, rm.rect.y * sy, rm.rect.w * sx, rm.rect.h * sy);

      ctx.font = '800 12px ui-rounded, system-ui, sans-serif';
      ctx.textAlign = 'center';
      const labelX = (rm.rect.x + rm.rect.w / 2) * sx;
      const labelY = (rm.rect.y + 32) * sy + 4;
      ctx.lineWidth = 3.5;
      ctx.strokeStyle = 'rgba(9, 15, 26, 0.85)';
      ctx.strokeText(rm.name, labelX, labelY);
      ctx.fillStyle = 'rgba(241, 245, 249, 0.94)';
      ctx.fillText(rm.name, labelX, labelY);
    }

    // Emergency icon
    ctx.fillStyle = '#ef4444';
    ctx.beginPath();
    ctx.arc(EMERGENCY_POS.x * sx, EMERGENCY_POS.y * sy, 7, 0, Math.PI * 2);
    ctx.fill();

    // Console markers (Security Cameras / Admin Sensor Table)
    for (const c of CONSOLES) {
      ctx.fillStyle = c.kind === 'security' ? '#38bdf8' : '#a78bfa';
      ctx.fillRect(c.x * sx - 4, c.y * sy - 4, 8, 8);
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 1.4;
      ctx.strokeRect(c.x * sx - 4, c.y * sy - 4, 8, 8);
    }

    // Local player tasks (normal circle, common diamond, visual ringed green)
    const local = engine.localPlayer;
    if (local && local.role === 'CREW' && engine.sabotage?.id !== 'comms') {
      for (const tk of local.tasks) {
        if (tk.completed) continue;
        const st = TASK_STATIONS.find((s) => s.id === tk.stationId);
        if (!st) continue;
        const tx = st.x * sx;
        const ty = st.y * sy;
        const r = 6 + pulse * 2.5;
        ctx.save();
        if (st.common) {
          ctx.translate(tx, ty);
          ctx.rotate(Math.PI / 4);
          ctx.fillStyle = '#f97316';
          ctx.strokeStyle = '#0f172a';
          ctx.lineWidth = 1.8;
          ctx.fillRect(-r * 0.72, -r * 0.72, r * 1.44, r * 1.44);
          ctx.strokeRect(-r * 0.72, -r * 0.72, r * 1.44, r * 1.44);
        } else {
          ctx.fillStyle = st.visual ? '#22c55e' : '#fbbf24';
          ctx.beginPath();
          ctx.arc(tx, ty, r, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = '#0f172a';
          ctx.lineWidth = 1.8;
          ctx.stroke();
        }
        ctx.restore();
      }
    }

    // Active sabotage markers (supports dual CORE locks A & B)
    if (engine.sabotage) {
      const drawSabDot = (x: number, y: number) => {
        const fx = x * sx;
        const fy = y * sy;
        ctx.strokeStyle = '#ef4444';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(fx, fy, 10 + pulse * 8, 0, Math.PI * 2);
        ctx.stroke();
        ctx.fillStyle = '#ef4444';
        ctx.beginPath();
        ctx.arc(fx, fy, 6, 0, Math.PI * 2);
        ctx.fill();
      };
      if (!engine.sabotage.fixedA) {
        drawSabDot(engine.sabotage.fixX, engine.sabotage.fixY);
      }
      if (!engine.sabotage.fixedB && engine.sabotage.fixBX !== undefined && engine.sabotage.fixBY !== undefined) {
        drawSabDot(engine.sabotage.fixBX, engine.sabotage.fixBY);
      }
    }

    // Local player marker
    if (local) {
      ctx.fillStyle = '#38bdf8';
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(local.x * sx, local.y * sy, 7, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
  }

  destroy(): void {
    this.el.remove();
  }
}
