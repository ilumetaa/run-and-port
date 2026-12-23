import { hexToRgb, SKINS, type Spark } from "./skins";

const MAX = 640;
const STRIDE = 8;
const MOTION = 10;

/** A kind of bit, ready to spawn. */
export interface Kind extends Omit<Spark, "colors"> {
  ramp: (readonly number[])[];
  /** Size of the small bits in art pixels. Chunky ones are one bigger. */
  size: number;
}

const kind = ({ colors, ...rest }: Spark, size = 1): Kind => ({ ...rest, ramp: colors.map(hexToRgb), size });

/** One per material. */
export const KINDS = SKINS.map((s) => kind(s.spark));

const PAPER = ["#f4bf3c", "#22b6b4", "#cc2e32", "#47ab70", "#473c82"];

/** Paper thrown up in the air, one kind per colour. */
export const CONFETTI = PAPER.map((color) =>
  kind({
    colors: [color], life: [0.8, 1.5], gravity: 17, drag: 2.6, kick: 1, sway: 0, twinkle: false, chunky: 0.5, shed: 0,
  }),
);

/** Paper that flutters down from above. */
export const STREAMERS = PAPER.map((color) =>
  kind(
    { colors: [color], life: [1.7, 2.9], gravity: 6, drag: 1.8, sway: 3.4, kick: 1, twinkle: false, chunky: 0.4, shed: 0 },
    2,
  ),
);

/** Gold, spilled out of a die when it's paid. */
export const COIN = kind(
  { colors: ["#fff3b8", "#f4bf3c", "#dd9a22"], life: [0.9, 1.6], gravity: 16, drag: 2, kick: 1.4, sway: 0, twinkle: true, chunky: 0.35, shed: 0 },
  2,
);

/** Dust, sparks and confetti. Live ones stay packed at the front, so only they are touched. */
export class Particles {
  /** Interleaved for the GPU: x y z visibility r g b size. */
  readonly data = new Float32Array(MAX * STRIDE);
  readonly stride = STRIDE;
  count = 0;
  /** Velocity x y z, life left (1 to 0), decay per second, gravity, drag, sway, phase, twinkle. */
  private motion = new Float32Array(MAX * MOTION);
  private ramps: (readonly number[])[][] = [];

  spawn(x: number, y: number, z: number, vx: number, vy: number, vz: number, k: Kind) {
    if (this.count >= MAX) return;
    const i = this.count++;
    this.data.set([x, y, z, 1, ...k.ramp[0], Math.random() < k.chunky ? k.size + 1 : k.size], i * STRIDE);
    const life = k.life[0] + Math.random() * (k.life[1] - k.life[0]);
    this.motion.set(
      [vx, vy, vz, 1, 1 / life, k.gravity, k.drag, k.sway, Math.random() * 6.3, k.twinkle ? 1 : 0],
      i * MOTION,
    );
    this.ramps[i] = k.ramp;
  }

  update(dt: number) {
    const { data, motion, ramps } = this;
    for (let i = this.count - 1; i >= 0; i--) {
      const d = i * STRIDE;
      const m = i * MOTION;
      const life = motion[m + 3] - motion[m + 4] * dt;
      if (life <= 0) {
        // Fill the hole with the last live one.
        const last = --this.count;
        data.copyWithin(d, last * STRIDE, (last + 1) * STRIDE);
        motion.copyWithin(m, last * MOTION, (last + 1) * MOTION);
        ramps[i] = ramps[last];
        continue;
      }
      motion[m + 3] = life;
      const drag = Math.exp(-motion[m + 6] * dt);
      const phase = (motion[m + 8] += dt * 8);
      motion[m] *= drag;
      motion[m + 1] = motion[m + 1] * drag - motion[m + 5] * dt;
      motion[m + 2] *= drag;
      data[d] += (motion[m] + Math.sin(phase) * motion[m + 7]) * dt;
      data[d + 1] += motion[m + 1] * dt;
      data[d + 2] += motion[m + 2] * dt;
      if (data[d + 1] < 0.02) {
        data[d + 1] = 0.02;
        motion[m] *= 0.7;
        motion[m + 1] *= -0.35;
        motion[m + 2] *= 0.7;
        motion[m + 7] *= 0.5;
      }
      const ramp = ramps[i];
      const color = ramp[Math.min(ramp.length - 1, Math.floor((1 - life) * ramp.length))];
      data[d + 3] = motion[m + 9] && Math.sin(phase * 2.7) < -0.1 ? 0 : life;
      data[d + 4] = color[0];
      data[d + 5] = color[1];
      data[d + 6] = color[2];
    }
  }
}
