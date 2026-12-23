import { Quaternion, Vector3 } from "three";
import { Sfx } from "./audio";
import { CAMERA_ELEVATION, FIXED_DT, GRAVITY, HALF, INNER, MAX_DICE, ROUND, TEX } from "./constants";
import { Effects } from "./effects";
import { FACES } from "./geometry";
import { COIN, KINDS } from "./particles";
import { Body, WALL_HEIGHT_CLAMP, World, type Impact } from "./physics";
import { PIPS } from "./textures";
import { DIE_STRIDE, View } from "./view";

export interface Result {
  /** Which die, in the order given to `setDice`. */
  index: number;
  value: number;
}

export interface Payout {
  /** What was banked in total. */
  total: number;
  /** What each result earned, in the same order as the results. */
  amounts: number[];
  /** Results that belong to the winning match. */
  matched: boolean[];
  multiplier: number;
  /** A match so unlikely that it deserves a party. */
  rare: boolean;
}

/** A die being counted after a roll. */
export interface Count {
  index: number;
  matched: boolean;
  /** Where some of its pips are on the page, in CSS pixels. */
  pips: { x: number; y: number }[];
}

/** What the rest of the interface may know about a die. */
export interface DieView {
  readonly skin: number;
  readonly value: number;
  readonly asleep: boolean;
  /** Distance above its resting place. */
  readonly height: number;
}

export interface EngineCallbacks {
  /** The canvas was fitted to the page. `artPx` is the size of one art pixel in CSS pixels. */
  onLayout(artPx: number): void;
  /** Dice are in the player's hand or on the move. */
  onStart(): void;
  /** Everything is still again. Only dice that properly tumbled are in `results`. */
  onSettle(results: Result[], flags: { hot: boolean }): Payout | null;
  /** May this die flip itself onto a six, and what would that add? */
  onLucky(index: number, value: number): { chance: number; bonus: number };
  /** A rolled die hit something hard. Returns what that earned. */
  onHit(index: number): number;
  /** The pips have been banked. `tier` is 0 for a small roll, up to 3 for a huge one. */
  onTally(event: { tier: number; points: { x: number; y: number }[] }): void;
  /** Counting up a roll has reached a die. */
  onCount(count: Count): void;
  /** A frame was drawn. */
  onFrame(dice: readonly DieView[]): void;
}

interface Walk {
  t: number;
  from: Vector3;
  dir: Vector3;
  axis: Vector3;
  start: Quaternion;
}

/** A guided jump to a free spot, for a die that can't settle by itself. */
interface Hop {
  t: number;
  from: Vector3;
  to: Vector3;
  start: Quaternion;
  end: Quaternion;
}

/** A die on the table: its rigid body, plus everything that's only for show. */
class Die extends Body implements DieView {
  skin: number;
  oldSkin: number;
  /** Progress of the wipe from the old material to the new one. */
  wipe = 1;
  /** Squash and stretch: a spring along the last impact's normal. */
  squash = 0;
  squashVel = 0;
  readonly squashAxis = new Vector3(0, 1, 0);
  /** Progress of a glint across the die, or -1. */
  glint = -1;
  /** A hop that's only for show: the body itself stays on the table. */
  lift = 0;
  liftVel = 0;
  /** Just bought, and yet to touch the table. */
  fresh = false;
  /** Rolled, and not counted yet. */
  live = false;
  /** Hard hits that already paid out during this roll. */
  hits = 0;
  sinceHit = 1;
  /** Mid-flip, the spin is held steady so that a brush with a wall can't spoil the landing. */
  flipping = false;
  readonly flipSpin = new Vector3();
  walk: Walk | null = null;
  queuedStep: Vector3 | null = null;
  hop: Hop | null = null;
  launch: { time: number; run: () => void } | null = null;

  constructor(skin: number) {
    super();
    this.skin = skin;
    this.oldSkin = skin;
  }

  get animating() {
    return (
      this.wipe < 1 || this.glint >= 0 || this.walk !== null || this.hop !== null || this.launch !== null ||
      this.lift > 0 || this.liftVel > 0 ||
      Math.abs(this.squash) > 0.002 || Math.abs(this.squashVel) > 0.05
    );
  }

  get height() {
    return this.position.y - HALF + this.lift;
  }

  punch(axis: Vector3, strength: number) {
    this.squashAxis.copy(axis);
    this.squashVel += strength;
  }
}

type Mode =
  | { type: "idle" }
  | {
      type: "grab";
      id: number;
      die: Die;
      sx: number;
      sy: number;
      t0: number;
      moved: boolean;
      threshold: number;
      /** Off the table. A quick tap never gets that far. */
      lifted: boolean;
      local: Vector3;
      target: Vector3;
      velocity: Vector3;
      startY: number;
      liftY: number;
      elapsed: number;
    }
  | { type: "press"; id: number; sx: number; sy: number }
  | { type: "spin"; id: number; lastX: number; lastY: number; dice: Die[] };

interface Sample {
  t: number;
  x: number;
  y: number;
}

const UP = new Vector3(0, 1, 0);
/** Horizontal distance covered by one 90° roll of the rounded cube. */
const ROLL_STEP = 2 * INNER + (ROUND * Math.PI) / 2;
/** A die must turn at least this far (radians) for its result to count. */
const TUMBLED = 1.2;
/** Seconds a die must be pressed, without moving, before it's picked up rather than tapped. */
const HOLD = 0.12;
const HARD_HIT = 7;
const PAID_HITS = 5;
/** Patience, in seconds and in nudges, before a restless die is helped to a free spot. */
const MAX_ROLL = 7;
const MAX_NUDGES = 6;
const HOP_TIME = 0.45;

/** How fast a big match sends its shockwave across the table, in units per second. */
const WAVE = 15;

/** How big a celebration a roll deserves: 0 for small, up to 3 for huge. */
const tierOf = (n: number) => (n >= 1e6 ? 3 : n >= 1e5 ? 2 : n >= 1e3 ? 1 : 0);

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const rand = (a: number, b: number) => a + Math.random() * (b - a);

/** Time for something launched upwards from height `y` to fall back to resting height. */
const airtime = (y: number, vy: number) =>
  (vy + Math.sqrt(Math.max(0, vy * vy + 2 * GRAVITY * (y - HALF)))) / GRAVITY;

/** Scales one column of a 3×3 matrix along an axis. */
function stretchColumn(m: Float32Array, i: number, axis: Vector3, along: number, across: number) {
  const d = (along - across) * (m[i] * axis.x + m[i + 1] * axis.y + m[i + 2] * axis.z);
  m[i] = m[i] * across + axis.x * d;
  m[i + 1] = m[i + 1] * across + axis.y * d;
  m[i + 2] = m[i + 2] * across + axis.z * d;
}

/* Reused every frame, so rendering doesn't create garbage. */
const v1 = new Vector3();
const v2 = new Vector3();
const heading = new Vector3();
const q1 = new Quaternion();

export class Engine {
  readonly sfx = new Sfx();

  private container: HTMLElement;
  private callbacks: EngineCallbacks;
  private view: View;
  private fx: Effects;
  private world = new World();
  private dice: Die[] = [];
  /** The die the arrow keys move: whichever was touched last. */
  private active = 0;

  private raf = 0;
  private last = 0;
  private accumulator = 0;
  private dirty = true;
  private disposed = false;
  private idleTimer = 0;

  private mode: Mode = { type: "idle" };
  private samples: Sample[] = [];
  private spin = new Vector3();
  /** Where the mouse was last seen over the table. */
  private mouse: { x: number; y: number } | null = null;
  private hovered: Die | null = null;
  private rect = { left: 0, top: 0 };

  /** Dice have left the table and haven't been counted yet. */
  private rolling = false;
  /** Asked to roll at a moment when that wasn't possible: go as soon as it is. */
  private queued = false;
  private queueClock = 0;
  /** Seconds since the last die left the player's hand. */
  private rollClock = 0;
  /** When the last roll was counted. Rolling again quickly keeps a streak going. */
  private lastFinish = 0;
  /** Counting animation: steps still to play after a roll was scored. */
  private script: { at: number; run: () => void }[] = [];
  private scriptClock = 0;

  private ppu = 0;
  /** Size of the table, and of a die on it, in CSS pixels. */
  private size = { w: 1, h: 1, die: 82 };
  private playfield = { left: 0, right: 1, top: 0, bottom: 1 };

  private resizeObserver: ResizeObserver;

  constructor(container: HTMLElement, callbacks: EngineCallbacks, skins: readonly number[]) {
    this.container = container;
    this.callbacks = callbacks;
    this.view = new View(container);
    this.fx = new Effects(this.view);
    this.view.canvas.setAttribute("role", "img");
    this.view.canvas.setAttribute("aria-label", "The table. Drag a die to throw it, or click one to flip it.");

    this.layout();
    this.setDice(skins);

    this.resizeObserver = new ResizeObserver(this.layout);
    this.resizeObserver.observe(container);

    const c = this.view.canvas;
    c.addEventListener("pointerdown", this.onPointerDown);
    c.addEventListener("pointermove", this.onPointerMove);
    c.addEventListener("pointerleave", this.onPointerLeave);
    c.addEventListener("pointerup", this.onPointerUp);
    c.addEventListener("pointercancel", this.onPointerCancel);
    c.addEventListener("lostpointercapture", this.onPointerCancel);
    c.addEventListener("contextmenu", this.onContextMenu);
    c.addEventListener("wheel", this.onWheel, { passive: false });
    c.addEventListener("webglcontextrestored", this.kick);
    window.addEventListener("keydown", this.onKeyDown);
    window.addEventListener("blur", this.letGo);

    this.kick();
  }

  /* ───────────────────────────── public API ───────────────────────────── */

  /** One entry per die: the index of its material. New dice drop in from above. */
  setDice(skins: readonly number[]) {
    const before = this.dice.length;
    while (this.dice.length > skins.length) this.dice.pop();

    skins.slice(0, MAX_DICE).forEach((skin, i) => {
      const die = this.dice[i];
      if (!die) {
        const fresh = new Die(skin);
        fresh.position.y = 50; // out of everyone's way until it drops in
        this.dice.push(fresh);
      } else if (die.skin !== skin) {
        die.oldSkin = die.skin;
        die.skin = skin;
        die.wipe = 0;
        die.glint = 0;
        this.greet(die, 0.8);
        this.fx.ring(die.position.x, die.position.z);
        this.fx.fountain(KINDS[skin], die.position, 18);
      }
    });
    this.dice.forEach((die, i) => (die.index = i));
    this.world.bodies.splice(0, this.world.bodies.length, ...this.dice);
    this.active = Math.min(this.active, this.dice.length - 1);

    if (!before) {
      this.ppu = this.idealZoom();
      this.applyZoom();
    }
    if (this.dice.length > before) {
      const spots = this.scatter(this.dice.length);
      for (let i = before; i < this.dice.length; i++) {
        const spot = before ? this.emptiest() : spots[i];
        this.dropIn(this.dice[i], spot);
        this.dice[i].fresh = before > 0;
      }
    }
    this.kick();
  }

  /**
   * Throw every die. If they're in the air or in hand, returns false and rolls them as
   * soon as they're free instead.
   */
  roll(): boolean {
    if (this.rolling || this.mode.type !== "idle") {
      this.queued = true;
      this.kick();
      return false;
    }
    const spots = this.scatter(this.dice.length);
    const spread = Math.min(0.14, 0.012 * this.dice.length);
    this.dice.forEach((die, i) => {
      const resting = die.asleep;
      this.release(die);
      const launch = () => {
        const p = die.position;
        const vy = rand(9.6, 12.6);
        const k = rand(0.75, 1.1) / airtime(p.y, vy);
        die.wake();
        v1.set((spots[i].x - p.x) * k, 0, (spots[i].z - p.z) * k).clampLength(0, 15);
        die.velocity.set(v1.x, vy, v1.z);
        die.angular.randomDirection().multiplyScalar(rand(16, 26));
        this.liftOff(die);
      };
      if (!resting) return launch();
      // Crouch first, then spring, each die in its own time.
      die.punch(UP, 3.8);
      die.launch = { time: 0.05 + rand(0, spread), run: launch };
    });
    this.sfx.whoosh(10);
    this.begin();
    return true;
  }

  /** Draw attention to one die on the table. */
  point(index: number) {
    const die = this.dice[index];
    if (!die || !die.asleep || die.lift > 0) return;
    this.active = index;
    die.glint = 0;
    this.greet(die, 0.4);
    this.kick();
  }

  /** How quickly rolls settle, from the Steady hands upgrade. */
  setSteady(level: number) {
    this.world.steady = level;
  }

  /** Clear the table and drop these dice in fresh. */
  reset(skins: readonly number[]) {
    this.letGo();
    this.script = [];
    this.rolling = false;
    this.queued = false;
    this.lastFinish = 0;
    this.fx.unlink();
    this.dice.length = 0;
    this.setDice(skins);
  }

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    window.clearTimeout(this.idleTimer);
    this.resizeObserver.disconnect();
    window.removeEventListener("keydown", this.onKeyDown);
    window.removeEventListener("blur", this.letGo);
    // The canvas and its listeners go together.
    this.view.dispose();
    this.sfx.dispose();
  }

  /* ───────────────────────────── layout ───────────────────────────── */

  /** The more dice, the further back the camera stands. */
  private idealZoom() {
    const { w, h, die } = this.size;
    return Math.max(24, Math.min(die, Math.sqrt((0.23 * w * h) / (1.44 * Math.max(1, this.dice.length)))));
  }

  private layout = () => {
    const w = Math.max(1, this.container.clientWidth);
    const h = Math.max(1, this.container.clientHeight);
    this.size = { w, h, die: clamp(Math.min(w, h) * 0.17, Math.min(82, h * 0.19), 190) };
    this.view.resize(w, h, clamp(Math.round(this.size.die / 48), 2, 4));
    this.ppu = this.idealZoom();
    this.applyZoom();
    for (const die of this.dice) {
      this.clampInside(die.position, HALF);
      die.snap();
      if (!die.walk) die.wake();
    }
    this.callbacks.onLayout(this.view.artPx);
    this.kick();
  };

  private applyZoom() {
    this.view.zoom(this.ppu);
    this.buildWalls();
    this.dirty = true;
  }

  /** Invisible walls that line up with the edges of the canvas. */
  private buildWalls() {
    const margin = this.view.artPx * 3;
    const left = margin;
    const top = margin;
    const right = this.size.w - margin;
    const bottom = this.size.h - margin;
    this.playfield = { left, right, top, bottom };

    const eye = this.view.eye;
    const centre = this.view.ray((left + right) / 2, (top + bottom) / 2, new Vector3());
    const edges = [
      [left, top, left, bottom],
      [right, top, right, bottom],
      [left, top, right, top],
      [left, bottom, right, bottom],
    ];
    this.world.bounds = {
      ceiling: Math.min(9, eye.y * 0.6),
      walls: edges.map(([x1, y1, x2, y2]) => {
        const n = this.view.ray(x1, y1, new Vector3()).cross(this.view.ray(x2, y2, new Vector3())).normalize();
        if (n.dot(centre) < 0) n.negate();
        return { nx: n.x, ny: n.y, nz: n.z, c: n.dot(eye), hl: Math.hypot(n.x, n.z) };
      }),
    };
  }

  /** Where a ray from the camera meets a horizontal plane. */
  private onPlane(clientX: number, clientY: number, y: number, out: Vector3): Vector3 | null {
    this.view.ray(clientX - this.rect.left, clientY - this.rect.top, out);
    const eye = this.view.eye;
    const t = (y - eye.y) / out.y;
    return t > 0 ? out.multiplyScalar(t).add(eye) : null;
  }

  private clampInside(p: Vector3, margin: number) {
    const y = clamp(p.y, 0, WALL_HEIGHT_CLAMP);
    for (let pass = 0; pass < 2; pass++) {
      for (const w of this.world.bounds.walls) {
        const gap = (w.nx * p.x + w.ny * y + w.nz * p.z - w.c) / w.hl - margin;
        if (gap < 0) {
          p.x -= (w.nx / w.hl) * gap;
          p.z -= (w.nz / w.hl) * gap;
        }
      }
    }
  }

  private room(p: Vector3) {
    let room = Infinity;
    for (const w of this.world.bounds.walls) {
      room = Math.min(room, (w.nx * p.x + w.ny * p.y + w.nz * p.z - w.c) / w.hl);
    }
    return room;
  }

  /** `n` spots spread across the table, in random order. */
  private scatter(n: number): Vector3[] {
    const { left, right, top, bottom } = this.playfield;
    const w = right - left;
    const h = bottom - top;
    const columns = Math.max(1, Math.round(Math.sqrt((n * w) / h)));
    const rows = Math.ceil(n / columns);
    const eye = this.view.eye;
    const spots: Vector3[] = [];
    for (let i = 0; i < columns * rows; i++) {
      const u = ((i % columns) + rand(0.25, 0.75)) / columns;
      const v = (Math.floor(i / columns) + rand(0.25, 0.75)) / rows;
      const p = this.view.ray(left + w * (0.08 + 0.84 * u), top + h * (0.1 + 0.8 * v), new Vector3());
      spots.push(p.multiplyScalar((HALF - eye.y) / p.y).add(eye));
    }
    for (let i = spots.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [spots[i], spots[j]] = [spots[j], spots[i]];
    }
    return spots;
  }

  /** The candidate spot furthest from every die on the table, except `self`. */
  private emptiest(self?: Die): Vector3 {
    let best = new Vector3(0, HALF, 0);
    let space = -1;
    for (const spot of this.scatter(24)) {
      let nearest = this.room(spot) + 0.5;
      for (const die of this.dice) {
        // A die on its way somewhere is as good as there already.
        const p = die.hop ? die.hop.to : die.position;
        if (die !== self && p.y < 4) nearest = Math.min(nearest, Math.hypot(p.x - spot.x, p.z - spot.z));
      }
      if (nearest > space) {
        space = nearest;
        best = spot;
      }
    }
    return best;
  }

  /* ───────────────────────────── input ───────────────────────────── */

  /** The die under a point, and where on it. `slack` widens the target for fingers. */
  private pick(clientX: number, clientY: number, slack: number): { die: Die; local: Vector3 } | null {
    const dir = this.view.ray(clientX - this.rect.left, clientY - this.rect.top, v1);
    const eye = this.view.eye;
    const h = HALF * slack;
    let found: Die | null = null;
    let nearest = Infinity;
    for (const die of this.dice) {
      const m = die.axes;
      const ox = eye.x - die.position.x;
      const oy = eye.y - die.position.y;
      const oz = eye.z - die.position.z;
      let enter = 0;
      let leave = Infinity;
      for (let a = 0; a < 9; a += 3) {
        const o = ox * m[a] + oy * m[a + 1] + oz * m[a + 2];
        const d = dir.x * m[a] + dir.y * m[a + 1] + dir.z * m[a + 2];
        const inv = 1 / (Math.abs(d) < 1e-9 ? 1e-9 : d);
        const t1 = (-h - o) * inv;
        const t2 = (h - o) * inv;
        enter = Math.max(enter, Math.min(t1, t2));
        leave = Math.min(leave, Math.max(t1, t2));
      }
      if (enter <= leave && enter < nearest) {
        nearest = enter;
        found = die;
      }
    }
    if (!found) return null;
    v2.copy(dir).multiplyScalar(nearest).add(eye).sub(found.position);
    const m = found.axes;
    const local = new Vector3(
      clamp(v2.x * m[0] + v2.y * m[1] + v2.z * m[2], -HALF, HALF),
      clamp(v2.x * m[3] + v2.y * m[4] + v2.z * m[5], -HALF, HALF),
      clamp(v2.x * m[6] + v2.y * m[7] + v2.z * m[8], -HALF, HALF),
    );
    return { die: found, local };
  }

  private sample(e: PointerEvent) {
    const t = performance.now();
    this.samples.push({ t, x: e.clientX, y: e.clientY });
    while (this.samples.length > 2 && t - this.samples[0].t > 300) this.samples.shift();
  }

  /** The newest sample plus one from about 80 ms earlier. */
  private swipe() {
    const s = this.samples;
    if (s.length < 2) return null;
    const to = s[s.length - 1];
    let from = s[0];
    for (const sample of s) if (sample.t <= to.t - 80) from = sample;
    const dt = (to.t - from.t) / 1000;
    return dt > 0.008 ? { from, to, dt } : null;
  }

  private onPointerDown = (e: PointerEvent) => {
    if (this.mode.type !== "idle") return;
    e.preventDefault();
    this.sfx.unlock();
    // Take the keyboard back from the last button used, or from the page this is embedded in.
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    window.focus();
    this.rect = this.container.getBoundingClientRect();
    try {
      this.view.canvas.setPointerCapture(e.pointerId);
    } catch {
      /* pointer already released */
    }
    this.samples = [];
    this.sample(e);

    const mouse = e.pointerType === "mouse";
    const hit =
      this.pick(e.clientX, e.clientY, 1.1) ?? (mouse ? null : this.pick(e.clientX, e.clientY, 1.5));

    if (hit && e.button === 0) {
      const { die, local } = hit;
      const m = die.axes;
      const y = die.position.y + m[1] * local.x + m[4] * local.y + m[7] * local.z;
      const startY = clamp(y, 0.15, 6);
      this.mode = {
        type: "grab", id: e.pointerId, die, sx: e.clientX, sy: e.clientY, t0: performance.now(),
        moved: false, threshold: mouse ? 4 : 10, lifted: false, local, target: new Vector3(), velocity: new Vector3(),
        startY, liftY: startY > 2.6 ? startY : clamp(startY + 1.1, 1.8, 2.6), elapsed: 0,
      };
      this.release(die);
      this.active = die.index;
      die.punch(UP, 2.4);
      this.begin();
      this.sfx.pickup();
      this.view.canvas.style.cursor = "grabbing";
    } else if (hit || e.button === 2) {
      this.startSpin(e, hit ? [hit.die] : this.dice);
    } else if (e.button === 0) {
      this.mode = { type: "press", id: e.pointerId, sx: e.clientX, sy: e.clientY };
    }
  };

  /** Lift dice off the table so swipes turn them, like a trackball. */
  private startSpin(e: PointerEvent, dice: Die[]) {
    this.mode = { type: "spin", id: e.pointerId, lastX: e.clientX, lastY: e.clientY, dice: [...dice] };
    for (const die of dice) {
      this.release(die);
      const target = die.position.clone().setY(1.9);
      this.clampInside(target, 0.85);
      die.control = { type: "hover", target };
    }
    this.spin.set(0, 0, 0);
    this.begin();
    this.view.canvas.style.cursor = "move";
  }

  private onPointerMove = (e: PointerEvent) => {
    const m = this.mode;
    if (m.type === "idle") {
      if (e.pointerType !== "mouse") return;
      this.rect = this.container.getBoundingClientRect();
      this.mouse = { x: e.clientX, y: e.clientY };
      this.hover(true);
      return;
    }
    if (m.id !== e.pointerId) return;
    this.sample(e);
    if (m.type === "grab") {
      if (!m.moved && Math.hypot(e.clientX - m.sx, e.clientY - m.sy) > m.threshold) m.moved = true;
    } else if (m.type === "press") {
      if (Math.hypot(e.clientX - m.sx, e.clientY - m.sy) > 10) this.startSpin(e, this.dice);
    } else {
      this.spin.add(this.swipeToSpin(e.clientX - m.lastX, e.clientY - m.lastY, v1));
      m.lastX = e.clientX;
      m.lastY = e.clientY;
    }
  };

  private onPointerLeave = () => {
    this.mouse = null;
    if (this.mode.type === "idle") this.hover(false);
  };

  /** Match the cursor to whatever is under it, which may well have moved since. */
  private hover(greet: boolean) {
    const over = (this.mouse && this.pick(this.mouse.x, this.mouse.y, 1.1)?.die) ?? null;
    if (over === this.hovered) return;
    this.hovered = over;
    this.view.canvas.style.cursor = over ? "grab" : "";
    if (greet && over?.asleep && !over.animating) {
      over.punch(UP, 1.5);
      this.kick();
    }
  }

  /** Rotation about the camera's own axes for a drag of (dx, dy) CSS pixels. */
  private swipeToSpin(dx: number, dy: number, out: Vector3) {
    const gain = 2.3 / this.size.die;
    return out.set(dy * gain, dx * gain * Math.cos(CAMERA_ELEVATION), -dx * gain * Math.sin(CAMERA_ELEVATION));
  }

  private onPointerUp = (e: PointerEvent) => {
    const m = this.mode;
    if (m.type === "idle" || m.id !== e.pointerId) return;
    this.sfx.unlock(); // touch browsers only allow audio to start on release
    this.sample(e);
    this.mode = { type: "idle" };
    this.view.canvas.style.cursor = "";
    this.hovered = null;

    if (m.type === "grab") {
      m.die.control = null;
      if (!m.moved && performance.now() - m.t0 < 280) {
        // A tap flips the die away from the side that was poked.
        v1.copy(m.local).applyQuaternion(m.die.quaternion).setY(0);
        this.flip(m.die, v1.length() > 0.14 ? v1 : null, false);
      } else {
        this.throwDie(m.die, m.target.y);
      }
    } else if (m.type === "press") {
      const target = this.onPlane(e.clientX, e.clientY, HALF, new Vector3());
      if (target) this.toss(target);
    } else {
      this.letSpin(m.dice);
    }
  };

  private onPointerCancel = (e: PointerEvent) => {
    if (this.mode.type !== "idle" && this.mode.id === e.pointerId) this.letGo();
  };

  /** Drop whatever is held: a cancelled touch, or the window lost focus. */
  private letGo = () => {
    const m = this.mode;
    if (m.type === "idle") return;
    this.mode = { type: "idle" };
    this.view.canvas.style.cursor = "";
    if (m.type === "grab") m.die.control = null;
    if (m.type === "spin") for (const die of m.dice) die.control = null;
    this.kick();
  };

  private onContextMenu = (e: Event) => e.preventDefault();

  private onWheel = (e: WheelEvent) => {
    if (e.ctrlKey) return; // that's the browser's zoom
    e.preventDefault();
    const amount = clamp(-e.deltaY, -240, 240);
    const m = this.mode;
    if (m.type === "grab") {
      m.die.angular.y += amount * 0.04;
    } else if (m.type === "spin") {
      this.spin.y += amount * 0.005;
    } else if (m.type === "idle") {
      this.rect = this.container.getBoundingClientRect();
      const hit = this.pick(e.clientX, e.clientY, 1.1);
      if (!hit) return;
      // Twirl it like a top.
      const { die } = hit;
      const y = die.angular.y;
      if (die.asleep) die.velocity.set(0, 3.6, 0);
      die.wake();
      die.angular.y = clamp(y + amount * 0.09, -28, 28);
      this.active = die.index;
      this.begin();
    }
  };

  private onKeyDown = (e: KeyboardEvent) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    // Buttons handle their own keys.
    if (e.target instanceof HTMLElement && e.target.closest("button")) return;
    const steps: Record<string, [number, number]> = {
      ArrowUp: [0, -1],
      ArrowDown: [0, 1],
      ArrowLeft: [-1, 0],
      ArrowRight: [1, 0],
    };
    if (steps[e.key]) {
      e.preventDefault();
      this.walk(new Vector3(steps[e.key][0], 0, steps[e.key][1]));
    } else if (e.key.toLowerCase() === "f" && !e.repeat && this.mode.type === "idle") {
      this.flip(this.dice[this.active], null, true);
    }
  };

  /* ───────────────────────────── throws ───────────────────────────── */

  /** Something is happening. The counterpart is `finish`, once everything is still. */
  private begin() {
    this.kick();
    if (this.rolling) return;
    this.rolling = true;
    this.queued = false;
    this.rollClock = 0;
    this.script = [];
    this.fx.unlink();
    this.callbacks.onStart();
  }

  /** Hand a die over to physics, ready to be counted when it settles. */
  private release(die: Die) {
    this.rollClock = 0;
    die.walk = null;
    die.hop = null;
    die.scripted = false;
    die.queuedStep = null;
    die.launch = null;
    die.control = null;
    if (die.lift > 0) {
      die.position.y += die.lift;
      die.snap();
    }
    die.lift = die.liftVel = 0;
    die.wake();
    die.live = true;
    die.flipping = false;
    die.turned = 0;
    die.nudges = 0;
    die.hits = 0;
  }

  private liftOff(die: Die) {
    die.squashAxis.copy(UP);
    die.squashVel = -3.4;
    if (die.position.y < 1.2) {
      this.fx.burst(KINDS[die.skin], die.position, UP, 7 / Math.sqrt(this.dice.length), 0.4);
    }
  }

  /** A hop on the spot, to be noticed. */
  private greet(die: Die, height: number) {
    if (die.asleep && !this.fx.calm) die.liftVel = Math.sqrt(2 * GRAVITY * height);
    else die.punch(UP, 2.4);
  }

  private throwDie(die: Die, planeY: number) {
    const swipe = this.swipe();
    let vx = 0;
    let vz = 0;
    if (swipe) {
      const a = this.onPlane(swipe.from.x, swipe.from.y, planeY, v1);
      const b = this.onPlane(swipe.to.x, swipe.to.y, planeY, v2);
      if (a && b) {
        vx = (b.x - a.x) / swipe.dt;
        vz = (b.z - a.z) / swipe.dt;
      }
    }
    die.turned = 0;
    if (Math.hypot(vx, vz) < 1.6) {
      die.angular.x += rand(-2, 2);
      die.angular.z += rand(-2, 2);
      return;
    }
    heading.set(die.velocity.x * 0.25 + vx * 1.05, 0, die.velocity.z * 0.25 + vz * 1.05).clampLength(0, 18);
    const speed = heading.length();
    die.velocity.set(heading.x, Math.max(die.velocity.y * 0.5, Math.min(2.4 + speed * 0.4, 9.5)), heading.z);
    // Tumble forwards in the direction of travel, plus some chaos.
    v1.crossVectors(UP, heading).multiplyScalar(1.15);
    v2.randomDirection().multiplyScalar(Math.min(speed * 0.75, 9));
    die.angular.multiplyScalar(0.5).add(v1).add(v2);
    this.sfx.whoosh(speed);
  }

  /** Hop and turn half way round, landing on the opposite face. */
  private flip(die: Die, direction: Vector3 | null, crouch: boolean) {
    this.sfx.unlock();
    const dir = direction
      ? direction.clone().setY(0).normalize()
      : new Vector3(Math.random() < 0.5 ? -1 : 1, 0, rand(-0.35, 0.35)).normalize();
    const axis = new Vector3().crossVectors(dir, UP);
    this.release(die);
    this.active = die.index;

    const jump = () => {
      const vy = die.onFloor || die.position.y < 1 ? 10 : Math.max(die.velocity.y, 8);
      die.wake();
      const time = airtime(die.position.y, vy);
      // Drift back a little, but keep clear of the walls: a turning die needs more room.
      const spot = v2.copy(die.position).addScaledVector(dir, -0.45);
      this.clampInside(spot, 1.2);
      die.velocity.set((spot.x - die.position.x) / time, vy, (spot.z - die.position.z) / time);
      // From however it's tilted now, to exactly level and upside down.
      const start = q1.copy(die.quaternion).invert();
      const turn = die.levelled(new Quaternion()).premultiply(new Quaternion().setFromAxisAngle(axis, Math.PI)).multiply(start);
      let angle = 2 * Math.acos(clamp(turn.w, -1, 1));
      v1.set(turn.x, turn.y, turn.z).normalize();
      if (v1.dot(axis) < 0) {
        v1.negate();
        angle = 2 * Math.PI - angle;
      }
      // The extra 4% makes up for air drag.
      die.flipSpin.copy(v1).multiplyScalar(angle * (1 / time + 0.04));
      die.angular.copy(die.flipSpin);
      die.flipping = true;
      this.liftOff(die);
      this.sfx.whoosh(7);
    };
    if (crouch) {
      die.punch(UP, 4.4);
      die.launch = { time: 0.075, run: jump };
    } else {
      jump();
    }
    this.begin();
  }

  /** Throw every die towards a spot, in a loose cluster. */
  private toss(target: Vector3) {
    if (this.rolling) return;
    this.fx.ring(target.x, target.z, { from: 0.1, reach: 1.1, life: 0.35, strength: 0.8, tone: 1 });
    this.dice.forEach((die, i) => {
      const r = 0.95 * Math.sqrt(i);
      const spot = v2.set(target.x + Math.cos(i * 2.4) * r, HALF, target.z + Math.sin(i * 2.4) * r);
      this.clampInside(spot, 0.75);
      const vy = rand(9, 11);
      const p = die.position;
      // Aim a little short: dice bounce and roll the rest of the way.
      const k = 0.7 / airtime(p.y, vy);
      heading.set((spot.x - p.x) * k, 0, (spot.z - p.z) * k).clampLength(0, 16);
      this.release(die);
      die.velocity.set(heading.x, vy, heading.z);
      die.angular.crossVectors(UP, heading).multiplyScalar(0.8);
      die.angular.add(v1.randomDirection().multiplyScalar(rand(5, 9)));
      this.liftOff(die);
    });
    this.sfx.whoosh(8);
    this.begin();
  }

  private letSpin(dice: Die[]) {
    const swipe = this.swipe();
    const dx = swipe ? (swipe.to.x - swipe.from.x) / swipe.dt : 0;
    const dy = swipe ? (swipe.to.y - swipe.from.y) / swipe.dt : 0;
    const spin = this.swipeToSpin(dx, dy, new Vector3()).clampLength(0, 24);
    for (const die of dice) {
      die.control = null;
      die.turned = 0;
      // A little variety, so a handful of dice don't all land alike.
      die.angular.copy(spin).add(v1.randomDirection().multiplyScalar(spin.length() * 0.2));
      die.velocity.set((dx / this.ppu) * 0.2, 3.8 + Math.min(3, spin.length() * 0.15), (dy / this.ppu) * 0.2);
    }
    if (spin.lengthSq() > 4) this.sfx.whoosh(spin.length() * 0.4);
  }

  private dropIn(die: Die, spot: Vector3) {
    v1.set(spot.x, rand(4.5, this.world.bounds.ceiling - 1), spot.z);
    die.quaternion.random();
    die.place(v1, die.quaternion);
    die.velocity.set(rand(-1, 1), 0, rand(-1, 1));
    die.angular.randomDirection().multiplyScalar(rand(5, 9));
    die.wake();
  }

  /** Walk the active die over one edge, onto its neighbouring face. */
  private walk(direction: Vector3) {
    const die = this.dice[this.active];
    if (!die || this.mode.type !== "idle" || this.rolling) return;
    this.sfx.unlock();
    if (die.walk) {
      die.queuedStep = direction;
      return;
    }
    if (!die.asleep) return;

    // Use the die's own axis closest to the requested direction, so it lands flat.
    const dir = new Vector3();
    let best = -2;
    for (const face of FACES) {
      v1.copy(face.n).applyQuaternion(die.quaternion);
      if (Math.abs(v1.y) > 0.5) continue;
      const d = v1.dot(direction);
      if (d > best) {
        best = d;
        dir.copy(v1);
      }
    }
    dir.setY(0).normalize();

    const to = v2.copy(die.position).addScaledVector(dir, ROLL_STEP);
    const blocked =
      this.room(to) < HALF - 0.04 ||
      this.dice.some((o) => o !== die && Math.hypot(o.position.x - to.x, o.position.z - to.z) < 1.2);
    this.kick();
    if (blocked) {
      die.wake();
      die.velocity.set(0, 4.5, 0);
      die.punch(dir, 2.5);
      this.sfx.clack(0.35, "wall");
      return;
    }
    die.walk = {
      t: 0,
      from: die.position.clone(),
      dir,
      axis: new Vector3().crossVectors(UP, dir),
      start: die.quaternion.clone(),
    };
    die.scripted = true;
    die.asleep = false;
    this.sfx.tick();
  }

  /* ───────────────────────────── simulation ───────────────────────────── */

  private step(dt: number) {
    if (this.queued && !this.rolling && this.mode.type === "idle") {
      // Leave a moment to see the last result.
      this.queueClock += dt;
      if (this.queueClock > 0.25) this.roll();
    } else {
      this.queueClock = 0;
    }

    for (const die of this.dice) {
      die.sinceHit += dt;
      die.squashVel += (-560 * die.squash - 17 * die.squashVel) * dt;
      die.squash = clamp(die.squash + die.squashVel * dt, -0.2, 0.26);
      if (die.lift > 0 || die.liftVel > 0) {
        die.liftVel -= GRAVITY * dt;
        die.lift += die.liftVel * dt;
        if (die.lift <= 0) {
          die.lift = die.liftVel = 0;
          die.punch(UP, 2.2);
        }
      }
      if (die.launch && (die.launch.time -= dt) <= 0) {
        const { run } = die.launch;
        die.launch = null;
        run();
      }
      if (die.walk) this.stepWalk(die, die.walk, dt);
      if (die.hop) this.stepHop(die, die.hop, dt);
      if (die.flipping) die.angular.copy(die.flipSpin);
    }

    this.aim(dt);
    this.world.step(dt);
    for (let i = 0; i < this.world.impactCount; i++) this.onImpact(this.world.impacts[i]);

    for (const die of this.dice) {
      if (!die.woken) continue;
      die.woken = false;
      // Knocked by a die that's in play, it's in play too. Newcomers dropping in don't count.
      if (!this.rolling || die.live) continue;
      die.live = true;
      die.turned = 0;
      die.hits = 0;
    }
    if (!this.rolling || this.mode.type === "grab" || this.mode.type === "spin") return;
    if (this.still) {
      this.finish();
      return;
    }
    this.rollClock += dt;
    for (const die of this.dice) {
      if (die.fixed || (die.nudges < MAX_NUDGES && this.rollClock < MAX_ROLL)) continue;
      const end = die.levelled(new Quaternion());
      die.hop = { t: 0, from: die.position.clone(), to: this.emptiest(die), start: die.quaternion.clone(), end };
      die.scripted = true;
      die.velocity.set(0, 0, 0);
      die.angular.set(0, 0, 0);
      break; // one at a time, so each sees where the last one went
    }
  }

  private stepHop(die: Die, h: Hop, dt: number) {
    h.t += dt / HOP_TIME;
    const u = Math.min(1, h.t);
    die.prevPosition.copy(die.position);
    die.prevQuaternion.copy(die.quaternion);
    die.position.lerpVectors(h.from, h.to, u);
    die.position.y += 6.4 * u * (1 - u);
    die.quaternion.slerpQuaternions(h.start, h.end, u);
    die.refresh();
    if (u < 1) return;
    die.hop = null;
    die.scripted = false;
    die.sleep();
    // Somebody may have rolled onto the spot meanwhile. Awake, they can be pushed aside.
    for (const other of this.dice) {
      if (other !== die && other.asleep && other.position.distanceToSquared(die.position) < 1.1) other.wake();
    }
    die.punch(UP, 2.4);
    this.sfx.clack(0.5, "table");
    this.fx.burst(KINDS[die.skin], die.position, UP, 5, 0.5);
  }

  private get still() {
    for (const die of this.dice) if (!die.asleep || die.launch) return false;
    return true;
  }

  /** Move held dice towards the pointer. */
  private aim(dt: number) {
    const m = this.mode;
    if (m.type === "grab") {
      m.elapsed += dt;
      if (!m.lifted && !m.moved && m.elapsed < HOLD) return;
      const pointer = this.samples[this.samples.length - 1];
      const fresh = !m.lifted;
      if (fresh) {
        m.lifted = true;
        m.elapsed = 0;
        m.die.control = { type: "grab", local: m.local, target: m.target, velocity: m.velocity };
      }
      const k = 1 - (1 - Math.min(1, m.elapsed / 0.16)) ** 3;
      if (!this.onPlane(pointer.x, pointer.y, m.startY + (m.liftY - m.startY) * k, v1)) return;
      this.clampInside(v1, 0.62);
      if (!fresh) {
        // Smoothed, because the pointer moves once a frame but physics runs more often.
        v2.subVectors(v1, m.target).divideScalar(dt);
        m.velocity.lerp(v2, 1 - Math.exp(-dt / 0.025));
      }
      m.target.copy(v1);
    } else if (m.type === "spin") {
      const k = 1 - Math.exp(-30 * dt);
      const angle = this.spin.length() * k;
      if (angle < 1e-6) return;
      const turn = new Quaternion().setFromAxisAngle(v1.copy(this.spin).normalize(), angle);
      this.spin.multiplyScalar(1 - k);
      for (const die of m.dice) {
        die.quaternion.premultiply(turn).normalize();
        die.refresh();
      }
    }
  }

  private stepWalk(die: Die, w: Walk, dt: number) {
    w.t += dt;
    const u = Math.min(1, w.t / 0.27);
    const e = u < 0.5 ? 2 * u * u : 1 - (-2 * u + 2) ** 2 / 2;
    const theta = (e * Math.PI) / 2;
    die.prevPosition.copy(die.position);
    die.prevQuaternion.copy(die.quaternion);
    // Exact rolling of a rounded edge along the table, with a small hop.
    die.position
      .set(-w.dir.x * INNER, w.from.y - ROUND, -w.dir.z * INNER)
      .applyAxisAngle(w.axis, theta)
      .add(w.from)
      .addScaledVector(w.dir, INNER + ROUND * theta);
    die.position.y += ROUND - w.from.y + Math.sin(Math.PI * u) * 0.16;
    die.quaternion.setFromAxisAngle(w.axis, theta).multiply(w.start).normalize();
    die.refresh();
    if (u < 1) return;

    die.walk = null;
    die.scripted = false;
    die.sleep();
    die.punch(UP, 1.7);
    this.sfx.clack(0.4, "table");
    this.fx.burst(KINDS[die.skin], die.position, UP, 5, 0.5);
    const next = die.queuedStep;
    die.queuedStep = null;
    if (next) this.walk(next);
  }

  private onImpact(hit: Impact) {
    const s = hit.speed;
    const table = !hit.b && hit.ny > 0.5;
    for (const body of [hit.a, hit.b]) {
      const die = body && this.dice[body.index];
      if (!die?.flipping || (!hit.b && !table)) continue;
      // Stick the landing. A collision with another die is fair game, though.
      die.flipping = false;
      if (table) die.angular.multiplyScalar(0.08);
    }
    v1.set(hit.nx, hit.ny, hit.nz);
    const loudness = clamp(s / 13, 0.08, 1);
    const crowd = 1 / Math.sqrt(this.dice.length);
    let fresh = false;

    for (const body of [hit.a, hit.b]) {
      const die = body && this.dice[body.index];
      if (!die || die.sinceHit < 0.06) continue;
      die.sinceHit = 0;
      fresh = true;
      if (s > 2.2) die.punch(v1, Math.min(s * 0.32, 4.2) * (hit.b ? 0.6 : 1));
      if (s > HARD_HIT && die.live && !die.control && die.hits < PAID_HITS) {
        const earned = this.callbacks.onHit(die.index);
        if (earned > 0) {
          die.hits++;
          this.view.popups.spawn(hit.x, hit.y + 0.3, hit.z, `+${earned}`, 0);
        }
      }
    }
    if (!fresh) return;

    this.sfx.clack(loudness, hit.b ? "die" : table ? "table" : "wall");
    const die = this.dice[hit.a.index];
    if (s > 3.2) {
      // Off the table it billows out from under the die, off anything else from the contact.
      if (table) this.fx.burst(KINDS[die.skin], { x: die.position.x, y: 0, z: die.position.z }, UP, s * crowd, 0.5);
      else this.fx.burst(KINDS[die.skin], hit, v1, s * crowd * 0.7, 0.1);
    }
    if (table && die.fresh) {
      die.fresh = false;
      this.fx.fountain(KINDS[die.skin], die.position, 14);
      this.fx.ring(die.position.x, die.position.z, { strength: 0.9 });
    } else if (table && s > 8) {
      this.fx.ring(die.position.x, die.position.z, { strength: Math.min(0.75, s / 16) });
    }
    if (s > 7.5) this.fx.jolt(Math.min((s - 6) * 0.4, 3) * crowd);
  }

  /** Everything has come to rest: hand over the results, then count them out loud. */
  private finish() {
    this.rolling = false;
    const now = performance.now();
    const hot = now - this.lastFinish < 6500;
    this.lastFinish = now;

    const results: Result[] = [];
    for (const die of this.dice) {
      if (die.live && die.turned > TUMBLED) results.push({ index: die.index, value: die.value });
      die.live = false;
      die.turned = 0;
      die.hits = 0;
    }

    // Some dice feel lucky and turn themselves over once more.
    const lucky: { die: Die; bonus: number }[] = [];
    for (const r of results) {
      if (r.value === 6) continue;
      const info = this.callbacks.onLucky(r.index, r.value);
      if (info.chance > 0 && Math.random() < info.chance) {
        r.value = 6;
        const die = this.dice[r.index];
        if (die) lucky.push({ die, bonus: info.bonus });
      }
    }

    const payout = this.callbacks.onSettle(results, { hot });
    this.hover(false);
    if (!payout || !results.length) return;

    this.rect = this.container.getBoundingClientRect();
    const order = results.map((_, i) => i);
    order.sort((a, b) => this.dice[results[a].index].position.x - this.dice[results[b].index].position.x);
    const pace = Math.min(0.07, 0.5 / order.length);
    const sixes = results.filter((r) => r.value === 6).length;
    // Only a few pips fly from each die, so that a full table doesn't send up a hundred.
    const take = Math.max(1, Math.floor(36 / order.length));
    const matched: Die[] = [];
    this.scriptClock = 0;
    this.script = order.map((r, i) => ({
      at: i * pace,
      run: () => {
        const { index, value } = results[r];
        const die = this.dice[index];
        if (!die) return;
        const { x, y, z } = die.position;
        const match = payout.matched[r];
        this.callbacks.onCount({ index, matched: match, pips: this.pipsOnPage(die, take) });
        this.greet(die, 0.3);
        // On the back edge of the top face: clearly this die's number, with the result still in view.
        this.view.popups.spawn(x, y + HALF, z - 0.22, `+${payout.amounts[r].toLocaleString("en-US")}`, match ? 1 : 0);
        if (value === 6) this.fx.confetti(die.position, Math.max(8, Math.round(48 / sixes)));
        if (match) {
          if (matched.length) this.fx.link(matched[matched.length - 1].position, die.position);
          matched.push(die);
        }
        this.sfx.count(i);
      },
    }));
    lucky.forEach(({ die, bonus }, j) => {
      this.script.push({
        at: order.length * pace + 0.12 + j * 0.18,
        run: () => {
          this.flipTo(die, 6);
          this.view.popups.spawn(die.position.x, die.position.y + HALF, die.position.z, `+${bonus}`, 1);
          this.sfx.lucky();
        },
      });
    });
    if (payout.multiplier > 1) {
      this.script.push({ at: order.length * pace + 0.06, run: () => this.celebrate(matched, payout) });
    }
    this.script.push({ at: order.length * pace + 0.45 + (lucky.length ? 0.2 : 0), run: () => this.tally(payout.total) });
    this.script.sort((a, b) => a.at - b.at);
  }

  /**
   * A lucky die turns itself over: one clean, scripted hop onto the chosen face. It's
   * magic, not a throw, so it always lands exactly right.
   */
  private flipTo(die: Die, value: number) {
    const face = FACES.find((f) => f.value === value)!;
    const start = die.levelled(new Quaternion());
    v1.copy(face.n).applyQuaternion(start);
    if (v1.y > 0.99) return;
    const end = new Quaternion().setFromUnitVectors(v1.normalize(), UP).multiply(start).normalize();
    die.hop = { t: 0, from: die.position.clone(), to: die.position.clone(), start: die.quaternion.clone(), end };
    die.scripted = true;
    die.wake();
    this.sfx.whoosh(6);
  }

  /** The pips are banked: every die answers, and the table rings out with the size of it. */
  private tally(total: number) {
    const tier = tierOf(total);
    this.rect = this.container.getBoundingClientRect();
    const points: { x: number; y: number }[] = [];
    let cx = 0;
    let cz = 0;
    for (const die of this.dice) {
      const { x, y, z } = die.position;
      this.view.project(x, y + HALF, z);
      points.push({
        x: this.rect.left + this.view.x * this.view.artPx,
        y: this.rect.top + this.view.cssH - this.view.y * this.view.artPx,
      });
      cx += x;
      cz += z;
    }
    const n = Math.max(1, this.dice.length);
    const mx = cx / n;
    const mz = cz / n;
    this.callbacks.onTally({ tier, points });

    this.fx.ring(mx, mz, { from: 0.2, reach: 3 + tier * 2, life: 0.55 + tier * 0.15, strength: 0.7 + tier * 0.1, tone: 1 });
    if (tier >= 2) this.fx.ring(mx, mz, { from: 0.6, reach: 6 + tier * 2, life: 0.85, strength: 0.9, tone: 1 });
    this.view.popups.spawn(mx, HALF * 2.4, mz, `+${total.toLocaleString("en-US")}`, 2, tier >= 2 ? 3 : 2);

    // A wave runs out from the middle: each die hops, glints and spills gold as it passes.
    for (const die of this.dice) {
      const d = Math.hypot(die.position.x - mx, die.position.z - mz);
      this.script.push({
        at: this.scriptClock + d / WAVE,
        run: () => {
          die.glint = 0;
          this.greet(die, 0.35 + tier * 0.3);
          this.fx.fountain(COIN, die.position, 3 + tier * 5);
        },
      });
    }
    this.script.sort((a, b) => a.at - b.at);
    if (tier >= 1) this.fx.jolt(0.6 + tier * 0.9);
    if (tier >= 3) this.fx.shower(this.size.w / this.ppu / 2, this.size.h / this.ppu / 2);
  }

  /** The matching dice have been joined up. Send the news across the table. */
  private celebrate(matched: Die[], payout: Payout) {
    this.sfx.match(matched.length);
    const centre = new Vector3();
    for (const die of matched) {
      die.glint = 0;
      centre.add(die.position);
    }
    centre.divideScalar(matched.length);
    if (matched.length < 3) {
      for (const die of matched) die.punch(UP, -2.6);
      return;
    }
    this.view.popups.spawn(centre.x, HALF, centre.z, `×${payout.multiplier}`, 1, 2);
    this.fx.ring(centre.x, centre.z, { from: 0.3, reach: 7.5, life: 0.5, strength: 1, tone: 1 });
    // Every die hops as the shockwave passes under it.
    for (const die of this.dice) {
      const distance = Math.hypot(die.position.x - centre.x, die.position.z - centre.z);
      const height = matched.includes(die) ? 0.6 : 0.2;
      this.script.push({ at: this.scriptClock + distance / 15, run: () => this.greet(die, height) });
    }
    this.script.sort((a, b) => a.at - b.at);
    if (!payout.rare) return;
    this.sfx.fanfare();
    this.fx.jolt(3);
    this.fx.shower(this.size.w / this.ppu / 2, this.size.h / this.ppu / 2);
  }

  /** Where up to `take` pips of a die's top face are on the page. */
  private pipsOnPage(die: Die, take: number) {
    const face = FACES.find((f) => f.value === die.value)!;
    return PIPS[die.value].slice(0, take).map(([px, py]) => {
      v1.copy(face.n).multiplyScalar(HALF);
      v1.addScaledVector(face.u, px / TEX - 0.5).addScaledVector(face.v, py / TEX - 0.5);
      v1.applyQuaternion(die.quaternion).add(die.position);
      this.view.project(v1.x, v1.y, v1.z);
      return {
        x: this.rect.left + this.view.x * this.view.artPx,
        y: this.rect.top + this.view.cssH - this.view.y * this.view.artPx,
      };
    });
  }

  /* ───────────────────────────── frame loop ───────────────────────────── */

  /** Make sure frames are being drawn. The loop stops by itself when nothing moves. */
  private kick = () => {
    this.dirty = true;
    window.clearTimeout(this.idleTimer);
    if (this.raf || this.disposed) return;
    this.last = performance.now();
    this.raf = requestAnimationFrame(this.frame);
  };

  private frame = (now: number) => {
    this.raf = 0;
    // The window can move to a screen with another pixel density without anything being resized.
    if (window.devicePixelRatio !== this.view.density) this.layout();
    const dt = clamp((now - this.last) / 1000, 0, 0.05);
    this.last = now;
    this.accumulator += dt;
    while (this.accumulator >= FIXED_DT) {
      this.step(FIXED_DT);
      this.accumulator -= FIXED_DT;
    }
    this.animate(dt);
    this.draw(this.accumulator / FIXED_DT);
    if (this.raf || this.disposed) return;
    if (this.busy) this.raf = requestAnimationFrame(this.frame);
    else this.rest();
  };

  private get busy() {
    if (
      this.dirty || this.queued || this.mode.type === "grab" || this.mode.type === "spin" ||
      this.script.length > 0 || this.fx.busy || Math.abs(this.ppu - this.idealZoom()) > 0.01
    ) {
      return true;
    }
    for (const die of this.dice) if (!die.asleep || die.animating) return true;
    return false;
  }

  /** Nothing left to draw. Come back in a few seconds for a glint. */
  private rest() {
    if (this.fx.calm) return;
    this.idleTimer = window.setTimeout(() => {
      const die = this.dice[Math.floor(Math.random() * this.dice.length)];
      if (document.hidden || !die) return this.rest();
      die.glint = 0;
      this.kick();
    }, 4500);
  }

  private animate(dt: number) {
    this.dirty = false;

    const zoom = this.idealZoom();
    if (this.ppu !== zoom) {
      this.ppu += (zoom - this.ppu) * (1 - Math.exp(-7 * dt));
      if (Math.abs(this.ppu - zoom) < 0.05) this.ppu = zoom;
      this.applyZoom();
    }

    if (this.script.length) {
      this.scriptClock += dt;
      while (this.script.length && this.script[0].at <= this.scriptClock) this.script.shift()!.run();
    }

    for (const die of this.dice) {
      if (die.wipe < 1) die.wipe = Math.min(1, die.wipe + dt / 0.55);
      if (die.glint >= 0) {
        die.glint += dt / 0.6;
        if (die.glint > 1) {
          die.glint = -1;
          this.dirty = true;
        }
      }
    }

    this.fx.update(dt);
  }

  /** Write every die into the instance buffer, blended between the last two steps. */
  private draw(alpha: number) {
    const { view } = this;
    const m = view.dice;
    this.dice.forEach((die, i) => {
      const o = i * DIE_STRIDE;
      const q = die.quaternion;
      const p = die.prevQuaternion;
      const s = p.x * q.x + p.y * q.y + p.z * q.z + p.w * q.w < 0 ? -alpha : alpha;
      let x = p.x * (1 - alpha) + q.x * s;
      let y = p.y * (1 - alpha) + q.y * s;
      let z = p.z * (1 - alpha) + q.z * s;
      let w = p.w * (1 - alpha) + q.w * s;
      const l = 1 / Math.sqrt(x * x + y * y + z * z + w * w);
      x *= l;
      y *= l;
      z *= l;
      w *= l;
      m[o] = 1 - 2 * (y * y + z * z);
      m[o + 1] = 2 * (x * y + w * z);
      m[o + 2] = 2 * (x * z - w * y);
      m[o + 3] = 2 * (x * y - w * z);
      m[o + 4] = 1 - 2 * (x * x + z * z);
      m[o + 5] = 2 * (y * z + w * x);
      m[o + 6] = 2 * (x * z + w * y);
      m[o + 7] = 2 * (y * z - w * x);
      m[o + 8] = 1 - 2 * (x * x + y * y);

      // Stretch along the flight path, then squash against whatever was hit.
      const speed = die.asleep || die.control ? 0 : die.velocity.length();
      const stretch = clamp((speed - 6) * 0.007, 0, 0.1);
      if (stretch > 0) heading.copy(die.velocity).divideScalar(speed);
      for (let c = o; c < o + 9; c += 3) {
        if (stretch > 0) stretchColumn(m, c, heading, 1 + stretch, 1 - stretch * 0.45);
        stretchColumn(m, c, die.squashAxis, 1 - die.squash, 1 + die.squash * 0.55);
      }

      const a = die.prevPosition;
      const b = die.position;
      const sink = die.squash * HALF;
      m[o + 9] = a.x + (b.x - a.x) * alpha - die.squashAxis.x * sink;
      m[o + 10] = a.y + (b.y - a.y) * alpha - die.squashAxis.y * sink + die.lift;
      m[o + 11] = a.z + (b.z - a.z) * alpha - die.squashAxis.z * sink;
      m[o + 12] = die.skin;
      m[o + 13] = die.oldSkin;
      m[o + 14] = die.wipe;
      m[o + 15] = die.glint < 0 ? -10 : -1.1 + die.glint * 2.2;

      if (this.fx.tracing && speed > 7) {
        this.fx.shed(KINDS[die.skin], b, die.velocity);
        if (speed > 10) this.fx.ghost(m, o);
      }
    });
    view.diceCount = this.dice.length;
    view.render();
    this.callbacks.onFrame(this.dice);
  }
}
