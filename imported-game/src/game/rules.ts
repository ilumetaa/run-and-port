import { MAX_DICE } from "../dice/constants";
import type { Payout, Result } from "../dice/engine";
import { SKINS } from "../dice/skins";

export type UpgradeId =
  | "die" | "pips" | "rake" | "streak" | "lucky" | "match" | "material" | "steady" | "six" | "auto" | "impact";

export interface GameState {
  /** Pips to spend. */
  bank: number;
  /** Pips earned in total. Decides which upgrades have shown up. */
  earned: number;
  /** Material of each die, as an index into SKINS. */
  dice: number[];
  levels: { pips: number; rake: number; streak: number; lucky: number; steady: number; match: number; six: number; impact: number; auto: number };
}

export const NEW_GAME: GameState = {
  bank: 0,
  earned: 0,
  dice: [0],
  levels: { pips: 0, rake: 0, streak: 0, lucky: 0, steady: 0, match: 0, six: 0, impact: 0, auto: 0 },
};

/** Seconds between the dice landing and the next automatic roll, by level. */
const AUTO_DELAY = [Infinity, 6, 4.5, 3.4, 2.5, 1.8, 1.2, 0.8];
const TOP = SKINS.length - 1;

export const autoDelay = (s: GameState) => AUTO_DELAY[s.levels.auto];

/** Multiplier for `size` dice showing the same face. */
export const matchMultiplier = (level: number, size: number) => (size < 2 ? 1 : 1 + (size - 1) * 0.25 * level);

/** Pips from one die showing `value`, before any match. */
export function dieWorth(s: GameState, die: number, value: number) {
  const sixes = value === 6 ? 1 + s.levels.six : 1;
  return (value + s.levels.pips * 2) * sixes * SKINS[s.dice[die]].worth;
}

/** A flat cut of every roll. */
export const rakeWorth = (s: GameState) => s.levels.rake * 5;

/** Rolling again straight away keeps a streak going. */
export const streakMultiplier = (s: GameState, hot: boolean) => (hot && s.levels.streak ? 1 + s.levels.streak * 0.1 : 1);

/** Chance per die that it flips itself onto a six after landing. */
export const luckyChance = (s: GameState) => s.levels.lucky * 0.07;

/** Pips from one hard hit. */
export const hitWorth = (s: GameState, die: number) => s.levels.impact * SKINS[s.dice[die]].worth;

/** Below this, a match is rare enough to celebrate. */
const RARE = 0.05;

/** Odds of rolling `size` or more of any one face with `n` dice. Slightly generous for small matches. */
export function matchOdds(n: number, size: number) {
  let exactly = (5 / 6) ** n; // none of them
  let odds = 0;
  for (let k = 0; k <= n; k++) {
    if (k >= size) odds += exactly;
    exactly *= (n - k) / (k + 1) / 5;
  }
  return Math.min(1, odds * 6);
}

export interface Tally extends Payout {
  total: number;
  /** The most common face, and how many dice showed it. */
  face: number;
  size: number;
}

export function tally(s: GameState, results: Result[]): Tally {
  const counts = [0, 0, 0, 0, 0, 0, 0];
  for (const r of results) counts[r.value]++;
  let face = 1;
  for (let f = 2; f <= 6; f++) if (counts[f] >= counts[face]) face = f;
  const size = counts[face];
  const multiplier = matchMultiplier(s.levels.match, size);
  const amounts = results.map((r) => dieWorth(s, r.index, r.value));
  return {
    amounts,
    matched: results.map((r) => multiplier > 1 && r.value === face),
    multiplier,
    rare: multiplier > 1 && matchOdds(results.length, size) < RARE,
    total: Math.round(amounts.reduce((a, b) => a + b, 0) * multiplier),
    face,
    size,
  };
}

/** The plainest die is the next to be upgraded. */
const plainest = (s: GameState) => s.dice.indexOf(Math.min(...s.dice));

/** What an upgrade does, as a sentence with a gap: "Pairs pay [×1.5 → ×1.75]". */
export interface Change {
  before?: string;
  /** The effect right now. Null when there isn't one yet. */
  now: string | null;
  /** The effect after buying one more. Null when there's nothing left to buy. */
  next: string | null;
  after?: string;
}

export interface Upgrade {
  id: UpgradeId;
  /** Shows up once this many pips have been earned. */
  at: number;
  cost: number;
  growth: number;
  /** How many have been bought. */
  level(s: GameState): number;
  max(s: GameState): number;
  name(s: GameState): string;
  change(s: GameState): Change;
  buy(s: GameState): Partial<GameState>;
}

type Levels = GameState["levels"];

/** The common kind of upgrade: a level that goes up, with an effect that follows from it. */
function ladder(
  id: keyof Levels,
  max: number,
  effect: (level: number) => string,
  words: { before?: string; after?: string },
): Pick<Upgrade, "id" | "level" | "max" | "change" | "buy"> {
  return {
    id,
    level: (s) => s.levels[id],
    max: () => max,
    change: (s) => {
      const level = s.levels[id];
      return { ...words, now: level ? effect(level) : null, next: level < max ? effect(level + 1) : null };
    },
    buy: (s) => ({ levels: { ...s.levels, [id]: s.levels[id] + 1 } }),
  };
}

const times = (n: number) => `×${Number(n.toFixed(2))}`;
const capital = (word: string) => word[0].toUpperCase() + word.slice(1);

export const UPGRADES: Upgrade[] = [
  {
    id: "die",
    at: 0,
    cost: 10,
    growth: 1.95,
    level: (s) => s.dice.length - 1,
    max: () => MAX_DICE - 1,
    name: () => "Extra die",
    change: (s) => ({
      now: `${s.dice.length} ${s.dice.length === 1 ? "die" : "dice"}`,
      next: s.dice.length < MAX_DICE ? `${s.dice.length + 1} dice` : null,
      after: "on the table",
    }),
    // Newcomers match the plainest die, so they never set you back.
    buy: (s) => ({ dice: [...s.dice, Math.min(...s.dice)] }),
  },
  {
    ...ladder("pips", 20, (n) => `+${n * 2}`, { after: "on every face" }),
    at: 0,
    cost: 14,
    growth: 1.62,
    name: () => "Sharper pips",
  },
  {
    ...ladder("rake", 25, (n) => `+${n * 5}`, { before: "Every roll pays" }),
    at: 12,
    cost: 22,
    growth: 1.5,
    name: () => "Table rake",
  },
  {
    ...ladder("streak", 5, (n) => times(1 + n * 0.1), { before: "A quick re-roll pays" }),
    at: 40,
    cost: 45,
    growth: 2,
    name: () => "Hot streaks",
  },
  {
    ...ladder("lucky", 5, (n) => `${n * 7}%`, { before: "A landed die flips to a six,", after: "of the time" }),
    at: 60,
    cost: 60,
    growth: 2.2,
    name: () => "Lucky flips",
  },
  {
    ...ladder("match", 8, (n) => times(matchMultiplier(n, 2)), { before: "Pairs pay" }),
    at: 70,
    cost: 80,
    growth: 3.6,
    name: () => "Matches",
  },
  {
    id: "material",
    at: 140,
    cost: 150,
    growth: 1.115,
    level: (s) => s.dice.reduce((a, b) => a + b, 0),
    max: (s) => s.dice.length * TOP,
    name: (s) => `${capital(SKINS[Math.min(s.dice[plainest(s)] + 1, TOP)].name)} die`,
    change: (s) => {
      const m = s.dice[plainest(s)];
      if (m === TOP) return { now: "Every die", next: null, after: "is as fine as it gets" };
      return { now: capital(SKINS[m].name), next: SKINS[m + 1].name, after: "pays double" };
    },
    buy: (s) => {
      const i = plainest(s);
      return { dice: s.dice.map((m, j) => (j === i ? m + 1 : m)) };
    },
  },
  {
    ...ladder("steady", 4, (n) => `${(n * 0.1).toFixed(1)}s`, { before: "Rolls settle", after: "sooner" }),
    at: 200,
    cost: 220,
    growth: 2.6,
    name: () => "Steady hands",
  },
  {
    ...ladder("six", 6, (n) => times(n + 1), { before: "Sixes pay" }),
    at: 260,
    cost: 300,
    growth: 3.4,
    name: () => "Lucky sixes",
  },
  {
    ...ladder("auto", AUTO_DELAY.length - 1, (n) => `${AUTO_DELAY[n]}s`, { before: "Rolls after" }),
    at: 400,
    cost: 400,
    growth: 3.4,
    name: () => "Auto roll",
  },
  {
    ...ladder("impact", 15, (n) => `+${n}`, { after: "per hard hit" }),
    at: 900,
    cost: 900,
    growth: 1.78,
    name: () => "Hard landings",
  },
];

/** Price of the next one, or null when there's nothing left to buy. */
export function price(u: Upgrade, s: GameState): number | null {
  const level = u.level(s);
  if (level >= u.max(s)) return null;
  const raw = u.cost * u.growth ** level;
  // Round to two or three meaningful digits, so prices read cleanly.
  const step = 10 ** Math.max(0, Math.floor(Math.log10(raw)) - 2);
  return Math.round(raw / step) * step;
}
