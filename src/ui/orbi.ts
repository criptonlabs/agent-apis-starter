import { paint } from "./palette.ts";
import type { Role } from "./palette.ts";
import type { Depth } from "./view.ts";

export type OrbiState = "idle" | "working" | "done";

/** The mini Orbi's 10x8 pixel ring; `.` is transparent, `T` the brand's teal. */
const RING: readonly string[] = [
  "...TTTT...",
  ".TTTTTTTT.",
  "TTT.......",
  "TT........",
  "TT........",
  "TTT.......",
  ".TTTTTTTT.",
  "...TTTT...",
];

/** The 4x4 eye of each state, at pixel rows 2-5 and columns 4-7: `W` white, `A` amber, `K` the pupil. */
const EYES: Readonly<Record<OrbiState, readonly string[]>> = {
  idle: [".WW.", "WKKW", "WKKW", ".WW."],
  working: [".AA.", "AKKA", "AKKA", ".AA."],
  done: ["....", ".WW.", "W..W", "...."],
};

const PIXEL_ROLES: Readonly<Record<string, Role>> = {
  T: "brand",
  A: "progress",
  W: "white",
  K: "ink",
};

const EYE_TOP = 2;
const EYE_LEFT = 4;
const EYE_SIZE = 4;
const COLUMNS = 10;
const CELL_ROWS = 4;
const PIXEL_ROWS = CELL_ROWS * 2;

function inEye(row: number, column: number): boolean {
  const inside = (at: number, from: number): boolean => at >= from && at < from + EYE_SIZE;
  return inside(row, EYE_TOP) && inside(column, EYE_LEFT);
}

/** The role of one pixel; undefined where it is transparent. */
function pixelRole(state: OrbiState, row: number, column: number): Role | undefined {
  const grid = inEye(row, column) ? EYES[state][row - EYE_TOP] : RING[row];
  const mark = inEye(row, column) ? column - EYE_LEFT : column;
  return PIXEL_ROLES[grid?.charAt(mark) ?? "."];
}

/** One cell from the two pixels above each other: a half block, or a space. */
function cell(depth: Depth, top: Role | undefined, bottom: Role | undefined): string {
  if (top === undefined) return bottom === undefined ? " " : paint(depth, bottom, "▄");
  if (bottom === undefined) return paint(depth, top, "▀");
  if (top === bottom) return paint(depth, top, "█");
  return paint(depth, top, "▀", { bg: bottom });
}

/** The mini Orbi's pixel grid for a state: 8 rows of 10 pixels, the role of each or undefined where transparent. */
export function orbiPixels(state: OrbiState): readonly (readonly (Role | undefined)[])[] {
  return Array.from({ length: PIXEL_ROWS }, (_, row) =>
    Array.from({ length: COLUMNS }, (_, column) => pixelRole(state, row, column)),
  );
}

function rowOf(
  grid: readonly (readonly (Role | undefined)[])[],
  depth: Depth,
  index: number,
): string {
  const top = grid[index * 2] ?? [];
  const bottom = grid[index * 2 + 1] ?? [];
  return Array.from({ length: COLUMNS }, (_, column) =>
    cell(depth, top[column], bottom[column]),
  ).join("");
}

/** The mini Orbi as 4 rows of 10 cells each, with no indent. */
export function orbiRows(state: OrbiState, depth: Depth): readonly string[] {
  const grid = orbiPixels(state);
  return Array.from({ length: CELL_ROWS }, (_, index) => rowOf(grid, depth, index));
}
