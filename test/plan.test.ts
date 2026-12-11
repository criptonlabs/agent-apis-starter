import { Wallet } from "xrpl";
import { describe, expect, it } from "vite-plus/test";
import { planLines, planView, unknownCost } from "../src/engine/plan.ts";
import type { RouteCost } from "../src/engine/plan.ts";
import { planOf, typeOf, UNKNOWN_COST } from "./helpers/agent-run.ts";

// Throwaway addresses generated in memory.
const SOURCE = Wallet.generate().classicAddress;
const DESTINATION = Wallet.generate().classicAddress;

describe("Plan lines", () => {
  it("Plan precedes the requests: the title, one line per route, then how to repeat it", async () => {
    expect(await planLines(typeOf("xrpl.fee"), {}, "rules", unknownCost)).toEqual([
      "Plan: xrpl.fee (XRPL fee tiers and congestion)",
      "- /v1/xrpl/fee cost not known",
      "Network: xrpl",
      "Chosen by: rules",
      "Inputs: none",
      "Repeat: pnpm agent --type xrpl.fee",
    ]);
  });

  it("lists every route of the plan in order, and the inputs in the type's order", async () => {
    const inputs = { amount: "25", asset: "XRP", destination: DESTINATION, source: SOURCE };
    const lines = await planLines(typeOf("xrpl.prepare_payment"), inputs, "model", unknownCost);

    expect(lines).toEqual([
      "Plan: xrpl.prepare_payment (Unsigned XRPL payment, prepared)",
      "- /v1/xrpl/payment-readiness cost not known",
      "- /v1/xrpl/paths cost not known",
      "- /v1/xrpl/fee cost not known",
      "Network: xrpl",
      "Chosen by: model",
      `Inputs: source=${SOURCE}, destination=${DESTINATION}, asset=XRP, amount=25`,
      `Repeat: pnpm agent --type xrpl.prepare_payment --input source=${SOURCE} --input destination=${DESTINATION} --input asset=XRP --input amount=25`,
    ]);
    expect(lines).toEqual(planOf("xrpl.prepare_payment", "model", inputs, UNKNOWN_COST));
  });

  it.each(["you", "--type"] as const)("says that it was chosen by %s", async (chosenBy) => {
    const lines = await planLines(typeOf("solana.latest_slot"), {}, chosenBy, unknownCost);

    expect(lines).toContain(`Chosen by: ${chosenBy}`);
    expect(lines).toContain("Network: solana");
  });

  it("asks the cost port for each route of the plan's network", async () => {
    const asked: string[] = [];
    const cost: RouteCost = async (network, route) => {
      asked.push(`${network} ${route}`);
      return `cost of ${route}`;
    };
    const lines = await planLines(typeOf("xrpl.prepare_payment"), {}, "rules", cost);

    expect(asked).toEqual([
      "xrpl /v1/xrpl/payment-readiness",
      "xrpl /v1/xrpl/paths",
      "xrpl /v1/xrpl/fee",
    ]);
    expect(lines.slice(1, 4)).toEqual([
      "- /v1/xrpl/payment-readiness cost of /v1/xrpl/payment-readiness",
      "- /v1/xrpl/paths cost of /v1/xrpl/paths",
      "- /v1/xrpl/fee cost of /v1/xrpl/fee",
    ]);
  });

  it("knows no cost before the price index is read", async () => {
    expect(await unknownCost("solana", "/v1/solana/health")).toBe("cost not known");
  });

  it("holds no line break in any line", async () => {
    const lines = await planLines(
      typeOf("xrpl.account_lines"),
      { address: SOURCE },
      "rules",
      unknownCost,
    );

    expect(lines.filter((line) => line.includes("\n"))).toEqual([]);
  });

  it.each([
    { name: "a space", value: "a b", quoted: String.raw`'a b'` },
    { name: "a semicolon", value: "a;b", quoted: String.raw`'a;b'` },
    { name: "an ampersand", value: "a&b", quoted: String.raw`'a&b'` },
    { name: "a single quote", value: "it's", quoted: String.raw`'it'\''s'` },
    { name: "a single quote and a space", value: "it's a b", quoted: String.raw`'it'\''s a b'` },
    { name: "two single quotes in a row", value: "''", quoted: String.raw`''\'''\'''` },
    { name: "a dollar sign", value: "$HOME", quoted: String.raw`'$HOME'` },
    { name: "a pipe", value: "a|b", quoted: String.raw`'a|b'` },
    { name: "a double quote", value: 'a"b', quoted: `'a"b'` },
    { name: "a backslash", value: String.raw`a\b`, quoted: String.raw`'a\b'` },
    { name: "an asterisk", value: "a*b", quoted: String.raw`'a*b'` },
    { name: "parentheses", value: "(a)", quoted: String.raw`'(a)'` },
    { name: "a hash", value: "#a", quoted: String.raw`'#a'` },
  ])("Repeat line quotes a value for the shell: $name", async ({ value, quoted }) => {
    const lines = await planLines(
      typeOf("xrpl.account_lines"),
      { address: SOURCE, marker: value },
      "rules",
      unknownCost,
    );

    expect(lines.at(-1)).toBe(
      `Repeat: pnpm agent --type xrpl.account_lines --input address=${SOURCE} --input marker=${quoted}`,
    );
  });

  it.each(["a=b", "x/y.z:1,2@3%4+5-6_7", "ABC", "0.5", "a,b"])(
    "Repeat line keeps the plain value %j as it is",
    async (value) => {
      const lines = await planLines(
        typeOf("xrpl.account_lines"),
        { address: SOURCE, marker: value },
        "rules",
        unknownCost,
      );

      expect(lines.at(-1)).toBe(
        `Repeat: pnpm agent --type xrpl.account_lines --input address=${SOURCE} --input marker=${value}`,
      );
    },
  );

  it("Repeat line quotes only its own flags: the Inputs line keeps the value as it is", async () => {
    const lines = await planLines(
      typeOf("xrpl.account_lines"),
      { address: SOURCE, marker: "a b" },
      "rules",
      unknownCost,
    );

    expect(lines).toContain(`Inputs: address=${SOURCE}, marker=a b`);
  });
});

describe("Plan view", () => {
  it("Plan view: the routes and costs in plan order, the inputs in the type's order, and the repeat text", async () => {
    const cost: RouteCost = async (network, route) => `cost of ${network} ${route}`;
    const type = typeOf("xrpl.prepare_payment");
    const inputs = { amount: "25", asset: "XRP", destination: DESTINATION, source: SOURCE };
    const view = await planView(type, inputs, "model", cost);
    const repeat = (await planLines(type, inputs, "model", cost)).at(-1) ?? "";

    expect(view).toEqual({
      id: "xrpl.prepare_payment",
      title: "Unsigned XRPL payment, prepared",
      network: "xrpl",
      chosenBy: "model",
      routes: [
        { route: "/v1/xrpl/payment-readiness", cost: "cost of xrpl /v1/xrpl/payment-readiness" },
        { route: "/v1/xrpl/paths", cost: "cost of xrpl /v1/xrpl/paths" },
        { route: "/v1/xrpl/fee", cost: "cost of xrpl /v1/xrpl/fee" },
      ],
      inputs: [
        ["source", SOURCE],
        ["destination", DESTINATION],
        ["asset", "XRP"],
        ["amount", "25"],
      ],
      repeat: repeat.slice("Repeat: ".length),
    });
    expect(repeat.startsWith("Repeat: pnpm agent --type xrpl.prepare_payment ")).toBe(true);
  });
});
