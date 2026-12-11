import { readFileSync } from "node:fs";
import { API, UNKNOWN_COST } from "./agent-run.ts";
import type { Answer, Json, Routes } from "./agent-run.ts";

/** The path of the price index, which the API sends with no credential. */
export const REQUIREMENTS_PATH = "/v1/pro/requirements";

/**
 * A trimmed API body of `GET /v1/pro/requirements`, with invented values: it leaves out the
 * top-level `assets`, `xrpl` and `bundles` and keeps `tools` empty, which the kit does not read.
 * The credits-only entry of `/v1/pro/xrpl/ledger/latest` models a rollback price table
 * (2026-11-11); in the current table every pro route is paid per call or with credits.
 * The RLUSD amounts differ from the USDC ones on purpose, unlike the API, which sets them equal,
 * so that a test can tell which network's price a route shows.
 */
export function priceIndexBody(): Json {
  const url = new URL("../fixtures/price-index.json", import.meta.url);
  return JSON.parse(readFileSync(url, "utf8")) as Json;
}

/** The fake route of the price index on an origin, answering `answer` or the recorded body. */
export function indexRoute(origin = API, answer?: Answer): Routes {
  const recordedBody = priceIndexBody();
  return { [`${origin}${REQUIREMENTS_PATH}`]: answer ?? (() => Response.json(recordedBody)) };
}

/** The price index requests sent so far, among the given ones. */
export function indexRequests(requests: readonly Request[]): Request[] {
  return requests.filter(({ url }) => new URL(url).pathname === REQUIREMENTS_PATH);
}

/** What the plan and option lines show for each route on the `pro` tier with the recorded index. */
export const INDEX_COSTS: Readonly<Record<string, string>> = {
  "/v1/xrpl/fee": "credits: EUR 0.0137, USD 0.0158; per call: 0.0181 RLUSD",
  "/v1/xrpl/payment-readiness": "credits: EUR 0.0211, USD 0.0243; per call: 0.0268 RLUSD",
  "/v1/xrpl/paths": "credits: EUR 0.0318, USD 0.0366; per call: 0.0397 RLUSD",
  "/v1/solana/health": "credits: EUR 0.0094, USD 0.0109; per call: 0.0117 USDC or 0.0112 EURC",
  "/v1/xrpl/ledger/latest": "credits: EUR 0.0047, USD 0.0054",
  "/v1/xrpl/network/health": "per call: 0.0076 RLUSD",
};

/** The cost of a route with the recorded index: its line, or not known for a route it lacks. */
export function indexCost(route: string): string {
  return INDEX_COSTS[route] ?? UNKNOWN_COST;
}
