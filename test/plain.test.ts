import { describe, expect, it, vi } from "vite-plus/test";
import { NO_LLM_LINE } from "../src/llm-settings.ts";
import type { TerminalOutput } from "../src/ui/view.ts";
import {
  answerOf,
  apiPaths,
  apiRequests,
  CHAT_STARTED,
  installFetch,
  json,
  OPTION_PROMPT,
  optionLine,
  planOf,
  recorded,
  runWith,
  seen,
  SOLANA_API,
  turnOut,
  TYPE_HINT,
  useAgentTests,
  useViewEnv,
  XRPL_API,
} from "./helpers/agent-run.ts";
import type { Answer, Routes } from "./helpers/agent-run.ts";

useAgentTests();
useViewEnv();

/** The escape byte, the mascot's half and full blocks, and the status marks of the styled view. */
const STYLED = [0x1b, 0x2580, 0x2584, 0x2588, 0x25cf, 0x25d0, 0x25cb, 0x25c9].map((code) =>
  String.fromCodePoint(code),
);

/** The characters of the styled view that a text holds. */
const styledIn = (text: string): string[] => STYLED.filter((character) => text.includes(character));

/** A terminal output of the given color depth that keeps what is written to it. */
function terminalOf(depth: number, written: string[]): TerminalOutput {
  return {
    write: (text: string) => written.push(text),
    columns: 80,
    rows: 24,
    getColorDepth: () => depth,
  };
}

const FEE_ROUTE: Routes = { [`${XRPL_API}/fee`]: json(recorded("xrpl", "fee")) };
const FEE_TURN = turnOut(answerOf("xrpl.fee"), "- /v1/xrpl/fee: no charge");
const FEE_ERR = [...planOf("xrpl.fee", "rules"), "xrpl_fee: ok"];
const SOLANA_HEALTH_ROUTE: Routes = {
  [`${SOLANA_API}/health`]: json(recorded("solana", "network_health")),
};
/** Two types match it equally: `xrpl.network_health` and `solana.network_health`. */
const TIE = "How is the network health?";
const TIE_OPTIONS = [optionLine(1, "xrpl.network_health"), optionLine(2, "solana.network_health")];

/** The fee route, whose answer asks for a stop while its request is in flight. */
function stoppingFee(controller: AbortController): Routes {
  const answer: Answer = () => {
    controller.abort();
    return Response.json(recorded("xrpl", "fee"));
  };
  return { [`${XRPL_API}/fee`]: answer };
}

describe("Piped output is plain", () => {
  it("Piped output is plain: a terminal output given to a run that is not interactive gets nothing", async () => {
    installFetch(FEE_ROUTE);
    const written: string[] = [];
    const { code, out, err } = await runWith(["xrpl fee now"], [], {
      interactive: false,
      terminal: terminalOf(24, written),
    });

    expect(styledIn(`${out}\n${err}`)).toEqual([]);
    expect(written).toEqual([]);
    expect(seen.err).toEqual(FEE_ERR);
    expect(out).toBe(FEE_TURN);
    expect(code).toBe(0);
  });
});

describe("The mascot in a pipe", () => {
  it("[5.2a] The mascot in a pipe: a chat of three turns", async () => {
    installFetch({ ...FEE_ROUTE, ...SOLANA_HEALTH_ROUTE });
    const written: string[] = [];
    const { code, out, err } = await runWith(["  "], ["xrpl fee now", TIE, "2"], {
      interactive: false,
      terminal: terminalOf(24, written),
    });

    expect(styledIn(`${out}\n${err}`)).toEqual([]);
    expect(written).toEqual([]);
    expect(seen.err).toEqual([
      CHAT_STARTED,
      ...FEE_ERR,
      NO_LLM_LINE,
      ...TIE_OPTIONS,
      TYPE_HINT,
      ...planOf("solana.network_health", "you"),
      "solana_network_health: ok",
    ]);
    expect(apiPaths()).toEqual(["/v1/xrpl/fee", "/v1/solana/health"]);
    expect(code).toBe(0);
  });

  it("The mascot in a pipe: a --type run", async () => {
    installFetch(FEE_ROUTE);
    const written: string[] = [];
    const { code, out, err } = await runWith(["--type", "xrpl.fee"], [], {
      interactive: false,
      terminal: terminalOf(24, written),
    });

    expect(styledIn(`${out}\n${err}`)).toEqual([]);
    expect(written).toEqual([]);
    expect(out).toBe(FEE_TURN);
    expect(code).toBe(0);
  });
});

describe("Hex color without a terminal", () => {
  it("Hex color without a terminal: nothing is written to a 24-bit terminal output", async () => {
    const written: string[] = [];
    const { code, out, err } = await runWith([TIE], [], {
      interactive: false,
      terminal: terminalOf(24, written),
    });

    expect(written).toEqual([]);
    expect(`${out}\n${err}`).not.toContain(STYLED[0]);
    expect(seen.err).toEqual([NO_LLM_LINE, ...TIE_OPTIONS, TYPE_HINT]);
    expect(code).toBe(2);
  });
});

describe("Plain view in a terminal without colors", () => {
  it.each([
    { name: "a color depth of 1", depth: 1, noColor: undefined },
    { name: "NO_COLOR=1 with 24-bit color", depth: 24, noColor: "1" },
  ])("Plain view in a terminal without colors: $name", async ({ depth, noColor }) => {
    vi.stubEnv("NO_COLOR", noColor);
    installFetch(SOLANA_HEALTH_ROUTE);
    const written: string[] = [];
    const rawModes: boolean[] = [];
    const { code, out, err } = await runWith(
      [TIE],
      ["2"],
      { interactive: true, terminal: terminalOf(depth, written) },
      { rawModes },
    );

    expect(seen.err).toEqual([
      NO_LLM_LINE,
      ...TIE_OPTIONS,
      OPTION_PROMPT,
      ...planOf("solana.network_health", "you"),
      "solana_network_health: ok",
    ]);
    expect(written).toEqual([]);
    expect(rawModes).toEqual([]);
    expect(styledIn(`${out}\n${err}`)).toEqual([]);
    expect(code).toBe(0);
  });
});

describe("Interrupt without a terminal", () => {
  it("[5.2a] Interrupt without a terminal: the turn ends whole and the next line is not read", async () => {
    const controller = new AbortController();
    installFetch(stoppingFee(controller));
    const { code, out } = await runWith([], ["xrpl fee now", "xrpl fee now"], {
      interactive: false,
      stop: controller.signal,
    });

    // The request in flight completes, and its turn ends with the cost block and the disclaimer.
    expect(seen.err).toEqual([CHAT_STARTED, ...FEE_ERR]);
    expect(out).toBe(FEE_TURN);
    expect(apiPaths()).toEqual(["/v1/xrpl/fee"]);
    expect(code).toBe(0);
  });

  it("Interrupt without a terminal: a command-line question stopped during its step exits with its turn's code", async () => {
    const controller = new AbortController();
    installFetch(stoppingFee(controller));
    const { code, out } = await runWith(["xrpl fee now"], [], {
      interactive: false,
      stop: controller.signal,
    });

    expect(seen.err).toEqual(FEE_ERR);
    expect(out).toBe(FEE_TURN);
    expect(code).toBe(0);
  });

  it("Interrupt without a terminal: a stop at the option prompt ends the turn with 2", async () => {
    installFetch(SOLANA_HEALTH_ROUTE);
    const controller = new AbortController();
    const stopAtPrompt = (line: string): void => {
      if (line === OPTION_PROMPT) controller.abort();
    };
    const { code, out } = await runWith(
      [TIE],
      ["2"],
      { interactive: true, stop: controller.signal },
      { onErr: stopAtPrompt },
    );

    expect(seen.err).toEqual([NO_LLM_LINE, ...TIE_OPTIONS, OPTION_PROMPT]);
    expect(out).toBe(turnOut([]));
    expect(apiRequests()).toEqual([]);
    expect(code).toBe(2);
  });
});
