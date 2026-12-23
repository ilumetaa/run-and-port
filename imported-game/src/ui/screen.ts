import type { Past } from "../game/game";
import { artPixel, dither, pack, pixelCanvas, prefersCalm, REPAINT, type PixelCanvas } from "./pixels";

const GLASS = ["#1d131f", "#2b1d2e", "#3a283d", "#4b364f"].map(pack);
const DOTS = pack("#6b5c70");
const PLAIN = pack("#8d7a93");
const NEWEST = pack("#fffbea");
/** Bar colours: ordinary, a match, a rare match. */
const MARKS = [PLAIN, pack("#e95349"), pack("#f4bf3c")];

/* In art pixels. */
const MARGIN = 5;
const CHART = 11;
const BAR = 3;

/** The scoreboard's glass: a dithered backdrop with a bar for each of the last rolls. */
export class Screen {
  private canvas: HTMLCanvasElement;
  private observer: ResizeObserver;
  private paper: PixelCanvas | null = null;
  private width = 0;
  private height = 0;
  private px = 3;
  private raf = 0;
  private last = 0;
  private calm = prefersCalm();

  private bars: { past: Past; height: number }[] = [];
  /** How far the bars still have to slide to make room for the newest. */
  private slide = 0;
  private glow = 0;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.observer = new ResizeObserver(() => this.fit());
    this.observer.observe(canvas.parentElement!);
    this.fit();
  }

  dispose() {
    this.observer.disconnect();
    cancelAnimationFrame(this.raf);
  }

  show(history: readonly Past[]) {
    const newest = this.bars[this.bars.length - 1]?.past;
    const known = newest ? history.lastIndexOf(newest) : -1;
    if (known < 0) {
      this.bars = history.map((past) => ({ past, height: 0 }));
      for (const bar of this.bars) bar.height = this.goal(bar.past);
      this.slide = 0;
    } else {
      for (const past of history.slice(known + 1)) {
        this.bars.push({ past, height: 0 });
        this.slide += BAR;
      }
      this.bars = this.bars.slice(-history.length);
    }
    this.wake();
  }

  /** Light up for a moment. */
  flash(strength: number) {
    this.glow = Math.min(1.6, this.glow + strength);
    this.wake();
  }

  private get visible() {
    return this.bars.slice(-Math.floor((this.width - MARGIN * 2 + 1) / BAR));
  }

  private goal(past: Past) {
    const most = Math.max(1, ...this.visible.map((bar) => bar.past.total));
    return Math.max(1, (past.total / most) * CHART);
  }

  private fit() {
    const box = this.canvas.parentElement!;
    const px = artPixel(box);
    const width = Math.floor(box.clientWidth / px);
    const height = Math.floor(box.clientHeight / px);
    if (width < 20 || height < 10 || (width === this.width && height === this.height && px === this.px)) return;
    this.px = px;
    this.width = width;
    this.height = height;
    this.paper = pixelCanvas(this.canvas, width, height, px);
    for (const bar of this.bars) bar.height = this.goal(bar.past);
    this.paint();
  }

  private wake() {
    if (this.raf) return;
    this.last = performance.now();
    this.raf = requestAnimationFrame(this.frame);
  }

  private frame = (now: number) => {
    if (now - this.last < REPAINT) {
      this.raf = requestAnimationFrame(this.frame);
      return;
    }
    const dt = Math.min(0.05, (now - this.last) / 1000);
    this.last = now;
    const ease = this.calm ? 1 : 1 - Math.exp(-13 * dt);
    this.slide -= this.slide * ease;
    this.glow *= Math.exp(-5 * dt);
    let moving = this.slide > 0.2 || this.glow > 0.02;
    const most = Math.max(1, ...this.visible.map((bar) => bar.past.total));
    for (const bar of this.visible) {
      const left = Math.max(1, (bar.past.total / most) * CHART) - bar.height;
      bar.height += left * ease;
      if (Math.abs(left) > 0.1) moving = true;
    }
    if (!moving) this.slide = this.glow = 0;
    this.paint();
    this.raf = moving ? requestAnimationFrame(this.frame) : 0;
  };

  private paint() {
    if (!this.paper) return;
    const { width, height } = this;
    const { bits } = this.paper;
    for (let y = 0, i = 0; y < height; y++) {
      const ey = Math.min(y, height - 1 - y);
      for (let x = 0; x < width; x++, i++) {
        const ex = Math.min(x, width - 1 - x);
        if (ex * ey === 0 && ex + ey < 2) {
          bits[i] = 0;
          continue;
        }
        // Brightest behind the number, sunk in shadow along the top.
        const k = Math.max(0, 1 - ((x - 26) / 62) ** 2 - ((y - 10) / 17) ** 2);
        const level = 1.1 + k * (0.55 + this.glow * 0.9) - Math.max(0, 1 - y / 4) * 1.1;
        bits[i] = GLASS[Math.max(0, Math.min(3, dither(level, x, y)))];
      }
    }

    const floor = height - MARGIN;
    const bars = this.visible;
    if (bars.length) for (let x = MARGIN; x < width - MARGIN; x += 2) bits[floor * width + x] = DOTS;
    bars.forEach((bar, i) => {
      const age = bars.length - 1 - i;
      const left = width - MARGIN - 2 - age * BAR + Math.round(this.slide);
      const top = Math.round(bar.height);
      const { mark } = bar.past;
      const color = age === 0 && mark === 0 ? NEWEST : MARKS[mark];
      for (let y = 1; y <= top; y++) {
        for (let x = 0; x < 2; x++) {
          const column = left + x;
          if (column < MARGIN || column >= width - MARGIN) continue;
          // Older bars thin out towards the bottom.
          if (age && y < top * 0.6 && (column + y) & 1) continue;
          bits[(floor - y) * width + column] = color;
        }
      }
    });
    this.paper.show();
  }
}
