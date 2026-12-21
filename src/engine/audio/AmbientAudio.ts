/**
 * Optional Procedural Deep-Space Ambient Soundscape (OFF by default).
 * Uses pure Web Audio API oscillators + warm lowpass filter + slow breathing LFO.
 * Zero external audio assets required; cleanly fades in/out and suspends when disabled.
 */
export class AmbientAudio {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private enabled = false;
  private volume = 0.35;

  public configure(enabled: boolean, volume: number): void {
    this.volume = Math.max(0, Math.min(1, volume));
    if (enabled === this.enabled) {
      this.applyGain();
      return;
    }
    this.enabled = enabled;
    if (enabled) {
      this.start();
    } else {
      this.stop();
    }
  }

  private start(): void {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      this.ctx = new AudioCtx();

      const master = this.ctx.createGain();
      master.gain.value = 0.0001;
      master.connect(this.ctx.destination);
      this.masterGain = master;

      const filter = this.ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 320;
      filter.Q.value = 0.8;
      filter.connect(master);

      // Slow cosmic breathing LFO modulating filter warmth
      const lfo = this.ctx.createOscillator();
      const lfoGain = this.ctx.createGain();
      lfo.frequency.value = 0.055;
      lfoGain.gain.value = 110;
      lfo.connect(lfoGain);
      lfoGain.connect(filter.frequency);
      lfo.start();

      // Ethereal fifth + octave harmonic pad (D2, A2, D3, F#3 softly detuned)
      const freqs = [73.42, 110.0, 146.83, 220.0, 293.66];
      const gains = [0.22, 0.16, 0.12, 0.07, 0.04];
      freqs.forEach((f, idx) => {
        const osc = this.ctx!.createOscillator();
        const g = this.ctx!.createGain();
        osc.type = idx < 2 ? 'sine' : 'triangle';
        osc.frequency.value = f;
        osc.detune.value = (idx % 2 === 0 ? 1 : -1) * (3 + idx * 1.4);
        g.gain.value = gains[idx];
        osc.connect(g);
        g.connect(filter);
        osc.start();
      });
    }

    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    this.applyGain();
  }

  private stop(): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    this.masterGain.gain.cancelScheduledValues(now);
    this.masterGain.gain.setTargetAtTime(0.0001, now, 0.35);
    window.setTimeout(() => {
      if (!this.enabled && this.ctx && this.ctx.state === 'running') {
        void this.ctx.suspend();
      }
    }, 1200);
  }

  private applyGain(): void {
    if (!this.ctx || !this.masterGain || !this.enabled) return;
    const now = this.ctx.currentTime;
    this.masterGain.gain.cancelScheduledValues(now);
    this.masterGain.gain.setTargetAtTime(Math.max(0.0001, this.volume * 0.28), now, 0.3);
  }

  public dispose(): void {
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
      this.masterGain = null;
    }
  }
}
