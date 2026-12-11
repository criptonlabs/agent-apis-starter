import { PassThrough } from "node:stream";
import { setTimeout as delay } from "node:timers/promises";
import { stripVTControlCharacters } from "node:util";
import { describe, expect, it } from "vite-plus/test";
import type { OptionView } from "../src/resolve/options.ts";
import { CANCELLED, createInputReader } from "../src/ui/keys.ts";
import type { TerminalOutput } from "../src/ui/view.ts";
import { HIDE_CURSOR, SHOW_CURSOR } from "./helpers/palette-sequences.ts";

const OPTIONS: readonly OptionView[] = [
  {
    number: 1,
    id: "xrpl.fee",
    title: "XRPL fee tiers and congestion",
    network: "xrpl",
    plan: [{ route: "/v1/xrpl/fee", cost: "free (daily quota)" }],
  },
];

/** An input with a recorded `setRawMode`. */
function inputOf(): PassThrough & {
  setRawMode(mode: boolean): unknown;
  readonly modes: boolean[];
} {
  const modes: boolean[] = [];
  return Object.assign(new PassThrough(), {
    modes,
    setRawMode: (mode: boolean) => modes.push(mode),
  });
}

/** A terminal that keeps what it is given and throws an I/O error for each write that `fails` picks. */
function terminalOf(fails: (text: string, index: number) => boolean): {
  readonly terminal: TerminalOutput;
  readonly written: string[];
} {
  const written: string[] = [];
  let index = 0;
  const terminal: TerminalOutput = {
    columns: 80,
    rows: 40,
    getColorDepth: () => 24,
    write: (text: string) => {
      index += 1;
      if (fails(text, index)) throw new Error("EIO");
      written.push(text);
      return true;
    },
  };
  return { terminal, written };
}

/** Raw mode was set on and ended off, and the last cursor sequence written shows it. */
function expectRestored(input: ReturnType<typeof inputOf>, written: readonly string[]): void {
  const text = written.join("");
  expect(input.modes).toEqual([true, false]);
  expect(text.lastIndexOf(SHOW_CURSOR)).toBeGreaterThan(text.lastIndexOf(HIDE_CURSOR));
}

/** No listener of the reader is left on the input. */
function expectNoListener(input: PassThrough): void {
  for (const event of ["data", "end", "close", "error", "readable"]) {
    expect(input.listenerCount(event)).toBe(0);
  }
}

/** Runs `act`, which may throw the terminal's error; returns that error's message. */
function attempt(act: () => void): string {
  try {
    act();
    return "";
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

describe("Menu restored on an error", () => {
  it("Menu restored on an error: the terminal throws while the menu is drawn", async () => {
    const input = inputOf();
    const { terminal, written } = terminalOf((text) => text.includes(HIDE_CURSOR));
    const reader = createInputReader(input, terminal, "truecolor");

    await expect(reader.menu(OPTIONS)).rejects.toThrow("EIO");
    attempt(() => reader.close());

    expect(input.modes.at(-1)).toBe(false);
    expect(written.join("").includes(HIDE_CURSOR)).toBe(false);
    expectNoListener(input);
  });

  it("Menu restored on an error: the terminal throws on the closing line", () => {
    const input = inputOf();
    let open = false;
    const { terminal, written } = terminalOf((text) => open && text.includes("Pick a question"));
    const reader = createInputReader(input, terminal, "truecolor");
    void reader.menu(OPTIONS);
    open = true;

    attempt(() => reader.close());
    expectRestored(input, written);
    expectNoListener(input);
    expect(input.isPaused()).toBe(true);
  });

  it("Menu restored on an error: an input error while the menu is open ends the input", async () => {
    const input = inputOf();
    const { terminal, written } = terminalOf(() => false);
    const reader = createInputReader(input, terminal, "truecolor");
    const result = reader.menu(OPTIONS);

    expect(attempt(() => input.emit("error", new Error("EIO")))).toBe("");
    await expect(result).resolves.toBeUndefined();
    expectRestored(input, written);
    reader.close();
    expectNoListener(input);
  });
});

describe("Line reader stays linear", () => {
  it("Line reader stays linear: a 4 MB line in 4 KB chunks", async () => {
    const input = inputOf();
    const { terminal } = terminalOf(() => false);
    const reader = createInputReader(input, terminal, "truecolor");
    const chunk = "a".repeat(4096);
    const line = reader.line("ask  ");
    const started = performance.now();
    for (let index = 0; index < 1024; index += 1) input.write(chunk);
    input.write("\n");
    const read = await line;
    const elapsed = performance.now() - started;
    reader.close();

    expect(typeof read === "string" ? read.length : undefined).toBe(4096 * 1024);
    // One second: a slow or busy runner passes, a quadratic pass does not.
    expect(elapsed).toBeLessThan(1_000);
  });
});

describe("Menu with a character other than the view's own glyphs is appended", () => {
  const CJK = String.fromCodePoint(0x6f22, 0x5b57);
  const EMOJI = String.fromCodePoint(0x1f600);
  const TAB = String.fromCodePoint(9);
  const DOWN = `${String.fromCodePoint(0x1b)}[B`;
  const CURSOR_UP = new RegExp(`${String.fromCodePoint(0x1b)}\\[\\d+A`, "u");

  /** Two options; the first carries `text` in its title or in its route. */
  const optionsWith = (text: string, where: "title" | "route"): readonly OptionView[] => {
    const [first] = OPTIONS;
    if (first === undefined) return [];
    const plan = [{ route: `/v1/xrpl/fee${where === "route" ? text : ""}`, cost: "no charge" }];
    const title = `${first.title}${where === "title" ? text : ""}`;
    return [
      { ...first, title, plan },
      { ...first, number: 2, id: "xrpl.health", title: "XRPL network health" },
    ];
  };

  /** What the reader writes for one down arrow on an open menu of `options`. */
  const moveText = async (options: readonly OptionView[]): Promise<string> => {
    const input = inputOf();
    const { terminal, written } = terminalOf(() => false);
    const reader = createInputReader(input, terminal, "truecolor");
    const result = reader.menu(options);
    const before = written.length;
    input.write(DOWN);
    await new Promise((resolve) => setImmediate(resolve));
    const moved = written.slice(before).join("");
    input.write("\r");
    await result;
    reader.close();
    return moved;
  };

  it("Menu with a character other than the view's own glyphs is appended: plain text redraws in place", async () => {
    expect(await moveText(optionsWith("", "title"))).toMatch(CURSOR_UP);
  });

  it.each([
    { name: "a CJK title", text: CJK, where: "title" as const },
    { name: "an emoji title", text: EMOJI, where: "title" as const },
    { name: "a TAB in the title", text: `${TAB}x`, where: "title" as const },
    { name: "a CJK route", text: CJK, where: "route" as const },
    { name: "an emoji route", text: EMOJI, where: "route" as const },
    { name: "a TAB in the route", text: `${TAB}x`, where: "route" as const },
  ])(
    "Menu with a character other than the view's own glyphs is appended: $name",
    async ({ text, where }) => {
      const moved = await moveText(optionsWith(text, where));

      expect(moved).not.toMatch(CURSOR_UP);
      expect(moved.split("\n")).toHaveLength(2);
      expect(moved.endsWith("\n")).toBe(true);
    },
  );
});

/** What a read gave within `ms`, or `TIMED_OUT`, so a missing behavior fails instead of hanging. */
const TIMED_OUT = "timed out" as const;
async function within<T>(read: Promise<T>, ms = 1_500): Promise<T | typeof TIMED_OUT> {
  return Promise.race([read, delay<typeof TIMED_OUT>(ms, TIMED_OUT)]);
}

/** A reader on a recorded input and a terminal that keeps every write. */
function readerOf(): {
  readonly input: ReturnType<typeof inputOf>;
  readonly written: string[];
  readonly reader: ReturnType<typeof createInputReader>;
} {
  const input = inputOf();
  const { terminal, written } = terminalOf(() => false);
  return { input, written, reader: createInputReader(input, terminal, "truecolor") };
}

describe("[5.4a] Menu left with Ctrl+C or Esc gives cancel", () => {
  const NONE_CLOSING = "Pick a question type › none";

  it.each([
    { name: "Ctrl+C", key: "\u0003" },
    { name: "Esc", key: "\u001b" },
  ])(
    "[5.4a] Menu left with $name gives cancel, leaves raw mode and closes with none",
    async ({ key }) => {
      const { input, written, reader } = readerOf();
      const result = reader.menu(OPTIONS);
      input.write(key);

      expect(await within(result)).toBe("cancel");
      expectRestored(input, written);
      expect(stripVTControlCharacters(written.join(""))).toContain(NONE_CLOSING);
      reader.close();
    },
  );

  it("[5.4a] Menu left with None of these gives none", async () => {
    const { input, written, reader } = readerOf();
    const result = reader.menu(OPTIONS);
    input.write(`${String.fromCodePoint(0x1b)}[A`);
    await new Promise((resolve) => setImmediate(resolve));
    input.write("\r");

    expect(await within(result)).toBe("none");
    expectRestored(input, written);
    reader.close();
  });

  it("[5.4a] The reader has no onStop: the menu's Ctrl+C is not wired to the run's stop", () => {
    const { reader } = readerOf();

    expect(reader).not.toHaveProperty("onStop");
    reader.close();
  });
});

describe("[5.4a] cancel() resolves an open line read with the cancel marker", () => {
  it("[5.4a] cancel() resolves the open read with CANCELLED", async () => {
    const { input, reader } = readerOf();
    expect(reader).toHaveProperty("cancel");
    const read = reader.line("ask  ");
    reader.cancel();
    const got = await within(read);

    expect(got).toBe(CANCELLED);
    // A line prompt is read in cooked mode: raw mode is never set.
    expect(input.modes).toEqual([]);
    reader.close();
  });

  it("[5.4a] after cancel(), the next read gets the next typed line", async () => {
    const { input, reader } = readerOf();
    expect(reader).toHaveProperty("cancel");
    const first = reader.line("ask  ");
    reader.cancel();
    expect(await within(first)).toBe(CANCELLED);
    const second = reader.line("ask  ");
    input.write("hello\n");

    expect(await within(second)).toBe("hello");
    expect(input.modes).toEqual([]);
    reader.close();
  });

  it("[5.4a] cancel() with no open read leaves the next read as it is", async () => {
    const { input, reader } = readerOf();
    expect(reader).toHaveProperty("cancel");
    reader.cancel();
    const read = reader.line("ask  ");
    input.write("hello\n");

    expect(await within(read)).toBe("hello");
    reader.close();
  });
});
