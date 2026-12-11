import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import type * as NodeUtil from "node:util";
import { describe, expect, it, vi } from "vite-plus/test";
import { HEX, paint, UI_SEQUENCES } from "../src/ui/palette.ts";
import type { Role } from "../src/ui/palette.ts";
import {
  BG_CLOSE,
  BOLD,
  BOLD_CLOSE,
  bgOf,
  DEPTHS,
  expectedUiSequences,
  FG_CLOSE,
  fgOf,
  HEX_TABLE,
  NAMED_FORMATS,
  ROLES,
  useColorEnv,
} from "./helpers/palette-sequences.ts";

/** Every format that `styleText` was given while this file ran. */
const formats = vi.hoisted((): unknown[] => []);

vi.mock("node:util", async (importOriginal) => {
  const original = await importOriginal<typeof NodeUtil>();
  return {
    ...original,
    styleText: (...args: Parameters<typeof NodeUtil.styleText>): string => {
      formats.push(args[0]);
      return original.styleText(...args);
    },
  };
});

useColorEnv();

const SRC = fileURLToPath(new URL("../src/", import.meta.url));
const PALETTE_FILE = "ui/palette.ts";
const SCROLL_REGION = new RegExp(`${String.fromCodePoint(0x1b)}\\[\\d*;\\d*r`);

/** Every TypeScript file of `src/`, by its path relative to `src/`. */
function sourceFiles(): readonly { readonly path: string; readonly text: string }[] {
  return readdirSync(SRC, { recursive: true, encoding: "utf8" })
    .filter((path) => path.endsWith(".ts"))
    .map((path) => ({
      path: relative(SRC, join(SRC, path)),
      text: readFileSync(join(SRC, path), "utf8"),
    }));
}

/** The text of each `styleText` call's arguments, up to the first closing parenthesis. */
function styleTextCalls(text: string): readonly string[] {
  return [...text.matchAll(/styleText\(([^)]*)\)/g)].map((match) => match[1] ?? "");
}

/** The first argument of a call's arguments: an array up to its `]`, else up to the first comma. */
function firstArgument(call: string): string {
  const trimmed = call.trim();
  const end = trimmed.startsWith("[") ? trimmed.indexOf("]") + 1 : trimmed.indexOf(",");
  return end <= 0 ? trimmed : trimmed.slice(0, end);
}

/** Whether a format argument is a named literal or an array of them. */
function isLiteralFormat(argument: string): boolean {
  const names = argument.replace(/^\[/, "").replace(/\]$/, "").split(",");
  return names.every((name) => /^"[A-Za-z]+"$/.test(name.trim()));
}

/** Every `styleText` call of `src/`, with the file that makes it. */
function sourceCalls(): readonly { readonly path: string; readonly call: string }[] {
  return sourceFiles().flatMap(({ path, text }) =>
    styleTextCalls(text).map((call) => ({ path, call })),
  );
}

/** Every style: plain, bold, over each background, and both. */
const STYLES: readonly { readonly bg?: Role; readonly bold?: boolean }[] = [
  {},
  { bold: true },
  ...ROLES.map((bg) => ({ bg })),
  ...ROLES.map((bg) => ({ bg, bold: true })),
];

/** Every role in every style at both depths. */
const COMBINATIONS = DEPTHS.flatMap((depth) =>
  ROLES.flatMap((role) => STYLES.map((style) => ({ depth, role, style }))),
);

describe("Palette sequences", () => {
  it("keeps the brand palette's hex table", () => {
    expect(HEX).toEqual(HEX_TABLE);
  });

  it.each(DEPTHS)("paints each role's foreground at the %s depth", (depth) => {
    for (const role of ROLES) {
      expect(paint(depth, role, "x")).toBe(`${fgOf(depth, role)}x${FG_CLOSE}`);
    }
  });

  it.each(DEPTHS)("paints each role's background at the %s depth", (depth) => {
    for (const role of ROLES) {
      expect(paint(depth, "white", "x", { bg: role })).toBe(
        `${fgOf(depth, "white")}${bgOf(depth, role)}x${BG_CLOSE}${FG_CLOSE}`,
      );
    }
  });

  it("writes the 24-bit sequences of the hex table", () => {
    expect(paint("truecolor", "brand", "x")).toBe("\u001b[38;2;45;212;191mx\u001b[39m");
    expect(paint("truecolor", "muted", "x")).toBe("\u001b[38;2;154;167;180mx\u001b[39m");
    expect(paint("truecolor", "white", "x", { bg: "ink" })).toBe(
      "\u001b[38;2;246;248;250m\u001b[48;2;11;18;32mx\u001b[49m\u001b[39m",
    );
  });

  it("writes the 16-color codes at the basic depth, never a 24-bit one", () => {
    expect(paint("basic", "brand", "x")).toBe("\u001b[96mx\u001b[39m");
    expect(paint("basic", "white", "x", { bg: "brand" })).toBe(
      "\u001b[97m\u001b[106mx\u001b[49m\u001b[39m",
    );
    for (const role of ROLES) {
      const both = paint("basic", role, "x", { bg: role });
      expect(both).not.toMatch(/38;2;|48;2;/);
    }
  });
});

describe("Two colors in one cell", () => {
  it.each(DEPTHS)("puts the foreground first and closes the background first at %s", (depth) => {
    expect(paint(depth, "white", "▀", { bg: "ink" })).toBe(
      `${fgOf(depth, "white")}${bgOf(depth, "ink")}▀${BG_CLOSE}${FG_CLOSE}`,
    );
  });
});

describe("Bold", () => {
  it.each(DEPTHS)("wraps the painted text in bold at %s", (depth) => {
    expect(paint(depth, "white", "Plan", { bold: true })).toBe(
      `${BOLD}${fgOf(depth, "white")}Plan${FG_CLOSE}${BOLD_CLOSE}`,
    );
  });
});

describe("UI sequences", () => {
  it("holds exactly the palette's sequences at both depths, bold, the closes, erase line and the cursor", () => {
    expect([...UI_SEQUENCES].toSorted()).toEqual([...expectedUiSequences()].toSorted());
  });

  it("never holds an erase down, the alternate screen or a scroll region", () => {
    const all = [...UI_SEQUENCES];
    expect(all).not.toContain("\u001b[0J");
    expect(all).not.toContain("\u001b[J");
    expect(all).not.toContain("\u001b[?1049h");
    expect(all.filter((sequence) => SCROLL_REGION.test(sequence))).toEqual([]);
  });
});

describe("Colors come from constants only", () => {
  it("builds no 24-bit sequence outside the palette module", () => {
    const holders = sourceFiles()
      .filter(({ path }) => path !== PALETTE_FILE)
      .filter(({ text }) => text.includes("38;2;") || text.includes("48;2;"))
      .map(({ path }) => path);
    expect(holders).toEqual([]);
  });

  it("passes no hex and no computed format to styleText in the source", () => {
    const calls = sourceCalls();
    expect(calls.filter(({ call }) => /#|HEX|`/.test(call))).toEqual([]);
    const outside = calls.filter(({ path }) => path !== PALETTE_FILE);
    expect(outside.filter(({ call }) => !isLiteralFormat(firstArgument(call)))).toEqual([]);
  });

  it("gives styleText only named formats when painting every role in every style at both depths", () => {
    formats.length = 0;
    for (const { depth, role, style } of COMBINATIONS) paint(depth, role, "x", style);
    const given = formats.flat();
    expect(given.filter((format) => !NAMED_FORMATS.has(String(format)))).toEqual([]);
  });

  it.each(DEPTHS)("refuses a role off the list at %s", (depth) => {
    const off: string = "red";
    const sequence: string = "\u001b[31m";
    expect(() => paint(depth, off as Role, "x")).toThrow(Error);
    expect(() => paint(depth, "white", "x", { bg: off as Role })).toThrow(Error);
    expect(() => paint(depth, "white", "x", { bg: sequence as Role })).toThrow(Error);
  });
});
