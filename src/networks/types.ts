import type { SharedSessionBudget, XrplAgentKit } from "@criptonlabs/agent-apis-xrpl";
import type { AiSdkTool, ApiCall, ApiCallCost } from "@criptonlabs/agent-apis-xrpl/ai-sdk";

export type { AiSdkTool, ApiCall, ApiCallCost, SharedSessionBudget };

/** The kit's price index, as `prices()` maps it. */
export type PriceIndex = Awaited<ReturnType<XrplAgentKit["prices"]>>;

/** What the kit's tool builder takes: the observer of every API request, and the joint budget. */
export interface ToolOptions {
  readonly onApiCall: (call: ApiCall) => void;
  readonly sessionBudget?: SharedSessionBudget;
}

/** The networks that the starter supports. */
export type NetworkId = "xrpl" | "solana";

/** What the starter needs to know of one network; the kit of the network does the rest. */
export interface NetworkAdapter {
  readonly id: NetworkId;
  readonly name: string;
  /** The start of the path of every route of the network, such as `/v1/xrpl/`. */
  readonly routePrefix: string;
  /** The names of the currencies that payments on the network use. */
  readonly currencies: readonly string[];
  /** The asset names that a question may use, each with the id that the kit's inputs take. */
  readonly assets: Readonly<Record<string, string>>;
  /** The currency name of a payment's asset; any other asset as it is. */
  assetName(asset: string): string;
  /** True when the text is an address of the network. */
  isAddress(text: string): boolean;
  /** True when the text is a secret key of the network, which a question must never hold. */
  isSecretKey?(text: string): boolean;
  /** The input formats of the network, by name. */
  readonly formats: Readonly<Record<string, (text: string) => boolean>>;
  /** The kit's tools; `onApiCall` hears of every API request that they send. */
  tools(options: ToolOptions): Record<string, AiSdkTool>;
  /** One free API request, to show that the network answers. */
  quickstart(): Promise<{ readonly data: unknown }>;
}
