import { GLYPHS } from "./glyphs";
import { GLYPH_ORDER } from "./textures";

const MAX_GLYPHS = 256;
const STRIDE = 6;
const LIFE = 1.15;
const RISE = 7;

/** Shoots a little past 1 before settling on it. */
const overshoot = (t: number) => 1 + 2.9 * (t - 1) ** 3 + 1.9 * (t - 1) ** 2;

/** Index into the shader's tone list. */
export type Tone = 0 | 1 | 2;

interface Popup {
  x: number;
  y: number;
  z: number;
  text: string;
  width: number;
  tone: Tone;
  scale: number;
  age: number;
}

export interface Screen {
  /** Fills `x` and `y` with the art pixel (from the bottom left) a world point lands on. */
  project(x: number, y: number, z: number): void;
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Numbers that pop up over the dice, drawn in the scene's own pixels. */
export class Popups {
  /** Per glyph: x, y, glyph, scale, tone, alpha. */
  readonly data = new Float32Array(MAX_GLYPHS * STRIDE);
  readonly stride = STRIDE;
  glyphs = 0;
  private live: Popup[] = [];

  get count() {
    return this.live.length;
  }

  spawn(x: number, y: number, z: number, text: string, tone: Tone, scale = 1) {
    let width = 0;
    for (const c of text) width += GLYPHS[c][0];
    this.live.push({ x, y, z, text, width: width * scale, tone, scale, age: 0 });
    if (this.live.length > 48) this.live.shift();
  }

  update(dt: number, screen: Screen) {
    let kept = 0;
    for (const p of this.live) {
      p.age += dt;
      if (p.age < LIFE) this.live[kept++] = p;
    }
    this.live.length = kept;

    this.glyphs = 0;
    for (const p of this.live) {
      screen.project(p.x, p.y, p.z);
      const rise = RISE * p.scale * overshoot(Math.min(1, p.age / 0.3));
      const scale = p.scale > 1 && p.age < 0.07 ? p.scale + 1 : p.scale;
      const width = (p.width / p.scale) * scale;
      const alpha = Math.min(1, ((LIFE - p.age) / 0.3) * 1.05);
      // Stay fully on screen, even above a die at the far edge.
      let x = Math.round(Math.min(Math.max(screen.x - width / 2, 2), screen.width - width - 3));
      const y = Math.round(Math.min(screen.y + rise, screen.height - 15 * scale));
      for (const c of p.text) {
        if (this.glyphs >= MAX_GLYPHS) return;
        const i = this.glyphs++ * STRIDE;
        this.data[i] = x - scale;
        this.data[i + 1] = y;
        this.data[i + 2] = GLYPH_ORDER.indexOf(c);
        this.data[i + 3] = scale;
        this.data[i + 4] = p.tone;
        this.data[i + 5] = alpha;
        x += GLYPHS[c][0] * scale;
      }
    }
  }
}
