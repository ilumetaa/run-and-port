import { memo, useEffect, useRef, type CSSProperties } from "react";
import { SKINS } from "../dice/skins";
import type { UpgradeId } from "../game/rules";
import { formatPips } from "./format";
import { Glyph } from "./Glyph";
import { prefersCalm } from "./pixels";
import { keepFocus } from "./RollButton";
import { UpgradeIcon, type IconHandle } from "./UpgradeIcon";

interface Props {
  id: UpgradeId;
  name: string;
  before?: string;
  now: string | null;
  next: string | null;
  after?: string;
  level: number;
  max: number;
  /** Null once there's nothing left to buy. */
  cost: number | null;
  /** How much of the price is in the bank, 0 to 1. */
  saved: number;
  dice: readonly number[];
  /** Returns whether the purchase went through. */
  onBuy(id: UpgradeId, tag: DOMRect): boolean;
}

/** One notch per level, or one per die in the colour of its material. */
function Meter({ id, level, max, dice }: Pick<Props, "id" | "level" | "max" | "dice">) {
  if (id === "material") {
    return (
      <span className="meter" style={{ "--notch": "6px" } as CSSProperties}>
        {[...dice].sort((a, b) => b - a).map((skin, i) => (
          <span key={i} style={{ background: SKINS[skin].icon[0], borderColor: SKINS[skin].outline }} />
        ))}
      </span>
    );
  }
  const notch = max > 20 ? 4 : max > 10 ? 5 : 10;
  return (
    <span className="ladder" style={{ "--notch": `${notch}px`, "--notches": max, "--level": level } as CSSProperties}>
      <span />
    </span>
  );
}

export const UpgradeRow = memo(function UpgradeRow(props: Props) {
  const { id, name, before, now, next, after, level, max, cost, saved, dice, onBuy } = props;
  const icon = useRef<IconHandle>(null);
  const tag = useRef<HTMLSpanElement>(null);
  const state = cost === null ? "done" : saved >= 1 ? "ready" : "saving";
  const plainest = Math.min(...dice);

  // New on the list: take a bow.
  useEffect(() => icon.current?.spin(), []);

  const buy = () => {
    if (cost === null || !tag.current) return;
    if (onBuy(id, tag.current.getBoundingClientRect())) {
      icon.current?.spin();
    } else if (!prefersCalm()) {
      tag.current.animate(
        [0, -5, 4, -3, 2, 0].map((x) => ({ transform: `translateX(${x}px)` })),
        { duration: 300, easing: "ease-in-out" },
      );
    }
  };

  const effect = [before, now && next ? `${next}, up from ${now}` : (next ?? now), after].filter(Boolean).join(" ");
  const price = cost === null ? "Nothing left to buy" : `Costs ${cost.toLocaleString("en-US")} pips`;

  return (
    <li className="row">
      <button
        type="button"
        className="row-button"
        aria-disabled={state !== "ready"}
        aria-label={`${name}, level ${level} of ${max}. ${effect}. ${price}.`}
        onMouseDown={keepFocus}
        onPointerEnter={(e) => e.pointerType === "mouse" && icon.current?.spin()}
        onKeyDown={(e) => {
          if (e.repeat) e.preventDefault();
        }}
        onClick={buy}
      >
        <UpgradeIcon ref={icon} id={id} plainest={plainest} next={Math.min(plainest + 1, SKINS.length - 1)} />
        <span className="row-text">
          <span className="row-name">{name}</span>
          <span className="row-change">
            {before && `${before} `}
            {now && <span className={next ? "was" : "will"}>{now}</span>}
            {now && next && <Glyph id="arrow" pixel={1.3333} />}
            {next && <span className="will">{next}</span>}
            {after && ` ${after}`}
          </span>
          <Meter id={id} level={level} max={max} dice={dice} />
        </span>
        <span ref={tag} className="tag" data-state={state} style={{ "--saved": saved } as CSSProperties}>
          <span>{cost === null ? "Max" : formatPips(cost, 9_999)}</span>
        </span>
      </button>
    </li>
  );
});
