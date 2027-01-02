import { MiniTaskKind } from '../../types';
import { iconSvg } from '../icons';
import { MiniTaskCallbacks, MiniTaskInstance, mountMiniTask } from './miniTasks';

const TASK_TIMEOUT_MS = 45000;

export class TaskModal {
  private el: HTMLDivElement;
  private titleEl: HTMLElement;
  private bodyEl: HTMLElement;
  private timerEl: HTMLElement;
  private stampEl: HTMLElement;
  private activeTask: MiniTaskInstance | null = null;
  private timeoutId: number | null = null;
  private tickId: number | null = null;
  private deadline = 0;
  private isOpenFlag = false;
  private onCloseCb: () => void;

  constructor(parent: HTMLElement, onClose: () => void) {
    this.onCloseCb = onClose;
    this.el = document.createElement('div');
    this.el.className = 'modal-backdrop hidden';
    this.el.setAttribute('role', 'dialog');
    this.el.setAttribute('aria-modal', 'true');
    this.el.setAttribute('aria-label', 'Mini task');
    this.el.innerHTML = `
      <div class="task-card">
        <i class="screw tl"></i><i class="screw tr"></i><i class="screw bl"></i><i class="screw br"></i>
        <div class="modal-header">
          <span class="modal-title" data-title>TASK</span>
          <div class="modal-header-right">
            <span class="task-timer" data-timer>45s</span>
            <button type="button" class="icon-btn" data-close aria-label="Close task">${iconSvg('close', 20)}</button>
          </div>
        </div>
        <div class="task-body" data-body></div>
        <div class="task-stamp hidden" data-stamp>COMPLETE</div>
      </div>
    `;
    parent.appendChild(this.el);
    this.titleEl = this.el.querySelector('[data-title]')!;
    this.bodyEl = this.el.querySelector('[data-body]')!;
    this.timerEl = this.el.querySelector('[data-timer]')!;
    this.stampEl = this.el.querySelector('[data-stamp]')!;

    this.el.querySelector('[data-close]')?.addEventListener('click', () => this.close());
    let backdropPressed = false;
    this.el.addEventListener('pointerdown', (e) => {
      backdropPressed = e.target === this.el;
    });
    this.el.addEventListener('pointercancel', () => { backdropPressed = false; });
    this.el.addEventListener('click', (e) => {
      if (backdropPressed && e.target === this.el) this.close();
      backdropPressed = false;
    });
  }

  get isOpen(): boolean {
    return this.isOpenFlag;
  }

  open(kind: MiniTaskKind, title: string, cb: MiniTaskCallbacks): void {
    this.close(false);
    this.isOpenFlag = true;
    this.titleEl.textContent = title.toUpperCase();
    this.bodyEl.innerHTML = '';
    this.stampEl.classList.add('hidden');
    this.el.classList.remove('hidden');

    this.deadline = performance.now() + TASK_TIMEOUT_MS;
    this.timerEl.textContent = '45s';
    this.tickId = window.setInterval(() => {
      const rem = Math.max(0, Math.ceil((this.deadline - performance.now()) / 1000));
      this.timerEl.textContent = `${rem}s`;
    }, 500);
    this.timeoutId = window.setTimeout(() => this.close(), TASK_TIMEOUT_MS);

    let completed = false;
    this.activeTask = mountMiniTask(kind, this.bodyEl, {
      onTick: cb.onTick,
      onSnap: cb.onSnap,
      onError: cb.onError,
      onComplete: () => {
        if (completed || !this.isOpenFlag) return;
        completed = true;
        if (this.timeoutId !== null) {
          window.clearTimeout(this.timeoutId);
          this.timeoutId = null;
        }
        if (this.tickId !== null) {
          window.clearInterval(this.tickId);
          this.tickId = null;
        }
        this.stampEl.classList.remove('hidden');
        cb.onComplete();
        if (this.timeoutId !== null) {
          window.clearTimeout(this.timeoutId);
        }
        if (this.isOpenFlag) {
          this.timeoutId = window.setTimeout(() => this.close(), 420);
        }
      },
    });
  }

  close(notify = true): void {
    if (this.timeoutId !== null) {
      window.clearTimeout(this.timeoutId);
      this.timeoutId = null;
    }
    if (this.tickId !== null) {
      window.clearInterval(this.tickId);
      this.tickId = null;
    }
    if (this.activeTask) {
      this.activeTask.destroy();
      this.activeTask = null;
    }
    this.bodyEl.innerHTML = '';
    this.stampEl.classList.add('hidden');
    if (this.isOpenFlag) {
      this.isOpenFlag = false;
      this.el.classList.add('hidden');
      if (notify) this.onCloseCb();
    }
  }

  destroy(): void {
    this.close(false);
    this.el.remove();
  }
}
