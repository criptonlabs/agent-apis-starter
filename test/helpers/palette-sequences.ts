import { beforeEach, afterEach, vi } from "vite-plus/test";
import type { Depth } from "../../src/ui/view.ts";

/** The roles of the styled view's palette, as the tests name them. */
export type PaletteRole = "brand" | "progress" | "failed" | "muted" | "white" | "ink";

export const ROLES: readonly PaletteRole[] = [
  "brand",
  "progress",
  "failed",
  "muted",
  "white",
  "ink",
];

export const DEPTHS: readonly Depth[] = ["truecolor", "basic"];

/** The palette's colors as hex, from the API's brand palette. */
export const HEX_TABLE: Readonly<Record<PaletteRole, string>> = {
  brand: "#2dd4bf",
  progress: "#f2a93b",
  failed: "#ff8f8f",
  muted: "#9aa7b4",
  white: "#f6f8fa",
  ink: "#0b1220",
};

/** The same colors as red, green and blue. */
const RGB: Readonly<Record<PaletteRole, readonly [number, number, number]>> = {
  brand: [45, 212, 191],
  progress: [242, 169, 59],
  failed: [255, 143, 143],
  muted: [154, 167, 180],
  white: [246, 248, 250],
  ink: [11, 18, 32],
};

/** The 16-color codes of each role: foreground, then background. */
const BASIC: Readonly<Record<PaletteRole, readonly [number, number]>> = {
  brand: [96, 106],
  progress: [93, 103],
  failed: [91, 101],
  muted: [90, 100],
  white: [97, 107],
  ink: [30, 40],
};

/** The 16-color format names that `styleText` may be given. */
export const NAMED_FORMATS: ReadonlySet<string> = new Set([
  "cyanBright",
  "yellowBright",
  "redBright",
  "gray",
  "whiteBright",
  "black",
  "bgCyanBright",
  "bgYellowBright",
  "bgRedBright",
  "bgGray",
  "bgWhiteBright",
  "bgBlack",
  "bold",
]);

export const FG_CLOSE = "\u001b[39m";
export const BG_CLOSE = "\u001b[49m";
export const BOLD = "\u001b[1m";
export const BOLD_CLOSE = "\u001b[22m";
export const ERASE_LINE = "\u001b[2K";
export const HIDE_CURSOR = "\u001b[?25l";
export const SHOW_CURSOR = "\u001b[?25h";

export function fgOf(depth: Depth, role: PaletteRole): string {
  if (depth === "basic") return `\u001b[${BASIC[role][0]}m`;
  return `\u001b[38;2;${RGB[role].join(";")}m`;
}

export function bgOf(depth: Depth, role: PaletteRole): string {
  if (depth === "basic") return `\u001b[${BASIC[role][1]}m`;
  return `\u001b[48;2;${RGB[role].join(";")}m`;
}

/** Every escape sequence that the styled view may write, but the cursor up. */
export function expectedUiSequences(): readonly string[] {
  const colors = DEPTHS.flatMap((depth) =>
    ROLES.flatMap((role) => [fgOf(depth, role), bgOf(depth, role)]),
  );
  return [...colors, BOLD, BOLD_CLOSE, FG_CLOSE, BG_CLOSE, ERASE_LINE, HIDE_CURSOR, SHOW_CURSOR];
}

const ESC = String.fromCodePoint(0x1b);
const SEQUENCE_SOURCE = `${ESC}\\[[0-9;?]*[A-Za-z]`;
const SEQUENCE = new RegExp(SEQUENCE_SOURCE, "g");
const SEQUENCE_SPLIT = new RegExp(`(${SEQUENCE_SOURCE})`);

/** The escape sequences of the text, in order. */
export function sequencesOf(text: string): readonly string[] {
  return text.match(SEQUENCE) ?? [];
}

/** How many escape bytes the text holds. */
export function escapeCount(text: string): number {
  return text.split(ESC).length - 1;
}

/** One cell as a terminal shows it: its character and the roles of its colors. */
export interface Cell {
  readonly char: string;
  readonly fg: PaletteRole | undefined;
  readonly bg: PaletteRole | undefined;
}

interface PenState {
  fg: PaletteRole | undefined;
  bg: PaletteRole | undefined;
}

/** What each sequence of the palette does to the pen, at one depth. */
function penActions(depth: Depth): ReadonlyMap<string, (pen: PenState) => void> {
  const actions = new Map<string, (pen: PenState) => void>();
  for (const role of ROLES) {
    actions.set(fgOf(depth, role), (pen) => void (pen.fg = role));
    actions.set(bgOf(depth, role), (pen) => void (pen.bg = role));
  }
  actions.set(FG_CLOSE, (pen) => void (pen.fg = undefined));
  actions.set(BG_CLOSE, (pen) => void (pen.bg = undefined));
  return actions;
}

/**
 * The cells of a painted text at one depth, and whether a color is still open at its end. Any
 * sequence that is not the palette's at that depth fails.
 */
export function cellsOf(
  depth: Depth,
  raw: string,
): { readonly cells: readonly Cell[]; readonly open: boolean } {
  const actions = penActions(depth);
  const pen: PenState = { fg: undefined, bg: undefined };
  const cells: Cell[] = [];
  for (const token of raw.split(SEQUENCE_SPLIT)) {
    const action = token.startsWith("\u001b") ? actions.get(token) : undefined;
    if (token.startsWith("\u001b") && action === undefined) {
      throw new Error(`Not a palette sequence at ${depth}: ${JSON.stringify(token)}`);
    }
    action?.(pen);
    if (action === undefined) cells.push(...Array.from(token, (char) => ({ char, ...pen })));
  }
  return { cells, open: pen.fg !== undefined || pen.bg !== undefined };
}

/** No color setting of the environment changes what the pure renderers write. */
export function useColorEnv(): void {
  beforeEach(() => {
    vi.stubEnv("NO_COLOR", undefined);
    vi.stubEnv("FORCE_COLOR", undefined);
    vi.stubEnv("CI", undefined);
    vi.stubEnv("TERM", "xterm-256color");
    vi.stubEnv("COLORTERM", "truecolor");
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });
}
