import { COST_NOT_KNOWN } from "../api-cost.ts";
import type { NetworkAdapter, NetworkId, PriceIndex } from "../networks/types.ts";
import type { RouteCost } from "./plan.ts";

const FREE = "free (daily quota)";

type Entry = PriceIndex["routes"][number];

const MAX_LISTED = 4;
const MAX_DECIMAL = 24;
const DENOMINATION = /^[A-Z]{3,8}$/;

const shownDecimal = (text: string): boolean => text.length <= MAX_DECIMAL;

function creditsPart(entry: Entry): string | undefined {
  const { denominations } = entry;
  if (denominations.length === 0) return undefined;
  const shown =
    denominations.length <= MAX_LISTED &&
    denominations.every(
      ({ denomination, debit }) => DENOMINATION.test(denomination) && shownDecimal(debit),
    );
  if (!shown) return `credits: ${COST_NOT_KNOWN}`;
  return `credits: ${denominations.map(({ denomination, debit }) => `${denomination} ${debit}`).join(", ")}`;
}

function pricePart(entry: Entry, adapter: NetworkAdapter | undefined): string | undefined {
  const own = entry.prices.filter(({ asset }) => adapter?.currencies.includes(asset) === true);
  if (own.length === 0) return undefined;
  if (own.length > MAX_LISTED || !own.every(({ amount }) => shownDecimal(amount))) {
    return `per call: ${COST_NOT_KNOWN}`;
  }
  return `per call: ${own.map(({ amount, asset }) => `${amount} ${asset}`).join(" or ")}`;
}

function entryText(entry: Entry | undefined, adapter: NetworkAdapter | undefined): string {
  if (entry === undefined) return COST_NOT_KNOWN;
  const parts = [creditsPart(entry), pricePart(entry, adapter)].filter(
    (part): part is string => part !== undefined,
  );
  return parts.length === 0 ? COST_NOT_KNOWN : parts.join("; ");
}

/** The cost port of one run: the free quota, or each route's entry of the price index, read once. */
export function createRouteCost(
  tier: "free" | "pro",
  readIndex: () => Promise<PriceIndex>,
  adapters: readonly NetworkAdapter[],
): RouteCost {
  if (tier === "free") return async () => FREE;
  let pending: Promise<PriceIndex> | undefined;
  return async (network: NetworkId, route: string) => {
    pending ??= Promise.resolve().then(readIndex);
    const adapter = adapters.find(({ id }) => id === network);
    const resource = `/v1/pro/${route.slice("/v1/".length)}`;
    try {
      const index = await pending;
      return entryText(
        index.routes.find((entry) => entry.resource === resource),
        adapter,
      );
    } catch {
      return COST_NOT_KNOWN;
    }
  };
}
