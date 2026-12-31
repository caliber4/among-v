/**
 * Layered procedural Web Audio synthesizer with room ambience tinting,
 * core meltdown heartbeat tension, strict node lifecycle cleanup,
 * and zero external audio asset requests.
 */
export class SoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private ambientGain: GainNode | null = null;
  private ambientFilter: BiquadFilterNode | null = null;
  private ambientOscs: OscillatorNode[] = [];
  private activeNodes = new Set<AudioNode>();
  private sfxEnabled = true;
  private musicEnabled = true;
  private hapticsEnabled = true;
  private forceMuted = false;
  private currentRoomId = 'atrium';
  private lastBeatMs = 0;

  configure(sfx: boolean, music: boolean, haptics: boolean): void {
    this.sfxEnabled = sfx;
    this.musicEnabled = music;
    this.hapticsEnabled = haptics;
    this.updateAmbientState();
  }

  /** Required for Free4Talk DISPLAY_MODE === 'MINIMIZED' compliance. */
  setForceMuted(muted: boolean): void {
    this.forceMuted = muted;
    if (this.masterGain && this.ctx) {
      try {
        this.masterGain.gain.setTargetAtTime(muted ? 0 : 0.28, this.ctx.currentTime, 0.04);
      } catch {
        // Safe no-op
      }
    }
    this.updateAmbientState();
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
        this.masterGain.gain.value = this.forceMuted ? 0 : 0.28;
        this.masterGain.connect(this.ctx.destination);
      }
      if (this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
      this.updateAmbientState();
    } catch {
      // Gracefully operate silently if audio is blocked
    }
  }

  setRoomAmbience(roomId: string): void {
    if (this.currentRoomId === roomId || !this.ambientFilter || !this.ctx) return;
    this.currentRoomId = roomId;
    const freqMap: Record<string, number> = {
      reactor: 145,
      engine: 165,
      power: 185,
      medbay: 270,
      lab: 250,
      bridge: 310,
      cargo: 205,
      atrium: 240,
    };
    try {
      this.ambientFilter.frequency.setTargetAtTime(freqMap[roomId] ?? 220, this.ctx.currentTime, 0.35);
    } catch {
      // Safe no-op
    }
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

  private updateAmbientState(): void {
    if (!this.ctx || !this.masterGain) return;
    if (this.musicEnabled && this.ambientOscs.length === 0) {
      const gain = this.ctx.createGain();
      gain.gain.value = 0.048;
      const filter = this.ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 220;
      filter.connect(gain);
      gain.connect(this.masterGain);

      const freqs = [55, 82.41, 110];
      for (const f of freqs) {
        const osc = this.ctx.createOscillator();
        osc.type = f === 55 ? 'sine' : 'triangle';
        osc.frequency.value = f;
        osc.connect(filter);
        osc.start();
        this.ambientOscs.push(osc);
      }
      this.ambientGain = gain;
      this.ambientFilter = filter;
    } else if (!this.musicEnabled && this.ambientOscs.length > 0) {
      this.stopAmbient();
    }
  }

  private stopAmbient(): void {
    for (const osc of this.ambientOscs) {
      try {
        osc.stop();
        osc.disconnect();
      } catch {
        // Already stopped
      }
    }
    this.ambientOscs = [];
    if (this.ambientFilter) {
      try {
        this.ambientFilter.disconnect();
      } catch {
        // Ignore
      }
      this.ambientFilter = null;
    }
    if (this.ambientGain) {
      try {
        this.ambientGain.disconnect();
      } catch {
        // Ignore
      }
      this.ambientGain = null;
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
    if (!this.sfxEnabled || !this.ctx || !this.masterGain) return;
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

  playStep(): void {
    this.tone(110 + Math.random() * 25, 65, 0.055, 'triangle', 0.13);
  }

  playClick(): void {
    this.tone(520, 680, 0.055, 'sine', 0.16);
  }

  playCameraSwitch(): void {
    this.tone(860, 1080, 0.045, 'square', 0.08);
    this.tone(420, 560, 0.05, 'sine', 0.1, 0.03);
  }

  playDoorSeal(): void {
    this.tone(155, 62, 0.34, 'sawtooth', 0.2);
    this.tone(95, 52, 0.4, 'triangle', 0.22, 0.05);
  }

  playTaskOpen(): void {
    this.tone(360, 540, 0.1, 'sine', 0.2);
    this.tone(540, 720, 0.09, 'triangle', 0.15, 0.06);
  }

  playTaskTick(): void {
    this.tone(600 + Math.random() * 140, 740, 0.045, 'sine', 0.15);
  }

  playTaskSnap(): void {
    this.tone(760, 1020, 0.07, 'triangle', 0.2);
    this.tone(1140, 880, 0.05, 'sine', 0.12, 0.03);
  }

  playTaskError(): void {
    this.tone(210, 140, 0.18, 'sawtooth', 0.2);
    this.vibrate([25, 35, 25]);
  }

  playTaskComplete(): void {
    this.tone(523.25, 523.25, 0.12, 'triangle', 0.22, 0);
    this.tone(659.25, 659.25, 0.14, 'triangle', 0.22, 0.08);
    this.tone(783.99, 783.99, 0.16, 'triangle', 0.22, 0.16);
    this.tone(1046.5, 1046.5, 0.28, 'sine', 0.24, 0.24);
    this.vibrate([20, 20, 35]);
  }

  playEliminate(): void {
    this.tone(260, 56, 0.26, 'sawtooth', 0.34);
    this.tone(102, 38, 0.34, 'sine', 0.38, 0.03);
    this.vibrate([60, 30, 80]);
  }

  playVent(): void {
    // Metallic clank + hydraulic air slide
    this.tone(320, 120, 0.11, 'square', 0.14);
    this.tone(190, 440, 0.14, 'triangle', 0.18, 0.05);
    this.tone(380, 140, 0.16, 'sine', 0.16, 0.14);
  }

  playMeetingStinger(): void {
    this.tone(196, 146.8, 0.38, 'sawtooth', 0.22, 0);
    this.tone(392, 293.7, 0.42, 'triangle', 0.24, 0.03);
    this.tone(784, 587.3, 0.32, 'sine', 0.16, 0.06);
    this.vibrate([90, 50, 120]);
  }

  playAlarm(): void {
    this.tone(720, 480, 0.22, 'sawtooth', 0.22, 0);
    this.tone(480, 720, 0.22, 'sawtooth', 0.22, 0.22);
    this.tone(720, 480, 0.22, 'sawtooth', 0.22, 0.44);
    this.vibrate([80, 60, 120]);
  }

  playVote(): void {
    this.tone(440, 587.33, 0.09, 'sine', 0.2);
    this.vibrate(15);
  }

  playVoteRevealPop(): void {
    this.tone(540 + Math.random() * 180, 760, 0.06, 'triangle', 0.15);
  }

  playEject(): void {
    // Airlock depressurization whoosh + deep drift chord
    this.tone(480, 95, 0.85, 'sine', 0.26);
    this.tone(240, 68, 0.95, 'triangle', 0.2, 0.12);
    this.tone(110, 55, 1.3, 'sawtooth', 0.08, 0.22);
  }

  playVictory(crewWon: boolean): void {
    if (crewWon) {
      this.tone(440, 440, 0.16, 'triangle', 0.24, 0);
      this.tone(554.37, 554.37, 0.16, 'triangle', 0.24, 0.13);
      this.tone(659.25, 659.25, 0.2, 'triangle', 0.24, 0.26);
      this.tone(880, 880, 0.44, 'sine', 0.28, 0.39);
    } else {
      this.tone(220, 196, 0.24, 'sawtooth', 0.22, 0);
      this.tone(196, 164.81, 0.26, 'sawtooth', 0.22, 0.22);
      this.tone(164.81, 110, 0.55, 'sawtooth', 0.24, 0.46);
    }
  }

  dispose(): void {
    this.stopAmbient();
    for (const node of this.activeNodes) {
      try {
        node.disconnect();
      } catch {
        // Ignore
      }
    }
    this.activeNodes.clear();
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
