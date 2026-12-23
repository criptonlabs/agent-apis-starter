import { describe, expect, it } from "vite-plus/test";
import { Wallet } from "xrpl";
import { SOLANA_TYPES } from "../src/catalog/solana.ts";
import type { QuestionInputs } from "../src/catalog/types.ts";
import { XRPL_TYPES } from "../src/catalog/xrpl.ts";
import { NETWORKS } from "../src/networks/index.ts";
import { assignInputs, contradictsMarks, findValues } from "../src/resolve/inputs.ts";
import { resolveByRules } from "../src/resolve/rules.ts";
import { randomBase58 } from "./helpers/base58.ts";

const CATALOG = [...XRPL_TYPES, ...SOLANA_TYPES];

// Throwaway values, generated in memory.
const A = Wallet.generate().classicAddress;
const B = Wallet.generate().classicAddress;
const C = Wallet.generate().classicAddress;
const S1 = randomBase58(32);
const S2 = randomBase58(32);
const S3 = randomBase58(32);
const S4 = randomBase58(32);
const HASH = "AB12".repeat(16);

function assign(id: string, question: string): QuestionInputs {
  const type = CATALOG.find((entry) => entry.id === id);
  if (type === undefined) throw new Error(`No type ${id}`);
  return assignInputs(type, findValues(question, NETWORKS));
}

/** The type, the two parties and the missing inputs that the rules give a question. */
function parties(question: string) {
  const result = resolveByRules(question, CATALOG, NETWORKS);
  if (result.kind !== "one") return result.kind;
  const { source, destination } = result.inputs;
  return { id: result.type.id, source, destination, missing: result.missing };
}

const PHRASES = [
  { from: "from wallet", to: "to wallet" },
  { from: "from the wallet", to: "to the wallet" },
  { from: "from my account", to: "to the address" },
  { from: "from my wallet address", to: "to the address of the wallet" },
  { from: "From My Wallet:", to: "To Wallet:" },
  { from: "sent by", to: "to account" },
  { from: "paid by the wallet", to: "to" },
  { from: "desde la cartera", to: "a la cartera" },
  { from: "desde mi cuenta", to: "hacia la cuenta" },
  { from: "desde el monedero", to: "al monedero" },
  { from: "desde mi billetera", to: "para la billetera" },
  { from: "desde la dirección", to: "a la direccion" },
  { from: "de la cartera", to: "a la dirección de la cartera" },
  { from: "del monedero", to: "al" },
  { from: "enviado por", to: "a la cuenta" },
  { from: "pagada por mi cartera", to: "a" },
];

describe("A phrase before an address tells who pays and who is paid", () => {
  describe.each(PHRASES)("$from … $to", ({ from, to }) => {
    it.each([
      "xrpl.payment_readiness",
      "xrpl.prepare_payment",
      "xrpl.paths",
      "xrpl.payment_verify",
    ])("in both orders for %s", (id) => {
      const expected = { source: A, destination: B };
      expect(assign(id, `${from} ${A} ${to} ${B}`)).toEqual(expected);
      expect(assign(id, `${to} ${B} ${from} ${A}`)).toEqual(expected);
    });

    it.each(["solana.transfer_readiness", "solana.prepare_transfer"])(
      "in both orders for %s",
      (id) => {
        const expected = { source: S1, destination: S2 };
        expect(assign(id, `${from} ${S1} ${to} ${S2}`)).toEqual(expected);
        expect(assign(id, `${to} ${S2} ${from} ${S1}`)).toEqual(expected);
      },
    );

    it("in both orders for the Solana payment check and the x402 preflights", () => {
      for (const text of [`${from} ${S1} ${to} ${S2}`, `${to} ${S2} ${from} ${S1}`]) {
        expect(assign("solana.payment_verify", text)).toEqual({ source: S1, recipient: S2 });
        expect(assign("solana.x402_preflight", text)).toEqual({ payer: S1, payTo: S2 });
      }
      expect(assign("xrpl.x402_preflight", `${to} ${B} ${from} ${A}`)).toEqual({
        payer: A,
        payTo: B,
      });
    });

    it("so a model's answer that swaps them is refused", () => {
      const question = `${to} ${B} ${from} ${A}`;
      expect(contradictsMarks({ source: B }, question, NETWORKS)).toBe(true);
      expect(contradictsMarks({ destination: A }, question, NETWORKS)).toBe(true);
      expect(contradictsMarks({ source: A, destination: B }, question, NETWORKS)).toBe(false);
    });
  });

  it.each([
    `is a payment of 5 XRP to wallet ${B} from wallet ${A} ready`,
    `¿está listo un pago de 5 XRP a la cartera ${B} desde la cartera ${A}?`,
  ])("in the whole question %#", (question) => {
    expect(parties(question)).toEqual({
      id: "xrpl.payment_readiness",
      source: A,
      destination: B,
      missing: [],
    });
  });

  it("across a network phrase", () => {
    expect(assign("xrpl.paths", `a la cartera de XRPL ${B} desde la cartera XRPL ${A}`)).toEqual({
      source: A,
      destination: B,
    });
  });
});

describe("A payer is never taken as who is paid", () => {
  it.each([
    `verify payment ${HASH} of 10 XRP sent by ${A}`,
    `verify payment ${HASH} of 10 XRP from ${A}`,
    `verifica el pago ${HASH} de 10 XRP enviado por ${A}`,
  ])("and the destination is asked for in question %#", (question) => {
    expect(parties(question)).toEqual({
      id: "xrpl.payment_verify",
      source: A,
      destination: undefined,
      missing: ["destination"],
    });
  });

  it("nor who is paid as a payer", () => {
    expect(assign("xrpl.payment_readiness", `to ${B}`)).toEqual({ destination: B });
  });
});

describe("A party of a transfer is never taken as the mint", () => {
  it("when no mint is named", () => {
    expect(assign("solana.payment_verify", `from ${S1} to ${S2}`)).toEqual({
      source: S1,
      recipient: S2,
    });
  });

  it("when the mint comes after the parties", () => {
    expect(assign("solana.payment_verify", `from ${S1} to ${S2} mint ${S3}`)).toEqual({
      source: S1,
      recipient: S2,
      mint: S3,
    });
  });
});

describe("Unclear parties are asked for, not guessed", () => {
  it.each([
    `is a payment of 5 XRP to merchant ${B} from my friend ${A} ready`,
    `¿está listo un pago de 5 XRP a mi amiga ${B} desde el comercio ${A}?`,
    `¿está listo un pago de 5 XRP al dueño de la cartera ${B} desde la cartera ${A}?`,
    `is a payment of 5 XRP to ${B} to ${A} ready`,
  ])("in question %#", (question) => {
    expect(parties(question)).toEqual({
      id: "xrpl.payment_readiness",
      source: undefined,
      destination: undefined,
      missing: ["source", "destination"],
    });
  });

  it("and none of them is taken as the mint", () => {
    expect(
      assign("solana.transfer_readiness", `5 of ${S3} from friend ${S1} to shop ${S2}`),
    ).toEqual({ amount: "5" });
  });

  it.each([
    `Can ${A} pay 10 RLUSD to ${B}?`,
    `¿Puede ${A} pagar 10 RLUSD a la cartera ${B}?`,
    `is a payment of 10 RLUSD to merchant ${B} from ${A} ready`,
    `is a payment of 10 RLUSD to ${B} from my friend ${A} ready`,
  ])("but question %# is read without asking", (question) => {
    expect(parties(question)).toMatchObject({ source: A, destination: B, missing: [] });
  });

  it.each([`to ${B} signed by ${A}`, `a ${B} firmado por ${A}`, `el monto de ${A} a ${B}`])(
    "a word that alone says nothing gives no mark in %#",
    (question) => {
      const marks = findValues(question, NETWORKS).map(({ text, marker }) => [text, marker]);
      expect(marks).toContainEqual([A, undefined]);
      expect(marks).toContainEqual([B, "destination"]);
    },
  );

  it("one marked address settles the others", () => {
    expect(
      assign("solana.transfer_readiness", `5 to ${S2} with mint ${S3} from friend ${S1}`),
    ).toMatchObject({ destination: S2 });
  });

  it("one address named twice is one party", () => {
    expect(
      assign("xrpl.payment_readiness", `from wallet ${A} to ${B}, so from ${A} to wallet ${B}`),
    ).toEqual({ source: A, destination: B });
  });

  it("and a type without a payer and a payee keeps the question order", () => {
    expect(assign("xrpl.account_lines", `from friend ${A} with issuer ${B}`)).toEqual({
      address: A,
      peer: B,
    });
    expect(assign("xrpl.account_summary", `de la cartera ${A}`)).toEqual({ address: A });
  });
});

describe("The verbs of a payment tell who pays and who is paid", () => {
  it.each([
    `${A} pays ${B}`,
    `${A} paid ${B}`,
    `${A} sent ${B}`,
    `${A} has sent ${B}`,
    `can ${A} pay ${B}`,
    `is ${A} ready to pay ${B}`,
    `${A} will send wallet ${B}`,
    `${B} receives, ${A} pays`,
    `${B} gets it from ${A}`,
    `${B} is paid by ${A}`,
    `${B} was paid 5 XRP by ${A}`,
    `${B} paid by ${A}`,
    `received by ${B}, sent by ${A}`,
    `${A} paga ${B}`,
    `${A} paga a ${B}`,
    `¿puede ${A} pagar a ${B}?`,
    `${A} va a enviar a ${B}`,
    `${B} recibe, ${A} paga`,
    `${B} fue pagado por ${A}`,
    `recibido por ${B}, enviado por ${A}`,
  ])("in question %#, for every payment type", (question) => {
    const expected = { source: A, destination: B };
    for (const id of ["xrpl.payment_readiness", "xrpl.prepare_payment", "xrpl.payment_verify"])
      expect(assign(id, question)).toMatchObject(expected);
    expect(assign("xrpl.x402_preflight", question)).toMatchObject({ payer: A, payTo: B });
  });
});

describe("A verb gives its part to an address that is alone", () => {
  it.each([
    `pay ${B}`,
    `paga ${B}`,
    `${B} receives`,
    `will ${B} receive`,
    `${B} will receive`,
    `${B} ha recibido, recibido por ${B}`,
    `received by ${B}`,
    `${B} was paid`,
  ])("who is paid, in question %#", (question) => {
    expect(assign("xrpl.payment_readiness", question)).toEqual({ destination: B });
  });

  it.each([`${A} pays`, `${A} will pay`, `sent by ${A}`])(
    "who pays, in question %#",
    (question) => {
      expect(assign("xrpl.x402_preflight", question)).toEqual({ payer: A });
    },
  );
});

describe("The name of a field tells who pays and who is paid", () => {
  it.each([
    { payer: "payer", payTo: "payTo" },
    { payer: "payer:", payTo: "payTo:" },
    { payer: "payer is", payTo: "recipient is" },
    { payer: "source", payTo: "destination" },
    { payer: "sender", payTo: "receiver" },
    { payer: "pagador", payTo: "destinatario" },
    { payer: "origen", payTo: "destino" },
    { payer: "ordenante", payTo: "beneficiario" },
  ])("$payer … $payTo", ({ payer, payTo }) => {
    const expected = { payer: A, payTo: B };
    expect(assign("xrpl.x402_preflight", `${payer} ${A} ${payTo} ${B}`)).toEqual(expected);
    expect(assign("xrpl.x402_preflight", `${payTo} ${B} ${payer} ${A}`)).toEqual(expected);
  });

  it("also glued to its value", () => {
    expect(
      assign("xrpl.x402_preflight", `payTo=${B} payer=${A} amount:5 asset=RLUSD`),
    ).toMatchObject({ payer: A, payTo: B, amount: "5" });
  });

  it("a mint, a reference and an issuer go to their own inputs", () => {
    expect(
      assign("solana.payment_verify", `reference ${S4} from ${S1} mint ${S3} to ${S2}`),
    ).toEqual({ source: S1, recipient: S2, mint: S3, reference: S4 });
    expect(assign("xrpl.x402_preflight", `issuer ${C} from ${A} to ${B}`)).toEqual({
      issuer: C,
      payer: A,
      payTo: B,
    });
  });
});

describe("Two addresses are never shared out by their order", () => {
  it.each([
    "xrpl.payment_readiness",
    "xrpl.prepare_payment",
    "xrpl.paths",
    "xrpl.payment_verify",
    "xrpl.x402_preflight",
  ])("%s", (id) => {
    expect(assign(id, `${A} ${B}`)).toEqual({});
    expect(assign(id, `between ${A} and ${B}`)).toEqual({});
  });

  it("a marked one is kept, and the two that are left are asked for", () => {
    expect(assign("solana.transfer_readiness", `${S3} from friend ${S1} to ${S2}`)).toEqual({
      destination: S2,
    });
  });

  it("the one that is left takes the part that is left", () => {
    expect(assign("xrpl.payment_readiness", `to merchant ${B} from ${A}`)).toEqual({
      source: A,
      destination: B,
    });
  });

  it("a second account is no filter of the trust lines", () => {
    expect(assign("xrpl.account_lines", `trust lines of ${A} and ${B}`)).toEqual({ address: A });
    expect(assign("xrpl.account_lines", `líneas de ${A} y ${B}`)).toEqual({ address: A });
    expect(assign("xrpl.account_lines", `trust lines of ${A} with ${B}`)).toEqual({
      address: A,
      peer: B,
    });
  });
});
