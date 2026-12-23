import { randomBytes } from "node:crypto";
import { PAY_ASSET_MINTS } from "@criptonlabs/agent-apis-solana";
import { RLUSD_CURRENCY_HEX, RLUSD_ISSUER } from "@criptonlabs/agent-apis-xrpl";
import { describe, expect, it } from "vite-plus/test";
import { Wallet } from "xrpl";
import { SOLANA_TYPES } from "../src/catalog/solana.ts";
import type { InputSpec, QuestionInputs, QuestionType } from "../src/catalog/types.ts";
import { XRPL_TYPES } from "../src/catalog/xrpl.ts";
import { NETWORKS } from "../src/networks/index.ts";
import { assignInputs, checkedInput, findValues } from "../src/resolve/inputs.ts";
import { accepted, refused } from "./helpers/checked.ts";
import { resolveByRules, type RulesResult } from "../src/resolve/rules.ts";
import { randomBase58 } from "./helpers/base58.ts";

const CATALOG: readonly QuestionType[] = [...XRPL_TYPES, ...SOLANA_TYPES];

// Throwaway values, generated in memory.
const A = Wallet.generate().classicAddress;
const B = Wallet.generate().classicAddress;
const C = Wallet.generate().classicAddress;
const ISSUER = Wallet.generate().classicAddress;
const USD = `USD.${ISSUER}`;
const S1 = randomBase58(32);
const S2 = randomBase58(32);
const S3 = randomBase58(32);
const SIG = randomBase58(64);
const H64 = randomBytes(32).toString("hex");
const H48 = randomBytes(24).toString("hex");

// The ids that the kits' inputs take, from the kits' exports.
const RLUSD = `${RLUSD_CURRENCY_HEX}.${RLUSD_ISSUER.mainnet}`;
const USDC = PAY_ASSET_MINTS.USDC.mainnet;
/** The standard-layout 40-hex form of the code `XRP`, which the kit refuses as a currency code. */
const XRP_HEX_CODE = "0000000000000000000000005852500000000000";
const EURC = PAY_ASSET_MINTS.EURC.mainnet;

function typeOf(id: string): QuestionType {
  const type = CATALOG.find((entry) => entry.id === id);
  if (type === undefined) throw new Error(`No type ${id}`);
  return type;
}

function inputOf(id: string, name: string): InputSpec {
  const input = typeOf(id).inputs.find((entry) => entry.name === name);
  if (input === undefined) throw new Error(`No input ${name} in ${id}`);
  return input;
}

/** A catalog type with the given keywords instead of its own, to test the score alone. */
const withKeywords = (
  id: string,
  en: readonly string[],
  es: readonly string[] = [],
): QuestionType => ({ ...typeOf(id), keywords: { en, es } });

const resolve = (question: string, types: readonly QuestionType[] = CATALOG): RulesResult =>
  resolveByRules(question, types, NETWORKS);

/** The answer of a result, or undefined for a tie or no candidate. */
function answer(result: RulesResult) {
  if (result.kind !== "one") return undefined;
  return { id: result.type.id, inputs: result.inputs, missing: result.missing };
}

/** The ids of every type that a result still holds. */
function candidates(result: RulesResult): readonly string[] {
  if (result.kind === "one") return [result.type.id];
  if (result.kind === "tie") return result.candidates.map((type) => type.id);
  return [];
}

const assign = (id: string, question: string, given?: QuestionInputs): QuestionInputs =>
  assignInputs(typeOf(id), findValues(question, NETWORKS), given);

const withoutAccents = (text: string): string => text.normalize("NFD").replace(/\p{M}/gu, "");

interface Example {
  readonly id: string;
  readonly language: "en" | "es";
  readonly question: string;
  readonly inputs: QuestionInputs;
}

const example = (
  id: string,
  en: string,
  es: string,
  inputs: QuestionInputs,
  esInputs: QuestionInputs = inputs,
): readonly Example[] => [
  { id, language: "en", question: en, inputs },
  { id, language: "es", question: es, inputs: esInputs },
];

const NO_INPUTS: QuestionInputs = {};

/** One English and one Spanish example question per type, with the inputs it gives. */
const EXAMPLES: readonly Example[] = [
  ...example("xrpl.fee", "xrpl fee now", "comisión de xrpl ahora", NO_INPUTS),
  ...example("xrpl.network_health", "xrpl network health", "salud de la red xrpl", NO_INPUTS),
  ...example(
    "xrpl.health_history",
    "xrpl health history and uptime",
    "historial de salud y disponibilidad de xrpl",
    NO_INPUTS,
  ),
  ...example(
    "xrpl.latest_ledger",
    "what is the latest ledger on xrpl",
    "cuál es el último ledger de xrpl",
    NO_INPUTS,
  ),
  ...example(
    "xrpl.orderbook",
    `order book of XRP ${USD}`,
    "libro de órdenes de XRP/RLUSD",
    { base: "XRP", quote: USD },
    { base: "XRP", quote: RLUSD },
  ),
  ...example(
    "xrpl.slippage",
    `slippage of 100 XRP against ${USD}`,
    `deslizamiento de 100 XRP contra ${USD}`,
    { base: "XRP", quote: USD, amount: "100" },
  ),
  ...example(
    "xrpl.dex_quote",
    `dex quote for 100 XRP in ${USD}`,
    `cotización dex de 100 XRP en ${USD}`,
    { base: "XRP", quote: USD, amount: "100" },
  ),
  ...example(
    "xrpl.amm",
    "amm pool reserves of XRP and RLUSD",
    "reservas del pool amm de XRP y RLUSD",
    { a: "XRP", b: RLUSD },
  ),
  ...example("xrpl.account_summary", `account summary of ${A}`, `resumen de la cuenta ${A}`, {
    address: A,
  }),
  ...example("xrpl.account_lines", `trust lines of ${A}`, `líneas de confianza de ${A}`, {
    address: A,
  }),
  ...example(
    "xrpl.account_transactions",
    `recent transactions of ${A}`,
    `transacciones recientes de ${A}`,
    { address: A },
  ),
  ...example("xrpl.token", `token posture of ${USD}`, `postura del token ${USD}`, {
    asset: USD,
  }),
  ...example(
    "xrpl.payment_readiness",
    `is a payment of 10 RLUSD from ${A} to ${B} ready`,
    `¿está lista una transferencia de 10 RLUSD desde ${A} a ${B}?`,
    { source: A, destination: B, asset: RLUSD, amount: "10" },
  ),
  ...example(
    "xrpl.paths",
    `payment paths to deliver 10 ${USD} from ${A} to ${B}`,
    `rutas de pago para entregar 10 ${USD} desde ${A} hacia ${B}`,
    { source: A, destination: B, asset: USD, amount: "10" },
  ),
  ...example(
    "xrpl.prepare_payment",
    `prepare an unsigned payment of 25 XRP from ${A} to ${B} with tag 7`,
    `prepara un pago sin firmar de 25 XRP desde ${A} a ${B} con etiqueta 7`,
    { source: A, destination: B, asset: "XRP", amount: "25", destinationTag: "7" },
  ),
  ...example("xrpl.address_kind", `what kind of address is ${A}`, `qué tipo de dirección es ${A}`, {
    address: A,
  }),
  ...example(
    "xrpl.stablecoin",
    `stablecoin registry check of ${USD}`,
    `stablecoin ${USD} en el registro`,
    { asset: USD },
  ),
  ...example("xrpl.mpt", `mpt issuance ${H48}`, `emisión mpt ${H48}`, { mptIssuanceId: H48 }),
  ...example(
    "xrpl.payment_verify",
    `verify the payment ${H64} of 10 XRP to ${B}`,
    `verifica el pago ${H64} de 10 XRP a ${B}`,
    { hash: H64, destination: B, asset: "XRP", amount: "10" },
  ),
  ...example(
    "xrpl.x402_preflight",
    `x402 preflight of 0.5 RLUSD from ${A} to ${B}`,
    `preflight x402 de 0.5 RLUSD desde ${A} hacia ${B}`,
    {
      asset: RLUSD_CURRENCY_HEX,
      issuer: RLUSD_ISSUER.mainnet,
      amount: "0.5",
      payer: A,
      payTo: B,
    },
  ),
  ...example(
    "xrpl.domain_eligibility",
    `is ${A} eligible for the permissioned domain ${H64}`,
    `¿es ${A} elegible para el dominio ${H64}?`,
    { domainId: H64, account: A },
  ),
  ...example("xrpl.account_offers", `open offers of ${A}`, `ofertas abiertas de ${A}`, {
    address: A,
  }),
  ...example(
    "xrpl.account_commitments",
    `commitments and deletion blockers of ${A}`,
    `compromisos de la cuenta ${A}`,
    { address: A },
  ),
  ...example(
    "xrpl.market_pressure",
    "market pressure of XRP/RLUSD",
    "presión de mercado de XRP/RLUSD",
    { base: "XRP", quote: RLUSD },
  ),
  ...example("xrpl.peg", "is RLUSD holding its peg", "¿mantiene RLUSD su paridad?", {
    asset: RLUSD,
  }),
  ...example("xrpl.fx_basis", "xrpl fx basis", "base fx de xrpl", NO_INPUTS),
  ...example("xrpl.arbitrage", "arbitrage gaps of XRP/RLUSD", "arbitraje de XRP/RLUSD", {
    base: "XRP",
    quote: RLUSD,
  }),
  ...example("xrpl.liquidity_stress", "liquidity stress of RLUSD", "estrés de liquidez de RLUSD", {
    asset: RLUSD,
  }),
  ...example(
    "xrpl.network_metrics",
    "xrpl network metrics and burn",
    "métricas de red y quema de xrpl",
    NO_INPUTS,
  ),
  ...example(
    "xrpl.network_history",
    "xrpl network history by day",
    "historial de la red xrpl por día",
    NO_INPUTS,
  ),
  ...example(
    "xrpl.amm_flow",
    "amm flow and impermanent loss of XRP and RLUSD",
    "flujo amm y pérdida impermanente de XRP y RLUSD",
    { a: "XRP", b: RLUSD },
  ),
  ...example(
    "xrpl.book_trend",
    "hourly order book trend of XRP/RLUSD",
    "tendencia por hora del libro de órdenes de XRP/RLUSD",
    { base: "XRP", quote: RLUSD },
  ),
  ...example("solana.latest_slot", "latest solana slot", "último slot de solana", NO_INPUTS),
  ...example("solana.network_health", "solana network health", "salud de la red solana", NO_INPUTS),
  ...example(
    "solana.health_history",
    "solana health history and uptime",
    "historial de salud y disponibilidad de solana",
    NO_INPUTS,
  ),
  ...example("solana.token", `token posture of ${S1}`, `postura del token ${S1}`, { mint: S1 }),
  ...example(
    "solana.transfer_readiness",
    `is a transfer of 5 USDC from ${S1} to ${S2} ready`,
    `¿está lista una transferencia de 5 USDC desde ${S1} a ${S2}?`,
    { source: S1, destination: S2, mint: USDC, amount: "5" },
  ),
  ...example(
    "solana.prepare_transfer",
    `prepare an unsigned transfer of 5 EURC from ${S1} to ${S2}`,
    `prepara una transferencia sin firmar de 5 EURC desde ${S1} a ${S2}`,
    { source: S1, destination: S2, mint: EURC, amount: "5" },
  ),
  ...example(
    "solana.address_kind",
    `what kind of address is ${S1}`,
    `qué tipo de dirección es ${S1}`,
    { address: S1 },
  ),
  ...example(
    "solana.stablecoin",
    "stablecoin registry check of EURC",
    "stablecoin EURC en el registro",
    { mint: EURC },
  ),
  ...example(
    "solana.payment_verify",
    `verify the payment ${SIG} of 5 USDC to ${S2}`,
    `verifica el pago ${SIG} de 5 USDC a ${S2}`,
    { signature: SIG, recipient: S2, mint: USDC, amount: "5" },
  ),
  ...example(
    "solana.fee_readiness",
    `fee readiness of ${S1}`,
    `¿puede ${S1} pagar las comisiones?`,
    { address: S1 },
  ),
  ...example("solana.token_hygiene", `token hygiene of ${S1}`, `higiene de tokens de ${S1}`, {
    address: S1,
  }),
  ...example(
    "solana.x402_preflight",
    `x402 preflight of 5000 USDC base units from ${S1} to ${S2}`,
    `preflight x402 de 5000 unidades de USDC desde ${S1} hacia ${S2}`,
    { asset: USDC, amount: "5000", payer: S1, payTo: S2 },
  ),
  ...example(
    "solana.transaction_expiry",
    `has the transaction ${SIG} with blockhash ${S3} expired`,
    `¿caducó la transacción ${SIG} con blockhash ${S3}?`,
    { signature: SIG, blockhash: S3 },
  ),
  ...example(
    "solana.fee_regime",
    "solana fee regime now",
    "régimen de comisiones de solana",
    NO_INPUTS,
  ),
  ...example(
    "solana.stablecoin_supply",
    "stablecoin supply change of USDC",
    "cambio del suministro de USDC",
    { mint: USDC },
  ),
];

const exampleOf = (id: string, language: "en" | "es"): string =>
  EXAMPLES.find((entry) => entry.id === id && entry.language === language)?.question ?? "";

/** For each type, an English and a Spanish question close to it that must not resolve to it. */
const CLOSE: readonly (readonly [id: string, en: string, es: string])[] = [
  ["xrpl.fee", "solana fee regime now", "régimen de comisiones de solana ahora"],
  ["xrpl.network_health", "solana network health", "salud de la red solana"],
  ["xrpl.health_history", "xrpl network health", "salud de la red xrpl"],
  ["xrpl.latest_ledger", "latest solana slot", "último slot de solana"],
  ["xrpl.orderbook", exampleOf("xrpl.book_trend", "en"), exampleOf("xrpl.book_trend", "es")],
  ["xrpl.slippage", exampleOf("xrpl.dex_quote", "en"), exampleOf("xrpl.dex_quote", "es")],
  ["xrpl.dex_quote", exampleOf("xrpl.slippage", "en"), exampleOf("xrpl.slippage", "es")],
  ["xrpl.amm", exampleOf("xrpl.amm_flow", "en"), exampleOf("xrpl.amm_flow", "es")],
  ["xrpl.account_summary", `account summary of ${S1}`, `resumen de la cuenta ${S1}`],
  ["xrpl.account_lines", `trust lines of ${S1}`, `líneas de confianza de ${S1}`],
  ["xrpl.account_transactions", `recent transactions of ${S1}`, `transacciones recientes de ${S1}`],
  ["xrpl.token", `token posture of ${S1}`, `postura del token ${S1}`],
  [
    "xrpl.payment_readiness",
    exampleOf("xrpl.prepare_payment", "en"),
    exampleOf("xrpl.prepare_payment", "es"),
  ],
  [
    "xrpl.paths",
    exampleOf("xrpl.payment_readiness", "en"),
    exampleOf("xrpl.payment_readiness", "es"),
  ],
  [
    "xrpl.prepare_payment",
    exampleOf("solana.prepare_transfer", "en"),
    exampleOf("solana.prepare_transfer", "es"),
  ],
  ["xrpl.address_kind", `what kind of address is ${S1}`, `qué tipo de dirección es ${S1}`],
  ["xrpl.stablecoin", exampleOf("solana.stablecoin", "en"), exampleOf("solana.stablecoin", "es")],
  ["xrpl.mpt", exampleOf("xrpl.token", "en"), exampleOf("xrpl.token", "es")],
  [
    "xrpl.payment_verify",
    exampleOf("solana.payment_verify", "en"),
    exampleOf("solana.payment_verify", "es"),
  ],
  [
    "xrpl.x402_preflight",
    exampleOf("solana.x402_preflight", "en"),
    exampleOf("solana.x402_preflight", "es"),
  ],
  [
    "xrpl.domain_eligibility",
    `is ${S1} eligible for the permissioned domain ${H64}`,
    `¿es ${S1} elegible para el dominio ${H64}?`,
  ],
  ["xrpl.account_offers", exampleOf("xrpl.orderbook", "en"), exampleOf("xrpl.orderbook", "es")],
  [
    "xrpl.account_commitments",
    exampleOf("xrpl.account_summary", "en"),
    exampleOf("xrpl.account_summary", "es"),
  ],
  ["xrpl.market_pressure", exampleOf("xrpl.orderbook", "en"), exampleOf("xrpl.orderbook", "es")],
  ["xrpl.peg", exampleOf("xrpl.liquidity_stress", "en"), exampleOf("xrpl.liquidity_stress", "es")],
  ["xrpl.fx_basis", exampleOf("xrpl.stablecoin", "en"), exampleOf("xrpl.stablecoin", "es")],
  [
    "xrpl.arbitrage",
    exampleOf("xrpl.market_pressure", "en"),
    exampleOf("xrpl.market_pressure", "es"),
  ],
  ["xrpl.liquidity_stress", exampleOf("xrpl.peg", "en"), exampleOf("xrpl.peg", "es")],
  [
    "xrpl.network_metrics",
    exampleOf("xrpl.network_history", "en"),
    exampleOf("xrpl.network_history", "es"),
  ],
  [
    "xrpl.network_history",
    exampleOf("xrpl.network_metrics", "en"),
    exampleOf("xrpl.network_metrics", "es"),
  ],
  ["xrpl.amm_flow", exampleOf("xrpl.amm", "en"), exampleOf("xrpl.amm", "es")],
  ["xrpl.book_trend", exampleOf("xrpl.orderbook", "en"), exampleOf("xrpl.orderbook", "es")],
  ["solana.latest_slot", "what is the latest ledger on xrpl", "cuál es el último ledger de xrpl"],
  ["solana.network_health", "xrpl network health", "salud de la red xrpl"],
  ["solana.health_history", "solana network health", "salud de la red solana"],
  ["solana.token", `token posture of ${USD}`, `postura del token ${USD}`],
  [
    "solana.transfer_readiness",
    exampleOf("xrpl.payment_readiness", "en"),
    exampleOf("xrpl.payment_readiness", "es"),
  ],
  [
    "solana.prepare_transfer",
    exampleOf("solana.transfer_readiness", "en"),
    exampleOf("solana.transfer_readiness", "es"),
  ],
  ["solana.address_kind", `what kind of address is ${A}`, `qué tipo de dirección es ${A}`],
  ["solana.stablecoin", exampleOf("xrpl.stablecoin", "en"), exampleOf("xrpl.stablecoin", "es")],
  [
    "solana.payment_verify",
    exampleOf("xrpl.payment_verify", "en"),
    exampleOf("xrpl.payment_verify", "es"),
  ],
  ["solana.fee_readiness", "solana fee regime now", "régimen de comisiones de solana"],
  ["solana.token_hygiene", exampleOf("solana.token", "en"), exampleOf("solana.token", "es")],
  [
    "solana.x402_preflight",
    exampleOf("xrpl.x402_preflight", "en"),
    exampleOf("xrpl.x402_preflight", "es"),
  ],
  [
    "solana.transaction_expiry",
    exampleOf("solana.payment_verify", "en"),
    exampleOf("solana.payment_verify", "es"),
  ],
  [
    "solana.fee_regime",
    exampleOf("solana.fee_readiness", "en"),
    exampleOf("solana.fee_readiness", "es"),
  ],
  [
    "solana.stablecoin_supply",
    exampleOf("solana.stablecoin", "en"),
    exampleOf("solana.stablecoin", "es"),
  ],
];

describe("Rules resolve a clear question", () => {
  it("answers `xrpl fee now` with xrpl.fee", () => {
    expect(answer(resolve("xrpl fee now"))).toEqual({
      id: "xrpl.fee",
      inputs: {},
      missing: [],
    });
  });

  it("answers `comisión de xrpl ahora` with xrpl.fee", () => {
    expect(answer(resolve("comisión de xrpl ahora"))).toEqual({
      id: "xrpl.fee",
      inputs: {},
      missing: [],
    });
  });

  it("answers the question with its accents left out", () => {
    expect(answer(resolve("comision de xrpl ahora"))?.id).toBe("xrpl.fee");
  });
});

describe("Rules find the inputs by format", () => {
  const expected = {
    id: "xrpl.payment_readiness",
    inputs: { source: A, destination: B, asset: RLUSD, amount: "10" },
    missing: [],
  };

  it("finds the source, destination, asset and amount of an English question", () => {
    expect(answer(resolve(`is a payment of 10 RLUSD from ${A} to ${B} ready`))).toEqual(expected);
  });

  it("finds them in a Spanish question", () => {
    expect(answer(resolve(`¿está lista una transferencia de 10 RLUSD desde ${A} a ${B}?`))).toEqual(
      expected,
    );
  });
});

describe("Every type answers in both languages", () => {
  it("has an English and a Spanish example for every type of the catalog", () => {
    const ids = (language: string): readonly string[] =>
      EXAMPLES.filter((entry) => entry.language === language).map((entry) => entry.id);

    expect(ids("en")).toEqual(CATALOG.map((type) => type.id));
    expect(ids("es")).toEqual(CATALOG.map((type) => type.id));
    expect(CLOSE.map(([id]) => id)).toEqual(CATALOG.map((type) => type.id));
  });

  it("gives every type at least one English and one Spanish keyword", () => {
    const without = CATALOG.filter(
      (type) => type.keywords.en.length === 0 || type.keywords.es.length === 0,
    ).map((type) => type.id);

    expect(without).toEqual([]);
  });

  it.each(EXAMPLES)("resolves the $language example of $id with its inputs", (entry) => {
    expect(answer(resolve(entry.question))).toEqual({
      id: entry.id,
      inputs: entry.inputs,
      missing: [],
    });
  });

  it.each(EXAMPLES.filter((entry) => withoutAccents(entry.question) !== entry.question))(
    "resolves the $language example of $id with its accents left out",
    (entry) => {
      expect(answer(resolve(withoutAccents(entry.question)))).toEqual({
        id: entry.id,
        inputs: entry.inputs,
        missing: [],
      });
    },
  );

  it.each(
    CLOSE.flatMap(([id, en, es]) => [
      { id, language: "en", question: en },
      { id, language: "es", question: es },
    ]),
  )("does not resolve the close $language question to $id", ({ id, question }) => {
    expect(answer(resolve(question))?.id).not.toBe(id);
  });

  it.each([
    { question: `trust lines de ${A}`, id: "xrpl.account_lines" },
    { question: `líneas de confianza of ${A}`, id: "xrpl.account_lines" },
    { question: "último slot on solana", id: "solana.latest_slot" },
  ])("resolves a question that mixes both languages: $question", ({ question, id }) => {
    expect(answer(resolve(question))?.id).toBe(id);
  });
});

describe("The score", () => {
  it("counts each distinct keyword once, however often it appears", () => {
    const types = [
      withKeywords("xrpl.fee", ["fee"]),
      withKeywords("xrpl.network_health", ["health", "status"]),
    ];

    expect(answer(resolve("fee fee fee health status", types))?.id).toBe("xrpl.network_health");
  });

  it("counts a phrase once", () => {
    const types = [
      withKeywords("xrpl.orderbook", ["order book"]),
      withKeywords("xrpl.market_pressure", ["spread", "mid"]),
    ];

    expect(answer(resolve("order book order book spread mid", types))?.id).toBe(
      "xrpl.market_pressure",
    );
  });

  it("counts a keyword of both languages once", () => {
    const types = [
      withKeywords("xrpl.token", ["token"], ["token"]),
      withKeywords("xrpl.stablecoin", ["posture"], ["registro"]),
    ];

    expect(candidates(resolve("token posture", types))).toEqual(["xrpl.token", "xrpl.stablecoin"]);
  });

  it("adds the keywords of both languages in one question", () => {
    const types = [
      withKeywords("xrpl.fee", ["fee"], ["cola"]),
      withKeywords("xrpl.network_health", ["fee", "queue"]),
    ];

    expect(answer(resolve("fee y cola", types))?.id).toBe("xrpl.fee");
    expect(answer(resolve("fee queue", types))?.id).toBe("xrpl.network_health");
  });

  it("takes the type with the highest score above zero", () => {
    const types = [
      withKeywords("xrpl.fee", ["fee", "queue"]),
      withKeywords("xrpl.network_health", ["fee"]),
    ];

    expect(answer(resolve("fee queue", types))?.id).toBe("xrpl.fee");
    expect(resolve("ledger close time", types)).toEqual({ kind: "none" });
  });

  it("matches keywords whatever their case, accents and punctuation", () => {
    const accented = [withKeywords("xrpl.fee", ["fee"], ["comisión"])];
    const plain = [withKeywords("xrpl.fee", ["fee"], ["comision"])];

    for (const question of ["comision", "COMISIÓN", "¿comisión?", "FEE?"]) {
      expect(answer(resolve(question, accented))?.id).toBe("xrpl.fee");
    }
    expect(answer(resolve("comisión", plain))?.id).toBe("xrpl.fee");
  });

  it("does not match a keyword inside a longer word", () => {
    const types = [
      withKeywords("xrpl.amm", ["pool"], ["cola"]),
      withKeywords("xrpl.liquidity_stress", ["liquidity"]),
    ];

    expect(answer(resolve("liquidity pooling", types))?.id).toBe("xrpl.liquidity_stress");
    expect(resolve("swimmingpool colateral", types)).toEqual({ kind: "none" });
  });

  it("takes the words of a network phrase out before the score", () => {
    const types = [
      withKeywords("xrpl.latest_ledger", ["ledger"], ["ledger"]),
      withKeywords("xrpl.network_health", ["healthy"]),
    ];

    expect(candidates(resolve("Is the XRP Ledger healthy?", types))).toEqual([
      "xrpl.network_health",
    ]);
    expect(candidates(resolve("Is the latest ledger healthy?", types))).toEqual([
      "xrpl.latest_ledger",
      "xrpl.network_health",
    ]);
  });

  it.each([
    { name: "XRPL", keyword: "xrpl", question: "is xrpl healthy" },
    { name: "Ripple", keyword: "ripple", question: "is ripple healthy" },
    { name: "Solana", keyword: "solana", question: "is solana healthy" },
    { name: "lamports", keyword: "lamports", question: "are lamports healthy" },
  ])("adds nothing to a score for the network word $name", ({ keyword, question }) => {
    const types = [
      withKeywords("xrpl.latest_ledger", [keyword]),
      withKeywords("xrpl.network_health", ["healthy"]),
      withKeywords("solana.network_health", ["healthy"]),
    ];
    const found = candidates(resolve(question, types));

    expect(found).not.toContain("xrpl.latest_ledger");
    expect(found).toHaveLength(1);
  });

  it("counts no network word: a question of network words alone has no candidate", () => {
    const types = [withKeywords("xrpl.fee", ["fee"]), withKeywords("solana.fee_regime", ["fee"])];

    for (const question of ["xrpl", "solana", "ripple", "xrp ledger", "lamports"]) {
      expect(resolve(question, types)).toEqual({ kind: "none" });
    }
  });

  it("answers one candidate with a missing required input, naming it", () => {
    const types = [withKeywords("xrpl.payment_readiness", ["readiness"])];

    expect(answer(resolve(`readiness from ${A}`, types))).toEqual({
      id: "xrpl.payment_readiness",
      inputs: { source: A },
      missing: ["destination"],
    });
    expect(answer(resolve("readiness", types))?.missing).toEqual(["source", "destination"]);
  });
});

describe("A tie stays a tie", () => {
  it("keeps both types, in catalog order, when one of them has every required input", () => {
    const types = [
      withKeywords("xrpl.account_summary", ["account"]),
      withKeywords("xrpl.payment_readiness", ["account"]),
    ];

    expect(resolve(`account ${A}`, types)).toEqual({ kind: "tie", candidates: types });
  });

  it("keeps both types when the later one has every required input", () => {
    const types = [
      withKeywords("xrpl.payment_readiness", ["account"]),
      withKeywords("xrpl.address_kind", ["account"]),
    ];

    expect(resolve(`account ${A}`, types)).toEqual({ kind: "tie", candidates: types });
  });
});

describe("The other network's types are no candidates", () => {
  const types = [
    withKeywords("xrpl.address_kind", ["kind"]),
    withKeywords("solana.address_kind", ["kind"]),
  ];

  it("ties the two networks when nothing tells the network", () => {
    expect(candidates(resolve("kind", types))).toEqual([
      "xrpl.address_kind",
      "solana.address_kind",
    ]);
  });

  it.each([
    { name: "an XRPL address", text: A },
    { name: "a CODE.issuer asset", text: USD },
    { name: "XRP", text: "XRP" },
    { name: "a pair", text: "XRP/RLUSD" },
    { name: "the RLUSD name", text: "RLUSD" },
    { name: "the RLUSD name in lower case", text: "rlusd" },
    { name: "a 64-hex text", text: H64 },
    { name: "a 48-hex text", text: H48 },
    { name: "the word xrpl", text: "xrpl" },
    { name: "the words xrp ledger", text: "xrp ledger" },
    { name: "the word ripple", text: "ripple" },
  ])("keeps only XRPL types for $name", ({ text }) => {
    expect(candidates(resolve(`kind ${text}`, types))).toEqual(["xrpl.address_kind"]);
  });

  it.each([
    { name: "a Solana address", text: S1 },
    { name: "a Solana signature", text: SIG },
    { name: "SOL", text: "SOL" },
    { name: "the USDC name", text: "USDC" },
    { name: "the EURC name in lower case", text: "eurc" },
    { name: "the word solana", text: "solana" },
    { name: "the word lamports", text: "lamports" },
  ])("keeps only Solana types for $name", ({ text }) => {
    expect(candidates(resolve(`kind ${text}`, types))).toEqual(["solana.address_kind"]);
  });

  it("drops every XRPL type from a question with a Solana address and the word token", () => {
    const found = candidates(resolve(`token ${S1}`));

    expect(found.filter((id) => id.startsWith("xrpl."))).toEqual([]);
  });
});

describe("Inputs of the other network", () => {
  it("drops the XRPL types from a question with their keywords and a Solana address", () => {
    const found = candidates(resolve(`account summary of ${S1}`));

    expect(found.filter((id) => id.startsWith("xrpl."))).toEqual([]);
  });

  it.each([
    { name: "addresses", question: `account summary of ${A} and ${S1}` },
    { name: "asset names", question: "is a payment of 10 RLUSD or USDC ready" },
    { name: "network words", question: "xrpl fee and solana fee regime" },
    { name: "an address and a network word", question: `what kind of address is ${A} on solana` },
  ])("leaves no candidate with $name of both networks", ({ question }) => {
    expect(resolve(question)).toEqual({ kind: "none" });
  });
});

describe("Values fill the inputs in question order", () => {
  it("fills base and quote with the unmarked assets in question order", () => {
    expect(answer(resolve(`order book of XRP ${USD}`))?.inputs).toEqual({
      base: "XRP",
      quote: USD,
    });
  });

  it("fills base and quote with a BASE/QUOTE pair", () => {
    expect(answer(resolve("order book of XRP/RLUSD"))?.inputs).toEqual({
      base: "XRP",
      quote: RLUSD,
    });
  });

  it("does not take the issuer of a token as an address", () => {
    expect(answer(resolve(`is a payment of 10 ${USD} to ${B} ready`))).toEqual({
      id: "xrpl.payment_readiness",
      inputs: { destination: B, asset: USD, amount: "10" },
      missing: ["source"],
    });
  });

  it("fills source, destination and mint with three unmarked base58 texts in order", () => {
    expect(answer(resolve(`is a transfer of ${S1} ${S2} ${S3} 5 ready`))).toEqual({
      id: "solana.transfer_readiness",
      inputs: { source: S1, destination: S2, mint: S3, amount: "5" },
      missing: [],
    });
  });
});

describe("Input assignment", () => {
  it.each(["from", "desde"])("takes the address after `%s` as the source", (marker) => {
    expect(assign("xrpl.payment_readiness", `${B} ${marker} ${A}`)).toEqual({
      source: A,
      destination: B,
    });
  });

  it.each(["to", "a", "hacia", "para"])(
    "takes the address after `%s` as the destination",
    (marker) => {
      expect(assign("xrpl.payment_readiness", `${marker} ${B} ${A}`)).toEqual({
        source: A,
        destination: B,
      });
    },
  );

  it.each([
    { from: "from", to: "to" },
    { from: "desde", to: "para" },
  ])("takes `$from` as the payer and `$to` as the pay-to address", ({ from, to }) => {
    expect(assign("xrpl.x402_preflight", `${to} ${B} ${from} ${A} 500000 drops of XRP`)).toEqual({
      payTo: B,
      payer: A,
      amount: "500000",
      asset: "XRP",
    });
    expect(
      assign("solana.x402_preflight", `${to} ${S2} ${from} ${S1} 5000 base units of USDC`),
    ).toEqual({
      payTo: S2,
      payer: S1,
      amount: "5000",
      asset: USDC,
    });
  });

  it("takes the address after `to` as the recipient and the one after `from` as the source", () => {
    expect(assign("solana.payment_verify", `${SIG} of 5 USDC from ${S1} to ${S2}`)).toEqual({
      signature: SIG,
      recipient: S2,
      source: S1,
      mint: USDC,
      amount: "5",
    });
  });

  it.each(["to", "hacia"])("takes the address after `%s` as the peer", (marker) => {
    expect(assign("xrpl.account_lines", `${A} ${marker} ${B}`)).toEqual({ address: A, peer: B });
  });

  it("assigns the marked values before the unmarked ones", () => {
    expect(assign("xrpl.payment_readiness", `${A} from ${B}`)).toEqual({
      source: B,
      destination: A,
    });
    expect(assign("xrpl.x402_preflight", `${A} from ${B} 1 drop of XRP`)).toEqual({
      payTo: A,
      payer: B,
      amount: "1",
      asset: "XRP",
    });
    expect(assign("solana.transfer_readiness", `to ${S2} ${S3} from ${S1} 5`)).toEqual({
      source: S1,
      destination: S2,
      mint: S3,
      amount: "5",
    });
  });

  it("fills the first asset first and the second asset second", () => {
    expect(assign("xrpl.orderbook", `${USD} XRP`)).toEqual({ base: USD, quote: "XRP" });
    expect(assign("xrpl.amm", `XRP ${USD}`)).toEqual({ a: "XRP", b: USD });
  });

  it("fills both assets with a BASE/QUOTE pair", () => {
    expect(assign("xrpl.orderbook", "RLUSD/XRP")).toEqual({ base: RLUSD, quote: "XRP" });
    expect(assign("xrpl.orderbook", `XRP/${USD}`)).toEqual({ base: "XRP", quote: USD });
    expect(assign("xrpl.amm", "XRP/RLUSD")).toEqual({ a: "XRP", b: RLUSD });
  });

  it("fills the first empty base58 input in catalog order with an unmarked 32-byte text", () => {
    expect(assign("solana.payment_verify", `${SIG} ${S2} ${S3} 5`)).toEqual({
      signature: SIG,
      recipient: S2,
      mint: S3,
      amount: "5",
    });
    expect(assign("solana.transaction_expiry", `${SIG} ${S3}`)).toEqual({
      signature: SIG,
      blockhash: S3,
    });
    expect(assign("solana.token", S1)).toEqual({ mint: S1 });
  });

  it("does not take the issuer of a CODE.issuer token as an address", () => {
    expect(assign("xrpl.account_summary", USD)).toEqual({});
    expect(assign("xrpl.payment_readiness", `10 ${USD} to ${B}`)).toEqual({
      destination: B,
      asset: USD,
      amount: "10",
    });
  });

  it("fills a number into a decimal input", () => {
    expect(assign("xrpl.slippage", `0.25 XRP ${USD}`)).toEqual({
      base: "XRP",
      quote: USD,
      amount: "0.25",
    });
  });

  it.each(["tag", "etiqueta"])("takes the number after `%s` as the destination tag", (word) => {
    expect(assign("xrpl.payment_readiness", `from ${A} to ${B} ${word} 7`)).toEqual({
      source: A,
      destination: B,
      destinationTag: "7",
    });
  });

  it("leaves out a value with no empty input of its kind", () => {
    expect(assign("xrpl.account_summary", `${A} ${B}`)).toEqual({ address: A });
    expect(assign("xrpl.account_summary", S1)).toEqual({});
    expect(assign("solana.address_kind", A)).toEqual({});
  });

  it("keeps the given inputs and fills only the empty ones", () => {
    expect(assign("xrpl.account_summary", A, { address: B })).toEqual({ address: B });
    expect(assign("xrpl.payment_readiness", `${A} ${B}`, { source: C })).toEqual({
      source: C,
      destination: A,
    });
    expect(assign("xrpl.payment_readiness", `to ${B} from ${A}`, { destination: C })).toEqual({
      source: A,
      destination: C,
    });
  });
});

describe("Asset names become the kits' ids", () => {
  it.each([
    { name: "USDC", mint: USDC },
    { name: "EURC", mint: EURC },
    { name: "SOL", mint: "SOL" },
  ])("gives the transfer the mint of $name", ({ name, mint }) => {
    expect(answer(resolve(`is a transfer of 5 ${name} from ${S1} to ${S2} ready`))).toEqual({
      id: "solana.transfer_readiness",
      inputs: { source: S1, destination: S2, mint, amount: "5" },
      missing: [],
    });
  });

  it("gives solana.token no mint from SOL", () => {
    expect(answer(resolve("token posture of SOL"))).toEqual({
      id: "solana.token",
      inputs: {},
      missing: ["mint"],
    });
  });

  it("matches asset names in any case", () => {
    expect(assign("solana.token", "usdc")).toEqual({ mint: USDC });
    expect(assign("xrpl.token", "Rlusd")).toEqual({ asset: RLUSD });
  });

  it.each(["solana.transfer_readiness", "solana.prepare_transfer", "solana.payment_verify"])(
    "takes SOL as the mint of %s",
    (id) => {
      expect(assign(id, "SOL").mint).toBe("SOL");
    },
  );

  it.each([
    { id: "solana.token", name: "mint" },
    { id: "solana.stablecoin", name: "mint" },
    { id: "solana.stablecoin_supply", name: "mint" },
    { id: "solana.x402_preflight", name: "asset" },
  ])("never takes SOL as the $name of $id", ({ id }) => {
    expect(assign(id, "SOL")).toEqual({});
  });

  it("takes no Solana asset name as an XRPL asset", () => {
    expect(assign("xrpl.token", "USDC")).toEqual({});
    expect(assign("solana.token", "RLUSD")).toEqual({});
  });
});

describe("The XRPL x402 preflight takes the code and the issuer apart", () => {
  it.each([
    { name: "RLUSD", text: "RLUSD", asset: RLUSD_CURRENCY_HEX, issuer: RLUSD_ISSUER.mainnet },
    { name: "a CODE.issuer token", text: USD, asset: "USD", issuer: ISSUER },
    {
      name: "a 40-hex CODE.issuer token",
      text: `${RLUSD_CURRENCY_HEX}.${ISSUER}`,
      asset: RLUSD_CURRENCY_HEX,
      issuer: ISSUER,
    },
  ])("splits $name into asset and issuer", ({ text, asset, issuer }) => {
    expect(assign("xrpl.x402_preflight", text)).toEqual({ asset, issuer });
  });

  it("takes XRP as the asset alone", () => {
    expect(assign("xrpl.x402_preflight", "XRP")).toEqual({ asset: "XRP" });
  });

  it("keeps a given issuer", () => {
    expect(assign("xrpl.x402_preflight", USD, { issuer: C })).toEqual({
      asset: "USD",
      issuer: C,
    });
  });
});

describe("Numbers inside words are no amounts", () => {
  it.each(["x402", "10,5", "0,5", "7d", "x402 10,5"])("finds no amount in %j", (question) => {
    expect(assign("xrpl.payment_readiness", question)).toEqual({});
  });

  it.each([`x402 XRP ${USD}`, `10,5 XRP ${USD}`, `XRP ${USD} over 7d`])(
    "gives no amount for %j",
    (question) => {
      expect(assign("xrpl.slippage", question)).toEqual({ base: "XRP", quote: USD });
    },
  );

  it("gives the x402 preflight no amount from its own name", () => {
    expect(assign("xrpl.x402_preflight", `x402 from ${A} to ${B} XRP`)).toEqual({
      payer: A,
      payTo: B,
      asset: "XRP",
    });
  });

  it("fills base units only with digits", () => {
    expect(assign("solana.x402_preflight", "5000 base units of USDC")).toEqual({
      asset: USDC,
      amount: "5000",
    });
    expect(assign("solana.x402_preflight", "0.5 USDC")).toEqual({ asset: USDC });
    expect(assign("solana.x402_preflight", "10,5 USDC")).toEqual({ asset: USDC });
  });

  it("finds one value in a number that stands alone", () => {
    expect(findValues("x402 10", NETWORKS)).toHaveLength(1);
  });
});

describe("Values checked by their input's kind", () => {
  const failedChecksum = (address: string): string =>
    address.slice(0, -1) + (address.endsWith("r") ? "p" : "r");

  it.each([
    { kind: "decimal", id: "xrpl.slippage", name: "amount", good: ["10", "0.25"] },
    { kind: "digits", id: "solana.x402_preflight", name: "amount", good: ["5000"] },
    { kind: "integer", id: "xrpl.orderbook", name: "depth", good: ["12"] },
    { kind: "boolean", id: "xrpl.arbitrage", name: "includeTriangles", good: ["true", "false"] },
    { kind: "word", id: "xrpl.health_history", name: "window", good: ["7d"] },
    { kind: "xrpl-address", id: "xrpl.account_summary", name: "address", good: [A] },
    { kind: "xrpl-asset", id: "xrpl.token", name: "asset", good: ["XRP", USD] },
    { kind: "solana-address", id: "solana.address_kind", name: "address", good: [S1] },
    { kind: "solana-mint", id: "solana.token", name: "mint", good: [S1, USDC] },
    {
      kind: "solana-mint-or-sol",
      id: "solana.transfer_readiness",
      name: "mint",
      good: ["SOL", S1, USDC],
    },
    {
      kind: "xrpl-currency",
      id: "xrpl.x402_preflight",
      name: "asset",
      good: [
        "XRP",
        "USD",
        "xrp",
        "a1?",
        "a?!",
        "#{|",
        RLUSD_CURRENCY_HEX,
        RLUSD_CURRENCY_HEX.toLowerCase(),
      ],
    },
    { kind: "base58-32", id: "solana.transaction_expiry", name: "blockhash", good: [S3] },
    { kind: "hex64", id: "xrpl.payment_verify", name: "hash", good: [H64, H64.toUpperCase()] },
    { kind: "hex48", id: "xrpl.mpt", name: "mptIssuanceId", good: [H48] },
    { kind: "base58-signature", id: "solana.payment_verify", name: "signature", good: [SIG] },
  ])("passes a $kind value as it is", ({ id, name, good }) => {
    const input = inputOf(id, name);

    expect(good.map((value) => checkedInput(input, value, NETWORKS))).toEqual(good.map(accepted));
  });

  it.each([
    {
      kind: "decimal",
      id: "xrpl.slippage",
      name: "amount",
      bad: ["10,5", "-1", "1e3", ".5", "5.", "", " 10", "+1", "0x1F"],
    },
    {
      kind: "digits",
      id: "solana.x402_preflight",
      name: "amount",
      bad: ["0.5", "10,5", "", "-1", "1e3"],
    },
    {
      kind: "integer",
      id: "xrpl.orderbook",
      name: "depth",
      bad: ["", " ", "1e3", "0x1F", "abc", "1.5", "9007199254740993"],
    },
    {
      kind: "boolean",
      id: "xrpl.arbitrage",
      name: "includeTriangles",
      bad: ["TRUE", "yes", "1", ""],
    },
    { kind: "word", id: "xrpl.health_history", name: "window", bad: ["", "7 d"] },
    {
      kind: "xrpl-address",
      id: "xrpl.account_summary",
      name: "address",
      bad: [failedChecksum(A), S1, ""],
    },
    {
      kind: "xrpl-asset",
      id: "xrpl.token",
      name: "asset",
      bad: ["USD", `XRP.${A}`, `US.${A}`, "USDC", S1, A, ""],
    },
    {
      kind: "solana-address",
      id: "solana.address_kind",
      name: "address",
      bad: [A, SIG, "SOL", ""],
    },
    { kind: "solana-mint", id: "solana.token", name: "mint", bad: ["SOL", "RLUSD", A, SIG, ""] },
    {
      kind: "solana-mint-or-sol",
      id: "solana.transfer_readiness",
      name: "mint",
      bad: ["RLUSD", A, SIG, ""],
    },
    {
      kind: "xrpl-currency",
      id: "xrpl.x402_preflight",
      name: "asset",
      bad: [
        USD,
        RLUSD,
        `XRP.${A}`,
        `${RLUSD_CURRENCY_HEX}.${ISSUER}`,
        "US",
        "USDT",
        "USDD",
        "€€€",
        "é1?",
        "a/b",
        "a.b",
        "a b",
        XRP_HEX_CODE,
        XRP_HEX_CODE.toLowerCase(),
        RLUSD_CURRENCY_HEX.slice(1),
        `${RLUSD_CURRENCY_HEX}0`,
        "USDC",
        A,
        "",
      ],
    },
    { kind: "base58-32", id: "solana.transaction_expiry", name: "blockhash", bad: [SIG, A, ""] },
    { kind: "hex64", id: "xrpl.payment_verify", name: "hash", bad: [H48, `0x${H64.slice(2)}`] },
    { kind: "hex48", id: "xrpl.mpt", name: "mptIssuanceId", bad: [H64, ""] },
    { kind: "base58-signature", id: "solana.payment_verify", name: "signature", bad: [S1, ""] },
  ])("refuses a value that is no $kind", ({ id, name, bad }) => {
    const input = inputOf(id, name);

    expect(bad.map((value) => checkedInput(input, value, NETWORKS))).toEqual(
      bad.map(() => refused(input.kind)),
    );
  });

  it("maps an asset name to its kit's id before the check", () => {
    expect(checkedInput(inputOf("xrpl.token", "asset"), "RLUSD", NETWORKS)).toEqual(
      accepted(RLUSD),
    );
    expect(checkedInput(inputOf("xrpl.token", "asset"), "rlusd", NETWORKS)).toEqual(
      accepted(RLUSD),
    );
    expect(checkedInput(inputOf("solana.token", "mint"), "USDC", NETWORKS)).toEqual(accepted(USDC));
    expect(checkedInput(inputOf("solana.token", "mint"), "eurc", NETWORKS)).toEqual(accepted(EURC));
    expect(checkedInput(inputOf("solana.payment_verify", "mint"), "USDC", NETWORKS)).toEqual(
      accepted(USDC),
    );
  });

  it("maps RLUSD to its code alone for an XRPL currency, never passing the name as it is", () => {
    const currency = inputOf("xrpl.x402_preflight", "asset");

    expect(checkedInput(currency, "RLUSD", NETWORKS)).toEqual(accepted(RLUSD_CURRENCY_HEX));
    expect(checkedInput(currency, "rlusd", NETWORKS)).toEqual(accepted(RLUSD_CURRENCY_HEX));
  });

  it("refuses SOL for a mint that does not take it and accepts it for one that does", () => {
    expect(checkedInput(inputOf("solana.token", "mint"), "SOL", NETWORKS)).toEqual(
      refused("solana-mint"),
    );
    const preflight = inputOf("solana.x402_preflight", "asset");
    expect(checkedInput(preflight, "SOL", NETWORKS)).toEqual(refused(preflight.kind));
    for (const id of [
      "solana.transfer_readiness",
      "solana.prepare_transfer",
      "solana.payment_verify",
    ]) {
      expect(checkedInput(inputOf(id, "mint"), "SOL", NETWORKS)).toEqual(accepted("SOL"));
    }
  });
});

/** The words that tell a network, whole or as part of a phrase. */
const NETWORK_WORDS: readonly string[] = ["xrp", "xrpl", "ledger", "ripple", "solana", "lamports"];

const keywordsOf = (type: QuestionType): readonly string[] =>
  [...type.keywords.en, ...type.keywords.es].map((keyword) =>
    withoutAccents(keyword)
      .toLowerCase()
      .split(/[^\p{L}\p{N}]+/u)
      .filter(Boolean)
      .join(" "),
  );

describe("Network names only filter", () => {
  it("answers `Is the XRP Ledger healthy?` with the network health and no asset", () => {
    const result = resolve("Is the XRP Ledger healthy?");

    expect(answer(result)).toEqual({ id: "xrpl.network_health", inputs: {}, missing: [] });
    expect(candidates(result)).toEqual(["xrpl.network_health"]);
  });

  it("takes no XRP asset from the name of the XRP Ledger", () => {
    const question = "On the XRP Ledger, what is the token posture of RLUSD?";

    expect(answer(resolve(question))).toEqual({
      id: "xrpl.token",
      inputs: { asset: RLUSD },
      missing: [],
    });
    expect(findValues(question, NETWORKS).map(({ text }) => text)).toEqual([RLUSD]);
    expect(assign("xrpl.token", question)).toEqual({ asset: RLUSD });
  });

  it("still finds an XRP that stands alone next to the name of the XRP Ledger", () => {
    expect(assign("xrpl.token", "token posture of XRP on the XRP Ledger")).toEqual({
      asset: "XRP",
    });
  });

  it.each([
    { name: "English", question: "What is the current fee on the XRP Ledger?" },
    { name: "Spanish", question: "¿Cuál es la comisión en el XRP Ledger?" },
    { name: "with XRPL", question: "What is the fee on XRPL right now?" },
    { name: "with Ripple", question: "How high is the Ripple fee?" },
  ])("answers a fee question with only the fee type: $name", ({ question }) => {
    expect(candidates(resolve(question))).toEqual(["xrpl.fee"]);
  });

  it("answers `How much XRP was burned on the XRP Ledger?` with the burn type", () => {
    expect(answer(resolve("How much XRP was burned on the XRP Ledger?"))).toEqual({
      id: "xrpl.network_metrics",
      inputs: {},
      missing: [],
    });
  });

  it.each(["Is Solana healthy?", "Is Solana up and running?"])(
    "keeps the network filter: %s",
    (question) => {
      expect(candidates(resolve(question))).toEqual(["solana.network_health"]);
    },
  );

  it("takes the words of a network phrase out whatever their case and punctuation", () => {
    for (const phrase of ["xrp ledger", "XRP LEDGER", "Xrp Ledger,", "(XRP Ledger)"]) {
      expect(findValues(`token posture of RLUSD on the ${phrase}`, NETWORKS)).toHaveLength(1);
    }
  });

  it.each(CATALOG.map((type) => ({ id: type.id, keywords: keywordsOf(type) })))(
    "gives $id no keyword that is a network word or phrase",
    ({ keywords }) => {
      expect(keywords.filter((keyword) => NETWORK_WORDS.includes(keyword))).toEqual([]);
      expect(keywords.filter((keyword) => keyword.includes("xrp ledger"))).toEqual([]);
      for (const word of ["xrpl", "ripple", "solana", "lamports"]) {
        expect(keywords.filter((keyword) => keyword.split(" ").includes(word))).toEqual([]);
      }
    },
  );

  it("keeps the phrases `latest ledger` and `ultimo ledger` for the latest ledger", () => {
    const keywords = keywordsOf(typeOf("xrpl.latest_ledger"));

    expect(keywords).toContain("latest ledger");
    expect(keywords).toContain("ultimo ledger");
  });
});

describe("Asset words in any case and hyphen pairs", () => {
  it.each(["xrp", "Xrp", "XRP"])("finds %s as XRP", (word) => {
    expect(findValues(`price of ${word}`, NETWORKS).map(({ text }) => text)).toEqual(["XRP"]);
  });

  it.each(["sol", "Sol", "SOL"])("finds %s as SOL", (word) => {
    expect(findValues(`price of ${word}`, NETWORKS).map(({ text }) => text)).toEqual(["SOL"]);
    expect(assign("solana.transfer_readiness", `${S1} ${S2} 5 ${word}`)).toEqual({
      source: S1,
      destination: S2,
      mint: "SOL",
      amount: "5",
    });
  });

  it.each(["XRP-RLUSD", "xrp-rlusd", "XRP/RLUSD", "xrp/rlusd", "Xrp/Rlusd"])(
    "fills base and quote with the pair %s",
    (pair) => {
      expect(assign("xrpl.orderbook", `order book of ${pair}`)).toEqual({
        base: "XRP",
        quote: RLUSD,
      });
    },
  );

  it("fills base and quote with a pair of a code and an XRP written with a hyphen", () => {
    expect(assign("xrpl.orderbook", `${USD}-xrp`)).toEqual({ base: USD, quote: "XRP" });
    expect(assign("xrpl.amm", `xrp-${USD}`)).toEqual({ a: "XRP", b: USD });
  });

  it("answers an order book question with a hyphen pair", () => {
    expect(answer(resolve("show the order book of XRP-RLUSD"))).toEqual({
      id: "xrpl.orderbook",
      inputs: { base: "XRP", quote: RLUSD },
      missing: [],
    });
  });

  it.each(["10-20", "x-ray", "XRP-", "-RLUSD", "XRP-RLUSD-USDC", "7-d"])(
    "finds no pair in %j",
    (token) => {
      const texts = findValues(token, NETWORKS).map(({ text }) => text);

      expect(texts.filter((text) => text.includes(RLUSD) || text === "XRP-RLUSD")).toEqual([]);
      expect(assign("xrpl.orderbook", token)).toEqual({});
    },
  );
});

describe("Marked address fills the required input first", () => {
  it.each([
    { name: "para", question: `líneas de confianza para ${A}` },
    { name: "to", question: `trust lines to ${A}` },
    { name: "hacia", question: `líneas de confianza hacia ${A}` },
    { name: "for", question: `trust lines for ${A}` },
  ])("takes the only address after `$name` as the address of the trust lines", ({ question }) => {
    expect(answer(resolve(question))).toEqual({
      id: "xrpl.account_lines",
      inputs: { address: A },
      missing: [],
    });
  });

  it.each(["to", "para"])("fills the address first with `%s` and the peer second", (marker) => {
    expect(assign("xrpl.account_lines", `${marker} ${A} ${B}`)).toEqual({ address: A, peer: B });
    expect(assign("xrpl.account_lines", `${A} ${marker} ${B}`)).toEqual({ address: A, peer: B });
  });

  it("keeps a marked value for an optional input once the required one is filled", () => {
    expect(assign("xrpl.account_lines", `lines of ${A} to ${B}`)).toEqual({
      address: A,
      peer: B,
    });
    expect(assign("xrpl.account_lines", `lines of ${A} to ${B}`, { address: C })).toEqual({
      address: C,
      peer: B,
    });
  });

  it("keeps a marked address for the required input that it marks", () => {
    expect(assign("xrpl.payment_readiness", `to ${B}`)).toEqual({ destination: B });
    expect(assign("xrpl.payment_readiness", `from ${A}`)).toEqual({ source: A });
  });
});

/** An English and a Spanish question per type that a person would write, with the type it names. */
const NATURAL: readonly (readonly [id: string, en: string, es: string])[] = [
  [
    "xrpl.fee",
    "How much does it cost to send a transaction on the XRP Ledger?",
    "¿Cuánto cuesta enviar una transacción en el XRP Ledger?",
  ],
  ["xrpl.network_health", "Is the XRP Ledger up and running?", "¿Está sano el XRP Ledger?"],
  [
    "xrpl.health_history",
    "Has the XRP Ledger had any outages this month?",
    "¿Ha tenido caídas el XRP Ledger este mes?",
  ],
  [
    "xrpl.latest_ledger",
    "What is the current ledger index on the XRP Ledger?",
    "¿Cuál es el ledger más reciente en XRPL?",
  ],
  [
    "xrpl.orderbook",
    "Show the bids and asks for XRP/RLUSD",
    "¿Cuáles son los precios de compra y venta de XRP/RLUSD?",
  ],
  [
    "xrpl.slippage",
    "What is the price impact of selling 100 XRP for RLUSD?",
    "¿Cuál es el impacto en el precio de vender 100 XRP por RLUSD?",
  ],
  [
    "xrpl.dex_quote",
    "Give me a DEX quote for buying 100 XRP with RLUSD",
    "Dame una cotización DEX para comprar 100 XRP con RLUSD",
  ],
  [
    "xrpl.amm",
    "Show the automated market maker holdings for XRP and RLUSD",
    "Muestra el creador de mercado automatizado de XRP y RLUSD",
  ],
  ["xrpl.account_summary", `Give me an overview of ${A}`, `Dame un panorama de la cuenta ${A}`],
  ["xrpl.account_lines", `Which issuers does ${A} trust?`, `¿En qué emisores confía ${A}?`],
  [
    "xrpl.account_transactions",
    `Show the latest activity of ${A}`,
    `Muestra la actividad reciente de ${A}`,
  ],
  ["xrpl.token", `What is the token posture of ${USD}?`, `¿Cuál es la postura del token ${USD}?`],
  [
    "xrpl.payment_readiness",
    `Can ${A} pay 10 RLUSD to ${B}?`,
    `¿Puede ${A} pagar 10 RLUSD a ${B}?`,
  ],
  [
    "xrpl.paths",
    `Which route can ${A} take to send 10 ${USD} to ${B}?`,
    `¿Qué ruta tomaría ${A} para enviar 10 ${USD} a ${B}?`,
  ],
  [
    "xrpl.prepare_payment",
    `Create a payment of 25 XRP from ${A} to ${B}`,
    `Crea un pago de 25 XRP desde ${A} hacia ${B}`,
  ],
  ["xrpl.address_kind", `What type of account is ${A}?`, `¿Qué clase de cuenta es ${A}?`],
  [
    "xrpl.stablecoin",
    `Is ${USD} a recognized stablecoin?`,
    `¿Es ${USD} una stablecoin reconocida?`,
  ],
  ["xrpl.mpt", `Show the multi-purpose token ${H48}`, `Muestra el token multipropósito ${H48}`],
  [
    "xrpl.payment_verify",
    `Did ${B} actually receive 10 XRP in transaction ${H64}?`,
    `¿Recibió ${B} realmente 10 XRP en la transacción ${H64}?`,
  ],
  [
    "xrpl.x402_preflight",
    `Will an x402 charge of 0.5 RLUSD from ${A} to ${B} go through?`,
    `¿Pasaría un cobro x402 de 0.5 RLUSD desde ${A} hacia ${B}?`,
  ],
  [
    "xrpl.domain_eligibility",
    `Does ${A} qualify for domain ${H64}?`,
    `¿Califica ${A} para el dominio ${H64}?`,
  ],
  ["xrpl.account_offers", `What offers has ${A} posted?`, `¿Qué ofertas ha publicado ${A}?`],
  ["xrpl.account_commitments", `Can ${A} be deleted?`, `¿Se puede eliminar la cuenta ${A}?`],
  [
    "xrpl.market_pressure",
    "Who has the upper hand in XRP/RLUSD, buyers or sellers?",
    "¿Quién domina en XRP/RLUSD, compradores o vendedores?",
  ],
  ["xrpl.peg", "Has RLUSD depegged?", "¿Se ha desanclado RLUSD del dólar?"],
  [
    "xrpl.fx_basis",
    "How far is the EUR price on XRPL from the forex rate?",
    "¿Qué diferencia hay entre el precio del EUR en XRPL y el forex?",
  ],
  [
    "xrpl.arbitrage",
    "Any price discrepancies for XRP/RLUSD?",
    "¿Hay discrepancias de precio en XRP/RLUSD?",
  ],
  [
    "xrpl.liquidity_stress",
    "How does RLUSD hold up under liquidity stress?",
    "¿Cómo aguanta RLUSD el estrés de liquidez?",
  ],
  [
    "xrpl.network_metrics",
    "Give me the XRP Ledger statistics",
    "Dame las estadísticas de XRP Ledger",
  ],
  [
    "xrpl.network_history",
    "Show a day-by-day breakdown for XRPL",
    "Muéstrame un desglose día a día de XRPL",
  ],
  [
    "xrpl.amm_flow",
    "What yield do liquidity providers get in the XRP and RLUSD pool?",
    "¿Qué rendimiento obtienen los proveedores de liquidez en el pool de XRP y RLUSD?",
  ],
  [
    "xrpl.book_trend",
    "How is the XRP/RLUSD book evolving?",
    "¿Cómo evoluciona el libro de XRP/RLUSD?",
  ],
  [
    "solana.latest_slot",
    "What is the current slot on Solana?",
    "¿En qué slot va Solana ahora mismo?",
  ],
  ["solana.network_health", "Is Solana working properly?", "¿Funciona bien Solana ahora mismo?"],
  [
    "solana.health_history",
    "Has Solana had any downtime recently?",
    "¿Ha tenido Solana caídas recientemente?",
  ],
  [
    "solana.token",
    `What is the risk profile of the mint ${S1}?`,
    `¿Cuál es el perfil de riesgo del mint ${S1}?`,
  ],
  [
    "solana.transfer_readiness",
    `Can ${S1} send 5 USDC to ${S2}?`,
    `¿Puede ${S1} enviar 5 USDC a ${S2}?`,
  ],
  [
    "solana.prepare_transfer",
    `Create a transfer of 5 USDC from ${S1} to ${S2}`,
    `Crea una transferencia de 5 USDC desde ${S1} a ${S2}`,
  ],
  ["solana.address_kind", `What type of account is ${S1}?`, `¿Qué clase de cuenta es ${S1}?`],
  ["solana.stablecoin", "Is EURC a recognized stablecoin?", "¿Es EURC una stablecoin reconocida?"],
  [
    "solana.payment_verify",
    `Did ${S2} actually receive 5 USDC in transaction ${SIG}?`,
    `¿Recibió ${S2} realmente 5 USDC en la transacción ${SIG}?`,
  ],
  [
    "solana.fee_readiness",
    `Can ${S1} afford the transaction fees?`,
    `¿Le alcanza a ${S1} para las comisiones?`,
  ],
  [
    "solana.token_hygiene",
    `Does ${S1} have any junk or empty token accounts?`,
    `¿Tiene ${S1} cuentas de token vacías o basura?`,
  ],
  [
    "solana.x402_preflight",
    `Would an x402 charge of 5000 USDC base units from ${S1} to ${S2} clear?`,
    `¿Pasaría un cobro x402 de 5000 unidades base de USDC desde ${S1} hacia ${S2}?`,
  ],
  [
    "solana.transaction_expiry",
    `Is blockhash ${S3} still valid for signature ${SIG}?`,
    `¿Sigue vigente el blockhash ${S3} de la firma ${SIG}?`,
  ],
  [
    "solana.fee_regime",
    "How congested is Solana right now?",
    "¿Qué tan congestionada está Solana ahora?",
  ],
  [
    "solana.stablecoin_supply",
    "How much USDC was minted or burned on Solana this week?",
    "¿Cuál fue el cambio neto de USDC en Solana esta semana?",
  ],
];

/** Phrasings that hold keywords of more than one type, each with the one type it must resolve to. */
const WORDED: readonly (readonly [id: string, question: string])[] = [
  ["xrpl.prepare_payment", `Prepare a payment of 10 RLUSD from ${A} to ${B}`],
  ["xrpl.prepare_payment", `Prepara un pago de 10 RLUSD desde ${A} a ${B}`],
  ["solana.prepare_transfer", `Prepare a transfer of 5 USDC from ${S1} to ${S2}`],
  ["solana.prepare_transfer", `Prepara una transferencia de 5 USDC desde ${S1} a ${S2}`],
  ["xrpl.health_history", "XRPL health history"],
  ["xrpl.health_history", "Network health history of XRPL"],
  ["xrpl.health_history", "historial de salud de XRPL"],
  ["solana.health_history", "Solana health history"],
  ["xrpl.payment_verify", `Was payment ${H64} delivered?`],
  ["xrpl.account_offers", `lista las ofertas de ${A}`],
  ["xrpl.network_health", "Is the XRP Ledger healthy?"],
  ["xrpl.fee", "What is the current fee on the XRP Ledger?"],
  ["xrpl.fee", "¿Cuál es la comisión en el XRP Ledger?"],
  ["xrpl.network_metrics", "How much XRP was burned on the XRP Ledger?"],
  ["xrpl.token", "On the XRP Ledger, what is the token posture of RLUSD?"],
  ["xrpl.x402_preflight", `x402 preflight: pay 1 RLUSD to ${B} from ${A}`],
];

describe("Natural questions resolve to one type", () => {
  it("names a type of the catalog for every row, once each", () => {
    expect(NATURAL.map(([id]) => id)).toEqual(CATALOG.map((type) => type.id));
  });

  it.each(
    NATURAL.flatMap(([id, en, es]) => [
      { id, language: "en", question: en },
      { id, language: "es", question: es },
    ]),
  )("resolves the $language question of $id to it alone: $question", ({ id, question }) => {
    expect(candidates(resolve(question))).toEqual([id]);
  });

  it.each(
    NATURAL.flatMap(([id, en, es]) => [
      { id, question: withoutAccents(en) },
      { id, question: withoutAccents(es) },
    ]),
  )("resolves the question with its accents left out to $id: $question", ({ id, question }) => {
    expect(candidates(resolve(question))).toEqual([id]);
  });

  it.each(WORDED)("resolves a phrasing of %s to it alone: %s", (id, question) => {
    expect(candidates(resolve(question))).toEqual([id]);
  });

  it("gives each natural question of a type with required values those it names", () => {
    expect(answer(resolve(`Can ${A} pay 10 RLUSD to ${B}?`))).toEqual({
      id: "xrpl.payment_readiness",
      inputs: { source: A, destination: B, asset: RLUSD, amount: "10" },
      missing: [],
    });
    expect(answer(resolve(`Prepare a transfer of 5 USDC from ${S1} to ${S2}`))).toEqual({
      id: "solana.prepare_transfer",
      inputs: { source: S1, destination: S2, mint: USDC, amount: "5" },
      missing: [],
    });
  });
});

/** Each inflected or alternate form of a keyword, with a question that holds it and a close one that must not resolve to the type. */
const FORMS: readonly (readonly [form: string, id: string, question: string, close: string])[] = [
  [
    "verificar",
    "xrpl.payment_verify",
    `Quiero verificar el pago ${H64} de 10 XRP a ${B}`,
    `Quiero verificar el pago ${SIG} de 5 USDC a ${S2}`,
  ],
  [
    "comprobar",
    "xrpl.payment_verify",
    `Comprobar el pago ${H64} de 10 XRP a ${B}`,
    `Comprobar el pago ${SIG} de 5 USDC a ${S2}`,
  ],
  [
    "preparar",
    "xrpl.prepare_payment",
    `Quiero preparar un pago de 10 RLUSD desde ${A} hacia ${B}`,
    `Quiero preparar una transferencia de 5 USDC desde ${S1} hacia ${S2}`,
  ],
  [
    "la comisión",
    "xrpl.fee",
    "¿Cuál es la comisión en el XRP Ledger?",
    "¿Cuál es la comisión en Solana?",
  ],
  ["healthy", "xrpl.network_health", "Is the XRP Ledger healthy?", "Is Solana healthy?"],
  [
    "burned",
    "xrpl.network_metrics",
    "How much XRP was burned on the XRP Ledger?",
    "How much SOL was burned on Solana?",
  ],
  ["deleted", "xrpl.account_commitments", `Can ${A} be deleted?`, `Can ${S1} be deleted?`],
  [
    "pay",
    "xrpl.payment_readiness",
    `Can ${A} pay 10 RLUSD to ${B}?`,
    `Can ${S1} pay 5 USDC to ${S2}?`,
  ],
  [
    "pagar",
    "xrpl.payment_readiness",
    `¿Puede ${A} pagar 10 RLUSD a ${B}?`,
    `¿Puede ${S1} pagar 5 USDC a ${S2}?`,
  ],
];

describe("Keyword forms that questions use", () => {
  it.each(FORMS)("finds `%s` in a question that resolves to %s: %s", (_form, id, question) => {
    expect(candidates(resolve(question))).toEqual([id]);
  });

  it.each(FORMS)("keeps a close question to `%s` off %s", (_form, id, _question, close) => {
    expect(candidates(resolve(close))).not.toContain(id);
  });
});

/** A word that a type leaves out of its keywords because it would name the wrong type, with close questions that must not resolve to it. */
const EXCLUDED: readonly (readonly [word: string, id: string, questions: readonly string[]])[] = [
  [
    "history",
    "xrpl.health_history",
    ["history of the RLUSD price", `show the transaction history of ${A}`],
  ],
  ["history", "solana.health_history", ["history of the USDC price on Solana"]],
  [
    "historial",
    "xrpl.health_history",
    ["historial del precio de RLUSD", `muestra el historial de transacciones de ${A}`],
  ],
  ["historial", "solana.health_history", ["historial del precio de USDC en Solana"]],
  ["priority fees", "solana.fee_regime", ["What priority fees should I set on Solana?"]],
  [
    "comisiones de prioridad",
    "solana.fee_regime",
    ["¿Qué comisiones de prioridad debo poner en Solana?"],
  ],
  ["risk profile", "xrpl.token", [`What is the risk profile of ${USD}?`]],
  ["perfil de riesgo", "xrpl.token", [`¿Cuál es el perfil de riesgo de ${USD}?`]],
  ["swap", "xrpl.dex_quote", ["Swap 10 XRP to RLUSD"]],
  ["quote", "xrpl.dex_quote", ["Get a quote for 10 XRP in RLUSD"]],
  ["intercambiar", "xrpl.dex_quote", ["Intercambiar 10 XRP por RLUSD"]],
  ["intercambio", "xrpl.dex_quote", ["Intercambio de 10 XRP por RLUSD"]],
  ["absorb", "xrpl.liquidity_stress", ["Can the XRPL order book absorb 1000 XRP?"]],
  ["absorber", "xrpl.liquidity_stress", ["¿Puede el libro de órdenes de XRPL absorber 1000 XRP?"]],
  ["supply", "solana.stablecoin_supply", ["What is the supply of USDC on Solana?"]],
  [
    "circulating",
    "solana.stablecoin_supply",
    ["What is the circulating amount of USDC on Solana?"],
  ],
  ["circulation", "solana.stablecoin_supply", ["How much USDC is in circulation?"]],
  ["suministro", "solana.stablecoin_supply", ["¿Cuál es el suministro de USDC en Solana?"]],
  ["circulante", "solana.stablecoin_supply", ["¿Cuánto USDC circulante hay en Solana?"]],
  ["circulación", "solana.stablecoin_supply", ["¿Cuánto USDC hay en circulación?"]],
];

describe("Words that would name the wrong type are not keywords", () => {
  it.each(
    EXCLUDED.flatMap(([word, id, questions]) =>
      questions.map((question) => ({ word, id, question })),
    ),
  )("keeps `$word` off $id: $question", ({ id, question }) => {
    expect(candidates(resolve(question))).not.toContain(id);
  });

  it.each(EXCLUDED.map(([word, id]) => ({ word, id })))(
    "leaves `$word` out of the keywords of $id",
    ({ word, id }) => {
      const { en, es } = typeOf(id).keywords;

      expect([...en, ...es]).not.toContain(word);
    },
  );
});

describe("History alone is no health history", () => {
  it("History alone is no health history: a transaction history is the account's transactions", () => {
    expect(candidates(resolve(`show the transaction history of ${A}`))).toEqual([
      "xrpl.account_transactions",
    ]);
    expect(candidates(resolve(`muestra el historial de transacciones de ${A}`))).toEqual([
      "xrpl.account_transactions",
    ]);
  });

  it("History alone is no health history: a price history is neither health history", () => {
    for (const question of ["history of the RLUSD price", "historial del precio de RLUSD"]) {
      const found = candidates(resolve(question));
      expect({ question, found }).toEqual({
        question,
        found: found.filter((id) => !id.endsWith(".health_history")),
      });
    }
  });

  it("keeps the health history phrases", () => {
    expect(candidates(resolve("xrpl network health history"))).toEqual(["xrpl.health_history"]);
    expect(candidates(resolve("historial de salud de solana"))).toEqual(["solana.health_history"]);
  });
});

describe("Number next to lamports is no amount", () => {
  it.each([
    { place: "before", question: `Verify that ${SIG} delivered 5000 lamports SOL to ${S2}` },
    { place: "after", question: `Verify that ${SIG} delivered lamports 5000 SOL to ${S2}` },
  ])("Number next to lamports is no amount: a number $place it", ({ question }) => {
    expect(answer(resolve(question))).toEqual({
      id: "solana.payment_verify",
      inputs: { signature: SIG, recipient: S2, mint: "SOL" },
      missing: ["amount"],
    });
  });

  it("still takes a number that lamports does not touch", () => {
    const inputs = answer(
      resolve(`Verify that ${SIG} delivered 5 SOL to ${S2}, about 5000 lamports`),
    )?.inputs;

    expect(inputs?.amount).toBe("5");
  });
});

describe("MPT id as a payment asset", () => {
  it("MPT id as a payment asset: a payment readiness question takes it as the asset", () => {
    expect(answer(resolve(`Can ${A} pay 10 ${H48} to ${B}?`))).toEqual({
      id: "xrpl.payment_readiness",
      inputs: { source: A, destination: B, asset: H48, amount: "10" },
      missing: [],
    });
  });

  it("MPT id as a payment asset: a payment verification question takes it as the asset", () => {
    expect(answer(resolve(`Did ${B} receive 10 ${H48} in transaction ${H64}?`))).toEqual({
      id: "xrpl.payment_verify",
      inputs: { destination: B, asset: H48, amount: "10", hash: H64 },
      missing: [],
    });
  });

  it("MPT id as a payment asset: an order book takes it as no asset", () => {
    const result = answer(resolve(`Show the order book of XRP and ${H48}`));

    expect(result?.id).toBe("xrpl.orderbook");
    expect(Object.values(result?.inputs ?? {})).not.toContain(H48);
  });

  it.each(["xrpl.payment_readiness", "xrpl.payment_verify"])(
    "checks the asset of %s as XRP, CODE.issuer or a 48-hex MPT id",
    (id) => {
      const input = inputOf(id, "asset");
      const good = ["XRP", USD, RLUSD, H48, H48.toUpperCase()];
      const bad = [H64, `XRP.${A}`, `${H48}0`, H48.slice(1), "USD", ""];

      expect(input.kind).toBe("xrpl-asset-or-mpt");
      expect(good.map((value) => checkedInput(input, value, NETWORKS))).toEqual(good.map(accepted));
      expect(bad.map((value) => checkedInput(input, value, NETWORKS))).toEqual(
        bad.map(() => refused("xrpl-asset-or-mpt")),
      );
      expect(checkedInput(input, "RLUSD", NETWORKS)).toEqual(accepted(RLUSD));
    },
  );

  it("keeps the MPT id out of the assets that take none", () => {
    const token = inputOf("xrpl.token", "asset");
    const payment = inputOf("xrpl.prepare_payment", "asset");
    expect(checkedInput(token, H48, NETWORKS)).toEqual(refused(token.kind));
    expect(checkedInput(payment, H48, NETWORKS)).toEqual(refused(payment.kind));
  });
});

describe("Word input that is too long", () => {
  const windowInput = inputOf("xrpl.health_history", "window");

  it("accepts up to 128 printable characters without spaces", () => {
    const longest = "w".repeat(128);

    expect(checkedInput(windowInput, longest, NETWORKS)).toEqual(accepted(longest));
  });

  it.each([
    { name: "129 characters", value: "w".repeat(129) },
    { name: "a space", value: "7 d" },
    { name: "a control character", value: "7\u0007d" },
    { name: "a zero-width space", value: "7\u200bd" },
    { name: "a right-to-left mark", value: "7\u200fd" },
    { name: "a line separator", value: "7\u2028d" },
  ])("refuses $name", ({ value }) => {
    expect(checkedInput(windowInput, value, NETWORKS)).toEqual(refused("word"));
  });
});

describe("Values are found without delay", () => {
  it("reads a long run of trailing marks in linear time", () => {
    const question = `fee ${"?".repeat(100_000)}x`;
    const started = performance.now();
    findValues(question, NETWORKS);

    // One second: a slow or busy runner passes, a quadratic pass does not.
    expect(performance.now() - started).toBeLessThan(1_000);
  });
});
