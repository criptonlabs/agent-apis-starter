import { describe, expect, it } from "vite-plus/test";
import { SOLANA_TYPES } from "../src/catalog/solana.ts";
import { XRPL_TYPES } from "../src/catalog/xrpl.ts";

const TYPES = [...XRPL_TYPES, ...SOLANA_TYPES];

/** The types that take no input. */
const NO_INPUTS = [
  "xrpl.fee",
  "xrpl.network_health",
  "xrpl.latest_ledger",
  "xrpl.fx_basis",
  "solana.latest_slot",
  "solana.network_health",
  "solana.fee_regime",
];

/** Each input of a type, in order, as `<name>: <description>`; the description is the prompt that asks for it. */
const PROMPTS: Readonly<Record<string, readonly string[]>> = {
  "xrpl.health_history": ["window: The period to read: 1h, 24h or 7d"],
  "xrpl.orderbook": [
    "base: The base asset, XRP or CODE.issuer",
    "quote: The quote asset, XRP or CODE.issuer",
    "depth: How many price levels to read per side; the API serves buckets of 10, 50 or 100 levels",
    "domain: The permissioned domain id, 64 hexadecimal characters",
  ],
  "xrpl.slippage": [
    "base: The base asset, XRP or CODE.issuer",
    "quote: The quote asset, XRP or CODE.issuer",
    "amount: The amount, as a decimal number",
    "side: The side of the trade: buy or sell",
    "depth: How many price levels to read per side; the API serves buckets of 10, 50 or 100 levels",
    "domain: The permissioned domain id, 64 hexadecimal characters",
  ],
  "xrpl.dex_quote": [
    "base: The base asset, XRP or CODE.issuer",
    "quote: The quote asset, XRP or CODE.issuer",
    "amount: The amount, as a decimal number",
    "maxSlippagePct: The most slippage to accept, in percent",
    "depth: How many price levels to read per side; the API serves buckets of 10, 50 or 100 levels",
  ],
  "xrpl.amm": ["a: The first asset", "b: The second asset"],
  "xrpl.account_summary": ["address: The XRPL account address"],
  "xrpl.account_lines": [
    "address: The XRPL account address",
    "peer: Only the lines with this counterparty",
    "limit: The most rows to return",
    "marker: The marker of the next page of results",
  ],
  "xrpl.account_transactions": [
    "address: The XRPL account address",
    "limit: The most rows to return",
    "marker: The marker of the next page of results",
  ],
  "xrpl.token": ["asset: The token, as CODE.issuer"],
  "xrpl.payment_readiness": [
    "source: The sending XRPL address",
    "destination: The receiving XRPL address",
    "asset: The asset to send, XRP, CODE.issuer or an MPT id",
    "amount: The amount, as a decimal number",
    "destinationTag: The destination tag",
    "credentials: Credential ids, separated by commas",
  ],
  "xrpl.paths": [
    "source: The sending XRPL address",
    "destination: The receiving XRPL address",
    "asset: The asset to deliver, XRP or CODE.issuer",
    "amount: The amount, as a decimal number",
    "sendMaxAsset: The asset of the send limit",
    "sendMax: The most to send, as a decimal number",
    "sourceAssets: Assets that may be spent, separated by commas",
  ],
  "xrpl.prepare_payment": [
    "source: The sending XRPL address",
    "destination: The receiving XRPL address",
    "asset: The asset to deliver, XRP or CODE.issuer",
    "amount: The amount, as a decimal number",
    "destinationTag: The destination tag",
    "sourceAsset: The asset to spend, when it differs",
    "sendMaxTolerancePct: The margin over the quoted source amount, in percent",
    "feeTier: The fee tier: economy, standard or priority",
    "maxFeeDrops: The most to pay as a fee, in drops",
  ],
  "xrpl.address_kind": ["address: The XRPL address"],
  "xrpl.stablecoin": ["asset: The stablecoin, as CODE.issuer"],
  "xrpl.mpt": ["mptIssuanceId: The MPT issuance id, 48 hexadecimal characters"],
  "xrpl.payment_verify": [
    "hash: The transaction hash, 64 hexadecimal characters",
    "destination: The receiving XRPL address",
    "asset: The asset that was paid, XRP, CODE.issuer or an MPT id",
    "amount: The amount, as a decimal number",
    "destinationTag: The destination tag",
    "source: The sending XRPL address",
    "lastLedgerSequence: The last ledger sequence of the transaction",
  ],
  "xrpl.x402_preflight": [
    "asset: The currency code of the payment: XRP, 3 characters or 40 hex",
    "amount: The amount the requirement asks for, in drops for XRP and in token units for an issued asset",
    "payTo: The XRPL address that receives the payment",
    "payer: The XRPL address that pays",
    "issuer: The issuer of the asset; required unless the asset is XRP",
    "destinationTag: The destination tag",
  ],
  "xrpl.domain_eligibility": [
    "domainId: The domain id, 64 hexadecimal characters",
    "account: The XRPL account to check",
  ],
  "xrpl.account_offers": [
    "address: The XRPL account address",
    "limit: The most rows to return",
    "marker: The marker of the next page of results",
  ],
  "xrpl.account_commitments": ["address: The XRPL account address"],
  "xrpl.market_pressure": [
    "base: The base asset, XRP or CODE.issuer",
    "quote: The quote asset, XRP or CODE.issuer",
  ],
  "xrpl.peg": [
    "asset: The stablecoin, as CODE.issuer",
    "against: A USD registry stablecoin to price the asset in; omit it for the peg default",
  ],
  "xrpl.arbitrage": [
    "base: The base asset, XRP or CODE.issuer",
    "quote: The quote asset, XRP or CODE.issuer",
    "includeTriangles: true to include triangular paths",
  ],
  "xrpl.liquidity_stress": [
    "asset: The registry stablecoin (RLUSD, USDC or EURØP), as CODE.issuer",
  ],
  "xrpl.network_metrics": ["window: The period to read: 1h, 24h, 7d or 30d"],
  "xrpl.network_history": ["window: The period to read: 30d or 1y"],
  "xrpl.amm_flow": [
    "a: The first asset",
    "b: The second asset",
    "window: The period to read: 1h, 24h, 7d or 30d",
  ],
  "xrpl.book_trend": [
    "base: The base asset, XRP or CODE.issuer",
    "quote: The quote asset, XRP or CODE.issuer",
    "window: The period to read: 7d, 30d or 1y",
    "figures: The figures to read, separated by commas",
  ],
  "solana.health_history": ["window: The period to read: 1h, 24h or 7d"],
  "solana.token": ["mint: The token mint address"],
  "solana.transfer_readiness": [
    "source: The sending Solana address",
    "destination: The receiving Solana address",
    "mint: The token mint address, or SOL",
    "amount: The amount, as a decimal number",
  ],
  "solana.prepare_transfer": [
    "source: The sending Solana address",
    "destination: The receiving Solana address",
    "mint: The token mint address, or SOL",
    "amount: The amount, as a decimal number",
  ],
  "solana.address_kind": ["address: The Solana address"],
  "solana.stablecoin": ["mint: The token mint address"],
  "solana.payment_verify": [
    "signature: The transaction signature",
    "recipient: The Solana address that received the payment",
    "mint: The token mint address, or SOL",
    "amount: The amount, as a decimal number",
    "reference: The reference key of the payment",
    "source: The sending Solana address",
  ],
  "solana.fee_readiness": [
    "address: The Solana address that pays the fees",
    "transactionCount: How many transactions to cover",
    "signatures: How many signatures each transaction needs",
  ],
  "solana.token_hygiene": ["address: The Solana wallet address"],
  "solana.x402_preflight": [
    "asset: The token mint of the payment",
    "amount: The amount in base units, digits only",
    "payTo: The Solana address that receives the payment",
    "payer: The Solana address that pays",
  ],
  "solana.transaction_expiry": [
    "signature: The transaction signature",
    "blockhash: The recent blockhash of the transaction",
    "lastValidBlockHeight: The last valid block height",
  ],
  "solana.stablecoin_supply": [
    "mint: Registry stablecoin mint: USDC, EURC or PYUSD",
    "window: The period to read: 1h, 24h, 7d or 30d",
  ],
};

describe("Input prompts", () => {
  it("lists every type once, with or without inputs", () => {
    const ids = TYPES.map(({ id }) => id);

    expect([...NO_INPUTS, ...Object.keys(PROMPTS)].toSorted()).toEqual(ids.toSorted());
  });

  it.each(NO_INPUTS)("%s takes no input", (id) => {
    expect(TYPES.find((type) => type.id === id)?.inputs).toEqual([]);
  });

  it.each(Object.entries(PROMPTS))("%s asks for each input with its own prompt", (id, prompts) => {
    const inputs = TYPES.find((type) => type.id === id)?.inputs ?? [];

    expect(inputs.map(({ name, description }) => `${name}: ${description}`)).toEqual(prompts);
  });
});
