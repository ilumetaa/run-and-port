import { prefersCalm } from "./pixels";

interface Spot {
  x: number;
  y: number;
}

const FRAMES = 10;
const rand = (a: number, b: number) => a + Math.random() * (b - a);
const place = (x: number, y: number, scale = 1) => ({
  transform: `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) scale(${scale.toFixed(2)})`,
});

/**
 * Pips and scraps that cross the whole page. The browser animates each one on its own,
 * off the main thread, so they take nothing away from the dice.
 */
export class Flights {
  private layer: HTMLElement;
  private calm = prefersCalm();

  constructor(layer: HTMLElement) {
    this.layer = layer;
  }

  private send(className: string, color: string, frames: Keyframe[], timing: KeyframeAnimationOptions, done?: () => void) {
    const element = document.createElement("i");
    element.className = className;
    element.style.background = color;
    this.layer.append(element);
    const animation = element.animate(frames, { easing: "linear", fill: "both", ...timing });
    animation.onfinish = () => {
      element.remove();
      done?.();
    };
  }

  /** Send a pip from a die to the score in a loose arc. */
  pip(from: Spot, to: Spot, delay: number, arrive: () => void, color = "#cc2e32") {
    if (this.calm) return arrive();
    const bend = { x: from.x + rand(-90, 110), y: Math.min(from.y, to.y) - rand(20, 130) };
    const frames = Array.from({ length: FRAMES + 1 }, (_, i) => {
      const t = (i / FRAMES) ** 1.55;
      const a = (1 - t) ** 2;
      const b = 2 * (1 - t) * t;
      const c = t * t;
      return place(a * from.x + b * bend.x + c * to.x, a * from.y + b * bend.y + c * to.y, 1.25 - t * 0.35);
    });
    this.send("flight", color, frames, { duration: rand(430, 620), delay }, arrive);
  }

  /** Scraps flying off something that was just bought. */
  burst(at: Spot, colors: string[], count: number) {
    if (this.calm) return;
    for (let i = 0; i < count; i++) {
      const angle = rand(0, Math.PI * 2);
      const vx = Math.cos(angle) * rand(50, 210);
      const vy = Math.sin(angle) * rand(40, 150) - 130;
      const life = rand(0.4, 0.75);
      const frames = Array.from({ length: FRAMES + 1 }, (_, k) => {
        const t = (k / FRAMES) * life;
        return place(at.x + vx * t, at.y + vy * t + 430 * t * t, k === FRAMES ? 0 : 1 - (k / FRAMES) * 0.5);
      });
      this.send("scrap", colors[i % colors.length], frames, { duration: life * 1000 });
    }
  }
}
