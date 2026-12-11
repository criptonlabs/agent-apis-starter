import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { viewOf } from "../src/ui/view.ts";
import type { TerminalOutput } from "../src/ui/view.ts";

type Env = Readonly<Record<string, string | undefined>>;

/** A terminal output whose color depth is `depth`; each `env` it is asked with is kept in `asked`. */
function terminalOf(depth: number, asked: Env[] = []): TerminalOutput {
  return {
    write: () => true,
    columns: 80,
    rows: 24,
    getColorDepth: (env?: Env) => {
      asked.push(env ?? {});
      return depth;
    },
  };
}

interface Case {
  readonly name: string;
  readonly json?: boolean;
  readonly interactive?: boolean;
  readonly depth?: number;
  readonly terminal?: boolean;
  readonly rawMode?: boolean;
  readonly env?: Env;
  readonly view: ReturnType<typeof viewOf>;
}

/** The view of a run that has every condition of the styled view unless the case says otherwise. */
function viewOfCase(item: Case): ReturnType<typeof viewOf> {
  return viewOf({
    json: item.json ?? false,
    interactive: item.interactive ?? true,
    terminal: item.terminal === false ? undefined : terminalOf(item.depth ?? 24),
    rawMode: item.rawMode ?? true,
    env: item.env ?? {},
  });
}

const PLAIN_WITH_PROMPTS = { kind: "plain", prompts: true } as const;
const PLAIN_WITHOUT_PROMPTS = { kind: "plain", prompts: false } as const;
const JSON_VIEW = { kind: "json" } as const;

const CASES: readonly Case[] = [
  { name: "--json in a terminal with colors", json: true, view: JSON_VIEW },
  { name: "--json with NO_COLOR", json: true, env: { NO_COLOR: "1" }, view: JSON_VIEW },
  { name: "--json without a terminal", json: true, terminal: false, view: JSON_VIEW },
  { name: "--json, not interactive", json: true, interactive: false, view: JSON_VIEW },
  { name: "--json without raw mode", json: true, rawMode: false, view: JSON_VIEW },
  { name: "a depth of 24", view: { kind: "styled", depth: "truecolor" } },
  { name: "a depth of 4", depth: 4, view: { kind: "styled", depth: "basic" } },
  { name: "a depth of 8", depth: 8, view: { kind: "styled", depth: "basic" } },
  {
    name: "an empty NO_COLOR",
    env: { NO_COLOR: "" },
    view: { kind: "styled", depth: "truecolor" },
  },
  { name: "NO_COLOR=1", env: { NO_COLOR: "1" }, view: PLAIN_WITH_PROMPTS },
  { name: "a depth of 1", depth: 1, view: PLAIN_WITH_PROMPTS },
  { name: "no terminal output", terminal: false, view: PLAIN_WITH_PROMPTS },
  { name: "an input without raw mode", rawMode: false, view: PLAIN_WITH_PROMPTS },
  { name: "not interactive", interactive: false, view: PLAIN_WITHOUT_PROMPTS },
  {
    name: "not interactive and without a terminal",
    interactive: false,
    terminal: false,
    view: PLAIN_WITHOUT_PROMPTS,
  },
];

// The process environment says the opposite of every case: the view reads only the `env` it is given.
beforeEach(() => {
  vi.stubEnv("NO_COLOR", "1");
  vi.stubEnv("FORCE_COLOR", "0");
  vi.stubEnv("CI", "true");
  vi.stubEnv("TERM", "dumb");
  vi.stubEnv("COLORTERM", "");
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("View of a run", () => {
  it.each(CASES)("View of a run: $name", (item) => {
    expect(viewOfCase(item)).toEqual(item.view);
  });

  it("View of a run: the terminal's color depth is asked with the env given", () => {
    const asked: Env[] = [];
    const env: Env = { COLORTERM: "truecolor" };
    const view = viewOf({
      json: false,
      interactive: true,
      terminal: terminalOf(24, asked),
      rawMode: true,
      env,
    });

    expect(view).toEqual({ kind: "styled", depth: "truecolor" });
    expect(asked.length).toBeGreaterThan(0);
    for (const given of asked) expect(given).toBe(env);
  });

  it("View of a run: an empty NO_COLOR is removed from the env the color depth is asked with", () => {
    const asked: Env[] = [];
    const env: Env = { COLORTERM: "truecolor", NO_COLOR: "" };
    const view = viewOf({
      json: false,
      interactive: true,
      terminal: terminalOf(24, asked),
      rawMode: true,
      env,
    });

    expect(view).toEqual({ kind: "styled", depth: "truecolor" });
    expect(asked.length).toBeGreaterThan(0);
    for (const given of asked) {
      expect(Object.hasOwn(given, "NO_COLOR")).toBe(false);
      expect(given["COLORTERM"]).toBe("truecolor");
    }
    expect(env).toEqual({ COLORTERM: "truecolor", NO_COLOR: "" });
  });
});
