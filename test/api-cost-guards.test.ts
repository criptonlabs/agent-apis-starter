import type { ApiCall } from "@criptonlabs/agent-apis-xrpl/ai-sdk";
import { describe, expect, it } from "vite-plus/test";
import { balanceAfter, costBlock } from "../src/api-cost.ts";

type Units = Readonly<Record<string, string>>;

// Every amount in this file is made up.
const PATH = "/v1/pro/xrpl/fee";

function creditCall(remaining: Units): ApiCall {
  return { path: PATH, ok: true, cost: { kind: "credits", remaining } };
}

describe("Balances that are not whole decimals", () => {
  it.each([
    { name: "text after the fraction", left: "4.5x" },
    { name: "text after the digits", left: "4x" },
    { name: "a second dot", left: "4.5.1" },
    { name: "an empty text", left: "" },
  ])("leaves the credits spent not known for $name", ({ left }) => {
    const calls = [creditCall({ EUR: left })];

    expect(costBlock(calls, { EUR: "5" })).toBe(
      [
        "API requests:",
        `- ${PATH}: prepaid credits`,
        `Prepaid credits spent: not known. Left: EUR ${left}.`,
      ].join("\n"),
    );
    expect(balanceAfter(calls, { EUR: "5" })).toEqual({ EUR: left });
  });
});

describe("The lowest balance", () => {
  it("keeps a decimal balance over a later one that is not a decimal", () => {
    const calls = [creditCall({ EUR: "3" }), creditCall({ EUR: "plenty" })];

    expect(costBlock(calls, undefined).split("\n").at(-1)).toBe(
      "Prepaid credits spent: not known. Left: EUR 3.",
    );
    expect(balanceAfter(calls, undefined)).toEqual({ EUR: "3" });
  });
});
