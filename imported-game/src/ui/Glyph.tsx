import { memo } from "react";

/** Small one-colour drawings, in the size of a pixel of the text around them. */
const ART = {
  arrow: `
    ....#..
    .....#.
    #######
    .....#.
    ....#..`,
  loud: `
    ....##...#..
    ...###....#.
    .#####.#..#.
    ######..#..#
    ######..#..#
    ######..#..#
    .#####.#..#.
    ...###....#.
    ....##...#..`,
  quiet: `
    ....##......
    ...###......
    .#####.#...#
    ######..#.#.
    ######...#..
    ######..#.#.
    .#####.#...#
    ...###......
    ....##......`,
};

const DRAWN = Object.fromEntries(
  Object.entries(ART).map(([id, art]) => {
    const rows = art.trim().split("\n").map((row) => row.trim());
    let path = "";
    rows.forEach((row, y) => {
      for (const run of row.matchAll(/#+/g)) path += `M${run.index} ${y}h${run[0].length}v1h-${run[0].length}z`;
    });
    return [id, { path, w: rows[0].length, h: rows.length }];
  }),
);

export const Glyph = memo(function Glyph({ id, pixel }: { id: keyof typeof ART; pixel: number }) {
  const { path, w, h } = DRAWN[id];
  return (
    <svg
      className={`glyph glyph-${id}`}
      width={w * pixel}
      height={h * pixel}
      viewBox={`0 0 ${w} ${h}`}
      shapeRendering="crispEdges"
      fill="currentColor"
      aria-hidden="true"
    >
      <path d={path} />
    </svg>
  );
});
