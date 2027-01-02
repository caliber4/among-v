import { ActionAvailability, HintProgress, Player, SabotageKind } from '../types';
import { GameEngine } from '../game/engine';
import { CONSOLES, CORRIDORS, EMERGENCY_POS, ROOMS, TASK_STATIONS, VENTS, WORLD_H, WORLD_W, getRoomAt, getRoomById, getStationById } from '../game/mapData';
import { profileIframeHtml } from '../net/free4talk';
import { iconSvg, suitPortraitSvg } from './icons';

export interface HudCallbacks {
  onUse: () => void;
  onReport: () => void;
  onScan: () => void;
  onEliminate: () => void;
  onVent: () => void;
  onVentSelect: (target: string) => void;
  onMorphSelect: (targetId: string | null) => void;
  onSabotage: (kind: SabotageKind) => void;
  onToggleMap: () => void;
  onOpenSettings: () => void;
  onOpenHowTo?: () => void;
  onOpenViewers?: () => void;
  onToggleMute: () => void;
  onCycleGhostFollow?: () => void;
  onSelectTask?: (stationId: string | null) => void;
  onJoystick: (x: number, y: number) => void;
}

/**
 * Clean contextual HUD with a compact live corner radar,
 * Medic SCAN, Engineer/Impostor VENT, Door/Lights/Core SABOTAGE,
 * and context-aware first-match hints.
 */
export class HudOverlay {
  private el: HTMLDivElement;
  private taskBarFill: HTMLElement;
  private taskPctEl: HTMLElement;
  private taskListEl: HTMLElement;
  private sabotageBanner: HTMLElement;
  private hintBanner: HTMLElement;
  private sabMenu: HTMLElement;
  private ventMenu: HTMLElement;
  private morphMenu: HTMLElement;
  private btnUse: HTMLButtonElement;
  private btnReport: HTMLButtonElement;
  private btnScan: HTMLButtonElement;
  private btnMorph: HTMLButtonElement;
  private btnElim: HTMLButtonElement;
  private btnVent: HTMLButtonElement;
  private btnSab: HTMLButtonElement;
  private slotMorph: HTMLElement;
  private slotVent: HTMLElement;
  private slotSab: HTMLElement;
  private hudBottomEl: HTMLElement;
  private actionClusterEl: HTMLElement;
  private btnMute: HTMLButtonElement;
  private btnViewers: HTMLButtonElement;
  private viewersBadgeEl: HTMLElement;
  private btnFollow: HTMLButtonElement;
  private aliveChip: HTMLElement;
  private roleChip: HTMLButtonElement;
  private roleTipEl: HTMLElement;
  private taskTitleEl: HTMLElement;
  private roleTipText = 'Finish your tasks or vote out the Impostor.';
  private elimCdEl: HTMLElement;
  private ventCdEl: HTMLElement;
  private morphCdEl: HTMLElement;
  private sabCdEl: HTMLElement;
  private radarWrap: HTMLElement;
  private radarCanvas: HTMLCanvasElement;
  private radarCtx: CanvasRenderingContext2D;
  private joyZone: HTMLElement;
  private joyKnob: HTMLElement;
  private floatStick: HTMLElement;
  private floatKnob: HTMLElement;
  private joystickEnabled = false;
  private joyActive = false;
  private joyPointerId: number | null = null;
  private joyOriginX = 0;
  private joyOriginY = 0;
  private cb: HudCallbacks;
  private tasksCollapsed = typeof window !== 'undefined' && window.innerWidth < 760;
  private hintStartTime = 0;
  private wasAlive = true;
  private ghostHintUntil = 0;
  private muted = false;
  private lastTaskKey = '';
  private lastVentKey = '';
  private lastMorphKey = '';

  constructor(parent: HTMLElement, cb: HudCallbacks) {
    this.cb = cb;
    this.el = document.createElement('div');
    this.el.className = 'hud hidden';
    this.el.innerHTML = `
      <div class="hud-header">
        <div class="hud-top">
          <div class="task-progress-wrap">
            <div class="task-bar-shell">
              <div class="task-bar" title="Current location and crew task progress">
                <div class="task-bar-fill" data-task-fill></div>
                <span class="task-bar-title" data-task-title>ATRIUM</span>
                <span class="task-bar-pct" data-task-pct>CREW 0%</span>
              </div>
              <button type="button" class="task-list-toggle" data-toggle-tasks aria-expanded="${!this.tasksCollapsed}">
                <span>TASKS</span>
                <em class="task-frac" data-task-frac>0/0</em>
              </button>
            </div>
          </div>

          <div class="hud-top-right">
            <span class="alive-chip" data-alive-chip title="Living players">6/6</span>
            <div class="role-slot">
              <button type="button" class="role-chip" data-role-chip aria-expanded="false" title="Tap for role goal">
                <span data-role-text>CREW</span>
                <em class="role-q" aria-hidden="true">?</em>
              </button>
              <div class="role-tip hidden" data-role-tip role="status"></div>
            </div>
            <button type="button" class="hud-icon-btn hud-icon-sm hud-eye-btn" data-viewers aria-label="Who is watching" title="Watching">
              ${iconSvg('eye', 16)}<em class="mini-badge hidden" data-viewers-count>0</em>
            </button>
            <button type="button" class="hud-icon-btn hud-icon-sm" data-howto aria-label="How to play" title="How to play">${iconSvg('help', 16)}</button>
            <button type="button" class="hud-icon-btn" data-mute aria-label="Mute sound" aria-pressed="false">${iconSvg('soundOn', 20)}</button>
            <button type="button" class="hud-icon-btn" data-map aria-label="Station map">${iconSvg('map', 20)}</button>
            <button type="button" class="hud-icon-btn" data-settings aria-label="Settings">${iconSvg('settings', 20)}</button>
          </div>
        </div>

        <div class="sabotage-banner hidden" data-sab-banner></div>
        <ul class="task-checklist ${this.tasksCollapsed ? 'hidden' : ''}" data-task-list></ul>
      </div>

      <button type="button" class="radar-card" data-radar aria-label="Toggle full map">
        <canvas class="radar-canvas" width="168" height="106"></canvas>
        <span class="radar-tag">MAP</span>
      </button>

      <div class="hint-toast hidden" data-hint role="status" aria-live="polite"></div>

      <div class="float-stick hidden" data-float-stick aria-hidden="true">
        <div class="float-stick-knob" data-float-knob></div>
      </div>

      <div class="hud-bottom" data-hud-bottom>
        <div class="joystick-zone hidden" data-joy aria-label="Move joystick">
          <div class="joystick-base">
            <div class="joystick-knob" data-joy-knob></div>
          </div>
        </div>

        <div class="action-cluster" data-action-cluster>
          <button type="button" class="act-btn act-follow hidden" data-follow aria-label="Follow living player">
            ${iconSvg('eye', 22)}<span data-follow-lbl>FOLLOW</span>
          </button>
          <button type="button" class="act-btn act-scan hidden" data-scan disabled aria-label="Medic scan">
            ${iconSvg('shield', 24)}<span>SCAN</span><kbd class="act-key">F</kbd>
          </button>
          <div class="act-slot slot-morph hidden" data-slot-morph>
            <div class="vent-popover hidden" data-morph-menu></div>
            <button type="button" class="act-btn act-morph hidden" data-morph disabled aria-label="Shapeshift morph">
              ${iconSvg('users', 24)}<span>MORPH</span><em class="cd" data-morph-cd></em>
            </button>
          </div>
          <div class="act-slot slot-vent hidden" data-slot-vent>
            <div class="vent-popover hidden" data-vent-menu></div>
            <button type="button" class="act-btn act-vent hidden" data-vent disabled aria-label="Vent">
              ${iconSvg('vent', 26)}<span>VENT</span><em class="cd" data-vent-cd></em><kbd class="act-key">V</kbd>
            </button>
          </div>
          <div class="act-slot slot-sab hidden" data-slot-sab>
            <div class="sab-popover hidden" data-sab-menu>
              <button type="button" class="sab-choice sab-rich" data-sab-kind="lights">${iconSvg('bolt', 16)}<div><strong>LIGHTS</strong><small>Dim crew view</small></div></button>
              <button type="button" class="sab-choice sab-rich" data-sab-kind="reactor">${iconSvg('alert', 16)}<div><strong>CORE</strong><small>2-lock timer</small></div></button>
              <button type="button" class="sab-choice sab-rich" data-sab-kind="comms">${iconSvg('chat', 16)}<div><strong>COMMS</strong><small>Hide cams & bar</small></div></button>
              <button type="button" class="sab-choice sab-rich" data-sab-kind="doors">${iconSvg('shield', 16)}<div><strong>DOORS</strong><small>Seal halls 10s</small></div></button>
            </div>
            <button type="button" class="act-btn act-sab hidden" data-sab disabled aria-label="Sabotage">
              ${iconSvg('sabotage', 26)}<span class="lbl-full">SABOTAGE</span><span class="lbl-short">SAB</span><em class="cd" data-sab-cd></em><kbd class="act-key">G</kbd>
            </button>
          </div>
          <button type="button" class="act-btn act-elim act-primary hidden" data-elim disabled aria-label="Eliminate">
            ${iconSvg('eliminate', 30)}<span>TAG</span><em class="cd" data-elim-cd></em><kbd class="act-key">Q</kbd>
          </button>
          <button type="button" class="act-btn act-report act-primary" data-report disabled aria-label="Report">
            ${iconSvg('report', 30)}<span>REPORT</span><kbd class="act-key">R</kbd>
          </button>
          <button type="button" class="act-btn act-use act-primary" data-use disabled aria-label="Use">
            ${iconSvg('use', 30)}<span data-use-lbl>USE</span><kbd class="act-key">E · SPC</kbd>
          </button>
        </div>
      </div>
    `;
    parent.appendChild(this.el);

    this.taskBarFill = this.el.querySelector('[data-task-fill]')!;
    this.taskPctEl = this.el.querySelector('[data-task-pct]')!;
    this.taskListEl = this.el.querySelector('[data-task-list]')!;
    this.sabotageBanner = this.el.querySelector('[data-sab-banner]')!;
    this.hintBanner = this.el.querySelector('[data-hint]')!;
    this.sabMenu = this.el.querySelector('[data-sab-menu]')!;
    this.ventMenu = this.el.querySelector('[data-vent-menu]')!;
    this.morphMenu = this.el.querySelector('[data-morph-menu]')!;
    this.btnUse = this.el.querySelector('[data-use]')!;
    this.btnReport = this.el.querySelector('[data-report]')!;
    this.btnScan = this.el.querySelector('[data-scan]')!;
    this.btnMorph = this.el.querySelector('[data-morph]')!;
    this.btnElim = this.el.querySelector('[data-elim]')!;
    this.btnVent = this.el.querySelector('[data-vent]')!;
    this.btnSab = this.el.querySelector('[data-sab]')!;
    this.slotMorph = this.el.querySelector('[data-slot-morph]')!;
    this.slotVent = this.el.querySelector('[data-slot-vent]')!;
    this.slotSab = this.el.querySelector('[data-slot-sab]')!;
    this.hudBottomEl = this.el.querySelector('[data-hud-bottom]')!;
    this.actionClusterEl = this.el.querySelector('[data-action-cluster]')!;
    this.btnMute = this.el.querySelector('[data-mute]')!;
    this.btnViewers = this.el.querySelector('[data-viewers]')!;
    this.viewersBadgeEl = this.el.querySelector('[data-viewers-count]')!;
    this.btnFollow = this.el.querySelector('[data-follow]')!;
    this.aliveChip = this.el.querySelector('[data-alive-chip]')!;
    this.roleChip = this.el.querySelector('[data-role-chip]')!;
    this.roleTipEl = this.el.querySelector('[data-role-tip]')!;
    this.taskTitleEl = this.el.querySelector('[data-task-title]')!;
    this.elimCdEl = this.el.querySelector('[data-elim-cd]')!;
    this.ventCdEl = this.el.querySelector('[data-vent-cd]')!;
    this.morphCdEl = this.el.querySelector('[data-morph-cd]')!;
    this.sabCdEl = this.el.querySelector('[data-sab-cd]')!;
    this.radarWrap = this.el.querySelector('[data-radar]')!;
    this.radarCanvas = this.el.querySelector('.radar-canvas')!;
    this.radarCtx = this.radarCanvas.getContext('2d')!;
    this.joyZone = this.el.querySelector('[data-joy]')!;
    this.joyKnob = this.el.querySelector('[data-joy-knob]')!;
    this.floatStick = this.el.querySelector('[data-float-stick]')!;
    this.floatKnob = this.el.querySelector('[data-float-knob]')!;

    this.bind();
  }

  private bindActionButton(btn: HTMLButtonElement, handler: () => void): void {
    let lastPointerAt = 0;
    btn.addEventListener('pointerdown', (e: PointerEvent) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      e.stopPropagation();
      if (btn.disabled) return;
      e.preventDefault();
      lastPointerAt = performance.now();
      handler();
    });
    btn.addEventListener('click', (e: MouseEvent) => {
      e.stopPropagation();
      if (e.detail !== 0 && performance.now() - lastPointerAt < 650) return;
      if (btn.disabled) return;
      handler();
    });
  }

  private bind(): void {
    // Prevent taps on the action cluster or its popovers from starting the canvas floating stick
    this.actionClusterEl.addEventListener('pointerdown', (e) => e.stopPropagation());

    this.bindActionButton(this.btnUse, () => {
      this.closePopovers();
      this.cb.onUse();
    });
    this.bindActionButton(this.btnReport, () => {
      this.closePopovers();
      this.cb.onReport();
    });
    this.bindActionButton(this.btnScan, () => {
      this.closePopovers();
      this.cb.onScan();
    });
    this.bindActionButton(this.btnFollow, () => {
      this.closePopovers();
      this.cb.onCycleGhostFollow?.();
    });
    this.bindActionButton(this.btnElim, () => {
      this.closePopovers();
      this.cb.onEliminate();
    });
    this.roleChip.addEventListener('click', () => {
      const hidden = this.roleTipEl.classList.toggle('hidden');
      this.roleChip.setAttribute('aria-expanded', String(!hidden));
      if (!hidden) this.roleTipEl.textContent = this.roleTipText;
    });
    this.bindActionButton(this.btnMorph, () => {
      this.sabMenu.classList.add('hidden');
      this.ventMenu.classList.add('hidden');
      this.roleTipEl.classList.add('hidden');
      this.roleChip.setAttribute('aria-expanded', 'false');
      this.morphMenu.classList.toggle('hidden');
    });
    let lastMorphPickAt = 0;
    const pickMorph = (target: EventTarget | null) => {
      const btn = (target as HTMLElement | null)?.closest('[data-morph-id]') as HTMLElement | null;
      if (!btn) return false;
      const tid = btn.dataset.morphId!;
      this.morphMenu.classList.add('hidden');
      this.cb.onMorphSelect(tid === 'NONE' ? null : tid);
      return true;
    };
    this.morphMenu.addEventListener('pointerdown', (e: PointerEvent) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      e.stopPropagation();
      if (!pickMorph(e.target)) return;
      e.preventDefault();
      lastMorphPickAt = performance.now();
    });
    this.morphMenu.addEventListener('click', (e: MouseEvent) => {
      e.stopPropagation();
      if (e.detail !== 0 && performance.now() - lastMorphPickAt < 650) return;
      pickMorph(e.target);
    });
    this.bindActionButton(this.btnVent, () => {
      this.sabMenu.classList.add('hidden');
      this.morphMenu.classList.add('hidden');
      this.cb.onVent();
    });
    let lastVentPickAt = 0;
    const pickVent = (target: EventTarget | null) => {
      const btn = (target as HTMLElement | null)?.closest('[data-vent-dest]') as HTMLElement | null;
      if (!btn) return false;
      const dest = btn.dataset.ventDest!;
      this.ventMenu.classList.add('hidden');
      this.cb.onVentSelect(dest);
      return true;
    };
    this.ventMenu.addEventListener('pointerdown', (e: PointerEvent) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      e.stopPropagation();
      if (!pickVent(e.target)) return;
      e.preventDefault();
      lastVentPickAt = performance.now();
    });
    this.ventMenu.addEventListener('click', (e: MouseEvent) => {
      e.stopPropagation();
      if (e.detail !== 0 && performance.now() - lastVentPickAt < 650) return;
      pickVent(e.target);
    });
    this.bindActionButton(this.btnSab, () => this.toggleSabotageMenu());
    this.sabMenu.querySelectorAll('[data-sab-kind]').forEach((b) => {
      this.bindActionButton(b as HTMLButtonElement, () => {
        const kind = (b as HTMLButtonElement).dataset.sabKind as SabotageKind;
        this.sabMenu.classList.add('hidden');
        this.cb.onSabotage(kind);
      });
    });

    this.taskListEl.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest('[data-track-task]') as HTMLButtonElement | null;
      if (!btn) return;
      const stationId = btn.dataset.trackTask!;
      this.cb.onSelectTask?.(stationId);
    });

    this.radarWrap.addEventListener('click', () => this.cb.onToggleMap());
    this.el.querySelector('[data-map]')?.addEventListener('click', () => this.cb.onToggleMap());
    this.el.querySelector('[data-settings]')?.addEventListener('click', () => this.cb.onOpenSettings());
    this.el.querySelector('[data-howto]')?.addEventListener('click', () => this.cb.onOpenHowTo?.());
    this.btnViewers.addEventListener('click', () => this.cb.onOpenViewers?.());
    this.btnMute.addEventListener('click', () => this.cb.onToggleMute());

    const listToggle = this.el.querySelector('[data-toggle-tasks]') as HTMLButtonElement;
    listToggle.addEventListener('click', () => {
      this.tasksCollapsed = !this.tasksCollapsed;
      this.taskListEl.classList.toggle('hidden', this.tasksCollapsed);
      listToggle.setAttribute('aria-expanded', String(!this.tasksCollapsed));
      listToggle.classList.toggle('is-open', !this.tasksCollapsed);
    });
    listToggle.classList.toggle('is-open', !this.tasksCollapsed);

    this.joyZone.addEventListener('pointerdown', (e: PointerEvent) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      if (this.joyPointerId !== null) return;
      e.preventDefault();
      this.joyActive = true;
      this.joyPointerId = e.pointerId;
      const rect = this.joyZone.getBoundingClientRect();
      this.joyOriginX = rect.left + rect.width / 2;
      this.joyOriginY = rect.top + rect.height / 2;
      this.joyZone.setPointerCapture(e.pointerId);
      this.updateJoy(e.clientX, e.clientY);
    });
    this.joyZone.addEventListener('pointermove', (e: PointerEvent) => {
      if (!this.joyActive || e.pointerId !== this.joyPointerId) return;
      this.updateJoy(e.clientX, e.clientY);
    });
    const endJoy = (e: PointerEvent) => {
      if (!this.joyActive || e.pointerId !== this.joyPointerId) return;
      this.resetJoystick();
    };
    this.joyZone.addEventListener('pointerup', endJoy);
    this.joyZone.addEventListener('pointercancel', endJoy);
    this.joyZone.addEventListener('lostpointercapture', endJoy);
  }

  setJoystickEnabled(enabled: boolean): void {
    this.joystickEnabled = enabled;
    this.joyZone.classList.toggle('hidden', !enabled);
    this.hudBottomEl.classList.toggle('has-joystick', enabled);
    if (!enabled) this.resetJoystick();
    if (enabled) this.hideFloatingStick();
  }

  toggleSabotageMenu(): void {
    if (this.btnSab.classList.contains('hidden') || this.btnSab.disabled) return;
    this.ventMenu.classList.add('hidden');
    this.morphMenu.classList.add('hidden');
    this.roleTipEl.classList.add('hidden');
    this.roleChip.setAttribute('aria-expanded', 'false');
    this.sabMenu.classList.toggle('hidden');
  }

  showFloatingStick(originX: number, originY: number, dx: number, dy: number): void {
    this.floatStick.style.left = `${originX}px`;
    this.floatStick.style.top = `${originY}px`;
    this.floatKnob.style.transform = `translate(${dx}px, ${dy}px)`;
    this.floatStick.classList.remove('hidden');
  }

  hideFloatingStick(): void {
    this.floatStick.classList.add('hidden');
    this.floatKnob.style.transform = 'translate(0px, 0px)';
  }

  resetJoystick(): void {
    this.joyPointerId = null;
    this.joyActive = false;
    this.joyKnob.style.transform = 'translate(0px, 0px)';
    this.hideFloatingStick();
    this.cb.onJoystick(0, 0);
  }

  private updateJoy(cx: number, cy: number): void {
    const maxR = typeof window !== 'undefined' && window.innerWidth <= 560 ? 28 : 44;
    const dx = cx - this.joyOriginX;
    const dy = cy - this.joyOriginY;
    const dist = Math.hypot(dx, dy);
    const clamped = Math.min(maxR, dist);
    const nx = dist > 2 ? dx / dist : 0;
    const ny = dist > 2 ? dy / dist : 0;
    this.joyKnob.style.transform = `translate(${nx * clamped}px, ${ny * clamped}px)`;
    this.cb.onJoystick(nx * (clamped / maxR), ny * (clamped / maxR));
  }

  show(visible: boolean): void {
    this.el.classList.toggle('hidden', !visible);
    if (visible) {
      this.hintStartTime = performance.now();
      if (typeof window !== 'undefined' && window.innerWidth < 760) {
        this.tasksCollapsed = true;
        this.taskListEl.classList.add('hidden');
        const toggle = this.el.querySelector('[data-toggle-tasks]') as HTMLButtonElement | null;
        if (toggle) {
          toggle.setAttribute('aria-expanded', 'false');
          toggle.classList.remove('is-open');
        }
      }
    }
    if (!visible) {
      this.closePopovers();
      this.lastVentKey = '';
      this.lastMorphKey = '';
      this.resetJoystick();
    }
  }

  closePopovers(): boolean {
    let closed = false;
    for (const pop of [this.sabMenu, this.morphMenu, this.ventMenu, this.roleTipEl]) {
      if (!pop.classList.contains('hidden')) {
        pop.classList.add('hidden');
        closed = true;
      }
    }
    this.roleChip.setAttribute('aria-expanded', 'false');
    return closed;
  }

  setMuted(muted: boolean): void {
    if (this.muted === muted) return;
    this.muted = muted;
    this.btnMute.innerHTML = iconSvg(muted ? 'soundOff' : 'soundOn', 20);
    this.btnMute.setAttribute('aria-label', muted ? 'Unmute sound' : 'Mute sound');
    this.btnMute.setAttribute('aria-pressed', String(muted));
  }

  update(
    engine: GameEngine,
    local: Player | undefined,
    avail: ActionAvailability,
    hints: HintProgress,
    followed?: Player,
    trackedTaskId: string | null = null
  ): void {
    if (!local) return;
    const followName = followed?.f4tId ? 'WATCH' : followed?.name;
    const activePlayers = engine.players.filter((p) => p.inMatch !== false);
    const viewerCount = engine.players.filter((p) => p.inMatch === false).length;
    const aliveCount = activePlayers.filter((p) => p.alive).length;
    this.aliveChip.textContent = `ALIVE ${aliveCount}/${activePlayers.length}`;
    this.viewersBadgeEl.textContent = String(viewerCount);
    this.viewersBadgeEl.classList.toggle('hidden', viewerCount === 0);
    this.btnViewers.setAttribute('aria-label', `Who is watching (${viewerCount})`);
    this.btnFollow.classList.toggle('hidden', local.alive && local.inMatch !== false);
    if (!local.alive || local.inMatch === false) {
      const fLbl = this.btnFollow.querySelector('span');
      if (fLbl) fLbl.textContent = followName ? followName.slice(0, 7).toUpperCase() : 'FOLLOW';
      this.btnFollow.classList.toggle('is-ready', Boolean(followName));
    }
    const displayedRatio = engine.getDisplayedTaskRatio();
    if (displayedRatio === null) {
      this.taskBarFill.style.width = '0%';
      this.taskPctEl.textContent = engine.sabotage?.id === 'comms' ? 'OFFLINE' : 'CREW ---';
    } else {
      const pct = Math.round(displayedRatio * 100);
      this.taskBarFill.style.width = `${pct}%`;
      this.taskPctEl.textContent = `CREW ${pct}%`;
    }
    const isImp = local.role === 'IMPOSTOR';
    const fracEl = this.el.querySelector('[data-task-frac]');
    if (fracEl) {
      fracEl.classList.toggle('hidden', isImp);
      if (!isImp) {
        fracEl.textContent =
          engine.sabotage?.id === 'comms'
            ? 'COMMS'
            : `${local.tasks.filter((t) => t.completed).length}/${local.tasks.length}`;
      }
    }
    const view = followed ?? local;
    const location = getRoomAt(view.x, view.y)?.name ?? 'CORRIDOR';
    if (this.taskTitleEl.textContent !== location) this.taskTitleEl.textContent = location;
    const isMedic = local.subRole === 'MEDIC';
    const isEng = local.subRole === 'ENGINEER';
    const isNoise = local.subRole === 'NOISEMAKER';
    const isShifter = local.subRole === 'SHAPESHIFTER';

    const isSpectator = local.inMatch === false;
    const roleLabel = isSpectator
      ? 'WATCHING'
      : !local.alive
        ? 'GHOST'
        : isImp
          ? isShifter
            ? 'SHIFTER'
            : 'IMPOSTOR'
          : isMedic
            ? 'MEDIC'
            : isEng
              ? 'ENGINEER'
              : isNoise
                ? 'NOISEMAKER'
                : 'CREW';
    const roleTextEl = this.roleChip.querySelector('[data-role-text]');
    if (roleTextEl) roleTextEl.textContent = roleLabel;
    this.roleChip.classList.toggle('is-imp', !isSpectator && isImp && local.alive);
    this.roleChip.classList.toggle('is-special', isSpectator || ((isMedic || isEng || isNoise) && local.alive));

    this.roleTipText = isSpectator
      ? 'Watching mode: Follow living players with FOLLOW or float around.'
      : !local.alive
        ? isImp
          ? 'Ghost Impostor: Float through walls and still trigger SABOTAGE.'
          : 'Ghost Crew: Float through walls and finish your remaining tasks.'
        : isImp
          ? isShifter
            ? 'Shapeshifter: Disguise with MORPH, sabotage systems, and tag crew.'
            : 'Impostor: Fake tasks, sabotage systems, use vents, and outnumber crew.'
          : isMedic
            ? 'Medic: Finish tasks and SCAN one downed body to check when it happened.'
            : isEng
              ? 'Engineer: Finish tasks and use timed VENTS (12s max) to scout.'
              : isNoise
                ? 'Noisemaker: Finish tasks. If downed, your spot alerts every crewmate.'
                : 'Crewmate: Finish all station tasks or vote out every Impostor.';
    if (!this.roleTipEl.classList.contains('hidden')) {
      this.roleTipEl.textContent = this.roleTipText;
    }

    // Classic Fake Tasks list for Impostors + interactive trackable tasks for Crew
    const commsDown = engine.sabotage?.id === 'comms';
    const taskKey = `${isSpectator ? 'S' : isImp ? 'I' : 'C'}:${commsDown ? 1 : 0}:${local.alive ? 1 : 0}:${trackedTaskId ?? ''}:${local.tasks.map((t) => `${t.stationId}:${t.completed ? 1 : 0}`).join('|')}`;
    if (taskKey !== this.lastTaskKey) {
      this.lastTaskKey = taskKey;
      if (isSpectator) {
        this.taskListEl.innerHTML = `<li class="task-imp-note">WATCHING MATCH</li>`;
      } else if (commsDown && !isImp) {
        this.taskListEl.innerHTML = `<li class="task-imp-note">COMMS OFFLINE - Repair in BRIDGE</li>`;
      } else if (isImp) {
        this.taskListEl.innerHTML =
          `<li class="task-imp-note">FAKE TASKS (blend in)</li>` +
          local.tasks
            .map((t) => {
              const room = getRoomById(t.roomId)?.name ?? '';
              return `<li class="${t.completed ? 'is-done' : ''}"><span>${escapeHtml(t.label)}${t.common ? ' <em class="shared-tag" title="Same task for every crewmate">SHARED</em>' : ''}</span><small>${escapeHtml(room)}</small></li>`;
            })
            .join('');
      } else {
        this.taskListEl.innerHTML = '<li class="task-imp-note">Tap a task to track</li>' + local.tasks
          .map((t) => {
            const room = getRoomById(t.roomId)?.name ?? '';
            const isTracked = !t.completed && trackedTaskId === t.stationId;
            if (t.completed) {
              return `<li class="is-done"><span>${escapeHtml(t.label)}${t.common ? ' <em class="shared-tag" title="Same task for every crewmate">SHARED</em>' : ''}</span><small>${escapeHtml(room)}</small></li>`;
            }
            return `<li class="${isTracked ? 'is-tracked' : ''}"><button type="button" class="task-item-btn" data-track-task="${escapeHtml(t.stationId)}" aria-pressed="${isTracked}" title="Tap to track this task arrow"><span>${isTracked ? '<em class="track-dot" aria-hidden="true"></em>' : ''}${escapeHtml(t.label)}${t.common ? ' <em class="shared-tag" title="Same task for every crewmate">SHARED</em>' : ''}</span><small>${escapeHtml(room)}</small></button></li>`;
          })
          .join('');
      }
    }

    const canUse = !isSpectator && Boolean(avail.useTarget);
    this.btnUse.disabled = !canUse;
    this.btnUse.classList.toggle('is-ready', canUse);
    this.btnUse.classList.toggle('hidden', isSpectator || (!local.alive && isImp));
    const useLabel = this.btnUse.querySelector('[data-use-lbl]');
    if (useLabel) {
      useLabel.textContent =
        avail.useTarget?.kind === 'emergency'
          ? 'CALL'
          : avail.useTarget?.kind === 'sabotageFix'
            ? 'FIX'
            : avail.useTarget?.kind === 'console'
              ? avail.useTarget.consoleDef.kind === 'security'
                ? 'CAMS'
                : 'ADMIN'
              : avail.useTarget?.kind === 'task'
                ? 'TASK'
                : 'USE';
      this.btnUse.setAttribute('aria-label', avail.useTarget?.kind === 'task' ? `Use task: ${avail.useTarget.station.label}` :
        avail.useTarget?.kind === 'sabotageFix' ? `Repair ${avail.useTarget.sabotage.label}` :
          avail.useTarget?.kind === 'emergency' ? 'Call emergency meeting' :
            avail.useTarget?.kind === 'console' ? `Use ${avail.useTarget.consoleDef.label}` : 'Use');
    }

    const canReport = !isSpectator && Boolean(avail.reportTarget);
    this.btnReport.disabled = !canReport;
    this.btnReport.classList.toggle('is-ready', canReport);
    this.btnReport.classList.toggle('hidden', isSpectator || !local.alive);

    // Medic SCAN button
    this.btnScan.classList.toggle('hidden', isSpectator || !isMedic || !local.alive || local.medicScanUsed);
    this.btnScan.disabled = isSpectator || !avail.scanTarget;
    this.btnScan.classList.toggle('is-ready', !isSpectator && Boolean(avail.scanTarget));

    // Vent button & directional destination picker (Impostor or Engineer)
    const showVent = !isSpectator && (isImp || isEng) && local.alive;
    this.slotVent.classList.toggle('hidden', !showVent);
    this.btnVent.classList.toggle('hidden', !showVent);
    if (showVent) {
      const canVent = Boolean(avail.ventTarget);
      this.btnVent.disabled = !canVent;
      this.btnVent.classList.toggle('is-ready', canVent);
      const ventLbl = this.btnVent.querySelector('span');
      if (ventLbl) ventLbl.textContent = local.inVentId ? 'EXIT' : 'VENT';
      if (!isImp && local.inVentId) {
        this.ventCdEl.textContent = `${Math.max(1, Math.ceil(local.ventStayTimer))}s`;
      } else {
        this.ventCdEl.textContent = !isImp && local.ventCooldown > 0.1 ? String(Math.ceil(local.ventCooldown)) : '';
      }

      const vKey = local.inVentId ?? '';
      if (vKey !== this.lastVentKey) {
        this.lastVentKey = vKey;
        if (local.inVentId && avail.ventTarget) {
          const opts = avail.ventTarget.linksTo
            .map((lid) => {
              const targetVent = VENTS.find((v) => v.id === lid);
              const rmName = targetVent ? getRoomById(targetVent.roomId)?.name ?? lid : lid;
              return `<button type="button" class="sab-choice" data-vent-dest="${escapeHtml(lid)}">${iconSvg('vent', 15)} <span>TO ${escapeHtml(rmName)}</span></button>`;
            })
            .join('');
          this.ventMenu.innerHTML = `<button type="button" class="sab-choice" data-vent-dest="EXIT">${iconSvg('close', 15)} <span>EXIT HERE</span></button>${opts}`;
          this.ventMenu.classList.remove('hidden');
        } else {
          this.ventMenu.classList.add('hidden');
        }
      }
    } else {
      this.ventMenu.classList.add('hidden');
    }

    // Shapeshifter Morph button
    const showMorph = !isSpectator && isShifter && local.alive;
    this.slotMorph.classList.toggle('hidden', !showMorph);
    this.btnMorph.classList.toggle('hidden', !showMorph);
    if (showMorph) {
      const canOpenMorph = !local.inVentId && (avail.canMorph || local.morphTimer > 0);
      this.btnMorph.disabled = !canOpenMorph;
      this.btnMorph.classList.toggle('is-ready', canOpenMorph);
      if (!canOpenMorph) this.morphMenu.classList.add('hidden');
      this.morphCdEl.textContent =
        local.morphTimer > 0.1
          ? `${Math.ceil(local.morphTimer)}s`
          : local.morphCooldown > 0.1
            ? String(Math.ceil(local.morphCooldown))
            : '';
      const targets = engine.players.filter((p) => p.alive && !p.isLocal);
      const morphKey = local.morphTimer > 0
        ? 'MORPHED'
        : `0:${targets.map((p) => `${p.id}:${p.f4tId ?? p.name}:${p.suitIndex}`).join('|')}`;
      if (morphKey !== this.lastMorphKey) {
        this.lastMorphKey = morphKey;
        if (local.morphTimer > 0) {
          this.morphMenu.innerHTML = `<button type="button" class="sab-choice" data-morph-id="NONE"><span>UNMORPH</span></button>`;
        } else {
          this.morphMenu.innerHTML = targets
            .map((p) => `<button type="button" class="sab-choice" data-morph-id="${escapeHtml(p.id)}">${suitPortraitSvg(p.suitIndex, 16, p.visorTint, p.hat)}${p.f4tId ? profileIframeHtml('name', p.f4tId, { width: '92px', height: '16px', fontSize: '12px', color: '#f8fafc' }) : `<span>${escapeHtml(p.name)}</span>`}</button>`)
            .join('');
        }
      }
    } else {
      this.lastMorphKey = '';
      this.morphMenu.classList.add('hidden');
    }

    // Impostor actions (Ghost Impostors KEEP Sabotage, Spectators never see them)
    const showSab = !isSpectator && isImp;
    this.btnElim.classList.toggle('hidden', isSpectator || !isImp || !local.alive);
    this.slotSab.classList.toggle('hidden', !showSab);
    this.btnSab.classList.toggle('hidden', !showSab);
    if (isImp && !isSpectator) {
      if (local.alive) {
        const canElim = Boolean(avail.eliminateTarget);
        this.btnElim.disabled = !canElim;
        this.btnElim.classList.toggle('is-ready', canElim);
        const elimCd = Math.max(0, local.eliminateCooldown);
        const elimPct = engine.settings.eliminateCooldown > 0
          ? Math.min(100, (elimCd / engine.settings.eliminateCooldown) * 100)
          : 0;
        this.btnElim.style.setProperty('--cd-pct', `${elimPct.toFixed(1)}%`);
        this.elimCdEl.textContent = elimCd > 0.1 ? String(Math.ceil(elimCd)) : '';
      }

      this.btnSab.disabled = !avail.canSabotage;
      this.btnSab.classList.toggle('is-ready', avail.canSabotage);
      if (!avail.canSabotage) this.sabMenu.classList.add('hidden');
      const activeSabId = engine.sabotage?.id ?? null;
      const sysWait = !avail.canSabotageSystem && !activeSabId ? avail.sabotageCooldown : Infinity;
      const doorWait = !avail.canSabotageDoors ? avail.doorCooldown : Infinity;
      const nextCd = Math.min(sysWait, doorWait);
      const sabMaxCd = sysWait <= doorWait ? 22 : 26;
      const sabPct = Number.isFinite(nextCd) ? Math.min(100, Math.max(0, nextCd / sabMaxCd) * 100) : 0;
      this.btnSab.style.setProperty('--cd-pct', `${(!avail.canSabotage ? sabPct : 0).toFixed(1)}%`);
      this.sabCdEl.textContent = !avail.canSabotage && Number.isFinite(nextCd) && nextCd > 0.1 ? String(Math.ceil(nextCd)) : '';

      const lightsBtn = this.sabMenu.querySelector('[data-sab-kind="lights"]') as HTMLButtonElement | null;
      const coreBtn = this.sabMenu.querySelector('[data-sab-kind="reactor"]') as HTMLButtonElement | null;
      const commsBtn = this.sabMenu.querySelector('[data-sab-kind="comms"]') as HTMLButtonElement | null;
      const doorsBtn = this.sabMenu.querySelector('[data-sab-kind="doors"]') as HTMLButtonElement | null;
      const sysLabel = (name: string, kind: 'lights' | 'reactor' | 'comms'): string => {
        if (activeSabId === kind) return `${name} (ACTIVE)`;
        if (activeSabId) return `${name} (BUSY)`;
        if (!avail.canSabotageSystem && avail.sabotageCooldown > 0.1) return `${name} (${Math.ceil(avail.sabotageCooldown)}s)`;
        return name;
      };
      if (lightsBtn) {
        lightsBtn.disabled = !avail.canSabotageSystem;
        lightsBtn.querySelector('strong')!.textContent = sysLabel('LIGHTS', 'lights');
      }
      if (coreBtn) {
        coreBtn.disabled = !avail.canSabotageSystem;
        coreBtn.querySelector('strong')!.textContent = sysLabel('CORE', 'reactor');
      }
      if (commsBtn) {
        commsBtn.disabled = !avail.canSabotageSystem;
        commsBtn.querySelector('strong')!.textContent = sysLabel('COMMS', 'comms');
      }
      if (doorsBtn) {
        doorsBtn.disabled = !avail.canSabotageDoors;
        doorsBtn.querySelector('strong')!.textContent =
          !avail.canSabotageDoors && avail.doorCooldown > 0.1
            ? `DOORS (${Math.ceil(avail.doorCooldown)}s)`
            : 'DOORS';
      }
    }

    // Sabotage / Noisemaker alert banner (keep active sabotage countdown visible alongside noisemaker alert)
    const noisePrefix = engine.noiseAlert && local.role === 'CREW'
      ? `NOISEMAKER IN ${engine.noiseAlert.roomName}!`
      : '';
    if (engine.sabotage) {
      const rem =
        engine.sabotage.deadline !== null
          ? ` ${Math.max(0, Math.ceil((engine.sabotage.deadline - performance.now()) / 1000))}s`
          : '';
      const locks =
        engine.sabotage.id === 'reactor'
          ? ` · ${engine.sabotage.fixedA ? 'Lock B' : engine.sabotage.fixedB ? 'Lock A' : 'Locks A + B'}`
          : '';
      const room = getRoomById(engine.sabotage.fixRoomId)?.name;
      const destination = room && engine.sabotage.id !== 'reactor' ? ` · ${room}` : '';
      const sabText = `${engine.sabotage.label}${rem}${locks}${destination}`;
      this.sabotageBanner.textContent = noisePrefix ? `${noisePrefix} · ${sabText}` : sabText;
      this.sabotageBanner.classList.remove('hidden');
    } else if (noisePrefix) {
      this.sabotageBanner.textContent = noisePrefix;
      this.sabotageBanner.classList.remove('hidden');
    } else if (engine.doors.some((d) => d.closed)) {
      const now = performance.now();
      let remaining = 0;
      for (const door of engine.doors) {
        if (door.closed) remaining = Math.max(remaining, door.closesAt - now);
      }
      this.sabotageBanner.textContent = remaining > 0
        ? `DOORS SEALED · ${Math.ceil(remaining / 1000)}s`
        : 'DOORS SEALED';
      this.sabotageBanner.classList.remove('hidden');
    } else {
      this.sabotageBanner.classList.add('hidden');
    }

    // Compact live radar minimap
    this.drawRadar(engine, local, trackedTaskId);

    // Context-aware first-match hint across all roles and input types
    const elapsed = performance.now() - this.hintStartTime;
    const isTouch = window.matchMedia('(pointer: coarse)').matches;
    let hintText = '';
    if (local.alive) this.wasAlive = true;
    else if (this.wasAlive && !isSpectator) {
      this.wasAlive = false;
      this.ghostHintUntil = performance.now() + 9000;
    }
    if (!local.alive && !isSpectator && performance.now() < this.ghostHintUntil) {
      hintText = isImp ? 'Ghost: walk through walls · sabotage · ghost chat is private' : 'Ghost: walk through walls · finish tasks · ghost chat is private';
    } else if (!hints.moved && elapsed > 400) {
      hintText = isTouch
        ? this.joystickEnabled
          ? 'Drag the bottom-left joystick to move'
          : 'Drag on the floor to move'
        : 'WASD to move · E to use';
    } else if (avail.reportTarget && local.alive) {
      hintText = isTouch ? 'Tap REPORT to call a meeting' : 'Press R or tap REPORT to call a meeting';
    } else if (!hints.interacted && local.role === 'IMPOSTOR' && local.alive && avail.eliminateTarget) {
      hintText = isTouch ? 'Tap TAG when alone with a crewmate' : 'Press Q or tap TAG when alone with a crewmate';
    } else if (!followed && avail.useTarget?.kind === 'task') {
      hintText = isTouch ? `Tap TASK · ${avail.useTarget.station.label}` : `Press E to use · ${avail.useTarget.station.label}`;
    } else if (avail.useTarget?.kind === 'sabotageFix') {
      hintText = isTouch ? 'Tap FIX to repair sabotage' : 'Press E / Space to repair sabotage';
    } else if (!hints.interacted && avail.useTarget) {
      if (avail.useTarget.kind === 'emergency') hintText = isTouch ? 'Tap CALL to start a meeting' : 'Press E / Space to call a meeting';
      else if (avail.useTarget.kind === 'console') hintText = isTouch ? 'Tap to view live feed' : 'Press E / Space to view live feed';
    } else if (!hints.interacted && local.role === 'IMPOSTOR' && local.alive && avail.ventTarget) {
      hintText = isTouch ? 'Tap VENT to slip between rooms' : 'Tap VENT (V) to slip between rooms';
    } else if (!hints.interacted && !local.alive) {
      hintText = local.role === 'IMPOSTOR'
        ? 'Ghost: float through walls and use SABOTAGE'
        : 'Ghost: float through walls to finish tasks';
    } else if (!isImp && local.role === 'CREW' && !avail.useTarget && local.tasks.some((task) => {
      const station = getStationById(task.stationId);
      return !task.completed && station && Math.hypot(station.x - local.x, station.y - local.y) < 200;
    })) {
      hintText = 'Move closer to use';
    } else if (!isImp && !hints.interacted && !engine.sabotage && elapsed < 9000 && hints.moved) {
      hintText = isTouch ? 'Open the map to find your tasks' : 'Press M to find your tasks on the map';
    }
    if (this.hintBanner.textContent !== hintText) this.hintBanner.textContent = hintText;
    this.hintBanner.classList.toggle('hidden', !hintText);
  }

  private drawRadar(engine: GameEngine, local: Player, trackedTaskId: string | null = null): void {
    const ctx = this.radarCtx;
    const w = this.radarCanvas.width;
    const h = this.radarCanvas.height;
    const sx = w / WORLD_W;
    const sy = h / WORLD_H;

    ctx.fillStyle = '#0f1620';
    ctx.fillRect(0, 0, w, h);

    // Subtle tactical blueprint grid
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.08)';
    ctx.lineWidth = 1;
    for (let gx = 16; gx < w; gx += 16) {
      ctx.beginPath(); ctx.moveTo(gx, 0); ctx.lineTo(gx, h); ctx.stroke();
    }
    for (let gy = 16; gy < h; gy += 16) {
      ctx.beginPath(); ctx.moveTo(0, gy); ctx.lineTo(w, gy); ctx.stroke();
    }

    ctx.fillStyle = '#334659';
    for (const c of CORRIDORS) ctx.fillRect(c.x * sx, c.y * sy, c.w * sx, c.h * sy);
    ctx.fillStyle = '#47617a';
    ctx.strokeStyle = '#0a0e14';
    ctx.lineWidth = 1.4;
    for (const rm of ROOMS) {
      ctx.fillRect(rm.rect.x * sx, rm.rect.y * sy, rm.rect.w * sx, rm.rect.h * sy);
      ctx.strokeRect(rm.rect.x * sx, rm.rect.y * sy, rm.rect.w * sx, rm.rect.h * sy);
    }

    ctx.fillStyle = '#ef4444';
    ctx.beginPath();
    ctx.arc(EMERGENCY_POS.x * sx, EMERGENCY_POS.y * sy, 2.5, 0, Math.PI * 2);
    ctx.fill();

    for (const c of CONSOLES) {
      if (c.kind === 'security' && !engine.settings.enableCameras) continue;
      ctx.fillStyle = c.kind === 'security' ? '#38bdf8' : '#a78bfa';
      ctx.fillRect(c.x * sx - 2, c.y * sy - 2, 4, 4);
    }

    if (local.role === 'CREW' && engine.sabotage?.id !== 'comms') {
      for (const tk of local.tasks) {
        if (tk.completed) continue;
        const st = TASK_STATIONS.find((s) => s.id === tk.stationId);
        if (!st) continue;
        const isTracked = trackedTaskId === st.id;
        if (isTracked) {
          ctx.strokeStyle = '#4ade80';
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          ctx.arc(st.x * sx, st.y * sy, 5.5, 0, Math.PI * 2);
          ctx.stroke();
        }
        ctx.fillStyle = isTracked ? '#4ade80' : '#fbbf24';
        ctx.beginPath();
        ctx.arc(st.x * sx, st.y * sy, isTracked ? 3.4 : 2.8, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    if (engine.sabotage) {
      ctx.fillStyle = '#ef4444';
      if (!engine.sabotage.fixedA) {
        ctx.beginPath(); ctx.arc(engine.sabotage.fixX * sx, engine.sabotage.fixY * sy, 4, 0, Math.PI * 2); ctx.fill();
      }
      if (!engine.sabotage.fixedB && engine.sabotage.fixBX !== undefined && engine.sabotage.fixBY !== undefined) {
        ctx.beginPath(); ctx.arc(engine.sabotage.fixBX * sx, engine.sabotage.fixBY * sy, 4, 0, Math.PI * 2); ctx.fill();
      }
    }

    ctx.fillStyle = '#38bdf8';
    ctx.beginPath();
    ctx.arc(local.x * sx, local.y * sy, 3.6, 0, Math.PI * 2);
    ctx.fill();
  }

  destroy(): void {
    this.el.remove();
  }
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
