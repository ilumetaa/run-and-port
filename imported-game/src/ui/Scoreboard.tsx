import { useEffect, useImperativeHandle, useRef, useState, type Ref } from "react";
import type { LastRoll, Past } from "../game/game";
import { formatPips } from "./format";
import { Glyph } from "./Glyph";
import { prefersCalm } from "./pixels";
import { keepFocus } from "./RollButton";
import { Screen } from "./screen";

export interface ScoreHandle {
  /** Where on the page pips should fly to. */
  target(): { x: number; y: number };
  /** The roll has been banked. The bigger the tier, the bigger the show. */
  tally(tier: number): void;
  /** One has arrived. */
  bump(): void;
}

const show = (n: number) => formatPips(n, 999_999);

const COUNT = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
const count = (n: number) => COUNT[n] ?? String(n);
const FACE = ["", "one", "two", "three", "four", "five", "six"];
const FACES = ["", "ones", "twos", "threes", "fours", "fives", "sixes"];

function Message({ last, earned }: { last: LastRoll | null; earned: number }) {
  if (!last) {
    return earned ? (
      <>Welcome back. It&rsquo;s all still here.</>
    ) : (
      <>Roll the die, or grab it and throw. Every dot that lands face up is a pip to spend.</>
    );
  }
  if (!last.total) return <>No tumble, no pips. Give it a proper throw.</>;
  const gain = <strong>+{formatPips(last.total)}</strong>;
  const hot = last.streak > 1 ? <> · <strong>×{last.streak} hot</strong></> : null;
  if (!last.dice) return <>{gain} from the table rake{hot}</>;
  if (last.multiplier > 1) {
    return (
      <>
        {gain} with {count(last.size)} {FACES[last.face]}, paying ×{last.multiplier}
        {hot}
      </>
    );
  }
  if (last.dice === 1) return <>{gain} for a {FACE[last.face]}{hot}</>;
  return <>{gain} from {count(last.dice)} dice{hot}</>;
}

/** Counts up to the new total. Writes to the page directly, so React stays out of the animation. */
function useCounter(value: number) {
  const element = useRef<HTMLSpanElement>(null);
  const shown = useRef(value);
  // React never touches this text again after the first render.
  const [initial] = useState(() => show(value));

  useEffect(() => {
    const from = shown.current;
    if (from === value) return;
    const gaining = value > from;
    const calm = prefersCalm();
    const duration = calm ? 1 : gaining ? 650 : 220;
    // Give the first pips time to get here.
    const start = performance.now() + (gaining && !calm ? 380 : 0);
    let frame = 0;
    const tick = (now: number) => {
      const t = Math.min(1, Math.max(0, (now - start) / duration));
      shown.current = Math.round(from + (value - from) * (1 - (1 - t) ** 2));
      if (element.current) element.current.textContent = show(shown.current);
      if (t < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [value]);

  return { element, initial };
}

interface Props {
  bank: number;
  earned: number;
  last: LastRoll | null;
  history: readonly Past[];
  muted: boolean;
  onToggleSound(): void;
  ref: Ref<ScoreHandle>;
}

export function Scoreboard({ bank, earned, last, history, muted, onToggleSound, ref }: Props) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const screen = useRef<Screen | null>(null);
  const { element, initial } = useCounter(bank);

  useEffect(() => {
    const s = new Screen(canvas.current!);
    screen.current = s;
    return () => s.dispose();
  }, []);
  useEffect(() => screen.current?.show(history), [history]);
  useEffect(() => {
    if (last?.rare) screen.current?.flash(1.6);
  }, [last]);

  useImperativeHandle(ref, () => ({
    target() {
      const box = element.current!.getBoundingClientRect();
      return { x: box.left + Math.min(box.width / 2, 60), y: box.top + box.height / 2 };
    },
    tally(tier) {
      screen.current?.flash(0.6 + tier * 0.4);
      element.current?.animate(
        [
          { transform: "scale(1)", color: "#fffbea" },
          { transform: `scale(${1.08 + tier * 0.04})`, color: "#ffdd6b", offset: 0.3 },
          { transform: "scale(1)", color: "#fffbea" },
        ],
        { duration: 480 + tier * 120, easing: "ease-out" },
      );
    },
    bump() {
      screen.current?.flash(0.3);
      element.current?.animate(
        [{ transform: "none" }, { transform: "translateY(-4px)", easing: "ease-in" }, { transform: "none" }],
        { duration: 170, easing: "ease-out" },
      );
    },
  }));

  return (
    <section className="score" aria-label="Score">
      <canvas ref={canvas} className="score-glass" aria-hidden="true" />
      <p className="score-line">
        <span ref={element} className="score-number">
          {initial}
        </span>{" "}
        <span className="score-unit">pips</span>
      </p>
      <p className="score-message" data-rare={last?.rare || undefined} role="status">
        <Message last={last} earned={earned} />
      </p>
      <button
        type="button"
        className="score-sound"
        aria-label="Sound"
        aria-pressed={!muted}
        title={muted ? "Turn sound on" : "Turn sound off"}
        onMouseDown={keepFocus}
        onClick={onToggleSound}
      >
        <Glyph id={muted ? "quiet" : "loud"} pixel={2} />
      </button>
    </section>
  );
}
