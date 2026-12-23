import { Matrix4, Quaternion, Vector3 } from "three";
import { CAMERA_ELEVATION, FILL, HALF, INNER, LIGHT, ROUND, TEX } from "../dice/constants";
import { FACES } from "../dice/geometry";
import { SKINS } from "../dice/skins";
import { PIPS } from "../dice/textures";
import { dither, pack } from "./pixels";

export interface Pose {
  turn: Quaternion;
  /** Index of the material. */
  skin: number;
  /** Length of an edge, and where the middle goes, in pixels. */
  side: number;
  x: number;
  y: number;
  /** Squash and stretch: 1 is its natural height. */
  tall?: number;
}

const RAMPS = SKINS.map((s) =>
  s.ramps.map((ramp) => Uint32Array.from({ length: 8 }, (_, i) => pack(ramp[Math.min(i, ramp.length - 1)]))),
);
const OUTLINE = SKINS.map((s) => pack(s.outline));

const SIN = Math.sin(CAMERA_ELEVATION);
const COS = Math.cos(CAMERA_ELEVATION);
const light = new Vector3(...LIGHT).normalize();
const fill = new Vector3(...FILL).normalize();
/** Halfway between the light and the eye, for highlights. */
const half = light.clone().add(new Vector3(0, SIN, COS)).normalize();

/** Faces by the axis they're on: +x, -x, +y, -y, +z, -z. Pips in face coordinates. */
const SIDES = [
  [1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1],
].map(([x, y, z]) => {
  const { value, u, v } = FACES.find((f) => f.n.x === x && f.n.y === y && f.n.z === z)!;
  return {
    u, v,
    material: value === 1 ? 2 : 1,
    reach: (value === 1 ? 0.18 : 0.115) ** 2,
    pips: PIPS[value].map(([px, py]) => [px / TEX - 0.5, py / TEX - 0.5]),
  };
});

const basis = new Matrix4();
const across = new Vector3();
const up = new Vector3(0, 1, 0);
const away = new Vector3();
const columns = [new Vector3(), new Vector3(), new Vector3()];

/** The rotation that puts a face on top, turned by `yaw` about the vertical. */
export function faceUp(value: number, yaw: number, out: Quaternion): Quaternion {
  const { n, u, v } = FACES.find((f) => f.value === value)!;
  across.set(Math.cos(yaw), 0, -Math.sin(yaw));
  away.crossVectors(up, across);
  (["x", "y", "z"] as const).forEach((axis, i) => {
    columns[i].set(0, 0, 0).addScaledVector(across, u[axis]).addScaledVector(up, n[axis]).addScaledVector(away, v[axis]);
  });
  return out.setFromRotationMatrix(basis.makeBasis(columns[0], columns[1], columns[2]));
}

/** A direction in the world, seen from inside the die. */
const inward = (m: number[], d: Vector3) => [
  m[0] * d.x + m[1] * d.y + m[2] * d.z,
  m[3] * d.x + m[4] * d.y + m[5] * d.z,
  m[6] * d.x + m[7] * d.y + m[8] * d.z,
];

let mask = new Uint8Array(0);

/**
 * Draws one die by casting a ray per pixel: the same shape, light, colours and dithering
 * as the dice on the table, in a buffer small enough for that to take no time at all.
 */
export function drawDie(out: Uint32Array, w: number, h: number, pose: Pose) {
  const { turn, skin, side, x: cx, y: cy, tall = 1 } = pose;
  const { x, y, z, w: s } = turn;
  // World directions of the local axes, one after another.
  const m = [
    1 - 2 * (y * y + z * z), 2 * (x * y + s * z), 2 * (x * z - s * y),
    2 * (x * y - s * z), 1 - 2 * (x * x + z * z), 2 * (y * z + s * x),
    2 * (x * z + s * y), 2 * (y * z - s * x), 1 - 2 * (x * x + y * y),
  ];
  const [rx, ry, rz] = [m[0], m[3], m[6]];
  const [ux, uy, uz] = [COS * m[1] - SIN * m[2], COS * m[4] - SIN * m[5], COS * m[7] - SIN * m[8]];
  const [dx, dy, dz] = [-SIN * m[1] - COS * m[2], -SIN * m[4] - COS * m[5], -SIN * m[7] - COS * m[8]];
  const [lx, ly, lz] = inward(m, light);
  const [fx, fy, fz] = inward(m, fill);
  const [hx, hy, hz] = inward(m, half);
  const inverse = (d: number) => 1 / (Math.abs(d) < 1e-6 ? 1e-6 : d);
  const [ix, iy, iz] = [inverse(dx), inverse(dy), inverse(dz)];

  const { base, levels, ditherWidth } = SKINS[skin];
  const ramps = RAMPS[skin];
  const wide = Math.sqrt(tall);
  const reach = side * 0.9 * Math.max(tall, 1 / wide) + 1;
  const x0 = Math.max(0, Math.floor(cx - reach));
  const x1 = Math.min(w - 1, Math.ceil(cx + reach));
  const y0 = Math.max(0, Math.floor(cy - reach));
  const y1 = Math.min(h - 1, Math.ceil(cy + reach));
  if (mask.length < w * h) mask = new Uint8Array(w * h);
  else mask.fill(0);

  for (let j = y0; j <= y1; j++) {
    const v = (cy - j - 0.5) / (side * tall);
    for (let i = x0; i <= x1; i++) {
      const u = ((i + 0.5 - cx) * wide) / side;
      const ox = rx * u + ux * v;
      const oy = ry * u + uy * v;
      const oz = rz * u + uz * v;
      // Where the ray enters and leaves the cube, before rounding.
      const ax = (-HALF - ox) * ix;
      const bx = (HALF - ox) * ix;
      const ay = (-HALF - oy) * iy;
      const by = (HALF - oy) * iy;
      const az = (-HALF - oz) * iz;
      const bz = (HALF - oz) * iz;
      let t = Math.max(Math.min(ax, bx), Math.min(ay, by), Math.min(az, bz));
      const far = Math.min(Math.max(ax, bx), Math.max(ay, by), Math.max(az, bz));

      // Flat faces are hit right there. Around the edges, creep up on the rounded surface.
      let px = 0, py = 0, pz = 0, ex = 0, ey = 0, ez = 0, e = -1;
      for (let k = 0; k < 14 && t <= far; k++) {
        px = ox + dx * t;
        py = oy + dy * t;
        pz = oz + dz * t;
        ex = Math.max(Math.abs(px) - INNER, 0);
        ey = Math.max(Math.abs(py) - INNER, 0);
        ez = Math.max(Math.abs(pz) - INNER, 0);
        const d = Math.sqrt(ex * ex + ey * ey + ez * ez);
        if (d <= ROUND + 0.005) {
          e = d || 1;
          break;
        }
        t += d - ROUND;
      }
      if (e < 0) continue;

      const nx = (px < 0 ? -ex : ex) / e;
      const ny = (py < 0 ? -ey : ey) / e;
      const nz = (pz < 0 ? -ez : ez) / e;
      const face = SIDES[ex >= ey && ex >= ez ? (px < 0 ? 1 : 0) : ey >= ez ? (py < 0 ? 3 : 2) : pz < 0 ? 5 : 4];
      const fu = px * face.u.x + py * face.u.y + pz * face.u.z;
      const fv = px * face.v.x + py * face.v.y + pz * face.v.z;
      let material = 0;
      for (const [a, b] of face.pips) {
        if ((fu - a) * (fu - a) + (fv - b) * (fv - b) < face.reach) material = face.material;
      }

      const shine = Math.max(nx * hx + ny * hy + nz * hz, 0) ** 60;
      const level =
        base[material] + (nx * lx + ny * ly + nz * lz - 0.52) * 2.7 + Math.max(nx * fx + ny * fy + nz * fz, 0) * 1.1 +
        shine * (material ? 0.4 : 2.2) - (material ? 0.25 : 0);
      const step = dither((Math.min(7, Math.max(0, level)) * (levels - 1)) / 7, i, j, ditherWidth);
      out[j * w + i] = ramps[material][Math.min(step, levels - 1)];
      mask[j * w + i] = 1;
    }
  }

  // One pixel of outline all round.
  const ink = OUTLINE[skin];
  for (let j = Math.max(0, y0 - 1); j <= Math.min(h - 1, y1 + 1); j++) {
    for (let i = Math.max(0, x0 - 1); i <= Math.min(w - 1, x1 + 1); i++) {
      const o = j * w + i;
      if (mask[o]) continue;
      if ((i > 0 && mask[o - 1]) || (i < w - 1 && mask[o + 1]) || (j > 0 && mask[o - w]) || (j < h - 1 && mask[o + w])) {
        out[o] = ink;
      }
    }
  }
}
