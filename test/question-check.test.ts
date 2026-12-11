import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vite-plus/test";
import { Wallet } from "xrpl";
import { NETWORKS } from "../src/networks/index.ts";
import { promptRefusal, questionRefusal } from "../src/resolve/question-check.ts";
import { fakeCreditToken } from "./helpers/agent-run.ts";
import { randomBase58 } from "./helpers/base58.ts";
import {
  fakeOpenRouterKey,
  solanaSecretKey,
  solanaSignature,
  xrplSeed,
} from "./helpers/secrets.ts";

const LONG = "Question refused: it has more than 2,000 characters.";

const secretLine = (kind: string): string =>
  `Question refused: it holds what looks like ${kind}. Never paste a secret into a question.`;

/** Every run of 8 characters of a value, so a test can tell that nothing of it was printed. */
function runsOf(value: string): string[] {
  return Array.from({ length: Math.max(value.length - 7, 0) }, (_, start) =>
    value.slice(start, start + 8),
  );
}

describe("Long question", () => {
  it("accepts 2,000 characters and refuses 2,001 with one line", () => {
    const question = "What is the xrpl fee? ".padEnd(2000, "x");

    expect(questionRefusal(question, undefined, NETWORKS)).toBeUndefined();
    expect(questionRefusal(`${question}x`, undefined, NETWORKS)).toBe(LONG);
  });

  it("counts characters, not UTF-16 units", () => {
    const emoji = "\u{1f600}";

    expect(questionRefusal(emoji.repeat(2000), undefined, NETWORKS)).toBeUndefined();
    expect(questionRefusal(emoji.repeat(2001), undefined, NETWORKS)).toBe(LONG);
  });

  it("refuses 1,000,000 characters within the default timeout", () => {
    expect(questionRefusal("a".repeat(1_000_000), undefined, NETWORKS)).toBe(LONG);
  });
});

describe("Question holding a secret", () => {
  it.each([
    {
      name: "an XRPL secp256k1 family seed",
      value: () => xrplSeed("secp256k1"),
      kind: "an XRPL family seed",
    },
    {
      name: "an XRPL ed25519 family seed",
      value: () => xrplSeed("ed25519"),
      kind: "an XRPL family seed",
    },
    {
      name: "a Solana secret key in base58",
      value: () => solanaSecretKey().base58,
      kind: "a Solana secret key",
    },
    {
      name: "a Solana secret key as a JSON array",
      value: () => solanaSecretKey().jsonArray,
      kind: "a JSON key array",
    },
    { name: "a credit token", value: fakeCreditToken, kind: "a credit token" },
  ])("refuses $name with a line that names its kind and nothing of it", ({ value, kind }) => {
    const secret = value();
    const refusal = questionRefusal(`Is this right? ${secret} thanks`, undefined, NETWORKS) ?? "";

    expect(refusal).toBe(secretLine(kind));
    expect(runsOf(secret).filter((run) => refusal.includes(run))).toEqual([]);
  });

  it("refuses the configured LLM key, and only that key", () => {
    const key = fakeOpenRouterKey();
    const question = `My key is ${key}, what is the xrpl fee?`;

    expect(questionRefusal(question, key, NETWORKS)).toBe(secretLine("the LLM key"));
    expect(questionRefusal(question.replace(key, "hidden"), key, NETWORKS)).toBeUndefined();
  });

  it("takes an empty or missing LLM key as no key", () => {
    expect(questionRefusal("What is the xrpl fee?", "", NETWORKS)).toBeUndefined();
    expect(questionRefusal("What is the xrpl fee?", undefined, NETWORKS)).toBeUndefined();
  });
});

describe("Values that are no secret", () => {
  it.each([
    { name: "a real 64-byte signature", value: solanaSignature },
    { name: "random 64 bytes in base58", value: () => randomBase58(64) },
    { name: "a Solana address", value: () => randomBase58(32) },
    { name: "an XRPL classic address", value: () => Wallet.generate().classicAddress },
    { name: "a 64-hex transaction hash", value: () => randomBytes(32).toString("hex") },
    { name: "a short JSON array", value: () => "[1, 2, 3]" },
    { name: "a word that starts with s", value: () => "sunshine" },
  ])("accepts $name", ({ value }) => {
    expect(
      questionRefusal(`Verify ${value()} for me`, fakeOpenRouterKey(), NETWORKS),
    ).toBeUndefined();
  });
});

/** Throwaway secrets with something glued before or after them; every value is made here. */
const GLUED = [
  { name: "seed=<seed>", value: () => `seed=${xrplSeed("ed25519")}`, kind: "an XRPL family seed" },
  {
    name: "token:<credit token>",
    value: () => `token:${fakeCreditToken()}`,
    kind: "a credit token",
  },
  {
    name: "CRIPTON_XRPL_PAYER_SEED=<seed>",
    value: () => ["CRIPTON_XRPL_PAYER_SEED", xrplSeed("secp256k1")].join("="),
    kind: "an XRPL family seed",
  },
  {
    name: "key=<Solana key>",
    value: () => `key=${solanaSecretKey().base58}`,
    kind: "a Solana secret key",
  },
  {
    name: "a seed in quotes",
    value: () => `"${xrplSeed("ed25519")}"`,
    kind: "an XRPL family seed",
  },
  {
    name: "a credit token in brackets",
    value: () => `[${fakeCreditToken()}]`,
    kind: "a credit token",
  },
  {
    name: "a seed in parentheses with a comma",
    value: () => `(${xrplSeed("ed25519")}),`,
    kind: "an XRPL family seed",
  },
];

describe("Secret glued to a prefix or suffix", () => {
  it.each(GLUED)("Secret glued to a prefix or suffix: $name is refused", ({ value, kind }) => {
    const question = `What is the balance for ${value()} on xrpl?`;

    expect(questionRefusal(question, undefined, NETWORKS)).toBe(secretLine(kind));
  });

  it("Secret glued to a prefix or suffix: the configured LLM key inside other text", () => {
    const key = fakeOpenRouterKey();

    expect(questionRefusal(`xrpl fee, key=${key}x`, key, NETWORKS)).toBe(secretLine("the LLM key"));
    expect(questionRefusal(`xrpl fee (prefix${key})`, key, NETWORKS)).toBe(
      secretLine("the LLM key"),
    );
  });

  it.each([
    { name: "an amount with =", question: "xrpl slippage for amount=100 XRP to USD" },
    { name: "a ratio with :", question: "xrpl orderbook XRP:USD depth" },
    { name: "a time with :", question: "solana health at 12:30 UTC" },
    {
      name: "an address with =",
      question: () => `xrpl account summary address=${Wallet.generate().classicAddress}`,
    },
    {
      name: "a transaction hash with :",
      question: () => `verify tx:${randomBytes(32).toString("hex").toUpperCase()}`,
    },
  ])("Secret glued to a prefix or suffix: $name is not refused", ({ question }) => {
    const text = typeof question === "function" ? question() : question;

    expect(questionRefusal(text, fakeOpenRouterKey(), NETWORKS)).toBeUndefined();
  });
});

/** Throwaway secrets glued with `-`, `_` or `.`, as in a file name or an identifier. */
const GLUED_BY_WORD_CHARACTERS = [
  { name: "seed-<seed>", value: () => `seed-${xrplSeed("ed25519")}`, kind: "an XRPL family seed" },
  {
    name: "seed_<seed>",
    value: () => `seed_${xrplSeed("secp256k1")}`,
    kind: "an XRPL family seed",
  },
  { name: "my.<seed>", value: () => `my.${xrplSeed("ed25519")}`, kind: "an XRPL family seed" },
  {
    name: "token-<credit token>",
    value: () => `token-${fakeCreditToken()}`,
    kind: "a credit token",
  },
  { name: "x.<credit token>", value: () => `x.${fakeCreditToken()}`, kind: "a credit token" },
  {
    name: "MY_TOKEN_<credit token>",
    value: () => `MY_TOKEN_${fakeCreditToken()}`,
    kind: "a credit token",
  },
  {
    name: "key-<Solana key>",
    value: () => `key-${solanaSecretKey().base58}`,
    kind: "a Solana secret key",
  },
  {
    name: "key_<Solana key>",
    value: () => `key_${solanaSecretKey().base58}`,
    kind: "a Solana secret key",
  },
  {
    name: "my.<Solana key>",
    value: () => `my.${solanaSecretKey().base58}`,
    kind: "a Solana secret key",
  },
];

describe("Secret glued by a word character", () => {
  it.each(GLUED_BY_WORD_CHARACTERS)(
    "Secret glued by a word character: $name is refused",
    ({ value, kind }) => {
      const question = `What is the balance for ${value()} on the network?`;

      expect(questionRefusal(question, undefined, NETWORKS)).toBe(secretLine(kind));
    },
  );

  it.each([
    "solana fee-regime now",
    "xrpl rlusd_xrp order book depth",
    "what changed in api v1.2 of xrpl.fee",
    "is rpc.mainnet-beta.solana.com healthy",
    "xrpl network_metrics for s1.ripple.com",
    "solana stablecoin_supply of USDC this week",
  ])("Secret glued by a word character: %s is not refused", (question) => {
    expect(questionRefusal(question, fakeOpenRouterKey(), NETWORKS)).toBeUndefined();
  });
});

const inputSecretLine = (name: string, kind: string): string =>
  `The value for ${name} holds what looks like ${kind}. Never paste a secret into an input.`;
const inputLongLine = (name: string): string =>
  `The value for ${name} has more than 2,000 characters.`;
const OPTION_LONG = "The option has more than 2,000 characters.";
const optionSecretLine = (kind: string): string =>
  `The option holds what looks like ${kind}. Never paste a secret into an input.`;

const PROMPT_SECRETS = [
  { name: "an XRPL family seed", value: () => xrplSeed("ed25519"), kind: "an XRPL family seed" },
  {
    name: "a Solana secret key",
    value: () => solanaSecretKey().base58,
    kind: "a Solana secret key",
  },
  { name: "a credit token", value: fakeCreditToken, kind: "a credit token" },
  { name: "a JSON key array", value: () => solanaSecretKey().jsonArray, kind: "a JSON key array" },
];

describe("Prompt refusal (D3 step 4)", () => {
  it.each(PROMPT_SECRETS)(
    "$name at an input prompt: the input's line, never the value",
    ({ value, kind }) => {
      const secret = value();
      const line = promptRefusal("address", secret, NETWORKS, undefined) ?? "";

      expect(line).toBe(inputSecretLine("address", kind));
      expect(runsOf(secret).filter((run) => line.includes(run))).toEqual([]);
    },
  );

  it.each(PROMPT_SECRETS)(
    "$name at the option prompt: the option's line, never the value",
    ({ value, kind }) => {
      const secret = value();
      const line = promptRefusal(undefined, secret, NETWORKS, undefined) ?? "";

      expect(line).toBe(optionSecretLine(kind));
      expect(runsOf(secret).filter((run) => line.includes(run))).toEqual([]);
    },
  );

  it("names the configured LLM key", () => {
    const key = fakeOpenRouterKey();

    expect(promptRefusal("marker", key, NETWORKS, key)).toBe(
      inputSecretLine("marker", "the LLM key"),
    );
    expect(promptRefusal(undefined, key, NETWORKS, key)).toBe(optionSecretLine("the LLM key"));
  });

  it("refuses more than 2,000 characters, at an input and at the option prompt", () => {
    const value = "r".repeat(2001);

    expect(promptRefusal("address", "r".repeat(2000), NETWORKS, undefined)).toBeUndefined();
    expect(promptRefusal("address", value, NETWORKS, undefined)).toBe(inputLongLine("address"));
    expect(promptRefusal(undefined, value, NETWORKS, undefined)).toBe(OPTION_LONG);
  });

  it("checks the length before the secret kinds", () => {
    const seed = xrplSeed("secp256k1");
    const value = `${seed} ${"x".repeat(2001)}`;

    expect(promptRefusal("address", value, NETWORKS, undefined)).toBe(inputLongLine("address"));
    expect(promptRefusal(undefined, value, NETWORKS, undefined)).toBe(OPTION_LONG);
  });

  it("gives nothing for a value that is neither too long nor a secret", () => {
    const address = Wallet.generate().classicAddress;

    expect(promptRefusal("address", address, NETWORKS, undefined)).toBeUndefined();
    expect(promptRefusal(undefined, "2", NETWORKS, undefined)).toBeUndefined();
    expect(
      promptRefusal("signature", solanaSignature(), NETWORKS, fakeOpenRouterKey()),
    ).toBeUndefined();
  });

  it("never holds the value, even a rejected one", () => {
    const value = `INJECTED_${"y".repeat(2001)}`;

    expect(promptRefusal("address", value, NETWORKS, undefined)).not.toContain("INJECTED_");
  });
});
