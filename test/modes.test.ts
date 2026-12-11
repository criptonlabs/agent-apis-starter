import { describe, expect, it } from "vite-plus/test";
import { modeData } from "../src/engine/modes.ts";
import type { PlanOutcome } from "../src/engine/run.ts";
import { xrpl } from "../src/networks/xrpl.ts";
import {
  API,
  apiRequests,
  conclusionOf,
  fakeCreditToken,
  installFetch,
  json,
  recorded,
  run,
  seen,
  SOLANA_API,
  SUMMARY_URL,
  turnOut,
  typeOf,
  useAgentTests,
  XRPL_API,
} from "./helpers/agent-run.ts";
import type { Answer, Json, Routes } from "./helpers/agent-run.ts";
import { modeLines } from "./helpers/modes.ts";
import type { Mode } from "./helpers/modes.ts";

useAgentTests();

const FEE_DATA = recorded("xrpl", "fee");
const FEE_ROUTE: Routes = { [`${XRPL_API}/fee`]: json(FEE_DATA) };
const FEE_FREE = "- /v1/xrpl/fee: no charge";
const FEE_CONCLUSION = conclusionOf("xrpl.fee");
const FEE_TYPE = ["--type", "xrpl.fee"];
// An unknown mode far over the 64 characters that its refusal echoes.
const LONG_MODE = "y".repeat(100_000);
const LONG_MODE_LINE = `Unknown --mode: ${"y".repeat(64)}...`;

// The payment of the recorded readiness response.
const PAYMENT = {
  source: "rfPKZx9RZZE5HwQPBAw3RbrBoPA3xpCgAW",
  destination: "rL16q76pfGNboFUrUCpggfvubZG662n6Z3",
  asset: "XRP",
  amount: "500",
};
const PREPARE_TYPE = [
  "--type",
  "xrpl.prepare_payment",
  ...Object.entries(PAYMENT).flatMap(([name, value]) => ["--input", `${name}=${value}`]),
];
const READINESS_DATA = recorded("xrpl", "prepare_payment").readiness as Json;
const READINESS_PATH = "/v1/xrpl/payment-readiness";
const PREPARE_ROUTES: Routes = {
  [`${API}${READINESS_PATH}`]: json(READINESS_DATA),
  ...FEE_ROUTE,
};
const PREPARE_COSTS = [`- ${READINESS_PATH}: no charge`, FEE_FREE];
/** The one step of `xrpl.prepare_payment`, over three routes. */
const PREPARE_LABEL = "/v1/xrpl/payment-readiness + /v1/xrpl/paths + /v1/xrpl/fee";

const NOT_READY_ROUTES: Routes = {
  [`${API}${READINESS_PATH}`]: json({
    ...READINESS_DATA,
    verdict: "not_ready",
    reasons: ["insufficient_xrp_balance", "destination_not_found"],
    warnings: [],
    checks_failed: [],
  }),
  ...FEE_ROUTE,
};
const NOT_READY =
  "Payment not prepared: not ready. Reasons: insufficient_xrp_balance, destination_not_found. Warnings: none. Checks failed: none.";

/** A server error of the API, as a problem document. */
const serverError: Answer = () =>
  Response.json(
    {
      type: "https://api.criptonlabs.com/errors/test-error.md",
      title: "Test error",
      status: 500,
      detail: "Test error",
      instance: "/v1/test",
    },
    { status: 500, headers: { "content-type": "application/problem+json" } },
  );

/** True for a line that only a mode adds: a field line or the head of a response. */
const isModeLine = (line: string): boolean =>
  line.startsWith("/v1/") || line.startsWith("Response (");

/** What the kit tool returns for the recorded payment, asked again over the same answers. */
async function preparedPayment(): Promise<{ readonly transaction: unknown }> {
  const tool = xrpl.tools({ onApiCall: () => undefined }).xrpl_prepare_payment;
  return (await tool?.execute(PAYMENT)) as { readonly transaction: unknown };
}

/** How many times `part` appears in `text`. */
const occurrences = (text: string, part: string): number => text.split(part).length - 1;

/** How many times `part` appears in the response block of the prepared payment. */
const responseHolds = (returned: unknown, part: string): number =>
  occurrences(JSON.stringify(returned, null, 2), part);

describe("Response modes", () => {
  it.each([
    { name: "a forced type", argv: ["--mode", "minimal", ...FEE_TYPE] },
    { name: "a question", argv: ["--mode", "minimal", "xrpl fee now"] },
    {
      name: "a profile whose default is extended",
      argv: ["--profile", "analyst", "--mode", "minimal", ...FEE_TYPE],
    },
  ])("Minimal mode: $name", async ({ argv }) => {
    installFetch(FEE_ROUTE);
    const { code, out } = await run(argv);

    expect(out).toBe(turnOut([FEE_CONCLUSION], FEE_FREE));
    expect(out.split("\n").filter(isModeLine)).toEqual([]);
    expect(code).toBe(0);
  });

  it.each([
    { name: "a forced type", argv: ["--mode", "balanced", ...FEE_TYPE] },
    {
      name: "a profile whose default is minimal",
      argv: ["--profile", "operations", "--mode", "balanced", ...FEE_TYPE],
    },
  ])("Balanced mode lists the template's fields: $name", async ({ argv }) => {
    installFetch(FEE_ROUTE);
    const { code, out } = await run(argv);

    expect(out).toBe(
      turnOut(
        [
          FEE_CONCLUSION,
          '/v1/xrpl/fee fee.economy_drops: "11"',
          '/v1/xrpl/fee fee.standard_drops: "14"',
          '/v1/xrpl/fee fee.priority_drops: "29"',
          '/v1/xrpl/fee congestion.band: "low"',
          "/v1/xrpl/fee queue_full: false",
        ],
        FEE_FREE,
      ),
    );
    expect(code).toBe(0);
  });

  it("Balanced mode lists the template's fields: a field of each row", async () => {
    installFetch({ [`${XRPL_API}/network/health`]: json(recorded("xrpl", "network_health")) });
    const { code, out } = await run(["--mode", "balanced", "--type", "xrpl.network_health"]);

    expect(out).toBe(
      turnOut(
        [
          conclusionOf("xrpl.network_health"),
          '/v1/xrpl/network/health status: "degraded"',
          "/v1/xrpl/network/health ledger_index: 91234567",
          "/v1/xrpl/network/health median_latency_ms: 87",
          '/v1/xrpl/network/health nodes[].member: ["node-a.example.test","node-b.example.test","node-c.example.test"]',
          '/v1/xrpl/network/health nodes[].state: ["up","down","up"]',
        ],
        "- /v1/xrpl/network/health: no charge",
      ),
    );
    expect(code).toBe(0);
  });

  it("Balanced mode lists the template's fields: a null member prints none", async () => {
    const data = recorded("xrpl", "address_kind");
    const address = String(data.address);
    installFetch({ [`${XRPL_API}/address/${address}/kind`]: json(data) });
    const argv = ["--type", "xrpl.address_kind", "--input", `address=${address}`];
    const { code, out } = await run(["--mode", "balanced", ...argv]);
    const label = "/v1/xrpl/address/{address}/kind";

    expect(data.blackholed).toBeNull();
    expect(out.split("\n").filter((line) => line.startsWith(label))).toEqual([
      `${label} kind: "loan_broker"`,
      `${label} payment_hints: ${JSON.stringify(data.payment_hints)}`,
      `${label} flags.require_dest_tag: false`,
      `${label} flags.deposit_auth: false`,
      `${label} blackholed: none`,
    ]);
    expect(code).toBe(0);
  });

  it("Balanced mode lists the template's fields: a missing member prints none", async () => {
    const data = recorded("xrpl", "token");
    const asset = `${String(data.currency)}.${String(data.issuer)}`;
    installFetch({ [`${XRPL_API}/token/${asset}`]: json(data) });
    const { code, out } = await run([
      "--mode",
      "balanced",
      "--type",
      "xrpl.token",
      "--input",
      `asset=${asset}`,
    ]);

    expect(Object.hasOwn(data, "currency_ascii")).toBe(false);
    expect(out.split("\n")).toContain("/v1/xrpl/token/{asset} currency_ascii: none");
    expect(code).toBe(0);
  });

  it.each([
    { name: "a forced type", argv: ["--mode", "extended", ...FEE_TYPE] },
    {
      name: "a profile whose default is minimal",
      argv: ["--profile", "operations", "--mode", "extended", ...FEE_TYPE],
    },
  ])("Extended mode prints every response: $name", async ({ argv }) => {
    installFetch(FEE_ROUTE);
    const { code, out } = await run(argv);

    expect(out).toBe(
      turnOut(
        [FEE_CONCLUSION, "Response (/v1/xrpl/fee):", JSON.stringify(FEE_DATA, null, 2)],
        FEE_FREE,
      ),
    );
    expect(code).toBe(0);
  });

  it.each(["minimal", "balanced", "extended"] as const)(
    "Label of a step over several routes: %s",
    async (mode: Mode) => {
      installFetch(PREPARE_ROUTES);
      const { code, out } = await run(["--mode", mode, ...PREPARE_TYPE]);
      const returned = await preparedPayment();
      const type = typeOf("xrpl.prepare_payment");
      const pretty = JSON.stringify(returned.transaction, null, 2);
      const compact = JSON.stringify(returned.transaction);
      const transaction = ["Unsigned transaction (xrpl_prepare_payment):", pretty];

      expect(out).toBe(
        turnOut(
          [type.conclude([returned]), ...transaction, ...modeLines(mode, type, [returned])],
          ...PREPARE_COSTS,
        ),
      );
      expect(out.split("Unsigned transaction (")).toHaveLength(2);
      expect(occurrences(out, pretty)).toBe(
        1 + (mode === "extended" ? responseHolds(returned, pretty) : 0),
      );
      expect(occurrences(out, compact)).toBe(
        occurrences(pretty, compact) + (mode === "extended" ? responseHolds(returned, compact) : 0),
      );
      expect(code).toBe(0);
    },
  );

  it("Label of a step over several routes: every field line starts with the label", async () => {
    installFetch(PREPARE_ROUTES);
    const { out } = await run(["--mode", "balanced", ...PREPARE_TYPE]);
    const fields = out.split("\n").filter((line) => line.startsWith("/v1/"));

    expect(fields.map((line) => line.slice(0, line.indexOf(" ", PREPARE_LABEL.length)))).toEqual(
      Array.from({ length: 4 }, () => PREPARE_LABEL),
    );
    expect(fields.map((line) => line.slice(PREPARE_LABEL.length + 1).split(":")[0])).toEqual([
      "readiness.verdict",
      "fee.tier",
      "fee.drops",
      "fee.congestionBand",
    ]);
  });

  it("Label of a step over several routes: the response is under the label", async () => {
    installFetch(PREPARE_ROUTES);
    const { out } = await run(["--mode", "extended", ...PREPARE_TYPE]);

    expect(out.split("\n").filter((line) => line.startsWith("Response ("))).toEqual([
      `Response (${PREPARE_LABEL}):`,
    ]);
  });

  it.each([
    { mode: "balanced", outcome: "a refusal" },
    { mode: "extended", outcome: "a refusal" },
  ])("Modes of a turn that is not answered: $outcome under $mode", async ({ mode }) => {
    installFetch(NOT_READY_ROUTES);
    const { code, out } = await run(["--mode", mode, ...PREPARE_TYPE]);

    expect(out).toBe(turnOut([NOT_READY], `- ${READINESS_PATH}: no charge`));
    expect(out.split("\n").filter(isModeLine)).toEqual([]);
    expect(code).toBe(0);
  });

  it.each([
    { mode: "balanced", outcome: "a failed plan" },
    { mode: "extended", outcome: "a failed plan" },
  ])("Modes of a turn that is not answered: $outcome under $mode", async ({ mode }) => {
    installFetch({ [`${XRPL_API}/fee`]: serverError });
    const { code, out } = await run(["--mode", mode, ...FEE_TYPE]);

    expect(out).toBe(turnOut([], "- /v1/xrpl/fee: failed, no charge"));
    expect(out.split("\n").filter(isModeLine)).toEqual([]);
    expect(code).toBe(1);
  });

  it("Extended mode shows every row of a series", async () => {
    const history = recorded("solana", "health_history");
    const buckets = history.buckets as readonly unknown[];
    installFetch({ [`${SOLANA_API}/health/history`]: json(history) });
    const { code, out } = await run(["--mode", "extended", "--type", "solana.health_history"]);
    const conclusion = conclusionOf("solana.health_history");
    const response = JSON.stringify(history, null, 2);

    expect(buckets.length).toBeGreaterThan(10);
    expect(conclusion).toContain(
      `(last 10 of ${buckets.length} rows shown; --mode extended shows all)`,
    );
    expect(out).toBe(
      turnOut(
        [conclusion, "Response (/v1/solana/health/history):", response],
        "- /v1/solana/health/history: no charge",
      ),
    );
    expect((JSON.parse(response) as Json).buckets).toEqual(buckets);
    expect(code).toBe(0);
  });

  it.each([
    {
      name: "with a question",
      argv: ["--mode", "verbose", "xrpl fee now"],
      line: "Unknown --mode: verbose",
    },
    {
      name: "with a forced type",
      argv: ["--mode", "verbose", ...FEE_TYPE],
      line: "Unknown --mode: verbose",
    },
    { name: "with --list", argv: ["--list", "--mode", "verbose"], line: "Unknown --mode: verbose" },
    {
      name: "a value of 100,000 characters with a question",
      argv: ["--mode", LONG_MODE, "xrpl fee now"],
      line: LONG_MODE_LINE,
    },
    {
      name: "a value of 100,000 characters with --list",
      argv: ["--list", "--mode", LONG_MODE],
      line: LONG_MODE_LINE,
    },
  ])("Unknown mode is refused: $name", async ({ argv, line }) => {
    process.env.CRIPTON_CREDITS_TOKEN = fakeCreditToken();
    installFetch({ ...FEE_ROUTE, [SUMMARY_URL]: json({}) });
    const { code, out, err } = await run(argv);

    expect(seen.err).toEqual([line]);
    expect(err).toContain("--mode");
    expect(out).toBe("");
    expect(seen.requests).toEqual([]);
    expect(apiRequests()).toEqual([]);
    expect(code).toBe(1);
  });
});

describe("Mode data", () => {
  const ESC = "\u001b";
  const PREPARE = typeOf("xrpl.prepare_payment");
  const RESULT = {
    readiness: { verdict: `ready${ESC}[2J` },
    fee: { drops: 12, congestionBand: null },
  };
  const ANSWERED: PlanOutcome = { kind: "answered", conclusion: "Done.", results: [RESULT] };
  const REFUSED: PlanOutcome = { kind: "refused", conclusion: "Refused.", code: "not-ready" };
  const FAILED: PlanOutcome = { kind: "failed", code: "network-error" };

  it("Mode data: balanced gives the raw field values, null for a missing or null member", () => {
    const data = modeData("balanced", PREPARE, ANSWERED);

    expect(data).toEqual({
      fields: [
        { route: PREPARE_LABEL, path: "readiness.verdict", value: `ready${ESC}[2J` },
        { route: PREPARE_LABEL, path: "fee.tier", value: null },
        { route: PREPARE_LABEL, path: "fee.drops", value: 12 },
        { route: PREPARE_LABEL, path: "fee.congestionBand", value: null },
      ],
      responses: null,
    });
    expect(JSON.stringify(data)).not.toContain("none");
  });

  it("Mode data: extended gives each step's result under the step's label", () => {
    expect(modeData("extended", PREPARE, ANSWERED)).toEqual({
      fields: null,
      responses: [{ route: PREPARE_LABEL, value: RESULT }],
    });
  });

  it.each([
    { name: "minimal, answered", mode: "minimal", outcome: ANSWERED },
    { name: "balanced, refused", mode: "balanced", outcome: REFUSED },
    { name: "extended, refused", mode: "extended", outcome: REFUSED },
    { name: "balanced, failed", mode: "balanced", outcome: FAILED },
    { name: "extended, failed", mode: "extended", outcome: FAILED },
  ] as const)("Mode data: $name gives neither", ({ mode, outcome }) => {
    expect(modeData(mode, PREPARE, outcome)).toEqual({ fields: null, responses: null });
  });
});
