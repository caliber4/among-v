/**
 * Hybrid CC0 sample + procedural Web Audio synthesizer for Among V.
 * - Plays crisp CC0 public-domain Kenney SFX (./sfx/*.mp3) decoded into AudioBuffers
 * - Falls back seamlessly to procedural tones while loading or if offline
 * - Strictly enforces forceMuted for Free4Talk DISPLAY_MODE === 'MINIMIZED'
 * - Cleans up every transient node on onended for 24+ hour zero-leak stability
 */

const SFX_FILES: Record<string, string> = {
  click: './sfx/click.mp3',
  cam: './sfx/cam.mp3',
  door: './sfx/door.mp3',
  task_open: './sfx/task_open.mp3',
  tick: './sfx/tick.mp3',
  snap: './sfx/snap.mp3',
  error: './sfx/error.mp3',
  task_done: './sfx/task_done.mp3',
  elim: './sfx/elim.mp3',
  vent: './sfx/vent.mp3',
  meeting: './sfx/meeting.mp3',
  alarm: './sfx/alarm.mp3',
  vote: './sfx/vote.mp3',
  pop: './sfx/pop.mp3',
  eject: './sfx/eject.mp3',
  win: './sfx/win.mp3',
  lose: './sfx/lose.mp3',
};

export class SoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private activeNodes = new Set<AudioNode>();
  private alarmTimers: number[] = [];
  private buffers = new Map<string, AudioBuffer>();
  private loadingStarted = false;
  private sfxEnabled = true;
  private hapticsEnabled = true;
  private masterVolume = 0.7;
  private forceMuted = false;
  private stepParity = false;
  private lastBeatMs = 0;

  private get effectiveGain(): number {
    return this.forceMuted ? 0 : Math.max(0, Math.min(1, this.masterVolume)) * 0.6;
  }

  configure(sfx: boolean, _music: boolean, haptics: boolean, masterVolume?: number): void {
    this.sfxEnabled = sfx;
    this.hapticsEnabled = haptics;
    if (!sfx) this.clearAlarmTimers();
    if (masterVolume !== undefined && Number.isFinite(masterVolume)) {
      this.masterVolume = Math.max(0, Math.min(1, masterVolume));
    }
    if (this.masterGain && this.ctx) {
      try {
        this.masterGain.gain.setTargetAtTime(this.effectiveGain, this.ctx.currentTime, 0.03);
      } catch {
        // Safe no-op
      }
    }
  }

  setMasterVolume(volume: number): void {
    if (!Number.isFinite(volume)) return;
    this.masterVolume = Math.max(0, Math.min(1, volume));
    if (this.masterGain && this.ctx) {
      try {
        this.masterGain.gain.setTargetAtTime(this.effectiveGain, this.ctx.currentTime, 0.03);
      } catch {
        // Safe no-op
      }
    }
  }

  /** Required for Free4Talk DISPLAY_MODE === 'MINIMIZED' compliance. */
  setForceMuted(muted: boolean): void {
    this.forceMuted = muted;
    if (muted) this.clearAlarmTimers();
    if (this.masterGain && this.ctx) {
      try {
        this.masterGain.gain.setTargetAtTime(this.effectiveGain, this.ctx.currentTime, 0.04);
      } catch {
        // Safe no-op
      }
    }
  }

  /** Must be called from a user gesture to satisfy browser autoplay rules. */
  unlock(): void {
    try {
      if (!this.ctx) {
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (!AudioCtx) return;
        this.ctx = new AudioCtx();
        this.masterGain = this.ctx.createGain();
        this.masterGain.gain.value = this.effectiveGain;
        this.masterGain.connect(this.ctx.destination);
        this.initNoiseBuffer();
      }
      if (this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
      if (!this.loadingStarted) {
        this.loadingStarted = true;
        this.preloadSamples();
      }
    } catch {
      // Gracefully operate silently if audio is blocked
    }
  }

  private initNoiseBuffer(): void {
    if (!this.ctx) return;
    const len = Math.max(1, Math.floor(this.ctx.sampleRate * 0.065));
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      // Softened noise distribution avoids harsh digital hiss on steps
      data[i] = (Math.random() * 2 - 1) * (1 - i / len);
    }
    this.noiseBuffer = buf;
  }

  private preloadSamples(): void {
    if (!this.ctx) return;
    const ctx = this.ctx;
    let failed = 0;
    for (const [key, url] of Object.entries(SFX_FILES)) {
      if (this.buffers.has(key)) continue;
      fetch(url)
        .then((res) => (res.ok ? res.arrayBuffer() : null))
        .then((buf) => {
          if (!buf || this.ctx !== ctx) return null;
          return ctx.decodeAudioData(buf);
        })
        .then((decoded) => {
          if (decoded && this.ctx === ctx) {
            this.buffers.set(key, decoded);
          }
        })
        .catch(() => {
          failed++;
          if (failed > 0 && this.ctx === ctx) {
            this.loadingStarted = false;
          }
        });
    }
  }

  private playSample(key: string, volume = 0.7, rate = 1, jitter = 0): boolean {
    if (this.forceMuted || !this.sfxEnabled || !this.ctx || !this.masterGain) return false;
    if (this.ctx.state !== 'running') return false;
    const buffer = this.buffers.get(key);
    if (!buffer) return false;
    try {
      const src = this.ctx.createBufferSource();
      const gain = this.ctx.createGain();
      src.buffer = buffer;
      src.playbackRate.value = rate + (jitter > 0 ? (Math.random() * 2 - 1) * jitter : 0);
      gain.gain.value = volume;
      src.connect(gain);
      gain.connect(this.masterGain);
      this.activeNodes.add(src);
      this.activeNodes.add(gain);
      src.onended = () => {
        try {
          src.disconnect();
          gain.disconnect();
        } catch {
          // Ignore
        }
        this.activeNodes.delete(src);
        this.activeNodes.delete(gain);
      };
      src.start();
      return true;
    } catch {
      return false;
    }
  }

  /** Continuous background ambience intentionally disabled for clean silent gameplay. */
  setRoomAmbience(_roomId: string): void {
    // No-op kept for caller compatibility
  }

  /** Pulses a subtle low tension heartbeat when Core meltdown nears zero. */
  tickTension(remainingSec: number, nowMs: number): void {
    if (this.forceMuted || !this.sfxEnabled || remainingSec > 15 || remainingSec <= 0) return;
    const interval = remainingSec < 6 ? 480 : remainingSec < 10 ? 680 : 920;
    if (nowMs - this.lastBeatMs < interval) return;
    this.lastBeatMs = nowMs;
    this.tone(72, 42, 0.14, 'sine', 0.28, 0);
    this.tone(58, 36, 0.16, 'sine', 0.2, 0.13);
  }

  vibrate(pattern: number | number[]): void {
    if (!this.hapticsEnabled) return;
    try {
      if ('vibrate' in navigator) {
        navigator.vibrate(pattern);
      }
    } catch {
      // Ignore unsupported environments
    }
  }

  private tone(
    freq: number,
    endFreq: number,
    duration: number,
    type: OscillatorType,
    volume = 0.3,
    delay = 0
  ): void {
    if (this.forceMuted || !this.sfxEnabled || !this.ctx || !this.masterGain) return;
    if (this.ctx.state !== 'running') return;
    try {
      const now = this.ctx.currentTime + delay;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, now);
      if (endFreq !== freq) {
        osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), now + duration);
      }
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(volume, now + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
      osc.connect(gain);
      gain.connect(this.masterGain);
      this.activeNodes.add(osc);
      this.activeNodes.add(gain);
      osc.onended = () => {
        osc.disconnect();
        gain.disconnect();
        this.activeNodes.delete(osc);
        this.activeNodes.delete(gain);
      };
      osc.start(now);
      osc.stop(now + duration + 0.02);
    } catch {
      // Safe no-op
    }
  }

  /** Soft, muffled alternating rubber-boot deck tap (zero harsh clicks or repetitive sample buzz). */
  playStep(): void {
    if (this.forceMuted || !this.sfxEnabled || !this.ctx || !this.masterGain) return;
    if (this.ctx.state !== 'running') return;
    this.stepParity = !this.stepParity;
    const now = this.ctx.currentTime;
    const left = this.stepParity;
    const jitter = (Math.random() - 0.5) * 14;

    // 1. Soft low sole thump
    this.tone(left ? 84 + jitter * 0.4 : 94 + jitter * 0.4, left ? 44 : 48, 0.042, 'sine', 0.055, 0);

    // 2. Subtle filtered air/shoe-brush puff
    if (!this.noiseBuffer) return;
    try {
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const filter = this.ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.value = (left ? 390 : 455) + jitter;
      filter.Q.value = 1.6;
      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(0.06, now + 0.006);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.048);

      src.connect(filter);
      filter.connect(gain);
      gain.connect(this.masterGain);
      this.activeNodes.add(src);
      this.activeNodes.add(filter);
      this.activeNodes.add(gain);
      src.onended = () => {
        try {
          src.disconnect();
          filter.disconnect();
          gain.disconnect();
        } catch {
          // Ignore
        }
        this.activeNodes.delete(src);
        this.activeNodes.delete(filter);
        this.activeNodes.delete(gain);
      };
      src.start(now);
      src.stop(now + 0.055);
    } catch {
      // Safe no-op
    }
  }

  playClick(): void {
    if (!this.playSample('click', 0.48, 1.0, 0.05)) {
      this.tone(520, 680, 0.055, 'sine', 0.16);
    }
  }

  playCameraSwitch(): void {
    if (!this.playSample('cam', 0.5, 1.05, 0.04)) {
      this.tone(860, 1080, 0.045, 'square', 0.08);
      this.tone(420, 560, 0.05, 'sine', 0.1, 0.03);
    }
  }

  playDoorSeal(): void {
    if (!this.playSample('door', 0.72, 0.94, 0.03)) {
      this.tone(155, 62, 0.34, 'sawtooth', 0.2);
      this.tone(95, 52, 0.4, 'triangle', 0.22, 0.05);
    }
  }

  playTaskOpen(): void {
    if (!this.playSample('task_open', 0.58, 1.0, 0.03)) {
      this.tone(360, 540, 0.1, 'sine', 0.2);
      this.tone(540, 720, 0.09, 'triangle', 0.15, 0.06);
    }
  }

  playTaskTick(): void {
    if (!this.playSample('tick', 0.45, 1.0, 0.08)) {
      this.tone(600 + Math.random() * 140, 740, 0.045, 'sine', 0.15);
    }
  }

  playTaskSnap(): void {
    if (!this.playSample('snap', 0.65, 1.05, 0.05)) {
      this.tone(760, 1020, 0.07, 'triangle', 0.2);
      this.tone(1140, 880, 0.05, 'sine', 0.12, 0.03);
    }
  }

  playTaskError(): void {
    if (!this.playSample('error', 0.65, 0.96, 0.03)) {
      this.tone(210, 140, 0.18, 'sawtooth', 0.2);
    }
    this.vibrate([25, 35, 25]);
  }

  playTaskComplete(): void {
    if (!this.playSample('task_done', 0.78, 1.0)) {
      this.tone(523.25, 523.25, 0.12, 'triangle', 0.22, 0);
      this.tone(659.25, 659.25, 0.14, 'triangle', 0.22, 0.08);
      this.tone(783.99, 783.99, 0.16, 'triangle', 0.22, 0.16);
      this.tone(1046.5, 1046.5, 0.28, 'sine', 0.24, 0.24);
    }
    this.vibrate([20, 20, 35]);
  }

  playEliminate(isVictim = false): void {
    const ok = this.playSample('elim', 0.9, 0.85);
    // Layer subtle sub-thump beneath metal impact for punch!
    this.tone(102, 36, 0.3, 'sine', ok ? 0.28 : 0.38, 0.01);
    if (!ok) this.tone(260, 56, 0.26, 'sawtooth', 0.34);
    if (isVictim) {
      // Iconic sharp dissonant victim screech stinger
      this.tone(920, 620, 0.28, 'sawtooth', 0.14, 0.0);
      this.tone(977, 659, 0.3, 'triangle', 0.16, 0.02);
      this.tone(140, 52, 0.34, 'sine', 0.22, 0.32);
    }
    this.vibrate(isVictim ? [80, 35, 110] : [60, 30, 80]);
  }

  playVent(): void {
    if (!this.playSample('vent', 0.68, 0.95, 0.06)) {
      this.tone(320, 120, 0.11, 'square', 0.14);
      this.tone(190, 440, 0.14, 'triangle', 0.18, 0.05);
    }
  }

  playMeetingStinger(): void {
    const ok = this.playSample('meeting', 0.75, 0.9);
    // Layer subtle brass horn stinger for iconic meeting slam
    this.tone(196, 146.8, 0.38, 'sawtooth', ok ? 0.14 : 0.22, 0);
    this.tone(392, 293.7, 0.42, 'triangle', ok ? 0.14 : 0.24, 0.03);
    this.vibrate([90, 50, 120]);
  }

  private clearAlarmTimers(): void {
    for (const id of this.alarmTimers) {
      window.clearTimeout(id);
    }
    this.alarmTimers = [];
  }

  playAlarm(): void {
    this.clearAlarmTimers();
    const ok = this.playSample('alarm', 0.65, 0.95);
    if (!ok) {
      this.tone(720, 480, 0.22, 'sawtooth', 0.22, 0);
      this.tone(480, 720, 0.22, 'sawtooth', 0.22, 0.22);
    } else {
      this.alarmTimers.push(window.setTimeout(() => this.playSample('alarm', 0.55, 1.1), 220));
      this.alarmTimers.push(window.setTimeout(() => this.playSample('alarm', 0.55, 0.9), 440));
    }
    this.vibrate([80, 60, 120]);
  }

  playVote(): void {
    if (!this.playSample('vote', 0.62, 1.0, 0.03)) {
      this.tone(440, 587.33, 0.09, 'sine', 0.2);
    }
    this.vibrate(15);
  }

  playVoteRevealPop(): void {
    if (!this.playSample('pop', 0.55, 1.0, 0.12)) {
      this.tone(540 + Math.random() * 180, 760, 0.06, 'triangle', 0.15);
    }
  }

  playEject(): void {
    const ok = this.playSample('eject', 0.72, 0.75);
    this.tone(240, 68, 0.95, 'triangle', ok ? 0.14 : 0.2, 0.12);
    if (!ok) this.tone(480, 95, 0.85, 'sine', 0.26);
  }

  playVictory(crewWon: boolean): void {
    if (crewWon) {
      if (!this.playSample('win', 0.82, 1.0)) {
        this.tone(440, 440, 0.16, 'triangle', 0.24, 0);
        this.tone(554.37, 554.37, 0.16, 'triangle', 0.24, 0.13);
        this.tone(659.25, 659.25, 0.2, 'triangle', 0.24, 0.26);
        this.tone(880, 880, 0.44, 'sine', 0.28, 0.39);
      } else {
        this.tone(523.25, 659.25, 0.24, 'triangle', 0.12, 0.08);
        this.tone(783.99, 1046.5, 0.4, 'sine', 0.14, 0.22);
      }
    } else {
      if (!this.playSample('lose', 0.82, 0.92)) {
        this.tone(220, 196, 0.24, 'sawtooth', 0.22, 0);
        this.tone(196, 164.81, 0.26, 'sawtooth', 0.22, 0.22);
        this.tone(164.81, 110, 0.55, 'sawtooth', 0.24, 0.46);
      } else {
        this.tone(196, 110, 0.55, 'sawtooth', 0.12, 0.12);
      }
    }
  }

  dispose(): void {
    this.clearAlarmTimers();
    this.noiseBuffer = null;
    for (const node of this.activeNodes) {
      try {
        node.disconnect();
      } catch {
        // Ignore
      }
    }
    this.activeNodes.clear();
    this.buffers.clear();
    if (this.masterGain) {
      try {
        this.masterGain.disconnect();
      } catch {
        // Ignore
      }
      this.masterGain = null;
    }
    if (this.ctx) {
      try {
        void this.ctx.close();
      } catch {
        // Ignore
      }
      this.ctx = null;
    }
  }
}
