import { MAX_DICE } from "../dice/constants";
import type { Payout, Result } from "../dice/engine";
import { SKINS } from "../dice/skins";
import { hitWorth, NEW_GAME, price, rakeWorth, streakMultiplier, tally, UPGRADES, type GameState, type UpgradeId } from "./rules";

export interface LastRoll {
  /** Counts up with every roll. */
  id: number;
  total: number;
  /** How many dice counted. Zero when nothing tumbled. */
  dice: number;
  /** The flat cut of the roll, and any hot streak that multiplied it. */
  rake: number;
  streak: number;
  /** The most common face, how many showed it, and what that multiplied the roll by. */
  face: number;
  size: number;
  multiplier: number;
  rare: boolean;
}

/** A roll in the history. `mark` is 0 for an ordinary one, 1 for a match, 2 for a rare match. */
export interface Past {
  total: number;
  mark: number;
}

export interface Snapshot extends GameState {
  autoOn: boolean;
  muted: boolean;
  last: LastRoll | null;
  /** Rolls that counted, the best of them, and the most recent ones, oldest first. */
  rolls: number;
  best: number;
  history: Past[];
}

const KEY = "pixel-dice";
const REMEMBERED = 48;

const fresh = (): Snapshot => ({
  ...NEW_GAME,
  autoOn: true,
  muted: false,
  last: null,
  rolls: 0,
  best: 0,
  history: [],
});

const whole = (v: unknown, max: number) =>
  typeof v === "number" && Number.isFinite(v) ? Math.max(0, Math.min(max, Math.floor(v))) : 0;

/** Reads the saved game, trusting nothing in it. Storage can also be blocked entirely. */
function load(): Snapshot {
  const state = fresh();
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? "null") as Partial<Snapshot> | null;
    if (!saved || typeof saved !== "object") return state;
    if (Array.isArray(saved.dice) && saved.dice.length) {
      state.dice = saved.dice.slice(0, MAX_DICE).map((m) => whole(m, SKINS.length - 1));
    }
    state.bank = whole(saved.bank, Number.MAX_SAFE_INTEGER);
    state.earned = Math.max(state.bank, whole(saved.earned, Number.MAX_SAFE_INTEGER));
    state.rolls = whole(saved.rolls, Number.MAX_SAFE_INTEGER);
    state.best = whole(saved.best, Number.MAX_SAFE_INTEGER);
    if (Array.isArray(saved.history)) {
      state.history = saved.history
        .slice(-REMEMBERED)
        .map((r) => ({ total: whole(r?.total, Number.MAX_SAFE_INTEGER), mark: whole(r?.mark, 2) }));
    }
    state.autoOn = saved.autoOn !== false;
    state.muted = saved.muted === true;
    const levels = { ...state.levels };
    for (const key of Object.keys(levels) as (keyof typeof levels)[]) {
      levels[key] = whole(saved.levels?.[key], UPGRADES.find((u) => u.id === key)!.max(state));
    }
    state.levels = levels;
  } catch {
    /* start fresh */
  }
  return state;
}

/** Holds the game and tells React when it changes. */
export class Game {
  private state = load();
  private listeners = new Set<() => void>();
  /** Pips from hard hits during the current roll. Banked once it settles. */
  private hits = 0;

  get = () => this.state;

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  private set(patch: Partial<Snapshot>) {
    this.state = { ...this.state, ...patch };
    for (const listener of this.listeners) listener();
    try {
      const { last: _, ...lasting } = this.state;
      localStorage.setItem(KEY, JSON.stringify(lasting));
    } catch {
      /* storage is full or blocked: keep playing without saving */
    }
  }

  hit = (index: number): number => {
    const earned = hitWorth(this.state, index);
    this.hits += earned;
    return earned;
  };

  settle = (results: Result[], flags: { hot?: boolean } = {}): Payout => {
    const t = tally(this.state, results);
    const rake = rakeWorth(this.state);
    const streak = streakMultiplier(this.state, !!flags.hot && results.length > 0);
    const total = Math.round((t.total + this.hits + rake) * streak);
    this.hits = 0;
    const { last, bank, earned, rolls, best, history } = this.state;
    const mark = t.rare ? 2 : t.multiplier > 1 ? 1 : 0;
    this.set({
      bank: bank + total,
      earned: earned + total,
      last: {
        id: (last?.id ?? 0) + 1,
        total,
        dice: results.length,
        rake,
        streak,
        face: t.face,
        size: t.size,
        multiplier: t.multiplier,
        rare: t.rare,
      },
      ...(total > 0 && {
        rolls: rolls + 1,
        best: Math.max(best, total),
        history: [...history, { total, mark }].slice(-REMEMBERED),
      }),
    });
    // The total that was actually banked, rake and streak included.
    return { ...t, total };
  };

  buy = (id: UpgradeId): boolean => {
    const upgrade = UPGRADES.find((u) => u.id === id)!;
    const cost = price(upgrade, this.state);
    if (cost === null || cost > this.state.bank) return false;
    this.set({ ...upgrade.buy(this.state), bank: this.state.bank - cost });
    return true;
  };

  toggleAuto = () => this.set({ autoOn: !this.state.autoOn });

  toggleSound = () => this.set({ muted: !this.state.muted });

  reset = () => {
    this.hits = 0;
    this.set({ ...fresh(), muted: this.state.muted });
  };
}
