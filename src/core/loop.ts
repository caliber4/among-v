export const FIXED_DT = 1 / 60;
export const MAX_RAW_DT = 0.05; // Prevents teleporting after tab switches or frame stalls
const MAX_STEPS_PER_FRAME = 5;

export interface LoopCallbacks {
  step: (dt: number) => void;
  render: (alpha: number, nowMs: number) => void;
  onError: (err: unknown) => void;
}

/**
 * Fixed-timestep 60 FPS loop with clamped delta time and error boundary.
 * Explicitly cancels its RAF handle on stop() to prevent leaks.
 */
export class FixedLoop {
  private rafId: number | null = null;
  private running = false;
  private runGen = 0;
  private lastMs = 0;
  private accumulator = 0;
  private callbacks: LoopCallbacks;
  private framesSinceCheck = 0;
  private fps = 60;
  private fpsSampleStart = 0;

  constructor(callbacks: LoopCallbacks) {
    this.callbacks = callbacks;
  }

  get currentFps(): number {
    return this.fps;
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.runGen++;
    this.lastMs = performance.now();
    this.fpsSampleStart = this.lastMs;
    this.framesSinceCheck = 0;
    this.accumulator = 0;
    this.rafId = window.requestAnimationFrame(this.tick);
  }

  stop(): void {
    this.running = false;
    this.runGen++;
    if (this.rafId !== null) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.accumulator = 0;
  }

  private tick = (nowMs: number): void => {
    if (!this.running) return;
    const gen = this.runGen;
    try {
      let rawDt = (nowMs - this.lastMs) / 1000;
      this.lastMs = nowMs;
      if (!Number.isFinite(rawDt) || rawDt < 0) rawDt = 0;
      if (rawDt > MAX_RAW_DT) rawDt = MAX_RAW_DT;

      this.accumulator += rawDt;
      let steps = 0;
      while (this.accumulator >= FIXED_DT && steps < MAX_STEPS_PER_FRAME) {
        this.callbacks.step(FIXED_DT);
        this.accumulator -= FIXED_DT;
        steps++;
      }
      if (steps >= MAX_STEPS_PER_FRAME) {
        this.accumulator = 0;
      }

      this.callbacks.render(this.accumulator / FIXED_DT, nowMs);

      this.framesSinceCheck++;
      const elapsed = nowMs - this.fpsSampleStart;
      if (elapsed >= 1000) {
        this.fps = Math.round((this.framesSinceCheck * 1000) / elapsed);
        this.framesSinceCheck = 0;
        this.fpsSampleStart = nowMs;
      }
    } catch (err) {
      this.callbacks.onError(err);
    }

    if (this.running && gen === this.runGen) {
      this.rafId = window.requestAnimationFrame(this.tick);
    }
  };
}
