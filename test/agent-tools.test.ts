import { createCriptonXrplTools } from "@criptonlabs/agent-apis-xrpl/ai-sdk";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";
import { toolErrorCode, traceLine } from "../src/agent-tools.ts";

const realFetch = globalThis.fetch;
let savedEnv: NodeJS.ProcessEnv;

/** Replaces the environment with the given variables and no CRIPTON_* value from the shell. */
function useEnv(vars: Record<string, string>): void {
  for (const name of Object.keys(process.env)) {
    if (name.startsWith("CRIPTON_")) delete process.env[name];
  }
  Object.assign(process.env, vars);
}

/** Records every request and answers none of them; the returned list stays empty when nothing is sent. */
function recordRequests(): string[] {
  const requests: string[] = [];
  globalThis.fetch = async (input: string | URL | Request): Promise<Response> => {
    requests.push(input instanceof Request ? input.url : String(input));
    throw new Error("No request is expected");
  };
  return requests;
}

beforeEach(() => {
  savedEnv = { ...process.env };
});

afterEach(() => {
  process.env = savedEnv;
  globalThis.fetch = realFetch;
});

// The assets of the payments, as receipts give them, and their currency names.
const RLUSD = "524C555344000000000000000000000000000000";
const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const SOLANA_NETWORK = "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp";
const CURRENCIES = [{ asset: RLUSD, name: "RLUSD" }];
const SOLANA_CURRENCIES = [
  { asset: USDC_MINT, name: "USDC" },
  { asset: "4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU", name: "USDC" },
  { asset: "HzwqbKZw8HxMN6bF2yFZNrht3c2iXXzpKcFu7uBEDKtr", name: "EURC" },
];

describe("Agent tools", () => {
  it("Renders one trace line with the tool name, then ok or the error code", () => {
    const success = traceLine("xrpl_fee", { ok: true });
    const failure = traceLine("xrpl_account_summary", { ok: false, code: "rate-limited" });

    expect(success).toMatch(/xrpl_fee.*\bok\b/);
    expect(success).not.toMatch(/[\r\n]/);
    expect(failure).toMatch(/xrpl_account_summary.*rate-limited/);
    expect(failure).not.toMatch(/[\r\n]/);
  });

  it("Renders the payment of a paid call in its trace line", () => {
    const paid = { amount: "0.06", asset: "RLUSD", network: "xrpl:0" };

    expect(traceLine("xrpl_fee", { ok: true, paid })).toBe(
      "xrpl_fee: ok (paid 0.06 RLUSD on xrpl:0)",
    );
  });

  it.each(CURRENCIES)("Renders the payment in $name in its trace line", ({ asset, name }) => {
    const paid = { amount: "0.06", asset, network: "xrpl:0" };

    expect(traceLine("xrpl_fee", { ok: true, paid })).toBe(
      `xrpl_fee: ok (paid 0.06 ${name} on xrpl:0)`,
    );
  });

  it.each(SOLANA_CURRENCIES)(
    "Renders the payment in $name of a Solana tool in its trace line",
    ({ asset, name }) => {
      const paid = { amount: "0.06", asset, network: SOLANA_NETWORK };

      expect(traceLine("solana_token", { ok: true, paid })).toBe(
        `solana_token: ok (paid 0.06 ${name} on ${SOLANA_NETWORK})`,
      );
    },
  );

  it("Keeps the raw asset of a payment that belongs to the other network", () => {
    const usdc = { amount: "0.06", asset: USDC_MINT, network: "xrpl:0" };
    const rlusd = { amount: "0.06", asset: RLUSD, network: SOLANA_NETWORK };

    expect(traceLine("xrpl_fee", { ok: true, paid: usdc })).toBe(
      `xrpl_fee: ok (paid 0.06 ${USDC_MINT} on xrpl:0)`,
    );
    expect(traceLine("solana_token", { ok: true, paid: rlusd })).toBe(
      `solana_token: ok (paid 0.06 ${RLUSD} on ${SOLANA_NETWORK})`,
    );
  });
});

describe("Tool error code", () => {
  const kitError = Object.assign(new Error("Too many requests"), {
    code: "rate-limited",
    toJSON: () => ({ code: "rate-limited", message: "Too many requests" }),
  });

  it("Reads the code of an error thrown by a kit tool", async () => {
    useEnv({});
    recordRequests();
    const summary = createCriptonXrplTools()["xrpl_account_summary"];
    const error = await summary?.execute({ address: "not-an-address" }).catch((e: unknown) => e);

    expect(toolErrorCode(error)).toBe("invalid-input");
  });

  it.each([
    { name: "a JSON code", error: { json: { code: "rate-limited" } }, code: "rate-limited" },
    { name: "a kit error", error: kitError, code: "rate-limited" },
    { name: "any other error", error: new TypeError("fetch failed"), code: "TypeError" },
    { name: "any other text", error: "Failed with AI_NoSuchToolError", code: "error" },
    { name: "a JSON code that is not a string", error: { json: { code: 429 } }, code: "error" },
    { name: "an object with only a code", error: { code: "rate-limited" }, code: "error" },
    { name: "no value", error: undefined, code: "error" },
  ])("Gives $code for $name", ({ error, code }) => {
    expect(toolErrorCode(error)).toBe(code);
  });
});
