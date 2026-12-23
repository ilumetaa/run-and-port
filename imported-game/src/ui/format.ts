const UNITS = ["", "K", "M", "B", "T"];

/** 1,284 up to `full`, then 128K, 1.28M and so on. Rounds down, so it never promises too much. */
export function formatPips(n: number, full = 99_999): string {
  if (n <= full) return Math.floor(n).toLocaleString("en-US");
  const tier = Math.min(Math.floor(Math.log10(n) / 3), UNITS.length - 1);
  const v = n / 1000 ** tier;
  const digits = v >= 100 ? 0 : v >= 10 ? 1 : 2;
  const k = 10 ** digits;
  return `${Number((Math.floor(v * k + 1e-6) / k).toFixed(digits))}${UNITS[tier]}`;
}
