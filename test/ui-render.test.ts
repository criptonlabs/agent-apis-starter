import { stripVTControlCharacters } from "node:util";
import { describe, expect, expectTypeOf, it } from "vite-plus/test";
import { messagesFor } from "../src/dialogue/messages.ts";
import type { PlanView } from "../src/engine/plan.ts";
import type {
  ApiCall,
  ApiCallCost,
  NetworkId,
  SharedSessionBudget,
} from "../src/networks/index.ts";
import { printable } from "../src/printable.ts";
import type { OptionView } from "../src/resolve/options.ts";
import { orbiRows } from "../src/ui/orbi.ts";
import type { OrbiState } from "../src/ui/orbi.ts";
import { paint, UI_SEQUENCES } from "../src/ui/palette.ts";
import {
  costLines,
  headerText,
  menuFrame,
  menuResult,
  orbiBlock,
  planSection,
  redraw,
  redrawable,
  sectionHeading,
  startBanner,
  stepLine,
  turnBlock,
  widthOf,
} from "../src/ui/render.ts";
import type { Status } from "../src/ui/render.ts";
import type { Depth } from "../src/ui/view.ts";
import {
  DEPTHS,
  escapeCount,
  fgOf,
  sequencesOf,
  useColorEnv,
} from "./helpers/palette-sequences.ts";

useColorEnv();

// Every amount in this file is made up.

const EN = messagesFor("en");
const ES = messagesFor("es");

const W = 72;

function plain(lines: readonly string[]): readonly string[] {
  return lines.map(stripVTControlCharacters);
}

function rule(width: number): string {
  return "─".repeat(width);
}

const ROWS: Readonly<Record<OrbiState, readonly string[]>> = {
  idle: [" ▄▄████▄▄ ", "██▀ ▄▀▀▄  ", "██▄ ▀▀▀▀  ", " ▀▀████▀▀ "],
  working: [" ▄▄████▄▄ ", "██▀ ▄▀▀▄  ", "██▄ ▀▀▀▀  ", " ▀▀████▀▀ "],
  done: [" ▄▄████▄▄ ", "██▀  ▄▄   ", "██▄ ▀  ▀  ", " ▀▀████▀▀ "],
};

/** The Orbi block's four lines after stripping, for the side lines given. */
/** A side line beside an Orbi row, cut with `...` at the width W minus the 14 columns before it. */
function side(text: string): string {
  return text.length > W - 14 ? `${text.slice(0, W - 17)}...` : text;
}

function orbiLines(state: OrbiState, sides: readonly string[]): readonly string[] {
  return ROWS[state].map((row, index) => {
    const line = sides[index];
    return line === undefined ? `  ${row}`.trimEnd() : `  ${row}  ${side(line)}`;
  });
}

/** Whether each of the block's first four lines starts with the state's painted Orbi row. */
function startsWithOrbi(lines: readonly string[], depth: Depth, state: OrbiState): boolean {
  return orbiRows(state, depth).every((row, index) =>
    lines[index]?.startsWith(`  ${row}`.trimEnd()),
  );
}

const HEADER = "criptonlabs agent  xrpl + solana · free tier · general · balanced";
const BOTH = {
  networks: ["xrpl", "solana"],
  tier: "free",
  profile: "general",
  mode: "balanced",
} as const;

const PLAN: PlanView = {
  id: "xrpl.fee",
  title: "XRPL fee tiers and congestion",
  network: "xrpl",
  chosenBy: "rules",
  routes: [
    { route: "/v1/xrpl/fee", cost: "no charge" },
    { route: "/v1/xrpl/network/health", cost: "no charge" },
  ],
  inputs: [],
  repeat: "pnpm agent --type xrpl.fee",
};

/** The plan's summary and a line per route, the costs in one column; the plan has no inputs. */
const PLAN_LINES = [
  "  xrpl.fee · XRPL fee tiers and congestion · xrpl · chosen by rules",
  "  /v1/xrpl/fee             no charge",
  "  /v1/xrpl/network/health  no charge",
];

const PATH = "/v1/pro/xrpl/fee";
const RLUSD = "524C555344000000000000000000000000000000";
const FREE: ApiCallCost = { kind: "none" };
const UNKNOWN: ApiCallCost = { kind: "unknown" };
const PAID: ApiCallCost = {
  kind: "payment",
  receipt: { transaction: "TEST-TRANSACTION", network: "xrpl:0", asset: RLUSD, amount: "0.01" },
};
const PAID_TEXT = "paid 0.01 RLUSD on xrpl:0";

function call(cost: ApiCallCost, ok = true, path = PATH): ApiCall {
  return { path, ok, cost };
}

function credits(remaining: Readonly<Record<string, string>>): ApiCallCost {
  return { kind: "credits", remaining };
}

const BUDGET: SharedSessionBudget = { limit: "0.5", spent: () => "0.01" };

/** A receipt line: the path, dots to the width with a space on each side, and the cost. */
function receiptLine(path: string, cost: string, width = W): string {
  const dots = width - 2 - path.length - cost.length - 2;
  return `  ${path} ${".".repeat(dots)} ${cost}`;
}

const OPTIONS: readonly OptionView[] = [
  {
    number: 1,
    id: "solana.fees",
    title: "Solana priority fees",
    network: "solana",
    plan: [{ route: "/v1/solana/fees", cost: "no charge" }],
  },
  {
    number: 2,
    id: "xrpl.fee",
    title: "XRPL fee tiers and congestion",
    network: "xrpl",
    plan: [
      { route: "/v1/xrpl/fee", cost: "no charge" },
      { route: "/v1/xrpl/network/health", cost: "cost not known" },
    ],
  },
];

const HINT = "↑↓ move · 1-2 · enter · esc";

function frameRows(highlighted: number): readonly string[] {
  const mark = (index: number): string => (index === highlighted ? "› " : "  ");
  return [
    `${mark(0)}1  Solana priority fees · solana`,
    "       /v1/solana/fees no charge",
    `${mark(1)}2  XRPL fee tiers and congestion · xrpl`,
    "       /v1/xrpl/fee no charge",
    "       /v1/xrpl/network/health cost not known",
    `${mark(2)}   None of these`,
  ];
}

describe("Width", () => {
  it("is the terminal's columns between 40 and 72, and 72 when unknown", () => {
    expect(widthOf(undefined)).toBe(72);
    expect(widthOf(30)).toBe(40);
    expect(widthOf(40)).toBe(40);
    expect(widthOf(50)).toBe(50);
    expect(widthOf(72)).toBe(72);
    expect(widthOf(100)).toBe(72);
  });
});

describe("Header text", () => {
  it.each(DEPTHS)(
    "names the agent, the networks, the tier, the profile and the mode at %s",
    (depth) => {
      expect(stripVTControlCharacters(headerText(depth, W, BOTH))).toBe(HEADER);
      const market = {
        networks: ["xrpl"],
        tier: "pro",
        profile: "market",
        mode: "balanced",
      } as const;
      expect(stripVTControlCharacters(headerText(depth, W, market))).toBe(
        "criptonlabs agent  xrpl · pro tier · market · balanced",
      );
    },
  );

  it.each(DEPTHS)("puts the name in bold white and the rest in muted at %s", (depth) => {
    const raw = headerText(depth, W, BOTH);
    expect(raw).toContain(paint(depth, "white", "criptonlabs agent", { bold: true }));
    expect(raw).toContain(fgOf(depth, "muted"));
  });

  it.each(DEPTHS)("cuts the text at the last whole part that fits, then ... at %s", (depth) => {
    const cut = (width: number): string => stripVTControlCharacters(headerText(depth, width, BOTH));
    expect(cut(40)).toBe("criptonlabs agent  xrpl + solana ...");
    expect(cut(57)).toBe("criptonlabs agent  xrpl + solana · free tier ...");
    expect(cut(58)).toBe("criptonlabs agent  xrpl + solana · free tier · general ...");
    expect(cut(64)).toBe("criptonlabs agent  xrpl + solana · free tier · general ...");
    expect(cut(HEADER.length)).toBe(HEADER);
  });
});

describe("Orbi block", () => {
  it.each(DEPTHS)("puts a side line beside each of the first three rows at %s", (depth) => {
    const lines = orbiBlock(depth, "idle", ["first", "second", "third"]);
    expect(plain(lines)).toEqual([
      `   ▄▄████▄▄   first`,
      `  ██▀ ▄▀▀▄    second`,
      `  ██▄ ▀▀▀▀    third`,
      `   ▀▀████▀▀`,
    ]);
    expect(startsWithOrbi(lines, depth, "idle")).toBe(true);
  });

  it.each(DEPTHS)("leaves no trailing spaces on a row without a side line at %s", (depth) => {
    const lines = plain(orbiBlock(depth, "done", ["first", "second"]));
    expect(lines).toEqual(orbiLines("done", ["first", "second"]));
    expect(lines.filter((line) => line.endsWith(" "))).toEqual([]);
  });
});

describe("Start banner", () => {
  const ready = (networks: readonly NetworkId[], chat: boolean): Status => ({
    kind: "ready",
    networks,
    chat,
    messages: EN,
  });

  it.each(DEPTHS)(
    "[5.4a] shows the idle Orbi, the header, the ready status, the chat hint and a rule at %s",
    (depth) => {
      const header = headerText(depth, W, BOTH);
      const lines = startBanner(depth, W, { header, status: ready(["xrpl", "solana"], true) });
      expect(plain(lines)).toEqual([
        ...orbiLines("idle", [
          HEADER,
          "Ready. Ask me about XRPL and Solana.",
          "/help for commands · Ctrl+D to quit",
        ]),
        rule(W),
      ]);
      expect(startsWithOrbi(lines, depth, "idle")).toBe(true);
      expect(lines[2]).toContain(paint(depth, "muted", "/help for commands · Ctrl+D to quit"));
      expect(lines[4]).toContain(fgOf(depth, "muted"));
    },
  );

  it("names each network in the ready status", () => {
    const status = (networks: readonly NetworkId[]): string | undefined =>
      plain(startBanner("truecolor", W, { header: "h", status: ready(networks, true) }))[1];
    expect(status(["xrpl"])).toBe(orbiLines("idle", ["h", "Ready. Ask me about XRPL."])[1]);
    expect(status(["solana"])).toBe(orbiLines("idle", ["h", "Ready. Ask me about Solana."])[1]);
  });

  it("[5.4a] shows the Spanish ready status, banner hint and next hint from the Spanish messages", () => {
    const status: Status = {
      kind: "ready",
      networks: ["xrpl", "solana"],
      chat: true,
      messages: ES,
    };
    const banner = plain(startBanner("truecolor", W, { header: "h", status }));
    expect(banner).toEqual([
      ...orbiLines("idle", [
        "h",
        "Listo. Pregúntame sobre XRPL y Solana.",
        "/help para los comandos · Ctrl+D para salir",
      ]),
      rule(W),
    ]);
    const done: Status = { kind: "done", calls: [], chat: true, messages: ES };
    const block = plain(
      turnBlock("truecolor", W, { header: "h", status: done, plan: PLAN, steps: [] }),
    );
    expect(block.slice(0, 4)).toEqual(
      orbiLines("done", [
        "h",
        "Done · no API requests",
        "Haz otra pregunta, /help, o Ctrl+D para salir",
      ]),
    );
  });

  it("has no hint for a command-line question, and a rule of the width", () => {
    const lines = plain(startBanner("basic", 40, { header: "h", status: ready(["xrpl"], false) }));
    expect(lines).toEqual([...orbiLines("idle", ["h", "Ready. Ask me about XRPL."]), rule(40)]);
  });
});

describe("Turn block", () => {
  const steps = (depth: Depth): readonly string[] => [stepLine(depth, "running", "xrpl_fee")];
  const working = (stopping: boolean): Status => ({
    kind: "working",
    step: 1,
    steps: 2,
    tool: "xrpl_fee",
    stopping,
    messages: EN,
  });

  it.each(DEPTHS)(
    "shows the working Orbi, the step, the plan and the running step at %s",
    (depth) => {
      const header = headerText(depth, W, BOTH);
      const lines = turnBlock(depth, W, {
        header,
        status: working(false),
        plan: PLAN,
        steps: steps(depth),
      });
      expect(plain(lines)).toEqual([
        ...orbiLines("working", [
          HEADER,
          "Working · step 1 of 2 · xrpl_fee",
          "Ctrl+C stops after this step",
        ]),
        "",
        `Plan ${rule(W - 5)}`,
        ...PLAN_LINES,
        "  ◐ xrpl_fee: running",
      ]);
      expect(startsWithOrbi(lines, depth, "working")).toBe(true);
      expect(lines[1]).toContain(paint(depth, "progress", "Working"));
    },
  );

  it.each(DEPTHS)("says it stops after this step once a stop is asked at %s", (depth) => {
    const lines = turnBlock(depth, W, {
      header: "h",
      status: working(true),
      plan: PLAN,
      steps: [],
    });
    expect(plain(lines).slice(0, 4)).toEqual(
      orbiLines("working", ["h", "Working · step 1 of 2 · xrpl_fee", "Stopping after this step"]),
    );
  });

  it.each(DEPTHS)(
    "[5.4a] shows the done Orbi, the requests and their cost after an answer at %s",
    (depth) => {
      const ok = stepLine(depth, "ok", "xrpl_fee", "xrpl_fee: ok");
      const status: Status = { kind: "done", calls: [call(FREE)], chat: true, messages: EN };
      const lines = turnBlock(depth, W, { header: "h", status, plan: PLAN, steps: [ok] });
      expect(plain(lines)).toEqual([
        ...orbiLines("done", [
          "h",
          "Done · 1 request · no charge",
          "Ask another question, /help, or Ctrl+D to quit",
        ]),
        "",
        `Plan ${rule(W - 5)}`,
        ...PLAN_LINES,
        "  ● xrpl_fee: ok",
      ]);
      expect(startsWithOrbi(lines, depth, "done")).toBe(true);
      expect(lines[1]).toContain(paint(depth, "brand", "Done"));
    },
  );

  it("gives no hint after a command-line question", () => {
    const status: Status = { kind: "done", calls: [call(FREE)], chat: false, messages: EN };
    const lines = turnBlock("truecolor", W, { header: "h", status, plan: PLAN, steps: [] });
    expect(plain(lines).slice(0, 4)).toEqual(
      orbiLines("done", ["h", "Done · 1 request · no charge"]),
    );
  });

  it.each(DEPTHS)("escapes a hostile asset and denomination in the totals at %s", (depth) => {
    const hostile = `X${String.fromCodePoint(0x1b)}[31m${String.fromCodePoint(0x9b)}${String.fromCodePoint(0x202e)}\nY`;
    const paid: ApiCallCost = {
      kind: "payment",
      receipt: {
        transaction: "TEST-TRANSACTION",
        network: "xrpl:0",
        asset: hostile,
        amount: "0.01",
      },
    };
    const status: Status = {
      kind: "done",
      calls: [call(paid), call(credits({ [hostile]: "1" }))],
      chat: false,
      creditsBefore: { [hostile]: "2" },
      messages: EN,
    };
    // Wide enough that the side line is not cut.
    const lines = turnBlock(depth, 200, { header: "h", status, plan: PLAN, steps: [] });
    const text = lines.join("\n");
    const shown = stripVTControlCharacters(lines[1] ?? "");
    expect(sequencesOf(text).filter((sequence) => !UI_SEQUENCES.has(sequence))).toEqual([]);
    expect(escapeCount(text)).toBe(sequencesOf(text).length);
    expect(text).not.toMatch(/[\u0080-\u009f\p{Bidi_Control}]/u);
    expect(shown).toContain("paid 0.01 X\\u001b[31m\\u009b\\u202e Y");
    expect(shown).toContain("credits X\\u001b[31m\\u009b\\u202e Y 1");
  });

  it("counts the requests and gives the turn's totals, as the receipt's", () => {
    const calls = [call(FREE), call(PAID), call(PAID)];
    const status: Status = { kind: "done", calls, chat: false, messages: EN };
    const lines = plain(turnBlock("truecolor", W, { header: "h", status, plan: PLAN, steps: [] }));
    expect(lines[1]).toBe(orbiLines("done", ["h", "Done · 3 requests · paid 0.02 RLUSD"])[1]);
    const none: Status = { kind: "done", calls: [], chat: false, messages: EN };
    const empty = plain(
      turnBlock("truecolor", W, { header: "h", status: none, plan: PLAN, steps: [] }),
    );
    expect(empty[1]).toBe(orbiLines("done", ["h", "Done · no API requests"])[1]);
  });

  it.each(DEPTHS)(
    "[5.4a] shows the idle Orbi and a muted Done after a refused or failed outcome at %s",
    (depth) => {
      const failed = stepLine(depth, "failed", "xrpl_fee", "xrpl_fee: network-error");
      const status: Status = {
        kind: "ended",
        calls: [call(FREE, false)],
        chat: true,
        messages: EN,
      };
      const lines = turnBlock(depth, W, { header: "h", status, plan: PLAN, steps: [failed] });
      expect(plain(lines)).toEqual([
        ...orbiLines("idle", [
          "h",
          "Done · 1 request · no charge",
          "Ask another question, /help, or Ctrl+D to quit",
        ]),
        "",
        `Plan ${rule(W - 5)}`,
        ...PLAN_LINES,
        "  ○ xrpl_fee: network-error",
      ]);
      expect(startsWithOrbi(lines, depth, "idle")).toBe(true);
      expect(lines[1]).toContain(paint(depth, "muted", "Done"));
      expect(lines[1]).not.toContain(paint(depth, "brand", "Done"));
    },
  );
});

describe("Live redraw", () => {
  it("redraws only the last thing written, with a known height, that fits in rows - 1", () => {
    // A terminal of W columns and a block whose widest line is W: only the rows decide.
    const block = (lastWritten: boolean, height: number) => ({
      lastWritten,
      height,
      widest: W,
      ownGlyphs: true,
    });
    const terminal = (rows: number | undefined) => ({ rows, columns: W });
    expect(redrawable(block(true, 10), terminal(40), W)).toBe(true);
    expect(redrawable(block(true, 39), terminal(40), W)).toBe(true);
    expect(redrawable(block(true, 40), terminal(40), W)).toBe(false);
    expect(redrawable(block(true, 41), terminal(40), W)).toBe(false);
    expect(redrawable(block(true, 10), terminal(undefined), W)).toBe(false);
    expect(redrawable(block(false, 10), terminal(40), W)).toBe(false);
  });

  it("never redraws a block with a character other than the view's own glyphs", () => {
    const terminal = { rows: 40, columns: W };
    const block = { lastWritten: true, height: 10, widest: W };
    expect(redrawable({ ...block, ownGlyphs: true }, terminal, W)).toBe(true);
    expect(redrawable({ ...block, ownGlyphs: false }, terminal, W)).toBe(false);
    // Every caller says whether the block holds only the view's own glyphs.
    expectTypeOf<Pick<Parameters<typeof redrawable>[0], "ownGlyphs">>().toEqualTypeOf<{
      readonly ownGlyphs: boolean;
    }>();
  });

  it("goes back up the old height and writes each line over an erased one", () => {
    expect(redraw(5, ["a", "b"])).toBe("\r\u001b[5A\u001b[2Ka\n\u001b[2Kb\n");
    expect(redraw(1, ["only"])).toBe("\r\u001b[1A\u001b[2Konly\n");
  });

  it.each(DEPTHS)(
    "holds no other sequence than the cursor up, erase line and the palette's at %s",
    (depth) => {
      const block = turnBlock(depth, W, {
        header: headerText(depth, W, BOTH),
        status: {
          kind: "working",
          step: 1,
          steps: 2,
          tool: "xrpl_fee",
          stopping: false,
          messages: EN,
        },
        plan: PLAN,
        steps: [stepLine(depth, "running", "xrpl_fee")],
      });
      const text = redraw(5, block);
      const allowed = new Set([...UI_SEQUENCES, "\u001b[5A"]);
      expect(sequencesOf(text).filter((sequence) => !allowed.has(sequence))).toEqual([]);
      expect(escapeCount(text)).toBe(sequencesOf(text).length);
      expect(text).not.toContain("\u001b[0J");
      expect(text).not.toContain("\u001b[J");
    },
  );
});

describe("Section heading", () => {
  it.each(DEPTHS)("writes the name and a rule to the width at %s", (depth) => {
    expect(stripVTControlCharacters(sectionHeading(depth, W, "Plan"))).toBe(`Plan ${rule(W - 5)}`);
    expect(stripVTControlCharacters(sectionHeading(depth, 40, "Answer"))).toBe(
      `Answer ${rule(33)}`,
    );
    expect(stripVTControlCharacters(sectionHeading(depth, 50, "Cost"))).toBe(`Cost ${rule(45)}`);
    const raw = sectionHeading(depth, W, "Plan");
    expect(raw.startsWith(fgOf(depth, "muted"))).toBe(true);
    expect(raw).not.toContain(fgOf(depth, "white"));
    expect(raw).not.toContain(paint(depth, "white", "Plan", { bold: true }));
  });

  it("gives the heading, the summary and a line per route", () => {
    expect(plain(planSection("truecolor", W, PLAN))).toEqual([
      `Plan ${rule(W - 5)}`,
      ...PLAN_LINES,
    ]);
  });

  it.each(DEPTHS)("mutes each route's cost at %s", (depth) => {
    const lines = planSection(depth, W, PLAN);
    expect(lines[2]).toContain(paint(depth, "muted", "no charge"));
  });

  it("gives a line per input, the names padded to the longest", () => {
    const plan: PlanView = {
      ...PLAN,
      inputs: [
        ["address", "rTestAddress"],
        ["limit", "5"],
      ],
    };
    expect(plain(planSection("truecolor", W, plan)).slice(-2)).toEqual([
      "  address  rTestAddress",
      "  limit    5",
    ]);
  });

  it("splits the summary at its separators into as few lines as fit the columns", () => {
    const at = (columns: number): readonly string[] =>
      plain(planSection("truecolor", Math.min(W, columns), PLAN, columns)).slice(1, -2);
    expect(at(67)).toEqual([PLAN_LINES[0]]);
    expect(at(66)).toEqual([
      "  xrpl.fee · XRPL fee tiers and congestion · xrpl",
      "  chosen by rules",
    ]);
    expect(at(45)).toEqual([
      "  xrpl.fee · XRPL fee tiers and congestion",
      "  xrpl · chosen by rules",
    ]);
    expect(at(41)).toEqual([
      "  xrpl.fee",
      "  XRPL fee tiers and congestion · xrpl",
      "  chosen by rules",
    ]);
  });

  it("checks the padded route lines, not each route and cost alone", () => {
    // Alone, each pair fits 50 columns; padded to the longest route, the first is 60 wide.
    const cost = "credits: EUR 0.01, USD 0.02; x";
    const plan: PlanView = {
      ...PLAN,
      routes: [
        { route: "/v1/xrpl/fee", cost },
        { route: "/v1/xrpl/payment-readiness", cost: "no charge" },
      ],
    };
    expect(`  /v1/xrpl/fee  ${cost}`.length).toBeLessThanOrEqual(50);
    expect(`  ${"/v1/xrpl/fee".padEnd(26)}  ${cost}`.length).toBeGreaterThan(50);
    expect(plain(planSection("truecolor", 50, plan)).slice(-4)).toEqual([
      "  /v1/xrpl/fee",
      `    ${cost}`,
      "  /v1/xrpl/payment-readiness",
      "    no charge",
    ]);
  });

  it("moves every cost under its route when any route and its cost do not fit", () => {
    const long = "credits: EUR 0.0211, USD 0.0243; per call: 0.0268 RLUSD";
    const plan: PlanView = {
      ...PLAN,
      routes: [
        { route: "/v1/xrpl/fee", cost: "no charge" },
        { route: "/v1/xrpl/payment-readiness", cost: long },
      ],
    };
    expect(plain(planSection("truecolor", W, plan)).slice(2)).toEqual([
      "  /v1/xrpl/fee",
      "    no charge",
      "  /v1/xrpl/payment-readiness",
      `    ${long}`,
    ]);
  });

  it("puts the cost on the next line, indented 4, when the route and its cost do not fit", () => {
    const cost = "credits: EUR 0.01; per call: 0.02 RLUSD";
    const route = "/v1/xrpl/payment-readiness";
    const plan: PlanView = { ...PLAN, routes: [{ route, cost }] };
    const pair = `  ${route}  ${cost}`;
    expect(plain(planSection("truecolor", pair.length, plan)).slice(2)).toEqual([pair]);
    expect(plain(planSection("truecolor", pair.length - 1, plan)).slice(2)).toEqual([
      `  ${route}`,
      `    ${cost}`,
    ]);
  });
});

describe("Step lines", () => {
  it.each(DEPTHS)("marks each step's state in its role at %s", (depth) => {
    const cases = [
      {
        line: stepLine(depth, "running", "xrpl_fee"),
        text: "  ◐ xrpl_fee: running",
        mark: paint(depth, "progress", "◐"),
      },
      {
        line: stepLine(depth, "stopping", "xrpl_fee"),
        text: "  ◐ xrpl_fee: running · stopping after this step",
        mark: paint(depth, "progress", "◐"),
      },
      {
        line: stepLine(depth, "ok", "xrpl_fee", "xrpl_fee: ok"),
        text: "  ● xrpl_fee: ok",
        mark: paint(depth, "brand", "●"),
      },
      {
        line: stepLine(depth, "ok", "xrpl_fee", `xrpl_fee: ok (${PAID_TEXT})`),
        text: `  ● xrpl_fee: ok (${PAID_TEXT})`,
        mark: paint(depth, "brand", "●"),
      },
      {
        line: stepLine(depth, "failed", "xrpl_fee", "xrpl_fee: network-error"),
        text: "  ○ xrpl_fee: network-error",
        mark: paint(depth, "failed", "○"),
      },
    ];
    for (const { line, text, mark } of cases) {
      expect(stripVTControlCharacters(line)).toBe(text);
      expect(line).toContain(mark);
    }
    expect(stepLine(depth, "running", "xrpl_fee")).toContain(paint(depth, "progress", "running"));
  });
});

describe("Menu frame", () => {
  it.each(DEPTHS)(
    "lists each option with its routes and costs, then None of these, at %s",
    (depth) => {
      const lines = menuFrame(depth, W, OPTIONS, 0);
      expect(plain(lines)).toEqual([`Pick a question type  ${HINT}`, ...frameRows(0)]);
      expect(lines[1]).toContain(paint(depth, "brand", "Solana priority fees", { bold: true }));
      expect(lines[3]).not.toContain(fgOf(depth, "brand"));
    },
  );

  it("highlights the second option and None of these", () => {
    expect(plain(menuFrame("truecolor", W, OPTIONS, 1))).toEqual([
      `Pick a question type  ${HINT}`,
      ...frameRows(1),
    ]);
    expect(plain(menuFrame("basic", W, OPTIONS, 2))).toEqual([
      `Pick a question type  ${HINT}`,
      ...frameRows(2),
    ]);
  });

  it("puts the hint on its own line when the heading line would pass the width", () => {
    const heading = `Pick a question type  ${HINT}`;
    expect(plain(menuFrame("truecolor", 40, OPTIONS, 0))).toEqual([
      "Pick a question type",
      `  ${HINT}`,
      ...frameRows(0),
    ]);
    expect(plain(menuFrame("truecolor", heading.length, OPTIONS, 0))[0]).toBe(heading);
    expect(plain(menuFrame("truecolor", heading.length - 1, OPTIONS, 0))[0]).toBe(
      "Pick a question type",
    );
  });
});

describe("Menu result", () => {
  it.each(DEPTHS)("closes the menu with the chosen option or none at %s", (depth) => {
    expect(stripVTControlCharacters(menuResult(depth, OPTIONS[1]))).toBe(
      "Pick a question type › 2  XRPL fee tiers and congestion",
    );
    expect(stripVTControlCharacters(menuResult(depth, undefined))).toBe(
      "Pick a question type › none",
    );
  });
});

describe("Cost line", () => {
  it.each(DEPTHS)("gives one line for a free turn, never the receipt, at %s", (depth) => {
    const heading = `Cost ${rule(W - 5)}`;
    const lines = (calls: readonly ApiCall[]): readonly string[] =>
      plain(costLines(depth, W, { calls, creditsBefore: undefined, budget: BUDGET }));
    expect(lines([])).toEqual([heading, "  No API requests."]);
    expect(lines([call(FREE)])).toEqual([heading, "  1 request · no charge"]);
    expect(lines([call(FREE), call(FREE, false)])).toEqual([
      heading,
      "  2 requests · no charge · 1 failed",
    ]);
  });
});

describe("Cost receipt", () => {
  it.each(DEPTHS)("lists each request, then the paid total and the budget left, at %s", (depth) => {
    const calls = [call(FREE), call(PAID), call(FREE, false)];
    expect(plain(costLines(depth, W, { calls, creditsBefore: undefined, budget: BUDGET }))).toEqual(
      [
        `Cost ${rule(W - 5)}`,
        receiptLine(PATH, "no charge"),
        receiptLine(PATH, PAID_TEXT),
        receiptLine(PATH, "failed, no charge"),
        `  ${rule(W - 2)}`,
        "  Paid                 0.01 RLUSD",
        "  Session budget left  0.49",
      ],
    );
  });

  it("gives no budget line without a budget", () => {
    const lines = plain(
      costLines("truecolor", W, { calls: [call(PAID)], creditsBefore: undefined }),
    );
    expect(lines).toEqual([
      `Cost ${rule(W - 5)}`,
      receiptLine(PATH, PAID_TEXT),
      `  ${rule(W - 2)}`,
      "  Paid                 0.01 RLUSD",
    ]);
  });

  it("gives the credits spent and left, and no budget line without a payment", () => {
    const calls = [call(credits({ USD: "4.5" }))];
    const lines = plain(
      costLines("basic", W, { calls, creditsBefore: { USD: "5" }, budget: BUDGET }),
    );
    expect(lines).toEqual([
      `Cost ${rule(W - 5)}`,
      receiptLine(PATH, "prepaid credits"),
      `  ${rule(W - 2)}`,
      "  Credits spent        USD 0.5",
      "  Credits left         USD 4.5",
    ]);
  });

  it("says the credits spent are not known after a cost not known", () => {
    const calls = [call(credits({ USD: "4.5" })), call(UNKNOWN)];
    const lines = plain(costLines("truecolor", W, { calls, creditsBefore: { USD: "5" } }));
    expect(lines).toEqual([
      `Cost ${rule(W - 5)}`,
      receiptLine(PATH, "prepaid credits"),
      receiptLine(PATH, "cost not known"),
      `  ${rule(W - 2)}`,
      "  Credits spent        not known",
      "  Credits left         USD 4.5",
    ]);
  });

  it("gives the receipt for a cost not known alone", () => {
    const lines = plain(
      costLines("truecolor", W, { calls: [call(UNKNOWN)], creditsBefore: undefined }),
    );
    expect(lines).toEqual([
      `Cost ${rule(W - 5)}`,
      receiptLine(PATH, "cost not known"),
      `  ${rule(W - 2)}`,
    ]);
  });

  it("drops the dots when fewer than three fit", () => {
    // At width 40 with "cost not known", a path of 19 characters leaves 3 dots and one of 20 leaves 2.
    const fits = "/v1/pro/xrpl/fee/ab";
    const long = "/v1/pro/xrpl/fee/abc";
    const lines = plain(
      costLines("truecolor", 40, {
        calls: [call(UNKNOWN, true, fits), call(UNKNOWN, true, long)],
        creditsBefore: undefined,
      }),
    );
    expect(lines[1]).toBe(`  ${fits} ... cost not known`);
    expect(lines[2]).toBe(`  ${long} cost not known`);
  });
});

describe("Printable before paint", () => {
  const override = String.fromCodePoint(0x202e);
  const unsafe = printable(`Fee \u001b[31mcheck${override}`);
  const route = printable(`/v1/xrpl/\u001b[31mfee${override}`);
  const option: OptionView = {
    number: 1,
    id: "xrpl.fee",
    title: unsafe,
    network: "xrpl",
    plan: [{ route, cost: "no charge" }],
  };
  const plan: PlanView = { ...PLAN, title: unsafe, routes: [{ route, cost: "no charge" }] };

  it.each(DEPTHS)(
    "shows a server's escape and text-direction characters escaped at %s",
    (depth) => {
      const text = [
        ...menuFrame(depth, W, [option], 0),
        menuResult(depth, option),
        ...planSection(depth, W, plan),
        ...turnBlock(depth, W, {
          header: "h",
          status: { kind: "done", calls: [], chat: true, messages: EN },
          plan,
          steps: [],
        }),
      ].join("\n");
      expect(sequencesOf(text).filter((sequence) => !UI_SEQUENCES.has(sequence))).toEqual([]);
      expect(escapeCount(text)).toBe(sequencesOf(text).length);
      expect(text).not.toContain(override);
      const shown = stripVTControlCharacters(text);
      expect(shown).toContain("Fee \\u001b[31mcheck\\u202e");
      expect(shown).toContain("/v1/xrpl/\\u001b[31mfee\\u202e");
    },
  );
});
