/** Rows in every glyph: ten above the baseline, two below. */
export const GLYPH_ROWS = 12;

/**
 * Numerals from the Jersey 10 typeface (SIL Open Font License), so numbers drawn
 * inside the scene match the interface. Each entry is [advance, one hex byte per row].
 */
export const GLYPHS: Record<string, [number, string]> = {
  "0": [7, "78fcccccccccccccfc780000"],
  "1": [4, "e0e060606060606060600000"],
  "2": [8, "7cfec60e1c3870e0fefe0000"],
  "3": [8, "7cfec6063c3c06c6fe7c0000"],
  "4": [7, "0c1c3c6cccccfcfc0c0c0000"],
  "5": [7, "fcfcc0c0f87c0cccfc780000"],
  "6": [8, "7cfec6c0fcfec6c6fe7c0000"],
  "7": [7, "fcfc0c0c1c38383030300000"],
  "8": [8, "7cfec6c67cfec6c6fe7c0000"],
  "9": [8, "7cfec6c6fe7e06c6fe7c0000"],
  "+": [7, "00003030fcfc303000000000"],
  "×": [8, "000044ee7c387cee44000000"],
  ".": [3, "0000000000000000c0c00000"],
  ",": [3, "0000000000000000c0c04080"],
};
