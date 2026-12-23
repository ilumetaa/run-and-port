import { useEffect, useRef, type MouseEvent } from "react";
import { RollMotion } from "./rollMotion";

/**
 * Clicking with a mouse shouldn't move the keyboard's focus, so Space keeps rolling the dice.
 * Embedded in another page, it does need to end up in this one, though.
 */
export function keepFocus(e: MouseEvent) {
  e.preventDefault();
  window.focus();
}

interface Props {
  dice: number;
  /** Material of the die on the button, and the face it shows once it has landed. */
  skin: number;
  face: number;
  rolling: boolean;
  /** Pressed again during a roll: another one follows. */
  queued: boolean;
  /** Seconds until the next automatic roll, or null. `round` tells one countdown from the next. */
  countdown: number | null;
  round: number;
  onRoll(): void;
  onPress(): void;
}

export function RollButton({ dice, skin, face, rolling, queued, countdown, round, onRoll, onPress }: Props) {
  const button = useRef<HTMLButtonElement>(null);
  const base = useRef<HTMLCanvasElement>(null);
  const cap = useRef<HTMLSpanElement>(null);
  const surface = useRef<HTMLCanvasElement>(null);
  const die = useRef<HTMLCanvasElement>(null);
  const word = useRef<HTMLSpanElement>(null);
  const motion = useRef<RollMotion | null>(null);

  useEffect(() => {
    const m = new RollMotion({
      button: button.current!,
      base: base.current!,
      cap: cap.current!,
      surface: surface.current!,
      die: die.current!,
      word: word.current!,
    });
    motion.current = m;
    return () => m.dispose();
  }, []);

  useEffect(() => motion.current?.dress(skin), [skin]);
  useEffect(() => {
    if (rolling) motion.current?.launch();
    else motion.current?.settle(face);
  }, [rolling, face]);
  useEffect(() => {
    if (queued) motion.current?.tap();
  }, [queued]);
  useEffect(() => motion.current?.countdown(countdown), [countdown, round]);

  const count = dice === 1 ? "1 die" : `${dice} dice`;
  const caption = queued ? "Again next" : rolling ? "Rolling" : count;

  return (
    <button
      ref={button}
      type="button"
      className="roll"
      aria-label={queued ? "Roll, again after this one" : `Roll ${count}`}
      onMouseDown={keepFocus}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        motion.current?.press(e.clientX, e.clientY);
        onPress();
      }}
      onPointerMove={(e) => {
        if (e.pointerType === "mouse") motion.current?.aim(e.clientX, e.clientY);
      }}
      onPointerUp={(e) => (e.pointerType === "mouse" ? motion.current?.release() : motion.current?.leave())}
      onPointerCancel={() => motion.current?.leave()}
      onPointerLeave={() => motion.current?.leave()}
      onKeyDown={(e) => {
        // Holding a key down is not the same as pressing it again and again.
        if (e.repeat) e.preventDefault();
      }}
      onClick={(e) => {
        if (e.detail === 0) motion.current?.tap();
        onRoll();
      }}
    >
      <canvas ref={base} className="roll-base" />
      <span ref={cap} className="roll-cap">
        <canvas ref={surface} className="roll-surface" />
        <span className="roll-text">
          <span ref={word} className="roll-word">
            <span>R</span>
            <span>o</span>
            <span>l</span>
            <span>l</span>
          </span>
          <span key={caption} className="roll-caption">
            {caption}
          </span>
        </span>
        <span className="roll-key">Space</span>
        <canvas ref={die} className="roll-die" />
      </span>
    </button>
  );
}
