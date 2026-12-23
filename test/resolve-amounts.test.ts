import { PAY_ASSET_MINTS } from "@criptonlabs/agent-apis-solana";
import { RLUSD_CURRENCY_HEX, RLUSD_ISSUER } from "@criptonlabs/agent-apis-xrpl";
import { describe, expect, it } from "vite-plus/test";
import { Wallet } from "xrpl";
import { SOLANA_TYPES } from "../src/catalog/solana.ts";
import type { QuestionType } from "../src/catalog/types.ts";
import { XRPL_TYPES } from "../src/catalog/xrpl.ts";
import { NETWORKS } from "../src/networks/index.ts";
import { assignInputs, findValues } from "../src/resolve/inputs.ts";
import { resolveByRules } from "../src/resolve/rules.ts";
import { namesTestNetwork, unreadInputs, unusedParts } from "../src/resolve/unused.ts";
import { randomBase58 } from "./helpers/base58.ts";

const CATALOG = [...XRPL_TYPES, ...SOLANA_TYPES];

// Throwaway values, generated in memory.
const A = Wallet.generate().classicAddress;
const B = Wallet.generate().classicAddress;
const S1 = randomBase58(32);
const S2 = randomBase58(32);

const RLUSD = `${RLUSD_CURRENCY_HEX}.${RLUSD_ISSUER.mainnet}`;
const USDC = PAY_ASSET_MINTS.USDC.mainnet;

function typeOf(id: string): QuestionType {
  const type = CATALOG.find((entry) => entry.id === id);
  if (type === undefined) throw new Error(`No type ${id}`);
  return type;
}

const assign = (id: string, question: string) =>
  assignInputs(typeOf(id), findValues(question, NETWORKS));

const unread = (id: string, question: string) =>
  unreadInputs(typeOf(id), question, assign(id, question), NETWORKS);

const unused = (id: string, question: string) =>
  unusedParts(typeOf(id), question, assign(id, question), NETWORKS);

const resolved = (question: string, types: readonly QuestionType[] = CATALOG) => {
  const result = resolveByRules(question, types, NETWORKS);
  return result.kind === "one" ? { id: result.type.id, ...result.inputs } : result.kind;
};

const PARTIES = { source: A, destination: B };
const PAYMENT = "xrpl.prepare_payment";
const READINESS = "xrpl.payment_readiness";

describe("A destination tag is read in the ways people write it", () => {
  it.each([
    "tag 7",
    "tag: 7",
    "tag #7",
    "tag=7",
    "tag:7",
    "tag#7",
    "Tag 7",
    "destination tag 7",
    "destination tag is 7",
    "destination tag number 7",
    "etiqueta 7",
    "etiqueta de destino 7",
    "etiqueta de destino: 7",
    "etiqueta número 7",
    "etiqueta nº 7",
  ])("as in `%s`, before and after the amount", (tag) => {
    const expected = { ...PARTIES, amount: "10", asset: "XRP", destinationTag: "7" };
    expect(assign(PAYMENT, `pay 10 XRP from ${A} to ${B} with ${tag}`)).toEqual(expected);
    expect(assign(PAYMENT, `pay from ${A} to ${B} with ${tag} the sum of 10 XRP`)).toEqual(
      expected,
    );
  });

  it.each(["with 7 as tag", "with tag seven", "con etiqueta", "with tag 7.5"])(
    "and one that is not read is missing: `%s`",
    (tag) => {
      const question = `pay 10 XRP from ${A} to ${B} ${tag}`;
      expect(assign(PAYMENT, question)).toEqual({ ...PARTIES, amount: "10", asset: "XRP" });
      expect(unread(PAYMENT, question)).toEqual(["destinationTag"]);
    },
  );

  it.each(["", "without a tag", "with no destination tag", "sin etiqueta de destino"])(
    "and none is missing for `%s`",
    (tag) => {
      expect(unread(PAYMENT, `pay 10 XRP from ${A} to ${B} ${tag}`)).toEqual([]);
    },
  );

  it("a memo is no tag and no margin: it is named as not used", () => {
    const question = `pay 10 XRP from ${A} to ${B} memo 7`;
    expect(assign(PAYMENT, question)).toEqual({ ...PARTIES, amount: "10", asset: "XRP" });
    expect(unused(PAYMENT, question)).toEqual(["7"]);
  });
});

describe("The amount is the number of the asset", () => {
  it.each([
    "3 payments of 5 RLUSD",
    "payment 2 of 5 RLUSD",
    "in 2 days a payment of 5 RLUSD",
    "a payment of RLUSD 5 in 2 days",
    "2 pagos de 5 RLUSD",
    "5 units of RLUSD",
    "5 de RLUSD",
  ])("in `%s`", (text) => {
    expect(assign(READINESS, `${text} from ${A} to ${B}`)).toEqual({
      ...PARTIES,
      amount: "5",
      asset: RLUSD,
    });
  });

  it("and the other numbers are named as not used", () => {
    expect(unused(READINESS, `3 payments of 5 RLUSD from ${A} to ${B}`)).toEqual(["3"]);
    expect(unused(READINESS, `a payment of 5 RLUSD from ${A} to ${B}`)).toEqual([]);
  });

  it("two numbers with no asset are not guessed", () => {
    const question = `5 or 7 from ${A} to ${B}`;
    expect(assign(READINESS, question)).toEqual(PARTIES);
    expect(unread(READINESS, question)).toEqual(["amount"]);
  });

  it("one number with no asset is the amount", () => {
    expect(assign(READINESS, `a payment of 5 from ${A} to ${B}`)).toEqual({
      ...PARTIES,
      amount: "5",
    });
  });
});

describe("A number that can be read in two ways is asked for", () => {
  it.each([
    "1.000",
    "1.000.000",
    "1,000",
    "10,5",
    "1.000,50",
    "10k",
    "-5",
    "$10",
    "10€",
    "1e3",
    "10 mil",
    "10 thousand",
    "2 millones de",
    "5000000 drops of",
  ])("as in `%s`", (number) => {
    const question = `a payment of ${number} XRP from ${A} to ${B}`;
    expect(assign(READINESS, question)).toEqual({ ...PARTIES, asset: "XRP" });
    expect(unread(READINESS, question)).toEqual(["amount"]);
  });

  it("also with the asset glued to it", () => {
    expect(unread(READINESS, `a payment of 10XRP from ${A} to ${B}`)).toEqual(["amount"]);
  });

  it.each(["0.125", "12.5", "1.25", "1000.000", "1000", "0.001"])("but %s is one number", (n) => {
    expect(assign(READINESS, `${n} XRP from ${A} to ${B}`).amount).toBe(n);
  });
});

describe("A number that is no amount is never taken for it", () => {
  it.each([
    { text: "for invoice 42", part: "42" },
    { text: "for invoice number 42", part: "42" },
    { text: "para la factura 42", part: "42" },
    { text: "before ledger 90000000", part: "90000000" },
    { text: "ready at 5", part: "5" },
    { text: "a las 5", part: "5" },
  ])("$text", ({ text, part }) => {
    const question = `a payment from ${A} to ${B} ${text}`;
    expect(assign(READINESS, question)).toEqual(PARTIES);
    expect(unread(READINESS, question)).toEqual([]);
    expect(unused(READINESS, question)).toEqual([part]);
  });

  it("and the amount is still read beside it", () => {
    expect(assign(READINESS, `invoice 42: 5 XRP from ${A} to ${B}`)).toMatchObject({ amount: "5" });
  });
});

describe("An amount in words or as a part of another is asked for", () => {
  it.each([
    "half of 10 RLUSD",
    "5 RLUSD twice",
    "5 RLUSD 3 times",
    "5 RLUSD tres veces",
    "half my RLUSD",
    "la mitad de 10 RLUSD",
    "el doble de 5 RLUSD",
    "ten RLUSD",
    "one hundred RLUSD",
    "cien RLUSD",
    "all my RLUSD",
    "todo mi RLUSD",
  ])("%s", (text) => {
    const question = `a payment of ${text} from ${A} to ${B}`;
    expect(assign(READINESS, question)).toEqual({ ...PARTIES, asset: RLUSD });
    expect(unread(READINESS, question)).toEqual(["amount"]);
  });

  it.each([
    "one payment of 5 RLUSD",
    "double check: 5 RLUSD",
    "all is ready for 5 RLUSD",
    "todo listo: 5 RLUSD",
  ])("but `%s` is read, with nothing left out", (text) => {
    const question = `${text} from ${A} to ${B}`;
    expect(assign(READINESS, question)).toMatchObject({ amount: "5" });
    expect(unused(READINESS, question)).toEqual([]);
  });
});

describe("An asset that is not known is asked for, never XRP by default", () => {
  it.each(["10 USD", "10 EUR", "10 BTC", "10 usd", "10 euros", "10 dólares", "10 de USD"])(
    "as in `%s`",
    (text) => {
      const question = `a payment of ${text} from ${A} to ${B}`;
      expect(assign(READINESS, question)).toEqual({ ...PARTIES, amount: "10" });
      expect(unread(READINESS, question)).toEqual(["asset"]);
    },
  );

  it("and the asset that pays for it does not take its place", () => {
    const question = `a payment of 10 USD from ${A} to ${B} with XRP`;
    expect(assign(PAYMENT, question)).toEqual({ ...PARTIES, amount: "10" });
  });

  it("a question with no asset leaves the choice to the API, as before", () => {
    expect(unread(READINESS, `is a payment from ${A} to ${B} ready`)).toEqual([]);
  });
});

describe("The delivered asset and the spent one keep their places", () => {
  it.each([
    "10 RLUSD paying with XRP",
    "with XRP of 10 RLUSD",
    "spending XRP to deliver 10 RLUSD",
    "con XRP de 10 RLUSD",
    "10 RLUSD usando mi XRP",
  ])("in `%s`", (text) => {
    expect(assign(PAYMENT, `${text} from ${A} to ${B}`)).toEqual({
      ...PARTIES,
      amount: "10",
      asset: RLUSD,
      sourceAsset: "XRP",
    });
  });

  it.each(["spending at most 20 XRP to deliver 10 RLUSD", "10 RLUSD gastando como máximo 20 XRP"])(
    "with the most to spend in `%s`",
    (text) => {
      expect(assign("xrpl.paths", `${text} from ${A} to ${B}`)).toEqual({
        ...PARTIES,
        amount: "10",
        asset: RLUSD,
        sendMax: "20",
        sendMaxAsset: "XRP",
      });
    },
  );

  it("a margin is a percentage, never a loose number", () => {
    const text = `10 RLUSD with XRP from ${A} to ${B}`;
    expect(assign(PAYMENT, `${text} tolerance 1.5%`).sendMaxTolerancePct).toBe("1.5");
    expect(assign(PAYMENT, `${text} con un margen de 2`).sendMaxTolerancePct).toBe("2");
    expect(assign(PAYMENT, `${text} 3 percent`).sendMaxTolerancePct).toBe("3");
    expect(assign(PAYMENT, `${text} 4`).sendMaxTolerancePct).toBeUndefined();
  });
});

describe("The x402 amount is in base units, so an amount in tokens is asked for", () => {
  const x402 = "xrpl.x402_preflight";
  const solana = "solana.x402_preflight";

  it.each(["5 XRP", "0.5 XRP"])("%s", (text) => {
    expect(assign(x402, `${text} from ${A} to ${B}`)).toEqual({
      payer: A,
      payTo: B,
      asset: "XRP",
    });
  });

  it.each(["5 USDC", "5000 USDC"])("%s", (text) => {
    expect(assign(solana, `${text} from ${S1} to ${S2}`)).toEqual({
      payer: S1,
      payTo: S2,
      asset: USDC,
    });
  });

  it.each(["5000 drops", "5000 drops of XRP"])("`%s` is read", (text) => {
    expect(assign(x402, `${text} from ${A} to ${B}`)).toMatchObject({ amount: "5000" });
  });

  it.each([
    "5000 base units of USDC",
    "5000 USDC base units",
    "5000 unidades base de USDC",
    "5000 unidades de USDC",
  ])("`%s` is read", (text) => {
    expect(assign(solana, `${text} from ${S1} to ${S2}`)).toMatchObject({
      amount: "5000",
      asset: USDC,
    });
  });

  it("drops are the amount among other numbers", () => {
    expect(assign(x402, `3 payments of 5000 drops from ${A} to ${B}`)).toMatchObject({
      amount: "5000",
    });
  });

  it("an issued XRPL asset is in token units", () => {
    expect(assign(x402, `0.5 RLUSD from ${A} to ${B}`)).toMatchObject({ amount: "0.5" });
  });
});

describe("A trade keeps its side and its base asset", () => {
  const sell = { base: "XRP", quote: RLUSD, amount: "100", side: "sell" };
  const buy = { base: "XRP", quote: RLUSD, amount: "100", side: "buy" };

  it.each([
    "selling 100 XRP for RLUSD",
    "swap 100 XRP to RLUSD",
    "buy RLUSD with 100 XRP",
    "vender 100 XRP por RLUSD",
    "cambiar 100 XRP a RLUSD",
    "comprar RLUSD con 100 XRP",
    "how much RLUSD would I get for 100 XRP",
    "cuánto RLUSD me dan por 100 XRP",
  ])("sells in `%s`", (text) => {
    expect(assign("xrpl.slippage", text)).toEqual(sell);
  });

  it.each([
    "buying 100 XRP with RLUSD",
    "sell RLUSD for 100 XRP",
    "comprar 100 XRP con RLUSD",
    "vender RLUSD por 100 XRP",
  ])("buys in `%s`", (text) => {
    expect(assign("xrpl.slippage", text)).toEqual(buy);
  });

  it("takes the traded asset as the base when there is no amount", () => {
    expect(assign("xrpl.slippage", "sell XRP for RLUSD")).toEqual({
      base: "XRP",
      quote: RLUSD,
      side: "sell",
    });
  });

  it("takes an asset named twice once", () => {
    expect(assign("xrpl.slippage", "XRP to RLUSD slippage for 500 XRP")).toEqual({
      base: "XRP",
      quote: RLUSD,
      amount: "500",
    });
  });

  it.each([
    "100 XRP/RLUSD side: sell",
    "100 XRP/RLUSD side=sell",
    "100 XRP sold for RLUSD",
    "vender por RLUSD 100 XRP",
    "side sell 100 XRP/RLUSD",
  ])("sells in `%s`", (text) => {
    expect(assign("xrpl.slippage", text)).toEqual(sell);
  });

  it.each(["100 XRP/RLUSD side: buy", "100 XRP bought with RLUSD"])("buys in `%s`", (text) => {
    expect(assign("xrpl.slippage", text)).toEqual(buy);
  });

  it("says no side when the question says none", () => {
    expect(assign("xrpl.slippage", "100 XRP/RLUSD")).toEqual({
      base: "XRP",
      quote: RLUSD,
      amount: "100",
    });
  });

  it("answers a sale with the slippage type, as the DEX quote only buys", () => {
    expect(resolved("DEX quote for selling 100 XRP for RLUSD")).toEqual({
      id: "xrpl.slippage",
      ...sell,
    });
    expect(resolved("DEX quote to buy RLUSD with 100 XRP")).toEqual({
      id: "xrpl.slippage",
      ...sell,
    });
    const { side: _side, ...bought } = buy;
    expect(resolved("DEX quote for buying 100 XRP with RLUSD")).toEqual({
      id: "xrpl.dex_quote",
      ...bought,
    });
  });

  it("gives no buy quote for a sale when the slippage type is not considered", () => {
    expect(resolved("DEX quote for selling 100 XRP for RLUSD", [typeOf("xrpl.dex_quote")])).toBe(
      "none",
    );
  });

  it("takes the most slippage from a percentage", () => {
    expect(assign("xrpl.dex_quote", "buy 100 XRP with RLUSD max slippage 1%")).toMatchObject({
      amount: "100",
      maxSlippagePct: "1",
    });
  });
});

describe("The window of a question is read when the type takes it", () => {
  it.each([
    { text: "last 24h", window: "24h" },
    { text: "last 24 hours", window: "24h" },
    { text: "last 7 days", window: "7d" },
    { text: "last week", window: "7d" },
    { text: "últimos 7 días", window: "7d" },
    { text: "última semana", window: "7d" },
    { text: "last hour", window: "1h" },
  ])("$text", ({ text, window }) => {
    expect(assign("xrpl.health_history", `XRPL health history of the ${text}`)).toEqual({ window });
    expect(unused("xrpl.health_history", `XRPL health history of the ${text}`)).toEqual([]);
  });

  it.each(["last 3 days", "last 30 days", "last year"])("`%s` is named as not used", (text) => {
    expect(assign("xrpl.health_history", `health history of the ${text}`)).toEqual({});
    expect(unused("xrpl.health_history", `health history of the ${text}`)).toEqual([
      text.replace("last ", ""),
    ]);
  });
});

describe("A period that no window holds is named as not used", () => {
  it.each(["this month", "this week", "este mes", "yesterday", "ayer"])("%s", (text) => {
    expect(assign("xrpl.health_history", `health history ${text}`)).toEqual({});
    expect(unused("xrpl.health_history", `health history ${text}`)).toEqual([text]);
  });
});

describe("What the plan leaves out is named", () => {
  it("a second address", () => {
    expect(unused("xrpl.account_summary", `summary of ${A} and ${B}`)).toEqual([B]);
  });

  it("once each", () => {
    expect(unused("xrpl.account_summary", `summary of ${A}, ${B} and ${B}`)).toEqual([B]);
  });

  it.each(["on testnet", "en devnet", "on the XRPL Testnet?"])("a test network: %s", (text) => {
    expect(namesTestNetwork(`fee ${text}`)).toBe(true);
  });

  it("no test network", () => {
    expect(namesTestNetwork("fee on mainnet")).toBe(false);
  });
});
