import { stripVTControlCharacters } from "node:util";
import { describe, expect, it } from "vite-plus/test";
import { orbiRows } from "../src/ui/orbi.ts";
import type { OrbiState } from "../src/ui/orbi.ts";
import { cellsOf, DEPTHS, useColorEnv } from "./helpers/palette-sequences.ts";
import type { Cell, PaletteRole } from "./helpers/palette-sequences.ts";

useColorEnv();

const STATES: readonly OrbiState[] = ["idle", "working", "done"];

/** The rows of 10 cells of each state, after stripping. */
const ROWS: Readonly<Record<OrbiState, readonly string[]>> = {
  idle: [" ▄▄████▄▄ ", "██▀ ▄▀▀▄  ", "██▄ ▀▀▀▀  ", " ▀▀████▀▀ "],
  working: [" ▄▄████▄▄ ", "██▀ ▄▀▀▄  ", "██▄ ▀▀▀▀  ", " ▀▀████▀▀ "],
  done: [" ▄▄████▄▄ ", "██▀  ▄▄   ", "██▄ ▀  ▀  ", " ▀▀████▀▀ "],
};

/** The mini Orbi's 10x8 pixel ring; `.` is transparent. */
const RING = [
  "...TTTT...",
  ".TTTTTTTT.",
  "TTT.......",
  "TT........",
  "TT........",
  "TTT.......",
  ".TTTTTTTT.",
  "...TTTT...",
];

/** The 4x4 eye of each state, at pixel rows 2-5 and columns 4-7. */
const EYES: Readonly<Record<OrbiState, readonly string[]>> = {
  idle: [".WW.", "WKKW", "WKKW", ".WW."],
  working: [".AA.", "AKKA", "AKKA", ".AA."],
  done: ["....", ".WW.", "W..W", "...."],
};

const PIXEL_ROLES: Readonly<Record<string, PaletteRole>> = {
  T: "brand",
  A: "progress",
  W: "white",
  K: "ink",
};

function pixel(state: OrbiState, row: number, column: number): PaletteRole | undefined {
  const inEye = row >= 2 && row <= 5 && column >= 4 && column <= 7;
  const grid = inEye ? EYES[state][row - 2] : RING[row];
  return PIXEL_ROLES[grid?.charAt(inEye ? column - 4 : column) ?? "."];
}

/** The cell that two pixels, one above the other, make with half blocks. */
function cellOf(top: PaletteRole | undefined, bottom: PaletteRole | undefined): Cell {
  if (top === undefined && bottom === undefined) return { char: " ", fg: undefined, bg: undefined };
  if (top === undefined) return { char: "▄", fg: bottom, bg: undefined };
  if (bottom === undefined) return { char: "▀", fg: top, bg: undefined };
  if (top === bottom) return { char: "█", fg: top, bg: undefined };
  return { char: "▀", fg: top, bg: bottom };
}

/** The cells that the pixel grids give for each row of the state. */
function expectedCells(state: OrbiState): readonly (readonly Cell[])[] {
  return [0, 1, 2, 3].map((row) =>
    Array.from({ length: 10 }, (_, column) =>
      cellOf(pixel(state, row * 2, column), pixel(state, row * 2 + 1, column)),
    ),
  );
}

/** A space's foreground is never seen, so only its background counts. */
function seen(cell: Cell): Cell {
  return cell.char === " " ? { ...cell, fg: undefined } : cell;
}

function paintedCells(state: OrbiState, depth: (typeof DEPTHS)[number]): readonly Cell[][] {
  return orbiRows(state, depth).map((row) => {
    const { cells, open } = cellsOf(depth, row);
    expect(open).toBe(false);
    return cells.map(seen);
  });
}

describe("Orbi rows", () => {
  it.each(DEPTHS)("draws each state's four rows of 10 cells at %s", (depth) => {
    for (const state of STATES) {
      const rows = orbiRows(state, depth).map(stripVTControlCharacters);
      expect(rows).toEqual(ROWS[state]);
      expect(rows.map((row) => Array.from(row).length)).toEqual([10, 10, 10, 10]);
    }
  });

  it("matches the pixel grids", () => {
    for (const state of STATES) {
      const characters = expectedCells(state).map((row) => row.map(({ char }) => char).join(""));
      expect(characters).toEqual(ROWS[state]);
    }
  });
});

describe("Orbi colors", () => {
  it.each(DEPTHS)("paints every cell as the pixel grids say at %s", (depth) => {
    for (const state of STATES) {
      const expected = expectedCells(state).map((row) => row.map(seen));
      expect(paintedCells(state, depth)).toEqual(expected);
    }
  });

  it.each(DEPTHS)("draws the idle lens white over ink and ink over white at %s", (depth) => {
    const rows = paintedCells("idle", depth);
    for (const column of [5, 6]) {
      expect(rows[1]?.[column]).toEqual({ char: "▀", fg: "white", bg: "ink" });
      expect(rows[2]?.[column]).toEqual({ char: "▀", fg: "ink", bg: "white" });
    }
  });

  it.each(DEPTHS)("draws the working lens in the progress color at %s", (depth) => {
    const rows = paintedCells("working", depth);
    for (const column of [5, 6]) {
      expect(rows[1]?.[column]).toEqual({ char: "▀", fg: "progress", bg: "ink" });
      expect(rows[2]?.[column]).toEqual({ char: "▀", fg: "ink", bg: "progress" });
    }
    expect(rows[1]?.[4]).toEqual({ char: "▄", fg: "progress", bg: undefined });
  });

  it.each(DEPTHS)("draws the done eye with no background at %s", (depth) => {
    const cells = paintedCells("done", depth).flat();
    expect(cells.filter(({ bg }) => bg !== undefined)).toEqual([]);
  });

  it.each(DEPTHS)("paints the ring in the brand color at %s", (depth) => {
    for (const state of STATES) {
      const rows = paintedCells(state, depth);
      const ring = [...(rows[0] ?? []), ...(rows[3] ?? [])].filter(({ char }) => char !== " ");
      expect(new Set(ring.map(({ fg }) => fg))).toEqual(new Set(["brand"]));
    }
  });
});

describe("Only the eye changes", () => {
  it.each(DEPTHS)(
    "keeps rows 0 and 3 and the ring cells of rows 1 and 2 in every state at %s",
    (depth) => {
      const ringOf = (state: OrbiState): unknown[] => {
        const rows = orbiRows(state, depth);
        const cells = paintedCells(state, depth);
        const side = (row: number): Cell[] => [
          ...(cells[row]?.slice(0, 4) ?? []),
          ...(cells[row]?.slice(8) ?? []),
        ];
        return [rows[0], rows[3], side(1), side(2)];
      };
      expect(ringOf("working")).toEqual(ringOf("idle"));
      expect(ringOf("done")).toEqual(ringOf("idle"));
    },
  );
});
