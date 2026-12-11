import { RLUSD_CURRENCY_HEX, RLUSD_ISSUER } from "@criptonlabs/agent-apis-xrpl";
import { Wallet } from "xrpl";
import { describe, expect, it } from "vite-plus/test";
import { messagesFor } from "../src/dialogue/messages.ts";
import { NO_LLM_LINE } from "../src/llm-settings.ts";
import { optionNumber } from "../src/dialogue/lines.ts";
import { NO_CANDIDATE, optionsOf, optionText, optionView } from "../src/resolve/options.ts";
import type { RouteCost } from "../src/engine/plan.ts";
import { USAGE } from "../src/cli-args.ts";
import {
  ALL_TYPES,
  API,
  apiPaths,
  apiRequests,
  chatRequests,
  CHAT_STARTED,
  answerOf,
  FAKE_KEY,
  fakeCreditToken,
  installFetch,
  json,
  listingOf,
  quietTerminal,
  llmRoute,
  missingLine,
  OPENROUTER_CHAT,
  OPTION_PROMPT,
  optionLine,
  planOf,
  recorded,
  run,
  runInTerminal,
  runWith,
  seen,
  suggested,
  SOLANA_API,
  SUMMARY_URL,
  turnOut,
  TYPE_HINT,
  typeOf,
  useAgentTests,
  XRPL_API,
} from "./helpers/agent-run.ts";
import { chooses, choosesNone } from "./helpers/fake-llm.ts";
import { indexCost, indexRoute, REQUIREMENTS_PATH } from "./helpers/price-index.ts";
import { xrplSeed } from "./helpers/secrets.ts";

useAgentTests();

// Throwaway addresses generated in memory.
const ADDRESS = Wallet.generate().classicAddress;
const OTHER_ADDRESS = Wallet.generate().classicAddress;
const BAD_ADDRESS = `${ADDRESS.slice(0, -1)}${ADDRESS.endsWith("a") ? "b" : "a"}`;

/** Two types match it equally: `xrpl.network_health` and `solana.network_health`. */
const TIE = "How is the network health?";
/** Two types match it equally, `xrpl.account_summary` and `xrpl.account_lines`, and it holds an address. */
const TIE_WITH_ADDRESS = `summary lines of ${ADDRESS}`;
/** Matches no keyword of any type. */
const NO_MATCH = "What can you check for me?";
/** Resolves to `xrpl.account_summary`, whose address is missing. */
const NO_ADDRESS = "account summary please";
/** Matches one keyword of each of more than nine types. */
const MANY = "fee healthy slippage amm summary lines token kind peg arbitrage";
const ADDRESS_PROMPT = "The XRPL account address:";
/** The English message texts (D12). */
const EN = messagesFor("en");
/** The line after a value that is no option's number, of two options. */
const OPTION_FORMAT_2 = EN.text("optionFormat", { count: "2" });
/** The format line of an XRPL classic address, with its example. */
const ADDRESS_FORMAT = EN.formatLine("xrpl-address");

const TIE_OPTIONS = [optionLine(1, "xrpl.network_health"), optionLine(2, "solana.network_health")];
const ADDRESS_OPTIONS = [
  optionLine(1, "xrpl.account_summary"),
  optionLine(2, "xrpl.account_lines"),
];

const FEE_ROUTE = { [`${XRPL_API}/fee`]: json(recorded("xrpl", "fee")) };
const SOLANA_HEALTH_ROUTE = {
  [`${SOLANA_API}/health`]: json(recorded("solana", "network_health")),
};
const LINES_PATH = `/v1/xrpl/account/${ADDRESS}/lines`;
const LINES_ROUTE = { [`${API}${LINES_PATH}`]: json(recorded("xrpl", "account_lines")) };
const SUMMARY_PATH = `/v1/xrpl/account/${ADDRESS}/summary`;
const SUMMARY_ROUTE = { [`${API}${SUMMARY_PATH}`]: json(recorded("xrpl", "account_summary")) };

const LONG_LINE = "Question refused: it has more than 2,000 characters.";
const SEED_LINE =
  "Question refused: it holds what looks like an XRPL family seed. Never paste a secret into a question.";

/** Every run of 8 characters of a value, so a test can tell that nothing of it was printed. */
function runsOf(value: string): string[] {
  return Array.from({ length: Math.max(value.length - 7, 0) }, (_, start) =>
    value.slice(start, start + 8),
  );
}

/** An LLM key and an OpenRouter route whose model answers in turn. */
function modelAnswers(...answers: readonly (() => Response)[]) {
  process.env["LLM_API_KEY"] = FAKE_KEY;
  return llmRoute(OPENROUTER_CHAT, ...answers);
}

describe("Options", () => {
  it("More than nine candidates: the first 9 in catalog order", () => {
    for (const count of [10, 12, ALL_TYPES.length]) {
      expect(optionsOf(ALL_TYPES.slice(0, count))).toEqual(ALL_TYPES.slice(0, 9));
    }
    expect(optionsOf(ALL_TYPES.slice(0, 9))).toEqual(ALL_TYPES.slice(0, 9));
    expect(optionsOf(ALL_TYPES.slice(3, 5))).toEqual(ALL_TYPES.slice(3, 5));
  });

  // [5.5] The option number of a line is `optionNumber` (D1), the one the dialogue uses.
  it("[5.5] a number alone chooses an option of the previous turn", () => {
    expect(optionNumber("1", 2)).toBe(1);
    expect(optionNumber("2", 2)).toBe(2);
  });

  it.each([
    { name: "a number past the options", line: "3" },
    { name: "zero", line: "0" },
    { name: "a negative number", line: "-1" },
    { name: "a decimal", line: "1.0" },
    { name: "a number with words", line: "2 please" },
    { name: "a word", line: "two" },
  ])("[5.5] Number that chooses no option: $name", ({ line }) => {
    expect(optionNumber(line, 2)).toBeUndefined();
  });

  it("[5.5] Number that chooses no option: no options in the previous turn", () => {
    expect(optionNumber("1", 0)).toBeUndefined();
  });

  it("[5.5] Option view: the number, id, title, network and each route with its cost", async () => {
    const cost: RouteCost = async (network, route) => `cost of ${network} ${route}`;
    const type = typeOf("solana.network_health");

    expect(await optionView(2, type, cost)).toEqual({
      number: 2,
      id: "solana.network_health",
      title: "Solana network health",
      network: "solana",
      plan: [{ route: "/v1/solana/health", cost: "cost of solana /v1/solana/health" }],
    });
    expect(optionText(await optionView(2, type, cost))).toBe(
      `2. solana.network_health: Solana network health; solana; /v1/solana/health cost of solana /v1/solana/health`,
    );
  });

  it("names the listing and the forced type when there is no candidate", () => {
    expect(NO_CANDIDATE).toContain("pnpm agent --list");
    expect(NO_CANDIDATE).toContain("--type");
    expect(NO_CANDIDATE).not.toContain("\n");
  });
});

describe("Options in a run", () => {
  it("Options without a terminal", async () => {
    installFetch(modelAnswers(choosesNone));
    const { code, out } = await run([TIE]);

    expect(seen.err).toEqual([...TIE_OPTIONS, TYPE_HINT]);
    expect(out).toBe(turnOut([]));
    expect(apiRequests()).toEqual([]);
    expect(code).toBe(2);
  });

  it("Options without a terminal: on the pro tier, with the index costs", async () => {
    Object.assign(process.env, { CRIPTON_TIER: "pro", CRIPTON_CREDITS_TOKEN: fakeCreditToken() });
    installFetch({ ...modelAnswers(choosesNone), ...indexRoute() });
    const { code, out } = await run([TIE]);
    const [index, ...others] = apiRequests();

    expect(seen.err).toEqual([
      optionLine(1, "xrpl.network_health", indexCost),
      optionLine(2, "solana.network_health", indexCost),
      TYPE_HINT,
    ]);
    expect(out).toBe(turnOut([]));
    // The one request is the price index read, with no credential.
    expect(others).toEqual([]);
    expect(new URL(index?.url ?? API).pathname).toBe(REQUIREMENTS_PATH);
    expect(index?.headers.has("authorization")).toBe(false);
    expect(index?.headers.has("payment-signature")).toBe(false);
    expect(code).toBe(2);
  });

  it("[5.2b] Option chosen by number without colors: `3` gets the line asking for a number from 1 to 2", async () => {
    installFetch({ ...modelAnswers(choosesNone), ...SOLANA_HEALTH_ROUTE });
    // An answer that is not an option's number gets the format line, then is asked again.
    const { code, out } = await runInTerminal([TIE], ["3", "2"], [OPTION_PROMPT]);

    expect(seen.err).toEqual([
      ...TIE_OPTIONS,
      OPTION_PROMPT,
      OPTION_FORMAT_2,
      OPTION_PROMPT,
      ...planOf("solana.network_health", "you"),
      "solana_network_health: ok",
    ]);
    expect(out).toBe(turnOut(answerOf("solana.network_health"), "- /v1/solana/health: no charge"));
    expect(apiPaths()).toEqual(["/v1/solana/health"]);
    expect(code).toBe(0);
  });

  it("the end of the input at the option prompt exits with 2", async () => {
    installFetch(modelAnswers(choosesNone));
    const { code, out } = await runInTerminal([TIE], [], [OPTION_PROMPT]);

    expect(seen.err).toEqual([...TIE_OPTIONS, OPTION_PROMPT]);
    expect(out).toBe(turnOut([]));
    expect(apiRequests()).toEqual([]);
    expect(code).toBe(2);
  });

  it("[5.2a] Option chosen by number in a piped chat", async () => {
    installFetch(LINES_ROUTE);
    const { code, out } = await run([], [TIE_WITH_ADDRESS, "2"]);

    expect(seen.err).toEqual([
      CHAT_STARTED,
      NO_LLM_LINE,
      ...ADDRESS_OPTIONS,
      TYPE_HINT,
      ...planOf("xrpl.account_lines", "you", { address: ADDRESS }),
      "xrpl_account_lines: ok",
    ]);
    expect(out).toBe(
      [turnOut([]), turnOut(answerOf("xrpl.account_lines"), `- ${LINES_PATH}: no charge`)].join(
        "\n",
      ),
    );
    expect(apiPaths()).toEqual([LINES_PATH]);
    expect(code).toBe(0);
  });

  it("[5.2a] Number that chooses no option", async () => {
    installFetch({ ...LINES_ROUTE, ...SUMMARY_ROUTE, ...FEE_ROUTE });
    // `5` follows a turn with two options; `1` follows a turn that was answered.
    const lines = [TIE_WITH_ADDRESS, "5", TIE_WITH_ADDRESS, "xrpl fee now", "1"];
    const { code } = await run([], lines);

    const options = [NO_LLM_LINE, ...ADDRESS_OPTIONS, TYPE_HINT];
    expect(seen.err).toEqual([
      CHAT_STARTED,
      ...options,
      NO_LLM_LINE,
      NO_CANDIDATE,
      ...options,
      ...planOf("xrpl.fee", "rules"),
      "xrpl_fee: ok",
      NO_LLM_LINE,
      NO_CANDIDATE,
    ]);
    expect(apiPaths()).toEqual(["/v1/xrpl/fee"]);
    expect(code).toBe(0);
  });

  it("[5.2b] Question with no candidate: in a terminal, the no-candidate guidance of the command line", async () => {
    const { code, out } = await runInTerminal([NO_MATCH], [], [OPTION_PROMPT]);

    // The no-LLM line first (D-OP7 C), then the block: the line, three suggestions, the command line's line.
    expect(seen.err).toEqual([
      NO_LLM_LINE,
      EN.text("noCandidate"),
      ...suggested().map((question) => `  ${question}`),
      EN.text("noCandidateCommandLine"),
    ]);
    expect(seen.err).not.toContain(NO_CANDIDATE);
    expect(out).toBe(turnOut([]));
    expect(seen.requests).toEqual([]);
    expect(code).toBe(2);
  });

  it("More than nine candidates: the agent shows the first 9", async () => {
    const { code } = await run([MANY]);
    const first = [
      "xrpl.fee",
      "xrpl.network_health",
      "xrpl.slippage",
      "xrpl.amm",
      "xrpl.account_summary",
      "xrpl.account_lines",
      "xrpl.token",
      "xrpl.address_kind",
      "xrpl.peg",
    ];

    expect(seen.err).toEqual([
      NO_LLM_LINE,
      ...first.map((id, index) => optionLine(index + 1, id)),
      TYPE_HINT,
    ]);
    expect(seen.requests).toEqual([]);
    expect(code).toBe(2);
  });
});

describe("Plan shown before the calls", () => {
  it("Plan repeats without the model", async () => {
    installFetch({
      ...modelAnswers(chooses("xrpl.account_summary", { address: ADDRESS })),
      ...SUMMARY_ROUTE,
    });
    await run([`Tell me about ${ADDRESS}`]);
    const byModel = [...seen.err];
    const repeat = byModel.find((line) => line.startsWith("Repeat: pnpm agent "));

    expect(byModel).toEqual([
      ...planOf("xrpl.account_summary", "model", { address: ADDRESS }),
      "xrpl_account_summary: ok",
    ]);
    expect(repeat).toBe(
      `Repeat: pnpm agent --type xrpl.account_summary --input address=${ADDRESS}`,
    );

    // The same plan again, from the printed flags alone, with no LLM key and no LLM request.
    delete process.env.LLM_API_KEY;
    seen.err.length = 0;
    seen.requests.length = 0;
    const argv = (repeat ?? "").slice("Repeat: pnpm agent ".length).split(" ");
    const { code } = await run(argv);

    expect(seen.err).toEqual([
      ...planOf("xrpl.account_summary", "--type", { address: ADDRESS }),
      "xrpl_account_summary: ok",
    ]);
    expect(chatRequests()).toEqual([]);
    expect(apiPaths()).toEqual([SUMMARY_PATH]);
    expect(code).toBe(0);
  });
});

describe("Forced question type and catalog listing", () => {
  it("Forced type runs without the model", async () => {
    installFetch(FEE_ROUTE);
    const { code, out } = await run(["--type", "xrpl.fee"]);

    expect(seen.err).toEqual([...planOf("xrpl.fee", "--type"), "xrpl_fee: ok"]);
    expect(out).toBe(turnOut(answerOf("xrpl.fee"), "- /v1/xrpl/fee: no charge"));
    expect(chatRequests()).toEqual([]);
    expect(code).toBe(0);
  });

  it("sends no LLM request for a forced type whose question would be a tie", async () => {
    installFetch({ ...modelAnswers(), ...SOLANA_HEALTH_ROUTE });
    const { code } = await run(["--type", "solana.network_health", TIE]);

    expect(seen.err).toEqual([
      ...planOf("solana.network_health", "--type"),
      "solana_network_health: ok",
    ]);
    expect(chatRequests()).toEqual([]);
    expect(code).toBe(0);
  });

  it("fills the inputs that --input leaves empty with the question's values", async () => {
    installFetch(LINES_ROUTE);
    const argv = ["--type", "xrpl.account_lines", "--input", "limit=25", `lines of ${ADDRESS}`];
    const { code } = await run(argv);
    const [request] = apiRequests();

    expect(seen.err).toEqual([
      ...planOf("xrpl.account_lines", "--type", { address: ADDRESS, limit: "25" }),
      "xrpl_account_lines: ok",
    ]);
    expect(new URL(request?.url ?? API).searchParams.get("limit")).toBe("25");
    expect(code).toBe(0);
  });

  it("Input value that holds an equals sign", async () => {
    installFetch(LINES_ROUTE);
    const argv = [
      "--type",
      "xrpl.account_lines",
      "--input",
      `address=${ADDRESS}`,
      "--input",
      "marker=a=b",
    ];
    const { code } = await run(argv);
    const [request] = apiRequests();

    expect(seen.err).toEqual([
      ...planOf("xrpl.account_lines", "--type", { address: ADDRESS, marker: "a=b" }),
      "xrpl_account_lines: ok",
    ]);
    expect(seen.err).toContain(`Inputs: address=${ADDRESS}, marker=a=b`);
    expect(new URL(request?.url ?? API).searchParams.get("marker")).toBe("a=b");
    expect(code).toBe(0);
  });

  it.each([
    { name: "an unknown id", argv: ["--type", "xrpl.unknown"], names: "xrpl.unknown" },
    { name: "an unknown input", argv: ["--type", "xrpl.fee", "--input", "nope=1"], names: "nope" },
    { name: "an unknown flag", argv: ["--verbose", "xrpl fee now"], names: "--verbose" },
    { name: "--input without --type", argv: ["--input", `address=${ADDRESS}`], names: "--type" },
    {
      name: "an input value that fails its check",
      argv: ["--type", "xrpl.account_summary", "--input", `address=${BAD_ADDRESS}`],
      names: "address",
    },
    {
      name: "an unknown profile",
      argv: ["--profile", "trading", "xrpl fee now"],
      names: "--profile",
    },
  ])("Forced type that does not exist: $name", async ({ argv, names }) => {
    installFetch({ ...FEE_ROUTE, ...SUMMARY_ROUTE });
    const { code, out } = await run(argv);

    expect(seen.err).toHaveLength(1);
    expect(seen.err[0]).toContain(names);
    expect(out).toBe("");
    expect(seen.requests).toEqual([]);
    expect(code).toBe(1);
  });

  it.each([
    {
      name: "a throwaway seed",
      question: () => `What is the xrpl fee? ${xrplSeed("secp256k1")}`,
      line: SEED_LINE,
    },
    {
      name: "2,001 characters",
      question: () => "What is the xrpl fee? ".padEnd(2001, "x"),
      line: LONG_LINE,
    },
  ])("Forced type question is checked: $name", async ({ question, line }) => {
    const asked = question();
    installFetch(FEE_ROUTE);
    const { code, out, err } = await run(["--type", "xrpl.fee", asked]);
    const tail = asked.slice("What is the xrpl fee? ".length);

    expect(seen.err).toEqual([line]);
    expect(runsOf(tail).filter((part) => `${out}\n${err}`.includes(part))).toEqual([]);
    expect(out).toBe(turnOut([]));
    expect(seen.requests).toEqual([]);
    expect(code).toBe(1);
  });

  it.each([
    {
      name: "a throwaway seed",
      value: () => xrplSeed("ed25519"),
      kind: "an XRPL family seed",
    },
    { name: "the configured LLM key", value: () => FAKE_KEY, kind: "the LLM key" },
  ])("Secret-shaped input value refuses the start: $name", async ({ value, kind }) => {
    Object.assign(process.env, { LLM_API_KEY: FAKE_KEY });
    const secret = value();
    installFetch(LINES_ROUTE);
    const argv = [
      "--type",
      "xrpl.account_lines",
      "--input",
      `address=${ADDRESS}`,
      "--input",
      `marker=${secret}`,
    ];
    const { code, out, err } = await run(argv);

    expect(seen.err).toHaveLength(1);
    expect(seen.err[0]).toContain(kind);
    expect(seen.err[0]).toContain("--input marker");
    expect(runsOf(secret).filter((part) => `${out}\n${err}`.includes(part))).toEqual([]);
    expect(out).toBe("");
    expect(seen.requests).toEqual([]);
    expect(code).toBe(1);
  });

  it("[5.2a] Catalog listing", async () => {
    const { code, out, err } = await run(["--list", "--profile", "operations"]);
    const operations = ALL_TYPES.filter(({ profiles }) => profiles.includes("operations"));

    expect(out).toBe(listingOf(operations));
    expect(out.split("\n")[0]).toBe("Network (9)");
    expect(out.split("\n").filter((line) => !line.startsWith(" "))).toEqual(["Network (9)"]);
    expect(out.split("\n").filter((line) => line.trim().startsWith("Example: "))).toHaveLength(9);
    expect(out).not.toContain("Routes:");
    expect(out).not.toContain("/v1/");
    expect(operations.map(({ id }) => id)).toEqual([
      "xrpl.network_health",
      "xrpl.health_history",
      "xrpl.latest_ledger",
      "xrpl.network_metrics",
      "xrpl.network_history",
      "solana.latest_slot",
      "solana.network_health",
      "solana.health_history",
      "solana.fee_regime",
    ]);
    expect(err).toBe("");
    expect(seen.requests).toEqual([]);
    expect(code).toBe(0);
  });

  it("[5.2a] General profile holds every type", async () => {
    const { code, out } = await run(["--list"]);

    expect(out).toBe(listingOf(ALL_TYPES));
    expect(code).toBe(0);
  });

  it("[5.2a] Catalog listing with routes", async () => {
    const { code, out, err } = await run(["--list", "--routes", "--profile", "stablecoins"]);
    const stablecoins = ALL_TYPES.filter(({ profiles }) => profiles.includes("stablecoins"));

    expect(out).toBe(listingOf(stablecoins, { routes: true }));
    expect(out.split("\n").filter((line) => !line.startsWith(" "))).toEqual(["Stablecoins (6)"]);
    expect(out.split("\n").filter((line) => line.trim().startsWith("Routes: /v1/"))).toHaveLength(
      6,
    );
    expect(err).toBe("");
    expect(seen.requests).toEqual([]);
    expect(code).toBe(0);
  });

  it("[5.2a] Catalog listing with routes names a tool's routes, never its aliases", async () => {
    const { code, out } = await run(["--list", "--routes", "--profile", "operations"]);
    const lines = out.split("\n");
    const at = lines.findIndex((line) => line.trim().startsWith("xrpl.network_health "));

    expect(lines[at + 2]?.trim()).toBe("Routes: /v1/xrpl/network/health");
    expect(lines.filter((line) => line.endsWith("/v1/xrpl/health"))).toEqual([]);
    expect(lines.filter((line) => line.includes("/v1/xrpl/health,"))).toEqual([]);
    expect(code).toBe(0);
  });

  it("[5.2a] Catalog listing in Spanish: in a terminal without colors", async () => {
    Object.assign(process.env, { AGENT_LANGUAGE: "es", NO_COLOR: "1" });
    const argv = ["--list", "--profile", "verification"];
    const { code, out, err } = await runWith(argv, [], {
      interactive: true,
      terminal: quietTerminal(),
    });
    const verification = ALL_TYPES.filter(({ profiles }) => profiles.includes("verification"));

    expect(out).toBe(listingOf(verification, { language: "es" }));
    expect(out.split("\n").filter((line) => !line.startsWith(" "))).toEqual([
      "Cuentas y tokens (1)",
      "Verificación (6)",
    ]);
    expect(out.split("\n").filter((line) => line.trim().startsWith("Ejemplo: "))).toHaveLength(7);
    expect(out).not.toContain("Example:");
    expect(err).toBe("");
    expect(seen.requests).toEqual([]);
    expect(code).toBe(0);
  });

  it("[5.2a] Catalog listing in Spanish: piped, the English listing", async () => {
    process.env.AGENT_LANGUAGE = "es";
    const { code, out } = await run(["--list", "--profile", "verification"]);
    const verification = ALL_TYPES.filter(({ profiles }) => profiles.includes("verification"));

    expect(out).toBe(listingOf(verification));
    expect(out).toContain("Verification (6)");
    expect(code).toBe(0);
  });

  it.each([
    { name: "--routes alone", argv: ["--routes"] },
    { name: "--routes with a question", argv: ["--routes", "xrpl fee now"] },
  ])("[5.2a] Routes flag without the listing: $name", async ({ argv }) => {
    const { code, out, err } = await run(argv);

    expect(err).toBe("--routes needs --list.");
    expect(out).toBe("");
    expect(seen.requests).toEqual([]);
    expect(code).toBe(1);
  });

  it("[5.2a] Help", async () => {
    process.env.CRIPTON_CREDITS_TOKEN = fakeCreditToken();
    installFetch({ [SUMMARY_URL]: json({}) });
    const { code, out, err } = await run(["--help"]);
    const flags = ["--type", "--input", "--profile", "--mode", "--json", "--list", "--routes"];

    expect(out).toBe(USAGE);
    for (const flag of [...flags, "--help"]) {
      expect(out).toContain(flag);
    }
    expect(err).toBe("");
    expect(seen.requests).toEqual([]);
    expect(code).toBe(0);
  });
});

describe("[5.2a] Listing language", () => {
  /** Runs `--list` with `out` a terminal without colors, under the given language settings. */
  async function listInTerminal(env: Readonly<Record<string, string>>): Promise<string> {
    delete process.env.AGENT_LANGUAGE;
    Object.assign(process.env, { NO_COLOR: "1", ...env });
    const { code, out } = await runWith(["--list"], [], {
      interactive: true,
      terminal: quietTerminal(),
    });
    expect(code).toBe(0);
    return out;
  }

  it.each([
    { name: "LANG=es_ES.UTF-8", env: { LANG: "es_ES.UTF-8" }, language: "es" },
    {
      name: "LC_ALL=en_US.UTF-8 with LANG=es_ES.UTF-8",
      env: { LC_ALL: "en_US.UTF-8", LANG: "es_ES.UTF-8" },
      language: "en",
    },
  ] as const)("[5.2a] Language from the locale: --list under $name", async ({ env, language }) => {
    expect(await listInTerminal(env)).toBe(listingOf(ALL_TYPES, { language }));
  });

  it.each([
    {
      name: "AGENT_LANGUAGE=en with LANG=es_ES.UTF-8",
      env: { AGENT_LANGUAGE: "en", LANG: "es_ES.UTF-8" },
      language: "en",
    },
    {
      name: "AGENT_LANGUAGE=es with LC_ALL=en_US.UTF-8",
      env: { AGENT_LANGUAGE: "es", LC_ALL: "en_US.UTF-8" },
      language: "es",
    },
  ] as const)(
    "[5.2a] Language setting wins over the locale: --list under $name",
    async ({ env, language }) => {
      expect(await listInTerminal(env)).toBe(listingOf(ALL_TYPES, { language }));
    },
  );

  it("[5.2a] Output that is not a terminal stays English: --list piped under AGENT_LANGUAGE=es", async () => {
    process.env.AGENT_LANGUAGE = "es";
    const { code, out } = await run(["--list"]);

    expect(out).toBe(listingOf(ALL_TYPES));
    expect(code).toBe(0);
  });
});

describe("Missing inputs", () => {
  it("[5.2b] Missing input asked in a terminal: the format line after a checksum that fails", async () => {
    installFetch(SUMMARY_ROUTE);
    const { code } = await runInTerminal([NO_ADDRESS], [BAD_ADDRESS, ADDRESS], [ADDRESS_PROMPT]);
    const plan = [
      ...planOf("xrpl.account_summary", "rules", { address: ADDRESS }),
      "xrpl_account_summary: ok",
    ];

    // The address whose checksum fails gets the format line with its example, then is asked again.
    expect(seen.err).toEqual([ADDRESS_PROMPT, ADDRESS_FORMAT, ADDRESS_PROMPT, ...plan]);
    expect(seen.err.join("\n")).not.toContain(BAD_ADDRESS);
    expect(apiPaths()).toEqual([SUMMARY_PATH]);
    expect(code).toBe(0);
  });

  it("the end of the input at a missing input's question exits with 2", async () => {
    const { code, out } = await runInTerminal([NO_ADDRESS], [], [ADDRESS_PROMPT]);

    expect(seen.err.at(-1)).toBe(ADDRESS_PROMPT);
    expect(out).toBe(turnOut([]));
    expect(seen.requests).toEqual([]);
    expect(code).toBe(2);
  });

  it("Missing input without a terminal", async () => {
    installFetch(SUMMARY_ROUTE);
    const { code, out } = await run([NO_ADDRESS]);

    expect(seen.err).toEqual([missingLine("xrpl.account_summary", ["address"])]);
    expect(out).toBe(turnOut([]));
    expect(seen.requests).toEqual([]);
    expect(code).toBe(2);
  });

  it("Needed choice exits with 2", async () => {
    const { code } = await run(["How does the order book look?"]);

    expect(seen.err).toEqual([missingLine("xrpl.orderbook", ["base", "quote"])]);
    expect(seen.requests).toEqual([]);
    expect(code).toBe(2);
  });
});

/** The credit summary of a wallet with made-up units. */
const CREDIT_SUMMARY = {
  pockets: [{ denomination: "EUR", remaining: "5", oldest_lot_expires_at: null }],
  lots: [],
  usage: [],
  usage_truncated: false,
  usage_complete_from: "2026-09-08",
  meta: { as_of: "2026-10-06T12:00:03.000Z", age_seconds: 0, cache: "miss", stale: false },
};

describe("Plan precedes the credit summary", () => {
  it.each([
    { name: "a question the rules resolve", argv: ["xrpl fee now"], chosenBy: "rules" as const },
    { name: "a forced type", argv: ["--type", "xrpl.fee"], chosenBy: "--type" as const },
  ])(
    "prints every plan line before the credit summary request: $name",
    async ({ argv, chosenBy }) => {
      Object.assign(process.env, { CRIPTON_TIER: "pro", CRIPTON_CREDITS_TOKEN: fakeCreditToken() });
      installFetch({
        ...indexRoute(),
        [SUMMARY_URL]: json(CREDIT_SUMMARY),
        [`${API}/v1/pro/xrpl/fee`]: json(recorded("xrpl", "fee")),
      });
      const plan = planOf("xrpl.fee", chosenBy, {}, indexCost);
      const { code } = await run(argv);
      const [index] = apiRequests();

      // The price index read, with no credential, is the only request before the first plan line.
      expect(apiPaths()).toEqual([
        REQUIREMENTS_PATH,
        "/v1/pro/credits/summary",
        "/v1/pro/xrpl/fee",
      ]);
      expect(index?.headers.has("authorization")).toBe(false);
      expect(seen.errAtRequest).toEqual([0, plan.length, plan.length]);
      expect(seen.err.slice(0, plan.length)).toEqual(plan);
      expect(code).toBe(0);
    },
  );

  it("prints the plan of a question chosen by the model before the credit summary request", async () => {
    Object.assign(process.env, { CRIPTON_TIER: "pro", CRIPTON_CREDITS_TOKEN: fakeCreditToken() });
    installFetch({
      ...modelAnswers(chooses("xrpl.fee")),
      ...indexRoute(),
      [SUMMARY_URL]: json(CREDIT_SUMMARY),
      [`${API}/v1/pro/xrpl/fee`]: json(recorded("xrpl", "fee")),
    });
    const plan = planOf("xrpl.fee", "model", {}, indexCost);
    const { code } = await run([NO_MATCH]);

    expect(apiPaths()).toEqual([REQUIREMENTS_PATH, "/v1/pro/credits/summary", "/v1/pro/xrpl/fee"]);
    expect(seen.errAtRequest).toEqual([0, plan.length, plan.length]);
    expect(seen.err.slice(0, plan.length)).toEqual(plan);
    expect(code).toBe(0);
  });
});

describe("Repeat line quotes a value for the shell", () => {
  it("quotes a value with a quote and a shell character, and keeps a plain value as it is", async () => {
    installFetch(LINES_ROUTE);
    const { code } = await run([
      "--type",
      "xrpl.account_lines",
      "--input",
      `address=${ADDRESS}`,
      "--input",
      "marker=it's&b",
    ]);
    const [request] = apiRequests();

    expect(seen.err).toContain(
      `Repeat: pnpm agent --type xrpl.account_lines --input address=${ADDRESS} --input marker='it'\\''s&b'`,
    );
    expect(new URL(request?.url ?? API).searchParams.get("marker")).toBe("it's&b");
    expect(code).toBe(0);
  });

  it("repeats a quoted line with the same inputs when its words are read back by a shell", async () => {
    installFetch(LINES_ROUTE);
    await run([
      "--type",
      "xrpl.account_lines",
      "--input",
      `address=${ADDRESS}`,
      "--input",
      "marker=a;b",
    ]);
    const repeat = seen.err.find((line) => line.startsWith("Repeat: ")) ?? "";

    expect(repeat).toBe(
      `Repeat: pnpm agent --type xrpl.account_lines --input address=${ADDRESS} --input marker='a;b'`,
    );
  });
});

describe("Prototype key as an input name", () => {
  it.each(["__proto__", "constructor", "toString", "hasOwnProperty"])(
    "refuses --input %s=x as an unknown input",
    async (name) => {
      installFetch(FEE_ROUTE);
      const { code, out } = await run(["--type", "xrpl.fee", "--input", `${name}=x`]);

      expect(seen.err).toHaveLength(1);
      expect(seen.err[0]).toContain(name);
      expect(out).toBe("");
      expect(seen.requests).toEqual([]);
      expect(code).toBe(1);
    },
  );

  it("refuses the key beside a valid input", async () => {
    installFetch(LINES_ROUTE);
    const argv = [
      "--type",
      "xrpl.account_lines",
      "--input",
      `address=${ADDRESS}`,
      "--input",
      "__proto__=x",
    ];
    const { code } = await run(argv);

    expect(seen.err[0]).toContain("__proto__");
    expect(seen.requests).toEqual([]);
    expect(code).toBe(1);
  });
});

describe("Currency code of a forced preflight", () => {
  const FLAGS = [
    "--type",
    "xrpl.x402_preflight",
    "--input",
    "amount=0.5",
    "--input",
    `payer=${ADDRESS}`,
    "--input",
    `payTo=${OTHER_ADDRESS}`,
  ];
  const PREFLIGHT_ROUTE = {
    [`${XRPL_API}/x402/preflight`]: json(recorded("xrpl", "x402_preflight")),
  };

  it("fills the code and the issuer of RLUSD from the kit's exports", async () => {
    installFetch(PREFLIGHT_ROUTE);
    const { code } = await run([...FLAGS, "--input", "asset=RLUSD"]);
    const [request] = apiRequests();
    const inputs = {
      asset: RLUSD_CURRENCY_HEX,
      amount: "0.5",
      payTo: OTHER_ADDRESS,
      payer: ADDRESS,
      issuer: RLUSD_ISSUER.mainnet,
    };

    expect(seen.err).toEqual([
      ...planOf("xrpl.x402_preflight", "--type", inputs),
      "xrpl_x402_preflight: ok",
    ]);
    expect(request?.url).toContain(RLUSD_ISSUER.mainnet);
    expect(code).toBe(0);
  });

  it("fills the issuer whatever the letter case of the name", async () => {
    installFetch(PREFLIGHT_ROUTE);
    const { code } = await run([...FLAGS, "--input", "asset=rlusd"]);

    expect(seen.err).toContain(
      `Inputs: asset=${RLUSD_CURRENCY_HEX}, amount=0.5, payTo=${OTHER_ADDRESS}, payer=${ADDRESS}, issuer=${RLUSD_ISSUER.mainnet}`,
    );
    expect(code).toBe(0);
  });

  it("leaves the issuer empty for XRP and keeps an issuer that was given", async () => {
    installFetch(PREFLIGHT_ROUTE);
    await run([...FLAGS, "--input", "asset=XRP"]);

    expect(seen.err).toContain(
      `Inputs: asset=XRP, amount=0.5, payTo=${OTHER_ADDRESS}, payer=${ADDRESS}`,
    );

    seen.err.length = 0;
    await run([...FLAGS, "--input", "asset=RLUSD", "--input", `issuer=${OTHER_ADDRESS}`]);

    expect(seen.err).toContain(
      `Inputs: asset=${RLUSD_CURRENCY_HEX}, amount=0.5, payTo=${OTHER_ADDRESS}, payer=${ADDRESS}, issuer=${OTHER_ADDRESS}`,
    );
  });

  it.each([
    "€€€",
    "a/b",
    "US",
    "USDD",
    "0000000000000000000000005852500000000000",
    `USD.${ADDRESS}`,
  ])("refuses the currency code %j before any request", async (asset) => {
    installFetch(PREFLIGHT_ROUTE);
    const { code, out } = await run([...FLAGS, "--input", `asset=${asset}`]);

    expect(seen.err).toHaveLength(1);
    expect(seen.err[0]).toContain("asset");
    expect(out).toBe("");
    expect(seen.requests).toEqual([]);
    expect(code).toBe(1);
  });

  it.each(["USD", "a1?", "xrp", RLUSD_CURRENCY_HEX])(
    "starts with the currency code %j",
    async (asset) => {
      installFetch(PREFLIGHT_ROUTE);
      const { code } = await run([...FLAGS, "--input", `asset=${asset}`]);

      expect(seen.err[0]).toBe("Plan: xrpl.x402_preflight (XRPL x402 payment preflight)");
      expect(code).toBe(0);
    },
  );
});

describe("Network names only filter in a run", () => {
  it("runs `Is the XRP Ledger healthy?` as the network health", async () => {
    installFetch({ [`${XRPL_API}/network/health`]: json(recorded("xrpl", "network_health")) });
    const { code } = await run(["Is the XRP Ledger healthy?"]);

    expect(seen.err[0]).toBe("Plan: xrpl.network_health (XRPL network health)");
    expect(seen.err).toContain("Chosen by: rules");
    expect(code).toBe(0);
  });

  it("gives a forced token type the asset of the question, not the XRP of the network's name", async () => {
    const question = "On the XRP Ledger, what is the token posture of RLUSD?";
    const rlusd = `${RLUSD_CURRENCY_HEX}.${RLUSD_ISSUER.mainnet}`;
    installFetch({ [`${XRPL_API}/token/${rlusd}`]: json(recorded("xrpl", "token")) });
    const { code } = await run(["--type", "xrpl.token", question]);

    expect(seen.err).toContain(`Inputs: asset=${rlusd}`);
    expect(code).toBe(0);
  });
});
