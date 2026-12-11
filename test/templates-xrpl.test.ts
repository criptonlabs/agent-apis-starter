import { readFileSync } from "node:fs";
import { RLUSD_CURRENCY_HEX, RLUSD_ISSUER } from "@criptonlabs/agent-apis-xrpl";
import { describe, expect, it } from "vite-plus/test";
import { XRPL_TYPES } from "../src/catalog/xrpl.ts";
import type { QuestionType } from "../src/catalog/types.ts";

/** Throwaway addresses, the same ones the recorded responses hold. */
const ADDR = {
  a0: "rfPKZx9RZZE5HwQPBAw3RbrBoPA3xpCgAW",
  a1: "rL16q76pfGNboFUrUCpggfvubZG662n6Z3",
  a2: "rMm15CZmzPnHQEt8RJyfdtXNH7kaj9jAbP",
  a3: "rNmNTEr3g1zPh3uvLNhv54iWsA8RkFPHQP",
  a4: "rnCTVAkZhHvvDFC6UQwHyih9Zy4ikDGBaA",
  a5: "rhrRadaug8eEAi56hbpRo6pGFX4xZgzpfP",
  a6: "rPAqidtNx51bNPZpMt8TLgrQzVSdg4fiQx",
  a7: "rLFqFUF9M8G7Y17RxUgeUxFejCB9WhCNUw",
  a8: "r3oCjnMRkxNkUFeyoqMryPzcivNy3T18k7",
  a9: "rMbyJzk4eYUCDGW4o1cFJTCKK1wya3cULw",
  a10: "r4xwNwZatpKHa17G48Ry5CSKAL8ytJthgJ",
  a11: "r9CXzu6rH6vnKgRF84gMyS9FmAbJX5cTaC",
  a14: "rML7hMwQ7W6sR1rtE3wo5pA5d5Ti1H5ZVU",
} as const;

const HASH = {
  h0: "99B39D1F035EB2F341D5202B744574061A989789641A381D02203FE88B3AA357",
  h1: "64C8A4679C9FC5AB030759C86F28B8378D6C89C00B6F1254C7F699CF88E0A2B9",
  h2: "92449A8056C160687E5D126838B7E959CD3B2136B01F530BC542970E67C857F0",
} as const;

const ROWS_NOTE = "--mode extended shows all";

/** RLUSD as the ledger writes its currency code, and a 40-hex code whose text is not printable. */
const RLUSD_HEX = "524C555344000000000000000000000000000000";
const BINARY_HEX = "4D59544F4B454E00000000000000000000000001";
/** The kit's mainnet id of RLUSD: its 40-hex code and its issuer, from the kit's exports. */
const RLUSD_ID = `${RLUSD_CURRENCY_HEX}.${RLUSD_ISSUER.mainnet}`;

type Result = Readonly<Record<string, unknown>>;

interface Fixture {
  readonly steps: readonly unknown[];
}

interface Case {
  readonly id: string;
  readonly expected: string;
}

const text = (...lines: readonly string[]): string => lines.join("\n");

const LINE_ROWS: readonly string[] = [
  `- ${ADDR.a1} USD: balance 75.5, limit 1000000, frozen: no`,
  `- ${ADDR.a2} RLUSD: balance 1200, limit 50000, frozen: no`,
  `- ${ADDR.a3} ${BINARY_HEX}: balance 3.25, limit 100, frozen: yes`,
  `- ${ADDR.a4} USD: balance 0, limit 25000, frozen: no`,
  `- ${ADDR.a5} EUR: balance 4400.125, limit 500000, frozen: no`,
  `- ${ADDR.a6} GBP: balance 18, limit 1000, frozen: no`,
  `- ${ADDR.a7} USD: balance 920, limit 10000, frozen: no`,
  `- ${ADDR.a8} XAU: balance 0.0001, limit 10, frozen: no`,
  `- ${ADDR.a9} EUR: balance 65.5, limit 2000, frozen: no`,
  `- ${ADDR.a10} USD: balance 310, limit 5000, frozen: no`,
];

const DAY_COLUMNS = "date, burned_xrp, points, escalated_slot_ratio, escalation_points, reasons";
const PROFILE_COLUMNS = "hour, spread_bps.median, spread_bps.days";

const CASES: readonly Case[] = [
  {
    id: "xrpl.fee",
    expected:
      "XRPL fee now: economy 11 drops, standard 14 drops, priority 29 drops. Congestion: low. Queue full: no.",
  },
  {
    id: "xrpl.network_health",
    expected: text(
      "XRPL network health: degraded. Ledger index: 91234567. Median latency: 87 ms.",
      "Nodes:",
      "- node-a.example.test: up",
      "- node-b.example.test: down",
      "- node-c.example.test: up",
    ),
  },
  {
    id: "xrpl.health_history",
    expected: text(
      "XRPL network health over 24h:",
      "- node-a.example.test: uptime 99.95%, median latency 81 ms",
      "- node-b.example.test: uptime 97.10%, median latency not available",
    ),
  },
  {
    id: "xrpl.latest_ledger",
    expected:
      "Latest validated XRPL ledger: 91234890. Close time: 2026-12-10T10:15:30.000Z. Close age: 4 s.",
  },
  {
    id: "xrpl.orderbook",
    expected:
      "XRPL order book: best bid 0.0950, best ask 0.1000, mid 0.0975, spread 512.82 bps. Crossed: no. Funded depth: bid 31250, ask 48000.5.",
  },
  {
    id: "xrpl.slippage",
    expected:
      "XRPL slippage (buy): filled 250, partial: no, insufficient liquidity: no. Average price: 0.1013. Average price after fees: not available. Slippage: 1.30%. Best venue: amm.",
  },
  {
    id: "xrpl.dex_quote",
    expected: `XRPL DEX quote for buying 250 XRP with USD.${ADDR.a0}: filled 250, partial: no. Average price: 0.1008. Slippage: 0.80%. Best venue: clob. AMM status: no pool.`,
  },
  {
    id: "xrpl.amm",
    expected:
      "XRPL AMM pool: reserve A 52000.5, reserve B 5400.25. Trading fee: 0.5%. Spot A per B: 9.6293. Spot B per A: 0.1038. A frozen: no. B frozen: no.",
  },
  {
    id: "xrpl.account_summary",
    expected: text(
      "XRPL account: balance 1523.45 XRP, owner count 3. Transfer fee: 0%. Requires destination tag: no. Deposit auth: no. Master key disabled: no. Issuer: no. Lines truncated: no.",
      "Trust lines:",
      "- RLUSD: 150.25",
      "- USD: 0",
      `- ${BINARY_HEX}: 7.5`,
    ),
  },
  {
    id: "xrpl.account_lines",
    expected: text(
      "XRPL trust lines:",
      ...LINE_ROWS,
      `(10 of 12 rows shown; ${ROWS_NOTE})`,
      "Marker: 4E7C01A9D5B2",
    ),
  },
  {
    id: "xrpl.account_transactions",
    expected: text(
      "Recent XRPL transactions:",
      `- ${HASH.h0}: Payment, tesSUCCESS, in, delivered 25.5 XRP, closed 2026-12-10T09:58:01.000Z`,
      `- ${HASH.h1}: OfferCreate, tesSUCCESS, out, delivered not available, closed 2026-12-10T09:40:12.000Z`,
      `- ${HASH.h2}: not available, tecPATH_DRY, out, delivered 0 XRP, closed 2026-12-09T22:03:45.000Z`,
      "Marker: none",
    ),
  },
  {
    id: "xrpl.token",
    expected: `XRPL token USD issued by ${ADDR.a0}. Transfer fee: 0.25%. Global freeze: no. Clawback allowed: no. Requires auth: yes. Blackholed: no. Obligations: 1250000.5. Obligations status: ok.`,
  },
  {
    id: "xrpl.payment_readiness",
    expected:
      "XRPL payment readiness: not ready. Reasons: source_line_missing, destination_tag_required. Warnings: transfer_fee. Checks failed: source_line, destination_account. Fee: 12 drops. Max sendable: 1500.75 XRP.",
  },
  {
    id: "xrpl.paths",
    expected: text(
      "XRPL payment paths:",
      "- source 105.5 XRP, effective price 1.0550, cheapest: no, suggested send max 106.1",
      `- source 98.75 USD.${ADDR.a2}, effective price 0.9875, cheapest: yes, suggested send max 99.3`,
      "Paths may be non-optimal: yes. Warnings: none.",
    ),
  },
  {
    id: "xrpl.prepare_payment",
    expected:
      "Unsigned XRPL payment prepared. Readiness: ready. Fee: standard tier, 14 drops. Congestion: low.",
  },
  {
    id: "xrpl.address_kind",
    expected:
      "XRPL address kind: loan broker. Payment hints: pseudo_account_rejects_payments. Requires destination tag: no. Deposit auth: no. Blackholed: not available.",
  },
  {
    id: "xrpl.stablecoin",
    expected: `XRPL stablecoin check: canonical: no. Impersonation risk: yes. Canonical issuer: ${ADDR.a6}. Registry entry: TST, Example Issuer Ltd. Posture matches registry: no. Posture differences: transfer_fee_pct, allow_clawback.`,
  },
  {
    id: "xrpl.mpt",
    expected: `XRPL multi-purpose token issued by ${ADDR.a4}. Transferable: yes. Transfer fee: 0.25%. Outstanding: 5000. Maximum: 100000. Headroom: 95000. Locked: no. Clawback possible: no.`,
  },
  {
    id: "xrpl.payment_verify",
    expected:
      "XRPL payment verification: wrong destination tag. Failure code: none. Delivered: 100.25. Excess: 0. Ledger index: 91235001. Settled at: 2026-12-10T09:41:12.000Z.",
  },
  {
    id: "xrpl.x402_preflight",
    expected:
      "XRPL x402 preflight: block. Blockers: destination_line_missing. Warnings: none. Readiness: not ready.",
  },
  {
    id: "xrpl.domain_eligibility",
    expected:
      "XRPL domain eligibility: DEX verdict eligible, credential verdict eligible. Matched credential: KYC, expires at never. Checks failed: none.",
  },
  {
    id: "xrpl.account_offers",
    expected: text(
      "XRPL open offers: offer count 3, unfunded 1.",
      `- offer 41: sells 100 XRP, buys 12.5 RLUSD.${ADDR.a0}, funded ratio 1, expired: no`,
      `- offer 44: sells 250.5 XRP, buys 30 RLUSD.${ADDR.a0}, funded ratio not available, expired: not available`,
      `- offer 40: sells 75 XRP, buys 9 RLUSD.${ADDR.a0}, funded ratio 0.4500, expired: yes`,
      "Marker: none",
    ),
  },
  {
    id: "xrpl.account_commitments",
    expected:
      "XRPL account commitments: deletion blockers 4 (lower bound: yes). Owner reserve: 0.25 XRP. Escrows: 2 out, 1 in. Payment channels: 0 out, 0 in. Checks: 1 out, 0 in. Tickets: not available. Truncated: no.",
  },
  {
    id: "xrpl.market_pressure",
    expected:
      "XRPL market pressure: score 62, band buy pressure. Spread: 18.40 bps. Mid: 0.0975. Reasons: none.",
  },
  {
    id: "xrpl.peg",
    expected:
      "XRPL peg status: drifting. Deviation: 35.2 bps. Expected price: 1.0000. Depth at peg 50: 24000.5. On-peg ratio: 0.9120. Reasons: baseline_unavailable.",
  },
  {
    id: "xrpl.fx_basis",
    expected: text(
      "XRPL stablecoin FX basis:",
      "- RLUSD: implied 1.0851 USD per EUR, basis 8.3 bps",
      "- USDC: implied not available, basis not available",
      "Reference rate: 1.0842 USD per EUR (2026-12-09). Warnings: stale_reference.",
    ),
  },
  {
    id: "xrpl.arbitrage",
    expected: text(
      "XRPL arbitrage: AMM to order book: open, gap 12.5 bps, net quote profit 3.25. Order book to AMM: no opportunity, gap not available, net quote profit not available.",
      "Triangles:",
      "- XRP, USD, EUR, XRP: gap 4.2 bps",
      "- XRP, USD, GBP, XRP: gap not available",
    ),
  },
  {
    id: "xrpl.liquidity_stress",
    expected: text(
      "XRPL liquidity stress: score 34, band elevated.",
      "Components:",
      "- peg: 14",
      "- amm gap: 6.5",
      "- spread: 13.5",
      "Reasons: warming_up.",
    ),
  },
  {
    id: "xrpl.network_metrics",
    expected:
      "XRPL network metrics: fee regime elevated. Fee escalated: yes. Open ledger fee: 120 drops. Ledger fill ratio: 0.8100. Burned: 1523.42 XRP over 86400 seconds. Reasons: none.",
  },
  {
    id: "xrpl.network_history",
    expected: text(
      "XRPL network metrics by day, window 30d.",
      `Columns: ${DAY_COLUMNS}`,
      "- 2026-12-07, 1498.1, 96, 0.0625, 96, beyond_raw_retention",
      "- 2026-12-08, not available, 0, not available, 0, gap",
      "- 2026-12-09, 1523.42, 96, 0.25, 96, warming_up, gap",
      "Reasons: warming_up.",
    ),
  },
  {
    id: "xrpl.amm_flow",
    expected:
      "XRPL AMM flow: drain band normal. LP supply change: 0.35%. LP vs hold: 1.2%. Impermanent loss: not available. Trading fee: 0.5%. Reasons: warming_up.",
  },
  {
    id: "xrpl.book_trend",
    expected: text(
      "XRPL order book trend, window 7d.",
      `Columns: ${PROFILE_COLUMNS}`,
      "- 0, 30.5, 7",
      "- 1, not available, 0",
      "- 2, 28.25, 7",
      "Reasons: none.",
    ),
  },
];

const isRecord = (value: unknown): value is Result =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const shortName = (id: string): string => id.slice("xrpl.".length);

const typeOf = (id: string): QuestionType => {
  const found = XRPL_TYPES.find((type) => type.id === id);
  if (found === undefined) throw new Error(`no catalog type ${id}`);
  return found;
};

const fixtureOf = (id: string): Fixture =>
  JSON.parse(
    readFileSync(
      new URL(`./fixtures/responses/xrpl/${shortName(id)}.json`, import.meta.url),
      "utf8",
    ),
  ) as Fixture;

/** The step results of a type's recorded response, the first one changed by `patch`. */
const stepsWith = (id: string, patch: Result): readonly unknown[] => {
  const [first, ...rest] = fixtureOf(id).steps;
  return [{ ...(isRecord(first) ? first : {}), ...patch }, ...rest];
};

const conclusionOf = (id: string, steps: readonly unknown[] = fixtureOf(id).steps): string =>
  typeOf(id).conclude(steps);

/** The first `count` rows of a list member of the first step result. */
const firstRows = (id: string, member: string, count: number): readonly unknown[] => {
  const [first] = fixtureOf(id).steps;
  const rows = isRecord(first) ? first[member] : undefined;
  return Array.isArray(rows) ? rows.slice(0, count) : [];
};

/** The values at a dotted path, `[]` marking each row; undefined when a member is missing. */
function valuesAt(value: unknown, segments: readonly string[]): readonly unknown[] | undefined {
  const [head, ...rest] = segments;
  if (head === undefined) return [value];
  const each = head.endsWith("[]");
  const key = each ? head.slice(0, -2) : head;
  if (!isRecord(value) || !Object.hasOwn(value, key)) return undefined;
  const child = value[key];
  if (!each) return valuesAt(child, rest);
  return Array.isArray(child) && child.length > 0 ? rowsAt(child, rest) : undefined;
}

function rowsAt(rows: readonly unknown[], rest: readonly string[]): readonly unknown[] | undefined {
  const found = rows.map((row) => valuesAt(row, rest));
  return found.every((row) => row !== undefined) ? found.flatMap((row) => row ?? []) : undefined;
}

const NUMBER = /(?<![\w.])(?:\d+\.\d+|\d+)(?!\w|\.\d)/g;
const DECIMAL_TEXT = /^\d+\.\d+$|^\d+$/;
const ROWS_LINE = /^\((?:last )?\d+ of \d+ rows shown; .*\)$/gm;

const numbersIn = (conclusion: string): readonly string[] =>
  conclusion.replace(ROWS_LINE, "").match(NUMBER) ?? [];

/** Every number, and every string that is a plain decimal, that a response holds. */
function decimalsIn(value: unknown): readonly string[] {
  if (typeof value === "number") return [String(value)];
  if (typeof value === "string") return DECIMAL_TEXT.test(value) ? [value] : [];
  if (Array.isArray(value)) return value.flatMap(decimalsIn);
  return isRecord(value) ? Object.values(value).flatMap(decimalsIn) : [];
}

const refusalOf = (id: string, code: string, details: Result): string | undefined =>
  typeOf(id).refusals?.[code]?.(details);

/** The API leaves the readable currency text out for XRP and 3-character codes. */
const isOptionalText = (path: string): boolean => path.endsWith("currency_ascii");

/** The segments of a path without its last one. */
const parentOf = (path: string): readonly string[] => path.split(".").slice(0, -1);

describe("Every template field exists", () => {
  it("lists exactly the 32 XRPL types", () => {
    expect(CASES.map((entry) => entry.id).sort()).toEqual(XRPL_TYPES.map((type) => type.id).sort());
  });

  it.each(CASES)("$id: every field is in its step's result", ({ id }) => {
    const fixture = fixtureOf(id);
    expect(fixture.steps).toHaveLength(typeOf(id).plan.length);
    for (const ref of typeOf(id).fields) {
      const segments = isOptionalText(ref.path) ? parentOf(ref.path) : ref.path.split(".");
      const found = valuesAt(fixture.steps[ref.step], segments);
      expect(found, `${id} ${ref.path}`).toBeDefined();
    }
  });

  it.each(CASES)("$id: the conclusion is exact", ({ id, expected }) => {
    expect(conclusionOf(id)).toBe(expected);
  });

  it.each(CASES)("$id: the fixed text only holds numbers of its response", ({ id, expected }) => {
    const held = JSON.stringify(fixtureOf(id).steps);
    for (const number of numbersIn(expected)) expect(held, `${id} ${number}`).toContain(number);
  });
});

describe("Conclusion is made of response fields", () => {
  const id = "xrpl.payment_readiness";
  const [response] = fixtureOf(id).steps;

  it("holds the verdict as fixed words and the listed members as sent", () => {
    const conclusion = conclusionOf(id);
    expect(conclusion).toContain("not ready");
    expect(conclusion).not.toContain("not_ready");
    expect(conclusion).toContain("source_line_missing, destination_tag_required");
    expect(conclusion).toContain("12 drops");
    expect(conclusion).toContain("1500.75");
  });

  it("holds no number that the response does not hold", () => {
    const held = decimalsIn(response);
    const numbers = numbersIn(conclusionOf(id));
    expect(numbers).toContain("1500.75");
    for (const number of numbers) expect(held).toContain(number);
  });

  it("leaves out the response members that the template does not name", () => {
    const conclusion = conclusionOf(id);
    for (const unused of ["1620.5", "1623.5", "0.2"]) expect(conclusion).not.toContain(unused);
  });

  it("maps each verdict to its own words", () => {
    const ready = { verdict: "ready", reasons: [], warnings: [], checks_failed: [] };
    expect(conclusionOf(id, stepsWith(id, ready))).toMatch(/^XRPL payment readiness: ready\. /);
    expect(conclusionOf(id, stepsWith(id, { verdict: "unknown" }))).toMatch(
      /^XRPL payment readiness: unknown\. /,
    );
    expect(conclusionOf(id)).toMatch(/^XRPL payment readiness: not ready\. /);
  });
});

describe("Refusal answers the question", () => {
  const id = "xrpl.prepare_payment";
  const notReady = {
    reasons: ["source_line_missing", "destination_tag_required"],
    warnings: ["transfer_fee"],
    checksFailed: ["source_line"],
    untrustedApiText: true,
  };

  it("payment-not-ready holds both reasons as sent", () => {
    const answer = refusalOf(id, "payment-not-ready", notReady);
    expect(answer).toContain("source_line_missing");
    expect(answer).toContain("destination_tag_required");
    expect(answer).toContain("source_line_missing, destination_tag_required");
  });
});

describe("Refusal templates", () => {
  const id = "xrpl.prepare_payment";

  it("payment-not-ready", () => {
    const details = {
      reasons: ["source_line_missing", "destination_tag_required"],
      warnings: ["transfer_fee"],
      checksFailed: ["source_line"],
      untrustedApiText: true,
    };
    expect(refusalOf(id, "payment-not-ready", details)).toBe(
      "Payment not prepared: not ready. Reasons: source_line_missing, destination_tag_required. Warnings: transfer_fee. Checks failed: source_line.",
    );
  });

  it("payment-readiness-unknown", () => {
    const details = {
      reasons: [],
      warnings: ["network_degraded"],
      checksFailed: ["network_health"],
      untrustedApiText: true,
    };
    expect(refusalOf(id, "payment-readiness-unknown", details)).toBe(
      "Payment not prepared: readiness unknown. Reasons: none. Warnings: network_degraded. Checks failed: network_health.",
    );
  });

  it("no-path-found", () => {
    const details = { reasons: [], warnings: [], checksFailed: [], untrustedApiText: true };
    expect(refusalOf(id, "no-path-found", details)).toBe(
      "Payment not prepared: no payment path was found.",
    );
  });

  it("fee-over-cap", () => {
    const details = { reasons: [], warnings: [], checksFailed: [], untrustedApiText: true };
    expect(refusalOf(id, "fee-over-cap", details)).toBe(
      "Payment not prepared: the network fee is over the fee cap.",
    );
  });

  it("slippage-over-limit", () => {
    const quote = {
      base: "XRP",
      quote: `USD.${ADDR.a0}`,
      amount: "250",
      filled: "250",
      partial: false,
      insufficientLiquidity: false,
      bestVenue: "amm",
      ammStatus: "ok",
      avgPrice: "0.1190",
      slippagePct: "2.75",
    };
    expect(
      refusalOf("xrpl.dex_quote", "slippage-over-limit", { quote, untrustedApiText: true }),
    ).toBe(
      `XRPL DEX quote for buying 250 XRP with USD.${ADDR.a0} refused: slippage is over the limit. Slippage: 2.75%. Filled 250, partial: no. Average price: 0.1190. Best venue: amm. AMM status: ok.`,
    );
  });

  it("slippage-over-limit with no slippage figure", () => {
    const quote = {
      base: "XRP",
      quote: RLUSD_ID,
      amount: "100",
      filled: "40",
      partial: true,
      bestVenue: null,
      ammStatus: "unavailable",
      avgPrice: null,
      slippagePct: null,
    };
    expect(
      refusalOf("xrpl.dex_quote", "slippage-over-limit", { quote, untrustedApiText: true }),
    ).toBe(
      "XRPL DEX quote for buying 100 XRP with RLUSD refused: slippage is over the limit. Slippage: not available. Filled 40, partial: yes. Average price: not available. Best venue: none. AMM status: unavailable.",
    );
  });
});

describe("Values are copied as the API sent them", () => {
  it("never adds two drops values", () => {
    const conclusion = conclusionOf("xrpl.fee");
    for (const sum of ["25", "40", "43", "54"]) expect(conclusion).not.toContain(sum);
    for (const sent of ["11 drops", "14 drops", "29 drops"]) expect(conclusion).toContain(sent);
  });

  it("keeps a decimal string with its trailing zeros", () => {
    const conclusion = conclusionOf("xrpl.orderbook");
    expect(conclusion).toContain("best bid 0.0950");
    expect(conclusion).toContain("best ask 0.1000");
    expect(conclusion).not.toMatch(/0\.1[^0-9]/);
    expect(conclusionOf("xrpl.peg")).toContain("Expected price: 1.0000.");
  });

  it("keeps the API's order of a list of codes", () => {
    expect(conclusionOf("xrpl.payment_readiness")).toContain(
      "Reasons: source_line_missing, destination_tag_required.",
    );
    const steps = stepsWith("xrpl.market_pressure", {
      score: null,
      band: "balanced",
      reasons: ["warming_up", "one_sided_book"],
    });
    expect(conclusionOf("xrpl.market_pressure", steps)).toBe(
      "XRPL market pressure: score not available, band balanced. Spread: 18.40 bps. Mid: 0.0975. Reasons: warming_up, one_sided_book.",
    );
  });

  it("shows an empty list of codes as none", () => {
    expect(conclusionOf("xrpl.market_pressure")).toContain("Reasons: none.");
    expect(conclusionOf("xrpl.domain_eligibility")).toContain("Checks failed: none.");
  });

  it("shows null as not available", () => {
    const steps = stepsWith("xrpl.latest_ledger", { close_time: null, close_age_seconds: null });
    expect(conclusionOf("xrpl.latest_ledger", steps)).toBe(
      "Latest validated XRPL ledger: 91234890. Close time: not available. Close age: not available.",
    );
    const readiness = stepsWith("xrpl.payment_readiness", {
      fee_drops: null,
      max_sendable: { asset: "XRP", value: null },
    });
    expect(conclusionOf("xrpl.payment_readiness", readiness)).toContain(
      "Fee: not available. Max sendable: not available.",
    );
  });

  it("prints the documented word of a null that the API defines", () => {
    const lines = "xrpl.account_lines";
    expect(conclusionOf(lines)).toContain("Marker: 4E7C01A9D5B2");
    expect(conclusionOf(lines, stepsWith(lines, { marker: null }))).toContain("Marker: none");
    const transactions = "xrpl.account_transactions";
    expect(conclusionOf(transactions)).toContain("Marker: none");
    expect(conclusionOf(transactions, stepsWith(transactions, { marker: "7A1C" }))).toContain(
      "Marker: 7A1C",
    );
    const offers = "xrpl.account_offers";
    expect(conclusionOf(offers)).toContain("Marker: none");
    expect(conclusionOf(offers, stepsWith(offers, { marker: "9B2D" }))).toContain("Marker: 9B2D");

    const verify = "xrpl.payment_verify";
    expect(conclusionOf(verify)).toContain("Failure code: none.");
    expect(conclusionOf(verify, stepsWith(verify, { failure_code: "tecPATH_DRY" }))).toContain(
      "Failure code: tecPATH_DRY.",
    );

    const book = "xrpl.orderbook";
    expect(conclusionOf(book)).toContain("best bid 0.0950, best ask 0.1000,");
    const empty = stepsWith(book, { best_bid: null, best_ask: null });
    expect(conclusionOf(book, empty)).toContain("best bid none, best ask none,");
    const oneSided = stepsWith(book, { best_bid: null });
    expect(conclusionOf(book, oneSided)).toContain("best bid none, best ask 0.1000,");

    const slippage = "xrpl.slippage";
    const [slip] = fixtureOf(slippage).steps;
    const venues = isRecord(slip) && isRecord(slip["venues"]) ? slip["venues"] : {};
    expect(conclusionOf(slippage)).toContain("Best venue: amm.");
    expect(
      conclusionOf(slippage, stepsWith(slippage, { venues: { ...venues, best: null } })),
    ).toContain("Best venue: none.");

    const stable = "xrpl.stablecoin";
    expect(conclusionOf(stable)).toContain(`Canonical issuer: ${ADDR.a6}.`);
    expect(conclusionOf(stable, stepsWith(stable, { canonical_issuer: null }))).toContain(
      "Canonical issuer: none.",
    );

    const domain = "xrpl.domain_eligibility";
    const [dom] = fixtureOf(domain).steps;
    const credential =
      isRecord(dom) && isRecord(dom["matched_credential"]) ? dom["matched_credential"] : {};
    const dated = { matched_credential: { ...credential, expires_at: "2027-01-01T00:00:00Z" } };
    expect(conclusionOf(domain, stepsWith(domain, dated))).toContain(
      "expires at 2027-01-01T00:00:00Z.",
    );
    expect(conclusionOf(domain)).toContain("expires at never.");
  });

  it("prints none for the members that the API leaves null when they do not exist", () => {
    const mpt = "xrpl.mpt";
    expect(conclusionOf(mpt)).toContain("Maximum: 100000.");
    expect(conclusionOf(mpt, stepsWith(mpt, { maximum_amount: null }))).toContain(
      "Outstanding: 5000. Maximum: none. Headroom: 95000.",
    );

    const domain = "xrpl.domain_eligibility";
    expect(conclusionOf(domain)).toContain("Matched credential: KYC, expires at never.");
    expect(conclusionOf(domain, stepsWith(domain, { matched_credential: null }))).toBe(
      "XRPL domain eligibility: DEX verdict eligible, credential verdict eligible. Matched credential: none. Checks failed: none.",
    );

    const stable = "xrpl.stablecoin";
    expect(conclusionOf(stable)).toContain("Registry entry: TST, Example Issuer Ltd.");
    expect(conclusionOf(stable, stepsWith(stable, { registry_entry: null }))).toContain(
      "Registry entry: none. Posture matches registry: no.",
    );

    const quote = "xrpl.dex_quote";
    expect(conclusionOf(quote)).toContain("Best venue: clob.");
    expect(conclusionOf(quote, stepsWith(quote, { bestVenue: null }))).toContain(
      "Best venue: none. AMM status: no pool.",
    );
  });

  it("shows the members of a token and of an MPT that are null as not available", () => {
    const token = stepsWith("xrpl.token", { obligations: null, obligations_status: "unavailable" });
    expect(conclusionOf("xrpl.token", token)).toContain(
      "Obligations: not available. Obligations status: unavailable.",
    );
    const mpt = stepsWith("xrpl.mpt", { outstanding_amount: null, headroom: null });
    expect(conclusionOf("xrpl.mpt", mpt)).toContain(
      "Outstanding: not available. Maximum: 100000. Headroom: not available.",
    );
  });

  it("maps an enum value to fixed words", () => {
    const domain = stepsWith("xrpl.domain_eligibility", { dex_verdict: "not_eligible" });
    expect(conclusionOf("xrpl.domain_eligibility", domain)).toContain("DEX verdict not eligible,");
    expect(conclusionOf("xrpl.x402_preflight")).toContain("Readiness: not ready.");
    expect(conclusionOf("xrpl.address_kind")).toContain("kind: loan broker.");
  });

  it("shows a missing hourly profile as not available", () => {
    const steps = stepsWith("xrpl.book_trend", { hourly_profile: null });
    expect(conclusionOf("xrpl.book_trend", steps)).toBe(
      text(
        "XRPL order book trend, window 7d.",
        `Columns: ${PROFILE_COLUMNS}`,
        "Hourly profile: not available.",
        "Reasons: none.",
      ),
    );
  });
});

describe("Rows", () => {
  const id = "xrpl.account_lines";

  it("prints 10 rows of 12 and then the rows line", () => {
    const conclusion = conclusionOf(id);
    expect(conclusion.split("\n").filter((line) => line.startsWith("- "))).toHaveLength(10);
    expect(conclusion).toContain(`\n(10 of 12 rows shown; ${ROWS_NOTE})\n`);
    expect(conclusion).not.toContain(ADDR.a11);
    expect(conclusion).not.toContain(ADDR.a14);
  });

  it("keeps the rows in the API's order", () => {
    const rows = conclusionOf(id)
      .split("\n")
      .filter((line) => line.startsWith("- "));
    expect(rows).toEqual(LINE_ROWS);
  });

  it("prints 10 rows of 11 and counts the array length", () => {
    const steps = stepsWith(id, { lines: firstRows(id, "lines", 11) });
    const conclusion = conclusionOf(id, steps);
    expect(conclusion).toContain(`(10 of 11 rows shown; ${ROWS_NOTE})`);
    expect(conclusion).not.toContain(ADDR.a11);
  });

  it("prints exactly 10 rows with no rows line", () => {
    const steps = stepsWith(id, { lines: firstRows(id, "lines", 10) });
    expect(conclusionOf(id, steps)).toBe(
      text("XRPL trust lines:", ...LINE_ROWS, "Marker: 4E7C01A9D5B2"),
    );
  });

  it("prints a short list whole, with no rows line", () => {
    const steps = stepsWith(id, { lines: firstRows(id, "lines", 3), marker: null });
    const conclusion = conclusionOf(id, steps);
    expect(conclusion).not.toContain("rows shown");
    expect(conclusion).toContain("Marker: none");
  });
});

describe("Currency text", () => {
  const issuer = ADDR.a0;
  const line = (peer: string, currency: string, readable?: string | null): Result => ({
    peer,
    currency,
    ...(readable === undefined ? {} : { currency_ascii: readable }),
    role: "holder",
    balance: "5",
    line_limit: "100",
    freeze: false,
  });

  // What the API sends: nothing for a 3-character code, the text for a 40-hex code, null for text that cannot be printed.
  const LINES: readonly Result[] = [
    line(ADDR.a1, "USD"),
    line(ADDR.a2, RLUSD_HEX, "RLUSD"),
    line(ADDR.a3, BINARY_HEX, null),
    line(ADDR.a4, "4F4D4E4900000000000000000000000000000000", "OMNI"),
    line(ADDR.a5, RLUSD_HEX, null),
    line(ADDR.a6, RLUSD_HEX),
  ];
  const EXPECTED = ["USD", "RLUSD", BINARY_HEX, "OMNI", "RLUSD", "RLUSD"];

  it("prints the text of a code when the API sent it, else the code", () => {
    const id = "xrpl.account_lines";
    const rows = conclusionOf(id, stepsWith(id, { lines: LINES }))
      .split("\n")
      .filter((row) => row.startsWith("- "));
    expect(rows).toEqual(
      LINES.map((entry, index) => {
        const peer = String(entry["peer"]);
        return `- ${peer} ${EXPECTED[index]}: balance 5, limit 100, frozen: no`;
      }),
    );
  });

  it("prints the same text on the trust lines of an account", () => {
    const id = "xrpl.account_summary";
    const rows = conclusionOf(id, stepsWith(id, { trust_lines: LINES }))
      .split("\n")
      .filter((row) => row.startsWith("- "));
    expect(rows).toEqual(EXPECTED.map((name) => `- ${name}: 5`));
  });

  it("prints the code of a token with no text, and its text when it has one", () => {
    const id = "xrpl.token";
    const head = (name: string): string => `XRPL token ${name} issued by ${issuer}.`;
    expect(conclusionOf(id)).toContain(head("USD"));
    const cases: readonly [Result, string][] = [
      [{ currency: RLUSD_HEX, currency_ascii: "RLUSD" }, "RLUSD"],
      [{ currency: RLUSD_HEX, currency_ascii: null }, "RLUSD"],
      [{ currency: BINARY_HEX, currency_ascii: null }, BINARY_HEX],
      [{ currency: "4F4D4E4900000000000000000000000000000000", currency_ascii: "OMNI" }, "OMNI"],
    ];
    for (const [patch, name] of cases) {
      expect(conclusionOf(id, stepsWith(id, patch))).toContain(head(name));
    }
  });

  it("prints the text of the USD coin of a basis leg, else its asset", () => {
    const id = "xrpl.fx_basis";
    const [first] = fixtureOf(id).steps;
    const legs = isRecord(first) && Array.isArray(first["legs"]) ? first["legs"] : [];
    const [leg = {}] = legs;
    const base = Object.fromEntries(
      Object.entries(leg).filter(([key]) => key !== "usd_asset_currency_ascii"),
    );
    const asset = `${BINARY_HEX}.${issuer}`;
    const withLegs = (...made: readonly Result[]): readonly unknown[] =>
      stepsWith(id, { legs: made.map((entry) => ({ ...base, ...entry })) });
    const heads = (steps: readonly unknown[]): readonly string[] =>
      conclusionOf(id, steps)
        .split("\n")
        .filter((row) => row.startsWith("- "))
        .map((row) => row.slice(2, row.indexOf(": implied")));

    expect(
      heads(
        withLegs(
          { usd_asset: asset, usd_asset_currency_ascii: "MYUSD" },
          { usd_asset: asset, usd_asset_currency_ascii: null },
          { usd_asset: asset },
        ),
      ),
    ).toEqual(["MYUSD", asset, asset]);
  });
});

describe("Members that the API leaves out", () => {
  const id = "xrpl.arbitrage";
  const FIRST_LINE =
    "XRPL arbitrage: AMM to order book: open, gap 12.5 bps, net quote profit 3.25. Order book to AMM: no opportunity, gap not available, net quote profit not available.";

  const withoutTriangles = (): readonly unknown[] => {
    const [first] = fixtureOf(id).steps;
    const kept = Object.entries(isRecord(first) ? first : {}).filter(
      ([key]) => key !== "triangles",
    );
    return [Object.fromEntries(kept)];
  };

  it("prints no triangles block when the API sent none", () => {
    expect(conclusionOf(id, withoutTriangles())).toBe(FIRST_LINE);
  });

  it("prints the triangles block when the API sent triangles", () => {
    expect(conclusionOf(id)).toContain(
      `${FIRST_LINE}\nTriangles:\n- XRP, USD, EUR, XRP: gap 4.2 bps`,
    );
    expect(conclusionOf(id, stepsWith(id, { triangles: [] }))).toBe(
      text(FIRST_LINE, "Triangles:", "none"),
    );
  });
});

describe("Series that the API sends oldest first", () => {
  const dayRow = (day: number): readonly unknown[] => [
    `2026-11-${String(day).padStart(2, "0")}`,
    "1500.5",
    96,
    "0.25",
    96,
    ["warming_up"],
  ];
  const dayText = (day: number): string =>
    `- 2026-11-${String(day).padStart(2, "0")}, 1500.5, 96, 0.25, 96, warming_up`;
  const days = (count: number): readonly number[] =>
    Array.from({ length: count }, (_, index) => index + 1);
  const rowsOf = (conclusion: string): readonly string[] =>
    conclusion.split("\n").filter((row) => row.startsWith("- "));

  it("network history shows the last 10 days of 12, in the API's order", () => {
    const id = "xrpl.network_history";
    const conclusion = conclusionOf(id, stepsWith(id, { days: days(12).map(dayRow) }));
    expect(rowsOf(conclusion)).toEqual(days(12).slice(2).map(dayText));
    expect(conclusion).toContain(`\n(last 10 of 12 rows shown; ${ROWS_NOTE})\n`);
    expect(conclusion).not.toContain("2026-11-01");
    expect(conclusion).not.toContain("2026-11-02");
    expect(conclusion).not.toContain("(10 of");
  });

  it("network history prints an empty list in a row as none", () => {
    const id = "xrpl.network_history";
    const row = ["2026-11-05", "1500.5", 96, "0.25", 96, []];
    const conclusion = conclusionOf(id, stepsWith(id, { days: [row] }));

    expect(rowsOf(conclusion)).toEqual(["- 2026-11-05, 1500.5, 96, 0.25, 96, none"]);
  });

  it("network history counts the array length for 11 days", () => {
    const id = "xrpl.network_history";
    const conclusion = conclusionOf(id, stepsWith(id, { days: days(11).map(dayRow) }));
    expect(rowsOf(conclusion)).toEqual(days(11).slice(1).map(dayText));
    expect(conclusion).toContain(`(last 10 of 11 rows shown; ${ROWS_NOTE})`);
  });

  it("network history shows exactly 10 days whole, with no rows line", () => {
    const id = "xrpl.network_history";
    const conclusion = conclusionOf(id, stepsWith(id, { days: days(10).map(dayRow) }));
    expect(rowsOf(conclusion)).toEqual(days(10).map(dayText));
    expect(conclusion).not.toContain("rows shown");
  });

  it("book trend shows the last 10 hours of 24, in the API's order", () => {
    const id = "xrpl.book_trend";
    const hours = Array.from({ length: 24 }, (_, hour) => hour);
    const profile = hours.map((hour) => [hour, "30.5", 7]);
    const conclusion = conclusionOf(id, stepsWith(id, { hourly_profile: profile }));
    expect(rowsOf(conclusion)).toEqual(hours.slice(14).map((hour) => `- ${hour}, 30.5, 7`));
    expect(conclusion).toContain(`\n(last 10 of 24 rows shown; ${ROWS_NOTE})\n`);
    expect(conclusion).not.toContain("- 0, 30.5, 7");
  });

  it("book trend shows 10 or fewer hours whole, with no rows line", () => {
    const id = "xrpl.book_trend";
    const profile = Array.from({ length: 10 }, (_, hour) => [hour, "30.5", 7]);
    const conclusion = conclusionOf(id, stepsWith(id, { hourly_profile: profile }));
    expect(rowsOf(conclusion)).toHaveLength(10);
    expect(rowsOf(conclusion)[0]).toBe("- 0, 30.5, 7");
    expect(conclusion).not.toContain("rows shown");
  });

  it("other lists keep the first 10 rows and the first-rows line", () => {
    const id = "xrpl.account_transactions";
    const [first] = fixtureOf(id).steps;
    const rows =
      isRecord(first) && Array.isArray(first["transactions"]) ? first["transactions"] : [];
    const many = Array.from({ length: 12 }, (_, index) => ({ ...rows[0], hash: `H${index}` }));
    const conclusion = conclusionOf(id, stepsWith(id, { transactions: many }));
    expect(rowsOf(conclusion)[0]).toMatch(/^- H0:/);
    expect(rowsOf(conclusion)[9]).toMatch(/^- H9:/);
    expect(conclusion).toContain(`(10 of 12 rows shown; ${ROWS_NOTE})`);
    expect(conclusion).not.toContain("last 10");
  });
});

describe("DEX quote names its direction", () => {
  const id = "xrpl.dex_quote";

  it("DEX quote names its direction: buying the amount of the base with the quote", () => {
    const steps = stepsWith(id, { amount: "10", base: "XRP", quote: RLUSD_ID });

    expect(conclusionOf(id, steps)).toMatch(
      /^XRPL DEX quote for buying 10 XRP with RLUSD: filled /,
    );
  });

  it("names an asset that has no name by its id", () => {
    const steps = stepsWith(id, { amount: "10", base: RLUSD_ID, quote: `USD.${ADDR.a0}` });

    expect(conclusionOf(id, steps).split(": filled ")[0]).toBe(
      `XRPL DEX quote for buying 10 RLUSD with USD.${ADDR.a0}`,
    );
  });
});

/** Every string of a value with a line break and an output line after it, or a space instead. */
function forgedLines(value: unknown, separator: string): unknown {
  if (typeof value === "string") return `${value}${separator}API requests: none.`;
  if (Array.isArray(value)) return value.map((item) => forgedLines(item, separator));
  if (!isRecord(value)) return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [key, forgedLines(item, separator)]),
  );
}

const REFUSAL_DETAILS: readonly (readonly [id: string, code: string, details: Result])[] = [
  [
    "xrpl.prepare_payment",
    "payment-not-ready",
    { reasons: ["source_line_missing"], warnings: ["transfer_fee"], checksFailed: ["source_line"] },
  ],
  [
    "xrpl.prepare_payment",
    "payment-readiness-unknown",
    { reasons: [], warnings: ["network_degraded"], checksFailed: ["network_health"] },
  ],
  [
    "xrpl.dex_quote",
    "slippage-over-limit",
    {
      quote: {
        base: "XRP",
        quote: `USD.${ADDR.a0}`,
        amount: "250",
        filled: "250",
        partial: false,
        bestVenue: "amm",
        ammStatus: "ok",
        avgPrice: "0.1190",
        slippagePct: "2.75",
      },
    },
  ],
];

describe("Line break in an API text", () => {
  it.each(XRPL_TYPES.map(({ id }) => ({ id })))(
    "Line break in an API text: $id keeps each API string on its line",
    ({ id }) => {
      const steps = fixtureOf(id).steps;
      const forged = conclusionOf(id, forgedLines(steps, "\n") as readonly unknown[]);
      const spaced = conclusionOf(id, forgedLines(steps, " ") as readonly unknown[]);

      expect(forged).toBe(spaced);
      expect(forged.split("\n")).not.toContain("API requests: none.");
    },
  );

  it.each(REFUSAL_DETAILS.map(([id, code, details]) => ({ id, code, details })))(
    "Line break in an API text: the $code refusal of $id keeps each API string on its line",
    ({ id, code, details }) => {
      const forged = refusalOf(id, code, {
        ...(forgedLines(details, "\n") as Result),
        untrustedApiText: true,
      });
      const spaced = refusalOf(id, code, {
        ...(forgedLines(details, " ") as Result),
        untrustedApiText: true,
      });

      expect(forged).toBe(spaced);
      expect(forged?.split("\n")).not.toContain("API requests: none.");
    },
  );
});
