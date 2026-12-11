import { Wallet } from "xrpl";
import { describe, expect, it } from "vite-plus/test";
import { optional } from "../src/catalog/types.ts";
import { NETWORKS } from "../src/networks/index.ts";
import { checkedInput, findValues, withIssuer } from "../src/resolve/inputs.ts";
import { typeOf } from "./helpers/agent-run.ts";
import { accepted } from "./helpers/checked.ts";

// Throwaway addresses generated in memory.
const SOURCE = Wallet.generate().classicAddress;
const DESTINATION = Wallet.generate().classicAddress;

const markers = (question: string) =>
  findValues(question, NETWORKS).map(({ text, marker }) => ({ text, marker }));

describe("Marks of a question", () => {
  it("strips a trailing colon from a value", () => {
    expect(markers(`summary of ${SOURCE}:`)).toEqual([{ text: SOURCE, marker: undefined }]);
  });

  it("keeps the marker word across a token of marks alone", () => {
    expect(markers(`pay from ! ${SOURCE} to ¿ ${DESTINATION}`)).toEqual([
      { text: SOURCE, marker: "source" },
      { text: DESTINATION, marker: "destination" },
    ]);
  });
});

describe("Word inputs", () => {
  it.each(["xyz", "next-page-x", "24h"])("accepts %j", (value) => {
    expect(checkedInput(optional("marker", "word", "A marker"), value, NETWORKS)).toEqual(
      accepted(value),
    );
  });
});

describe("The issuer of a currency name", () => {
  it("adds no issuer member when no name gives one", () => {
    const type = typeOf("xrpl.x402_preflight");
    const inputs = { asset: "USD", amount: "1" };

    expect(withIssuer(type, inputs, inputs, NETWORKS)).toStrictEqual({ asset: "USD", amount: "1" });
  });
});
