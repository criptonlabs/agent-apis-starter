import {
  field,
  flag,
  list,
  measure,
  noneOr,
  orNone,
  registryText,
  rowLines,
  text,
  unit,
  word,
  yesNo,
  onOneLine,
  refusalsOnOneLine,
} from "./format.ts";
import { bundledCatalog, catalogTypes, type CodeEntry, type ToolEntry } from "./load.ts";
import type { QuestionType } from "./types.ts";

const first = (results: readonly unknown[]): unknown => results[0];
const lines = (...parts: readonly (string | readonly string[])[]): string =>
  parts.flat().join("\n");

const concludeLatestSlot = (results: readonly unknown[]): string => {
  const r = first(results);
  return `Latest Solana slot: ${text(r, "slot")}. Block time: ${text(r, "block_time")}.`;
};

const concludeNetworkHealth = (results: readonly unknown[]): string => {
  const r = first(results);
  return `Solana network health: ${word(r, "status")}. Slot: ${text(r, "slot")}. Latency: ${measure(r, "latency_ms", " ms")}. Last probe: ${text(r, "last_probe_at")}.`;
};

const concludeHealthHistory = (results: readonly unknown[]): string => {
  const r = first(results);
  return lines(
    `Solana network health over ${text(r, "window")}:`,
    rowLines(
      field(r, "buckets"),
      (b) =>
        `${text(b, "start")}: uptime ${measure(b, "uptime_pct", "%")}, average latency ${measure(b, "avg_latency_ms", " ms")}`,
      true,
    ),
  );
};

const concludeToken = (results: readonly unknown[]): string => {
  const r = first(results);
  return `Solana token: verdict ${word(r, "verdict")}. Reasons: ${list(r, "reasons")}. Decimals: ${text(r, "decimals")}. Supply: ${text(r, "supply")}. Mint authority: ${orNone(field(r, "mint_authority"))}. Freeze authority: ${orNone(field(r, "freeze_authority"))}. Transfer fee: ${noneOr(field(r, "transfer_fee_pct"), unit("%"))}. Permanent delegate: ${orNone(field(r, "permanent_delegate"))}. Paused: ${flag(r, "paused")}.`;
};

const concludeTransferReadiness = (results: readonly unknown[]): string => {
  const r = first(results);
  return `Solana transfer readiness: ${word(r, "verdict")}. Reasons: ${list(r, "reasons")}. Warnings: ${list(r, "warnings")}. Checks failed: ${list(r, "checks_failed")}. Token account creation required: ${flag(r, "requires_ata_creation")}. Creation cost: ${noneOr(field(r, "ata_creation_lamports"), unit(" lamports"))}. Net amount: ${measure(r, "net_amount_atomic", " atomic units")}. Destination kind: ${word(r, "destination_kind")}.`;
};

const concludePrepareTransfer = (results: readonly unknown[]): string => {
  const r = first(results);
  return `Unsigned Solana transfer prepared. Readiness: ${word(r, "readiness.verdict")}. Token account creation required: ${flag(r, "ataCreation.required")}. Creation cost: ${noneOr(field(r, "ataCreation.lamports"), unit(" lamports"))}.`;
};

const refusalTail = (details: Readonly<Record<string, unknown>>): string =>
  `Reasons: ${list(details, "reasons")}. Warnings: ${list(details, "warnings")}. Checks failed: ${list(details, "checksFailed")}.`;

const prepareTransferRefusals: NonNullable<QuestionType["refusals"]> = {
  "transfer-not-ready": (details) => `Transfer not prepared: not ready. ${refusalTail(details)}`,
  "transfer-readiness-unknown": (details) =>
    `Transfer not prepared: readiness unknown. ${refusalTail(details)}`,
};

/** `is_ata` is null for an address that is no token account. */
const isAtaText = (value: unknown): string =>
  value === null ? "not a token account" : yesNo(value);

const concludeAddressKind = (results: readonly unknown[]): string => {
  const r = first(results);
  return `Solana address kind: ${word(r, "kind")}. Payment hints: ${list(r, "payment_hints")}. Token owner: ${orNone(field(r, "token_owner"))}. Associated token account of its owner and mint: ${isAtaText(field(r, "is_ata"))}. Frozen: ${flag(r, "frozen")}.`;
};

const concludeStablecoin = (results: readonly unknown[]): string => {
  const r = first(results);
  return `Solana stablecoin check: canonical: ${flag(r, "canonical")}. Registry entry: ${registryText(r)}. Posture matches registry: ${flag(r, "posture_matches_registry")}. Posture differences: ${list(r, "posture_differences")}.`;
};

const concludePaymentVerify = (results: readonly unknown[]): string => {
  const r = first(results);
  return `Solana payment verification: ${word(r, "verdict")}. Failure code: ${orNone(field(r, "failure_code"))}. Delivered: ${text(r, "delivered.value")}. Excess: ${text(r, "excess.value")}. Slot: ${text(r, "slot")}. Settled at: ${text(r, "settled_at")}.`;
};

const concludeFeeReadiness = (results: readonly unknown[]): string => {
  const r = first(results);
  return `Solana fee readiness: ${word(r, "verdict")}. Account kind: ${word(r, "account_kind")}. Required fee: ${measure(r, "required_fee_sol", " SOL")}. Reasons: ${list(r, "reasons")}. Warnings: ${list(r, "warnings")}.`;
};

const concludeTokenHygiene = (results: readonly unknown[]): string => {
  const r = first(results);
  return `Solana token account hygiene: ${word(r, "verdict")}. Reasons: ${list(r, "reasons")}. Closable accounts: ${text(r, "closable_accounts")}. Reclaimable rent: ${measure(r, "reclaimable_rent_sol", " SOL")}. Delegated accounts: ${text(r, "delegated_accounts")}. Frozen accounts: ${text(r, "frozen_accounts")}. Truncated: ${flag(r, "truncated")}.`;
};

const concludeX402Preflight = (results: readonly unknown[]): string => {
  const r = first(results);
  return `Solana x402 preflight: ${word(r, "verdict")}. Blockers: ${list(r, "blockers")}. Warnings: ${list(r, "warnings")}. Readiness: ${word(r, "readiness.verdict")}.`;
};

const concludeTransactionExpiry = (results: readonly unknown[]): string => {
  const r = first(results);
  return `Solana transaction expiry: ${word(r, "verdict")}. Blockhash valid: ${flag(r, "blockhash_valid")}.`;
};

const concludeFeeRegime = (results: readonly unknown[]): string => {
  const r = first(results);
  return `Solana fee regime: ${word(r, "fee_regime")}. Load regime: ${word(r, "load_regime")}. Slot rate regime: ${word(r, "slot_rate_regime")}. Reasons: ${list(r, "reasons")}.`;
};

const concludeStablecoinSupply = (results: readonly unknown[]): string => {
  const r = first(results);
  return `Solana stablecoin supply change: net change ${text(r, "net_change.value")}, from ${text(r, "window_range.from_time")} to ${text(r, "window_range.to_time")}. Reasons: ${list(r, "reasons")}.`;
};

export const SOLANA_CODE: Readonly<Record<string, CodeEntry>> = {
  "solana.latest_slot": { conclude: onOneLine(concludeLatestSlot) },
  "solana.network_health": { conclude: onOneLine(concludeNetworkHealth) },
  "solana.health_history": { conclude: onOneLine(concludeHealthHistory) },
  "solana.token": { conclude: onOneLine(concludeToken) },
  "solana.transfer_readiness": { conclude: onOneLine(concludeTransferReadiness) },
  "solana.prepare_transfer": {
    conclude: onOneLine(concludePrepareTransfer),
    refusals: refusalsOnOneLine(prepareTransferRefusals),
  },
  "solana.address_kind": { conclude: onOneLine(concludeAddressKind) },
  "solana.stablecoin": { conclude: onOneLine(concludeStablecoin) },
  "solana.payment_verify": { conclude: onOneLine(concludePaymentVerify) },
  "solana.fee_readiness": { conclude: onOneLine(concludeFeeReadiness) },
  "solana.token_hygiene": { conclude: onOneLine(concludeTokenHygiene) },
  "solana.x402_preflight": { conclude: onOneLine(concludeX402Preflight) },
  "solana.transaction_expiry": { conclude: onOneLine(concludeTransactionExpiry) },
  "solana.fee_regime": { conclude: onOneLine(concludeFeeRegime) },
  "solana.stablecoin_supply": { conclude: onOneLine(concludeStablecoinSupply) },
};

export const SOLANA_TOOLS: Readonly<Record<string, ToolEntry>> = {
  solana_latest_slot: { routes: ["slot/latest"] },
  solana_network_health: { routes: ["health"] },
  solana_health_history: { routes: ["health/history"] },
  solana_token: { routes: ["token/{mint}"] },
  solana_transfer_readiness: { routes: ["transfer-readiness"] },
  solana_prepare_transfer: { routes: ["transfer-readiness"], prepares: true },
  solana_address_kind: { routes: ["address/{address}/kind"] },
  solana_stablecoin: { routes: ["stablecoin/{mint}"] },
  solana_payment_verify: { routes: ["payment/verify"] },
  solana_fee_readiness: { routes: ["account/{address}/fee-readiness"] },
  solana_token_hygiene: { routes: ["account/{address}/token-hygiene"] },
  solana_x402_preflight: { routes: ["x402/preflight"] },
  solana_transaction_expiry: { routes: ["transaction/expiry"] },
  solana_metrics_fee_regime: { routes: ["metrics/fee-regime"] },
  solana_metrics_stablecoin_supply: { routes: ["metrics/stablecoin-supply"] },
};

export const SOLANA_TYPES: readonly QuestionType[] = catalogTypes(
  bundledCatalog(),
  "solana",
  SOLANA_CODE,
  SOLANA_TOOLS,
);
