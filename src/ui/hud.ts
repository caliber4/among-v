import { ActionAvailability, HintProgress, Player, SabotageKind } from '../types';
import { GameEngine } from '../game/engine';
import { CONSOLES, CORRIDORS, EMERGENCY_POS, ROOMS, TASK_STATIONS, VENTS, WORLD_H, WORLD_W, getRoomById } from '../game/mapData';
import { iconSvg } from './icons';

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
  onToggleMute: () => void;
  onCycleGhostFollow?: () => void;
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
  private btnMute: HTMLButtonElement;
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
  private muted = false;
  private lastTaskKey = '';
  private lastVentKey = '';
  private lastMorphKey = '';

  constructor(parent: HTMLElement, cb: HudCallbacks) {
    this.cb = cb;
    this.el = document.createElement('div');
    this.el.className = 'hud hidden';
    this.el.innerHTML = `
      <div class="hud-top">
        <div class="task-progress-wrap">
          <div class="task-bar-shell">
            <div class="task-bar">
              <div class="task-bar-fill" data-task-fill></div>
              <span class="task-bar-title" data-task-title>TOTAL TASKS COMPLETED</span>
              <span class="task-bar-pct" data-task-pct>0%</span>
            </div>
            <button type="button" class="task-list-toggle" data-toggle-tasks aria-expanded="${!this.tasksCollapsed}">
              <span>TASKS</span>
              <em class="task-frac" data-task-frac>0/0</em>
            </button>
          </div>
          <ul class="task-checklist ${this.tasksCollapsed ? 'hidden' : ''}" data-task-list></ul>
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
          <button type="button" class="hud-icon-btn" data-mute aria-label="Toggle audio">${iconSvg('soundOn', 20)}</button>
          <button type="button" class="hud-icon-btn" data-map aria-label="Station map">${iconSvg('map', 20)}</button>
          <button type="button" class="hud-icon-btn" data-settings aria-label="Settings">${iconSvg('settings', 20)}</button>
        </div>
      </div>

      <button type="button" class="radar-card" data-radar aria-label="Toggle full map">
        <canvas class="radar-canvas" width="168" height="106"></canvas>
        <span class="radar-tag">MAP</span>
      </button>

      <div class="sabotage-banner hidden" data-sab-banner></div>
      <div class="hint-toast hidden" data-hint></div>

      <div class="float-stick hidden" data-float-stick aria-hidden="true">
        <div class="float-stick-knob" data-float-knob></div>
      </div>

      <div class="hud-bottom">
        <div class="joystick-zone hidden" data-joy aria-label="Move joystick">
          <div class="joystick-base">
            <div class="joystick-knob" data-joy-knob></div>
          </div>
        </div>

        <div class="action-cluster">
          <button type="button" class="act-btn act-follow hidden" data-follow aria-label="Follow living player">
            ${iconSvg('eye', 22)}<span data-follow-lbl>FOLLOW</span>
          </button>
          <button type="button" class="act-btn act-scan hidden" data-scan disabled aria-label="Medic scan">
            ${iconSvg('shield', 24)}<span>SCAN</span><kbd class="act-key">F</kbd>
          </button>
          <div class="act-slot">
            <div class="vent-popover hidden" data-morph-menu></div>
            <button type="button" class="act-btn act-morph hidden" data-morph disabled aria-label="Shapeshift morph">
              ${iconSvg('users', 24)}<span>MORPH</span><em class="cd" data-morph-cd></em>
            </button>
          </div>
          <div class="act-slot">
            <div class="vent-popover hidden" data-vent-menu></div>
            <button type="button" class="act-btn act-vent hidden" data-vent disabled aria-label="Vent">
              ${iconSvg('vent', 26)}<span>VENT</span><em class="cd" data-vent-cd></em><kbd class="act-key">V</kbd>
            </button>
          </div>
          <div class="act-slot">
            <div class="sab-popover hidden" data-sab-menu>
              <button type="button" class="sab-choice sab-rich" data-sab-kind="lights">${iconSvg('bolt', 16)}<div><strong>LIGHTS</strong><small>Dim crew view</small></div></button>
              <button type="button" class="sab-choice sab-rich" data-sab-kind="reactor">${iconSvg('alert', 16)}<div><strong>CORE</strong><small>2-lock timer</small></div></button>
              <button type="button" class="sab-choice sab-rich" data-sab-kind="comms">${iconSvg('chat', 16)}<div><strong>COMMS</strong><small>Hide cams & bar</small></div></button>
              <button type="button" class="sab-choice sab-rich" data-sab-kind="doors">${iconSvg('shield', 16)}<div><strong>DOORS</strong><small>Seal halls 10s</small></div></button>
            </div>
            <button type="button" class="act-btn act-sab hidden" data-sab disabled aria-label="Sabotage">
              ${iconSvg('sabotage', 26)}<span class="lbl-full">SABOTAGE</span><span class="lbl-short">SAB</span><em class="cd" data-sab-cd></em>
            </button>
          </div>
          <button type="button" class="act-btn act-elim hidden" data-elim disabled aria-label="Eliminate">
            ${iconSvg('eliminate', 28)}<span>TAG</span><em class="cd" data-elim-cd></em><kbd class="act-key">Q</kbd>
          </button>
          <button type="button" class="act-btn act-report" data-report disabled aria-label="Report">
            ${iconSvg('report', 28)}<span>REPORT</span><kbd class="act-key">R</kbd>
          </button>
          <button type="button" class="act-btn act-use" data-use disabled aria-label="Use">
            ${iconSvg('use', 28)}<span data-use-lbl>USE</span><kbd class="act-key">SPACE</kbd>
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
    this.btnMute = this.el.querySelector('[data-mute]')!;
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

  private bind(): void {
    this.btnUse.addEventListener('click', () => this.cb.onUse());
    this.btnReport.addEventListener('click', () => this.cb.onReport());
    this.btnScan.addEventListener('click', () => this.cb.onScan());
    this.btnFollow.addEventListener('click', () => this.cb.onCycleGhostFollow?.());
    this.btnElim.addEventListener('click', () => this.cb.onEliminate());
    this.roleChip.addEventListener('click', () => {
      const hidden = this.roleTipEl.classList.toggle('hidden');
      this.roleChip.setAttribute('aria-expanded', String(!hidden));
      if (!hidden) this.roleTipEl.textContent = this.roleTipText;
    });
    this.btnMorph.addEventListener('click', () => {
      this.sabMenu.classList.add('hidden');
      this.ventMenu.classList.add('hidden');
      this.roleTipEl.classList.add('hidden');
      this.roleChip.setAttribute('aria-expanded', 'false');
      this.morphMenu.classList.toggle('hidden');
    });
    this.morphMenu.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest('[data-morph-id]') as HTMLElement | null;
      if (!btn) return;
      const tid = btn.dataset.morphId!;
      this.morphMenu.classList.add('hidden');
      this.cb.onMorphSelect(tid === 'NONE' ? null : tid);
    });
    this.btnVent.addEventListener('click', () => {
      this.sabMenu.classList.add('hidden');
      this.morphMenu.classList.add('hidden');
      this.cb.onVent();
    });
    this.ventMenu.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest('[data-vent-dest]') as HTMLElement | null;
      if (!btn) return;
      const dest = btn.dataset.ventDest!;
      this.ventMenu.classList.add('hidden');
      this.cb.onVentSelect(dest);
    });
    this.btnSab.addEventListener('click', () => {
      this.ventMenu.classList.add('hidden');
      this.morphMenu.classList.add('hidden');
      this.roleTipEl.classList.add('hidden');
      this.roleChip.setAttribute('aria-expanded', 'false');
      this.sabMenu.classList.toggle('hidden');
    });
    this.sabMenu.querySelectorAll('[data-sab-kind]').forEach((b) => {
      b.addEventListener('click', () => {
        const btn = b as HTMLButtonElement;
        if (btn.disabled) return;
        const kind = btn.dataset.sabKind as SabotageKind;
        this.sabMenu.classList.add('hidden');
        this.cb.onSabotage(kind);
      });
    });

    this.radarWrap.addEventListener('click', () => this.cb.onToggleMap());
    this.el.querySelector('[data-map]')?.addEventListener('click', () => this.cb.onToggleMap());
    this.el.querySelector('[data-settings]')?.addEventListener('click', () => this.cb.onOpenSettings());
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
    if (!enabled) this.resetJoystick();
    if (enabled) this.hideFloatingStick();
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
  }

  update(
    engine: GameEngine,
    local: Player | undefined,
    avail: ActionAvailability,
    hints: HintProgress,
    followName: string | null = null
  ): void {
    if (!local) return;
    const aliveCount = engine.players.filter((p) => p.alive).length;
    this.aliveChip.textContent = `ALIVE ${aliveCount}/${engine.players.length}`;
    this.btnFollow.classList.toggle('hidden', local.alive);
    if (!local.alive) {
      const fLbl = this.btnFollow.querySelector('span');
      if (fLbl) fLbl.textContent = followName ? followName.slice(0, 7).toUpperCase() : 'FOLLOW';
      this.btnFollow.classList.toggle('is-ready', Boolean(followName));
    }
    const displayedRatio = engine.getDisplayedTaskRatio();
    if (displayedRatio === null) {
      this.taskBarFill.style.width = '0%';
      this.taskPctEl.textContent = engine.sabotage?.id === 'comms' ? 'OFF' : '---';
    } else {
      const pct = Math.round(displayedRatio * 100);
      this.taskBarFill.style.width = `${pct}%`;
      this.taskPctEl.textContent = `${pct}%`;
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
    this.taskTitleEl.textContent = isImp ? 'CREW TASK PROGRESS' : 'TOTAL TASKS COMPLETED';
    const isMedic = local.subRole === 'MEDIC';
    const isEng = local.subRole === 'ENGINEER';
    const isNoise = local.subRole === 'NOISEMAKER';
    const isShifter = local.subRole === 'SHAPESHIFTER';

    const roleLabel = !local.alive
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
    this.roleChip.classList.toggle('is-imp', isImp && local.alive);
    this.roleChip.classList.toggle('is-special', (isMedic || isEng || isNoise) && local.alive);

    this.roleTipText = !local.alive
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

    // Classic Fake Tasks list for Impostors + real tasks for Crew
    const commsDown = engine.sabotage?.id === 'comms';
    const taskKey = `${isImp ? 'I' : 'C'}:${commsDown ? 1 : 0}:${local.alive ? 1 : 0}:${local.tasks.map((t) => `${t.stationId}:${t.completed ? 1 : 0}`).join('|')}`;
    if (taskKey !== this.lastTaskKey) {
      this.lastTaskKey = taskKey;
      if (commsDown && !isImp) {
        this.taskListEl.innerHTML = `<li class="task-imp-note">COMMS OFFLINE - Repair in BRIDGE</li>`;
      } else {
        const hdr = isImp ? `<li class="task-imp-note">FAKE TASKS (blend in)</li>` : '';
        this.taskListEl.innerHTML =
          hdr +
          local.tasks
            .map((t) => {
              const room = getRoomById(t.roomId)?.name ?? '';
              return `<li class="${t.completed ? 'is-done' : ''}"><span>${escapeHtml(t.label)}${t.common ? ' <em class="shared-tag" title="Same task for every crewmate">SHARED</em>' : ''}</span><small>${escapeHtml(room)}</small></li>`;
            })
            .join('');
      }
    }

    const canUse = Boolean(avail.useTarget);
    this.btnUse.disabled = !canUse;
    this.btnUse.classList.toggle('is-ready', canUse);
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
              : 'USE';
    }

    const canReport = Boolean(avail.reportTarget);
    this.btnReport.disabled = !canReport;
    this.btnReport.classList.toggle('is-ready', canReport);
    this.btnReport.classList.toggle('hidden', !local.alive);

    // Medic SCAN button
    this.btnScan.classList.toggle('hidden', !isMedic || !local.alive || local.medicScanUsed);
    this.btnScan.disabled = !avail.scanTarget;
    this.btnScan.classList.toggle('is-ready', Boolean(avail.scanTarget));

    // Vent button & directional destination picker (Impostor or Engineer)
    const showVent = (isImp || isEng) && local.alive;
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
    this.btnMorph.classList.toggle('hidden', !(isShifter && local.alive));
    if (isShifter && local.alive) {
      const canOpenMorph = avail.canMorph || local.morphTimer > 0;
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
        : `0:${targets.map((p) => `${p.id}:${p.name}`).join('|')}`;
      if (morphKey !== this.lastMorphKey) {
        this.lastMorphKey = morphKey;
        if (local.morphTimer > 0) {
          this.morphMenu.innerHTML = `<button type="button" class="sab-choice" data-morph-id="NONE"><span>UNMORPH</span></button>`;
        } else {
          this.morphMenu.innerHTML = targets
            .map((p) => `<button type="button" class="sab-choice" data-morph-id="${escapeHtml(p.id)}"><span>${escapeHtml(p.name)}</span></button>`)
            .join('');
        }
      }
    } else {
      this.lastMorphKey = '';
      this.morphMenu.classList.add('hidden');
    }

    // Impostor actions (Ghost Impostors KEEP Sabotage!)
    this.btnElim.classList.toggle('hidden', !isImp || !local.alive);
    this.btnSab.classList.toggle('hidden', !isImp);
    if (isImp) {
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
      const nextCd = Math.min(avail.sabotageCooldown, avail.doorCooldown);
      const sabPct = Math.min(100, Math.max(0, nextCd / 18) * 100);
      this.btnSab.style.setProperty('--cd-pct', `${(!avail.canSabotage ? sabPct : 0).toFixed(1)}%`);
      this.sabCdEl.textContent = !avail.canSabotage && nextCd > 0.1 ? String(Math.ceil(nextCd)) : '';

      const lightsBtn = this.sabMenu.querySelector('[data-sab-kind="lights"]') as HTMLButtonElement | null;
      const coreBtn = this.sabMenu.querySelector('[data-sab-kind="reactor"]') as HTMLButtonElement | null;
      const commsBtn = this.sabMenu.querySelector('[data-sab-kind="comms"]') as HTMLButtonElement | null;
      const doorsBtn = this.sabMenu.querySelector('[data-sab-kind="doors"]') as HTMLButtonElement | null;
      if (lightsBtn) {
        lightsBtn.disabled = !avail.canSabotageSystem;
        lightsBtn.querySelector('strong')!.textContent =
          !avail.canSabotageSystem && avail.sabotageCooldown > 0.1
            ? `LIGHTS (${Math.ceil(avail.sabotageCooldown)}s)`
            : 'LIGHTS';
      }
      if (coreBtn) {
        coreBtn.disabled = !avail.canSabotageSystem;
        coreBtn.querySelector('strong')!.textContent =
          !avail.canSabotageSystem && avail.sabotageCooldown > 0.1
            ? `CORE (${Math.ceil(avail.sabotageCooldown)}s)`
            : 'CORE';
      }
      if (commsBtn) {
        commsBtn.disabled = !avail.canSabotageSystem;
        commsBtn.querySelector('strong')!.textContent =
          !avail.canSabotageSystem && avail.sabotageCooldown > 0.1
            ? `COMMS (${Math.ceil(avail.sabotageCooldown)}s)`
            : 'COMMS';
      }
      if (doorsBtn) {
        doorsBtn.disabled = !avail.canSabotageDoors;
        doorsBtn.querySelector('strong')!.textContent =
          !avail.canSabotageDoors && avail.doorCooldown > 0.1
            ? `DOORS (${Math.ceil(avail.doorCooldown)}s)`
            : 'DOORS';
      }
    }

    // Sabotage / Noisemaker alert banner
    if (engine.noiseAlert && local.role === 'CREW') {
      this.sabotageBanner.textContent = `NOISEMAKER ALERT IN ${engine.noiseAlert.roomName}!`;
      this.sabotageBanner.classList.remove('hidden');
    } else if (engine.sabotage) {
      const rem =
        engine.sabotage.deadline !== null
          ? ` ${Math.max(0, Math.ceil((engine.sabotage.deadline - performance.now()) / 1000))}s`
          : '';
      const locks =
        engine.sabotage.id === 'reactor'
          ? ` (A:${engine.sabotage.fixedA ? 'OK' : 'OPEN'} B:${engine.sabotage.fixedB ? 'OK' : 'OPEN'})`
          : '';
      this.sabotageBanner.textContent = `${engine.sabotage.label}${rem}${locks}`;
      this.sabotageBanner.classList.remove('hidden');
    } else if (engine.doors.some((d) => d.closed)) {
      this.sabotageBanner.textContent = 'CORRIDOR DOORS SEALED';
      this.sabotageBanner.classList.remove('hidden');
    } else {
      this.sabotageBanner.classList.add('hidden');
    }

    // Compact live radar minimap
    this.drawRadar(engine, local);

    // Context-aware first-match hint across all roles and input types
    const elapsed = performance.now() - this.hintStartTime;
    const isTouch = typeof window !== 'undefined' && (window.innerWidth <= 760 || window.matchMedia('(pointer: coarse)').matches);
    let hintText = '';
    if (!hints.moved && elapsed > 400) {
      hintText = isTouch
        ? this.joystickEnabled
          ? 'Drag the bottom-left joystick to move'
          : 'Touch and drag anywhere to move'
        : 'Move with WASD or Arrow keys';
    } else if (avail.reportTarget && local.alive) {
      hintText = isTouch ? 'Tap REPORT to call a meeting' : 'Tap REPORT (R) to call a meeting';
    } else if (!hints.interacted && local.role === 'IMPOSTOR' && local.alive && avail.eliminateTarget) {
      hintText = isTouch ? 'Tap TAG when alone with a crewmate' : 'Tap TAG (Q) when alone with a crewmate';
    } else if (!hints.interacted && avail.useTarget) {
      if (avail.useTarget.kind === 'emergency') hintText = isTouch ? 'Tap CALL to start a meeting' : 'Tap CALL (Space) to start a meeting';
      else if (avail.useTarget.kind === 'sabotageFix') hintText = isTouch ? 'Tap FIX to repair sabotage' : 'Tap FIX (Space) to repair sabotage';
      else if (avail.useTarget.kind === 'console') hintText = isTouch ? 'Tap to view live feed' : 'Tap (Space) to view live feed';
      else if (local.role === 'CREW') hintText = isTouch ? 'Tap USE to do this task' : 'Tap USE (Space) to do this task';
    } else if (!hints.interacted && local.role === 'IMPOSTOR' && local.alive && avail.ventTarget) {
      hintText = isTouch ? 'Tap VENT to slip between rooms' : 'Tap VENT (V) to slip between rooms';
    } else if (!hints.interacted && !local.alive) {
      hintText = local.role === 'IMPOSTOR'
        ? 'Ghost: float through walls and use SABOTAGE'
        : 'Ghost: float through walls to finish tasks';
    }
    this.hintBanner.textContent = hintText;
    this.hintBanner.classList.toggle('hidden', !hintText);
  }

  private drawRadar(engine: GameEngine, local: Player): void {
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
      ctx.fillStyle = c.kind === 'security' ? '#38bdf8' : '#a78bfa';
      ctx.fillRect(c.x * sx - 2, c.y * sy - 2, 4, 4);
    }

    if (local.role === 'CREW' && engine.sabotage?.id !== 'comms') {
      ctx.fillStyle = '#fbbf24';
      for (const tk of local.tasks) {
        if (tk.completed) continue;
        const st = TASK_STATIONS.find((s) => s.id === tk.stationId);
        if (!st) continue;
        ctx.beginPath();
        ctx.arc(st.x * sx, st.y * sy, 3, 0, Math.PI * 2);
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
