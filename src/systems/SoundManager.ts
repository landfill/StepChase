/**
 * Zero-asset procedural Web Audio synthesizer for crisp footsteps,
 * ranged shots, piercing blasts, rock rumbles, ice freeze, smoke hiss, and fanfare.
 */
export class SoundManager {
  private ctx: AudioContext | null = null;
  private muted = false;

  setMuted(muted: boolean): void {
    this.muted = muted;
  }

  isMuted(): boolean {
    return this.muted;
  }

  private ensureContext(): AudioContext | null {
    if (this.muted) return null;
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  private playTone(
    freqStart: number,
    freqEnd: number,
    duration: number,
    type: OscillatorType = 'triangle',
    volume = 0.14,
    delay = 0
  ): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freqStart, now);
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), now + duration);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(volume, now + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  private playNoise(duration: number, volume = 0.12, filterFreq = 900, delay = 0): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime + delay;
    const bufferSize = Math.max(1, Math.floor(ctx.sampleRate * duration));
    const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(filterFreq, now);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(volume, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    src.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    src.start(now);
    src.stop(now + duration + 0.02);
  }

  playStep(combo: number): void {
    const pitch = Math.min(2.1, 1 + combo * 0.028);
    this.playTone(170 * pitch, 105 * pitch, 0.07, 'triangle', 0.12);
    this.playNoise(0.04, 0.05, 1100);
  }

  playStumble(): void {
    this.playTone(220, 88, 0.22, 'sawtooth', 0.15);
    this.playNoise(0.14, 0.12, 500);
  }

  playShoot(piercing: boolean): void {
    if (piercing) {
      this.playTone(680, 180, 0.24, 'sawtooth', 0.16);
      this.playTone(1120, 440, 0.18, 'sine', 0.12, 0.02);
    } else {
      this.playTone(540, 210, 0.11, 'triangle', 0.13);
    }
  }

  playMobHit(killed: boolean): void {
    if (killed) {
      this.playTone(320, 680, 0.14, 'square', 0.13);
      this.playTone(520, 960, 0.16, 'triangle', 0.12, 0.05);
      this.playNoise(0.12, 0.14, 1400);
    } else {
      this.playTone(260, 140, 0.09, 'square', 0.11);
    }
  }

  playPickup(): void {
    this.playTone(523, 784, 0.1, 'sine', 0.14);
    this.playTone(784, 1046, 0.14, 'triangle', 0.13, 0.07);
  }

  playBoulder(): void {
    this.playTone(110, 52, 0.35, 'sawtooth', 0.18);
    this.playNoise(0.32, 0.18, 320);
  }

  playIceTrap(): void {
    this.playTone(1240, 1860, 0.15, 'sine', 0.12);
    this.playTone(960, 1480, 0.18, 'triangle', 0.1, 0.05);
  }

  playSmoke(): void {
    this.playNoise(0.4, 0.16, 1600);
  }

  playEnrage(): void {
    this.playTone(150, 72, 0.45, 'sawtooth', 0.2);
    this.playTone(220, 110, 0.42, 'square', 0.14, 0.06);
  }

  playUpgrade(): void {
    this.playTone(440, 660, 0.1, 'triangle', 0.14);
    this.playTone(660, 880, 0.12, 'triangle', 0.14, 0.08);
    this.playTone(880, 1320, 0.18, 'sine', 0.15, 0.16);
  }

  playVictory(): void {
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((n, idx) => {
      this.playTone(n, n * 1.01, 0.24, 'triangle', 0.15, idx * 0.1);
    });
  }

  playDefeat(): void {
    const notes = [392, 349.23, 311.13, 246.94];
    notes.forEach((n, idx) => {
      this.playTone(n, n * 0.96, 0.26, 'sawtooth', 0.12, idx * 0.12);
    });
  }

  playFall(): void {
    // Heavy knock-off impact + long descending wind whistle into the clouds
    this.playTone(170, 55, 0.22, 'sawtooth', 0.2);
    this.playNoise(0.75, 0.15, 720, 0.05);
    this.playTone(680, 145, 0.95, 'sine', 0.14, 0.06);
  }
}
