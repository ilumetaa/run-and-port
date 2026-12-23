/** World units. Every die is a 1×1×1 rounded cube; the table is the y = 0 plane. */
export const HALF = 0.5;
/** Corner rounding radius. Physics and rendering share the exact same shape. */
export const ROUND = 0.13;
/** Half-extent of the inner box that the rounding is wrapped around. */
export const INNER = HALF - ROUND;

/** Texels per die face. */
export const TEX = 32;

export const MAX_DICE = 20;

export const GRAVITY = 38;
export const FIXED_DT = 1 / 120;

/** Key light from the upper left, so carved pips read as dents. An offset from each die. */
export const LIGHT = [-2.4, 4, -0.2] as const;
/** Direction of the softer light that fills in the front. */
export const FILL = [0.6, 0.2, 0.75] as const;

export const CAMERA_FOV = 30;
/** Camera elevation above the table, in radians. */
export const CAMERA_ELEVATION = (58 * Math.PI) / 180;
