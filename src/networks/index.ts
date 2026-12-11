import { createSharedSessionBudget, createXrplAgentKit } from "@criptonlabs/agent-apis-xrpl";
import { solana } from "./solana.ts";
import type { NetworkAdapter, PriceIndex, SharedSessionBudget } from "./types.ts";
import { xrpl } from "./xrpl.ts";

export type {
  AiSdkTool,
  ApiCall,
  ApiCallCost,
  NetworkAdapter,
  NetworkId,
  PriceIndex,
  SharedSessionBudget,
  ToolOptions,
} from "./types.ts";

const INVALID_BUDGET =
  "CRIPTON_SESSION_BUDGET must be a positive decimal amount (for example 0.50).";

/** One joint session budget for both kits; none when the value is unset or empty. */
export function sharedBudget(
  value: string | undefined,
):
  | { readonly ok: true; readonly budget?: SharedSessionBudget }
  | { readonly ok: false; readonly message: string } {
  if (value === undefined || value === "") return { ok: true };
  try {
    return { ok: true, budget: createSharedSessionBudget(value) };
  } catch {
    return { ok: false, message: INVALID_BUDGET };
  }
}

/** The price index, read with no credential from the API base URL that the tools use. */
export function readPriceIndex(apiUrl: string | undefined): Promise<PriceIndex> {
  const kit =
    apiUrl === undefined || apiUrl === ""
      ? createXrplAgentKit()
      : createXrplAgentKit({ baseUrl: apiUrl });
  return kit.prices();
}

/** Every supported network, in the order that the starter shows them. */
export const NETWORKS: readonly NetworkAdapter[] = [xrpl, solana];

/** The network of an API path such as `/v1/xrpl/fee` or `/v1/pro/solana/health`; undefined for none. */
export function adapterOfPath(path: string): NetworkAdapter | undefined {
  return NETWORKS.find(
    ({ routePrefix }) =>
      path.startsWith(routePrefix) || path.startsWith(`/v1/pro/${routePrefix.slice(4)}`),
  );
}

/** The network of a tool name such as `xrpl_fee`; undefined for none. */
export function adapterOfTool(toolName: string): NetworkAdapter | undefined {
  return NETWORKS.find(({ id }) => toolName.startsWith(`${id}_`));
}
