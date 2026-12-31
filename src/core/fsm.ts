import { GamePhase } from '../types';

export type PhaseListener = (next: GamePhase, prev: GamePhase) => void;

const LEGAL_TRANSITIONS: Record<GamePhase, readonly GamePhase[]> = {
  LOBBY: ['ROLE_REVEAL', 'RESET'],
  ROLE_REVEAL: ['PLAYING', 'RESET', 'LOBBY'],
  PLAYING: ['MEETING_BANNER', 'MEETING', 'RESULTS', 'RESET', 'LOBBY'],
  MEETING_BANNER: ['MEETING', 'VOTING', 'RESULTS', 'RESET', 'LOBBY'],
  MEETING: ['VOTING', 'VOTE_REVEAL', 'PLAYING', 'RESULTS', 'RESET', 'LOBBY'],
  VOTING: ['VOTE_REVEAL', 'EJECTION', 'PLAYING', 'RESULTS', 'RESET', 'LOBBY'],
  VOTE_REVEAL: ['EJECTION', 'PLAYING', 'RESULTS', 'RESET', 'LOBBY'],
  EJECTION: ['PLAYING', 'RESULTS', 'RESET', 'LOBBY'],
  RESULTS: ['RESET', 'LOBBY'],
  RESET: ['LOBBY', 'ROLE_REVEAL'],
};

/**
 * Strict Finite State Machine driving every match phase with legal transition
 * enforcement and hard per-phase timeout auto-recovery.
 */
export class GameFSM {
  private _phase: GamePhase = 'LOBBY';
  private _enteredAt = 0;
  private _timeoutMs = 0;
  private _onTimeout: (() => void) | null = null;
  private listeners = new Set<PhaseListener>();

  get phase(): GamePhase {
    return this._phase;
  }

  get enteredAt(): number {
    return this._enteredAt;
  }

  get timeoutMs(): number {
    return this._timeoutMs;
  }

  get remainingMs(): number {
    if (this._timeoutMs <= 0) return Infinity;
    return Math.max(0, this._enteredAt + this._timeoutMs - performance.now());
  }

  get elapsedMs(): number {
    return Math.max(0, performance.now() - this._enteredAt);
  }

  subscribe(listener: PhaseListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  transition(
    next: GamePhase,
    options?: { timeoutMs?: number; onTimeout?: () => void; force?: boolean }
  ): boolean {
    const prev = this._phase;
    if (!options?.force && !LEGAL_TRANSITIONS[prev].includes(next)) {
      console.warn(`[Among V FSM] Blocked illegal transition: ${prev} -> ${next}`);
      return false;
    }
    this._phase = next;
    this._enteredAt = performance.now();
    this._timeoutMs = options?.timeoutMs ?? 0;
    this._onTimeout = options?.onTimeout ?? null;

    for (const listener of this.listeners) {
      try {
        listener(next, prev);
      } catch (err) {
        console.error('[Among V FSM] Listener error:', err);
      }
    }
    return true;
  }

  /** Called every frame by the game loop to enforce hard phase timeouts. */
  checkTimeout(nowMs: number): void {
    if (this._timeoutMs <= 0 || !this._onTimeout) return;
    if (nowMs >= this._enteredAt + this._timeoutMs) {
      const cb = this._onTimeout;
      this._timeoutMs = 0;
      this._onTimeout = null;
      cb();
    }
  }

  clearListeners(): void {
    this.listeners.clear();
  }
}
