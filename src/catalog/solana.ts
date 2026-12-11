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
  readonly fields: readonly string[];
  readonly conclude: QuestionType["conclude"];
  readonly refusals?: QuestionType["refusals"];
  readonly profiles?: readonly ProfileId[];
}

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

function solanaType(entry: Entry): QuestionType {
  const id = `solana.${entry.name}`;
  return {
    id,
    network: "solana",
    title: entry.title,
    keywords: entry.keywords,
    inputs: entry.inputs ?? [],
    plan: [
      {
        tool: entry.tool,
        routes: entry.routes.map((route) => `/v1/solana/${route}`),
        input: forward(entry.conversions),
        ...(entry.prepares === true ? { prepares: true } : {}),
      },
    ],
    fields: fieldsOf(...entry.fields),
    conclude: onOneLine(entry.conclude),
    ...(entry.refusals === undefined ? {} : { refusals: refusalsOnOneLine(entry.refusals) }),
    profiles: ["general", ...(entry.profiles ?? [])],
  };
}

const address = (name: string, description: string): InputSpec =>
  required(name, "solana-address", description);
const mint = required("mint", "solana-mint", "The token mint address");
const mintOrSol = required("mint", "solana-mint-or-sol", "The token mint address, or SOL");
const amount = required("amount", "decimal", "The amount, as a decimal number");
const window = (description: string): InputSpec => optional("window", "word", description);
const transfer: readonly InputSpec[] = [
  address("source", "The sending Solana address"),
  address("destination", "The receiving Solana address"),
  mintOrSol,
  amount,
];

export const SOLANA_TYPES: readonly QuestionType[] = [
  solanaType({
    name: "latest_slot",
    keywords: { en: ["latest slot", "slot", "current slot"], es: ["último slot", "slot"] },
    conclude: concludeLatestSlot,
    title: "Latest Solana slot",
    tool: "solana_latest_slot",
    routes: ["slot/latest"],
    fields: ["slot", "block_time"],
    profiles: ["analyst", "operations"],
  }),
  solanaType({
    name: "network_health",
    keywords: {
      en: ["network health", "health", "healthy", "working properly", "up and running"],
      es: ["salud", "sano", "funciona bien"],
    },
    conclude: concludeNetworkHealth,
    title: "Solana network health",
    tool: "solana_network_health",
    routes: ["health"],
    fields: ["status", "slot", "latency_ms", "last_probe_at"],
    profiles: ["analyst", "operations"],
  }),
  solanaType({
    name: "health_history",
    keywords: {
      en: ["health history", "network health history", "health", "uptime", "downtime", "outages"],
      es: ["historial de salud", "de salud", "disponibilidad", "caídas"],
    },
    conclude: concludeHealthHistory,
    title: "Solana network health history",
    tool: "solana_health_history",
    routes: ["health/history"],
    inputs: [window("The period to read: 1h, 24h or 7d")],
    fields: ["window", "buckets[].start", "buckets[].uptime_pct", "buckets[].avg_latency_ms"],
    profiles: ["operations"],
  }),
  solanaType({
    name: "token",
    keywords: {
      en: ["token posture", "posture", "token", "risk profile", "mint"],
      es: ["token", "postura", "perfil de riesgo", "mint"],
    },
    conclude: concludeToken,
    title: "Solana token posture",
    tool: "solana_token",
    routes: ["token/{mint}"],
    inputs: [mint],
    fields: [
      "verdict",
      "reasons",
      "decimals",
      "supply",
      "mint_authority",
      "freeze_authority",
      "transfer_fee_pct",
      "permanent_delegate",
      "paused",
    ],
    profiles: ["analyst"],
  }),
  solanaType({
    name: "transfer_readiness",
    keywords: {
      en: ["ready", "readiness", "send", "can send"],
      es: ["está lista", "listo", "enviar", "puede enviar"],
    },
    conclude: concludeTransferReadiness,
    title: "Solana SOL or token transfer readiness",
    tool: "solana_transfer_readiness",
    routes: ["transfer-readiness"],
    inputs: transfer,
    fields: [
      "verdict",
      "reasons",
      "warnings",
      "checks_failed",
      "requires_ata_creation",
      "ata_creation_lamports",
      "net_amount_atomic",
      "destination_kind",
    ],
    profiles: ["payments"],
  }),
  solanaType({
    name: "prepare_transfer",
    keywords: {
      en: ["prepare", "unsigned", "create", "build", "draft"],
      es: ["prepara", "preparar", "sin firmar", "crea", "crear"],
    },
    conclude: concludePrepareTransfer,
    refusals: prepareTransferRefusals,
    title: "Unsigned Solana SOL or token transfer, prepared",
    tool: "solana_prepare_transfer",
    routes: ["transfer-readiness"],
    inputs: transfer,
    prepares: true,
    fields: ["ataCreation.required", "ataCreation.lamports", "readiness.verdict"],
    profiles: ["payments"],
  }),
  solanaType({
    name: "address_kind",
    keywords: {
      en: ["kind", "address kind", "type of account", "type of address"],
      es: ["tipo", "tipo de dirección", "clase de cuenta", "clase de dirección"],
    },
    conclude: concludeAddressKind,
    title: "Kind of a Solana address",
    tool: "solana_address_kind",
    routes: ["address/{address}/kind"],
    inputs: [address("address", "The Solana address")],
    fields: ["kind", "payment_hints", "token_owner", "is_ata", "frozen"],
    profiles: ["verification"],
  }),
  solanaType({
    name: "stablecoin",
    keywords: { en: ["stablecoin", "registry"], es: ["stablecoin", "registro"] },
    conclude: concludeStablecoin,
    title: "Solana stablecoin check against the registry",
    tool: "solana_stablecoin",
    routes: ["stablecoin/{mint}"],
    inputs: [mint],
    fields: [
      "canonical",
      "registry_entry.symbol",
      "registry_entry.issuer_name",
      "posture_matches_registry",
      "posture_differences",
    ],
    profiles: ["stablecoins"],
  }),
  solanaType({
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
    title: "Solana payment verification",
    tool: "solana_payment_verify",
    routes: ["payment/verify"],
    inputs: [
      required("signature", "base58-signature", "The transaction signature"),
      address("recipient", "The Solana address that received the payment"),
      mintOrSol,
      amount,
      optional("reference", "solana-address", "The reference key of the payment"),
      optional("source", "solana-address", "The sending Solana address"),
    ],
    fields: ["verdict", "failure_code", "delivered.value", "excess.value", "slot", "settled_at"],
    profiles: ["payments", "verification"],
  }),
  solanaType({
    name: "fee_readiness",
    keywords: {
      en: ["fee readiness", "readiness", "afford", "cover fees"],
      es: ["pagar las comisiones", "le alcanza"],
    },
    conclude: concludeFeeReadiness,
    title: "Solana fee readiness of an account",
    tool: "solana_fee_readiness",
    routes: ["account/{address}/fee-readiness"],
    inputs: [
      address("address", "The Solana address that pays the fees"),
      optional("transactionCount", "integer", "How many transactions to cover"),
      optional("signatures", "integer", "How many signatures each transaction needs"),
    ],
    conversions: { numbers: ["transactionCount", "signatures"] },
    fields: ["verdict", "account_kind", "required_fee_sol", "reasons", "warnings"],
    profiles: ["payments"],
  }),
  solanaType({
    name: "token_hygiene",
    keywords: {
      en: ["token hygiene", "hygiene", "junk", "empty token accounts", "empty accounts"],
      es: ["higiene", "basura", "vacías", "cuentas de token"],
    },
    conclude: concludeTokenHygiene,
    title: "Solana token account hygiene",
    tool: "solana_token_hygiene",
    routes: ["account/{address}/token-hygiene"],
    inputs: [address("address", "The Solana wallet address")],
    fields: [
      "verdict",
      "reasons",
      "closable_accounts",
      "reclaimable_rent_sol",
      "delegated_accounts",
      "frozen_accounts",
      "truncated",
    ],
    profiles: ["verification"],
  }),
  solanaType({
    name: "x402_preflight",
    keywords: { en: ["x402", "preflight"], es: ["x402", "preflight"] },
    conclude: concludeX402Preflight,
    title: "Solana x402 payment preflight",
    tool: "solana_x402_preflight",
    routes: ["x402/preflight"],
    inputs: [
      required("asset", "solana-mint", "The token mint of the payment"),
      required("amount", "digits", "The amount in base units, digits only"),
      address("payTo", "The Solana address that receives the payment"),
      address("payer", "The Solana address that pays"),
    ],
    fields: ["verdict", "blockers", "warnings", "readiness.verdict"],
    profiles: ["payments"],
  }),
  solanaType({
    name: "transaction_expiry",
    keywords: {
      en: ["expired", "expiry", "blockhash", "still valid"],
      es: ["caducó", "caducidad", "blockhash", "vigente"],
    },
    conclude: concludeTransactionExpiry,
    title: "Solana transaction expiry",
    tool: "solana_transaction_expiry",
    routes: ["transaction/expiry"],
    inputs: [
      required("signature", "base58-signature", "The transaction signature"),
      required("blockhash", "base58-32", "The recent blockhash of the transaction"),
      optional("lastValidBlockHeight", "integer", "The last valid block height"),
    ],
    conversions: { numbers: ["lastValidBlockHeight"], blockhashes: ["blockhash"] },
    fields: ["verdict", "blockhash_valid"],
    profiles: ["verification"],
  }),
  solanaType({
    name: "fee_regime",
    keywords: {
      en: ["fee regime", "regime", "congested", "congestion"],
      es: ["régimen de comisiones", "régimen", "congestionada", "congestión"],
    },
    conclude: concludeFeeRegime,
    title: "Solana fee regime",
    tool: "solana_metrics_fee_regime",
    routes: ["metrics/fee-regime"],
    fields: ["fee_regime", "load_regime", "slot_rate_regime", "reasons"],
    profiles: ["operations"],
  }),
  solanaType({
    name: "stablecoin_supply",
    keywords: {
      en: ["stablecoin supply change", "supply change", "net change", "minted", "burned"],
      es: ["cambio del suministro", "cambio neto", "emitido", "quemado"],
    },
    conclude: concludeStablecoinSupply,
    title: "Solana stablecoin supply change",
    tool: "solana_metrics_stablecoin_supply",
    routes: ["metrics/stablecoin-supply"],
    inputs: [mint, window("The period to read: 1h, 24h, 7d or 30d")],
    fields: ["net_change.value", "window_range.from_time", "window_range.to_time", "reasons"],
    profiles: ["stablecoins"],
  }),
];
