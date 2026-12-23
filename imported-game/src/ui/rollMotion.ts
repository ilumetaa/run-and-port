import { Quaternion, Vector3 } from "three";
import { RED } from "../dice/skins";
import { drawDie, faceUp } from "./miniDie";
import { artPixel, dither, pack, pixelCanvas, prefersCalm, REPAINT, type PixelCanvas } from "./pixels";
import { Spring } from "./spring";

/* Everything here is measured in art pixels. The stylesheet reserves CAP + TRAVEL + LIP. */
const CAP = 24;
const TRAVEL = 4;
const LIP = 2;

const BOX = 32;
const SIDE = 12.5;
const DIE_X = 17;
const DIE_Y = 13;
const YAW = 0.55;
const GRAVITY = 620;

const STEP = 1 / 240;
const RAMP = RED.map(pack);
const INK = pack("#2b1d2e");
/* Marks in the tone map for pixels that aren't lit. */
const CLEAR = -1;
const LINE = -2;

const rand = (a: number, b: number) => a + Math.random() * (b - a);
const grain = (x: number, y: number) => {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return s - Math.floor(s);
};

export interface Parts {
  button: HTMLElement;
  base: HTMLCanvasElement;
  cap: HTMLElement;
  surface: HTMLCanvasElement;
  die: HTMLCanvasElement;
  word: HTMLElement;
}

/**
 * Brings the Roll button to life. The cap rides on a spring, a die bounces on the cap, the
 * letters bounce with the die, and light follows the pointer across the lacquer. It runs on
 * its own small simulation, which stops as soon as everything has come to rest.
 */
export class RollMotion {
  private parts: Parts;
  private letters: HTMLElement[];
  private observer: ResizeObserver;
  private calm = prefersCalm();
  private disposed = false;
  private raf = 0;
  private timer = 0;
  private last = 0;
  private debt = 0;

  private px = 3;
  private width = 0;
  private surface: PixelCanvas | null = null;
  private die: PixelCanvas | null = null;
  /** Brightness of the lacquer before any light falls on it. */
  private tone = new Float32Array(0);

  /** 0 is up, 1 is all the way down. */
  private push = new Spring(0, 5, 0.36);
  private tilt = new Spring(0, 4.6, 0.3);
  private glow = new Spring(0, 2.2, 1);
  private lightX = new Spring(30, 2.6, 0.8);
  private lightY = new Spring(10, 2.6, 0.8);
  private yaw = new Spring(YAW, 1.5, 0.55);
  private squash = new Spring(0, 6.5, 0.28);
  private hops: Spring[];
  private springs: [Spring, number][];
  /** Seconds until each letter gets its knock, and how hard that is. */
  private cues: number[];
  private knock = 0;

  private held = false;
  private over = false;
  private touch = 0.5;
  /** When a pointer last had anything to do with it. */
  private touchedAt = -1000;

  private rolling = false;
  private face = 1;
  private skin = 0;
  private turn = new Quaternion();
  private goal = new Quaternion();
  private spin = new Vector3();
  private height = 0;
  private climb = 0;
  private drawn = NaN;
  private painted = 0;

  private ripples: { x: number; y: number; age: number }[] = [];
  /** Position of a gleam crossing the cap, or null. */
  private gleam: number | null = null;
  private count: { from: number; seconds: number } | null = null;

  constructor(parts: Parts) {
    this.parts = parts;
    this.letters = [...parts.word.children] as HTMLElement[];
    this.hops = this.letters.map(() => new Spring(0, 4.2, 0.3));
    this.cues = this.letters.map(() => -1);
    this.springs = [
      [this.push, 0.004], [this.tilt, 0.02], [this.glow, 0.01], [this.lightX, 0.3], [this.lightY, 0.3],
      [this.yaw, 0.004], [this.squash, 0.003], ...this.hops.map((s): [Spring, number] => [s, 0.03]),
    ];
    this.observer = new ResizeObserver(() => this.fit());
    this.observer.observe(parts.button);
    this.fit();
  }

  dispose() {
    this.disposed = true;
    this.observer.disconnect();
    cancelAnimationFrame(this.raf);
    window.clearTimeout(this.timer);
  }

  /* ───────────────────────── what can happen to it ───────────────────────── */

  /** A pointer goes down, at a position on the page. */
  press(clientX: number, clientY: number) {
    this.held = true;
    this.aim(clientX, clientY);
    this.lightX.x = this.lightX.to;
    this.lightY.x = this.lightY.to;
    this.touch = this.lightX.to / this.width;
    this.push.v += 26;
    this.ripple(this.lightX.to, this.lightY.to);
    this.wake();
  }

  release() {
    if (!this.held) return;
    this.held = false;
    this.touchedAt = performance.now();
    this.wake();
  }

  /** The pointer moves over it. */
  aim(clientX: number, clientY: number) {
    const box = this.parts.button.getBoundingClientRect();
    this.over = true;
    this.lightX.to = (clientX - box.left) / this.px;
    this.lightY.to = (clientY - box.top) / this.px - this.push.x * TRAVEL;
    if (this.glow.x < 0.05) {
      this.lightX.x = this.lightX.to;
      this.lightY.x = this.lightY.to;
    }
    this.wake();
  }

  leave() {
    this.over = false;
    this.release();
    this.wake();
  }

  /** Pressed from the keyboard. */
  tap() {
    this.push.v += 42;
    this.ripple(this.width / 2, CAP / 2);
    this.wake();
  }

  /** The dice are in play. */
  launch() {
    if (this.rolling) return;
    this.rolling = true;
    // Unless a pointer has only just done it, go down by itself.
    if (!this.held && performance.now() - this.touchedAt > 300) this.tap();
    if (!this.calm) this.fling(150);
    this.wake();
  }

  /** The dice have landed. */
  settle(face: number) {
    const landing = this.rolling;
    this.rolling = false;
    if (face === this.face && !landing) return;
    this.face = face;
    if (this.calm) this.height = this.climb = 0;
    this.wake();
  }

  dress(skin: number) {
    if (skin === this.skin) return;
    this.skin = skin;
    this.twirl();
  }

  /** Fill up over this many seconds, or stop. */
  countdown(seconds: number | null) {
    this.count = seconds === null ? null : { from: performance.now(), seconds };
    this.wake();
  }

  /* ───────────────────────────── simulation ───────────────────────────── */

  private ripple(x: number, y: number) {
    if (this.calm) return;
    if (this.ripples.length > 3) this.ripples.shift();
    this.ripples.push({ x, y, age: 0 });
  }

  /** Throw the die up off the cap. */
  private fling(speed: number) {
    this.climb = speed;
    this.height = Math.max(this.height, 0.01);
    this.spin.randomDirection().multiplyScalar(rand(9, 15));
  }

  /** One turn about the vertical, just to be looked at. */
  private twirl() {
    if (!this.calm) {
      this.yaw.x -= Math.PI * 2;
      if (!this.rolling && this.height <= 0) this.climb = 70;
    }
    this.wake();
  }

  private land() {
    const hit = -this.climb;
    this.height = 0;
    this.squash.v += hit * 0.055;
    this.push.v += hit * 0.11;
    this.tilt.v -= hit * 0.09;
    this.knock = hit * 0.62;
    this.cues.forEach((_, i) => (this.cues[i] = 0.015 + i * 0.032));
    if (this.rolling) this.fling(rand(100, 135));
    else this.climb = hit > 55 ? hit * 0.32 : 0;
  }

  private step(dt: number) {
    const { push } = this;
    push.to = this.held ? 1 : this.rolling ? 0.3 : this.over ? -0.16 : 0;
    this.tilt.to = this.held ? (this.touch - 0.5) * 1.8 : 0;
    this.glow.to = this.over ? 1 : 0;
    this.yaw.to = this.over ? YAW + (this.lightX.x / this.width - 0.3) * 0.9 : YAW;
    this.squash.to = this.held ? 0.12 : 0;
    for (const [spring] of this.springs) {
      if (this.calm) spring.x = spring.to;
      else spring.step(dt);
    }
    if (push.x > 1) {
      // Bottomed out.
      push.x = 1;
      push.v *= -0.2;
    }

    this.cues.forEach((cue, i) => {
      if (cue < 0) return;
      this.cues[i] = cue - dt;
      if (this.cues[i] < 0) this.hops[i].v += this.knock;
    });

    if (this.height > 0 || this.climb > 0) {
      this.climb -= GRAVITY * dt;
      this.height += this.climb * dt;
      if (this.rolling) {
        const { x, y, z } = this.spin;
        const { turn } = this;
        const h = dt / 2;
        turn.set(
          turn.x + h * (x * turn.w + y * turn.z - z * turn.y),
          turn.y + h * (y * turn.w + z * turn.x - x * turn.z),
          turn.z + h * (z * turn.w + x * turn.y - y * turn.x),
          turn.w - h * (x * turn.x + y * turn.y + z * turn.z),
        ).normalize();
      } else {
        // On its way down for good: arrive the right way up.
        const left = (this.climb + Math.sqrt(Math.max(0, this.climb ** 2 + 2 * GRAVITY * this.height))) / GRAVITY;
        this.turn.slerp(faceUp(this.face, this.yaw.x, this.goal), Math.min(1, dt / Math.max(left, dt)));
      }
      if (this.height <= 0) this.land();
    } else {
      faceUp(this.face, this.yaw.x, this.turn);
    }

    this.ripples = this.ripples.filter((r) => (r.age += dt) < 0.6);
    if (this.gleam !== null) {
      this.gleam += dt * (this.width + 50) * 1.15;
      if (this.gleam > this.width + 30) this.gleam = null;
    }
  }

  private get moving() {
    let moving =
      (this.rolling && !this.calm) || this.height > 0 || this.climb > 0 || this.ripples.length > 0 ||
      this.gleam !== null || this.count !== null || this.cues.some((cue) => cue >= 0);
    // No early exit: each spring also gets to snap into place.
    for (const [spring, tolerance] of this.springs) if (!spring.settled(tolerance)) moving = true;
    return moving;
  }

  private wake() {
    window.clearTimeout(this.timer);
    if (this.raf || this.disposed) return;
    this.last = performance.now();
    this.raf = requestAnimationFrame(this.frame);
  }

  private frame = (now: number) => {
    this.raf = 0;
    if (this.disposed) return;
    this.debt += Math.min(0.05, Math.max(0, (now - this.last) / 1000));
    this.last = now;
    for (; this.debt >= STEP; this.debt -= STEP) this.step(STEP);
    const { moving } = this;
    this.paint(now, !moving);
    if (moving) {
      this.raf = requestAnimationFrame(this.frame);
    } else if (!this.calm) {
      // Left alone for a while, it asks to be pressed.
      this.timer = window.setTimeout(() => {
        if (!document.hidden) this.gleam = -30;
        this.twirl();
      }, 7000);
    }
  };

  /* ───────────────────────────── painting ───────────────────────────── */

  private fit() {
    const { button, base, surface, die } = this.parts;
    const px = artPixel(button);
    const width = Math.floor(button.clientWidth / px);
    if (width < 40 || (width === this.width && px === this.px)) return;
    this.px = px;
    this.width = width;
    this.surface = pixelCanvas(surface, width, CAP, px);
    this.die = pixelCanvas(die, BOX, BOX, px);
    die.style.left = `${(DIE_X - BOX / 2) * px}px`;
    die.style.top = `${(DIE_Y - BOX / 2 - 1) * px}px`;
    this.drawn = NaN;

    this.tone = new Float32Array(width * CAP);
    for (let y = 0; y < CAP; y++) {
      for (let x = 0; x < width; x++) this.tone[y * width + x] = this.lacquer(x, y);
    }

    // The part that never moves: the wall you see below the cap.
    const wall = pixelCanvas(base, width, CAP + LIP, px);
    for (let y = 0; y < CAP + LIP; y++) {
      const up = CAP + LIP - 1 - y;
      for (let x = 0; x < width; x++) {
        const edge = Math.min(x, width - 1 - x);
        const corner = Math.min(y, up);
        if (corner + edge < 2 && corner * edge === 0) continue;
        const line = up === 0 || y === 0 || edge === 0 || corner + edge === 2;
        const level = 1.2 + up * 0.22 + (x < 4 ? 0.5 : 0);
        wall.bits[y * width + x] = line ? INK : RAMP[Math.min(3, dither(level, x, y))];
      }
    }
    wall.show();
    base.style.top = `${TRAVEL * px}px`;
    this.paint(performance.now(), true);
    this.wake();
  }

  /** Brightness of the bare cap: a bevel round the outside, an engraved line inside it, some grain. */
  private lacquer(x: number, y: number) {
    const right = this.width - 1 - x;
    const edge = Math.min(x, right);
    if ((y === 0 && edge < 2) || (y === 1 && edge === 0)) return CLEAR;
    if (y === 0 || edge === 0 || (y === 1 && edge === 1)) return LINE;
    let level = 4.3 - 0.8 * (y / CAP);
    const speck = grain(x, y);
    if (speck < 0.016) level -= 0.7;
    else if (speck > 0.988) level += 0.7;
    if (y === 1) level = 6;
    else if (x === 1) level = 5.2;
    else if (y === CAP - 1) level = 2.6;
    else if (right === 1 || y === CAP - 2) level = 3.1;
    // Dark on the side away from the light, bright on the side that faces it.
    const inset = Math.min(edge, y, CAP - 1 - y);
    if (inset === 3) level -= 1;
    else if (inset === 4 && (y === 4 || x === 4)) level -= 0.35;
    else if (inset === 2 && (y === CAP - 3 || right === 2)) level += 0.5;
    return level;
  }

  /** Everything moves in every frame, but the lacquer is only repainted when that's due, or `final`. */
  private paint(now: number, final: boolean) {
    const { px, parts } = this;
    const down = this.push.x * TRAVEL * px;
    parts.cap.style.transform = `translateY(${down.toFixed(2)}px) rotate(${this.tilt.x.toFixed(3)}deg)`;
    parts.die.style.transform = `translateY(${(-this.height * px).toFixed(2)}px)`;
    this.letters.forEach((letter, i) => {
      letter.style.transform = `translateY(${(-this.hops[i].x * px).toFixed(2)}px)`;
    });
    this.paintDie();
    if (final || now - this.painted > REPAINT) {
      this.painted = now;
      this.paintSurface(now);
    }
  }

  private paintDie() {
    if (!this.die) return;
    const tall = 1 - Math.max(-0.25, Math.min(0.3, this.squash.x));
    const { x, y, z, w } = this.turn;
    const key = x + y * 3 + z * 7 + w * 13 + tall * 31 + this.skin * 101;
    if (key === this.drawn) return;
    this.drawn = key;
    this.die.bits.fill(0);
    const sink = (1 - tall) * SIDE * 0.35;
    drawDie(this.die.bits, BOX, BOX, {
      turn: this.turn, skin: this.skin, side: SIDE, x: BOX / 2, y: BOX / 2 + 1 + sink, tall,
    });
    this.die.show();
  }

  private paintSurface(now: number) {
    if (!this.surface) return;
    const { width, tone, height, ripples, gleam } = this;
    const { bits } = this.surface;
    const glow = this.glow.x * 1.3;
    const lx = this.lightX.x;
    const ly = this.lightY.x;
    // The die's shadow slides away and softens as it rises, like the ones on the table.
    const sx = DIE_X + 5 + height * 0.6;
    const sy = DIE_Y + 4 + height * 0.05;
    const sw = SIDE * 0.9 + height * 0.12;
    const sh = SIDE * 0.55 + height * 0.1;
    const shade = 2.2 / (1 + height * 0.07);
    const filled = this.count ? (Math.min(1, (now - this.count.from) / 1000 / this.count.seconds) * (width + 6)) : 0;

    for (let y = 0, i = 0; y < CAP; y++) {
      for (let x = 0; x < width; x++, i++) {
        let level = tone[i];
        if (level < 0) {
          bits[i] = level === LINE ? INK : 0;
          continue;
        }
        if (filled > 0) level -= Math.max(0, Math.min(1, (filled - x) / 6)) * 1.1;
        if (glow > 0.01) {
          const k = 1 - ((x - lx) / 26) ** 2 - ((y - ly) / 15) ** 2;
          if (k > 0) level += glow * k;
        }
        const k = 1 - ((x - sx) / sw) ** 2 - ((y - sy) / sh) ** 2;
        if (k > 0) level -= shade * Math.min(1, k * 2.4);
        for (const r of ripples) {
          const off = Math.abs(Math.hypot(x - r.x, (y - r.y) * 1.3) - r.age * 170);
          if (off < 4) level += (1 - off / 4) * 2 * (1 - r.age / 0.6);
        }
        if (gleam !== null) {
          const off = Math.abs(x + y * 0.7 - gleam);
          if (off < 6) level += (1 - off / 6) * 1.8;
        }
        bits[i] = RAMP[Math.max(0, Math.min(7, dither(level, x, y)))];
      }
    }
    this.surface.show();
  }
}
