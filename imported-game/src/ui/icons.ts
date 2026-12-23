import { Quaternion } from "three";
import type { UpgradeId } from "../game/rules";
import { drawDie, faceUp } from "./miniDie";
import { BAYER, pack } from "./pixels";

/** Icons are this many art pixels square. */
export const ICON = 24;

const DUSK = pack("#c1bad0");
const HAZE = pack("#d7d2e1");

const INKS: Record<string, string> = {
  "#": "#2b1d2e",
  r: "#cc2e32",
  p: "#e95349",
  a: "#f4bf3c",
  y: "#fff3b8",
  d: "#dd9a22",
  g: "#2a885a",
};

/*
 * Accents. Each one sits in the clear space around the die, and each carries the same
 * ink outline as the die itself, so the icon reads as one drawing rather than two stickers.
 */

/** A pip with a shine. */
const PIP = [".###.", "#wpp#", "#ppp#", "#ppp#", ".###."];
/** One coin, with another peeking from behind it. */
const COIN_PEEK = ["..##", ".#ad"];
const COIN = [".####.", "#yyaa#", "#yaaa#", "#yada#", "#aadd#", ".####."];
/** A four-leaf clover. */
const CLOVER = [".##.##.", "#gg#gg#", ".#####.", "..###..", "...#...", "...#..."];
/** A small gold spark, for the spot where two dice meet. */
const SPARK = [".a.", "aaa", ".a."];
/** Sand running through. */
const HOURGLASS = ["######", "#aaaa#", ".#aa#.", "..##..", "..##..", ".#aa#.", "#aaaa#", "######"];

/** Adds a one-pixel ink outline around every shape in a sprite. Enclosed holes stay open. */
function outlined(rows: string[]): string[] {
  const h = rows.length + 2;
  const w = rows[0].length + 2;
  const isFill = (j: number, i: number) =>
    j >= 1 && j <= rows.length && i >= 1 && i <= rows[0].length && rows[j - 1][i - 1] !== ".";
  // Flood the background in from the border, so holes inside a shape are left alone.
  const bg = new Uint8Array(h * w);
  const stack: number[] = [];
  const push = (j: number, i: number) => {
    if (j < 0 || i < 0 || j >= h || i >= w) return;
    const k = j * w + i;
    if (!bg[k] && !isFill(j, i)) {
      bg[k] = 1;
      stack.push(k);
    }
  };
  for (let j = 0; j < h; j++) {
    push(j, 0);
    push(j, w - 1);
  }
  for (let i = 0; i < w; i++) {
    push(0, i);
    push(h - 1, i);
  }
  while (stack.length) {
    const k = stack.pop()!;
    const j = Math.floor(k / w);
    const i = k % w;
    push(j - 1, i);
    push(j + 1, i);
    push(j, i - 1);
    push(j, i + 1);
  }
  const out: string[] = [];
  for (let j = 0; j < h; j++) {
    let row = "";
    for (let i = 0; i < w; i++) {
      if (isFill(j, i)) row += rows[j - 1][i - 1];
      else if (!bg[j * w + i]) row += ".";
      else {
        let near = false;
        for (let b = -1; b <= 1 && !near; b++) for (let a = -1; a <= 1 && !near; a++) near = isFill(j + b, i + a);
        row += near ? "#" : ".";
      }
    }
    out.push(row);
  }
  return out;
}

/** Two gold chevrons, pointing the way up. */
const CHEVRONS = outlined(["..a..", ".aaa.", "aaaaa", "..a..", ".aaa.", "aaaaa"]);
/** A chunky gold six. */
const SIX = (() => {
  const rows = outlined([".aaa.", "aa...", "aa...", "aaaa.", "aa..a", ".aaa."]);
  // One shine pixel on the top stroke.
  rows[1] = rows[1].replace("a", "y");
  return rows;
})();

/** The die: where it sits, how big, which face is on top, and how it leans. */
interface Pose {
  x: number;
  y: number;
  side: number;
  face: number;
  yaw: number;
  lean: [number, number, number];
}

/** One die, drawn once. Every icon uses the same pose, so the accent is the only thing that changes. */
const STANDING: Pose = { x: 9.5, y: 13.5, side: 11.5, face: 1, yaw: 0.6, lean: [0, 0, 0] };

const turn = new Quaternion();
const leanQuat = new Quaternion();

function ground(out: Uint32Array, x: number, y: number, w: number, h: number) {
  for (let j = 0; j < ICON; j++) {
    for (let i = 0; i < ICON; i++) {
      const k = 1 - ((i + 0.5 - x) / w) ** 2 - ((j + 0.5 - y) / h) ** 2;
      if (k * 1.7 > BAYER[(j & 3) * 4 + (i & 3)]) out[j * ICON + i] = DUSK;
    }
  }
}

function die(out: Uint32Array, pose: Pose, skin: number, groundY?: number) {
  // Just under the die, shifted a little down and to the right with the light.
  ground(out, pose.x + pose.side * 0.22, groundY ?? pose.y + pose.side * 0.34, pose.side * 0.75, pose.side * 0.36);
  faceUp(pose.face, pose.yaw, turn);
  const [lx, ly, lz] = pose.lean;
  if (lx || ly || lz) turn.premultiply(leanQuat.set(lx, ly, lz, 0.88).normalize());
  drawDie(out, ICON, ICON, { turn, skin, side: pose.side, x: pose.x, y: pose.y });
}

function stamp(out: Uint32Array, rows: string[], x: number, y: number) {
  rows.forEach((row, dy) => {
    for (let i = 0; i < row.length; i++) {
      const ink = INKS[row[i]];
      if (ink && x + i >= 0 && y + dy >= 0 && x + i < ICON && y + dy < ICON) out[(y + dy) * ICON + x + i] = pack(ink);
    }
  });
}

/** Fills a triangle, keeping to the icon's edges. */
function triangle(out: Uint32Array, x0: number, y0: number, x1: number, y1: number, x2: number, y2: number, color: number) {
  const minX = Math.max(0, Math.floor(Math.min(x0, x1, x2)));
  const maxX = Math.min(ICON - 1, Math.ceil(Math.max(x0, x1, x2)));
  const minY = Math.max(0, Math.floor(Math.min(y0, y1, y2)));
  const maxY = Math.min(ICON - 1, Math.ceil(Math.max(y0, y1, y2)));
  const side = (ax: number, ay: number, bx: number, by: number, px: number, py: number) =>
    (bx - ax) * (py - ay) - (by - ay) * (px - ax);
  for (let j = minY; j <= maxY; j++) {
    for (let i = minX; i <= maxX; i++) {
      const px = i + 0.5;
      const py = j + 0.5;
      const d1 = side(x0, y0, x1, y1, px, py);
      const d2 = side(x1, y1, x2, y2, px, py);
      const d3 = side(x2, y2, x0, y0, px, py);
      if (!((d1 < 0 || d2 < 0 || d3 < 0) && (d1 > 0 || d2 > 0 || d3 > 0))) out[j * ICON + i] = color;
    }
  }
}

/** Two red arcs swinging round the die, each ending in an arrowhead. */
function cycle(out: Uint32Array) {
  const cx = 9.5;
  const cy = 13.5;
  const r = 9.2;
  const rad = (deg: number) => (deg * Math.PI) / 180;
  const bands: [number, number][] = [
    [-145, -80],
    [95, 130],
  ];
  const red = pack(INKS.r);
  for (let j = 0; j < ICON; j++) {
    for (let i = 0; i < ICON; i++) {
      const dx = i + 0.5 - cx;
      const dy = j + 0.5 - cy;
      if (Math.abs(Math.hypot(dx, dy) - r) > 0.7) continue;
      const angle = (Math.atan2(dy, dx) * 180) / Math.PI;
      if (bands.some(([from, to]) => angle >= from && angle <= to)) out[j * ICON + i] = red;
    }
  }
  // Arrowheads at the end of each arc, pointing the way round.
  for (const end of [-80, 130]) {
    const a = rad(end);
    const px = cx + r * Math.cos(a);
    const py = cy + r * Math.sin(a);
    const tx = -Math.sin(a);
    const ty = Math.cos(a);
    const nx = Math.cos(a);
    const ny = Math.sin(a);
    triangle(out, px + 2.4 * tx, py + 2.4 * ty, px + 1.7 * nx, py + 1.7 * ny, px - 1.7 * nx, py - 1.7 * ny, red);
  }
}

/** What to draw, and with which material. */
interface Drawing {
  dice: { pose: Pose; skin: number; groundY?: number }[];
  accents: { rows: string[]; x: number; y: number }[];
}

function drawing(id: UpgradeId, plainest: number, next: number): Drawing {
  const P = STANDING;
  switch (id) {
    case "die":
      // One die arriving behind the one you have.
      return {
        dice: [
          { pose: { ...P, x: 7.5, y: 7.5, side: 7.5, face: 2 }, skin: plainest },
          { pose: P, skin: plainest },
        ],
        accents: [],
      };
    case "pips":
      return { dice: [{ pose: { ...P, face: 5 }, skin: plainest }], accents: [{ rows: PIP, x: 18, y: 1 }] };
    case "rake":
      return { dice: [{ pose: { ...P, face: 3 }, skin: plainest }], accents: [
          { rows: COIN_PEEK, x: 19, y: 1 },
          { rows: COIN, x: 17, y: 3 },
        ] };
    case "streak":
      // Speed lines streaming off the die's right edge.
      return {
        dice: [{ pose: { ...P, face: 5 }, skin: plainest }],
        accents: [
          { rows: ["rrrrr"], x: 18, y: 8 },
          { rows: ["rrr"], x: 19, y: 11 },
          { rows: ["rrrr"], x: 18, y: 14 },
        ],
      };
    case "lucky":
      return { dice: [{ pose: { ...P, face: 3 }, skin: plainest }], accents: [{ rows: CLOVER, x: 16, y: 1 }] };
    case "match":
      return {
        dice: [
          { pose: { ...P, face: 2, x: 7.2, y: 12.5, side: 7.5 }, skin: plainest },
          { pose: { ...P, face: 2, x: 16.8, y: 12.5, side: 7.5 }, skin: plainest },
        ],
        accents: [{ rows: SPARK, x: 11, y: 1 }],
      };
    case "material":
      return { dice: [{ pose: { ...P, face: 5 }, skin: next }], accents: [{ rows: CHEVRONS, x: 16, y: 1 }] };
    case "steady":
      return { dice: [{ pose: { ...P, face: 2 }, skin: plainest }], accents: [{ rows: HOURGLASS, x: 17, y: 1 }] };
    case "six":
      return { dice: [{ pose: { ...P, face: 6 }, skin: plainest }], accents: [{ rows: SIX, x: 16, y: 1 }] };
    case "auto":
      return { dice: [{ pose: { ...P, face: 4 }, skin: plainest }], accents: [] };
    case "impact":
      // Falling: the die is in the air, with its landing spot below.
      return {
        dice: [{ pose: { ...P, x: 10.5, y: 9.2, side: 10, lean: [0.36, 0, 0.3] }, skin: plainest, groundY: 18.8 }],
        accents: [],
      };
  }
}

export function paintIcon(id: UpgradeId, out: Uint32Array, look: { spin: number; plainest: number; next: number }, hidden: boolean) {
  out.fill(0);
  const { dice, accents } = drawing(id, look.plainest, look.next);
  for (const { pose, skin, groundY } of dice) die(out, pose, skin, groundY);
  if (id === "auto") cycle(out);
  if (id === "impact") {
    // Red slashes at the two bottom corners, where the die will land.
    const red = pack(INKS.r);
    for (const [x, y] of [[3, 20], [2, 21], [1, 22], [20, 20], [21, 21], [22, 22]]) out[y * ICON + x] = red;
  }
  for (const a of accents) stamp(out, a.rows, a.x, a.y);
  if (!hidden) return;
  // Only an outline of what's to come.
  for (let i = 0; i < out.length; i++) {
    if (out[i]) out[i] = BAYER[((i / ICON) & 3) * 4 + (i % ICON & 3)] < 0.5 ? DUSK : HAZE;
  }
}
