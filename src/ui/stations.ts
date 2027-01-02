import { GameEngine } from '../game/engine';
import { CAMERAS, CORRIDORS, ROOMS, WORLD_H, WORLD_W, getRoomAt } from '../game/mapData';
import { GameRenderer } from '../game/renderer';
import { iconSvg } from './icons';

/**
 * Interactive station surveillance viewer (live Security Cameras) and
 * Admin Sensor Table (live anonymous room occupancy pips).
 */
export class StationConsolesOverlay {
  private el: HTMLDivElement;
  private titleEl: HTMLElement;
  private camWrap: HTMLElement;
  private adminWrap: HTMLElement;
  private camCanvas: HTMLCanvasElement;
  private adminCanvas: HTMLCanvasElement;
  private camLabel: HTMLElement;
  private mode: 'security' | 'admin' | null = null;
  private camIdx = 0;
  private commsDown = false;
  private onClose: () => void;
  private onSwitchCam: () => void;

  constructor(parent: HTMLElement, onClose: () => void, onSwitchCam: () => void) {
    this.onClose = onClose;
    this.onSwitchCam = onSwitchCam;

    this.el = document.createElement('div');
    this.el.className = 'modal-backdrop hidden';
    this.el.setAttribute('role', 'dialog');
    this.el.setAttribute('aria-modal', 'true');
    this.el.setAttribute('aria-label', 'Station console');
    this.el.innerHTML = `
      <div class="console-card">
        <div class="modal-header">
          <span class="modal-title" data-title>SECURITY FEED</span>
          <button type="button" class="icon-btn" data-close aria-label="Close console">${iconSvg('close', 20)}</button>
        </div>

        <div class="cam-panel hidden" data-cam-wrap>
          <div class="cam-frame">
            <canvas class="cam-canvas" width="600" height="360"></canvas>
            <div class="cam-hud">
              <span class="cam-rec"><i class="rec-dot"></i>REC</span>
              <span data-cam-label>CAM 01</span>
            </div>
          </div>
          <div class="cam-controls">
            <button type="button" class="btn-chunky btn-steel" data-prev-cam>PREV</button>
            <div class="cam-pills">
              ${CAMERAS.map((_, i) => `<button type="button" class="mini-tab ${i === 0 ? 'is-active' : ''}" data-cam-idx="${i}">C${i + 1}</button>`).join('')}
            </div>
            <button type="button" class="btn-chunky btn-steel" data-next-cam>NEXT</button>
          </div>
          <div class="admin-note">Use Arrow Left/Right to cycle cameras, Escape to close.</div>
        </div>

        <div class="admin-panel hidden" data-admin-wrap>
          <canvas class="admin-canvas" width="720" height="456"></canvas>
          <div class="admin-note">Live room counts (names hidden, includes downed bodies). Press Esc to close.</div>
        </div>
      </div>
    `;
    parent.appendChild(this.el);

    this.titleEl = this.el.querySelector('[data-title]')!;
    this.camWrap = this.el.querySelector('[data-cam-wrap]')!;
    this.adminWrap = this.el.querySelector('[data-admin-wrap]')!;
    this.camCanvas = this.el.querySelector('.cam-canvas')!;
    this.adminCanvas = this.el.querySelector('.admin-canvas')!;
    this.camLabel = this.el.querySelector('[data-cam-label]')!;

    this.el.querySelector('[data-close]')?.addEventListener('click', () => this.close());
    this.el.addEventListener('click', (e) => {
      if (e.target === this.el) this.close();
    });
    this.el.querySelector('[data-prev-cam]')?.addEventListener('click', () => this.stepCamera(-1));
    this.el.querySelector('[data-next-cam]')?.addEventListener('click', () => this.stepCamera(1));
    this.el.querySelectorAll('[data-cam-idx]').forEach((b) => {
      b.addEventListener('click', () => {
        this.camIdx = Number((b as HTMLElement).dataset.camIdx);
        this.syncCamPills();
        if (!this.commsDown) this.onSwitchCam();
      });
    });
  }

  stepCamera(delta: number): void {
    if (this.mode !== 'security') return;
    this.camIdx = (this.camIdx + delta + CAMERAS.length) % CAMERAS.length;
    this.syncCamPills();
    if (!this.commsDown) this.onSwitchCam();
  }

  private syncCamPills(): void {
    this.el.querySelectorAll('[data-cam-idx]').forEach((b) => {
      const idx = Number((b as HTMLElement).dataset.camIdx);
      b.classList.toggle('is-active', idx === this.camIdx);
    });
  }

  get isOpen(): boolean {
    return this.mode !== null;
  }

  get isSecurityOpen(): boolean {
    return this.mode === 'security';
  }

  open(kind: 'security' | 'admin'): void {
    if (this.mode === 'security' && kind !== 'security') {
      this.onClose();
    }
    this.mode = kind;
    this.titleEl.textContent = kind === 'security' ? 'SECURITY CAMERAS' : 'ADMIN SENSOR TABLE';
    this.camWrap.classList.toggle('hidden', kind !== 'security');
    this.adminWrap.classList.toggle('hidden', kind !== 'admin');
    this.el.classList.remove('hidden');
  }

  close(): void {
    if (!this.mode) return;
    this.mode = null;
    this.el.classList.add('hidden');
    this.onClose();
  }

  draw(engine: GameEngine, renderer: GameRenderer, nowMs: number): void {
    if (!this.mode) return;
    const commsDown = engine.sabotage?.id === 'comms';
    this.commsDown = commsDown;
    if (this.mode === 'security') {
      if (commsDown) {
        const ctx = this.camCanvas.getContext('2d');
        if (ctx) {
          ctx.fillStyle = '#090f1a';
          ctx.fillRect(0, 0, this.camCanvas.width, this.camCanvas.height);
          ctx.fillStyle = '#ef4444';
          ctx.font = '900 28px ui-rounded, system-ui, sans-serif';
          ctx.textAlign = 'center';
          ctx.fillText('COMMS OFFLINE', this.camCanvas.width / 2, this.camCanvas.height / 2);
        }
        this.camLabel.textContent = 'NO SIGNAL';
        return;
      }
      const cam = CAMERAS[this.camIdx] ?? CAMERAS[0];
      this.camLabel.textContent = cam.label;
      renderer.renderCameraFeed(this.camCanvas, cam, engine, nowMs);
      return;
    }

    const ctx = this.adminCanvas.getContext('2d');
    if (!ctx) return;
    if (commsDown) {
      ctx.fillStyle = '#090f1a';
      ctx.fillRect(0, 0, this.adminCanvas.width, this.adminCanvas.height);
      ctx.fillStyle = '#ef4444';
      ctx.font = '900 32px ui-rounded, system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('COMMS OFFLINE', this.adminCanvas.width / 2, this.adminCanvas.height / 2);
      return;
    }
    const w = this.adminCanvas.width;
    const h = this.adminCanvas.height;
    const sx = w / WORLD_W;
    const sy = h / WORLD_H;

    ctx.fillStyle = '#08101c';
    ctx.fillRect(0, 0, w, h);

    ctx.fillStyle = '#1e2c40';
    for (const c of CORRIDORS) ctx.fillRect(c.x * sx, c.y * sy, c.w * sx, c.h * sy);

    // Count living players + uncollected bodies inside each room (anonymous!)
    const counts = new Map<string, number>();
    for (const p of engine.players) {
      if (!p.alive || p.inVentId) continue;
      const rm = getRoomAt(p.x, p.y);
      if (rm) counts.set(rm.id, (counts.get(rm.id) ?? 0) + 1);
    }
    for (const b of engine.bodies) {
      const rm = getRoomAt(b.x, b.y);
      if (rm) counts.set(rm.id, (counts.get(rm.id) ?? 0) + 1);
    }

    for (const rm of ROOMS) {
      const count = counts.get(rm.id) ?? 0;
      ctx.fillStyle = count > 0 ? '#1f3a52' : '#1b2838';
      ctx.strokeStyle = count > 0 ? '#2dd4bf' : '#475569';
      ctx.lineWidth = 2;
      ctx.fillRect(rm.rect.x * sx, rm.rect.y * sy, rm.rect.w * sx, rm.rect.h * sy);
      ctx.strokeRect(rm.rect.x * sx, rm.rect.y * sy, rm.rect.w * sx, rm.rect.h * sy);

      ctx.fillStyle = '#e2e8f0';
      ctx.font = '800 12px ui-rounded, system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(rm.name, (rm.rect.x + rm.rect.w / 2) * sx, (rm.rect.y + 28) * sy + 4);

      if (count > 0) {
        // Anonymous occupancy pips wrapped to 2 rows when crowded, clamped inside room width
        const rows = count > 6 ? 2 : 1;
        const cols = Math.ceil(count / rows);
        const maxW = Math.max(24, rm.rect.w * sx - 28);
        const spacing = cols > 1 ? Math.min(18, maxW / (cols - 1)) : 0;
        const centerX = (rm.rect.x + rm.rect.w / 2) * sx;
        const baseY = (rm.rect.y + rm.rect.h / 2) * sy + (rows === 2 ? -2 : 6);
        for (let i = 0; i < count; i++) {
          const r = Math.floor(i / cols);
          const c = i % cols;
          const rowCount = r === rows - 1 ? count - r * cols : cols;
          const rowStartX = centerX - ((rowCount - 1) * spacing) / 2;
          ctx.fillStyle = '#22c55e';
          ctx.beginPath();
          ctx.arc(rowStartX + c * spacing, baseY + r * 15, 6.5, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = '#052e16';
          ctx.lineWidth = 2;
          ctx.stroke();
        }
        ctx.fillStyle = '#86efac';
        ctx.font = '900 12px ui-rounded, system-ui, sans-serif';
        ctx.fillText(`x${count}`, centerX, baseY + (rows - 1) * 15 + 22);
      }
    }
  }

  destroy(): void {
    this.el.remove();
  }
}
