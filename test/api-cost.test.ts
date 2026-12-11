import type { ApiCall, ApiCallCost } from "@criptonlabs/agent-apis-xrpl/ai-sdk";
import { describe, expect, it } from "vite-plus/test";
import {
  balanceAfter,
  budgetLeft,
  callCosts,
  costBlock,
  creditsOf,
  paidOf,
} from "../src/api-cost.ts";

type Units = Readonly<Record<string, string>>;

const PATH = "/v1/pro/xrpl/fee";

// Every amount in this file is made up.
const FREE: ApiCallCost = { kind: "none" };
const UNKNOWN: ApiCallCost = { kind: "unknown" };
const PAID = paid("0.07", "TESTASSET", "xrpl:0");

function paid(amount: string, asset: string, network: string): ApiCallCost {
  return { kind: "payment", receipt: { transaction: "TEST-TRANSACTION", network, asset, amount } };
}

function credits(remaining: Units): ApiCallCost {
  return { kind: "credits", remaining };
}

function call(cost: ApiCallCost, ok = true): ApiCall {
  return { path: PATH, ok, cost };
}

// One request per balance that the API reports, in the order in which they ended.
function creditCalls(...balances: readonly Units[]): ApiCall[] {
  return balances.map((balance) => call(credits(balance)));
}

function lastLine(calls: readonly ApiCall[], before: Units | undefined): string | undefined {
  return costBlock(calls, before).split("\n").at(-1);
}

// Balances before a turn that leaves EUR 1 and USD 4.
const UNUSABLE_BALANCES: readonly { readonly name: string; readonly before: Units | undefined }[] =
  [
    { name: "no balance before", before: undefined },
    { name: "an empty balance before", before: {} },
    { name: "a balance that grew", before: { EUR: "0.5", USD: "4" } },
    { name: "one balance that grew and one that fell", before: { EUR: "2", USD: "3.9" } },
    { name: "a denomination only before", before: { EUR: "2", GBP: "1", USD: "5" } },
    { name: "a denomination only after", before: { EUR: "2" } },
    { name: "a balance before that is not a decimal", before: { EUR: "plenty", USD: "5" } },
    { name: "a balance before in another notation", before: { EUR: "1e3", USD: "5" } },
    { name: "an empty text as the balance before", before: { EUR: "", USD: "5" } },
  ];

describe("costBlock", () => {
  it("says that no request was made", () => {
    expect(costBlock([], undefined)).toBe("API requests: none.");
    expect(costBlock([], { EUR: "2" })).toBe("API requests: none.");
  });

  it.each([
    { name: "a free request", cost: FREE, ok: true, text: "no charge" },
    { name: "a payment", cost: PAID, ok: true, text: "paid 0.07 TESTASSET on xrpl:0" },
    { name: "an unknown cost", cost: UNKNOWN, ok: true, text: "cost not known" },
    { name: "a free failure", cost: FREE, ok: false, text: "failed, no charge" },
    {
      name: "a paid failure",
      cost: PAID,
      ok: false,
      text: "failed, paid 0.07 TESTASSET on xrpl:0",
    },
    { name: "a failure of unknown cost", cost: UNKNOWN, ok: false, text: "failed, cost not known" },
  ])("shows $name", ({ cost, ok, text }) => {
    expect(costBlock([call(cost, ok)], undefined)).toBe(`API requests:\n- ${PATH}: ${text}`);
  });

  it.each([
    { name: "a request", ok: true, text: "prepaid credits" },
    { name: "a failure", ok: false, text: "failed, prepaid credits" },
  ])("shows $name paid with credits, then the credits spent and left", ({ ok, text }) => {
    const spend = call(credits({ EUR: "1.9993", USD: "0" }), ok);

    expect(costBlock([spend], { EUR: "2", USD: "0" })).toBe(
      [
        "API requests:",
        `- ${PATH}: ${text}`,
        "Prepaid credits spent: EUR 0.0007. Left: EUR 1.9993, USD 0.",
      ].join("\n"),
    );
  });

  it("lists every request in order, each payment with its own receipt", () => {
    const calls: ApiCall[] = [
      { path: "/v1/pro/xrpl/b", ok: true, cost: paid("0.07", "TESTASSET", "xrpl:0") },
      { path: "/v1/pro/xrpl/a", ok: false, cost: FREE },
      { path: "/v1/pro/xrpl/b", ok: true, cost: paid("0.030", "OTHERASSET", "xrpl:0") },
      { path: "/v1/pro/xrpl/a", ok: true, cost: UNKNOWN },
    ];

    expect(costBlock(calls, { EUR: "2" })).toBe(
      [
        "API requests:",
        "- /v1/pro/xrpl/b: paid 0.07 TESTASSET on xrpl:0",
        "- /v1/pro/xrpl/a: failed, no charge",
        "- /v1/pro/xrpl/b: paid 0.030 OTHERASSET on xrpl:0",
        "- /v1/pro/xrpl/a: cost not known",
      ].join("\n"),
    );
  });

  it("keeps each request on one line, whatever its receipt holds", () => {
    const network = "xrpl:0\n- /v1/pro/xrpl/fake: no charge\r\n- /v1/pro/xrpl/fake: no charge";
    const block = costBlock([call(paid("0.07", "TESTASSET", network))], undefined);

    expect(block.split(/\r\n|\r|\n/)).toHaveLength(2);
  });
});

// The assets of the payments, as receipts give them, and their currency names.
const RLUSD = "524C555344000000000000000000000000000000";
const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const SOLANA_NETWORK = "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp";
const SOLANA_PATH = "/v1/pro/solana/transfer-readiness";
const CURRENCIES = [{ asset: RLUSD, name: "RLUSD" }];
const SOLANA_CURRENCIES = [
  { asset: USDC_MINT, name: "USDC" },
  { asset: "4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU", name: "USDC" },
  { asset: "HzwqbKZw8HxMN6bF2yFZNrht3c2iXXzpKcFu7uBEDKtr", name: "EURC" },
];

function solanaCall(cost: ApiCallCost, ok = true): ApiCall {
  return { path: SOLANA_PATH, ok, cost };
}

describe("Currency of a payment", () => {
  it.each(CURRENCIES)("is shown as $name", ({ asset, name }) => {
    const calls = [call(paid("0.06", asset, "xrpl:0")), call(paid("0.06", asset, "xrpl:0"), false)];

    expect(costBlock(calls, undefined)).toBe(
      [
        "API requests:",
        `- ${PATH}: paid 0.06 ${name} on xrpl:0`,
        `- ${PATH}: failed, paid 0.06 ${name} on xrpl:0`,
      ].join("\n"),
    );
  });

  it.each(SOLANA_CURRENCIES)("is shown as $name on a Solana route", ({ asset, name }) => {
    const calls = [
      solanaCall(paid("0.06", asset, SOLANA_NETWORK)),
      solanaCall(paid("0.06", asset, SOLANA_NETWORK), false),
    ];

    expect(costBlock(calls, undefined)).toBe(
      [
        "API requests:",
        `- ${SOLANA_PATH}: paid 0.06 ${name} on ${SOLANA_NETWORK}`,
        `- ${SOLANA_PATH}: failed, paid 0.06 ${name} on ${SOLANA_NETWORK}`,
      ].join("\n"),
    );
  });

  it("stays the raw asset when it belongs to the other network", () => {
    const calls = [
      call(paid("0.06", USDC_MINT, "xrpl:0")),
      solanaCall(paid("0.06", RLUSD, SOLANA_NETWORK)),
    ];

    expect(costBlock(calls, undefined)).toBe(
      [
        "API requests:",
        `- ${PATH}: paid 0.06 ${USDC_MINT} on xrpl:0`,
        `- ${SOLANA_PATH}: paid 0.06 ${RLUSD} on ${SOLANA_NETWORK}`,
      ].join("\n"),
    );
  });

  it("is shown as the receipt gives it when the asset is not a known one, on one line", () => {
    const asset = `${CURRENCIES[0]?.asset ?? ""}\n- ${PATH}: no charge`;
    const block = costBlock([call(paid("0.06", "OTHER\u001bASSET", "xrpl:0"))], undefined);

    expect(block).toBe(`API requests:\n- ${PATH}: paid 0.06 OTHER\\u001bASSET on xrpl:0`);
    expect(costBlock([call(paid("0.06", asset, "xrpl:0"))], undefined).split("\n")).toHaveLength(2);
  });
});

describe("Credits spent", () => {
  it.each([
    // Differences that floating point gets wrong.
    { before: "0.3", left: "0.1", spent: "0.2" },
    { before: "1", left: "0.9", spent: "0.1" },
    { before: "10.05", left: "9.95", spent: "0.1" },
    { before: "1.000000000000000003", left: "1.000000000000000001", spent: "0.000000000000000002" },
    { before: "90071992547409931.5", left: "90071992547409930.25", spent: "1.25" },
    // Different numbers of decimals.
    { before: "2", left: "1.9993", spent: "0.0007" },
    { before: "2.5", left: "0.125", spent: "2.375" },
    { before: "2.375", left: "2", spent: "0.375" },
    // Trailing zeros.
    { before: "0.3000", left: "0.1", spent: "0.2" },
    { before: "0.3", left: "0.1000", spent: "0.2" },
    { before: "2.50", left: "1.5", spent: "1" },
    { before: "100", left: "90", spent: "10" },
    { before: "10.50", left: "0.50", spent: "10" },
    // Everything left is spent.
    { before: "0.25", left: "0", spent: "0.25" },
    { before: "0.25", left: "0.00", spent: "0.25" },
  ])("are exactly EUR $spent from $before to $left", ({ before, left, spent }) => {
    const line = lastLine(creditCalls({ EUR: left }), { EUR: before });

    expect(line?.startsWith(`Prepaid credits spent: EUR ${spent}. Left: EUR `)).toBe(true);
  });

  it.each([
    { before: "2", left: "2" },
    { before: "2.50", left: "2.5" },
    { before: "2.5", left: "2.50" },
    { before: "0", left: "0" },
    { before: "0.00", left: "0" },
  ])("are 0 from $before to $left", ({ before, left }) => {
    const line = lastLine(creditCalls({ EUR: left }), { EUR: before });

    expect(line?.startsWith("Prepaid credits spent: 0. Left: EUR ")).toBe(true);
  });

  it("are given per denomination, only where there are some", () => {
    const before = { EUR: "1", USD: "5" };

    expect(lastLine(creditCalls({ EUR: "0.75", USD: "4.5" }), before)).toBe(
      "Prepaid credits spent: EUR 0.25, USD 0.5. Left: EUR 0.75, USD 4.5.",
    );
    expect(lastLine(creditCalls({ EUR: "1", USD: "4.5" }), before)).toBe(
      "Prepaid credits spent: USD 0.5. Left: EUR 1, USD 4.5.",
    );
  });

  it("count to the lowest balance, whatever the order of the answers", () => {
    const line = "Prepaid credits spent: EUR 0.3. Left: EUR 0.7.";

    expect(lastLine(creditCalls({ EUR: "0.9" }, { EUR: "0.7" }), { EUR: "1" })).toBe(line);
    expect(lastLine(creditCalls({ EUR: "0.7" }, { EUR: "0.9" }), { EUR: "1" })).toBe(line);
    expect(
      lastLine(creditCalls({ EUR: "0.8" }, { EUR: "0.7" }, { EUR: "0.9" }), { EUR: "1" }),
    ).toBe(line);
  });

  it("compare balances as numbers, not as texts", () => {
    const line = "Prepaid credits spent: EUR 1.5. Left: EUR 9.5.";

    expect(lastLine(creditCalls({ EUR: "9.5" }, { EUR: "10.2" }), { EUR: "11" })).toBe(line);
    expect(lastLine(creditCalls({ EUR: "10.2" }, { EUR: "9.5" }), { EUR: "11" })).toBe(line);
  });

  it("take the lowest balance of each denomination apart", () => {
    const calls = creditCalls({ EUR: "1.8", USD: "5" }, { EUR: "1.9", USD: "4" });

    expect(lastLine(calls, { EUR: "2", USD: "6" })).toBe(
      "Prepaid credits spent: EUR 0.2, USD 2. Left: EUR 1.8, USD 4.",
    );
  });

  it("leave free and x402 requests aside", () => {
    const calls = [call(FREE), call(credits({ EUR: "0.9" })), call(PAID)];

    expect(lastLine(calls, { EUR: "1" })).toBe("Prepaid credits spent: EUR 0.1. Left: EUR 0.9.");
  });

  it.each(UNUSABLE_BALANCES)("are not known with $name", ({ before }) => {
    expect(lastLine(creditCalls({ EUR: "1", USD: "4" }), before)).toBe(
      "Prepaid credits spent: not known. Left: EUR 1, USD 4.",
    );
  });

  it("are not known beside a request of unknown cost, though the balance fell", () => {
    const calls = [call(credits({ EUR: "0.1" })), call(UNKNOWN)];
    const line = "Prepaid credits spent: not known. Left: EUR 0.1.";

    expect(lastLine(calls, { EUR: "0.3" })).toBe(line);
    expect(lastLine(calls.toReversed(), { EUR: "0.3" })).toBe(line);
  });

  it("are not known when a later balance of the turn lacks a denomination", () => {
    const calls = creditCalls({ EUR: "0.2", USD: "5" }, { EUR: "0.1" });

    expect(lastLine(calls, { EUR: "0.3", USD: "5" })).toBe(
      "Prepaid credits spent: not known. Left: EUR 0.1, USD 5.",
    );
  });

  it("are not known, never 0, beside a request of unknown cost", () => {
    const calls = [call(credits({ EUR: "2" })), call(UNKNOWN, false)];
    const line = "Prepaid credits spent: not known. Left: EUR 2.";

    expect(lastLine(calls, { EUR: "2" })).toBe(line);
    expect(lastLine(calls.toReversed(), { EUR: "2" })).toBe(line);
  });
});

describe("Requests of unknown cost", () => {
  it("are never shown as free", () => {
    const block = costBlock([call(UNKNOWN), call(UNKNOWN, false)], { EUR: "2" });

    expect(block).toBe(
      `API requests:\n- ${PATH}: cost not known\n- ${PATH}: failed, cost not known`,
    );
  });
});

describe("balanceAfter", () => {
  it.each([
    { name: "no request", calls: [] },
    { name: "free requests", calls: [call(FREE), call(FREE, false)] },
    { name: "x402 payments", calls: [call(PAID), call(PAID, false)] },
  ])("keeps the balance after $name", ({ calls }) => {
    expect(balanceAfter(calls, { EUR: "2", USD: "0" })).toEqual({ EUR: "2", USD: "0" });
    expect(balanceAfter(calls, undefined)).toBeUndefined();
  });

  it("is the reported balance, with or without one before", () => {
    const calls = [call(FREE), ...creditCalls({ EUR: "1.5", USD: "3" }), call(PAID)];

    expect(balanceAfter(calls, { EUR: "2", USD: "3" })).toEqual({ EUR: "1.5", USD: "3" });
    expect(balanceAfter(calls, undefined)).toEqual({ EUR: "1.5", USD: "3" });
  });

  it("is the lowest balance of each denomination, whatever the order of the answers", () => {
    const calls = creditCalls({ EUR: "9.5", USD: "4" }, { EUR: "10.2", USD: "3.5" });

    expect(balanceAfter(calls, { EUR: "11", USD: "4" })).toEqual({ EUR: "9.5", USD: "3.5" });
    expect(balanceAfter(calls.toReversed(), undefined)).toEqual({ EUR: "9.5", USD: "3.5" });
  });

  it("is the reported balance also when it grew or a denomination is gone", () => {
    expect(balanceAfter(creditCalls({ EUR: "7" }), { EUR: "2", USD: "1" })).toEqual({ EUR: "7" });
  });

  it.each([
    { name: "alone", calls: [call(UNKNOWN)] },
    { name: "that failed", calls: [call(UNKNOWN, false)] },
    { name: "before one paid with credits", calls: [call(UNKNOWN), call(credits({ EUR: "1" }))] },
    { name: "after one paid with credits", calls: [call(credits({ EUR: "1" })), call(UNKNOWN)] },
  ])("is not known after a request of unknown cost $name", ({ calls }) => {
    expect(balanceAfter(calls, { EUR: "2" })).toBeUndefined();
    expect(balanceAfter(calls, undefined)).toBeUndefined();
  });
});

describe("Balances are compared without delay", () => {
  it("handles a balance with a long run of zeros in linear time", () => {
    const before = { EUR: `2.${"0".repeat(100_000)}1` };
    const started = performance.now();
    const block = costBlock(creditCalls({ EUR: "1" }), before);

    // A quadratic comparison takes many seconds on 100,000 digits; one second leaves room for a slow
    // or busy runner (50 ms failed under load) and still tells linear from quadratic.
    expect(performance.now() - started).toBeLessThan(1_000);
    expect(block).toContain(PATH);
  });
});

describe("Call costs", () => {
  const RECEIPT: ApiCallCost = {
    kind: "payment",
    receipt: {
      transaction: "TEST-TRANSACTION",
      network: "xrpl:0",
      asset: RLUSD,
      amount: "0.07",
      payer: "TEST-PAYER",
    },
  };

  it.each([
    { name: "a free request", cost: FREE, ok: true },
    { name: "a payment", cost: RECEIPT, ok: true },
    { name: "a request paid with credits", cost: credits({ EUR: "1" }), ok: true },
    { name: "an unknown cost", cost: UNKNOWN, ok: true },
    { name: "a failed payment", cost: RECEIPT, ok: false },
  ])("Call costs: $name gives the block's text", ({ cost, ok }) => {
    const calls = [call(cost, ok)];
    const [item] = callCosts(calls);
    const line = costBlock(calls, undefined).split("\n")[1];

    expect(callCosts(calls)).toHaveLength(1);
    expect(item).toEqual({ path: PATH, ok, cost: item?.cost });
    expect(`- ${PATH}: ${ok ? "" : "failed, "}${item?.cost ?? ""}`).toBe(line);
  });

  it("Call costs: the texts of each kind, in the order the requests ended", () => {
    const calls = [call(RECEIPT), call(FREE, false), call(credits({ EUR: "1" })), call(UNKNOWN)];

    expect(callCosts(calls)).toEqual([
      { path: PATH, ok: true, cost: "paid 0.07 RLUSD on xrpl:0" },
      { path: PATH, ok: false, cost: "no charge" },
      { path: PATH, ok: true, cost: "prepaid credits" },
      { path: PATH, ok: true, cost: "cost not known" },
    ]);
  });

  it("Call costs: no item holds the receipt, the payer or the transaction hash", () => {
    const items = callCosts([call(RECEIPT), call(RECEIPT, false)]);
    const text = JSON.stringify(items);

    for (const item of items) expect(Object.keys(item).toSorted()).toEqual(["cost", "ok", "path"]);
    expect(text).not.toContain("receipt");
    expect(text).not.toContain("TEST-PAYER");
    expect(text).not.toContain("TEST-TRANSACTION");
  });

  it("Call costs: none for a turn without requests", () => {
    expect(callCosts([])).toEqual([]);
  });
});

describe("Credits of a turn", () => {
  it("Credits of a turn: undefined with no credits cost", () => {
    expect(creditsOf([], { EUR: "1" })).toBeUndefined();
    expect(creditsOf([call(FREE), call(PAID), call(UNKNOWN)], { EUR: "1" })).toBeUndefined();
  });

  it("Credits of a turn: spent and left as the credits line has them", () => {
    const before = { EUR: "1", USD: "5" };

    expect(creditsOf(creditCalls({ EUR: "0.75", USD: "4.5" }), before)).toEqual({
      spent: { EUR: "0.25", USD: "0.5" },
      left: { EUR: "0.75", USD: "4.5" },
    });
    expect(creditsOf(creditCalls({ EUR: "1", USD: "4.5" }), before)).toEqual({
      spent: { USD: "0.5" },
      left: { EUR: "1", USD: "4.5" },
    });
    expect(creditsOf(creditCalls({ EUR: "0.9" }, { EUR: "0.7" }), { EUR: "1" })).toEqual({
      spent: { EUR: "0.3" },
      left: { EUR: "0.7" },
    });
  });

  it("Credits of a turn: each denomination at 0 when the balances did not change", () => {
    const calls = creditCalls({ EUR: "2", USD: "0" });
    const before = { EUR: "2.00", USD: "0" };

    expect(creditsOf(calls, before)).toEqual({
      spent: { EUR: "0", USD: "0" },
      left: { EUR: "2", USD: "0" },
    });
    expect(lastLine(calls, before)).toBe("Prepaid credits spent: 0. Left: EUR 2, USD 0.");
  });

  it("Credits of a turn: spent is null after a cost not known", () => {
    const calls = [call(credits({ EUR: "0.1" })), call(UNKNOWN)];

    expect(creditsOf(calls, { EUR: "0.3" })).toEqual({ spent: null, left: { EUR: "0.1" } });
    expect(creditsOf(calls.toReversed(), { EUR: "0.3" })).toEqual({
      spent: null,
      left: { EUR: "0.1" },
    });
  });

  it.each(UNUSABLE_BALANCES)("Credits of a turn: spent is null with $name", ({ before }) => {
    expect(creditsOf(creditCalls({ EUR: "1", USD: "4" }), before)).toEqual({
      spent: null,
      left: { EUR: "1", USD: "4" },
    });
  });
});

describe("Paid totals", () => {
  const USDC_PATH = SOLANA_PATH;

  it("Paid totals: none without a payment", () => {
    expect(paidOf([])).toEqual([]);
    expect(paidOf([call(FREE), call(credits({ EUR: "1" })), call(UNKNOWN)])).toEqual([]);
  });

  it("Paid totals: summed as exact decimals, never as floats", () => {
    const calls = [call(paid("0.1", RLUSD, "xrpl:0")), call(paid("0.2", RLUSD, "xrpl:0"))];

    expect(paidOf(calls)).toEqual(["0.3 RLUSD"]);
    expect(paidOf(calls)).not.toEqual([`${0.1 + 0.2} RLUSD`]);
  });

  it("Paid totals: different numbers of decimals, in the shortest form", () => {
    const calls = [
      solanaCall(paid("0.010", USDC_MINT, SOLANA_NETWORK)),
      solanaCall(paid("0.02", USDC_MINT, SOLANA_NETWORK)),
    ];

    expect(paidOf(calls)).toEqual(["0.03 USDC"]);
  });

  it("Paid totals: a failed request that carries a payment counts", () => {
    const calls = [call(paid("0.1", RLUSD, "xrpl:0"), false), call(paid("0.2", RLUSD, "xrpl:0"))];

    expect(paidOf(calls)).toEqual(["0.3 RLUSD"]);
    expect(paidOf(calls.slice(0, 1))).toEqual(["0.1 RLUSD"]);
  });

  it("Paid totals: a currency with an amount that is not a decimal has no total", () => {
    const calls = [
      call(paid("abc", RLUSD, "xrpl:0")),
      call(paid("0.1", RLUSD, "xrpl:0")),
      solanaCall(paid("0.02", USDC_MINT, SOLANA_NETWORK)),
    ];
    expect(paidOf(calls)).toEqual(["RLUSD amount not known", "0.02 USDC"]);
  });

  it("Paid totals: one total per currency, in first-seen order", () => {
    const usdc = (amount: string): ApiCall => ({
      path: USDC_PATH,
      ok: true,
      cost: paid(amount, USDC_MINT, SOLANA_NETWORK),
    });
    const rlusd = (amount: string): ApiCall => call(paid(amount, RLUSD, "xrpl:0"));

    expect(paidOf([usdc("0.010"), rlusd("0.1"), usdc("0.02"), rlusd("0.2")])).toEqual([
      "0.03 USDC",
      "0.3 RLUSD",
    ]);
    expect(paidOf([rlusd("0.1"), usdc("0.010"), rlusd("0.2"), usdc("0.02")])).toEqual([
      "0.3 RLUSD",
      "0.03 USDC",
    ]);
  });
});

describe("Budget left", () => {
  it.each([
    { limit: "0.5", spent: "0.02", left: "0.48" },
    { limit: "1", spent: "1", left: "0" },
    // The total of a paid and a failed paid request; a float difference is 0.10000000000000003.
    { limit: "0.4", spent: "0.3", left: "0.1" },
  ])("Budget left: $limit less $spent is $left", ({ limit, spent, left }) => {
    expect(budgetLeft(limit, spent)).toBe(left);
  });

  it.each([
    { limit: "0.5", spent: "not known" },
    { limit: "x", spent: "0.1" },
  ])("Budget left: not known for $limit less $spent", ({ limit, spent }) => {
    expect(budgetLeft(limit, spent)).toBe("not known");
  });
});
