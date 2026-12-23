import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Engine } from "./dice/engine";
import { SKINS } from "./dice/skins";
import { Game } from "./game/game";
import { autoDelay, dieWorth, luckyChance, type UpgradeId } from "./game/rules";
import { Flights } from "./ui/flights";
import { Panel } from "./ui/Panel";
import type { Rack } from "./ui/rack";
import type { ScoreHandle } from "./ui/Scoreboard";

export default function App() {
  const [game] = useState(() => new Game());
  const state = useSyncExternalStore(game.subscribe, game.get);
  const stage = useRef<HTMLDivElement>(null);
  const sky = useRef<HTMLDivElement>(null);
  const engine = useRef<Engine | null>(null);
  const flights = useRef<Flights | null>(null);
  const score = useRef<ScoreHandle>(null);
  const rack = useRef<Rack | null>(null);
  const [rolling, setRolling] = useState(false);
  /** Roll was pressed while the dice were busy, so they'll go again. */
  const [queued, setQueued] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let e: Engine;
    let { dice } = game.get();
    const f = new Flights(sky.current!);
    flights.current = f;
    try {
      e = new Engine(
        stage.current!,
        {
          onLayout: (px) => document.documentElement.style.setProperty("--px", `${px}px`),
          onStart: () => {
            setRolling(true);
            setQueued(false);
            rack.current?.clear();
          },
          onSettle: (results, flags) => {
            setRolling(false);
            return game.settle(results, flags);
          },
          onHit: game.hit,
          onLucky: (index, value) => {
            const s = game.get();
            return { chance: luckyChance(s), bonus: dieWorth(s, index, 6) - dieWorth(s, index, value) };
          },
          onCount: ({ index, matched, pips }) => {
            if (matched) rack.current?.mark(index);
            const target = score.current?.target();
            if (target) pips.forEach((pip, i) => f.pip(pip, target, i * 28, () => score.current?.bump()));
          },
          onTally: ({ tier, points }) => {
            const target = score.current?.target();
            // Gold pips leave each die, more of them the bigger the roll.
            if (target) {
              points.slice(0, 12).forEach((pt, i) => {
                for (let k = 0; k <= tier; k++) {
                  f.pip(pt, target, i * 24 + k * 90, () => score.current?.bump(), "#f4bf3c");
                }
              });
            }
            score.current?.tally(tier);
          },
          onFrame: (d) => rack.current?.draw(d),
        },
        dice,
      );
    } catch (error) {
      console.error(error);
      setFailed(true);
      return;
    }
    engine.current = e;
    const sync = () => {
      const s = game.get();
      e.sfx.muted = s.muted;
      e.setSteady(s.levels.steady);
      if (s.dice === dice) return;
      dice = s.dice;
      e.setDice(dice);
    };
    sync();
    const unsubscribe = game.subscribe(sync);
    return () => {
      unsubscribe();
      e.dispose();
      engine.current = null;
    };
  }, [game]);

  const roll = useCallback(() => {
    if (engine.current) setQueued(!engine.current.roll());
  }, []);

  /** Only a click or key press may start audio, so the automatic path goes through `roll`. */
  const rollByHand = useCallback(() => {
    engine.current?.sfx.unlock();
    roll();
  }, [roll]);

  const delay = state.autoOn ? autoDelay(state) : Infinity;
  useEffect(() => {
    if (rolling || !Number.isFinite(delay)) return;
    const timer = window.setTimeout(roll, delay * 1000);
    return () => window.clearTimeout(timer);
  }, [rolling, delay, roll]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.key !== " " && e.key !== "Enter") || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.target instanceof HTMLElement && e.target.closest("button")) return;
      e.preventDefault();
      // One press, one roll: holding the key down isn't a substitute for Auto roll.
      if (!e.repeat) rollByHand();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [rollByHand]);

  const press = useCallback(() => {
    engine.current?.sfx.unlock();
    engine.current?.sfx.press();
  }, []);

  const buy = useCallback(
    (id: UpgradeId, tag: DOMRect) => {
      const sfx = engine.current?.sfx;
      sfx?.unlock();
      if (!game.buy(id)) {
        sfx?.deny();
        return false;
      }
      sfx?.buy();
      const colors = ["#cc2e32", "#f3e7c3", "#dd9a22"];
      if (id === "material") {
        sfx?.polish();
        colors.push(...SKINS[Math.max(...game.get().dice)].spark.colors);
      }
      flights.current?.burst({ x: tag.left + tag.width / 2, y: tag.top + tag.height / 2 }, colors, 16);
      return true;
    },
    [game],
  );

  const point = useCallback((index: number) => engine.current?.point(index), []);

  const reset = useCallback(() => {
    game.reset();
    engine.current?.reset(game.get().dice);
    setRolling(false);
    setQueued(false);
  }, [game]);

  return (
    <main className="game">
      <div ref={stage} className="stage">
        {failed && <p className="failed">The table needs WebGL, and this browser couldn&rsquo;t start it.</p>}
      </div>
      <Panel
        state={state}
        rolling={rolling}
        queued={queued}
        onRoll={rollByHand}
        onPress={press}
        onBuy={buy}
        onPoint={point}
        onToggleAuto={game.toggleAuto}
        onToggleSound={game.toggleSound}
        onReset={reset}
        score={score}
        rack={rack}
      />
      <div ref={sky} className="sky" aria-hidden="true" />
    </main>
  );
}
