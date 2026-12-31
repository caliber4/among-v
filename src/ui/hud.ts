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
  private roleChip: HTMLElement;
  private elimCdEl: HTMLElement;
  private ventCdEl: HTMLElement;
  private morphCdEl: HTMLElement;
  private sabCdEl: HTMLElement;
  private radarWrap: HTMLElement;
  private radarCanvas: HTMLCanvasElement;
  private radarCtx: CanvasRenderingContext2D;
  private joyZone: HTMLElement;
  private joyKnob: HTMLElement;
  private joyActive = false;
  private joyOriginX = 0;
  private joyOriginY = 0;
  private cb: HudCallbacks;
  private tasksCollapsed = typeof window !== 'undefined' && window.innerWidth < 760;
  private radarCollapsed = false;
  private hintStartTime = 0;
  private muted = false;
  private lastTaskKey = '';
  private lastVentKey = '';

  constructor(parent: HTMLElement, cb: HudCallbacks) {
    this.cb = cb;
    this.el = document.createElement('div');
    this.el.className = 'hud hidden';
    this.el.innerHTML = `
      <div class="hud-top">
        <div class="task-progress-wrap">
          <div class="task-progress-label">
            <span>TASKS</span>
            <div class="task-progress-meta">
              <span class="task-frac" data-task-frac>0/0</span>
              <button type="button" class="task-list-toggle" data-toggle-tasks aria-expanded="${!this.tasksCollapsed}">${this.tasksCollapsed ? 'SHOW' : 'HIDE'}</button>
              <span data-task-pct>0%</span>
            </div>
          </div>
          <div class="task-bar"><div class="task-bar-fill" data-task-fill></div></div>
          <ul class="task-checklist ${this.tasksCollapsed ? 'hidden' : ''}" data-task-list></ul>
        </div>

        <div class="hud-top-right">
          <span class="role-chip" data-role-chip>CREW</span>
          <button type="button" class="hud-icon-btn" data-mute aria-label="Toggle audio">${iconSvg('soundOn', 20)}</button>
          <button type="button" class="hud-icon-btn" data-map aria-label="Station map">${iconSvg('map', 20)}</button>
          <button type="button" class="hud-icon-btn" data-settings aria-label="Settings">${iconSvg('settings', 20)}</button>
        </div>
      </div>

      <button type="button" class="radar-card" data-radar aria-label="Toggle full map">
        <canvas class="radar-canvas" width="168" height="106"></canvas>
      </button>

      <div class="sabotage-banner hidden" data-sab-banner></div>
      <div class="hint-toast hidden" data-hint></div>

      <div class="hud-bottom">
        <div class="joystick-zone" data-joy aria-label="Move joystick">
          <div class="joystick-base">
            <div class="joystick-knob" data-joy-knob></div>
          </div>
        </div>

        <div class="action-cluster">
          <button type="button" class="act-btn act-scan hidden" data-scan disabled aria-label="Medic scan">
            ${iconSvg('shield', 24)}<span>SCAN</span>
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
              ${iconSvg('vent', 26)}<span>VENT</span><em class="cd" data-vent-cd></em>
            </button>
          </div>
          <div class="act-slot">
            <div class="sab-popover hidden" data-sab-menu>
              <button type="button" class="sab-choice" data-sab-kind="lights">${iconSvg('bolt', 16)} <span>LIGHTS</span></button>
              <button type="button" class="sab-choice" data-sab-kind="reactor">${iconSvg('alert', 16)} <span>CORE</span></button>
              <button type="button" class="sab-choice" data-sab-kind="comms">${iconSvg('chat', 16)} <span>COMMS</span></button>
              <button type="button" class="sab-choice" data-sab-kind="doors">${iconSvg('shield', 16)} <span>DOORS</span></button>
            </div>
            <button type="button" class="act-btn act-sab hidden" data-sab disabled aria-label="Sabotage">
              ${iconSvg('sabotage', 26)}<span class="lbl-full">SABOTAGE</span><span class="lbl-short">SAB</span><em class="cd" data-sab-cd></em>
            </button>
          </div>
          <button type="button" class="act-btn act-elim hidden" data-elim disabled aria-label="Eliminate">
            ${iconSvg('eliminate', 28)}<span>TAG</span><em class="cd" data-elim-cd></em>
          </button>
          <button type="button" class="act-btn act-report" data-report disabled aria-label="Report">
            ${iconSvg('report', 28)}<span>REPORT</span>
          </button>
          <button type="button" class="act-btn act-use" data-use disabled aria-label="Use">
            ${iconSvg('use', 28)}<span>USE</span>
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
    this.roleChip = this.el.querySelector('[data-role-chip]')!;
    this.elimCdEl = this.el.querySelector('[data-elim-cd]')!;
    this.ventCdEl = this.el.querySelector('[data-vent-cd]')!;
    this.morphCdEl = this.el.querySelector('[data-morph-cd]')!;
    this.sabCdEl = this.el.querySelector('[data-sab-cd]')!;
    this.radarWrap = this.el.querySelector('[data-radar]')!;
    this.radarCanvas = this.el.querySelector('.radar-canvas')!;
    this.radarCtx = this.radarCanvas.getContext('2d')!;
    this.joyZone = this.el.querySelector('[data-joy]')!;
    this.joyKnob = this.el.querySelector('[data-joy-knob]')!;

    this.bind();
  }

  private bind(): void {
    this.btnUse.addEventListener('click', () => this.cb.onUse());
    this.btnReport.addEventListener('click', () => this.cb.onReport());
    this.btnScan.addEventListener('click', () => this.cb.onScan());
    this.btnElim.addEventListener('click', () => this.cb.onEliminate());
    this.btnMorph.addEventListener('click', () => {
      this.sabMenu.classList.add('hidden');
      this.ventMenu.classList.add('hidden');
      this.morphMenu.classList.toggle('hidden');
    });
    this.morphMenu.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest('[data-morph-id]') as HTMLElement | null;
      if (!btn) return;
      const tid = btn.dataset.morphId!;
      this.morphMenu.classList.add('hidden');
      this.cb.onMorphSelect(tid === 'NONE' ? null : tid);
    });
    this.btnVent.addEventListener('click', () => this.cb.onVent());
    this.ventMenu.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest('[data-vent-dest]') as HTMLElement | null;
      if (!btn) return;
      const dest = btn.dataset.ventDest!;
      this.ventMenu.classList.add('hidden');
      this.cb.onVentSelect(dest);
    });
    this.btnSab.addEventListener('click', () => {
      this.ventMenu.classList.add('hidden');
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
      listToggle.textContent = this.tasksCollapsed ? 'SHOW' : 'HIDE';
    });

    this.joyZone.addEventListener('pointerdown', (e: PointerEvent) => {
      e.preventDefault();
      this.joyActive = true;
      const rect = this.joyZone.getBoundingClientRect();
      this.joyOriginX = rect.left + rect.width / 2;
      this.joyOriginY = rect.top + rect.height / 2;
      this.joyZone.setPointerCapture(e.pointerId);
      this.updateJoy(e.clientX, e.clientY);
    });
    this.joyZone.addEventListener('pointermove', (e: PointerEvent) => {
      if (!this.joyActive) return;
      this.updateJoy(e.clientX, e.clientY);
    });
    const endJoy = () => {
      if (!this.joyActive) return;
      this.joyActive = false;
      this.joyKnob.style.transform = 'translate(0px, 0px)';
      this.cb.onJoystick(0, 0);
    };
    this.joyZone.addEventListener('pointerup', endJoy);
    this.joyZone.addEventListener('pointercancel', endJoy);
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
          toggle.textContent = 'SHOW';
        }
      }
    }
    if (!visible) {
      this.sabMenu.classList.add('hidden');
      this.ventMenu.classList.add('hidden');
      this.lastVentKey = '';
      this.cb.onJoystick(0, 0);
    }
  }

  setMuted(muted: boolean): void {
    if (this.muted === muted) return;
    this.muted = muted;
    this.btnMute.innerHTML = iconSvg(muted ? 'soundOff' : 'soundOn', 20);
  }

  update(engine: GameEngine, local: Player | undefined, avail: ActionAvailability, hints: HintProgress): void {
    if (!local) return;
    const displayedRatio = engine.getDisplayedTaskRatio();
    if (displayedRatio === null) {
      this.taskBarFill.style.width = '0%';
      this.taskPctEl.textContent = engine.sabotage?.id === 'comms' ? 'OFF' : '---';
    } else {
      const pct = Math.round(displayedRatio * 100);
      this.taskBarFill.style.width = `${pct}%`;
      this.taskPctEl.textContent = `${pct}%`;
    }
    const fracEl = this.el.querySelector('[data-task-frac]');
    if (fracEl) {
      fracEl.textContent =
        engine.sabotage?.id === 'comms'
          ? 'COMMS'
          : `${local.tasks.filter((t) => t.completed).length}/${local.tasks.length}`;
    }

    const isImp = local.role === 'IMPOSTOR';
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
              ? 'NOISE'
              : 'CREW';
    this.roleChip.textContent = roleLabel;
    this.roleChip.classList.toggle('is-imp', isImp && local.alive);
    this.roleChip.classList.toggle('is-special', (isMedic || isEng || isNoise) && local.alive);

    // Classic Fake Tasks list for Impostors + real tasks for Crew
    const commsDown = engine.sabotage?.id === 'comms';
    const taskKey = `${isImp ? 'I' : 'C'}:${commsDown ? 1 : 0}:${local.alive ? 1 : 0}:${local.tasks.map((t) => `${t.stationId}:${t.completed ? 1 : 0}`).join('|')}`;
    if (taskKey !== this.lastTaskKey) {
      this.lastTaskKey = taskKey;
      if (commsDown && !isImp) {
        this.taskListEl.innerHTML = `<li class="task-imp-note">COMMS OFFLINE - Repair in BRIDGE</li>`;
      } else {
        const hdr = isImp ? `<li class="task-imp-note">FAKE TASKS</li>` : '';
        this.taskListEl.innerHTML =
          hdr +
          local.tasks
            .map((t) => {
              const room = getRoomById(t.roomId)?.name ?? '';
              return `<li class="${t.completed ? 'is-done' : ''}"><span>${t.label}${t.common ? ' *' : ''}</span><small>${room}</small></li>`;
            })
            .join('');
      }
    }

    const canUse = Boolean(avail.useTarget);
    this.btnUse.disabled = !canUse;
    this.btnUse.classList.toggle('is-ready', canUse);
    const useLabel = this.btnUse.querySelector('span');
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
              return `<button type="button" class="sab-choice" data-vent-dest="${lid}">${iconSvg('vent', 15)} <span>TO ${rmName}</span></button>`;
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
      this.morphCdEl.textContent =
        local.morphTimer > 0.1
          ? `${Math.ceil(local.morphTimer)}s`
          : local.morphCooldown > 0.1
            ? String(Math.ceil(local.morphCooldown))
            : '';
      const opts = engine.players
        .filter((p) => p.alive && !p.isLocal)
        .map((p) => `<button type="button" class="sab-choice" data-morph-id="${p.id}"><span>${p.name}</span></button>`)
        .join('');
      const unmorph = local.morphTimer > 0
        ? `<button type="button" class="sab-choice" data-morph-id="NONE"><span>UNMORPH</span></button>`
        : '';
      this.morphMenu.innerHTML = `${unmorph}${opts}`;
    } else {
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
        this.elimCdEl.textContent = local.eliminateCooldown > 0.1 ? String(Math.ceil(local.eliminateCooldown)) : '';
      }

      this.btnSab.disabled = !avail.canSabotage;
      this.btnSab.classList.toggle('is-ready', avail.canSabotage);
      const nextCd = Math.min(avail.sabotageCooldown, avail.doorCooldown);
      this.sabCdEl.textContent = !avail.canSabotage && nextCd > 0.1 ? String(Math.ceil(nextCd)) : '';

      const lightsBtn = this.sabMenu.querySelector('[data-sab-kind="lights"]') as HTMLButtonElement | null;
      const coreBtn = this.sabMenu.querySelector('[data-sab-kind="reactor"]') as HTMLButtonElement | null;
      const commsBtn = this.sabMenu.querySelector('[data-sab-kind="comms"]') as HTMLButtonElement | null;
      const doorsBtn = this.sabMenu.querySelector('[data-sab-kind="doors"]') as HTMLButtonElement | null;
      if (lightsBtn) {
        lightsBtn.disabled = !avail.canSabotageSystem;
        lightsBtn.querySelector('span')!.textContent =
          !avail.canSabotageSystem && avail.sabotageCooldown > 0.1
            ? `LIGHTS (${Math.ceil(avail.sabotageCooldown)}s)`
            : 'LIGHTS';
      }
      if (coreBtn) {
        coreBtn.disabled = !avail.canSabotageSystem;
        coreBtn.querySelector('span')!.textContent =
          !avail.canSabotageSystem && avail.sabotageCooldown > 0.1
            ? `CORE (${Math.ceil(avail.sabotageCooldown)}s)`
            : 'CORE';
      }
      if (commsBtn) {
        commsBtn.disabled = !avail.canSabotageSystem;
        commsBtn.querySelector('span')!.textContent =
          !avail.canSabotageSystem && avail.sabotageCooldown > 0.1
            ? `COMMS (${Math.ceil(avail.sabotageCooldown)}s)`
            : 'COMMS';
      }
      if (doorsBtn) {
        doorsBtn.disabled = !avail.canSabotageDoors;
        doorsBtn.querySelector('span')!.textContent =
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

    // Context-aware first-match hint
    const elapsed = performance.now() - this.hintStartTime;
    let hintText = '';
    if (!hints.moved && elapsed > 400) {
      hintText = 'Move with WASD, Arrow keys, or joystick';
    } else if (!hints.interacted && avail.useTarget) {
      if (avail.useTarget.kind === 'emergency') hintText = 'Tap CALL or press Space to start a meeting';
      else if (avail.useTarget.kind === 'sabotageFix') hintText = 'Tap FIX or press Space to repair station';
      else if (avail.useTarget.kind === 'console') hintText = 'Tap to inspect live station feed';
      else if (local.role === 'CREW') hintText = 'Tap USE or press Space to complete task';
    }
    this.hintBanner.textContent = hintText;
    this.hintBanner.classList.toggle('hidden', !hintText);
  }

  private drawRadar(engine: GameEngine, local: Player): void {
    if (this.radarCollapsed) return;
    const ctx = this.radarCtx;
    const w = this.radarCanvas.width;
    const h = this.radarCanvas.height;
    const sx = w / WORLD_W;
    const sy = h / WORLD_H;

    ctx.fillStyle = '#09111e';
    ctx.fillRect(0, 0, w, h);

    ctx.fillStyle = '#243449';
    for (const c of CORRIDORS) ctx.fillRect(c.x * sx, c.y * sy, c.w * sx, c.h * sy);
    ctx.fillStyle = '#334863';
    for (const rm of ROOMS) ctx.fillRect(rm.rect.x * sx, rm.rect.y * sy, rm.rect.w * sx, rm.rect.h * sy);

    ctx.fillStyle = '#ef4444';
    ctx.beginPath();
    ctx.arc(EMERGENCY_POS.x * sx, EMERGENCY_POS.y * sy, 2.5, 0, Math.PI * 2);
    ctx.fill();

    for (const c of CONSOLES) {
      ctx.fillStyle = c.kind === 'security' ? '#38bdf8' : '#a78bfa';
      ctx.fillRect(c.x * sx - 2, c.y * sy - 2, 4, 4);
    }

    if (local.role === 'CREW') {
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
