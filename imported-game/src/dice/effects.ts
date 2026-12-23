import { CONFETTI, STREAMERS, type Kind } from "./particles";
import { DIE_STRIDE, LINK_STRIDE, MAX_GHOSTS, MAX_LINKS, MAX_RINGS, RING_STRIDE, type View } from "./view";

interface Point {
  x: number;
  y: number;
  z: number;
}

interface Ring {
  x: number;
  z: number;
  age: number;
  life: number;
  /** Radius to start with, and how much it grows. */
  from: number;
  reach: number;
  strength: number;
  /** 0 draws in shadow, 1 in red. */
  tone: 0 | 1;
}

interface Link {
  ax: number;
  az: number;
  bx: number;
  bz: number;
  age: number;
}

const GHOST_LIFE = 0.11;
/** Seconds between two traces left by a die in flight. */
const TRACE_GAP = 0.028;
const LINK_DRAW = 0.13;
const LINK_HOLD = 0.85;
const LINK_FADE = 0.35;

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const rand = (a: number, b: number) => a + Math.random() * (b - a);
const pick = <T>(list: readonly T[]) => list[Math.floor(Math.random() * list.length)];

/** Everything on the table that's only for show and isn't part of a die. */
export class Effects {
  /** The player asked for less motion. */
  readonly calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  /** True in the frames when dice in flight should leave a trace. */
  tracing = false;

  private view: View;
  private shake = 0;
  private rings: Ring[] = [];
  private links: Link[] = [];
  private ghosts: { die: Float32Array; age: number }[] = [];
  private traceClock = 0;

  constructor(view: View) {
    this.view = view;
  }

  get busy() {
    const v = this.view;
    return (
      v.particles.count > 0 || v.popups.count > 0 || this.rings.length > 0 || this.links.length > 0 ||
      this.ghosts.length > 0 || this.shake > 0
    );
  }

  /** Bits knocked off where something hit, spreading along the surface. */
  burst(k: Kind, at: Point, normal: Point, strength: number, spread: number) {
    const count = Math.round(clamp(strength * 1.8, 2, 24));
    // Two directions along the surface.
    let ax = normal.y;
    let ay = -normal.x;
    const l = Math.hypot(ax, ay);
    ax = l < 0.1 ? 1 : ax / l;
    ay = l < 0.1 ? 0 : ay / l;
    const bx = -normal.z * ay;
    const by = normal.z * ax;
    const bz = normal.x * ay - normal.y * ax;
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * Math.PI * 2;
      const c = Math.cos(angle);
      const s = Math.sin(angle);
      const ox = ax * c + bx * s;
      const oy = ay * c + by * s;
      const oz = bz * s;
      const out = (1 + Math.random() * strength * 0.3) * k.kick;
      const up = (0.5 + Math.random() * strength * 0.14) * k.kick;
      const r = spread + rand(0.05, 0.3);
      this.view.particles.spawn(
        at.x + ox * r, Math.max(at.y + oy * r, 0.05), at.z + oz * r,
        ox * out + normal.x * up, oy * out + normal.y * up, oz * out + normal.z * up,
        k,
      );
    }
  }

  /** Bits thrown up from all around a die. */
  fountain(k: Kind, at: Point, count: number) {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const c = Math.cos(a);
      const s = Math.sin(a);
      const out = rand(0.6, 2.6) * k.kick;
      this.view.particles.spawn(
        at.x + c * 0.55, at.y + rand(-0.3, 0.4), at.z + s * 0.55,
        c * out, rand(2, 5.5), s * out,
        k,
      );
    }
  }

  /** Every so often, a bit left hanging behind a die in flight. */
  shed(k: Kind, at: Point, velocity: Point) {
    if (Math.random() > k.shed * TRACE_GAP) return;
    this.view.particles.spawn(
      at.x + rand(-0.4, 0.4), at.y + rand(-0.4, 0.4), at.z + rand(-0.4, 0.4),
      velocity.x * 0.12, velocity.y * 0.12, velocity.z * 0.12,
      k,
    );
  }

  confetti(at: Point, count: number) {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = rand(1, 4.5);
      this.view.particles.spawn(
        at.x + Math.cos(a) * 0.3, at.y + 0.6, at.z + Math.sin(a) * 0.3,
        Math.cos(a) * r, rand(5, 10), Math.sin(a) * r,
        pick(CONFETTI),
      );
    }
  }

  /** Confetti coming down over the whole table. */
  shower(halfWidth: number, halfDepth: number) {
    if (this.calm) return;
    for (let i = 0; i < 220; i++) {
      this.view.particles.spawn(
        rand(-halfWidth, halfWidth), rand(4, 9), rand(-halfDepth, halfDepth),
        rand(-1, 1), rand(-3, 0), rand(-1, 1),
        pick(STREAMERS),
      );
    }
  }

  ring(x: number, z: number, options: Partial<Ring> = {}) {
    if (this.calm) return;
    if (this.rings.length >= MAX_RINGS) this.rings.shift();
    this.rings.push({ x, z, age: 0, life: 0.42, from: 0.62, reach: 1.95, strength: 0.6, tone: 0, ...options });
  }

  /** Join two matching dice with a line. */
  link(a: Point, b: Point) {
    if (this.links.length >= MAX_LINKS) this.links.shift();
    this.links.push({ ax: a.x, az: a.z, bx: b.x, bz: b.z, age: 0 });
  }

  /** The dice are off again, so let go of whatever pointed at where they were. */
  unlink() {
    for (const link of this.links) link.age = Math.max(link.age, LINK_HOLD);
  }

  jolt(strength: number) {
    if (!this.calm) this.shake = Math.max(this.shake, strength);
  }

  /** An afterimage of a die, copied from the instance buffer. */
  ghost(dice: Float32Array, offset: number) {
    if (this.ghosts.length < MAX_GHOSTS) this.ghosts.push({ die: dice.slice(offset, offset + DIE_STRIDE), age: 0 });
  }

  update(dt: number) {
    const { view } = this;
    view.particles.update(dt);
    view.popups.update(dt, view);

    let n = 0;
    for (const r of this.rings) {
      r.age += dt;
      const t = r.age / r.life;
      if (t >= 1) continue;
      view.rings.set([r.x, r.z, r.from + r.reach * t, r.strength * (1 - t), r.tone], n * RING_STRIDE);
      this.rings[n++] = r;
    }
    this.rings.length = view.ringCount = n;

    n = 0;
    for (const l of this.links) {
      l.age += dt;
      if (l.age > LINK_HOLD + LINK_FADE) continue;
      const drawn = Math.min(1, l.age / LINK_DRAW);
      const strength = Math.min(1, 1 - (l.age - LINK_HOLD) / LINK_FADE);
      view.links.set([l.ax, l.az, l.bx, l.bz, drawn, strength], n * LINK_STRIDE);
      this.links[n++] = l;
    }
    this.links.length = view.linkCount = n;

    n = 0;
    for (const g of this.ghosts) {
      g.age += dt;
      if (g.age > GHOST_LIFE) continue;
      const o = n * DIE_STRIDE;
      view.ghosts.set(g.die, o);
      const scale = 0.94 - g.age * 3;
      for (let i = 0; i < 9; i++) view.ghosts[o + i] *= scale;
      view.ghosts[o + 14] = 0.34 * (1 - g.age / GHOST_LIFE);
      this.ghosts[n++] = g;
    }
    this.ghosts.length = view.ghostCount = n;

    this.traceClock += dt;
    this.tracing = this.traceClock > TRACE_GAP;
    if (this.tracing) this.traceClock = 0;

    // Whole-pixel screen shake.
    this.shake *= Math.exp(-14 * dt);
    if (this.shake < 0.2) this.shake = 0;
    const jolt = () => Math.round(rand(-1, 1) * this.shake) * view.artPx;
    const transform = this.shake ? `translate(${jolt()}px, ${jolt()}px)` : "";
    const { style } = view.canvas;
    if (style.transform !== transform) style.transform = transform;
  }
}
