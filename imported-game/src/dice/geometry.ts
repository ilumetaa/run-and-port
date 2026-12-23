import { BufferAttribute, BufferGeometry, Vector3 } from "three";
import { HALF, INNER, ROUND } from "./constants";

/** Face frames: normal, texture U axis, texture V axis (U × V = N). */
export const FACES: { value: number; n: Vector3; u: Vector3; v: Vector3 }[] = [
  { value: 1, n: new Vector3(0, 1, 0), u: new Vector3(1, 0, 0), v: new Vector3(0, 0, -1) },
  { value: 6, n: new Vector3(0, -1, 0), u: new Vector3(1, 0, 0), v: new Vector3(0, 0, 1) },
  { value: 2, n: new Vector3(0, 0, 1), u: new Vector3(1, 0, 0), v: new Vector3(0, 1, 0) },
  { value: 5, n: new Vector3(0, 0, -1), u: new Vector3(-1, 0, 0), v: new Vector3(0, 1, 0) },
  { value: 3, n: new Vector3(1, 0, 0), u: new Vector3(0, 0, -1), v: new Vector3(0, 1, 0) },
  { value: 4, n: new Vector3(-1, 0, 0), u: new Vector3(0, 0, 1), v: new Vector3(0, 1, 0) },
];

/**
 * Segments across each half of a bevel. A die is never more than ~48 art pixels wide, where
 * one segment strays from the true curve by less than half a pixel. Lighting still looks
 * round, because normals are interpolated.
 */
const BEVEL = 1;

const clamp = (v: number) => Math.max(-INNER, Math.min(INNER, v));

/** A rounded cube whose vertices sit only along the bevels; flat faces are one quad. */
export function createDieGeometry(): BufferGeometry {
  const samples: number[] = [];
  for (let i = 0; i <= BEVEL; i++) samples.push(-HALF + (ROUND * i) / BEVEL);
  for (let i = BEVEL; i >= 0; i--) samples.push(HALF - (ROUND * i) / BEVEL);
  const n = samples.length;

  const position: number[] = [];
  const normal: number[] = [];
  const uv: number[] = [];
  const tangentU: number[] = [];
  const tangentV: number[] = [];
  const faceIndex: number[] = [];
  const indices: number[] = [];
  const p = new Vector3();
  const core = new Vector3();
  const out = new Vector3();

  for (const face of FACES) {
    const base = position.length / 3;
    for (const b of samples) {
      for (const a of samples) {
        p.copy(face.n).multiplyScalar(HALF).addScaledVector(face.u, a).addScaledVector(face.v, b);
        core.set(clamp(p.x), clamp(p.y), clamp(p.z));
        out.subVectors(p, core).normalize();
        p.copy(core).addScaledVector(out, ROUND);
        position.push(p.x, p.y, p.z);
        normal.push(out.x, out.y, out.z);
        uv.push(a + HALF, b + HALF);
        tangentU.push(face.u.x, face.u.y, face.u.z);
        tangentV.push(face.v.x, face.v.y, face.v.z);
        faceIndex.push(face.value - 1);
      }
    }
    for (let j = 0; j < n - 1; j++) {
      for (let i = 0; i < n - 1; i++) {
        const k = base + j * n + i;
        indices.push(k, k + 1, k + n + 1, k, k + n + 1, k + n);
      }
    }
  }

  const g = new BufferGeometry();
  const attribute = (name: string, data: number[], size: number) =>
    g.setAttribute(name, new BufferAttribute(new Float32Array(data), size));
  attribute("position", position, 3);
  attribute("normal", normal, 3);
  attribute("uv", uv, 2);
  attribute("tangentU", tangentU, 3);
  attribute("tangentV", tangentV, 3);
  attribute("faceIndex", faceIndex, 1);
  g.setIndex(indices);
  return g;
}

/** A unit annulus: x/y hold the direction, z is 0 on the inner rim and 1 on the outer. */
export function createRingGeometry(segments = 48): BufferGeometry {
  const position: number[] = [];
  const indices: number[] = [];
  for (let i = 0; i <= segments; i++) {
    const a = (i / segments) * Math.PI * 2;
    position.push(Math.cos(a), Math.sin(a), 0, Math.cos(a), Math.sin(a), 1);
    if (i < segments) indices.push(i * 2, i * 2 + 1, i * 2 + 3, i * 2, i * 2 + 3, i * 2 + 2);
  }
  const g = new BufferGeometry();
  g.setAttribute("position", new BufferAttribute(new Float32Array(position), 3));
  g.setIndex(indices);
  return g;
}

/** A quad covering 0..1 on both axes. */
export function createQuadGeometry(): BufferGeometry {
  const g = new BufferGeometry();
  g.setAttribute("position", new BufferAttribute(new Float32Array([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0]), 3));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  return g;
}
