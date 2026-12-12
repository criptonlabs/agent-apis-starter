import { readFileSync } from "node:fs";
import { Wallet } from "xrpl";
import { describe, expect, it, vi } from "vite-plus/test";
import type { CatalogLoader } from "../src/catalog/remote.ts";
import { USAGE } from "../src/cli-args.ts";
import { NO_LLM_LINE } from "../src/llm-settings.ts";
import type { QuestionCatalog, QuestionCatalogResult } from "../src/networks/catalog.ts";
import { xrpl } from "../src/networks/xrpl.ts";
import { NO_CANDIDATE } from "../src/resolve/options.ts";
import type { TerminalOutput } from "../src/ui/view.ts";
import {
  ALL_TYPES,
  API,
  apiPaths,
  apiRequests,
  CHAT_STARTED,
  conclusionOf,
  DEFAULT_MODEL,
  DISCLAIMER,
  FAKE_KEY,
  fakeCreditToken,
  FREE_COST,
  greetingLines,
  helpLines,
  installFetch,
  isOptionalPrompt,
  json,
  listingOf,
  quietTerminal,
  llmRoute,
  missingLine,
  onCredits,
  OPENROUTER_CHAT,
  OPTION_PROMPT,
  optionLine,
  planOf,
  recorded,
  run,
  runWith,
  seen,
  suggested,
  SUMMARY_URL,
  TYPE_HINT,
  typeOf,
  unknownCommandLine,
  useAgentTests,
  useViewEnv,
  XRPL_API,
} from "./helpers/agent-run.ts";
import type { Answer, CostOf, Json, Routes } from "./helpers/agent-run.ts";
import { badRequest, chooses, choosesNone } from "./helpers/fake-llm.ts";
import { stepLabel, valueAt } from "./helpers/modes.ts";
import { indexCost, indexRoute, REQUIREMENTS_PATH } from "./helpers/price-index.ts";
import { xrplSeed } from "./helpers/secrets.ts";

useAgentTests();
useViewEnv();

/** The members of every document, in their order. */
const MEMBERS = [
  "type",
  "network",
  "chosen_by",
  "inputs",
  "plan",
  "conclusion",
  "transaction",
  "fields",
  "responses",
  "calls",
  "credits",
  "invitation",
  "options",
  "missing_inputs",
  "error",
  "disclaimer",
  "suggestions",
  "catalog",
];

/**
 * A document whose members are `null` (`calls` empty, `suggestions` null, `catalog` the bundled
 * one) but those given.
 */
function documentOf(members: Json = {}): Json {
  const empty = Object.fromEntries(MEMBERS.map((name) => [name, null]));
  return { ...empty, calls: [], disclaimer: DISCLAIMER, catalog: "bundled", ...members };
}

/** The bundled catalog as the API would serve it: the same texts, far-future dates. */
function servedCatalog(): QuestionCatalog {
  const raw = readFileSync(`${import.meta.dirname}/../src/catalog/questions.json`, "utf8");
  const catalog = JSON.parse(raw) as QuestionCatalog;
  return { ...catalog, issued_at: "2030-01-01T00:00:00Z", expires_at: "2031-01-01T00:00:00Z" };
}

/** The documents printed on `out`, one per `out` call; each must be one line. */
function documents(): Json[] {
  for (const text of seen.out) expect(text).not.toContain("\n");
  return seen.out.map((text) => JSON.parse(text) as Json);
}

/** The one document of a one-shot run. */
function onlyDocument(): Json {
  const all = documents();
  expect(all).toHaveLength(1);
  return all[0] ?? {};
}

const costText = (cost: CostOf, route: string): string =>
  typeof cost === "string" ? cost : cost(route);

const routesOf = (id: string): string[] => typeOf(id).plan.flatMap((step) => step.routes);

/** The `plan` member of a type: each route with its cost. */
function planMember(id: string, cost: CostOf = FREE_COST): Json[] {
  return routesOf(id).map((route) => ({ route, cost: costText(cost, route) }));
}

/** One option as the document lists it. */
function optionMember(number: number, id: string, cost: CostOf = FREE_COST): Json {
  const { title, network } = typeOf(id);
  return { number, id, title, network, plan: planMember(id, cost) };
}

/** The `fields` member of an answered type over its results. */
function fieldsMember(id: string, results: readonly unknown[]): Json[] {
  const type = typeOf(id);
  return type.fields.map(({ step, path }) => ({
    route: stepLabel(type.plan[step]),
    path,
    value: valueAt(results[step], path) ?? null,
  }));
}

/** An LLM key and an OpenRouter route whose model answers in turn. */
function modelAnswers(...answers: readonly (() => Response)[]): Routes {
  process.env["LLM_API_KEY"] = FAKE_KEY;
  return llmRoute(OPENROUTER_CHAT, ...answers);
}

/** Every run of 8 characters of a value, so a test can tell that nothing of it was printed. */
function runsOf(value: string): string[] {
  return Array.from({ length: Math.max(value.length - 7, 0) }, (_, start) =>
    value.slice(start, start + 8),
  );
}

/** A terminal output of 24-bit color that keeps what is written to it. */
function terminalOf(written: string[]): TerminalOutput {
  return {
    write: (text: string) => written.push(text),
    columns: 80,
    rows: 24,
    getColorDepth: () => 24,
  };
}

const FEE = recorded("xrpl", "fee");
const FEE_ROUTE: Routes = { [`${XRPL_API}/fee`]: json(FEE) };
const FEE_CALL = { path: "/v1/xrpl/fee", ok: true, cost: "no charge" };
const PRO_FEE = `${API}/v1/pro/xrpl/fee`;

/** Two types match it equally: `xrpl.network_health` and `solana.network_health`. */
const TIE = "How is the network health?";
const TIE_OPTIONS = [optionLine(1, "xrpl.network_health"), optionLine(2, "solana.network_health")];
/** The rules find no keyword in it. */
const NO_MATCH = "What can you check for me?";
/** Resolves to `xrpl.account_summary`, whose address is missing. */
const NO_ADDRESS = "account summary please";
// A throwaway address generated in memory.
const ADDRESS = Wallet.generate().classicAddress;
/** Two types match it equally, `xrpl.account_summary` and `xrpl.account_lines`, and it holds an address. */
const TIE_WITH_ADDRESS = `summary lines of ${ADDRESS}`;
const LINES_PATH = `/v1/xrpl/account/${ADDRESS}/lines`;
const LINES_ROUTE: Routes = { [`${API}${LINES_PATH}`]: json(recorded("xrpl", "account_lines")) };

// The payment of the recorded readiness response.
const PAYMENT = {
  source: "rfPKZx9RZZE5HwQPBAw3RbrBoPA3xpCgAW",
  destination: "rL16q76pfGNboFUrUCpggfvubZG662n6Z3",
  asset: "XRP",
  amount: "500",
};
const PREPARE_QUESTION = `prepare unsigned ${PAYMENT.amount} XRP from ${PAYMENT.source} to ${PAYMENT.destination}`;
/** The rules find no type in it; the model names the prepared payment. */
const MOVE = `Move ${PAYMENT.amount} XRP from ${PAYMENT.source} to ${PAYMENT.destination} please`;
const READINESS = recorded("xrpl", "prepare_payment").readiness as Json;
const PREPARE_ROUTES: Routes = {
  [`${XRPL_API}/payment-readiness`]: json(READINESS),
  ...FEE_ROUTE,
};

const LONG_LINE = "Question refused: it has more than 2,000 characters.";
const SEED_LINE =
  "Question refused: it holds what looks like an XRPL family seed. Never paste a secret into a question.";
const QUOTA_INVITATION =
  'The free daily quota is spent. To go on now with pnpm agent, pay per call (see "Pay per call" in README.md), or buy prepaid credits at https://api.criptonlabs.com/credits and set CRIPTON_TIER=pro and CRIPTON_CREDITS_TOKEN in .env. Or wait until 00:00 UTC.';

/** The daily quota refusal, with the offer's top-up URL; the amounts are made up. */
function dailyQuota(): Response {
  const page = "https://example.test/buy";
  const offer = {
    info: {
      bundle_version: "test-table",
      topup_url: `${page}/{id}`,
      assets: { USD: [{ asset: "TESTASSET", network: "xrpl:0" }] },
      bundles: [{ id: "test-small", amount: "2.50", credited_units: "2.50", approx_calls: 40 }],
      client_setup: { guide: `${page}/guide` },
    },
    schema: { type: "object" },
  };
  return Response.json(
    {
      type: "https://api.criptonlabs.com/errors/rate-limited.md",
      title: "Too Many Requests",
      status: 429,
      detail: "Daily free quota exhausted for this IP. Retry after the indicated delay.",
      retry_after_seconds: 3600,
      instance: "/v1/xrpl/fee",
      extensions: { "com.criptonlabs/prepaid-credits": offer },
    },
    { status: 429, headers: { "content-type": "application/problem+json", "retry-after": "3600" } },
  );
}

function unreachable(): Response {
  throw new TypeError("fetch failed");
}

/** A 429 `rate-limited` problem with no offer. */
function rateLimited(): Response {
  return Response.json(
    {
      type: "https://api.criptonlabs.com/errors/rate-limited.md",
      title: "Too Many Requests",
      status: 429,
      detail: "Daily free quota exhausted for this IP. Retry after the indicated delay.",
      retry_after_seconds: 3600,
      instance: "/v1/pro/credits/summary",
    },
    {
      status: 429,
      headers: { "content-type": "application/problem+json", "retry-after": "3600" },
    },
  );
}

/** The credit summary of a wallet with the given made-up units per denomination. */
function summaryRoute(units: Readonly<Record<string, string>>): Routes {
  const pockets = Object.entries(units).map(([denomination, remaining]) => ({
    denomination,
    remaining,
    oldest_lot_expires_at: null,
  }));
  const summary = {
    pockets,
    lots: [],
    usage: [],
    usage_truncated: false,
    usage_complete_from: "2026-09-08",
    meta: { as_of: "2026-10-06T12:00:03.000Z", age_seconds: 0, cache: "miss", stale: false },
  };
  return { [SUMMARY_URL]: json(summary) };
}

/** Prepaid credits from a fake token made for one test. */
function enableCredits(): void {
  Object.assign(process.env, { CRIPTON_TIER: "pro", CRIPTON_CREDITS_TOKEN: fakeCreditToken() });
}

/** The fee answer with its congestion band replaced. */
function feeWithBand(band: string): Answer {
  const congestion = FEE.congestion as Json;
  return json({ ...FEE, congestion: { ...congestion, band } });
}

describe("JSON document of an answered question", () => {
  it("[5.2a] JSON document of an answered question: every member, in order, catalog last", async () => {
    installFetch(FEE_ROUTE);
    const { code } = await run(["--json", "xrpl fee now"]);
    const document = onlyDocument();

    expect(Object.keys(document)).toEqual(MEMBERS);
    expect(document).toEqual(
      documentOf({
        type: "xrpl.fee",
        network: "xrpl",
        chosen_by: "rules",
        inputs: {},
        plan: planMember("xrpl.fee"),
        conclusion: conclusionOf("xrpl.fee"),
        fields: fieldsMember("xrpl.fee", [FEE]),
        calls: [FEE_CALL],
      }),
    );
    expect(code).toBe(0);
  });
});

describe("JSON document names the catalog source", () => {
  const SERVED_CATALOG = servedCatalog();
  const rows: readonly (readonly [string, QuestionCatalogResult | undefined, string])[] = [
    ["the served catalog", { source: "served", catalog: SERVED_CATALOG, skipped: [] }, "served"],
    [
      "the verified cached one",
      { source: "cache", catalog: SERVED_CATALOG, skipped: [], refreshFailure: null },
      "cache",
    ],
    ["a fallback with reason network", { source: "fallback", reason: "network" }, "bundled"],
    ["no catalog load", undefined, "bundled"],
  ];

  it.each(rows)("JSON document names the catalog source: %s", async (_row, result, catalog) => {
    installFetch(FEE_ROUTE);
    const loadCatalog: CatalogLoader | undefined =
      result === undefined ? undefined : async () => result;
    const options = loadCatalog === undefined ? {} : { loadCatalog };
    const { code } = await run(["--json", "xrpl fee now"], [], options);
    const document = onlyDocument();

    expect(Object.keys(document).at(-1)).toBe("catalog");
    expect(document).toEqual(
      documentOf({
        type: "xrpl.fee",
        network: "xrpl",
        chosen_by: "rules",
        inputs: {},
        plan: planMember("xrpl.fee"),
        conclusion: conclusionOf("xrpl.fee"),
        fields: fieldsMember("xrpl.fee", [FEE]),
        calls: [FEE_CALL],
        catalog,
      }),
    );
    expect(code).toBe(0);
  });
});

describe("JSON members of each mode", () => {
  it("JSON members of each mode: minimal gives neither fields nor responses", async () => {
    installFetch(FEE_ROUTE);
    const { code } = await run(["--json", "--mode", "minimal", "xrpl fee now"]);
    const document = onlyDocument();

    expect(document.conclusion).toBe(conclusionOf("xrpl.fee"));
    expect(document.fields).toBeNull();
    expect(document.responses).toBeNull();
    expect(code).toBe(0);
  });

  it("JSON members of each mode: extended gives the raw responses", async () => {
    installFetch(FEE_ROUTE);
    const { code } = await run(["--json", "--mode", "extended", "xrpl fee now"]);
    const document = onlyDocument();

    expect(document.fields).toBeNull();
    expect(document.responses).toEqual([{ route: "/v1/xrpl/fee", value: FEE }]);
    expect(code).toBe(0);
  });
});

describe("JSON document of a prepared transaction and of credits", () => {
  it("[5.2a] JSON document of a prepared transaction: the transaction member, not in the fields", async () => {
    installFetch(PREPARE_ROUTES);
    const { code } = await run(["--json", PREPARE_QUESTION]);
    const document = onlyDocument();
    // What the kit tool returns for the same payment, asked again over the same answers.
    const returned = (await xrpl
      .tools({ onApiCall: () => undefined })
      .xrpl_prepare_payment?.execute(PAYMENT)) as { readonly transaction: unknown };
    const id = "xrpl.prepare_payment";

    expect(document).toEqual(
      documentOf({
        type: id,
        network: "xrpl",
        chosen_by: "rules",
        inputs: PAYMENT,
        plan: planMember(id),
        conclusion: typeOf(id).conclude([returned]),
        transaction: { tool: "xrpl_prepare_payment", value: returned.transaction },
        fields: fieldsMember(id, [returned]),
        calls: [
          { path: "/v1/xrpl/payment-readiness", ok: true, cost: "no charge" },
          { path: "/v1/xrpl/fee", ok: true, cost: "no charge" },
        ],
      }),
    );
    // The inputs in the type's input order.
    expect(Object.keys(document.inputs as Json)).toEqual([
      "source",
      "destination",
      "asset",
      "amount",
    ]);
    expect(JSON.stringify(document.fields)).not.toContain(JSON.stringify(returned.transaction));
    expect(code).toBe(0);
  });

  it("JSON document of credits: spent and left", async () => {
    enableCredits();
    installFetch({
      ...indexRoute(),
      ...summaryRoute({ EUR: "0.3" }),
      [PRO_FEE]: onCredits(FEE, "EUR=0.1"),
    });
    const { code } = await run(["--json", "xrpl fee now"]);
    const document = onlyDocument();

    expect(document.plan).toEqual(planMember("xrpl.fee", indexCost));
    expect(document.calls).toEqual([
      { path: "/v1/pro/xrpl/fee", ok: true, cost: "prepaid credits" },
    ]);
    expect(document.credits).toEqual({ spent: { EUR: "0.2" }, left: { EUR: "0.1" } });
    expect(code).toBe(0);
  });

  it("JSON document of credits: spent not known", async () => {
    enableCredits();
    installFetch({
      ...indexRoute(),
      [SUMMARY_URL]: rateLimited,
      [PRO_FEE]: onCredits(FEE, "EUR=1.5;USD=0"),
    });
    const { code } = await run(["--json", "xrpl fee now"]);

    expect(onlyDocument().credits).toEqual({ spent: null, left: { EUR: "1.5", USD: "0" } });
    expect(code).toBe(0);
  });

  it("JSON document of a turn without credits: credits is null", async () => {
    installFetch(FEE_ROUTE);
    await run(["--json", "xrpl fee now"]);

    expect(onlyDocument().credits).toBeNull();
  });
});

describe("JSON document when a choice is needed", () => {
  it("[5.2a] JSON document when a choice is needed: on the free tier, with no request", async () => {
    installFetch(modelAnswers(choosesNone));
    const { code } = await run(["--json", TIE]);

    expect(onlyDocument()).toEqual(
      documentOf({
        options: [optionMember(1, "xrpl.network_health"), optionMember(2, "solana.network_health")],
      }),
    );
    expect(apiRequests()).toEqual([]);
    expect(code).toBe(2);
  });

  it("[5.2a] JSON document when a choice is needed: on the pro tier, only the price index read", async () => {
    process.env.CRIPTON_TIER = "pro";
    installFetch({ ...modelAnswers(choosesNone), ...indexRoute() });
    const { code } = await run(["--json", TIE]);
    const [index, ...others] = apiRequests();

    expect(onlyDocument()).toEqual(
      documentOf({
        options: [
          optionMember(1, "xrpl.network_health", indexCost),
          optionMember(2, "solana.network_health", indexCost),
        ],
      }),
    );
    expect(others).toEqual([]);
    expect(new URL(index?.url ?? API).pathname).toBe(REQUIREMENTS_PATH);
    expect(index?.headers.has("authorization")).toBe(false);
    expect(index?.headers.has("payment-signature")).toBe(false);
    expect(code).toBe(2);
  });
});

describe("JSON output in a terminal never asks", () => {
  /** Runs with `--json` in a terminal whose input holds `lines`; nothing may go to the terminal or set raw mode. */
  async function inTerminal(argv: readonly string[], lines: readonly string[]) {
    const written: string[] = [];
    const rawModes: boolean[] = [];
    const result = await runWith(
      ["--json", ...argv],
      lines,
      { interactive: true, terminal: terminalOf(written) },
      { rawModes },
    );
    expect(written).toEqual([]);
    expect(rawModes).toEqual([]);
    return result;
  }

  it("[5.2a] JSON output in a terminal never asks: options", async () => {
    installFetch(modelAnswers(choosesNone));
    const { code } = await inTerminal([TIE], ["2"]);

    expect(seen.err).toEqual([...TIE_OPTIONS, TYPE_HINT]);
    expect(onlyDocument()).toEqual(
      documentOf({
        options: [optionMember(1, "xrpl.network_health"), optionMember(2, "solana.network_health")],
      }),
    );
    expect(apiRequests()).toEqual([]);
    expect(code).toBe(2);
  });

  it("[5.2a] JSON output in a terminal never asks: the prepared payment that the model names", async () => {
    installFetch(modelAnswers(chooses("xrpl.prepare_payment", PAYMENT)));
    const { code } = await inTerminal([MOVE], ["1"]);

    expect(seen.err).toEqual([optionLine(1, "xrpl.prepare_payment"), TYPE_HINT]);
    expect(seen.err).not.toContain(OPTION_PROMPT);
    expect(onlyDocument()).toEqual(
      documentOf({ options: [optionMember(1, "xrpl.prepare_payment")] }),
    );
    expect(apiRequests()).toEqual([]);
    expect(code).toBe(2);
  });

  it("[5.2a] JSON output in a terminal never asks: a missing input", async () => {
    const { code } = await inTerminal([NO_ADDRESS], [ADDRESS]);

    expect(seen.err).toEqual([missingLine("xrpl.account_summary", ["address"])]);
    expect(onlyDocument()).toEqual(
      documentOf({
        type: "xrpl.account_summary",
        network: "xrpl",
        chosen_by: "rules",
        inputs: {},
        missing_inputs: ["address"],
      }),
    );
    expect(seen.requests).toEqual([]);
    expect(code).toBe(2);
  });
});

describe("JSON document with no candidate carries suggestions", () => {
  it("[5.2b] JSON document with no candidate carries suggestions: the line as the error, three English questions", async () => {
    const { code } = await run(["--json", NO_MATCH]);

    expect(seen.err).toEqual([NO_LLM_LINE, NO_CANDIDATE]);
    expect(onlyDocument()).toEqual(documentOf({ error: NO_CANDIDATE, suggestions: suggested() }));
    expect(seen.requests).toEqual([]);
    expect(code).toBe(2);
  });

  it("[5.2b] JSON document with no candidate carries suggestions: the same English document under AGENT_LANGUAGE=es in a terminal", async () => {
    process.env.AGENT_LANGUAGE = "es";
    const { code } = await runWith(["--json", NO_MATCH], [], {
      interactive: true,
      terminal: quietTerminal(),
    });

    expect(seen.err).toEqual([NO_LLM_LINE, NO_CANDIDATE]);
    expect(onlyDocument()).toEqual(documentOf({ error: NO_CANDIDATE, suggestions: suggested() }));
    expect(seen.requests).toEqual([]);
    expect(code).toBe(2);
  });

  it("[5.2b] JSON document with no candidate carries suggestions: options keep their English titles under AGENT_LANGUAGE=es in a terminal", async () => {
    process.env.AGENT_LANGUAGE = "es";
    installFetch(modelAnswers(choosesNone));
    const { code } = await runWith(["--json", TIE], [], {
      interactive: true,
      terminal: quietTerminal(),
    });

    expect(seen.err).toEqual([...TIE_OPTIONS, TYPE_HINT]);
    expect(onlyDocument()).toEqual(
      documentOf({
        options: [optionMember(1, "xrpl.network_health"), optionMember(2, "solana.network_health")],
      }),
    );
    expect(code).toBe(2);
  });
});

describe("JSON document of a greeting", () => {
  it("[5.2b] Greeting off a terminal is English: --json gives the English reply on err and one document with suggestions", async () => {
    process.env.AGENT_LANGUAGE = "es";
    const { code } = await run(["--json", "hola"]);

    expect(seen.err).toEqual(greetingLines("en"));
    expect(onlyDocument()).toEqual(documentOf({ suggestions: suggested() }));
    expect(seen.requests).toEqual([]);
    expect(code).toBe(0);
  });
});

describe("JSON chat command prints no document", () => {
  it("[5.2b] JSON chat command prints no document: the help lines on err, one document for the question", async () => {
    installFetch(FEE_ROUTE);
    const { code, out } = await run(["--json"], ["/help", "xrpl fee now", "/exit"]);
    const all = documents();

    expect(out.split("\n")).toHaveLength(1);
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({ type: "xrpl.fee", suggestions: null });
    expect(seen.err.slice(0, 1 + helpLines().length)).toEqual([CHAT_STARTED, ...helpLines()]);
    expect(apiPaths()).toEqual(["/v1/xrpl/fee"]);
    expect(code).toBe(0);
  });

  it.each([
    { question: "/help", lines: () => helpLines(), exit: 0 },
    { question: "/nope", lines: () => [unknownCommandLine()], exit: 2 },
  ])(
    "[5.2b] JSON chat command prints no document: $question on the command line exits $exit",
    async ({ question, lines, exit }) => {
      const { code, out } = await run(["--json", question]);

      expect(out).toBe("");
      expect(seen.err).toEqual(lines());
      expect(seen.requests).toEqual([]);
      expect(code).toBe(exit);
    },
  );
});

describe("[5.2b] JSON document of a question with nothing to answer (D-OP7 B)", () => {
  it("[5.2b] an ESC-only question on the command line with --json prints one document and exits 2", async () => {
    const { code } = await run(["--json", "\u001b"]);

    expect(seen.err).toEqual([]);
    expect(onlyDocument()).toEqual(documentOf());
    expect(seen.requests).toEqual([]);
    expect(code).toBe(2);
  });
});

describe("Optional inputs without a terminal: JSON in a terminal", () => {
  it("[5.2b] Optional inputs without a terminal: --json in a terminal asks nothing, and the plan's only input is the address", async () => {
    installFetch(LINES_ROUTE);
    const written: string[] = [];
    const { code } = await runWith(["--json", `account lines of ${ADDRESS}`], ["", "10", ""], {
      interactive: true,
      terminal: terminalOf(written),
    });

    expect(written).toEqual([]);
    expect(seen.err.filter((line) => isOptionalPrompt(line))).toEqual([]);
    expect(onlyDocument()).toMatchObject({
      type: "xrpl.account_lines",
      inputs: { address: ADDRESS },
    });
    expect(apiPaths()).toEqual([LINES_PATH]);
    expect(code).toBe(0);
  });
});

describe("JSON document of a refused question", () => {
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
  ])("[5.2a] JSON document of a refused question: $name", async ({ question, line }) => {
    const asked = question();
    installFetch({ ...FEE_ROUTE, ...modelAnswers(chooses("xrpl.fee")) });
    const { code, out, err } = await run(["--json", asked]);

    expect(onlyDocument()).toEqual(documentOf({ error: line }));
    expect(seen.err).toEqual([line]);
    expect(
      runsOf(asked.slice("What is the xrpl fee? ".length)).filter((part) =>
        `${out}\n${err}`.includes(part),
      ),
    ).toEqual([]);
    expect(seen.requests).toEqual([]);
    expect(code).toBe(1);
  });
});

describe("JSON document of an LLM failure", () => {
  it("[5.2a] JSON document of an LLM failure: the failure line as the error", async () => {
    installFetch(modelAnswers(badRequest("Bad request")));
    const { code } = await run(["--json", NO_MATCH]);
    const line = `LLM request failed (LLM_BASE_URL=https://openrouter.ai/api/v1, LLM_MODEL=${DEFAULT_MODEL}, HTTP 400): AI_APICallError: Bad request`;

    expect(seen.err).toEqual([line]);
    expect(onlyDocument()).toEqual(documentOf({ error: line }));
    expect(code).toBe(1);
  });
});

describe("JSON document of a failed plan", () => {
  it("[5.2a] JSON document of a failed plan: the code as the error and no conclusion", async () => {
    installFetch({ [`${XRPL_API}/fee`]: unreachable });
    const { code } = await run(["--json", "xrpl fee now"]);
    const document = onlyDocument();

    expect(Object.keys(document)).toEqual(MEMBERS);
    expect(document).toMatchObject({
      type: "xrpl.fee",
      network: "xrpl",
      chosen_by: "rules",
      inputs: {},
      plan: planMember("xrpl.fee"),
      conclusion: null,
      fields: null,
      responses: null,
      invitation: null,
      error: "network-error",
      disclaimer: DISCLAIMER,
    });
    expect(seen.err.at(-1)).toBe("xrpl_fee: network-error");
    expect(code).toBe(1);
  });

  it("[5.2a] JSON document of a failed plan: a rate-limited failure with its invitation", async () => {
    installFetch({ [`${XRPL_API}/fee`]: dailyQuota });
    const { code } = await run(["--json", "xrpl fee now"]);

    expect(onlyDocument()).toEqual(
      documentOf({
        type: "xrpl.fee",
        network: "xrpl",
        chosen_by: "rules",
        inputs: {},
        plan: planMember("xrpl.fee"),
        calls: [{ path: "/v1/xrpl/fee", ok: false, cost: "no charge" }],
        invitation: QUOTA_INVITATION,
        error: "rate-limited",
      }),
    );
    expect(code).toBe(1);
  });
});

describe("JSON keeps err as plain text", () => {
  it("JSON keeps err as plain text: the plan before the first request, then the trace line", async () => {
    installFetch(FEE_ROUTE);
    await run(["--json", "xrpl fee now"]);

    expect(seen.err).toEqual([...planOf("xrpl.fee", "rules"), "xrpl_fee: ok"]);
    expect(seen.errAtRequest).toEqual([planOf("xrpl.fee", "rules").length]);
  });

  it("JSON keeps err as plain text: the option lines and the --type hint", async () => {
    installFetch(modelAnswers(choosesNone));
    await run(["--json", TIE]);

    expect(seen.err).toEqual([...TIE_OPTIONS, TYPE_HINT]);
  });

  it("JSON keeps err as plain text: the line of a missing LLM", async () => {
    await run(["--json", TIE]);

    expect(seen.err).toEqual([NO_LLM_LINE, ...TIE_OPTIONS, TYPE_HINT]);
  });

  it("[5.2a] JSON keeps err as plain text: the chat's first line", async () => {
    installFetch(FEE_ROUTE);
    await run(["--json"], ["xrpl fee now"]);

    expect(seen.err).toEqual([CHAT_STARTED, ...planOf("xrpl.fee", "rules"), "xrpl_fee: ok"]);
  });
});

describe("JSON document is printable", () => {
  it("JSON document is printable: escaped on out, the same value once parsed", async () => {
    const [csi, override, separator] = [0x9b, 0x202e, 0x2028].map((code) =>
      String.fromCodePoint(code),
    );
    const band = `low${csi}mid${override}end${separator}line`;
    installFetch({ [`${XRPL_API}/fee`]: feeWithBand(band) });
    const { code, out } = await run(["--json", "xrpl fee now"]);
    const document = onlyDocument();
    const fields = document.fields as readonly Json[];
    const hostile = { ...FEE, congestion: { ...(FEE.congestion as Json), band } };

    for (const character of [csi, override, separator]) expect(out).not.toContain(character);
    // The conclusion holds the template's escaped text; the field holds the API's value.
    expect(document.conclusion).toBe(typeOf("xrpl.fee").conclude([hostile]));
    expect(document.conclusion).toContain("\\u009b");
    expect(fields.find(({ path }) => path === "congestion.band")?.value).toBe(band);
    expect(code).toBe(0);
  });

  it("Result with escape sequences: in the JSON document", async () => {
    // Clears the screen, writes to the clipboard and reverses the text after it.
    const bidi = String.fromCodePoint(0x202e, 0x2066);
    const band = `\u001b[2J\u001b]52;c;aGk=\u0007One\ttwo\r\nthree ${bidi}`;
    installFetch({ [`${XRPL_API}/fee`]: feeWithBand(band) });
    const { code, out } = await run(["--json", "--mode", "extended", "xrpl fee now"]);
    const hostile = { ...FEE, congestion: { ...(FEE.congestion as Json), band } };

    expect(onlyDocument().responses).toEqual([{ route: "/v1/xrpl/fee", value: hostile }]);
    expect(out).not.toMatch(/[\p{Cc}\p{Bidi_Control}]/u);
    expect(code).toBe(0);
  });

  it("Invisible characters are escaped: in the JSON document", async () => {
    const characters = [0x200b, 0x2060, 0xfeff, 0xad, 0x180e, 0x2028, 0x2029, 0xe0041].map((code) =>
      String.fromCodePoint(code),
    );
    const band = `low${characters.join("")}`;
    installFetch({ [`${XRPL_API}/fee`]: feeWithBand(band) });
    const { code, out } = await run(["--json", "--mode", "extended", "xrpl fee now"]);
    const hostile = { ...FEE, congestion: { ...(FEE.congestion as Json), band } };

    expect(onlyDocument().responses).toEqual([{ route: "/v1/xrpl/fee", value: hostile }]);
    for (const character of characters) expect(out).not.toContain(character);
    expect(code).toBe(0);
  });
});

describe("JSON chat prints one line per question", () => {
  it("JSON chat prints one line per question: none for a blank line", async () => {
    installFetch(FEE_ROUTE);
    const { code, out } = await run(["--json"], ["xrpl fee now", "", "   ", "xrpl fee now"]);
    const all = documents();

    expect(out.split("\n")).toHaveLength(2);
    expect(all).toHaveLength(2);
    for (const document of all) expect(document.type).toBe("xrpl.fee");
    expect(apiPaths()).toEqual(["/v1/xrpl/fee", "/v1/xrpl/fee"]);
    expect(code).toBe(0);
  });

  it("[5.2a] JSON chat prints one line per question: a piped number chooses an option", async () => {
    installFetch(LINES_ROUTE);
    const { code } = await run(["--json"], [TIE_WITH_ADDRESS, "2"]);
    const [options, chosen] = documents();

    expect(documents()).toHaveLength(2);
    expect(options).toEqual(
      documentOf({
        options: [optionMember(1, "xrpl.account_summary"), optionMember(2, "xrpl.account_lines")],
      }),
    );
    expect(chosen).toMatchObject({
      type: "xrpl.account_lines",
      chosen_by: "you",
      inputs: { address: ADDRESS },
      options: null,
      error: null,
    });
    expect(apiPaths()).toEqual([LINES_PATH]);
    expect(code).toBe(0);
  });
});

describe("Help and list ignore --json", () => {
  it.each([
    { name: "--help", argv: ["--json", "--help"], text: () => USAGE },
    { name: "--list", argv: ["--json", "--list"], text: () => listingOf(ALL_TYPES) },
  ])("[5.2a] Help and list ignore --json: $name prints its text", async ({ argv, text }) => {
    const { code, out, err } = await run(argv);

    expect(out).toBe(text());
    expect(err).toBe("");
    expect(seen.requests).toEqual([]);
    expect(code).toBe(0);
  });
});

describe("[5.2a] Output that is not a terminal stays English: --list --json", () => {
  it("[5.2a] prints the English text listing in a terminal under AGENT_LANGUAGE=es", async () => {
    process.env.AGENT_LANGUAGE = "es";
    vi.stubEnv("NO_COLOR", "1");
    const argv = ["--list", "--json"];
    const { code, out, err } = await runWith(argv, [], {
      interactive: true,
      terminal: quietTerminal(),
    });

    expect(out).toBe(listingOf(ALL_TYPES));
    expect(out).toContain("Network (");
    expect(out).not.toContain("Ejemplo:");
    expect(err).toBe("");
    expect(seen.requests).toEqual([]);
    expect(code).toBe(0);
  });
});

describe("[5.2a] Suggestions member", () => {
  it("[5.2a] is null, after the disclaimer and before the catalog, in a document that needs a choice", async () => {
    installFetch(modelAnswers(choosesNone));
    await run(["--json", TIE]);
    const document = onlyDocument();
    const keys = Object.keys(document);

    expect(keys.at(-1)).toBe("catalog");
    expect(keys.indexOf("suggestions")).toBe(keys.indexOf("disclaimer") + 1);
    expect(keys.indexOf("catalog")).toBe(keys.indexOf("suggestions") + 1);
    expect(document.suggestions).toBeNull();
  });

  it("[5.2a] is null in a document of a refused question", async () => {
    await run(["--json", `What is the xrpl fee? ${xrplSeed("ed25519")}`]);
    const document = onlyDocument();

    expect(Object.keys(document)).toEqual(MEMBERS);
    expect(document.suggestions).toBeNull();
  });
});

describe("Refused start prints no document", () => {
  it.each([
    { name: "an unknown flag", argv: ["--json", "--verbose", "xrpl fee now"], names: "--verbose" },
    {
      name: "an unknown --profile",
      argv: ["--json", "--profile", "trading", "xrpl fee now"],
      names: "--profile",
    },
  ])("Refused start prints no document: $name", async ({ argv, names }) => {
    installFetch(FEE_ROUTE);
    const { code, out } = await run(argv);

    expect(seen.err).toHaveLength(1);
    expect(seen.err[0]).toContain(names);
    expect(out).toBe("");
    expect(seen.requests).toEqual([]);
    expect(code).toBe(1);
  });
});
