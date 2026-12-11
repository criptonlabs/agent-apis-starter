import { xrpl } from "../networks/xrpl.ts";
import {
  cell,
  field,
  flag,
  list,
  measure,
  noneOr,
  NOT_AVAILABLE,
  orNone,
  orWord,
  readable,
  registryText,
  rowLines,
  show,
  text,
  word,
  words,
  onOneLine,
  refusalsOnOneLine,
} from "./format.ts";
import {
  fieldsOf,
  forward,
  optional,
  required,
  type Conversions,
  type InputSpec,
  type ProfileId,
  type QuestionType,
} from "./types.ts";

interface Entry {
  readonly name: string;
  readonly keywords: QuestionType["keywords"];
  readonly title: string;
  readonly tool: string;
  readonly routes: readonly string[];
  readonly inputs?: readonly InputSpec[];
  readonly conversions?: Conversions;
  /** The tool returns an unsigned transaction. */
  readonly prepares?: true;
  readonly aliases?: readonly string[];
  readonly fields: readonly string[];
  readonly conclude: QuestionType["conclude"];
  readonly refusals?: QuestionType["refusals"];
  readonly profiles?: readonly ProfileId[];
}

function xrplType(entry: Entry): QuestionType {
  const id = `xrpl.${entry.name}`;
  return {
    id,
    network: "xrpl",
    title: entry.title,
    keywords: entry.keywords,
    inputs: entry.inputs ?? [],
    plan: [
      {
        tool: entry.tool,
        routes: entry.routes.map((route) => `/v1/xrpl/${route}`),
        input: forward(entry.conversions),
        ...(entry.prepares === true ? { prepares: true } : {}),
      },
    ],
    ...(entry.aliases === undefined ? {} : { aliases: entry.aliases }),
    fields: fieldsOf(...entry.fields),
    conclude: onOneLine(entry.conclude),
    ...(entry.refusals === undefined ? {} : { refusals: refusalsOnOneLine(entry.refusals) }),
    profiles: ["general", ...(entry.profiles ?? [])],
  };
}

const address = (name: string, description: string): InputSpec =>
  required(name, "xrpl-address", description);
const asset = (name: string, description: string): InputSpec =>
  required(name, "xrpl-asset", description);
const amount = required("amount", "decimal", "The amount, as a decimal number");
const window = (description: string): InputSpec => optional("window", "word", description);
const depth = optional(
  "depth",
  "integer",
  "How many price levels to read per side; the API serves buckets of 10, 50 or 100 levels",
);
const domain = optional("domain", "hex64", "The permissioned domain id, 64 hexadecimal characters");
const marker = optional("marker", "word", "The marker of the next page of results");
const limit = optional("limit", "integer", "The most rows to return");
const destinationTag = optional("destinationTag", "integer", "The destination tag");

const first = (results: readonly unknown[]): unknown => results[0];

/** An asset as shown: the part before the first dot goes through the adapter's names. */
function assetText(asset: unknown): string {
  if (typeof asset !== "string") return NOT_AVAILABLE;
  const head = asset.split(".")[0] ?? asset;
  return `${xrpl.assetName(head)}${asset.slice(head.length)}`;
}

/** A currency as shown: the text that the API sent, else the code through the adapter's names. */
function currencyText(source: unknown): string {
  const code = field(source, "currency");
  const fallback = typeof code === "string" ? xrpl.assetName(code) : NOT_AVAILABLE;
  return readable(field(source, "currency_ascii"), fallback);
}

/** An `{asset, value}` amount as `<value> <asset>`. */
function amountText(amountValue: unknown): string {
  const value = field(amountValue, "value");
  if (show(value) === NOT_AVAILABLE) return NOT_AVAILABLE;
  return `${show(value)} ${assetText(field(amountValue, "asset"))}`;
}

const amountAt = (source: unknown, path: string): string => amountText(field(source, path));
const pathText = (path: unknown): string =>
  Array.isArray(path) ? path.map(assetText).join(", ") : NOT_AVAILABLE;
const inOut = (source: unknown, path: string): string =>
  `${text(source, `${path}.out.count`)} out, ${text(source, `${path}.in.count`)} in`;
const lines = (...parts: readonly (string | readonly string[])[]): string =>
  parts.flat().join("\n");

const concludeFee = (results: readonly unknown[]): string => {
  const r = first(results);
  return `XRPL fee now: economy ${measure(r, "fee.economy_drops", " drops")}, standard ${measure(r, "fee.standard_drops", " drops")}, priority ${measure(r, "fee.priority_drops", " drops")}. Congestion: ${word(r, "congestion.band")}. Queue full: ${flag(r, "queue_full")}.`;
};

const concludeNetworkHealth = (results: readonly unknown[]): string => {
  const r = first(results);
  return lines(
    `XRPL network health: ${word(r, "status")}. Ledger index: ${text(r, "ledger_index")}. Median latency: ${measure(r, "median_latency_ms", " ms")}.`,
    "Nodes:",
    rowLines(field(r, "nodes"), (n) => `${text(n, "member")}: ${text(n, "state")}`),
  );
};

const concludeHealthHistory = (results: readonly unknown[]): string => {
  const r = first(results);
  return lines(
    `XRPL network health over ${text(r, "window")}:`,
    rowLines(
      field(r, "nodes"),
      (n) =>
        `${text(n, "member")}: uptime ${measure(n, "uptime_pct", "%")}, median latency ${measure(n, "median_latency_ms", " ms")}`,
    ),
  );
};

const concludeLatestLedger = (results: readonly unknown[]): string => {
  const r = first(results);
  return `Latest validated XRPL ledger: ${text(r, "ledger_index")}. Close time: ${text(r, "close_time")}. Close age: ${measure(r, "close_age_seconds", " s")}.`;
};

const concludeOrderbook = (results: readonly unknown[]): string => {
  const r = first(results);
  return `XRPL order book: best bid ${orNone(field(r, "best_bid"))}, best ask ${orNone(field(r, "best_ask"))}, mid ${text(r, "mid")}, spread ${measure(r, "spread_bps", " bps")}. Crossed: ${flag(r, "crossed")}. Funded depth: bid ${text(r, "funded_total.bid_depth")}, ask ${text(r, "funded_total.ask_depth")}.`;
};

const bestVenue = (r: unknown): string => noneOr(field(r, "venues.best"), words);

const concludeSlippage = (results: readonly unknown[]): string => {
  const r = first(results);
  return `XRPL slippage (${word(r, "side")}): filled ${text(r, "filled")}, partial: ${flag(r, "partial")}, insufficient liquidity: ${flag(r, "insufficient_liquidity")}. Average price: ${text(r, "avg_price")}. Average price after fees: ${text(r, "avg_price_after_fees")}. Slippage: ${measure(r, "slippage_pct", "%")}. Best venue: ${bestVenue(r)}.`;
};

/** What a DEX quote quotes: buying its amount of the base asset with the quote asset. */
const dexDirection = (q: unknown): string =>
  `buying ${text(q, "amount")} ${namedAsset(field(q, "base"))} with ${namedAsset(field(q, "quote"))}`;

/** An asset id through the adapter's names, as one line. */
const namedAsset = (asset: unknown): string =>
  typeof asset === "string" ? xrpl.assetName(asset) : NOT_AVAILABLE;

const concludeDexQuote = (results: readonly unknown[]): string => {
  const r = first(results);
  return `XRPL DEX quote for ${dexDirection(r)}: filled ${text(r, "filled")}, partial: ${flag(r, "partial")}. Average price: ${text(r, "avgPrice")}. Slippage: ${measure(r, "slippagePct", "%")}. Best venue: ${noneOr(field(r, "bestVenue"), words)}. AMM status: ${word(r, "ammStatus")}.`;
};

const dexQuoteRefusals: NonNullable<QuestionType["refusals"]> = {
  "slippage-over-limit": (details) => {
    const q = field(details, "quote");
    return `XRPL DEX quote for ${dexDirection(q)} refused: slippage is over the limit. Slippage: ${measure(q, "slippagePct", "%")}. Filled ${text(q, "filled")}, partial: ${flag(q, "partial")}. Average price: ${text(q, "avgPrice")}. Best venue: ${noneOr(field(q, "bestVenue"), words)}. AMM status: ${word(q, "ammStatus")}.`;
  },
};

const concludeAmm = (results: readonly unknown[]): string => {
  const r = first(results);
  return `XRPL AMM pool: reserve A ${text(r, "reserve_a")}, reserve B ${text(r, "reserve_b")}. Trading fee: ${measure(r, "trading_fee_pct", "%")}. Spot A per B: ${text(r, "spot_a_per_b")}. Spot B per A: ${text(r, "spot_b_per_a")}. A frozen: ${flag(r, "a_frozen")}. B frozen: ${flag(r, "b_frozen")}.`;
};

const concludeAccountSummary = (results: readonly unknown[]): string => {
  const r = first(results);
  return lines(
    `XRPL account: balance ${text(r, "balance_xrp")} XRP, owner count ${text(r, "owner_count")}. Transfer fee: ${measure(r, "transfer_fee_pct", "%")}. Requires destination tag: ${flag(r, "flags.require_dest_tag")}. Deposit auth: ${flag(r, "flags.deposit_auth")}. Master key disabled: ${flag(r, "flags.disable_master")}. Issuer: ${flag(r, "is_issuer")}. Lines truncated: ${flag(r, "lines_truncated")}.`,
    "Trust lines:",
    rowLines(field(r, "trust_lines"), (l) => `${currencyText(l)}: ${text(l, "balance")}`),
  );
};

const concludeAccountLines = (results: readonly unknown[]): string => {
  const r = first(results);
  return lines(
    "XRPL trust lines:",
    rowLines(
      field(r, "lines"),
      (l) =>
        `${text(l, "peer")} ${currencyText(l)}: balance ${text(l, "balance")}, limit ${text(l, "line_limit")}, frozen: ${flag(l, "freeze")}`,
    ),
    `Marker: ${orNone(field(r, "marker"))}`,
  );
};

const concludeAccountTransactions = (results: readonly unknown[]): string => {
  const r = first(results);
  return lines(
    "Recent XRPL transactions:",
    rowLines(
      field(r, "transactions"),
      (t) =>
        `${text(t, "hash")}: ${text(t, "type")}, ${text(t, "result")}, ${text(t, "direction")}, delivered ${amountAt(t, "delivered")}, closed ${text(t, "close_time")}`,
    ),
    `Marker: ${orNone(field(r, "marker"))}`,
  );
};

const concludeToken = (results: readonly unknown[]): string => {
  const r = first(results);
  return `XRPL token ${currencyText(r)} issued by ${text(r, "issuer")}. Transfer fee: ${measure(r, "transfer_fee_pct", "%")}. Global freeze: ${flag(r, "flags.global_freeze")}. Clawback allowed: ${flag(r, "flags.allow_clawback")}. Requires auth: ${flag(r, "flags.require_auth")}. Blackholed: ${flag(r, "blackholed")}. Obligations: ${text(r, "obligations")}. Obligations status: ${word(r, "obligations_status")}.`;
};

const concludePaymentReadiness = (results: readonly unknown[]): string => {
  const r = first(results);
  return `XRPL payment readiness: ${word(r, "verdict")}. Reasons: ${list(r, "reasons")}. Warnings: ${list(r, "warnings")}. Checks failed: ${list(r, "checks_failed")}. Fee: ${measure(r, "fee_drops", " drops")}. Max sendable: ${amountAt(r, "max_sendable")}.`;
};

const concludePaths = (results: readonly unknown[]): string => {
  const r = first(results);
  return lines(
    "XRPL payment paths:",
    rowLines(
      field(r, "alternatives"),
      (a) =>
        `source ${amountAt(a, "source_amount")}, effective price ${text(a, "effective_price")}, cheapest: ${flag(a, "cheapest")}, suggested send max ${text(a, "suggested_send_max")}`,
    ),
    `Paths may be non-optimal: ${flag(r, "paths_may_be_non_optimal")}. Warnings: ${list(r, "warnings")}.`,
  );
};

const concludePreparePayment = (results: readonly unknown[]): string => {
  const r = first(results);
  return `Unsigned XRPL payment prepared. Readiness: ${word(r, "readiness.verdict")}. Fee: ${text(r, "fee.tier")} tier, ${measure(r, "fee.drops", " drops")}. Congestion: ${word(r, "fee.congestionBand")}.`;
};

const refusalTail = (details: Readonly<Record<string, unknown>>): string =>
  `Reasons: ${list(details, "reasons")}. Warnings: ${list(details, "warnings")}. Checks failed: ${list(details, "checksFailed")}.`;

const preparePaymentRefusals: NonNullable<QuestionType["refusals"]> = {
  "payment-not-ready": (details) => `Payment not prepared: not ready. ${refusalTail(details)}`,
  "payment-readiness-unknown": (details) =>
    `Payment not prepared: readiness unknown. ${refusalTail(details)}`,
  "no-path-found": () => "Payment not prepared: no payment path was found.",
  "fee-over-cap": () => "Payment not prepared: the network fee is over the fee cap.",
};

const concludeAddressKind = (results: readonly unknown[]): string => {
  const r = first(results);
  return `XRPL address kind: ${word(r, "kind")}. Payment hints: ${list(r, "payment_hints")}. Requires destination tag: ${flag(r, "flags.require_dest_tag")}. Deposit auth: ${flag(r, "flags.deposit_auth")}. Blackholed: ${flag(r, "blackholed")}.`;
};

const concludeStablecoin = (results: readonly unknown[]): string => {
  const r = first(results);
  return `XRPL stablecoin check: canonical: ${flag(r, "canonical")}. Impersonation risk: ${flag(r, "impersonation_risk")}. Canonical issuer: ${orNone(field(r, "canonical_issuer"))}. Registry entry: ${registryText(r)}. Posture matches registry: ${flag(r, "posture_matches_registry")}. Posture differences: ${list(r, "posture_differences")}.`;
};

const concludeMpt = (results: readonly unknown[]): string => {
  const r = first(results);
  return `XRPL multi-purpose token issued by ${text(r, "issuer")}. Transferable: ${flag(r, "transferable")}. Transfer fee: ${measure(r, "transfer_fee_pct", "%")}. Outstanding: ${text(r, "outstanding_amount")}. Maximum: ${orNone(field(r, "maximum_amount"))}. Headroom: ${text(r, "headroom")}. Locked: ${flag(r, "flags.locked")}. Clawback possible: ${flag(r, "flags.can_clawback")}.`;
};

const concludePaymentVerify = (results: readonly unknown[]): string => {
  const r = first(results);
  return `XRPL payment verification: ${word(r, "verdict")}. Failure code: ${orNone(field(r, "failure_code"))}. Delivered: ${text(r, "delivered.value")}. Excess: ${text(r, "excess.value")}. Ledger index: ${text(r, "ledger_index")}. Settled at: ${text(r, "settled_at")}.`;
};

const concludeX402Preflight = (results: readonly unknown[]): string => {
  const r = first(results);
  return `XRPL x402 preflight: ${word(r, "verdict")}. Blockers: ${list(r, "blockers")}. Warnings: ${list(r, "warnings")}. Readiness: ${word(r, "readiness.verdict")}.`;
};

const matchedCredential = (r: unknown): string =>
  noneOr(
    field(r, "matched_credential"),
    () =>
      `${text(r, "matched_credential.credential_type_ascii")}, expires at ${orWord(field(r, "matched_credential.expires_at"), "never")}`,
  );

const concludeDomainEligibility = (results: readonly unknown[]): string => {
  const r = first(results);
  return `XRPL domain eligibility: DEX verdict ${word(r, "dex_verdict")}, credential verdict ${word(r, "credential_verdict")}. Matched credential: ${matchedCredential(r)}. Checks failed: ${list(r, "checks_failed")}.`;
};

const concludeAccountOffers = (results: readonly unknown[]): string => {
  const r = first(results);
  return lines(
    `XRPL open offers: offer count ${text(r, "totals.offer_count")}, unfunded ${text(r, "totals.unfunded")}.`,
    rowLines(
      field(r, "offers"),
      (o) =>
        `offer ${text(o, "seq")}: sells ${amountAt(o, "sells")}, buys ${amountAt(o, "buys")}, funded ratio ${text(o, "funded_ratio")}, expired: ${flag(o, "expired")}`,
    ),
    `Marker: ${orNone(field(r, "marker"))}`,
  );
};

const concludeAccountCommitments = (results: readonly unknown[]): string => {
  const r = first(results);
  return `XRPL account commitments: deletion blockers ${text(r, "deletion_blockers.total")} (lower bound: ${flag(r, "deletion_blockers.lower_bound")}). Owner reserve: ${measure(r, "owner_reserve_xrp", " XRP")}. Escrows: ${inOut(r, "escrows")}. Payment channels: ${inOut(r, "payment_channels")}. Checks: ${inOut(r, "checks")}. Tickets: ${text(r, "tickets")}. Truncated: ${flag(r, "truncated")}.`;
};

const concludeMarketPressure = (results: readonly unknown[]): string => {
  const r = first(results);
  return `XRPL market pressure: score ${text(r, "score")}, band ${word(r, "band")}. Spread: ${measure(r, "spread_bps", " bps")}. Mid: ${text(r, "mid")}. Reasons: ${list(r, "reasons")}.`;
};

const concludePeg = (results: readonly unknown[]): string => {
  const r = first(results);
  return `XRPL peg status: ${word(r, "status")}. Deviation: ${measure(r, "deviation_bps", " bps")}. Expected price: ${text(r, "expected_price")}. Depth at peg 50: ${text(r, "depth_at_peg_50")}. On-peg ratio: ${text(r, "time_in_band.on_peg_ratio")}. Reasons: ${list(r, "reasons")}.`;
};

const concludeFxBasis = (results: readonly unknown[]): string => {
  const r = first(results);
  return lines(
    "XRPL stablecoin FX basis:",
    rowLines(
      field(r, "legs"),
      (l) =>
        `${readable(field(l, "usd_asset_currency_ascii"), text(l, "usd_asset"))}: implied ${measure(l, "implied_usd_per_eur", " USD per EUR")}, basis ${measure(l, "basis_bps", " bps")}`,
    ),
    `Reference rate: ${text(r, "reference_rate.usd_per_eur")} USD per EUR (${text(r, "reference_rate.rate_date")}). Warnings: ${list(r, "warnings")}.`,
  );
};

const arbitrageLeg = (r: unknown, key: string): string =>
  `${word(r, `${key}.status`)}, gap ${measure(r, `${key}.gap_bps`, " bps")}, net quote profit ${text(r, `${key}.net_quote_profit`)}`;

/** The triangles block; the API leaves the member out when the question did not ask for it. */
const triangleLines = (triangles: unknown): readonly string[] =>
  triangles === undefined
    ? []
    : [
        "Triangles:",
        ...rowLines(
          triangles,
          (t) => `${pathText(field(t, "path"))}: gap ${measure(t, "gap_bps", " bps")}`,
        ),
      ];

const concludeArbitrage = (results: readonly unknown[]): string => {
  const r = first(results);
  return lines(
    `XRPL arbitrage: AMM to order book: ${arbitrageLeg(r, "amm_to_clob")}. Order book to AMM: ${arbitrageLeg(r, "clob_to_amm")}.`,
    triangleLines(field(r, "triangles")),
  );
};

const concludeLiquidityStress = (results: readonly unknown[]): string => {
  const r = first(results);
  return lines(
    `XRPL liquidity stress: score ${text(r, "score")}, band ${word(r, "band")}.`,
    "Components:",
    rowLines(field(r, "components"), (c) => `${word(c, "name")}: ${text(c, "contribution")}`),
    `Reasons: ${list(r, "reasons")}.`,
  );
};

const concludeNetworkMetrics = (results: readonly unknown[]): string => {
  const r = first(results);
  return `XRPL network metrics: fee regime ${word(r, "fee_regime")}. Fee escalated: ${flag(r, "fee.escalated")}. Open ledger fee: ${measure(r, "fee.open_ledger_fee_drops", " drops")}. Ledger fill ratio: ${text(r, "fee.ledger_fill_ratio")}. Burned: ${measure(r, "burn.burned_xrp", " XRP")} over ${measure(r, "window_range.seconds", " seconds")}. Reasons: ${list(r, "reasons")}.`;
};

const concludeNetworkHistory = (results: readonly unknown[]): string => {
  const r = first(results);
  return lines(
    `XRPL network metrics by day, window ${text(r, "window")}.`,
    `Columns: ${list(r, "day_columns")}`,
    rowLines(field(r, "days"), cell, true),
    `Reasons: ${list(r, "reasons")}.`,
  );
};

const concludeAmmFlow = (results: readonly unknown[]): string => {
  const r = first(results);
  return `XRPL AMM flow: drain band ${word(r, "drain.band")}. LP supply change: ${measure(r, "lp_supply.change_pct", "%")}. LP vs hold: ${measure(r, "yield.lp_vs_hold_pct", "%")}. Impermanent loss: ${measure(r, "yield.impermanent_loss_pct", "%")}. Trading fee: ${measure(r, "trading_fee_pct", "%")}. Reasons: ${list(r, "reasons")}.`;
};

const profileLines = (profile: unknown): readonly string[] =>
  Array.isArray(profile) ? rowLines(profile, cell, true) : ["Hourly profile: not available."];

const concludeBookTrend = (results: readonly unknown[]): string => {
  const r = first(results);
  return lines(
    `XRPL order book trend, window ${text(r, "window")}.`,
    `Columns: ${list(r, "profile_columns")}`,
    profileLines(field(r, "hourly_profile")),
    `Reasons: ${list(r, "reasons")}.`,
  );
};

export const XRPL_TYPES: readonly QuestionType[] = [
  xrplType({
    name: "fee",
    keywords: {
      en: ["fee", "fees", "cost to send", "transaction cost"],
      es: ["comisión", "comisiones", "cuesta enviar"],
    },
    conclude: concludeFee,
    title: "XRPL fee tiers and congestion",
    tool: "xrpl_fee",
    routes: ["fee"],
    fields: [
      "fee.economy_drops",
      "fee.standard_drops",
      "fee.priority_drops",
      "congestion.band",
      "queue_full",
    ],
    profiles: ["payments"],
  }),
  xrplType({
    name: "network_health",
    keywords: {
      en: ["network health", "health", "healthy", "up and running"],
      es: ["salud", "sano", "sana"],
    },
    conclude: concludeNetworkHealth,
    title: "XRPL network health",
    tool: "xrpl_network_health",
    routes: ["network/health"],
    aliases: ["/v1/xrpl/health"],
    fields: ["status", "ledger_index", "median_latency_ms", "nodes[].member", "nodes[].state"],
    profiles: ["analyst", "operations"],
  }),
  xrplType({
    name: "health_history",
    keywords: {
      en: ["health history", "network health history", "health", "uptime", "outages", "outage"],
      es: ["historial de salud", "de salud", "disponibilidad", "caídas"],
    },
    conclude: concludeHealthHistory,
    title: "XRPL network health history",
    tool: "xrpl_health_history",
    routes: ["health/history"],
    inputs: [window("The period to read: 1h, 24h or 7d")],
    fields: ["window", "nodes[].member", "nodes[].uptime_pct", "nodes[].median_latency_ms"],
    profiles: ["operations"],
  }),
  xrplType({
    name: "latest_ledger",
    keywords: {
      en: ["latest ledger", "last ledger", "current ledger", "ledger index"],
      es: ["último ledger", "ledger más reciente", "ledger actual", "índice del ledger"],
    },
    conclude: concludeLatestLedger,
    title: "Latest validated XRPL ledger",
    tool: "xrpl_latest_ledger",
    routes: ["ledger/latest"],
    fields: ["ledger_index", "close_time", "close_age_seconds"],
    profiles: ["analyst", "operations"],
  }),
  xrplType({
    name: "orderbook",
    keywords: {
      en: ["order book", "orderbook", "bids and asks", "bids", "asks"],
      es: ["libro de órdenes", "compra y venta"],
    },
    conclude: concludeOrderbook,
    title: "XRPL order book of a currency pair",
    tool: "xrpl_orderbook",
    routes: ["orderbook"],
    inputs: [
      asset("base", "The base asset, XRP or CODE.issuer"),
      asset("quote", "The quote asset, XRP or CODE.issuer"),
      depth,
      domain,
    ],
    conversions: { numbers: ["depth"] },
    fields: [
      "best_bid",
      "best_ask",
      "mid",
      "spread_bps",
      "crossed",
      "funded_total.bid_depth",
      "funded_total.ask_depth",
    ],
    profiles: ["market"],
  }),
  xrplType({
    name: "slippage",
    keywords: { en: ["slippage", "price impact"], es: ["deslizamiento", "impacto en el precio"] },
    conclude: concludeSlippage,
    title: "XRPL slippage of a trade",
    tool: "xrpl_slippage",
    routes: ["slippage"],
    inputs: [
      asset("base", "The base asset, XRP or CODE.issuer"),
      asset("quote", "The quote asset, XRP or CODE.issuer"),
      amount,
      optional("side", "word", "The side of the trade: buy or sell"),
      depth,
      domain,
    ],
    conversions: { numbers: ["depth"] },
    fields: [
      "side",
      "filled",
      "partial",
      "insufficient_liquidity",
      "avg_price",
      "avg_price_after_fees",
      "slippage_pct",
      "venues.best",
    ],
    profiles: ["market"],
  }),
  xrplType({
    name: "dex_quote",
    keywords: {
      en: ["dex quote"],
      es: ["cotización dex", "cotización"],
    },
    conclude: concludeDexQuote,
    refusals: dexQuoteRefusals,
    title: "XRPL DEX quote across the order book and AMM pools",
    tool: "xrpl_dex_quote",
    routes: ["slippage"],
    inputs: [
      asset("base", "The base asset, XRP or CODE.issuer"),
      asset("quote", "The quote asset, XRP or CODE.issuer"),
      amount,
      optional("maxSlippagePct", "decimal", "The most slippage to accept, in percent"),
      depth,
    ],
    conversions: { numbers: ["depth"] },
    fields: ["filled", "partial", "avgPrice", "slippagePct", "bestVenue", "ammStatus"],
    profiles: ["market"],
  }),
  xrplType({
    name: "amm",
    keywords: {
      en: ["amm", "pool", "reserves", "automated market maker"],
      es: ["pool", "reservas", "creador de mercado automatizado"],
    },
    conclude: concludeAmm,
    title: "XRPL AMM pool of two assets",
    tool: "xrpl_amm",
    routes: ["amm/{a}/{b}"],
    inputs: [asset("a", "The first asset"), asset("b", "The second asset")],
    fields: [
      "reserve_a",
      "reserve_b",
      "trading_fee_pct",
      "spot_a_per_b",
      "spot_b_per_a",
      "a_frozen",
      "b_frozen",
    ],
    profiles: ["analyst", "market"],
  }),
  xrplType({
    name: "account_summary",
    keywords: {
      en: ["account summary", "summary", "balance", "overview"],
      es: ["resumen de la cuenta", "resumen", "saldo", "panorama"],
    },
    conclude: concludeAccountSummary,
    title: "XRPL account summary",
    tool: "xrpl_account_summary",
    routes: ["account/{address}/summary"],
    inputs: [address("address", "The XRPL account address")],
    fields: [
      "balance_xrp",
      "owner_count",
      "transfer_fee_pct",
      "flags.require_dest_tag",
      "flags.deposit_auth",
      "flags.disable_master",
      "is_issuer",
      "trust_lines[].currency",
      "trust_lines[].currency_ascii",
      "trust_lines[].balance",
      "lines_truncated",
    ],
    profiles: ["analyst"],
  }),
  xrplType({
    name: "account_lines",
    keywords: {
      en: ["trust lines", "trustlines", "lines", "trust"],
      es: ["líneas de confianza", "líneas", "confía"],
    },
    conclude: concludeAccountLines,
    title: "XRPL trust lines of an account",
    tool: "xrpl_account_lines",
    routes: ["account/{address}/lines"],
    inputs: [
      address("address", "The XRPL account address"),
      optional("peer", "xrpl-address", "Only the lines with this counterparty"),
      limit,
      marker,
    ],
    conversions: { numbers: ["limit"] },
    fields: [
      "lines[].peer",
      "lines[].currency",
      "lines[].currency_ascii",
      "lines[].balance",
      "lines[].line_limit",
      "lines[].freeze",
      "marker",
    ],
    profiles: ["analyst"],
  }),
  xrplType({
    name: "account_transactions",
    keywords: {
      en: ["transactions", "recent transactions", "activity", "transaction history"],
      es: ["transacciones", "actividad", "historial de transacciones"],
    },
    conclude: concludeAccountTransactions,
    title: "Recent XRPL transactions of an account",
    tool: "xrpl_account_transactions",
    routes: ["account/{address}/transactions"],
    inputs: [address("address", "The XRPL account address"), limit, marker],
    conversions: { numbers: ["limit"] },
    fields: [
      "transactions[].hash",
      "transactions[].type",
      "transactions[].result",
      "transactions[].direction",
      "transactions[].delivered",
      "transactions[].close_time",
      "marker",
    ],
    profiles: ["analyst"],
  }),
  xrplType({
    name: "token",
    keywords: {
      en: ["token posture", "posture", "token"],
      es: ["token", "postura"],
    },
    conclude: concludeToken,
    title: "XRPL token posture",
    tool: "xrpl_token",
    routes: ["token/{asset}"],
    inputs: [asset("asset", "The token, as CODE.issuer")],
    fields: [
      "issuer",
      "currency",
      "currency_ascii",
      "transfer_fee_pct",
      "flags.global_freeze",
      "flags.allow_clawback",
      "flags.require_auth",
      "blackholed",
      "obligations",
      "obligations_status",
    ],
    profiles: ["analyst"],
  }),
  xrplType({
    name: "payment_readiness",
    keywords: {
      en: ["ready", "readiness", "pay", "can pay", "able to pay"],
      es: ["está lista", "listo", "pagar", "puede pagar"],
    },
    conclude: concludePaymentReadiness,
    title: "XRPL payment readiness",
    tool: "xrpl_payment_readiness",
    routes: ["payment-readiness"],
    inputs: [
      address("source", "The sending XRPL address"),
      address("destination", "The receiving XRPL address"),
      optional("asset", "xrpl-asset-or-mpt", "The asset to send, XRP, CODE.issuer or an MPT id"),
      optional("amount", "decimal", "The amount, as a decimal number"),
      destinationTag,
      optional("credentials", "word", "Credential ids, separated by commas"),
    ],
    conversions: { numbers: ["destinationTag"], lists: ["credentials"] },
    fields: [
      "verdict",
      "reasons",
      "warnings",
      "checks_failed",
      "fee_drops",
      "max_sendable.value",
      "max_sendable.asset",
    ],
    profiles: ["payments"],
  }),
  xrplType({
    name: "paths",
    keywords: {
      en: ["paths", "payment paths", "deliver", "route", "routes"],
      es: ["rutas", "rutas de pago", "entregar", "ruta"],
    },
    conclude: concludePaths,
    title: "XRPL payment paths and source amounts",
    tool: "xrpl_paths",
    routes: ["paths"],
    inputs: [
      address("source", "The sending XRPL address"),
      address("destination", "The receiving XRPL address"),
      asset("asset", "The asset to deliver, XRP or CODE.issuer"),
      amount,
      optional("sendMaxAsset", "xrpl-asset", "The asset of the send limit"),
      optional("sendMax", "decimal", "The most to send, as a decimal number"),
      optional("sourceAssets", "word", "Assets that may be spent, separated by commas"),
    ],
    conversions: { lists: ["sourceAssets"] },
    fields: [
      "alternatives[].source_amount",
      "alternatives[].effective_price",
      "alternatives[].cheapest",
      "alternatives[].suggested_send_max",
      "paths_may_be_non_optimal",
      "warnings",
    ],
    profiles: ["market"],
  }),
  xrplType({
    name: "prepare_payment",
    keywords: {
      en: ["prepare", "unsigned", "create", "build", "draft"],
      es: ["prepara", "preparar", "sin firmar", "crea", "crear"],
    },
    conclude: concludePreparePayment,
    refusals: preparePaymentRefusals,
    title: "Unsigned XRPL payment, prepared",
    tool: "xrpl_prepare_payment",
    routes: ["payment-readiness", "paths", "fee"],
    inputs: [
      address("source", "The sending XRPL address"),
      address("destination", "The receiving XRPL address"),
      asset("asset", "The asset to deliver, XRP or CODE.issuer"),
      amount,
      destinationTag,
      optional("sourceAsset", "xrpl-asset", "The asset to spend, when it differs"),
      optional(
        "sendMaxTolerancePct",
        "decimal",
        "The margin over the quoted source amount, in percent",
      ),
      optional("feeTier", "word", "The fee tier: economy, standard or priority"),
      optional("maxFeeDrops", "integer", "The most to pay as a fee, in drops"),
    ],
    conversions: { numbers: ["destinationTag"] },
    prepares: true,
    fields: ["readiness.verdict", "fee.tier", "fee.drops", "fee.congestionBand"],
    profiles: ["payments"],
  }),
  xrplType({
    name: "address_kind",
    keywords: {
      en: ["kind", "address kind", "type of account", "type of address"],
      es: ["tipo", "tipo de dirección", "clase de cuenta", "clase de dirección"],
    },
    conclude: concludeAddressKind,
    title: "Kind of an XRPL address",
    tool: "xrpl_address_kind",
    routes: ["address/{address}/kind"],
    inputs: [address("address", "The XRPL address")],
    fields: ["kind", "payment_hints", "flags.require_dest_tag", "flags.deposit_auth", "blackholed"],
    profiles: ["verification"],
  }),
  xrplType({
    name: "stablecoin",
    keywords: { en: ["stablecoin", "registry"], es: ["stablecoin", "registro"] },
    conclude: concludeStablecoin,
    title: "XRPL stablecoin check against the registry",
    tool: "xrpl_stablecoin",
    routes: ["stablecoin/{asset}"],
    inputs: [asset("asset", "The stablecoin, as CODE.issuer")],
    fields: [
      "canonical",
      "impersonation_risk",
      "canonical_issuer",
      "registry_entry.symbol",
      "registry_entry.issuer_name",
      "posture_matches_registry",
      "posture_differences",
    ],
    profiles: ["stablecoins"],
  }),
  xrplType({
    name: "mpt",
    keywords: {
      en: ["mpt", "issuance", "multi purpose token", "multi purpose"],
      es: ["mpt", "emisión", "token multipropósito", "multipropósito"],
    },
    conclude: concludeMpt,
    title: "XRPL multi-purpose token",
    tool: "xrpl_mpt",
    routes: ["mpt/{mpt_issuance_id}"],
    inputs: [required("mptIssuanceId", "hex48", "The MPT issuance id, 48 hexadecimal characters")],
    fields: [
      "issuer",
      "transferable",
      "transfer_fee_pct",
      "outstanding_amount",
      "maximum_amount",
      "headroom",
      "flags.locked",
      "flags.can_clawback",
    ],
    profiles: ["analyst"],
  }),
  xrplType({
    name: "payment_verify",
    keywords: {
      en: [
        "verify",
        "verification",
        "delivered",
        "actually receive",
        "receive",
        "received",
        "confirm",
      ],
      es: ["verifica", "verificar", "comprobar", "comprueba", "recibió", "confirma"],
    },
    conclude: concludePaymentVerify,
    title: "XRPL payment verification",
    tool: "xrpl_payment_verify",
    routes: ["payment/verify"],
    inputs: [
      required("hash", "hex64", "The transaction hash, 64 hexadecimal characters"),
      address("destination", "The receiving XRPL address"),
      required(
        "asset",
        "xrpl-asset-or-mpt",
        "The asset that was paid, XRP, CODE.issuer or an MPT id",
      ),
      amount,
      destinationTag,
      optional("source", "xrpl-address", "The sending XRPL address"),
      optional("lastLedgerSequence", "integer", "The last ledger sequence of the transaction"),
    ],
    conversions: { numbers: ["destinationTag", "lastLedgerSequence"] },
    fields: [
      "verdict",
      "failure_code",
      "delivered.value",
      "excess.value",
      "ledger_index",
      "settled_at",
    ],
    profiles: ["payments", "verification"],
  }),
  xrplType({
    name: "x402_preflight",
    keywords: { en: ["x402", "preflight"], es: ["x402", "preflight"] },
    conclude: concludeX402Preflight,
    title: "XRPL x402 payment preflight",
    tool: "xrpl_x402_preflight",
    routes: ["x402/preflight"],
    inputs: [
      required(
        "asset",
        "xrpl-currency",
        "The currency code of the payment: XRP, 3 characters or 40 hex",
      ),
      required(
        "amount",
        "decimal",
        "The amount the requirement asks for, in drops for XRP and in token units for an issued asset",
      ),
      address("payTo", "The XRPL address that receives the payment"),
      address("payer", "The XRPL address that pays"),
      optional("issuer", "xrpl-address", "The issuer of the asset"),
      destinationTag,
    ],
    conversions: { numbers: ["destinationTag"] },
    fields: ["verdict", "blockers", "warnings", "readiness.verdict"],
    profiles: ["payments"],
  }),
  xrplType({
    name: "domain_eligibility",
    keywords: {
      en: ["eligible", "eligibility", "permissioned domain", "domain", "qualify", "qualifies"],
      es: ["elegible", "dominio", "califica", "calificar"],
    },
    conclude: concludeDomainEligibility,
    title: "XRPL permissioned domain eligibility",
    tool: "xrpl_domain_eligibility",
    routes: ["domain/{domain_id}/eligibility"],
    inputs: [
      required("domainId", "hex64", "The domain id, 64 hexadecimal characters"),
      address("account", "The XRPL account to check"),
    ],
    fields: [
      "dex_verdict",
      "credential_verdict",
      "matched_credential.credential_type_ascii",
      "matched_credential.expires_at",
      "checks_failed",
    ],
    profiles: ["verification"],
  }),
  xrplType({
    name: "account_offers",
    keywords: { en: ["open offers", "offers"], es: ["ofertas abiertas", "ofertas"] },
    conclude: concludeAccountOffers,
    title: "Open XRPL offers of an account",
    tool: "xrpl_account_offers",
    routes: ["account/{address}/offers"],
    inputs: [address("address", "The XRPL account address"), limit, marker],
    conversions: { numbers: ["limit"] },
    fields: [
      "offers[].seq",
      "offers[].sells",
      "offers[].buys",
      "offers[].funded_ratio",
      "offers[].expired",
      "totals.offer_count",
      "totals.unfunded",
      "marker",
    ],
    profiles: ["analyst", "market"],
  }),
  xrplType({
    name: "account_commitments",
    keywords: {
      en: ["commitments", "deletion", "blockers", "deleted", "delete", "blocking"],
      es: ["compromisos", "eliminar", "eliminada", "borrar", "impide"],
    },
    conclude: concludeAccountCommitments,
    title: "XRPL account commitments and deletion blockers",
    tool: "xrpl_account_commitments",
    routes: ["account/{address}/commitments"],
    inputs: [address("address", "The XRPL account address")],
    fields: [
      "deletion_blockers.total",
      "deletion_blockers.lower_bound",
      "owner_reserve_xrp",
      "escrows",
      "payment_channels",
      "checks",
      "tickets",
      "truncated",
    ],
    profiles: ["analyst"],
  }),
  xrplType({
    name: "market_pressure",
    keywords: {
      en: ["market pressure", "pressure", "buyers or sellers"],
      es: ["presión de mercado", "presión", "compradores o vendedores"],
    },
    conclude: concludeMarketPressure,
    title: "XRPL market pressure of a currency pair",
    tool: "xrpl_metrics_pressure",
    routes: ["metrics/pressure"],
    inputs: [
      asset("base", "The base asset, XRP or CODE.issuer"),
      asset("quote", "The quote asset, XRP or CODE.issuer"),
    ],
    fields: ["score", "band", "spread_bps", "mid", "reasons"],
    profiles: ["market"],
  }),
  xrplType({
    name: "peg",
    keywords: {
      en: ["peg", "depeg", "depegged", "parity"],
      es: ["paridad", "desanclado", "desanclar"],
    },
    conclude: concludePeg,
    title: "XRPL stablecoin peg status",
    tool: "xrpl_metrics_peg",
    routes: ["metrics/peg"],
    inputs: [
      asset("asset", "The stablecoin, as CODE.issuer"),
      optional("against", "xrpl-asset", "The asset to measure the peg against"),
    ],
    fields: [
      "status",
      "deviation_bps",
      "expected_price",
      "depth_at_peg_50",
      "time_in_band.on_peg_ratio",
      "reasons",
    ],
    profiles: ["stablecoins"],
  }),
  xrplType({
    name: "fx_basis",
    keywords: { en: ["fx basis", "basis", "fx", "forex"], es: ["base fx", "fx", "forex"] },
    conclude: concludeFxBasis,
    title: "XRPL stablecoin FX basis",
    tool: "xrpl_metrics_fx_basis",
    routes: ["metrics/fx-basis"],
    fields: [
      "legs[].usd_asset",
      "legs[].usd_asset_currency_ascii",
      "legs[].implied_usd_per_eur",
      "legs[].basis_bps",
      "reference_rate.usd_per_eur",
      "reference_rate.rate_date",
      "warnings",
    ],
    profiles: ["stablecoins"],
  }),
  xrplType({
    name: "arbitrage",
    keywords: {
      en: ["arbitrage", "price discrepancies", "discrepancies"],
      es: ["arbitraje", "discrepancias de precio", "discrepancias"],
    },
    conclude: concludeArbitrage,
    title: "XRPL arbitrage gaps between the AMM and the order book",
    tool: "xrpl_metrics_arbitrage",
    routes: ["metrics/arbitrage"],
    inputs: [
      asset("base", "The base asset, XRP or CODE.issuer"),
      asset("quote", "The quote asset, XRP or CODE.issuer"),
      optional("includeTriangles", "boolean", "true to include triangular paths"),
    ],
    conversions: { booleans: ["includeTriangles"] },
    fields: [
      "amm_to_clob.status",
      "amm_to_clob.gap_bps",
      "amm_to_clob.net_quote_profit",
      "clob_to_amm.status",
      "clob_to_amm.gap_bps",
      "clob_to_amm.net_quote_profit",
      "triangles[].path",
      "triangles[].gap_bps",
    ],
    profiles: ["market"],
  }),
  xrplType({
    name: "liquidity_stress",
    keywords: {
      en: ["liquidity stress", "stress"],
      es: ["estrés de liquidez", "estrés"],
    },
    conclude: concludeLiquidityStress,
    title: "XRPL liquidity stress of a registry stablecoin",
    tool: "xrpl_metrics_liquidity_stress",
    routes: ["metrics/liquidity-stress"],
    inputs: [asset("asset", "The asset, XRP or CODE.issuer")],
    fields: ["score", "band", "components[].name", "components[].contribution", "reasons"],
    profiles: ["market", "stablecoins"],
  }),
  xrplType({
    name: "network_metrics",
    keywords: {
      en: ["network metrics", "metrics", "burn", "burned", "statistics"],
      es: ["métricas de red", "métricas", "quema", "quemado", "estadísticas"],
    },
    conclude: concludeNetworkMetrics,
    title: "XRPL network metrics: fees and burn",
    tool: "xrpl_metrics_network",
    routes: ["metrics/network"],
    inputs: [window("The period to read: 1h, 24h, 7d or 30d")],
    fields: [
      "fee_regime",
      "fee.escalated",
      "fee.open_ledger_fee_drops",
      "fee.ledger_fill_ratio",
      "burn.burned_xrp",
      "window_range.seconds",
      "reasons",
    ],
    profiles: ["operations"],
  }),
  xrplType({
    name: "network_history",
    keywords: {
      en: ["network history", "by day", "daily", "day by day"],
      es: ["historial de la red", "por día", "día a día"],
    },
    conclude: concludeNetworkHistory,
    title: "XRPL network metrics by day",
    tool: "xrpl_metrics_network_history",
    routes: ["metrics/network-history"],
    inputs: [window("The period to read: 30d or 1y")],
    fields: ["window", "day_columns", "days", "reasons"],
    profiles: ["operations"],
  }),
  xrplType({
    name: "amm_flow",
    keywords: {
      en: ["amm flow", "impermanent loss", "flow", "yield", "liquidity providers"],
      es: ["flujo amm", "pérdida impermanente", "flujo", "rendimiento", "proveedores de liquidez"],
    },
    conclude: concludeAmmFlow,
    title: "XRPL AMM liquidity flow and yield",
    tool: "xrpl_metrics_amm_flow",
    routes: ["metrics/amm-flow"],
    inputs: [
      asset("a", "The first asset"),
      asset("b", "The second asset"),
      window("The period to read: 1h, 24h, 7d or 30d"),
    ],
    fields: [
      "drain.band",
      "lp_supply.change_pct",
      "yield.lp_vs_hold_pct",
      "yield.impermanent_loss_pct",
      "trading_fee_pct",
      "reasons",
    ],
    profiles: ["analyst", "market"],
  }),
  xrplType({
    name: "book_trend",
    keywords: {
      en: ["book trend", "hourly", "trend", "evolving", "evolution"],
      es: ["tendencia", "por hora", "evoluciona", "evolución"],
    },
    conclude: concludeBookTrend,
    title: "XRPL order book trend by hour",
    tool: "xrpl_metrics_book_trend",
    routes: ["metrics/book-trend"],
    inputs: [
      asset("base", "The base asset, XRP or CODE.issuer"),
      asset("quote", "The quote asset, XRP or CODE.issuer"),
      window("The period to read: 7d, 30d or 1y"),
      optional("figures", "word", "The figures to read, separated by commas"),
    ],
    conversions: { lists: ["figures"] },
    fields: ["window", "profile_columns", "hourly_profile", "reasons"],
    profiles: ["market"],
  }),
];
