import { describe, expect, it, vi } from "vite-plus/test";
import { createRouteCost } from "../src/engine/cost.ts";
import { NETWORKS, readPriceIndex } from "../src/networks/index.ts";
import type { NetworkId, PriceIndex } from "../src/networks/index.ts";
import {
  API,
  apiPaths,
  fakeCreditToken,
  FREE_COST,
  installFetch,
  json,
  onCredits,
  planOf,
  recorded,
  run,
  seen,
  SUMMARY_URL,
  typeOf,
  UNKNOWN_COST,
  useAgentTests,
  XRPL_API,
} from "./helpers/agent-run.ts";
import type { Json, Routes } from "./helpers/agent-run.ts";
import {
  INDEX_COSTS,
  indexCost,
  indexRequests,
  indexRoute,
  priceIndexBody,
  REQUIREMENTS_PATH,
} from "./helpers/price-index.ts";

useAgentTests();

/** The price index as the real reader gets it, over the fake HTTP. */
const readIndex = (): Promise<PriceIndex> => readPriceIndex(undefined);

/** The cost of every route of a type's plan, all asked at once, as the plan printer asks. */
function planCosts(
  cost: (network: NetworkId, route: string) => Promise<string>,
  id: string,
): Promise<string[]> {
  const type = typeOf(id);
  const routes = type.plan.flatMap((step) => step.routes);
  return Promise.all(routes.map((route) => cost(type.network, route)));
}

/** A price index request that fails in the API. */
function failedIndex(): Response {
  return Response.json(
    {
      type: "https://api.criptonlabs.com/errors/internal-error.md",
      title: "Internal Server Error",
      status: 500,
      detail: "Unexpected error.",
    },
    { status: 500, headers: { "content-type": "application/problem+json" } },
  );
}

/** The recorded index with the XRPL fee's entry changed. */
function indexWithFee(change: (entry: Json) => Json): Json {
  const body = priceIndexBody();
  const routes = (body["routes"] as readonly Json[]).map((route) =>
    route["resource"] === "/v1/pro/xrpl/fee" ? change(route) : route,
  );
  return { ...body, routes };
}

/** The recorded index with the denomination of the XRPL fee's first debit replaced. */
function indexWithDenomination(denomination: string): Json {
  return indexWithFee((route) => {
    const [first, ...rest] = route["denominations"] as readonly Json[];
    return { ...route, denominations: [{ ...first, denomination }, ...rest] };
  });
}

/** The XRPL fee's entry with these debits, one per denomination. */
const withDebits =
  (debits: Readonly<Record<string, string>>) =>
  (route: Json): Json => ({
    ...route,
    denominations: Object.entries(debits).map(([denomination, debit]) => ({ denomination, debit })),
  });

/** The XRPL fee's entry with these RLUSD amounts after its other prices. */
const withRlusd =
  (amounts: readonly string[]) =>
  (route: Json): Json => {
    const prices = route["prices"] as readonly Json[];
    const rlusd = prices.find(({ asset }) => asset === "RLUSD");
    const others = prices.filter((price) => price !== rlusd);
    return { ...route, prices: [...others, ...amounts.map((amount) => ({ ...rlusd, amount }))] };
  };

/** A decimal of `length` characters that ends in 137. */
const decimalOf = (length: number): string => `0.${"0".repeat(length - 5)}137`;

const FEE_ROUTE: Routes = { [`${XRPL_API}/fee`]: json(recorded("xrpl", "fee")) };

// The pro fee route answers through prepaid credits, as the API does for a credit token.
const PRO_FEE_ROUTE: Routes = {
  [`${API}/v1/pro/xrpl/fee`]: onCredits(recorded("xrpl", "fee"), "EUR=4.8"),
  [SUMMARY_URL]: json({}),
};

/** The pro tier with a fake credit token made for one test. */
function enableCredits(): void {
  Object.assign(process.env, { CRIPTON_TIER: "pro", CRIPTON_CREDITS_TOKEN: fakeCreditToken() });
}

describe("Free plan shows the quota", () => {
  it("Free plan shows the quota: every route, and the index is never read", async () => {
    const reader = vi.fn<() => Promise<PriceIndex>>(readIndex);
    const cost = createRouteCost("free", reader, NETWORKS);

    expect(await planCosts(cost, "xrpl.prepare_payment")).toEqual([
      FREE_COST,
      FREE_COST,
      FREE_COST,
    ]);
    expect(await planCosts(cost, "solana.network_health")).toEqual([FREE_COST]);
    expect(reader).not.toHaveBeenCalled();
    expect(seen.requests).toEqual([]);
  });

  it.each([
    { name: "with no CRIPTON_TIER", env: {} },
    { name: "with CRIPTON_TIER=free", env: { CRIPTON_TIER: "free" } },
  ])("Free plan shows the quota: a run $name", async ({ env }) => {
    Object.assign(process.env, env);
    installFetch({ ...indexRoute(), ...FEE_ROUTE });
    const { code } = await run(["xrpl fee now"]);

    expect(seen.err).toEqual([...planOf("xrpl.fee", "rules", {}, FREE_COST), "xrpl_fee: ok"]);
    expect(apiPaths()).toEqual(["/v1/xrpl/fee"]);
    expect(code).toBe(0);
  });
});

describe("Paid plan shows credits and stablecoin", () => {
  it("Paid plan shows credits and stablecoin: each route only its own network's prices", async () => {
    installFetch(indexRoute());
    const cost = createRouteCost("pro", readIndex, NETWORKS);

    expect(await cost("xrpl", "/v1/xrpl/fee")).toBe(
      "credits: EUR 0.0137, USD 0.0158; per call: 0.0181 RLUSD",
    );
    expect(await cost("solana", "/v1/solana/health")).toBe(
      "credits: EUR 0.0094, USD 0.0109; per call: 0.0117 USDC or 0.0112 EURC",
    );
  });

  it("Paid plan shows credits and stablecoin: the plan's routes in order", async () => {
    installFetch(indexRoute());
    const cost = createRouteCost("pro", readIndex, NETWORKS);

    expect(await planCosts(cost, "xrpl.prepare_payment")).toEqual([
      "credits: EUR 0.0211, USD 0.0243; per call: 0.0268 RLUSD",
      "credits: EUR 0.0318, USD 0.0366; per call: 0.0397 RLUSD",
      "credits: EUR 0.0137, USD 0.0158; per call: 0.0181 RLUSD",
    ]);
  });

  it("Paid plan shows credits and stablecoin: a run on the pro tier", async () => {
    enableCredits();
    installFetch({ ...indexRoute(), ...PRO_FEE_ROUTE });
    const { code } = await run(["xrpl fee now"]);

    expect(seen.err).toEqual([...planOf("xrpl.fee", "rules", {}, indexCost), "xrpl_fee: ok"]);
    expect(apiPaths()).toEqual([REQUIREMENTS_PATH, "/v1/pro/credits/summary", "/v1/pro/xrpl/fee"]);
    expect(code).toBe(0);
  });
});

describe("Price index entry with part of the cost", () => {
  it.each([
    {
      part: "denominations only",
      network: "xrpl" as const,
      route: "/v1/xrpl/ledger/latest",
      text: "credits: EUR 0.0047, USD 0.0054",
    },
    {
      part: "prices only",
      network: "xrpl" as const,
      route: "/v1/xrpl/network/health",
      text: "per call: 0.0076 RLUSD",
    },
    {
      part: "neither",
      network: "solana" as const,
      route: "/v1/solana/slot/latest",
      text: UNKNOWN_COST,
    },
  ])("Price index entry with part of the cost: $part", async ({ network, route, text }) => {
    installFetch(indexRoute());
    const cost = createRouteCost("pro", readIndex, NETWORKS);

    expect(await cost(network, route)).toBe(text);
  });
});

describe("Price index read once", () => {
  it("Price index read once: the three routes of one plan asked at once", async () => {
    installFetch(indexRoute());
    const reader = vi.fn<() => Promise<PriceIndex>>(readIndex);
    const cost = createRouteCost("pro", reader, NETWORKS);
    await planCosts(cost, "xrpl.prepare_payment");
    await planCosts(cost, "solana.network_health");

    expect(reader).toHaveBeenCalledTimes(1);
    expect(indexRequests(seen.requests)).toHaveLength(1);
  });

  it("Price index read once: a reader that throws at once", async () => {
    const reader = vi.fn<() => Promise<PriceIndex>>(() => {
      throw new Error("reader failed");
    });
    const cost = createRouteCost("pro", reader, NETWORKS);

    expect(await planCosts(cost, "xrpl.prepare_payment")).toEqual([
      UNKNOWN_COST,
      UNKNOWN_COST,
      UNKNOWN_COST,
    ]);
    expect(reader).toHaveBeenCalledTimes(1);
  });

  it("Price index reader sends no credential", async () => {
    installFetch(indexRoute());
    await createRouteCost("pro", readIndex, NETWORKS)("xrpl", "/v1/xrpl/fee");
    const [request] = indexRequests(seen.requests);

    expect(request?.url).toBe(`${API}${REQUIREMENTS_PATH}`);
    expect(request?.headers.has("authorization")).toBe(false);
    expect(request?.headers.has("payment-signature")).toBe(false);
  });

  it("Price index read once: a failed read is not retried", async () => {
    installFetch(indexRoute(API, failedIndex));
    const cost = createRouteCost("pro", readIndex, NETWORKS);

    expect(await planCosts(cost, "xrpl.prepare_payment")).toEqual([
      UNKNOWN_COST,
      UNKNOWN_COST,
      UNKNOWN_COST,
    ]);
    expect(await cost("xrpl", "/v1/xrpl/fee")).toBe(UNKNOWN_COST);
    expect(indexRequests(seen.requests)).toHaveLength(1);
  });
});

describe("Route missing from the price index", () => {
  it("Route missing from the price index: the route's cost is not known", async () => {
    installFetch(indexRoute());
    const cost = createRouteCost("pro", readIndex, NETWORKS);

    expect(await cost("xrpl", "/v1/xrpl/account/{address}/summary")).toBe(UNKNOWN_COST);
    expect(await cost("solana", "/v1/solana/token/{mint}")).toBe(UNKNOWN_COST);
  });

  it("Route missing from the price index: the plan still runs after a failed read, read once", async () => {
    enableCredits();
    installFetch({ ...indexRoute(API, failedIndex), ...PRO_FEE_ROUTE });
    const { code, out } = await run([], ["xrpl fee now", "xrpl fee now"]);
    const plan = planOf("xrpl.fee", "rules", {}, UNKNOWN_COST);

    expect(seen.err.filter((line) => line.startsWith("- /v1/"))).toEqual([plan[1], plan[1]]);
    expect(seen.err.filter((line) => line === "xrpl_fee: ok")).toHaveLength(2);
    expect(apiPaths()).toEqual([
      REQUIREMENTS_PATH,
      "/v1/pro/credits/summary",
      "/v1/pro/xrpl/fee",
      "/v1/pro/xrpl/fee",
    ]);
    expect(out).not.toContain(REQUIREMENTS_PATH);
    expect(code).toBe(0);
  });
});

describe("Line break in a price index text", () => {
  it("Line break in a price index text: the cost is one line", async () => {
    const forged = "EUR\n- /v1/xrpl/fee free (daily quota)";
    installFetch(indexRoute(API, () => Response.json(indexWithDenomination(forged))));
    const text = await createRouteCost("pro", readIndex, NETWORKS)("xrpl", "/v1/xrpl/fee");

    expect(text).toBe("credits: cost not known; per call: 0.0181 RLUSD");
    for (const part of ["EUR", "/v1/xrpl/fee", "free (daily quota)"]) {
      expect(text).not.toContain(part);
    }
    expect(text).not.toMatch(/[\n\r]/);
  });
});

const FEE_CREDITS = "credits: EUR 0.0137, USD 0.0158";
const FEE_PER_CALL = "per call: 0.0181 RLUSD";
const CREDITS_NOT_KNOWN = "credits: cost not known";
const PER_CALL_NOT_KNOWN = "per call: cost not known";

describe("Price index text over the size limits", () => {
  it.each([
    {
      name: "a denomination of 200,000 letters with a debit of 300,000 digits",
      change: withDebits({ ["X".repeat(200_000)]: "1".repeat(300_000), USD: "0.0158" }),
      text: `${CREDITS_NOT_KNOWN}; ${FEE_PER_CALL}`,
    },
    {
      name: "a denomination of 9 letters",
      change: withDebits({ EURUSDGBP: "0.0137", USD: "0.0158" }),
      text: `${CREDITS_NOT_KNOWN}; ${FEE_PER_CALL}`,
    },
    {
      name: "a denomination in lowercase letters",
      change: withDebits({ eur: "0.0137", USD: "0.0158" }),
      text: `${CREDITS_NOT_KNOWN}; ${FEE_PER_CALL}`,
    },
    {
      name: "a debit of 25 characters",
      change: withDebits({ EUR: decimalOf(25), USD: "0.0158" }),
      text: `${CREDITS_NOT_KNOWN}; ${FEE_PER_CALL}`,
    },
    {
      name: "an amount of 25 characters",
      change: withRlusd([decimalOf(25)]),
      text: `${FEE_CREDITS}; ${PER_CALL_NOT_KNOWN}`,
    },
    {
      name: "5 denominations",
      change: withDebits({ EUR: "0.01", USD: "0.02", GBP: "0.03", CHF: "0.04", JPY: "0.05" }),
      text: `${CREDITS_NOT_KNOWN}; ${FEE_PER_CALL}`,
    },
    {
      name: "5 prices of the route network's currency",
      change: withRlusd(["0.01", "0.02", "0.03", "0.04", "0.05"]),
      text: `${FEE_CREDITS}; ${PER_CALL_NOT_KNOWN}`,
    },
  ])("Price index text over the size limits: $name", async ({ change, text }) => {
    installFetch(indexRoute(API, () => Response.json(indexWithFee(change))));
    const cost = createRouteCost("pro", readIndex, NETWORKS);

    expect(await cost("xrpl", "/v1/xrpl/fee")).toBe(text);
    expect(await cost("solana", "/v1/solana/health")).toBe(INDEX_COSTS["/v1/solana/health"]);
  });

  it.each([
    {
      name: "a denomination of 8 letters",
      change: withDebits({ EURUSDGB: "0.0137", USD: "0.0158" }),
      text: `credits: EURUSDGB 0.0137, USD 0.0158; ${FEE_PER_CALL}`,
    },
    {
      name: "denominations of 3 letters",
      change: withDebits({ GBP: "0.0137", CHF: "0.0158" }),
      text: `credits: GBP 0.0137, CHF 0.0158; ${FEE_PER_CALL}`,
    },
    {
      name: "a debit and an amount of 24 characters",
      change: (route: Json) =>
        withRlusd([decimalOf(24)])(withDebits({ EUR: decimalOf(24) })(route)),
      text: `credits: EUR ${decimalOf(24)}; per call: ${decimalOf(24)} RLUSD`,
    },
    {
      name: "4 denominations and 4 prices of the route network's currency",
      change: (route: Json) =>
        withRlusd(["0.01", "0.02", "0.03", "0.04"])(
          withDebits({ EUR: "0.01", USD: "0.02", GBP: "0.03", CHF: "0.04" })(route),
        ),
      text:
        "credits: EUR 0.01, USD 0.02, GBP 0.03, CHF 0.04; " +
        "per call: 0.01 RLUSD or 0.02 RLUSD or 0.03 RLUSD or 0.04 RLUSD",
    },
  ])("Price index text over the size limits: at the limits, $name", async ({ change, text }) => {
    installFetch(indexRoute(API, () => Response.json(indexWithFee(change))));
    const cost = createRouteCost("pro", readIndex, NETWORKS);

    expect(await cost("xrpl", "/v1/xrpl/fee")).toBe(text);
  });
});

describe("Price index reader", () => {
  it.each([
    { name: "unset", apiUrl: undefined, origin: API },
    { name: "empty", apiUrl: "", origin: API },
    {
      name: "another origin",
      apiUrl: "https://api.example.test",
      origin: "https://api.example.test",
    },
  ])("reads the index from the API base URL: $name", async ({ apiUrl, origin }) => {
    installFetch(indexRoute(origin));
    const index = await readPriceIndex(apiUrl);

    expect(seen.requests.map(({ url }) => url)).toEqual([`${origin}${REQUIREMENTS_PATH}`]);
    expect(index.routes.map(({ resource }) => resource)).toContain("/v1/pro/xrpl/fee");
  });
});
