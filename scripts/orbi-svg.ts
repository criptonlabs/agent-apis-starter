import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { HEX } from "../src/ui/palette.ts";
import type { Role } from "../src/ui/palette.ts";
import { orbiPixels } from "../src/ui/orbi.ts";
import type { OrbiState } from "../src/ui/orbi.ts";

/**
 * The README's animated Orbi: the mini Orbi's pixel grids of the three states, drawn as one square
 * per pixel in the palette's colors, with the eye cycling idle, working and done through CSS
 * keyframes. Run it from the repository root with `node scripts/orbi-svg.ts`; it writes
 * `.github/assets/orbi.svg`.
 */

type Grid = readonly (readonly (Role | undefined)[])[];

const STATES: readonly OrbiState[] = ["idle", "working", "done"];
const PIXEL = 16;
const PADDING = 16;
/** One full cycle, in seconds; each state shows for a third of it. */
const CYCLE = 9;
const TITLE =
  "Orbi, the starter's mascot, a pixel-art ring with one eye: idle waits, working runs a plan, done has answered";

const STYLE = [
  ".orbi-working, .orbi-done { opacity: 0; }",
  ...STATES.map(
    (state) => `.orbi-${state} { animation: orbi-${state} ${CYCLE}s step-end infinite; }`,
  ),
  "@keyframes orbi-idle { 0% { opacity: 1; } 33.33% { opacity: 0; } 100% { opacity: 0; } }",
  "@keyframes orbi-working { 0% { opacity: 0; } 33.33% { opacity: 1; } 66.66% { opacity: 0; } 100% { opacity: 0; } }",
  "@keyframes orbi-done { 0% { opacity: 0; } 66.66% { opacity: 1; } 100% { opacity: 0; } }",
  "@media (prefers-reduced-motion: reduce) {",
  "  .orbi-idle { animation: none; opacity: 1; }",
  "  .orbi-working, .orbi-done { animation: none; opacity: 0; }",
  "}",
];

/** The role at one position of a grid; undefined where it is transparent. */
function roleAt(grid: Grid, row: number, column: number): Role | undefined {
  return grid[row]?.[column];
}

/** One pixel as a square, placed in the padded group; `<rect>` is the only shape the image draws. */
function pixelRect(role: Role, row: number, column: number): string {
  const x = column * PIXEL;
  const y = row * PIXEL;
  return `<rect x="${x}" y="${y}" width="${PIXEL}" height="${PIXEL}" fill="${HEX[role]}"/>`;
}

/** Whether a pixel has the same role in the grids of every state. */
function isShared(grids: readonly Grid[], row: number, column: number): boolean {
  const first = roleAt(grids[0] ?? [], row, column);
  return grids.every((grid) => roleAt(grid, row, column) === first);
}

/** The pixels of a grid that pass `keep`, in reading order. */
function pixelsOf(grid: Grid, keep: (row: number, column: number) => boolean): readonly string[] {
  return grid.flatMap((cells, row) =>
    cells.flatMap((role, column) =>
      role === undefined || !keep(row, column) ? [] : [pixelRect(role, row, column)],
    ),
  );
}

/** The group of one state: the pixels that are not the same in all three states. */
function stateGroup(state: OrbiState, grid: Grid, grids: readonly Grid[]): readonly string[] {
  const pixels = pixelsOf(grid, (row, column) => !isShared(grids, row, column));
  return [`<g class="orbi-${state}">`, ...pixels, "</g>"];
}

/** The image as an SVG document: the same text on every run, with no date and no random part. */
export function orbiSvg(): string {
  const grids = STATES.map((state) => orbiPixels(state));
  const first = grids[0] ?? [];
  const columns = first[0]?.length ?? 0;
  const width = columns * PIXEL + 2 * PADDING;
  const height = first.length * PIXEL + 2 * PADDING;
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" role="img" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`,
    `<title>${TITLE}</title>`,
    "<style>",
    ...STYLE,
    "</style>",
    `<rect width="${width}" height="${height}" rx="12" fill="${HEX.ink}"/>`,
    `<g transform="translate(${PADDING} ${PADDING})" shape-rendering="crispEdges">`,
    ...pixelsOf(first, (row, column) => isShared(grids, row, column)),
    ...STATES.flatMap((state, index) => stateGroup(state, grids[index] ?? [], grids)),
    "</g>",
    "</svg>",
    "",
  ].join("\n");
}

if (import.meta.main) {
  // The path below is relative to the repository root, wherever the script is run from.
  process.chdir(fileURLToPath(new URL("..", import.meta.url)));
  writeFileSync(".github/assets/orbi.svg", orbiSvg());
}
