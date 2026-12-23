import { hexToRgb } from "../dice/skins";

/** A colour as one number, laid out the way ImageData stores it. */
export function pack(hex: string): number {
  const [r, g, b] = hexToRgb(hex);
  return ((255 << 24) | (Math.round(b * 255) << 16) | (Math.round(g * 255) << 8) | Math.round(r * 255)) >>> 0;
}

/** 4×4 ordered dithering thresholds, the same pattern the table uses. */
export const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map((v) => (v + 0.5) / 16);

/** Rounds a fractional level up or down depending on the pixel. `width` is how wide the mixed zone is. */
export function dither(level: number, x: number, y: number, width = 0.76): number {
  const low = Math.floor(level);
  const t = Math.min(1, Math.max(0, (level - low - 0.5) / width + 0.5));
  return t * t * (3 - 2 * t) > BAYER[(y & 3) * 4 + (x & 3)] ? low + 1 : low;
}

/** Fits a canvas to `w`×`h` art pixels of `px` CSS pixels each, and hands back something to paint on. */
export function pixelCanvas(canvas: HTMLCanvasElement, w: number, h: number, px: number) {
  canvas.width = w;
  canvas.height = h;
  canvas.style.width = `${w * px}px`;
  canvas.style.height = `${h * px}px`;
  const context = canvas.getContext("2d")!;
  const image = context.createImageData(w, h);
  return { bits: new Uint32Array(image.data.buffer), show: () => context.putImageData(image, 0, 0) };
}

export type PixelCanvas = ReturnType<typeof pixelCanvas>;

/** Milliseconds between two repaints of a dithered surface. It doesn't look any better at a higher rate. */
export const REPAINT = 30;

/** Size of one art pixel in CSS pixels, as set by the table. */
export const artPixel = (element: Element) => parseFloat(getComputedStyle(element).getPropertyValue("--px")) || 3;

export const prefersCalm = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;
