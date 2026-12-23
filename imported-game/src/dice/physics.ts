import { Quaternion, Vector3 } from "three";
import { GRAVITY, HALF, INNER, ROUND } from "./constants";

/** Half-space the dice must stay inside: n · x ≥ c. Built from the camera frustum. */
export interface Wall {
  nx: number;
  ny: number;
  nz: number;
  c: number;
  /** Horizontal length of the normal; walls only ever push horizontally. */
  hl: number;
}

export interface Bounds {
  walls: Wall[];
  ceiling: number;
}

export type Control =
  /**
   * A soft spring from a point on the die to a target under the pointer. Knowing the
   * target's velocity lets the die keep pace instead of trailing behind.
   */
  | { type: "grab"; local: Vector3; target: Vector3; velocity: Vector3 }
  /** Weightless hovering while the player spins the dice. */
  | { type: "hover"; target: Vector3 };

/** One collision, with the normal pointing towards `a`. `b` is null for the table and walls. */
export interface Impact {
  a: Body;
  b: Body | null;
  speed: number;
  x: number;
  y: number;
  z: number;
  nx: number;
  ny: number;
  nz: number;
}

/** Inverse inertia of a unit cube with unit mass. It's isotropic, so a scalar is exact. */
const INV_I = 6;
const RESTITUTION = 0.38;
const FRICTION = 0.42;
const DIE_RESTITUTION = 0.3;
const DIE_FRICTION = 0.22;
const BOUNCE_THRESHOLD = 1.3;
const MARGIN = 0.002;
const ITERATIONS = 8;
const MAX_SPEED = 40;
/** Walls follow the screen edges up to this height. */
export const WALL_HEIGHT_CLAMP = 2.6;

/** Two dice further apart than this can't be touching. */
const REACH = 2 * (INNER * Math.sqrt(3) + ROUND);
const TOUCH = 2 * ROUND + MARGIN;

/**
 * Sphere centres that together cover a die's rounded edges: eight corners, then two
 * more along each edge. Corners alone are exact against planes; the rest let edges
 * collide with other dice.
 */
const CORNERS = 8;
const POINTS: number[] = [];
for (const x of [-INNER, INNER])
  for (const y of [-INNER, INNER]) for (const z of [-INNER, INNER]) POINTS.push(x, y, z);
for (const axis of [0, 1, 2])
  for (const u of [-INNER, INNER])
    for (const v of [-INNER, INNER])
      for (const t of [-INNER / 3, INNER / 3]) {
        const p = [0, 0, 0];
        p[axis] = t;
        p[(axis + 1) % 3] = u;
        p[(axis + 2) % 3] = v;
        POINTS.push(...p);
      }
const POINT_COUNT = POINTS.length / 3;

const UP = new Vector3(0, 1, 0);
const scratchNormal = new Vector3();
const scratchQuat = new Quaternion();

const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);

export class Body {
  /** Position in the owner's list. */
  index = 0;
  readonly position = new Vector3(0, HALF, 0);
  readonly quaternion = new Quaternion();
  readonly velocity = new Vector3();
  readonly angular = new Vector3();
  /** State one step ago, for smooth rendering between steps. */
  readonly prevPosition = new Vector3(0, HALF, 0);
  readonly prevQuaternion = new Quaternion();
  /** World directions of the die's local x, y and z axes, one after another. */
  readonly axes = new Float64Array(9);
  /** Collision points relative to the centre, in world directions. */
  readonly points = new Float64Array(POINT_COUNT * 3);

  control: Control | null = null;
  /** Moved by an animation: solid to other dice, but ignores forces. */
  scripted = false;
  asleep = false;
  /** Set when another die's hit woke this one. The owner clears it. */
  woken = false;
  onFloor = false;
  /** Another die it touched during the latest step. */
  touching: Body | null = null;
  /** Radians tumbled (twirling flat doesn't count) since the owner last reset it. */
  turned = 0;
  /** Nudges given since launch to shake a leaning or stacked die loose. */
  nudges = 0;
  rest = 0;

  constructor() {
    this.refresh();
  }

  /** Immovable for the solver. */
  get fixed() {
    return this.asleep || this.scripted;
  }

  /** The face pointing up. */
  get value(): number {
    const x = this.axes[1];
    const y = this.axes[4];
    const z = this.axes[7];
    const ax = Math.abs(x);
    const ay = Math.abs(y);
    const az = Math.abs(z);
    if (ay >= ax && ay >= az) return y > 0 ? 1 : 6;
    if (az >= ax) return z > 0 ? 2 : 5;
    return x > 0 ? 3 : 4;
  }

  /** 1 when a face is exactly level, less when tilted. */
  get flatness() {
    return Math.max(Math.abs(this.axes[1]), Math.abs(this.axes[4]), Math.abs(this.axes[7]));
  }

  wake() {
    this.asleep = false;
    this.rest = 0;
  }

  /** This rotation, straightened so the topmost face is exactly level. */
  levelled(out: Quaternion): Quaternion {
    const a = this.axes;
    const i = this.value === 1 || this.value === 6 ? 3 : this.value === 2 || this.value === 5 ? 6 : 0;
    const s = a[i + 1] > 0 ? 1 : -1;
    scratchNormal.set(a[i] * s, a[i + 1] * s, a[i + 2] * s).normalize();
    scratchQuat.setFromUnitVectors(scratchNormal, UP).multiply(this.quaternion);
    return out.copy(scratchQuat).normalize();
  }

  /** Lie still, exactly level. */
  sleep() {
    this.levelled(this.quaternion);
    this.position.y = HALF;
    this.velocity.set(0, 0, 0);
    this.angular.set(0, 0, 0);
    this.snap();
    this.asleep = true;
    this.rest = 0;
    this.nudges = 0;
  }

  /** Teleport without interpolation artefacts. */
  place(position: Vector3, quaternion: Quaternion) {
    this.position.copy(position);
    this.quaternion.copy(quaternion);
    this.snap();
  }

  /** Forget the previous state and update everything derived from the rotation. */
  snap() {
    this.prevPosition.copy(this.position);
    this.prevQuaternion.copy(this.quaternion);
    this.refresh();
  }

  /** Recompute axes and collision points. Call after changing the rotation by hand. */
  refresh() {
    const { x, y, z, w } = this.quaternion;
    const m = this.axes;
    m[0] = 1 - 2 * (y * y + z * z);
    m[1] = 2 * (x * y + w * z);
    m[2] = 2 * (x * z - w * y);
    m[3] = 2 * (x * y - w * z);
    m[4] = 1 - 2 * (x * x + z * z);
    m[5] = 2 * (y * z + w * x);
    m[6] = 2 * (x * z + w * y);
    m[7] = 2 * (y * z - w * x);
    m[8] = 1 - 2 * (x * x + y * y);
    const out = this.points;
    for (let i = 0; i < out.length; i += 3) {
      const px = POINTS[i];
      const py = POINTS[i + 1];
      const pz = POINTS[i + 2];
      out[i] = m[0] * px + m[3] * py + m[6] * pz;
      out[i + 1] = m[1] * px + m[4] * py + m[7] * pz;
      out[i + 2] = m[2] * px + m[5] * py + m[8] * pz;
    }
  }
}

interface Contact {
  /** Contacts of one pair (or one die against the scenery) share a group. */
  group: number;
  a: Body;
  b: Body | null;
  ax: number;
  ay: number;
  az: number;
  bx: number;
  by: number;
  bz: number;
  nx: number;
  ny: number;
  nz: number;
  /** 0 for a body the solver must not move, otherwise 1. */
  ma: number;
  mb: number;
  mass: number;
  friction: number;
  restitution: number;
  bounce: number;
  jn: number;
  jx: number;
  jy: number;
  jz: number;
}

interface Overlap {
  a: Body;
  b: Body;
  gap: number;
  nx: number;
  ny: number;
  nz: number;
}

/**
 * Velocity of a contact point, filled in by `relative`. A typed array rather than plain
 * variables, because JavaScript engines allocate for every number written to a shared variable.
 */
const rv = new Float64Array(3);

function relative(c: Contact) {
  const v = c.a.velocity;
  const w = c.a.angular;
  let x = v.x + w.y * c.az - w.z * c.ay;
  let y = v.y + w.z * c.ax - w.x * c.az;
  let z = v.z + w.x * c.ay - w.y * c.ax;
  if (c.b !== null) {
    const bv = c.b.velocity;
    const bw = c.b.angular;
    x -= bv.x + bw.y * c.bz - bw.z * c.by;
    y -= bv.y + bw.z * c.bx - bw.x * c.bz;
    z -= bv.z + bw.x * c.by - bw.y * c.bx;
  }
  rv[0] = x;
  rv[1] = y;
  rv[2] = z;
}

function applyImpulse(c: Contact, jx: number, jy: number, jz: number) {
  if (c.ma) {
    const v = c.a.velocity;
    const w = c.a.angular;
    v.x += jx;
    v.y += jy;
    v.z += jz;
    w.x += (c.ay * jz - c.az * jy) * INV_I;
    w.y += (c.az * jx - c.ax * jz) * INV_I;
    w.z += (c.ax * jy - c.ay * jx) * INV_I;
  }
  if (c.mb) {
    const v = c.b!.velocity;
    const w = c.b!.angular;
    v.x -= jx;
    v.y -= jy;
    v.z -= jz;
    w.x -= (c.by * jz - c.bz * jy) * INV_I;
    w.y -= (c.bz * jx - c.bx * jz) * INV_I;
    w.z -= (c.bx * jy - c.by * jx) * INV_I;
  }
}

/** Inverse effective mass of a contact along a direction. */
function inverseMass(c: Contact, x: number, y: number, z: number) {
  let k = 0;
  if (c.ma) {
    const i = c.ay * z - c.az * y;
    const j = c.az * x - c.ax * z;
    const l = c.ax * y - c.ay * x;
    k += 1 + INV_I * (i * i + j * j + l * l);
  }
  if (c.mb) {
    const i = c.by * z - c.bz * y;
    const j = c.bz * x - c.bx * z;
    const l = c.bx * y - c.by * x;
    k += 1 + INV_I * (i * i + j * j + l * l);
  }
  return k;
}

/** Rigid dice on a table: sequential impulses with restitution and Coulomb friction. */
export class World {
  readonly bodies: Body[] = [];
  bounds: Bounds = { walls: [], ceiling: 9 };
  /** From the Steady hands upgrade: how much quicker rolls come to rest. */
  steady = 0;
  /** Collisions during the latest step. Only the first `impactCount` are current. */
  readonly impacts: Impact[] = [];
  impactCount = 0;

  private contacts: Contact[] = [];
  private contactCount = 0;
  private overlaps: Overlap[] = [];
  private overlapCount = 0;
  private group = 0;

  step(dt: number) {
    const bodies = this.bodies;
    this.contactCount = 0;
    this.overlapCount = 0;
    this.impactCount = 0;
    this.group = 0;

    for (const b of bodies) {
      if (b.control && b.asleep) b.wake();
      if (b.fixed) continue;
      b.prevPosition.copy(b.position);
      b.prevQuaternion.copy(b.quaternion);
      b.onFloor = false;
      b.touching = null;
      this.applyForces(b, dt);
    }

    for (let i = 0; i < bodies.length; i++) {
      for (let j = i + 1; j < bodies.length; j++) {
        if (!bodies[i].fixed || !bodies[j].fixed) this.collide(bodies[i], bodies[j]);
      }
    }
    for (const b of bodies) if (!b.fixed) this.collideScenery(b);

    this.solve();

    for (const b of bodies) if (!b.fixed) this.integrate(b, dt);
    this.separate();
    for (const b of bodies) {
      if (b.fixed) continue;
      this.keepInside(b);
      this.settle(b, dt);
    }
  }

  private applyForces(b: Body, dt: number) {
    const v = b.velocity;
    const c = b.control;
    if (c?.type === "hover") {
      const k = 170 * dt;
      const d = 24 * dt;
      v.x += k * (c.target.x - b.position.x) - d * v.x;
      v.y += k * (c.target.y - b.position.y) - d * v.y;
      v.z += k * (c.target.z - b.position.z) - d * v.z;
      b.angular.multiplyScalar(Math.exp(-7 * dt));
      return;
    }
    v.y -= GRAVITY * dt;
    if (c) {
      this.pull(b, c.local, c.target, c.velocity, dt);
      b.angular.multiplyScalar(Math.exp(-2.2 * dt));
    }
  }

  /** Implicit spring-damper at an arbitrary point, so a held die swings naturally. */
  private pull(b: Body, local: Vector3, target: Vector3, pace: Vector3, dt: number) {
    const v = b.velocity;
    const w = b.angular;
    const m = b.axes;
    const rx = m[0] * local.x + m[3] * local.y + m[6] * local.z;
    const ry = m[1] * local.x + m[4] * local.y + m[7] * local.z;
    const rz = m[2] * local.x + m[5] * local.y + m[8] * local.z;

    const omega = Math.PI * 2 * 8.5;
    const k = omega * omega;
    const c = 2 * 0.85 * omega;
    const gamma = 1 / (dt * (c + dt * k));
    const bias = k / (c + dt * k);

    const x = -(v.x - pace.x + w.y * rz - w.z * ry + (b.position.x + rx - target.x) * bias);
    const y = -(v.y - pace.y + w.z * rx - w.x * rz + (b.position.y + ry - target.y) * bias);
    const z = -(v.z - pace.z + w.x * ry - w.y * rx + (b.position.z + rz - target.z) * bias);

    // Invert the symmetric effective-mass matrix.
    const a = 1 + INV_I * (ry * ry + rz * rz) + gamma;
    const d = 1 + INV_I * (rx * rx + rz * rz) + gamma;
    const f = 1 + INV_I * (rx * rx + ry * ry) + gamma;
    const p = -INV_I * rx * ry;
    const q = -INV_I * rx * rz;
    const e = -INV_I * ry * rz;
    const A = d * f - e * e;
    const B = q * e - p * f;
    const C = p * e - q * d;
    const det = a * A + p * B + q * C;
    let jx = (A * x + B * y + C * z) / det;
    let jy = (B * x + (a * f - q * q) * y + (p * q - a * e) * z) / det;
    let jz = (C * x + (p * q - a * e) * y + (a * d - p * p) * z) / det;
    const size = Math.hypot(jx, jy, jz);
    const limit = 1600 * dt;
    if (size > limit) {
      jx *= limit / size;
      jy *= limit / size;
      jz *= limit / size;
    }
    v.x += jx;
    v.y += jy;
    v.z += jz;
    w.x += (ry * jz - rz * jy) * INV_I;
    w.y += (rz * jx - rx * jz) * INV_I;
    w.z += (rx * jy - ry * jx) * INV_I;
  }

  private contact(a: Body, b: Body | null, nx: number, ny: number, nz: number): Contact {
    let c = this.contacts[this.contactCount];
    if (!c) {
      c = {
        group: 0, a, b, ax: 0, ay: 0, az: 0, bx: 0, by: 0, bz: 0, nx: 0, ny: 0, nz: 0,
        ma: 1, mb: 0, mass: 1, friction: 0, restitution: 0, bounce: 0, jn: 0, jx: 0, jy: 0, jz: 0,
      };
      this.contacts[this.contactCount] = c;
    }
    this.contactCount++;
    c.group = this.group;
    c.a = a;
    c.b = b;
    c.nx = nx;
    c.ny = ny;
    c.nz = nz;
    c.friction = b ? DIE_FRICTION : FRICTION;
    c.restitution = b ? DIE_RESTITUTION : RESTITUTION;
    c.jn = c.jx = c.jy = c.jz = 0;
    return c;
  }

  /** A rounded cube against planes is exact with its eight corner spheres. */
  private collideScenery(b: Body) {
    this.group++;
    const { walls, ceiling } = this.bounds;
    const { x, y, z } = b.position;
    const p = b.points;
    const add = (i: number, nx: number, ny: number, nz: number) => {
      const c = this.contact(b, null, nx, ny, nz);
      c.ax = p[i] - nx * ROUND;
      c.ay = p[i + 1] - ny * ROUND;
      c.az = p[i + 2] - nz * ROUND;
    };
    if (y < 1.1) {
      for (let i = 0; i < CORNERS * 3; i += 3) {
        if (y + p[i + 1] - ROUND < MARGIN) {
          add(i, 0, 1, 0);
          b.onFloor = true;
        }
      }
    } else if (y > ceiling - 1.1) {
      for (let i = 0; i < CORNERS * 3; i += 3) {
        if (ceiling - y - p[i + 1] - ROUND < MARGIN) add(i, 0, -1, 0);
      }
    }
    for (const w of walls) {
      if ((w.nx * x + w.ny * clamp(y, 0, WALL_HEIGHT_CLAMP) + w.nz * z - w.c) / w.hl > 2) continue;
      for (let i = 0; i < CORNERS * 3; i += 3) {
        const h = clamp(y + p[i + 1], 0, WALL_HEIGHT_CLAMP);
        const gap = (w.nx * (x + p[i]) + w.ny * h + w.nz * (z + p[i + 2]) - w.c) / w.hl - ROUND;
        if (gap < MARGIN) add(i, w.nx / w.hl, 0, w.nz / w.hl);
      }
    }
  }

  private collide(a: Body, b: Body) {
    const dx = a.position.x - b.position.x;
    const dy = a.position.y - b.position.y;
    const dz = a.position.z - b.position.z;
    if (dx * dx + dy * dy + dz * dz > REACH * REACH) return;

    this.group++;
    const first = this.contactCount;
    const slot = this.overlapCount;
    this.probe(a, b, dx, dy, dz, slot);
    this.probe(b, a, -dx, -dy, -dz, slot);
    if (this.contactCount === first) return;
    this.overlapCount = slot + 1;
    a.touching = b;
    b.touching = a;

    // A die at rest wakes when it's hit or shoved, but not when it's merely leaned on.
    if (a.fixed !== b.fixed) {
      const still = a.fixed ? a : b;
      const moving = a.fixed ? b : a;
      if (!still.scripted && (moving.control || this.closingSpeed(first) > 0.3)) {
        still.wake();
        still.woken = true;
      }
    }
  }

  private closingSpeed(first: number) {
    let speed = 0;
    for (let i = first; i < this.contactCount; i++) {
      const c = this.contacts[i];
      relative(c);
      speed = Math.max(speed, -(rv[0] * c.nx + rv[1] * c.ny + rv[2] * c.nz));
    }
    return speed;
  }

  /** Test one die's edge spheres against another die's rounded surface. */
  private probe(s: Body, t: Body, dx: number, dy: number, dz: number, slot: number) {
    const m = t.axes;
    const p = s.points;
    for (let i = 0; i < p.length; i += 3) {
      // Into the other die's frame.
      const px = p[i] + dx;
      const py = p[i + 1] + dy;
      const pz = p[i + 2] + dz;
      const lx = px * m[0] + py * m[1] + pz * m[2];
      const ex = lx - clamp(lx, -INNER, INNER);
      if (ex > TOUCH || ex < -TOUCH) continue;
      const ly = px * m[3] + py * m[4] + pz * m[5];
      const ey = ly - clamp(ly, -INNER, INNER);
      if (ey > TOUCH || ey < -TOUCH) continue;
      const lz = px * m[6] + py * m[7] + pz * m[8];
      const ez = lz - clamp(lz, -INNER, INNER);
      const d2 = ex * ex + ey * ey + ez * ez;
      if (d2 > TOUCH * TOUCH) continue;

      let gap: number;
      let ux = 0;
      let uy = 0;
      let uz = 0;
      if (d2 > 1e-9) {
        const d = Math.sqrt(d2);
        gap = d - 2 * ROUND;
        ux = ex / d;
        uy = ey / d;
        uz = ez / d;
      } else {
        // Deep inside: leave through the nearest face.
        const ox = INNER - Math.abs(lx);
        const oy = INNER - Math.abs(ly);
        const oz = INNER - Math.abs(lz);
        if (ox <= oy && ox <= oz) ux = lx < 0 ? -1 : 1;
        else if (oy <= oz) uy = ly < 0 ? -1 : 1;
        else uz = lz < 0 ? -1 : 1;
        gap = -Math.min(ox, oy, oz) - 2 * ROUND;
      }
      const nx = m[0] * ux + m[3] * uy + m[6] * uz;
      const ny = m[1] * ux + m[4] * uy + m[7] * uz;
      const nz = m[2] * ux + m[5] * uy + m[8] * uz;

      const c = this.contact(s, t, nx, ny, nz);
      const k = ROUND + gap / 2;
      c.ax = p[i] - nx * k;
      c.ay = p[i + 1] - ny * k;
      c.az = p[i + 2] - nz * k;
      c.bx = c.ax + dx;
      c.by = c.ay + dy;
      c.bz = c.az + dz;

      let o = this.overlaps[slot];
      if (!o) o = this.overlaps[slot] = { a: s, b: t, gap: 0, nx: 0, ny: 0, nz: 0 };
      if (this.overlapCount === slot || gap < o.gap) {
        this.overlapCount = slot + 1;
        o.a = s;
        o.b = t;
        o.gap = gap;
        o.nx = nx;
        o.ny = ny;
        o.nz = nz;
      }
    }
  }

  private solve() {
    const contacts = this.contacts;
    const n = this.contactCount;

    let hardest: Contact | null = null;
    let speed = 0;
    let group = -1;
    for (let i = 0; i < n; i++) {
      const c = contacts[i];
      c.ma = c.a.fixed ? 0 : 1;
      c.mb = c.b === null || c.b.fixed ? 0 : 1;
      c.mass = 1 / inverseMass(c, c.nx, c.ny, c.nz);
      relative(c);
      const vn = rv[0] * c.nx + rv[1] * c.ny + rv[2] * c.nz;
      c.bounce = vn < -BOUNCE_THRESHOLD ? -c.restitution * vn : 0;
      if (c.group !== group) {
        this.report(hardest, speed);
        group = c.group;
        hardest = null;
        speed = 0;
      }
      if (-vn > speed) {
        speed = -vn;
        hardest = c;
      }
    }
    this.report(hardest, speed);

    for (let iteration = 0; iteration < ITERATIONS; iteration++) {
      for (let i = 0; i < n; i++) {
        const c = contacts[i];
        const { nx, ny, nz } = c;

        relative(c);
        let vn = rv[0] * nx + rv[1] * ny + rv[2] * nz;
        const jn = Math.max(c.jn + (c.bounce - vn) * c.mass, 0);
        const dj = jn - c.jn;
        c.jn = jn;
        if (dj !== 0) applyImpulse(c, nx * dj, ny * dj, nz * dj);
        if (jn === 0 && c.jx === 0 && c.jy === 0 && c.jz === 0) continue;

        relative(c);
        vn = rv[0] * nx + rv[1] * ny + rv[2] * nz;
        const tx = rv[0] - nx * vn;
        const ty = rv[1] - ny * vn;
        const tz = rv[2] - nz * vn;
        const slide = Math.sqrt(tx * tx + ty * ty + tz * tz);
        if (slide < 1e-6) continue;
        const k = inverseMass(c, tx / slide, ty / slide, tz / slide);
        let jx = c.jx - tx / k;
        let jy = c.jy - ty / k;
        let jz = c.jz - tz / k;
        const size = Math.sqrt(jx * jx + jy * jy + jz * jz);
        const limit = c.friction * jn;
        if (size > limit) {
          const s = limit / size;
          jx *= s;
          jy *= s;
          jz *= s;
        }
        applyImpulse(c, jx - c.jx, jy - c.jy, jz - c.jz);
        c.jx = jx;
        c.jy = jy;
        c.jz = jz;
      }
    }
  }

  private report(c: Contact | null, speed: number) {
    if (!c || speed < 1.6) return;
    let hit = this.impacts[this.impactCount];
    if (!hit) hit = this.impacts[this.impactCount] = { a: c.a, b: c.b, speed, x: 0, y: 0, z: 0, nx: 0, ny: 0, nz: 0 };
    this.impactCount++;
    hit.a = c.a;
    hit.b = c.b;
    hit.speed = speed;
    hit.x = c.a.position.x + c.ax;
    hit.y = c.a.position.y + c.ay;
    hit.z = c.a.position.z + c.az;
    hit.nx = c.nx;
    hit.ny = c.ny;
    hit.nz = c.nz;
  }

  private integrate(b: Body, dt: number) {
    const v = b.velocity;
    const w = b.angular;
    if (b.onFloor) {
      const slow = v.lengthSq() < 3 && w.lengthSq() < 24;
      const drag = Math.exp(-(slow ? 4.5 + this.steady * 2.5 : 0.5) * dt);
      v.x *= drag;
      v.z *= drag;
      w.multiplyScalar(Math.exp(-(slow ? 4.5 + this.steady * 2.5 : 0.7) * dt));
    } else {
      w.multiplyScalar(Math.exp(-(b.touching ? 1.5 : 0.08) * dt));
    }
    if (v.lengthSq() > MAX_SPEED * MAX_SPEED) v.setLength(MAX_SPEED);
    if (w.lengthSq() > MAX_SPEED * MAX_SPEED) w.setLength(MAX_SPEED);

    b.position.x += v.x * dt;
    b.position.y += v.y * dt;
    b.position.z += v.z * dt;
    const { x, y, z, w: s } = b.quaternion;
    const hx = w.x * dt * 0.5;
    const hy = w.y * dt * 0.5;
    const hz = w.z * dt * 0.5;
    b.quaternion
      .set(
        x + hx * s + hy * z - hz * y,
        y + hy * s + hz * x - hx * z,
        z + hz * s + hx * y - hy * x,
        s - hx * x - hy * y - hz * z,
      )
      .normalize();
    b.refresh();
    if (!b.control) b.turned += Math.hypot(w.x, w.z) * dt;
  }

  /** Ease overlapping dice apart without adding energy. */
  private separate() {
    for (let i = 0; i < this.overlapCount; i++) {
      const o = this.overlaps[i];
      const push = (-o.gap - 0.004) * 0.4;
      if (push <= 0) continue;
      const free = (o.a.fixed ? 0 : 1) + (o.b.fixed ? 0 : 1);
      if (!free) continue;
      const k = push / free;
      if (!o.a.fixed) {
        o.a.position.x += o.nx * k;
        o.a.position.y += o.ny * k;
        o.a.position.z += o.nz * k;
      }
      if (!o.b.fixed) {
        o.b.position.x -= o.nx * k;
        o.b.position.y -= o.ny * k;
        o.b.position.z -= o.nz * k;
      }
    }
  }

  /** Push a die out of the table and walls. */
  private keepInside(b: Body) {
    const pos = b.position;
    const p = b.points;
    let low = 0;
    let high = 0;
    for (let i = 1; i < CORNERS * 3; i += 3) {
      low = Math.min(low, pos.y + p[i] - ROUND);
      high = Math.min(high, this.bounds.ceiling - pos.y - p[i] - ROUND);
    }
    if (low < -0.0005) pos.y -= low * 0.8;
    if (high < -0.0005) pos.y += high * 0.8;
    for (const w of this.bounds.walls) {
      if ((w.nx * pos.x + w.ny * clamp(pos.y, 0, WALL_HEIGHT_CLAMP) + w.nz * pos.z - w.c) / w.hl > 2) continue;
      let gap = 0;
      for (let i = 0; i < CORNERS * 3; i += 3) {
        const h = clamp(pos.y + p[i + 1], 0, WALL_HEIGHT_CLAMP);
        gap = Math.min(gap, (w.nx * (pos.x + p[i]) + w.ny * h + w.nz * (pos.z + p[i + 2]) - w.c) / w.hl - ROUND);
      }
      if (gap < -0.0005) {
        pos.x -= (w.nx / w.hl) * gap * 0.8;
        pos.z -= (w.nz / w.hl) * gap * 0.8;
      }
    }
  }

  /** Sleep once lying flat on the table; shake a leaning or stacked die loose instead. */
  private settle(b: Body, dt: number) {
    const v = b.velocity;
    const w = b.angular;
    if (b.control || !(b.onFloor || b.touching) || v.lengthSq() > 0.03 || w.lengthSq() > 0.18) {
      b.rest = 0;
      return;
    }
    b.rest += dt;
    const steady = Math.min(this.steady, 4);
    if (b.rest < 0.1 - steady * 0.015) return;
    if (b.onFloor && b.flatness > 0.995 && b.position.y < HALF + 0.03) {
      b.sleep();
      return;
    }
    if (b.rest < 0.2 - steady * 0.04) return;

    this.nudge(b);
  }

  /**
   * Hop to open table: a full step off a stack, a shuffle otherwise. The hop turns the
   * die just enough to land level on whichever face was already most upright.
   */
  private nudge(b: Body) {
    b.rest = 0;
    b.nudges++;
    const { x, y, z } = b.position;
    const stacked = y > 1.1;
    const spin = Math.random() * Math.PI * 2;
    let best = -Infinity;
    let dx = 0;
    let dz = 0;
    for (const reach of stacked ? [1.3, 2.1, 3] : [0.55, 1.2]) {
      for (let i = 0; i < 12; i++) {
        const a = spin + (i / 12) * Math.PI * 2;
        const tx = x + Math.cos(a) * reach;
        const tz = z + Math.sin(a) * reach;
        // Room to the nearest die or wall, ignoring anything comfortably far away.
        let room = 1.5;
        for (const o of this.bodies) {
          if (o !== b) room = Math.min(room, Math.hypot(tx - o.position.x, tz - o.position.z));
        }
        for (const w of this.bounds.walls) {
          room = Math.min(room, (w.nx * tx + w.ny * HALF + w.nz * tz - w.c) / w.hl + 0.6);
        }
        if (room > best) {
          best = room;
          dx = Math.cos(a) * reach;
          dz = Math.sin(a) * reach;
        }
      }
      if (best > 1.3) break;
    }

    const lift = (stacked ? 3.4 : 2.8) + Math.min(b.nudges, 5) * 0.4;
    const airtime = (lift + Math.sqrt(lift * lift + 2 * GRAVITY * Math.max(0, y - HALF))) / GRAVITY;
    b.velocity.set(dx / airtime, lift, dz / airtime);

    const m = b.axes;
    const i = b.value === 1 || b.value === 6 ? 3 : b.value === 2 || b.value === 5 ? 6 : 0;
    const s = m[i + 1] > 0 ? 1 : -1;
    const tilt = Math.acos(Math.min(1, m[i + 1] * s));
    const l = Math.hypot(m[i], m[i + 2]);
    const k = l > 1e-4 ? tilt / airtime / l : 0;
    b.angular.set(-m[i + 2] * s * k, (Math.random() - 0.5) * 2, m[i] * s * k);
  }
}
