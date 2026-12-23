import { MAX_DICE } from "../dice/constants";
import type { DieView } from "../dice/engine";
import { SKINS } from "../dice/skins";
import { PIPS } from "../dice/textures";
import { artPixel, pack, pixelCanvas, type PixelCanvas } from "./pixels";

/* In art pixels. */
const CELL = 9;
/** Room above each row for the dice to hop into. */
const HEAD = 3;
const ROW = HEAD + CELL + 2;

const RED = pack("#cc2e32");
const SLOT = pack("#c1bad0");

/** Every material showing every face, as little front views. */
const SPRITES = SKINS.map((skin) => {
  const outline = pack(skin.outline);
  const [face, shade, pip] = skin.icon.map(pack);
  // One step up from the face. Any brighter and it would drown out the pips.
  const [body] = skin.ramps;
  const light = pack(body[Math.min(body.indexOf(skin.icon[0]) + 1 || 6, body.length - 1)]);
  const accent = pack(skin.ramps[2][Math.min(4, skin.ramps[2].length - 1)]);
  return [1, 2, 3, 4, 5, 6].map((value) => {
    const out = new Uint32Array(CELL * CELL);
    for (let y = 0; y < CELL; y++) {
      for (let x = 0; x < CELL; x++) {
        const ex = Math.min(x, CELL - 1 - x);
        const ey = Math.min(y, CELL - 1 - y);
        if (ex + ey === 0) continue;
        out[y * CELL + x] = ex && ey ? (y === 1 ? light : y === CELL - 2 ? shade : face) : outline;
      }
    }
    for (const [px, py] of PIPS[value]) {
      const at = (8 - py / 4) * CELL + px / 4;
      if (value > 1) out[at] = pip;
      // The one is bigger, as on the real thing.
      else for (const d of [0, 1, -1, CELL, -CELL]) out[at + d] = skin.levels > 2 ? accent : pip;
    }
    return out;
  });
});

/** A live miniature of every die on the table, with a slot for each one still to come. */
export class Rack {
  private canvas: HTMLCanvasElement;
  private observer: ResizeObserver;
  private paper: PixelCanvas | null = null;
  private width = 0;
  private columns = 10;
  private pitch = CELL;
  private px = 3;
  private dice: readonly DieView[] = [];
  /** When each die was found to match, or 0. */
  private marked = new Float64Array(MAX_DICE);
  /** What was drawn last time, to skip frames in which nothing changed, and when that was. */
  private drawn = "";
  private drawnAt = 0;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.observer = new ResizeObserver(() => this.fit());
    this.observer.observe(canvas.parentElement!);
    this.fit();
  }

  dispose() {
    this.observer.disconnect();
  }

  private fit() {
    const px = artPixel(this.canvas);
    const width = Math.floor(this.canvas.parentElement!.clientWidth / px);
    if (width < CELL * 10 || (width === this.width && px === this.px)) return;
    this.px = px;
    this.width = width;
    this.columns = width >= CELL * MAX_DICE ? MAX_DICE : MAX_DICE / 2;
    this.pitch = Math.floor((width - CELL) / (this.columns - 1));
    this.paper = pixelCanvas(this.canvas, width, (ROW * MAX_DICE) / this.columns, px);
    this.drawn = "";
    this.draw(this.dice);
  }

  /** Index of the die at a position on the page, or -1. */
  at(clientX: number, clientY: number): number {
    const box = this.canvas.getBoundingClientRect();
    const column = Math.floor((clientX - box.left) / this.px / this.pitch);
    const row = Math.floor((clientY - box.top) / this.px / ROW);
    const index = row * this.columns + column;
    return column >= 0 && column < this.columns && index >= 0 && index < this.dice.length ? index : -1;
  }

  mark(index: number) {
    this.marked[index] = performance.now();
  }

  clear() {
    this.marked.fill(0);
  }

  draw(dice: readonly DieView[]) {
    this.dice = dice;
    if (!this.paper) return;
    const now = performance.now();
    // Tumbling dice flicker through their faces. That reads better at a lower rate, and costs less.
    if (now - this.drawnAt < 48 && dice.some((die) => !die.asleep)) return;
    const hop = (die: DieView) => Math.max(0, Math.min(HEAD, Math.round(die.height * 1.3)));
    const underline = (i: number) => (this.marked[i] ? Math.min(CELL - 2, Math.floor((now - this.marked[i]) / 22)) : 0);
    let key = "";
    for (let i = 0; i < dice.length; i++) key += `${dice[i].skin}${dice[i].value}${hop(dice[i])}${underline(i)} `;
    if (key === this.drawn) return;
    this.drawn = key;
    this.drawnAt = now;

    const { bits } = this.paper;
    bits.fill(0);
    for (let i = 0; i < MAX_DICE; i++) {
      const left = (i % this.columns) * this.pitch;
      const top = Math.floor(i / this.columns) * ROW + HEAD;
      const die = dice[i];
      if (!die) {
        for (let y = 0; y < CELL; y++) {
          for (let x = 0; x < CELL; x++) {
            const border = x % (CELL - 1) === 0 || y % (CELL - 1) === 0;
            if (border && (x + y) % 2 === 1) bits[(top + y) * this.width + left + x] = SLOT;
          }
        }
        continue;
      }
      const sprite = SPRITES[die.skin][die.value - 1];
      for (let y = 0; y < CELL; y++) {
        for (let x = 0; x < CELL; x++) {
          const color = sprite[y * CELL + x];
          if (color) bits[(top + y - hop(die)) * this.width + left + x] = color;
        }
      }
      const length = underline(i);
      const start = left + Math.floor((CELL - length) / 2);
      for (let x = 0; x < length; x++) bits[(top + CELL + 1) * this.width + start + x] = RED;
    }
    this.paper.show();
  }
}
