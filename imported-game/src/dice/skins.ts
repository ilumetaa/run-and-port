/** How bits of a material behave when they're knocked off. */
export interface Spark {
  /** Colours over a bit's life, young to old. */
  colors: string[];
  /** Shortest and longest life, in seconds. */
  life: [number, number];
  /** Pull towards the table. Negative floats away. */
  gravity: number;
  /** How quickly the air stops it. */
  drag: number;
  /** Launch speed compared to plain dust. */
  kick: number;
  /** Sideways flutter. */
  sway: number;
  /** Blinks, like glitter. */
  twinkle: boolean;
  /** Share of bits drawn big. */
  chunky: number;
  /** Bits shed per second in flight. */
  shed: number;
}

export interface Skin {
  /** Reads naturally in a sentence: "One bone die turns jade". */
  name: string;
  /** What every pip on a die of this material is worth. */
  worth: number;
  /** Number of colours in each ramp (dark → light). */
  levels: number;
  /** Ramps for [body, pip, accent pip]. */
  ramps: [string[], string[], string[]];
  /** Resting ramp level for each ramp, on a 0..7 scale. */
  base: [number, number, number];
  /** Width of the dithered transition between ramp levels (0..1). */
  ditherWidth: number;
  outline: string;
  /** Table shadow tones, light → dark. */
  shadow: [string, string, string];
  shadowLevels: number;
  shadowDensity: number;
  ghost: string;
  spark: Spark;
  /** Strength of the dithered marbling in the texture. */
  marble: number;
  /** Probability of a speckle texel. */
  grain: number;
  /** [face, face in shade, pip] for the interface icons. */
  icon: [string, string, string];
}

/** Also the colours of the Roll button. */
export const RED = ["#2a0612", "#4b0b1b", "#76121f", "#a31b28", "#cc2e32", "#e95349", "#f98e71", "#ffd2bf"];
const AMBER = ["#3a2006", "#5e360a", "#8a520f", "#b87516", "#dd9a22", "#f4bf3c", "#ffdd6b", "#fff3b8"];

/** Materials from plainest to finest. Each is worth twice the one before. */
export const SKINS: Skin[] = [
  {
    name: "bone",
    worth: 1,
    levels: 8,
    ramps: [
      ["#2b1d2e", "#4a3342", "#6e5056", "#98766a", "#c2a483", "#e2cea2", "#f3e7c3", "#fffbea"],
      ["#09060c", "#120c17", "#1d1524", "#2c2236", "#43374e", "#63566e", "#8b8096", "#c6bfd0"],
      RED,
    ],
    base: [5.0, 2.0, 4.0],
    ditherWidth: 0.72,
    outline: "#2b1d2e",
    shadow: ["#ebe8f0", "#d7d2e1", "#c1bad0"],
    shadowLevels: 3,
    shadowDensity: 1,
    ghost: "#c2a483",
    // Dust.
    spark: {
      colors: ["#b8a892", "#a39384"],
      life: [0.22, 0.62],
      gravity: 9,
      drag: 2.6,
      kick: 1,
      sway: 0,
      twinkle: false,
      chunky: 0.25,
      shed: 0,
    },
    marble: 0,
    grain: 0.045,
    icon: ["#f3e7c3", "#c2a483", "#2b1d2e"],
  },
  {
    name: "jade",
    worth: 2,
    levels: 8,
    ramps: [
      ["#04140f", "#0a2a1f", "#114633", "#1b6647", "#2a885a", "#47ab70", "#7ccf8e", "#c9f5c3"],
      ["#4b4a2c", "#6e6a42", "#99935f", "#c2bb84", "#e0d9a8", "#f2ecc6", "#fbf7de", "#ffffff"],
      AMBER,
    ],
    base: [4.1, 4.5, 4.6],
    ditherWidth: 0.8,
    outline: "#03140d",
    shadow: ["#e6eeec", "#cfdedb", "#b3c9c6"],
    shadowLevels: 3,
    shadowDensity: 1,
    ghost: "#47ab70",
    // Petals that flutter down.
    spark: {
      colors: ["#7ccf8e", "#47ab70", "#1b6647"],
      life: [0.7, 1.3],
      gravity: 3.4,
      drag: 3.2,
      kick: 1.2,
      sway: 2.6,
      twinkle: false,
      chunky: 0.5,
      shed: 10,
    },
    marble: 1.35,
    grain: 0.02,
    icon: ["#47ab70", "#1b6647", "#fbf7de"],
  },
  {
    name: "ruby",
    worth: 4,
    levels: 8,
    ramps: [
      ["#1c0411", "#3b0719", "#640b22", "#8f1029", "#bb1c2f", "#df3a3a", "#f26e57", "#ffc0a0"],
      ["#4a3a48", "#6e5b66", "#9a8890", "#bfb0b2", "#dcd0cc", "#efe6de", "#faf5ee", "#ffffff"],
      AMBER,
    ],
    base: [4.1, 4.5, 4.6],
    ditherWidth: 0.75,
    outline: "#1a0310",
    shadow: ["#f1e6ec", "#e0cfd9", "#ccb4c4"],
    shadowLevels: 3,
    shadowDensity: 1,
    ghost: "#df3a3a",
    // Hot sparks.
    spark: {
      colors: ["#f4bf3c", "#f26e57", "#bb1c2f", "#640b22"],
      life: [0.25, 0.6],
      gravity: 15,
      drag: 1,
      kick: 1.9,
      sway: 0,
      twinkle: false,
      chunky: 0.2,
      shed: 24,
    },
    marble: 0.55,
    grain: 0.025,
    icon: ["#d5313a", "#8f1029", "#faf5ee"],
  },
  {
    name: "void",
    worth: 8,
    levels: 8,
    ramps: [
      ["#05040b", "#0d0a1c", "#17122f", "#231c47", "#31295f", "#473c82", "#6c60af", "#b7abf2"],
      ["#0a3b4a", "#0f5e6e", "#158a94", "#22b6b4", "#4cdfcf", "#8ff7e0", "#cbfff0", "#ffffff"],
      ["#3a0633", "#5f0a52", "#8c1072", "#bd1b8e", "#e733a4", "#ff66bd", "#ffa6d8", "#ffe0f3"],
    ],
    base: [3.6, 4.5, 4.6],
    ditherWidth: 0.85,
    outline: "#030208",
    shadow: ["#e8e6f4", "#d1cdea", "#b5afdc"],
    shadowLevels: 3,
    shadowDensity: 1,
    ghost: "#473c82",
    // Stars that drift away.
    spark: {
      colors: ["#22b6b4", "#6c60af", "#31295f"],
      life: [0.8, 1.5],
      gravity: -2.4,
      drag: 3.2,
      kick: 1,
      sway: 0.8,
      twinkle: true,
      chunky: 0.3,
      shed: 16,
    },
    marble: 1.5,
    grain: 0.035,
    icon: ["#473c82", "#231c47", "#4cdfcf"],
  },
  {
    name: "gold",
    worth: 16,
    levels: 8,
    ramps: [
      ["#2a1206", "#57300a", "#8a520f", "#b87516", "#dd9a22", "#f4bf3c", "#ffdd6b", "#fff8d6"],
      ["#1a0a05", "#2a1206", "#3b1d0a", "#57300a", "#7a4a12", "#a36b1c", "#cf9a35", "#ffdd6b"],
      RED,
    ],
    base: [4.6, 1.6, 4.0],
    ditherWidth: 0.7,
    outline: "#2a1206",
    shadow: ["#f3ecdc", "#e6d8b8", "#d3bf92"],
    shadowLevels: 3,
    shadowDensity: 1,
    ghost: "#dd9a22",
    // Glitter.
    spark: {
      colors: ["#f4bf3c", "#dd9a22", "#b87516", "#8a520f"],
      life: [0.7, 1.3],
      gravity: 7,
      drag: 2.2,
      kick: 1.4,
      sway: 0,
      twinkle: true,
      chunky: 0.45,
      shed: 16,
    },
    marble: 0.3,
    grain: 0.05,
    icon: ["#f4bf3c", "#b87516", "#3b1d0a"],
  },
  {
    name: "1-bit",
    worth: 32,
    levels: 2,
    ramps: [
      ["#000000", "#ffffff"],
      ["#000000", "#ffffff"],
      ["#000000", "#ffffff"],
    ],
    base: [5.1, 0.2, 1.1],
    ditherWidth: 1,
    outline: "#000000",
    shadow: ["#000000", "#000000", "#000000"],
    shadowLevels: 1,
    shadowDensity: 0.55,
    ghost: "#000000",
    // Loose pixels.
    spark: {
      colors: ["#000000"],
      life: [0.35, 0.8],
      gravity: 14,
      drag: 1.6,
      kick: 1.3,
      sway: 0,
      twinkle: false,
      chunky: 1,
      shed: 14,
    },
    marble: 0,
    grain: 0,
    icon: ["#ffffff", "#000000", "#000000"],
  },
];

/** Raw sRGB components (no colour-space conversion). */
export function hexToRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}
