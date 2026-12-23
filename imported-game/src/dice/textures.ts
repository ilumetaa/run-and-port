import { DataTexture, NearestFilter, RGBAFormat, UnsignedByteType } from "three";
import { TEX } from "./constants";
import { GLYPHS, GLYPH_ROWS } from "./glyphs";
import { hexToRgb, SKINS, type Skin } from "./skins";

/** Pip centres in texel space (0..32, centre = 16). */
const A = 8;
const B = 16;
const C = 24;
export const PIPS: Record<number, [number, number][]> = {
  1: [[B, B]],
  2: [[A, C], [C, A]],
  3: [[A, C], [B, B], [C, A]],
  4: [[A, A], [A, C], [C, A], [C, C]],
  5: [[A, A], [A, C], [B, B], [C, A], [C, C]],
  6: [[A, A], [A, B], [A, C], [C, A], [C, B], [C, C]],
};

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hash(x: number, y: number) {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return s - Math.floor(s);
}

function valueNoise(x: number, y: number) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash(ix, iy);
  const b = hash(ix + 1, iy);
  const c = hash(ix, iy + 1);
  const d = hash(ix + 1, iy + 1);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

const fbm = (x: number, y: number) =>
  valueNoise(x, y) * 0.57 + valueNoise(x * 2.1, y * 2.1) * 0.29 + valueNoise(x * 4.3, y * 4.3) * 0.14;

function smooth(e0: number, e1: number, x: number) {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}

const toByte = (v: number) => Math.max(0, Math.min(255, Math.round(v)));

/** One texel: material (0 body, 1 pip, 2 accent), ramp offset, tangent-space normal. */
function writeFaces(skin: Skin, data: Uint8Array, width: number, top: number) {
  for (let value = 1; value <= 6; value++) {
    const rand = mulberry32(1000 + value * 97);
    const pips = PIPS[value];
    const radius = value === 1 ? 5.3 : 3.2;

    for (let y = 0; y < TEX; y++) {
      for (let x = 0; x < TEX; x++) {
        let material = 0;
        let shade = 0;
        let nx = 0;
        let ny = 0;
        const cx = x + 0.5 - 16;
        const cy = y + 0.5 - 16;
        const e = Math.hypot(cx, cy) / 16;

        // Soft vignette. The shader turns the fraction into dithering.
        shade -= smooth(0.45, 1.35, e) * 1.05;
        shade += (1 - smooth(0, 0.85, e)) * 0.2;

        // Dithered bevel ring where the flat face meets the rounded edge.
        const edge = Math.min(x, y, TEX - 1 - x, TEX - 1 - y);
        if (edge === 3) shade += (x + y) & 1 ? 0.95 : 0.25;
        if (edge <= 1) shade -= 0.3;

        const r = rand();
        if (r < skin.grain) shade -= 0.85;
        else if (r > 1 - skin.grain * 0.6) shade += 0.75;

        if (skin.marble > 0) {
          const n = fbm(x / 8 + value * 7.31, y / 8 + value * 3.17);
          const vein = Math.abs(Math.sin((x * 0.6 + y * 0.35) * 0.3 + n * 8 + value * 1.7));
          shade += (n - 0.5) * skin.marble * 2.2;
          if (vein < 0.14) shade += skin.marble * 0.75;
        }

        // Carved pips, darker towards the bottom of the dent.
        for (const [px, py] of pips) {
          const dx = x + 0.5 - px;
          const dy = y + 0.5 - py;
          const d = Math.hypot(dx, dy);
          if (d <= radius) {
            material = value === 1 ? 2 : 1;
            shade = d > radius - 1 ? -0.2 : d < radius * 0.55 ? -0.35 : 0;
            nx = (-dx / radius) * 0.95;
            ny = (-dy / radius) * 0.95;
          } else if (d <= radius + 1.15) {
            shade -= 0.8;
            nx = (-dx / d) * 0.35;
            ny = (-dy / d) * 0.35;
          }
        }

        // A dithered ring engraved around the big "one".
        if (value === 1 && material === 0) {
          const d = Math.hypot(cx, cy);
          if (d > 8.4 && d <= 9.6 && ((x + y) & 1) === 0) shade -= 1.4;
        }

        const i = ((top + y) * width + (value - 1) * TEX + x) * 4;
        data[i] = material;
        data[i + 1] = toByte(128 + shade * 32);
        data[i + 2] = toByte(128 + nx * 127);
        data[i + 3] = toByte(128 + ny * 127);
      }
    }
  }
}

function pixelTexture(data: Uint8Array<ArrayBuffer>, width: number, height: number) {
  const t = new DataTexture(data, width, height, RGBAFormat, UnsignedByteType);
  t.magFilter = NearestFilter;
  t.minFilter = NearestFilter;
  t.generateMipmaps = false;
  t.needsUpdate = true;
  return t;
}

/** Every face of every material: columns are face values, rows of tiles are skins. */
export function createSkinAtlas() {
  const width = TEX * 6;
  const height = TEX * SKINS.length;
  const data = new Uint8Array(width * height * 4);
  SKINS.forEach((skin, i) => writeFaces(skin, data, width, i * TEX));
  return pixelTexture(data, width, height);
}

/** Four rows per skin: three colour ramps, then [shadow × 3, ghost]. */
export function createPalette() {
  const data = new Uint8Array(8 * 4 * SKINS.length * 4);
  const write = (row: number, col: number, hex: string) => {
    const [r, g, b] = hexToRgb(hex);
    data.set([r * 255, g * 255, b * 255, 255], (row * 8 + col) * 4);
  };
  SKINS.forEach((skin, s) => {
    skin.ramps.forEach((ramp, r) => {
      for (let i = 0; i < 8; i++) write(s * 4 + r, i, ramp[Math.min(i, ramp.length - 1)]);
    });
    [...skin.shadow, skin.ghost].forEach((hex, i) => write(s * 4 + 3, i, hex));
  });
  return pixelTexture(data, 8, 4 * SKINS.length);
}

/** Glyph cell, including a one-pixel outline all round. */
export const CELL_W = 10;
export const CELL_H = GLYPH_ROWS + 2;
export const GLYPH_ORDER = Object.keys(GLYPHS);

/** Numerals with a baked outline: red channel is 255 for ink, 128 for outline. */
export function createGlyphAtlas() {
  const width = CELL_W * GLYPH_ORDER.length;
  const data = new Uint8Array(width * CELL_H * 4);
  GLYPH_ORDER.forEach((char, g) => {
    const rows = GLYPHS[char][1];
    const ink = (x: number, y: number) =>
      x >= 0 && x < 8 && y >= 0 && y < GLYPH_ROWS && (parseInt(rows.slice(y * 2, y * 2 + 2), 16) & (128 >> x)) !== 0;
    for (let y = 0; y < CELL_H; y++) {
      for (let x = 0; x < CELL_W; x++) {
        let v = 0;
        if (ink(x - 1, y - 1)) v = 255;
        else {
          for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) if (ink(x - 1 + i, y - 1 + j)) v = 128;
        }
        // Flip vertically: row 0 of the texture is the bottom of the glyph.
        data[((CELL_H - 1 - y) * width + g * CELL_W + x) * 4] = v;
      }
    }
  });
  return pixelTexture(data, width, CELL_H);
}
