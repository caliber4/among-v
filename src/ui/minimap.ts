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
          <span><i class="dot dot-call"></i>Emergency</span>
          <span><i class="dot dot-console"></i>Cams / Admin</span>
          <span><i class="dot dot-alert"></i>Sabotage</span>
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

      ctx.fillStyle = 'rgba(241, 245, 249, 0.88)';
      ctx.font = '700 13px ui-rounded, system-ui, sans-serif';
      ctx.textAlign = 'center';
      const labelY =
        rm.id === 'atrium'
          ? (rm.rect.y + 34) * sy + 4
          : (rm.rect.y + rm.rect.h / 2) * sy + 4;
      ctx.fillText(rm.name, (rm.rect.x + rm.rect.w / 2) * sx, labelY);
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

    // Local player tasks
    const local = engine.localPlayer;
    if (local && local.role === 'CREW') {
      for (const tk of local.tasks) {
        if (tk.completed) continue;
        const st = TASK_STATIONS.find((s) => s.id === tk.stationId);
        if (!st) continue;
        ctx.fillStyle = '#fbbf24';
        ctx.beginPath();
        ctx.arc(st.x * sx, st.y * sy, 6 + pulse * 3, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#0f172a';
        ctx.lineWidth = 1.8;
        ctx.stroke();
      }
    }

    // Active sabotage marker
    if (engine.sabotage) {
      const fx = engine.sabotage.fixX * sx;
      const fy = engine.sabotage.fixY * sy;
      ctx.strokeStyle = '#ef4444';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(fx, fy, 10 + pulse * 8, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = '#ef4444';
      ctx.beginPath();
      ctx.arc(fx, fy, 6, 0, Math.PI * 2);
      ctx.fill();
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
