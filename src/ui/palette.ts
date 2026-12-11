import { styleText } from "node:util";
import type { Depth } from "./view.ts";

/** The closed list of colors the styled view may use. */
export type Role = "brand" | "progress" | "failed" | "muted" | "white" | "ink";

/** The brand palette's colors; the 24-bit sequences are built from this table once, at load. */
export const HEX: Readonly<Record<Role, string>> = {
  brand: "#2dd4bf",
  progress: "#f2a93b",
  failed: "#ff8f8f",
  muted: "#9aa7b4",
  white: "#f6f8fa",
  ink: "#0b1220",
};

type Format = Exclude<Parameters<typeof styleText>[0], readonly unknown[]>;

/** The 16-color format names of each role: foreground, then background. */
const NAMED: Readonly<Record<Role, readonly [Format, Format]>> = {
  brand: ["cyanBright", "bgCyanBright"],
  progress: ["yellowBright", "bgYellowBright"],
  failed: ["redBright", "bgRedBright"],
  muted: ["gray", "bgGray"],
  white: ["whiteBright", "bgWhiteBright"],
  ink: ["black", "bgBlack"],
};

const ESC = String.fromCodePoint(0x1b);
const BOLD = `${ESC}[1m`;
const BOLD_CLOSE = `${ESC}[22m`;
const FG_CLOSE = `${ESC}[39m`;
const BG_CLOSE = `${ESC}[49m`;
const ERASE_LINE = `${ESC}[2K`;
const HIDE_CURSOR = `${ESC}[?25l`;
const SHOW_CURSOR = `${ESC}[?25h`;

const ROLES = Object.keys(HEX) as readonly Role[];

/** The red, green and blue of a `#rrggbb` text. */
function rgbOf(hex: string): string {
  const channel = (start: number): number => Number.parseInt(hex.slice(start, start + 2), 16);
  return [channel(1), channel(3), channel(5)].join(";");
}

type Pair = readonly [string, string];

/** A table with one pair of sequences for each role. */
function tableOf(make: (role: Role) => Pair): Readonly<Record<Role, Pair>> {
  return {
    brand: make("brand"),
    progress: make("progress"),
    failed: make("failed"),
    muted: make("muted"),
    white: make("white"),
    ink: make("ink"),
  };
}

/** The opening sequence that a named format writes. */
function openingOf(format: Format): string {
  return styleText(format, "x", { validateStream: false }).split("x")[0] ?? "";
}

/** The 24-bit sequences of each role, foreground then background. */
const TRUE_COLOR = tableOf((role): Pair => [
  `${ESC}[38;2;${rgbOf(HEX[role])}m`,
  `${ESC}[48;2;${rgbOf(HEX[role])}m`,
]);

/** The 16-color sequences of each role, foreground then background. */
const BASIC_COLOR = tableOf((role): Pair => [openingOf(NAMED[role][0]), openingOf(NAMED[role][1])]);

/** Every escape sequence the styled view writes, but the cursor up `ESC[<n>A`. */
export const UI_SEQUENCES: ReadonlySet<string> = new Set([
  ...ROLES.flatMap((role) => [...TRUE_COLOR[role], ...BASIC_COLOR[role]]),
  BOLD,
  BOLD_CLOSE,
  FG_CLOSE,
  BG_CLOSE,
  ERASE_LINE,
  HIDE_CURSOR,
  SHOW_CURSOR,
]);

function assertRole(role: string): asserts role is Role {
  if (!ROLES.includes(role as Role)) throw new Error("Not a palette role");
}

/** The 16-color text: named formats only, closed in reverse order. */
function paintBasic(role: Role, text: string, bg: Role | undefined, bold: boolean): string {
  const boldFormat: Format[] = bold ? ["bold"] : [];
  const background: Format[] = bg === undefined ? [] : [NAMED[bg][1]];
  const formats = [...boldFormat, NAMED[role][0], ...background];
  return styleText(formats, text, { validateStream: false });
}

/** The 24-bit text from the constant sequences. */
function paintTrue(role: Role, text: string, bg: Role | undefined, bold: boolean): string {
  const background = bg === undefined ? "" : TRUE_COLOR[bg][1];
  const backgroundClose = bg === undefined ? "" : BG_CLOSE;
  const painted = `${TRUE_COLOR[role][0]}${background}${text}${backgroundClose}${FG_CLOSE}`;
  return bold ? `${BOLD}${painted}${BOLD_CLOSE}` : painted;
}

/**
 * The text in a role's color, over another role's background and in bold when asked. The text must
 * already be printable: the caller's `printable` comes first.
 */
export function paint(
  depth: Depth,
  role: Role,
  text: string,
  style: { readonly bg?: Role; readonly bold?: boolean } = {},
): string {
  assertRole(role);
  if (style.bg !== undefined) assertRole(style.bg);
  const bold = style.bold === true;
  return depth === "basic"
    ? paintBasic(role, text, style.bg, bold)
    : paintTrue(role, text, style.bg, bold);
}
