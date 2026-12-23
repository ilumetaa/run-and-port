import { useEffect, useRef, useState, type CSSProperties, type Ref } from "react";
import { MAX_DICE } from "../dice/constants";
import type { Snapshot } from "../game/game";
import { autoDelay, price, UPGRADES, type UpgradeId } from "../game/rules";
import { formatPips } from "./format";
import { Rack } from "./rack";
import { keepFocus, RollButton } from "./RollButton";
import { Scoreboard, type ScoreHandle } from "./Scoreboard";
import { UpgradeIcon } from "./UpgradeIcon";
import { UpgradeRow } from "./UpgradeRow";

/** Start over, but only when asked twice. */
function StartOver({ onReset }: { onReset(): void }) {
  const [sure, setSure] = useState(false);
  useEffect(() => {
    if (!sure) return;
    const timer = window.setTimeout(() => setSure(false), 3500);
    return () => window.clearTimeout(timer);
  }, [sure]);
  return (
    <button
      type="button"
      className="text-button"
      data-sure={sure || undefined}
      onMouseDown={keepFocus}
      onClick={() => {
        if (sure) onReset();
        setSure(!sure);
      }}
    >
      {sure ? "Lose everything?" : "Start over"}
    </button>
  );
}

function Handling() {
  return (
    <section className="handling" aria-label="How to handle the dice">
      <p className="handling-mouse">
        Drag a die to throw it, click one to flip it, or click the table to toss them all there.
      </p>
      <p className="handling-touch">
        Drag a die to throw it, tap one to flip it, or tap the table to toss them all there.
      </p>
      <dl className="keys">
        <div>
          <dt>Space</dt>
          <dd>roll</dd>
        </div>
        <div>
          <dt>F</dt>
          <dd>flip</dd>
        </div>
        <div>
          <dt>Arrows</dt>
          <dd>walk a die</dd>
        </div>
      </dl>
    </section>
  );
}

interface Props {
  state: Snapshot;
  rolling: boolean;
  queued: boolean;
  onRoll(): void;
  onPress(): void;
  onBuy(id: UpgradeId, tag: DOMRect): boolean;
  /** The pointer is over a die in the rack. */
  onPoint(index: number): void;
  onToggleAuto(): void;
  onToggleSound(): void;
  onReset(): void;
  score: Ref<ScoreHandle>;
  rack: { current: Rack | null };
}

export function Panel(props: Props) {
  const { state, rolling, queued, onRoll, onPress, onBuy, onPoint, onToggleAuto, onToggleSound, onReset, score, rack } = props;
  const rackCanvas = useRef<HTMLCanvasElement>(null);
  const pointed = useRef(-1);
  /** What the die on the Roll button shows: the winning face of the last roll that had one. */
  const [face, setFace] = useState(1);
  if (state.last?.dice && state.last.face !== face) setFace(state.last.face);

  useEffect(() => {
    const r = new Rack(rackCanvas.current!);
    rack.current = r;
    return () => {
      r.dispose();
      rack.current = null;
    };
  }, [rack]);

  const point = (index: number) => {
    if (index !== pointed.current && index >= 0) onPoint(index);
    pointed.current = index;
  };

  const { dice, earned, bank } = state;
  const shown = UPGRADES.filter((u) => earned >= u.at);
  const hidden = UPGRADES.find((u) => earned < u.at);
  const delay = autoDelay(state);
  const count = dice.length === 1 ? "1 die" : `${dice.length} dice`;

  return (
    <aside className="panel" aria-label="Rolling and upgrades">
      <div className="console">
        <Scoreboard
          ref={score}
          bank={bank}
          earned={earned}
          last={state.last}
          history={state.history}
          muted={state.muted}
          onToggleSound={onToggleSound}
        />
        <div className="actions">
          <RollButton
            dice={dice.length}
            skin={Math.max(...dice)}
            face={face}
            rolling={rolling}
            queued={queued}
            countdown={!rolling && !queued && state.autoOn && Number.isFinite(delay) ? delay : null}
            round={state.last?.id ?? 0}
            onRoll={onRoll}
            onPress={onPress}
          />
          {state.levels.auto > 0 && (
            <button
              type="button"
              className="switch"
              aria-pressed={state.autoOn}
              aria-label={`Auto roll, ${delay} seconds after landing`}
              onMouseDown={keepFocus}
              onClick={onToggleAuto}
            >
              <span className="switch-cap">
                <span className="switch-lamp" />
                <span className="switch-name">Auto</span>
                <span className="switch-delay">{delay}s</span>
              </span>
            </button>
          )}
        </div>
        <div className="rack">
          <canvas
            ref={rackCanvas}
            role="img"
            aria-label={`${count}, with room for ${MAX_DICE}`}
            onPointerMove={(e) => point(rack.current?.at(e.clientX, e.clientY) ?? -1)}
            onPointerDown={(e) => point(rack.current?.at(e.clientX, e.clientY) ?? -1)}
            onPointerLeave={() => point(-1)}
          />
        </div>
      </div>

      <div className="list">
        <ul>
          {shown.map((u) => {
            const cost = price(u, state);
            return (
              <UpgradeRow
                key={u.id}
                id={u.id}
                name={u.name(state)}
                {...u.change(state)}
                level={u.id === "die" ? dice.length : u.level(state)}
                max={u.id === "die" ? MAX_DICE : u.max(state)}
                cost={cost}
                saved={cost === null ? 1 : Math.min(1, bank / cost)}
                dice={dice}
                onBuy={onBuy}
              />
            );
          })}
          {hidden && (
            <li key="hidden" className="row row-hidden">
              <UpgradeIcon id={hidden.id} plainest={0} next={1} hidden />
              <span className="row-text">
                <span className="row-name">Something new</span>
                <span className="row-change">after {hidden.at.toLocaleString("en-US")} pips in all</span>
                <span
                  className="ladder"
                  style={{ "--notch": "5px", "--notches": 20, "--level": Math.floor((earned / hidden.at) * 20) } as CSSProperties}
                >
                  <span />
                </span>
              </span>
            </li>
          )}
        </ul>

        <footer className="foot">
          {state.rolls > 0 && (
            <dl className="records">
              <div>
                <dt>Rolls</dt>
                <dd>{formatPips(state.rolls)}</dd>
              </div>
              <div>
                <dt>Best roll</dt>
                <dd>{formatPips(state.best)}</dd>
              </div>
              <div>
                <dt>Earned</dt>
                <dd>{formatPips(earned)}</dd>
              </div>
            </dl>
          )}
          <Handling />
          {earned > 0 && <StartOver onReset={onReset} />}
        </footer>
      </div>
    </aside>
  );
}
