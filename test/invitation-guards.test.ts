import { describe, expect, it } from "vite-plus/test";
import { isKitRefusal } from "../src/invitation.ts";

describe("Kit refusals told by their details", () => {
  it.each([
    { name: "a quote object", details: { quote: { amount: "1" } }, refusal: true },
    { name: "a reasons list", details: { reasons: [] }, refusal: true },
    { name: "a null quote", details: { quote: null }, refusal: false },
    { name: "a quote that is text", details: { quote: "1" }, refusal: false },
    { name: "reasons that are not a list", details: { reasons: "none" }, refusal: false },
    { name: "no details", details: undefined, refusal: false },
  ])("$name: $refusal", ({ details, refusal }) => {
    expect(isKitRefusal({ code: "payment-not-ready", details })).toBe(refusal);
  });
});
