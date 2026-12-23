import { memo, useEffect, useImperativeHandle, useRef, type Ref } from "react";
import type { UpgradeId } from "../game/rules";
import { ICON, paintIcon } from "./icons";
import { pixelCanvas, prefersCalm, type PixelCanvas } from "./pixels";

const TURN = 700;

export interface IconHandle {
  /** One quick turn, for being pointed at or bought. */
  spin(): void;
}

interface Props {
  id: UpgradeId;
  plainest: number;
  next: number;
  /** Shows only its outline. */
  hidden?: boolean;
  ref?: Ref<IconHandle>;
}

export const UpgradeIcon = memo(function UpgradeIcon({ id, plainest, next, hidden = false, ref }: Props) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const paper = useRef<PixelCanvas | null>(null);
  const frame = useRef(0);

  const paint = (spin: number) => {
    if (!paper.current) return;
    paintIcon(id, paper.current.bits, { spin, plainest, next }, hidden);
    paper.current.show();
  };

  useEffect(() => {
    paper.current ??= pixelCanvas(canvas.current!, ICON, ICON, 2);
    paint(0);
    return () => {
      cancelAnimationFrame(frame.current);
      frame.current = 0;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, plainest, next, hidden]);

  useImperativeHandle(ref, () => ({
    spin() {
      if (frame.current || prefersCalm()) return;
      const start = performance.now();
      const turn = (now: number) => {
        const t = Math.min(1, Math.max(0, (now - start) / TURN));
        paint(t === 1 ? 0 : 1 - (1 - t) ** 3);
        frame.current = t < 1 ? requestAnimationFrame(turn) : 0;
      };
      frame.current = requestAnimationFrame(turn);
    },
  }));

  return <canvas ref={canvas} className="icon" aria-hidden="true" />;
});
