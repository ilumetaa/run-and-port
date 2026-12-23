/** Shortest gap between two impact sounds. Twenty dice landing at once shouldn't mean twenty voices. */
const CLACK_GAP = 0.024;

/** Major pentatonic, in semitones. */
const SCALE = [0, 2, 4, 7, 9];

/** Tiny procedural sound effects, so there are no audio files to load. */
export class Sfx {
  muted = false;
  private ctx: AudioContext | null = null;
  private master: AudioNode | null = null;
  private noise: AudioBuffer | null = null;
  private lastClack = 0;

  /** Browsers only allow audio to start from a user gesture. */
  unlock() {
    if (!this.ctx) {
      const Ctor =
        window.AudioContext ??
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return;
      const ctx = new Ctor();
      const gain = ctx.createGain();
      gain.gain.value = 0.6;
      // Keeps a table full of dice from clipping.
      const limiter = ctx.createDynamicsCompressor();
      gain.connect(limiter).connect(ctx.destination);
      const length = Math.floor(ctx.sampleRate * 0.4);
      const noise = ctx.createBuffer(1, length, ctx.sampleRate);
      const data = noise.getChannelData(0);
      for (let i = 0; i < length; i++) data[i] = Math.random() * 2 - 1;
      this.ctx = ctx;
      this.master = gain;
      this.noise = noise;
    }
    // Not just "suspended": iOS has its own "interrupted" state, after a call for example.
    if (this.ctx.state !== "running") this.ctx.resume().catch(() => {});
  }

  private tone(type: OscillatorType, from: number, to: number, duration: number, volume: number, delay = 0) {
    if (this.muted || !this.ctx || !this.master || this.ctx.state !== "running") return;
    const t = this.ctx.currentTime + delay;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(from, t);
    osc.frequency.exponentialRampToValueAtTime(to, t + duration);
    gain.gain.setValueAtTime(volume, t);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + duration);
    osc.connect(gain).connect(this.master);
    osc.start(t);
    osc.stop(t + duration + 0.02);
  }

  private burst(from: number, to: number, q: number, duration: number, volume: number) {
    if (this.muted || !this.ctx || !this.master || this.ctx.state !== "running") return;
    const t = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noise;
    const filter = this.ctx.createBiquadFilter();
    filter.type = "bandpass";
    filter.Q.value = q;
    filter.frequency.setValueAtTime(from, t);
    filter.frequency.exponentialRampToValueAtTime(to, t + duration);
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(volume, t);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + duration);
    src.connect(filter).connect(gain).connect(this.master);
    src.start(t, Math.random() * 0.1);
    src.stop(t + duration + 0.02);
  }

  clack(intensity: number, against: "table" | "wall" | "die") {
    const now = this.ctx?.currentTime ?? 0;
    if (now - this.lastClack < CLACK_GAP) return;
    this.lastClack = now;
    const base = (against === "table" ? 2100 : against === "wall" ? 3000 : 3700) + Math.random() * 900;
    this.burst(base, base * 0.7, 1.6, 0.055, 0.55 * intensity);
    this.tone("square", base * 0.42, base * 0.3, 0.018, 0.08 * intensity);
    if (against === "table") this.tone("sine", 210 + Math.random() * 40, 80, 0.1, 0.6 * intensity);
  }

  pickup() {
    this.tone("square", 440, 760, 0.07, 0.05);
  }

  tick() {
    this.tone("square", 900, 700, 0.03, 0.035);
  }

  /** The Roll button going down. */
  press() {
    this.tone("sine", 210, 95, 0.07, 0.3);
    this.burst(1100, 600, 1.2, 0.035, 0.16);
  }

  whoosh(speed: number) {
    this.burst(350, 1500, 0.9, 0.22, Math.min(0.16, 0.02 + speed * 0.009));
  }

  private note(step: number) {
    const semitones = SCALE[step % SCALE.length] + 12 * Math.floor(step / SCALE.length);
    return 392 * 2 ** (semitones / 12);
  }

  /** One die counted, climbing the scale as the count goes on. */
  count(step: number) {
    const f = this.note(Math.min(step, 14));
    this.tone("square", f, f, 0.07, 0.045);
  }

  /** Matching dice: a chord that gets taller with the size of the match. */
  match(size: number) {
    for (let i = 0; i < Math.min(size + 1, 6); i++) {
      const f = this.note(i * 2);
      this.tone("square", f, f, 0.26, 0.032, i * 0.035);
    }
  }

  buy() {
    this.tone("square", 660, 660, 0.06, 0.05);
    this.tone("square", 990, 990, 0.16, 0.05, 0.06);
  }

  /** A die turning itself onto a six. */
  lucky() {
    this.tone("square", 660, 660, 0.06, 0.05);
    this.tone("square", 990, 990, 0.06, 0.05, 0.055);
    this.tone("square", 1320, 1320, 0.12, 0.05, 0.11);
  }

  /** A die turning into something finer. */
  polish() {
    [0, 4, 7, 12].forEach((s, i) => {
      const f = 784 * 2 ** (s / 12);
      this.tone("triangle", f, f, 0.2, 0.09, i * 0.05);
    });
  }

  /** A match too unlikely to let pass. */
  fanfare() {
    [0, 0, 0, 5, 9, 12].forEach((s, i) => {
      const f = 523 * 2 ** (s / 12);
      this.tone("square", f, f, i > 4 ? 0.4 : 0.1, 0.045, 0.1 + i * 0.085);
    });
  }

  deny() {
    this.tone("square", 170, 130, 0.09, 0.05);
  }

  dispose() {
    void this.ctx?.close();
    this.ctx = null;
    this.master = null;
  }
}
