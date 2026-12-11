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
import { bundledCatalog, catalogTypes, type CodeEntry, type ToolEntry } from "./load.ts";
import type { QuestionType } from "./types.ts";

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

export const XRPL_CODE: Readonly<Record<string, CodeEntry>> = {
  "xrpl.fee": { conclude: onOneLine(concludeFee) },
  "xrpl.network_health": { conclude: onOneLine(concludeNetworkHealth) },
  "xrpl.health_history": { conclude: onOneLine(concludeHealthHistory) },
  "xrpl.latest_ledger": { conclude: onOneLine(concludeLatestLedger) },
  "xrpl.orderbook": { conclude: onOneLine(concludeOrderbook) },
  "xrpl.slippage": { conclude: onOneLine(concludeSlippage) },
  "xrpl.dex_quote": {
    conclude: onOneLine(concludeDexQuote),
    refusals: refusalsOnOneLine(dexQuoteRefusals),
  },
  "xrpl.amm": { conclude: onOneLine(concludeAmm) },
  "xrpl.account_summary": { conclude: onOneLine(concludeAccountSummary) },
  "xrpl.account_lines": { conclude: onOneLine(concludeAccountLines) },
  "xrpl.account_transactions": { conclude: onOneLine(concludeAccountTransactions) },
  "xrpl.token": { conclude: onOneLine(concludeToken) },
  "xrpl.payment_readiness": { conclude: onOneLine(concludePaymentReadiness) },
  "xrpl.paths": { conclude: onOneLine(concludePaths) },
  "xrpl.prepare_payment": {
    conclude: onOneLine(concludePreparePayment),
    refusals: refusalsOnOneLine(preparePaymentRefusals),
  },
  "xrpl.address_kind": { conclude: onOneLine(concludeAddressKind) },
  "xrpl.stablecoin": { conclude: onOneLine(concludeStablecoin) },
  "xrpl.mpt": { conclude: onOneLine(concludeMpt) },
  "xrpl.payment_verify": { conclude: onOneLine(concludePaymentVerify) },
  "xrpl.x402_preflight": { conclude: onOneLine(concludeX402Preflight) },
  "xrpl.domain_eligibility": { conclude: onOneLine(concludeDomainEligibility) },
  "xrpl.account_offers": { conclude: onOneLine(concludeAccountOffers) },
  "xrpl.account_commitments": { conclude: onOneLine(concludeAccountCommitments) },
  "xrpl.market_pressure": { conclude: onOneLine(concludeMarketPressure) },
  "xrpl.peg": { conclude: onOneLine(concludePeg) },
  "xrpl.fx_basis": { conclude: onOneLine(concludeFxBasis) },
  "xrpl.arbitrage": { conclude: onOneLine(concludeArbitrage) },
  "xrpl.liquidity_stress": { conclude: onOneLine(concludeLiquidityStress) },
  "xrpl.network_metrics": { conclude: onOneLine(concludeNetworkMetrics) },
  "xrpl.network_history": { conclude: onOneLine(concludeNetworkHistory) },
  "xrpl.amm_flow": { conclude: onOneLine(concludeAmmFlow) },
  "xrpl.book_trend": { conclude: onOneLine(concludeBookTrend) },
};

export const XRPL_TOOLS: Readonly<Record<string, ToolEntry>> = {
  xrpl_fee: { routes: ["fee"] },
  xrpl_network_health: { routes: ["network/health"], aliases: ["/v1/xrpl/health"] },
  xrpl_health_history: { routes: ["health/history"] },
  xrpl_latest_ledger: { routes: ["ledger/latest"] },
  xrpl_orderbook: { routes: ["orderbook"] },
  xrpl_slippage: { routes: ["slippage"] },
  xrpl_dex_quote: { routes: ["slippage"] },
  xrpl_amm: { routes: ["amm/{a}/{b}"] },
  xrpl_account_summary: { routes: ["account/{address}/summary"] },
  xrpl_account_lines: { routes: ["account/{address}/lines"] },
  xrpl_account_transactions: { routes: ["account/{address}/transactions"] },
  xrpl_token: { routes: ["token/{asset}"] },
  xrpl_payment_readiness: { routes: ["payment-readiness"] },
  xrpl_paths: { routes: ["paths"] },
  xrpl_prepare_payment: { routes: ["payment-readiness", "paths", "fee"], prepares: true },
  xrpl_address_kind: { routes: ["address/{address}/kind"] },
  xrpl_stablecoin: { routes: ["stablecoin/{asset}"] },
  xrpl_mpt: { routes: ["mpt/{mpt_issuance_id}"] },
  xrpl_payment_verify: { routes: ["payment/verify"] },
  xrpl_x402_preflight: { routes: ["x402/preflight"] },
  xrpl_domain_eligibility: { routes: ["domain/{domain_id}/eligibility"] },
  xrpl_account_offers: { routes: ["account/{address}/offers"] },
  xrpl_account_commitments: { routes: ["account/{address}/commitments"] },
  xrpl_metrics_pressure: { routes: ["metrics/pressure"] },
  xrpl_metrics_peg: { routes: ["metrics/peg"] },
  xrpl_metrics_fx_basis: { routes: ["metrics/fx-basis"] },
  xrpl_metrics_arbitrage: { routes: ["metrics/arbitrage"] },
  xrpl_metrics_liquidity_stress: { routes: ["metrics/liquidity-stress"] },
  xrpl_metrics_network: { routes: ["metrics/network"] },
  xrpl_metrics_network_history: { routes: ["metrics/network-history"] },
  xrpl_metrics_amm_flow: { routes: ["metrics/amm-flow"] },
  xrpl_metrics_book_trend: { routes: ["metrics/book-trend"] },
};

export const XRPL_TYPES: readonly QuestionType[] = catalogTypes(
  bundledCatalog(),
  "xrpl",
  XRPL_CODE,
  XRPL_TOOLS,
);
