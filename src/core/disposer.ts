export type CleanupFn = () => void;

/**
 * Deterministic cleanup registry that guarantees zero leaked listeners,
 * timers, intervals, or animation frames across resets and unmounts.
 */
export class Disposer {
  private cleanups: CleanupFn[] = [];
  private timeouts = new Set<number>();
  private intervals = new Set<number>();
  private rafs = new Set<number>();
  private disposed = false;

  add(fn: CleanupFn): CleanupFn {
    if (this.disposed) {
      fn();
      return () => {};
    }
    this.cleanups.push(fn);
    return () => {
      const idx = this.cleanups.indexOf(fn);
      if (idx !== -1) this.cleanups.splice(idx, 1);
    };
  }

  listen<K extends keyof WindowEventMap>(
    target: Window,
    type: K,
    handler: (ev: WindowEventMap[K]) => void,
    options?: AddEventListenerOptions | boolean
  ): CleanupFn;
  listen<K extends keyof DocumentEventMap>(
    target: Document,
    type: K,
    handler: (ev: DocumentEventMap[K]) => void,
    options?: AddEventListenerOptions | boolean
  ): CleanupFn;
  listen<K extends keyof HTMLElementEventMap>(
    target: HTMLElement,
    type: K,
    handler: (ev: HTMLElementEventMap[K]) => void,
    options?: AddEventListenerOptions | boolean
  ): CleanupFn;
  listen(
    target: EventTarget,
    type: string,
    handler: EventListenerOrEventListenerObject,
    options?: AddEventListenerOptions | boolean
  ): CleanupFn {
    target.addEventListener(type, handler, options);
    return this.add(() => target.removeEventListener(type, handler, options));
  }

  setTimeout(fn: () => void, ms: number): number {
    const id = window.setTimeout(() => {
      this.timeouts.delete(id);
      if (!this.disposed) fn();
    }, ms);
    this.timeouts.add(id);
    return id;
  }

  clearTimeout(id: number): void {
    if (this.timeouts.delete(id)) {
      window.clearTimeout(id);
    }
  }

  setInterval(fn: () => void, ms: number): number {
    const id = window.setInterval(() => {
      if (!this.disposed) fn();
    }, ms);
    this.intervals.add(id);
    return id;
  }

  clearInterval(id: number): void {
    if (this.intervals.delete(id)) {
      window.clearInterval(id);
    }
  }

  requestAnimationFrame(fn: FrameRequestCallback): number {
    const id = window.requestAnimationFrame((t) => {
      this.rafs.delete(id);
      if (!this.disposed) fn(t);
    });
    this.rafs.add(id);
    return id;
  }

  cancelAnimationFrame(id: number): void {
    if (this.rafs.delete(id)) {
      window.cancelAnimationFrame(id);
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const id of this.timeouts) window.clearTimeout(id);
    this.timeouts.clear();
    for (const id of this.intervals) window.clearInterval(id);
    this.intervals.clear();
    for (const id of this.rafs) window.cancelAnimationFrame(id);
    this.rafs.clear();
    while (this.cleanups.length > 0) {
      const fn = this.cleanups.pop();
      try {
        fn?.();
      } catch {
        // Never allow one teardown error to block remaining cleanups
      }
    }
  }

  /** Clears all registered resources and allows reuse (e.g., on match reset). */
  reset(): void {
    this.dispose();
    this.disposed = false;
  }
}
