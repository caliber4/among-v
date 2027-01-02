import { MiniTaskKind } from '../../types';

export interface MiniTaskCallbacks {
  onComplete: () => void;
  onTick: () => void;
  onSnap?: () => void;
  onError: () => void;
}

export interface MiniTaskInstance {
  destroy: () => void;
}

function shuffle<T>(arr: T[]): T[] {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

/**
 * Mounts one of 10 tactile mouse + touch mini-tasks into `container`.
 * Every task returns a strict destroy() handle removing all listeners, timers, and RAFs.
 */
export function mountMiniTask(
  kind: MiniTaskKind,
  container: HTMLElement,
  cb: MiniTaskCallbacks
): MiniTaskInstance {
  switch (kind) {
    case 'wires':
      return createWiresTask(container, cb);
    case 'sequence':
      return createSequenceTask(container, cb);
    case 'dial':
      return createDialTask(container, cb);
    case 'debris':
      return createDebrisSortTask(container, cb);
    case 'switches':
      return createSwitchesTask(container, cb);
    case 'fuel':
      return createFuelTask(container, cb);
    case 'keycard':
      return createKeycardTask(container, cb);
    case 'meteors':
      return createMeteorsTask(container, cb);
    case 'signal':
      return createSignalTask(container, cb);
    case 'centrifuge':
      return createCentrifugeTask(container, cb);
  }
}

/* 1. Connect matching colored wires with copper prongs & snap sparks */
function createWiresTask(container: HTMLElement, cb: MiniTaskCallbacks): MiniTaskInstance {
  const colors = [
    { id: 'r', color: '#ef4444', sym: 'A' },
    { id: 'b', color: '#3b82f6', sym: 'B' },
    { id: 'y', color: '#facc15', sym: 'C' },
    { id: 'g', color: '#22c55e', sym: 'D' },
  ];
  const rightOrder = shuffle(colors);
  const connected = new Map<string, number>();
  let draggingLeft: number | null = null;
  let activePointerId: number | null = null;
  let downX = 0;
  let downY = 0;
  let dragMoved = false;
  let lastDragEndAt = -Infinity;
  let dragX = 0;
  let dragY = 0;
  let done = false;

  container.innerHTML = `
    <div class="task-hint">Drag or tap matching cables across</div>
    <div class="wires-board metal-panel" style="position:relative;touch-action:none;">
      <i class="screw tl"></i><i class="screw tr"></i><i class="screw bl"></i><i class="screw br"></i>
      <svg class="wires-svg" viewBox="0 0 360 240" preserveAspectRatio="none"></svg>
      <div class="wires-col wires-left">
        ${colors.map((c, i) => `<button type="button" class="wire-node" data-side="L" data-idx="${i}" style="--wc:${c.color}" aria-label="Left cable ${c.sym}"><span>${c.sym}</span></button>`).join('')}
      </div>
      <div class="wires-col wires-right">
        ${rightOrder.map((c, i) => `<button type="button" class="wire-node" data-side="R" data-idx="${i}" style="--wc:${c.color}" aria-label="Right socket ${c.sym}"><span>${c.sym}</span></button>`).join('')}
      </div>
    </div>
  `;

  const board = container.querySelector('.wires-board') as HTMLElement;
  const svg = container.querySelector('.wires-svg') as SVGSVGElement;
  const yPos = [34, 92, 150, 208];
  const timers: number[] = [];

  const renderLines = () => {
    const lines: string[] = [];
    for (const [id, rIdx] of connected.entries()) {
      const lIdx = colors.findIndex((c) => c.id === id);
      if (lIdx === -1) continue;
      const col = colors[lIdx].color;
      lines.push(`<path d="M 48 ${yPos[lIdx]} C 140 ${yPos[lIdx]}, 220 ${yPos[rIdx]}, 312 ${yPos[rIdx]}" stroke="#0f172a" stroke-width="14" stroke-linecap="round" fill="none"/>`);
      lines.push(`<path d="M 48 ${yPos[lIdx]} C 140 ${yPos[lIdx]}, 220 ${yPos[rIdx]}, 312 ${yPos[rIdx]}" stroke="${col}" stroke-width="9" stroke-linecap="round" fill="none"/>`);
    }
    if (draggingLeft !== null) {
      const col = colors[draggingLeft].color;
      lines.push(`<path d="M 48 ${yPos[draggingLeft]} C 140 ${yPos[draggingLeft]}, ${dragX - 60} ${dragY}, ${dragX} ${dragY}" stroke="${col}" stroke-width="9" stroke-linecap="round" stroke-dasharray="10 6" fill="none" opacity="0.88"/>`);
    }
    svg.innerHTML = lines.join('');
  };

  const sparkAt = (el: HTMLElement) => {
    el.classList.add('wire-snapped');
    const id = window.setTimeout(() => el.classList.remove('wire-snapped'), 280);
    timers.push(id);
  };

  const toSvgCoords = (ev: PointerEvent): [number, number] => {
    const rect = board.getBoundingClientRect();
    return [
      ((ev.clientX - rect.left) / Math.max(1, rect.width)) * 360,
      ((ev.clientY - rect.top) / Math.max(1, rect.height)) * 240,
    ];
  };

  const onDown = (e: PointerEvent) => {
    if (done) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (activePointerId !== null) return;
    const btn = (e.target as HTMLElement).closest('.wire-node[data-side="L"]') as HTMLElement | null;
    if (!btn) return;
    const idx = Number(btn.dataset.idx);
    if (connected.has(colors[idx].id)) return;
    e.preventDefault();
    activePointerId = e.pointerId;
    downX = e.clientX;
    downY = e.clientY;
    dragMoved = false;
    draggingLeft = idx;
    [dragX, dragY] = toSvgCoords(e);
    cb.onTick();
    renderLines();
  };

  const onMove = (e: PointerEvent) => {
    if (draggingLeft === null || e.pointerId !== activePointerId) return;
    if (!dragMoved && Math.hypot(e.clientX - downX, e.clientY - downY) > 6) {
      dragMoved = true;
    }
    [dragX, dragY] = toSvgCoords(e);
    renderLines();
  };

  const onUp = (e: PointerEvent) => {
    if (draggingLeft === null || e.pointerId !== activePointerId) return;
    const wasDrag = dragMoved;
    if (wasDrag) {
      const el = document.elementFromPoint(e.clientX, e.clientY)?.closest('.wire-node[data-side="R"]') as HTMLElement | null;
      if (el) {
        const rIdx = Number(el.dataset.idx);
        const lColor = colors[draggingLeft];
        if (rightOrder[rIdx].id === lColor.id) {
          connected.set(lColor.id, rIdx);
          if (selectedLeft === draggingLeft) {
            selectedLeft = null;
            container.querySelectorAll('.wire-node').forEach((n) => n.classList.remove('selected'));
          }
          sparkAt(el);
          (cb.onSnap ?? cb.onTick)();
          if (connected.size === colors.length && !done) {
            done = true;
            cb.onComplete();
          }
        } else {
          cb.onError();
        }
      }
      lastDragEndAt = performance.now();
    }
    draggingLeft = null;
    activePointerId = null;
    dragMoved = false;
    renderLines();
  };

  let selectedLeft: number | null = null;
  const onClick = (e: MouseEvent) => {
    if (done) return;
    // Ignore synthetic click emitted immediately after a drag release
    if (performance.now() - lastDragEndAt < 180) return;
    const btn = (e.target as HTMLElement).closest('.wire-node') as HTMLElement | null;
    if (!btn) return;
    const side = btn.dataset.side;
    const idx = Number(btn.dataset.idx);
    if (side === 'L') {
      if (connected.has(colors[idx].id)) return;
      selectedLeft = idx;
      container.querySelectorAll('.wire-node').forEach((n) => n.classList.remove('selected'));
      btn.classList.add('selected');
      cb.onTick();
    } else if (side === 'R' && selectedLeft !== null) {
      const lColor = colors[selectedLeft];
      if (rightOrder[idx].id === lColor.id) {
        connected.set(lColor.id, idx);
        container.querySelectorAll('.wire-node').forEach((n) => n.classList.remove('selected'));
        selectedLeft = null;
        sparkAt(btn);
        renderLines();
        (cb.onSnap ?? cb.onTick)();
        if (connected.size === colors.length && !done) {
          done = true;
          cb.onComplete();
        }
      } else {
        cb.onError();
      }
    }
  };

  const onCancel = (e: PointerEvent) => {
    if (draggingLeft === null || e.pointerId !== activePointerId) return;
    if (dragMoved) lastDragEndAt = performance.now();
    draggingLeft = null;
    activePointerId = null;
    dragMoved = false;
    renderLines();
  };

  board.addEventListener('pointerdown', onDown);
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
  window.addEventListener('pointercancel', onCancel);
  board.addEventListener('click', onClick);
  renderLines();

  return {
    destroy: () => {
      board.removeEventListener('pointerdown', onDown);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
      board.removeEventListener('click', onClick);
      timers.forEach((id) => window.clearTimeout(id));
    },
  };
}

/* 2. Tap numbered nodes in sequence (1-8) */
function createSequenceTask(container: HTMLElement, cb: MiniTaskCallbacks): MiniTaskInstance {
  const nums = shuffle([1, 2, 3, 4, 5, 6, 7, 8]);
  let expected = 1;
  let done = false;
  const timers: number[] = [];

  container.innerHTML = `
    <div class="task-hint" data-seq-hint>Tap 1 to 8 in order (Next: <strong>1</strong>)</div>
    <div class="seq-grid metal-panel">
      ${nums.map((n) => `<button type="button" class="seq-btn" data-num="${n}">${n}</button>`).join('')}
    </div>
  `;

  const grid = container.querySelector('.seq-grid') as HTMLElement;
  const seqHint = container.querySelector('[data-seq-hint]') as HTMLElement;
  const onClick = (e: MouseEvent) => {
    if (done) return;
    const btn = (e.target as HTMLElement).closest('.seq-btn') as HTMLButtonElement | null;
    if (!btn || btn.disabled) return;
    const n = Number(btn.dataset.num);
    if (n === expected) {
      btn.classList.add('seq-done');
      btn.disabled = true;
      expected++;
      if (expected <= 8) seqHint.innerHTML = `Tap 1 to 8 in order (Next: <strong>${expected}</strong>)`;
      else seqHint.textContent = 'SEQUENCE COMPLETE';
      (cb.onSnap ?? cb.onTick)();
      if (expected > 8) {
        done = true;
        cb.onComplete();
      }
    } else {
      btn.classList.add('seq-err');
      timers.push(window.setTimeout(() => btn.classList.remove('seq-err'), 240));
      cb.onError();
    }
  };

  grid.addEventListener('click', onClick);
  return {
    destroy: () => {
      grid.removeEventListener('click', onClick);
      timers.forEach((id) => window.clearTimeout(id));
    },
  };
}

/* 3. Calibrate moving dial / timing ring (3 locks) */
function createDialTask(container: HTMLElement, cb: MiniTaskCallbacks): MiniTaskInstance {
  let locks = 0;
  let angle = 0;
  let targetStart = 30;
  const targetSpan = 56;
  let dir = 1;
  let rafId: number | null = null;
  let last = performance.now();
  let done = false;

  container.innerHTML = `
    <div class="task-hint">Tap LOCK inside the green zone</div>
    <div class="dial-wrap metal-panel">
      <svg class="dial-svg" viewBox="0 0 200 200" aria-hidden="true">
        <circle cx="100" cy="100" r="76" fill="none" stroke="#1e293b" stroke-width="18"/>
        <path class="dial-zone" fill="none" stroke="#22c55e" stroke-width="18" stroke-linecap="round"/>
        <line class="dial-needle" x1="100" y1="100" x2="100" y2="24" stroke="#f8fafc" stroke-width="5" stroke-linecap="round"/>
        <circle cx="100" cy="100" r="10" fill="#38bdf8"/>
      </svg>
      <div class="dial-pips">
        <span class="pip"></span><span class="pip"></span><span class="pip"></span>
      </div>
      <button type="button" class="task-primary-btn" data-lock>LOCK</button>
    </div>
  `;

  const zone = container.querySelector('.dial-zone') as SVGPathElement;
  const needle = container.querySelector('.dial-needle') as SVGLineElement;
  const pips = container.querySelectorAll('.pip');
  const btn = container.querySelector('[data-lock]') as HTMLButtonElement;

  const arcPath = (startDeg: number, endDeg: number): string => {
    const r = 76;
    const rad = (d: number) => ((d - 90) * Math.PI) / 180;
    const x1 = 100 + Math.cos(rad(startDeg)) * r;
    const y1 = 100 + Math.sin(rad(startDeg)) * r;
    const x2 = 100 + Math.cos(rad(endDeg)) * r;
    const y2 = 100 + Math.sin(rad(endDeg)) * r;
    return `M ${x1} ${y1} A ${r} ${r} 0 0 1 ${x2} ${y2}`;
  };

  const setNewTarget = () => {
    targetStart = Math.floor(Math.random() * 280) + 20;
    zone.setAttribute('d', arcPath(targetStart, targetStart + targetSpan));
  };
  setNewTarget();

  const tick = (now: number) => {
    if (done) return;
    const dt = Math.min(0.05, Math.max(0, (now - last) / 1000));
    last = now;
    angle = (angle + dir * (135 + locks * 38) * dt + 360) % 360;
    const rad = ((angle - 90) * Math.PI) / 180;
    needle.setAttribute('x2', String(100 + Math.cos(rad) * 76));
    needle.setAttribute('y2', String(100 + Math.sin(rad) * 76));
    rafId = window.requestAnimationFrame(tick);
  };
  rafId = window.requestAnimationFrame(tick);

  const onLock = () => {
    if (done) return;
    const delta = (angle - targetStart + 360) % 360;
    const hit = delta <= targetSpan + 6 || delta >= 354;
    if (hit) {
      pips[locks]?.classList.add('pip-on');
      locks++;
      dir *= -1;
      (cb.onSnap ?? cb.onTick)();
      if (locks >= 3) {
        done = true;
        if (rafId !== null) window.cancelAnimationFrame(rafId);
        cb.onComplete();
      } else {
        setNewTarget();
      }
    } else {
      cb.onError();
    }
  };
  btn.addEventListener('click', onLock);

  return {
    destroy: () => {
      done = true;
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      btn.removeEventListener('click', onLock);
    },
  };
}

/* 4. Clear debris / eject shapes from chute */
function createDebrisSortTask(container: HTMLElement, cb: MiniTaskCallbacks): MiniTaskInstance {
  const shapes = shuffle([
    { shape: 'circle', color: '#38bdf8' },
    { shape: 'square', color: '#f59e0b' },
    { shape: 'triangle', color: '#10b981' },
    { shape: 'circle', color: '#ec4899' },
    { shape: 'square', color: '#a78bfa' },
    { shape: 'triangle', color: '#f97316' },
  ]);
  let remaining = shapes.length;
  const timers: number[] = [];

  container.innerHTML = `
    <div class="task-hint">Tap debris to eject it from the chute</div>
    <div class="debris-field metal-panel">
      ${shapes
        .map(
          (s, i) =>
            `<button type="button" class="debris-item debris-${s.shape}" data-idx="${i}" style="--dc:${s.color};left:${14 + (i % 3) * 28 + Math.random() * 6}%;top:${18 + Math.floor(i / 3) * 38 + Math.random() * 8}%;" aria-label="Clear ${s.shape} debris"></button>`
        )
        .join('')}
      <div class="debris-counter"><span data-count>${remaining}</span> LEFT</div>
    </div>
  `;

  const field = container.querySelector('.debris-field') as HTMLElement;
  const counter = container.querySelector('[data-count]') as HTMLElement;

  const onClick = (e: MouseEvent) => {
    const item = (e.target as HTMLElement).closest('.debris-item') as HTMLButtonElement | null;
    if (!item || item.dataset.cleared === '1') return;
    item.dataset.cleared = '1';
    item.classList.add('debris-out');
    remaining--;
    counter.textContent = String(remaining);
    (cb.onSnap ?? cb.onTick)();
    if (remaining <= 0) {
      timers.push(window.setTimeout(() => cb.onComplete(), 220));
    }
  };
  field.addEventListener('click', onClick);

  return {
    destroy: () => {
      field.removeEventListener('click', onClick);
      timers.forEach((id) => window.clearTimeout(id));
    },
  };
}

/* 5. Flip power switches with mechanical detent feel */
function createSwitchesTask(container: HTMLElement, cb: MiniTaskCallbacks): MiniTaskInstance {
  const states = [false, true, false, false, true].map((v, i) => (i === 0 ? false : Math.random() < 0.45 && v));
  if (states.every(Boolean)) states[2] = false;
  let done = false;

  container.innerHTML = `
    <div class="task-hint">Flip every breaker to ON</div>
    <div class="switch-row metal-panel">
      ${states
        .map(
          (on, i) => `
        <button type="button" class="breaker ${on ? 'is-on' : ''}" data-idx="${i}" aria-pressed="${on}" aria-label="Breaker ${i + 1}">
          <span class="breaker-led"></span>
          <span class="breaker-lever"></span>
          <span class="breaker-lbl">${on ? 'ON' : 'OFF'}</span>
        </button>`
        )
        .join('')}
    </div>
  `;

  const row = container.querySelector('.switch-row') as HTMLElement;
  const onClick = (e: MouseEvent) => {
    if (done) return;
    const btn = (e.target as HTMLElement).closest('.breaker') as HTMLButtonElement | null;
    if (!btn) return;
    const idx = Number(btn.dataset.idx);
    states[idx] = !states[idx];
    btn.classList.toggle('is-on', states[idx]);
    btn.setAttribute('aria-pressed', String(states[idx]));
    const lbl = btn.querySelector('.breaker-lbl');
    if (lbl) lbl.textContent = states[idx] ? 'ON' : 'OFF';
    (cb.onSnap ?? cb.onTick)();
    if (states.every(Boolean)) {
      done = true;
      cb.onComplete();
    }
  };
  row.addEventListener('click', onClick);

  return { destroy: () => row.removeEventListener('click', onClick) };
}

/* 6. Fuel transfer with animated rising bubbles */
function createFuelTask(container: HTMLElement, cb: MiniTaskCallbacks): MiniTaskInstance {
  let level = 0;
  let holding = false;
  let activePointerId: number | null = null;
  let keyHolding = false;
  let rafId: number | null = null;
  let last = performance.now();
  let done = false;

  container.innerHTML = `
    <div class="task-hint">Hold FILL until tank hits green (82-100%)</div>
    <div class="fuel-wrap metal-panel">
      <div class="fuel-tank">
        <div class="fuel-band"></div>
        <div class="fuel-fill"><span class="fuel-bubble b1"></span><span class="fuel-bubble b2"></span></div>
      </div>
      <div class="fuel-controls">
        <div class="fuel-readout">0%</div>
        <button type="button" class="task-primary-btn fuel-btn" data-fill>HOLD TO FILL</button>
      </div>
    </div>
  `;

  const fill = container.querySelector('.fuel-fill') as HTMLElement;
  const readout = container.querySelector('.fuel-readout') as HTMLElement;
  const btn = container.querySelector('[data-fill]') as HTMLButtonElement;

  const update = (now: number) => {
    if (done) return;
    const dt = Math.min(0.05, Math.max(0, (now - last) / 1000));
    last = now;
    if (holding) {
      level = Math.min(100, level + dt * 54);
      fill.style.height = `${level}%`;
      readout.textContent = `${Math.round(level)}%`;
      if (level >= 82) fill.classList.add('ready');
      if (level >= 100) {
        done = true;
        holding = false;
        activePointerId = null;
        keyHolding = false;
        cb.onComplete();
        return;
      }
    }
    fill.classList.toggle('is-pouring', holding);
    rafId = window.requestAnimationFrame(update);
  };
  rafId = window.requestAnimationFrame(update);

  const finishIfReady = () => {
    if (holding && level >= 82 && !done) {
      done = true;
      holding = false;
      activePointerId = null;
      keyHolding = false;
      cb.onComplete();
    }
  };

  const startHold = (e: PointerEvent) => {
    if (done) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (activePointerId !== null) return;
    e.preventDefault();
    activePointerId = e.pointerId;
    holding = true;
    cb.onTick();
  };
  const endPointer = (e: PointerEvent) => {
    if (activePointerId === null || e.pointerId !== activePointerId) return;
    activePointerId = null;
    if (!keyHolding) {
      finishIfReady();
      holding = false;
    }
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (done || e.repeat) return;
    if (e.key === ' ' || e.key === 'Enter') {
      e.preventDefault();
      if (!keyHolding) {
        keyHolding = true;
        holding = true;
        cb.onTick();
      }
    }
  };
  const onKeyUp = (e: KeyboardEvent) => {
    if (done) return;
    if (e.key === ' ' || e.key === 'Enter') {
      e.preventDefault();
      if (!keyHolding) return;
      keyHolding = false;
      if (activePointerId === null) {
        finishIfReady();
        holding = false;
      }
    }
  };
  const onBlur = () => {
    keyHolding = false;
    if (activePointerId === null) holding = false;
  };

  btn.addEventListener('pointerdown', startHold);
  btn.addEventListener('keydown', onKeyDown);
  btn.addEventListener('keyup', onKeyUp);
  btn.addEventListener('blur', onBlur);
  window.addEventListener('pointerup', endPointer);
  window.addEventListener('pointercancel', endPointer);

  return {
    destroy: () => {
      done = true;
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      btn.removeEventListener('pointerdown', startHold);
      btn.removeEventListener('keydown', onKeyDown);
      btn.removeEventListener('keyup', onKeyUp);
      btn.removeEventListener('blur', onBlur);
      window.removeEventListener('pointerup', endPointer);
      window.removeEventListener('pointercancel', endPointer);
    },
  };
}

/* 7. Keycard swipe with realistic speed feedback & spring bounce */
function createKeycardTask(container: HTMLElement, cb: MiniTaskCallbacks): MiniTaskInstance {
  let dragging = false;
  let activePointerId: number | null = null;
  let keyActive = false;
  let keyPx = 0;
  let startX = 0;
  let startTime = 0;
  let progress = 0;
  let done = false;

  container.innerHTML = `
    <div class="task-hint" data-status>Swipe pass card steadily across</div>
    <div class="card-reader metal-panel">
      <i class="screw tl"></i><i class="screw tr"></i><i class="screw bl"></i><i class="screw br"></i>
      <div class="card-slot"></div>
      <div class="keycard" data-card role="slider" aria-label="Keycard pass" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0" tabindex="0">
        <div class="keycard-chip"></div>
        <div class="keycard-label">AEGIS PASS</div>
      </div>
    </div>
  `;

  const card = container.querySelector('[data-card]') as HTMLElement;
  const reader = container.querySelector('.card-reader') as HTMLElement;
  const status = container.querySelector('[data-status]') as HTMLElement;

  const getMaxPx = () => Math.max(120, reader.clientWidth - card.clientWidth - 20);

  const setX = (px: number) => {
    const maxPx = getMaxPx();
    const clamped = Math.max(0, Math.min(maxPx, px));
    card.style.transform = `translateX(${clamped}px)`;
    progress = clamped / maxPx;
    card.setAttribute('aria-valuenow', String(Math.round(progress * 100)));
  };

  const resetCard = (msg: string, isErr: boolean) => {
    keyActive = false;
    keyPx = 0;
    status.textContent = msg;
    status.classList.toggle('status-err', isErr);
    card.style.transition = 'transform 280ms cubic-bezier(0.34, 1.56, 0.64, 1)';
    setX(0);
    if (isErr) cb.onError();
  };

  const evaluateSwipe = () => {
    const elapsed = performance.now() - startTime;
    if (progress < 0.85) resetCard('Incomplete read. Swipe all the way.', true);
    else if (elapsed < 220) resetCard('Too fast! Swipe smoothly.', true);
    else if (elapsed > 1950) resetCard('Too slow! Keep moving.', true);
    else {
      done = true;
      keyActive = false;
      status.textContent = 'ACCESS GRANTED';
      status.classList.remove('status-err');
      status.classList.add('status-ok');
      (cb.onSnap ?? cb.onTick)();
      cb.onComplete();
    }
  };

  const onDown = (e: PointerEvent) => {
    if (done) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (activePointerId !== null) return;
    e.preventDefault();
    activePointerId = e.pointerId;
    keyActive = false;
    keyPx = 0;
    dragging = true;
    card.style.transition = 'none';
    startX = e.clientX;
    startTime = performance.now();
    cb.onTick();
  };

  const onMove = (e: PointerEvent) => {
    if (!dragging || done || e.pointerId !== activePointerId) return;
    setX(e.clientX - startX);
  };

  const onUp = (e: PointerEvent) => {
    if (!dragging || done || e.pointerId !== activePointerId) return;
    dragging = false;
    activePointerId = null;
    evaluateSwipe();
  };

  const onKey = (e: KeyboardEvent) => {
    if (done || dragging) return;
    if (e.key === 'ArrowRight') {
      e.preventDefault();
      const maxPx = getMaxPx();
      if (!keyActive) {
        keyActive = true;
        keyPx = 0;
        startTime = performance.now();
        card.style.transition = 'transform 80ms linear';
        cb.onTick();
      }
      keyPx = Math.min(maxPx, keyPx + maxPx * 0.14);
      setX(keyPx);
      if (progress >= 0.98) {
        evaluateSwipe();
      }
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      if (!keyActive) return;
      const maxPx = getMaxPx();
      keyPx = Math.max(0, keyPx - maxPx * 0.14);
      setX(keyPx);
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      if (keyActive && progress > 0) {
        evaluateSwipe();
      } else {
        status.textContent = 'Swipe across or press Right Arrow steadily.';
        status.classList.remove('status-err');
      }
    }
  };

  const onCancel = (e: PointerEvent) => {
    if (!dragging || done || e.pointerId !== activePointerId) return;
    dragging = false;
    activePointerId = null;
    resetCard('Swipe cancelled. Try again.', false);
  };

  card.addEventListener('pointerdown', onDown);
  card.addEventListener('keydown', onKey);
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
  window.addEventListener('pointercancel', onCancel);

  return {
    destroy: () => {
      card.removeEventListener('pointerdown', onDown);
      card.removeEventListener('keydown', onKey);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
    },
  };
}

/* 8. NEW: Meteor Defense (tap incoming rocks on a circular turret radar) */
function createMeteorsTask(container: HTMLElement, cb: MiniTaskCallbacks): MiniTaskInstance {
  let cleared = 0;
  const target = 6;
  let done = false;
  let rafId: number | null = null;
  let last = performance.now();

  container.innerHTML = `
    <div class="task-hint">Tap 6 incoming meteors</div>
    <div class="radar-scope metal-panel" data-scope>
      <div class="radar-ring r1"></div>
      <div class="radar-ring r2"></div>
      <div class="radar-sweep"></div>
      <div class="debris-counter"><span data-mc>0</span> / ${target}</div>
    </div>
  `;

  const scope = container.querySelector('[data-scope]') as HTMLElement;
  const counter = container.querySelector('[data-mc]') as HTMLElement;
  const hitTimers: number[] = [];
  const rocks: Array<{ el: HTMLButtonElement; x: number; y: number; vx: number; vy: number }> = [];

  const spawnRock = () => {
    if (done || rocks.length >= 4) return;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'meteor-rock';
    btn.setAttribute('aria-label', 'Destroy meteor');
    btn.innerHTML = `<svg viewBox="0 0 36 36" width="32" height="32" aria-hidden="true"><polygon points="18,2 30,9 34,22 24,33 10,32 3,20 7,8" fill="#ea580c" stroke="#fef08a" stroke-width="2.2"/><circle cx="14" cy="14" r="4" fill="#9a3412"/><circle cx="23" cy="21" r="3" fill="#9a3412"/></svg>`;
    const spawnAngle = Math.random() * Math.PI * 2;
    const spawnR = 22 + Math.random() * 14;
    const x = 50 + Math.cos(spawnAngle) * spawnR;
    const y = 50 + Math.sin(spawnAngle) * spawnR;
    const moveAngle = spawnAngle + Math.PI + (Math.random() - 0.5) * 1.1;
    const speed = 13 + Math.random() * 13;
    const vx = Math.cos(moveAngle) * speed;
    const vy = Math.sin(moveAngle) * speed;
    btn.style.left = `${x}%`;
    btn.style.top = `${y}%`;
    scope.appendChild(btn);
    rocks.push({ el: btn, x, y, vx, vy });
  };

  for (let i = 0; i < 3; i++) spawnRock();

  const onClick = (e: MouseEvent) => {
    if (done) return;
    const btn = (e.target as HTMLElement).closest('.meteor-rock') as HTMLButtonElement | null;
    if (!btn) return;
    const idx = rocks.findIndex((r) => r.el === btn);
    if (idx === -1) return;
    rocks.splice(idx, 1);
    btn.classList.add('meteor-hit');
    const rmTimer = window.setTimeout(() => btn.remove(), 180);
    hitTimers.push(rmTimer);
    cleared++;
    counter.textContent = String(cleared);
    (cb.onSnap ?? cb.onTick)();
    if (cleared >= target) {
      done = true;
      cb.onComplete();
    } else {
      spawnRock();
    }
  };
  scope.addEventListener('click', onClick);

  const tick = (now: number) => {
    if (done) return;
    const dt = Math.min(0.05, Math.max(0, (now - last) / 1000));
    last = now;
    for (const r of rocks) {
      r.x += r.vx * dt;
      r.y += r.vy * dt;
      const dx = r.x - 50;
      const dy = r.y - 50;
      const dist = Math.hypot(dx, dy);
      if (dist >= 40) {
        const nx = dx / dist;
        const ny = dy / dist;
        const dot = r.vx * nx + r.vy * ny;
        if (dot > 0) {
          r.vx -= 2 * dot * nx;
          r.vy -= 2 * dot * ny;
        }
        r.x = 50 + nx * 40;
        r.y = 50 + ny * 40;
      }
      r.el.style.left = `${r.x}%`;
      r.el.style.top = `${r.y}%`;
    }
    rafId = window.requestAnimationFrame(tick);
  };
  rafId = window.requestAnimationFrame(tick);

  return {
    destroy: () => {
      done = true;
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      scope.removeEventListener('click', onClick);
      hitTimers.forEach((id) => window.clearTimeout(id));
    },
  };
}

/* 9. Signal Match (align oscillating dual sine waves with live sync feedback) */
function createSignalTask(container: HTMLElement, cb: MiniTaskCallbacks): MiniTaskInstance {
  const targetFreq = 2 + Math.floor(Math.random() * 3) * 0.5;
  const phaseChoices = [-2, -1.5, -1, 1, 1.5, 2];
  const targetPhase = phaseChoices[Math.floor(Math.random() * phaseChoices.length)];
  const FREQ_MIN = 1;
  const FREQ_MAX = 4;
  const PHASE_MIN = -2;
  const PHASE_MAX = 2;
  const STEP = 0.5;
  const HOLD_DURATION = 0.4;

  let freq = 1.5;
  let phase = 0;
  let waveTime = 0;
  let rafId: number | null = null;
  let last = performance.now();
  let holdMatch = 0;
  let prevFreqLocked = false;
  let prevPhaseLocked = false;
  let done = false;

  const formatPhase = (p: number): string => (p > 0 ? `+${p.toFixed(1)}` : p.toFixed(1));

  container.innerHTML = `
    <div class="task-hint" data-sig-hint>Match frequency first, then align phase</div>
    <div class="signal-wrap metal-panel">
      <div class="signal-screen">
        <svg class="signal-svg" viewBox="0 0 320 120" aria-hidden="true">
          <g class="signal-grid" stroke="rgba(148,163,184,0.16)" stroke-width="1">
            <line x1="0" y1="30" x2="320" y2="30"/>
            <line x1="0" y1="60" x2="320" y2="60" stroke="rgba(148,163,184,0.3)" stroke-dasharray="4 4"/>
            <line x1="0" y1="90" x2="320" y2="90"/>
            <line x1="80" y1="0" x2="80" y2="120"/>
            <line x1="160" y1="0" x2="160" y2="120"/>
            <line x1="240" y1="0" x2="240" y2="120"/>
          </g>
          <path class="wave-target" fill="none" stroke="#f59e0b" stroke-width="3.5" stroke-dasharray="7 5" opacity="0.95"/>
          <path class="wave-user" fill="none" stroke="#2dd4bf" stroke-width="4" stroke-linecap="round"/>
        </svg>
        <div class="signal-meter">
          <div class="signal-meter-head">
            <span>ALIGNMENT</span>
            <strong data-sync-pct>0%</strong>
          </div>
          <div class="signal-meter-track">
            <div class="signal-meter-fill" data-sync-fill></div>
          </div>
        </div>
      </div>

      <div class="signal-control">
        <div class="signal-control-head">
          <label for="sig-freq-input">FREQUENCY</label>
          <div class="signal-control-meta">
            <span class="signal-val" data-freq-val>${freq.toFixed(1)} Hz</span>
            <span class="signal-badge" data-freq-badge>OFF</span>
          </div>
        </div>
        <div class="signal-slider-bar">
          <button type="button" class="signal-step-btn" data-step="freq:-1" aria-label="Decrease frequency">-</button>
          <input id="sig-freq-input" type="range" class="signal-range" data-freq min="${FREQ_MIN}" max="${FREQ_MAX}" step="${STEP}" value="${freq}"/>
          <button type="button" class="signal-step-btn" data-step="freq:1" aria-label="Increase frequency">+</button>
        </div>
      </div>

      <div class="signal-control">
        <div class="signal-control-head">
          <label for="sig-phase-input">PHASE</label>
          <div class="signal-control-meta">
            <span class="signal-val" data-phase-val>${formatPhase(phase)}</span>
            <span class="signal-badge" data-phase-badge>OFF</span>
          </div>
        </div>
        <div class="signal-slider-bar">
          <button type="button" class="signal-step-btn" data-step="phase:-1" aria-label="Decrease phase">-</button>
          <input id="sig-phase-input" type="range" class="signal-range" data-phase min="${PHASE_MIN}" max="${PHASE_MAX}" step="${STEP}" value="${phase}"/>
          <button type="button" class="signal-step-btn" data-step="phase:1" aria-label="Increase phase">+</button>
        </div>
      </div>
    </div>
  `;

  const wrap = container.querySelector('.signal-wrap') as HTMLElement;
  const targetPath = container.querySelector('.wave-target') as SVGPathElement;
  const userPath = container.querySelector('.wave-user') as SVGPathElement;
  const hint = container.querySelector('[data-sig-hint]') as HTMLElement;
  const syncPctEl = container.querySelector('[data-sync-pct]') as HTMLElement;
  const syncFillEl = container.querySelector('[data-sync-fill]') as HTMLElement;
  const freqInp = container.querySelector('[data-freq]') as HTMLInputElement;
  const phaseInp = container.querySelector('[data-phase]') as HTMLInputElement;
  const freqValEl = container.querySelector('[data-freq-val]') as HTMLElement;
  const phaseValEl = container.querySelector('[data-phase-val]') as HTMLElement;
  const freqBadge = container.querySelector('[data-freq-badge]') as HTMLElement;
  const phaseBadge = container.querySelector('[data-phase-badge]') as HTMLElement;

  const makeWave = (f: number, p: number, time: number): string => {
    let d = '';
    for (let x = 0; x <= 320; x += 4) {
      const y = 60 + Math.sin((x / 320) * Math.PI * 2 * f + p + time) * 34;
      d += x === 0 ? `M ${x} ${y.toFixed(1)}` : ` L ${x} ${y.toFixed(1)}`;
    }
    return d;
  };

  const clampStep = (val: number, min: number, max: number): number =>
    Math.max(min, Math.min(max, Math.round(val / STEP) * STEP));

  const syncControlReadouts = (silent = false) => {
    freqValEl.textContent = `${freq.toFixed(1)} Hz`;
    phaseValEl.textContent = formatPhase(phase);
    const freqLocked = Math.abs(freq - targetFreq) < 0.05;
    const phaseLocked = Math.abs(phase - targetPhase) < 0.05;

    freqBadge.textContent = freqLocked ? 'LOCKED' : freq < targetFreq ? 'LOW' : 'HIGH';
    freqBadge.classList.toggle('is-locked', freqLocked);
    phaseBadge.textContent = phaseLocked ? 'LOCKED' : 'ALIGN';
    phaseBadge.classList.toggle('is-locked', phaseLocked);

    userPath.setAttribute(
      'stroke',
      freqLocked && phaseLocked ? '#4ade80' : freqLocked ? '#38bdf8' : '#2dd4bf'
    );
    if (!silent && ((freqLocked && !prevFreqLocked) || (phaseLocked && !prevPhaseLocked))) {
      (cb.onSnap ?? cb.onTick)();
    }
    prevFreqLocked = freqLocked;
    prevPhaseLocked = phaseLocked;
  };

  const setFreq = (val: number) => {
    if (done) return;
    freq = clampStep(val, FREQ_MIN, FREQ_MAX);
    freqInp.value = String(freq);
    syncControlReadouts();
    cb.onTick();
  };

  const setPhase = (val: number) => {
    if (done) return;
    phase = clampStep(val, PHASE_MIN, PHASE_MAX);
    phaseInp.value = String(phase);
    syncControlReadouts();
    cb.onTick();
  };

  const onFreq = () => setFreq(Number(freqInp.value));
  const onPhase = () => setPhase(Number(phaseInp.value));
  const onStepClick = (e: MouseEvent) => {
    const btn = (e.target as HTMLElement).closest('[data-step]') as HTMLButtonElement | null;
    if (!btn || done) return;
    const [kind, dirStr] = (btn.dataset.step ?? '').split(':');
    const delta = Number(dirStr) * STEP;
    if (kind === 'freq') setFreq(freq + delta);
    else if (kind === 'phase') setPhase(phase + delta);
  };

  freqInp.addEventListener('input', onFreq);
  phaseInp.addEventListener('input', onPhase);
  wrap.addEventListener('click', onStepClick);
  syncControlReadouts(true);

  const tick = (now: number) => {
    if (done) return;
    const dt = Math.min(0.05, Math.max(0, (now - last) / 1000));
    last = now;

    const freqLocked = Math.abs(freq - targetFreq) < 0.05;
    const phaseLocked = Math.abs(phase - targetPhase) < 0.05;
    const matched = freqLocked && phaseLocked;

    const driftSpeed = matched ? 0.08 : freqLocked ? 0.25 : 0.55;
    waveTime += dt * driftSpeed;
    targetPath.setAttribute('d', makeWave(targetFreq, targetPhase, waveTime));
    userPath.setAttribute('d', makeWave(freq, phase, waveTime));

    const freqScore = Math.max(0, 1 - Math.abs(freq - targetFreq) / 2.0);
    const phaseScore = Math.max(0, 1 - Math.abs(phase - targetPhase) / 3.0);
    const alignPct = matched ? 100 : Math.min(99, Math.round((freqScore * 0.55 + phaseScore * 0.45) * 100));
    syncPctEl.textContent = `${alignPct}%`;
    syncFillEl.style.width = `${alignPct}%`;
    syncFillEl.classList.toggle('is-locked', matched);
    syncFillEl.classList.toggle('is-close', !matched && freqLocked);

    if (matched) {
      holdMatch += dt;
      const pct = Math.min(100, Math.round((holdMatch / HOLD_DURATION) * 100));
      hint.textContent = `LOCKING SIGNAL... ${pct}%`;
      hint.classList.add('status-ok');
      if (holdMatch >= HOLD_DURATION) {
        done = true;
        (cb.onSnap ?? cb.onTick)();
        cb.onComplete();
        return;
      }
    } else {
      holdMatch = Math.max(0, holdMatch - dt * 1.5);
      hint.textContent = freqLocked
        ? 'Frequency locked! Align the phase'
        : 'Match frequency first, then align phase';
      hint.classList.remove('status-ok');
    }
    rafId = window.requestAnimationFrame(tick);
  };
  rafId = window.requestAnimationFrame(tick);

  return {
    destroy: () => {
      done = true;
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      freqInp.removeEventListener('input', onFreq);
      phaseInp.removeEventListener('input', onPhase);
      wrap.removeEventListener('click', onStepClick);
    },
  };
}

/* 10. NEW: Sample Centrifuge (spin vials, pick the glowing anomaly vial) */
function createCentrifugeTask(container: HTMLElement, cb: MiniTaskCallbacks): MiniTaskInstance {
  const anomalyIdx = Math.floor(Math.random() * 4);
  let state: 'idle' | 'spinning' | 'pick' | 'done' = 'idle';
  const timers: number[] = [];

  container.innerHTML = `
    <div class="task-hint" data-chint>Press SPIN to analyze samples</div>
    <div class="centrifuge-wrap metal-panel">
      <div class="vial-row" data-vials>
        ${[0, 1, 2, 3].map((i) => `<button type="button" class="vial" data-v="${i}" disabled aria-label="Sample vial ${i + 1}"><span class="vial-liquid"></span></button>`).join('')}
      </div>
      <button type="button" class="task-primary-btn" data-spin>SPIN</button>
    </div>
  `;

  const hint = container.querySelector('[data-chint]') as HTMLElement;
  const row = container.querySelector('[data-vials]') as HTMLElement;
  const spinBtn = container.querySelector('[data-spin]') as HTMLButtonElement;
  const vials = Array.from(container.querySelectorAll('.vial')) as HTMLButtonElement[];

  const onSpin = () => {
    if (state !== 'idle') return;
    state = 'spinning';
    spinBtn.disabled = true;
    row.classList.add('is-spinning');
    hint.textContent = 'Analyzing...';
    cb.onTick();
    timers.push(
      window.setTimeout(() => {
        row.classList.remove('is-spinning');
        state = 'pick';
        hint.textContent = 'Tap the amber anomaly vial';
        vials.forEach((v, i) => {
          v.disabled = false;
          if (i === anomalyIdx) v.classList.add('is-anomaly');
        });
        (cb.onSnap ?? cb.onTick)();
      }, 1500)
    );
  };

  const onPick = (e: MouseEvent) => {
    if (state !== 'pick') return;
    const btn = (e.target as HTMLElement).closest('.vial') as HTMLButtonElement | null;
    if (!btn) return;
    const idx = Number(btn.dataset.v);
    if (idx === anomalyIdx) {
      state = 'done';
      hint.textContent = 'ANOMALY ISOLATED';
      hint.classList.add('status-ok');
      cb.onComplete();
    } else {
      btn.classList.add('vial-err');
      timers.push(window.setTimeout(() => btn.classList.remove('vial-err'), 280));
      cb.onError();
    }
  };

  spinBtn.addEventListener('click', onSpin);
  row.addEventListener('click', onPick);

  return {
    destroy: () => {
      spinBtn.removeEventListener('click', onSpin);
      row.removeEventListener('click', onPick);
      timers.forEach((id) => window.clearTimeout(id));
    },
  };
}
