import { describe, expect, it } from "vite-plus/test";
import { codes, NOT_AVAILABLE } from "../src/catalog/format.ts";
import { XRPL_TYPES } from "../src/catalog/xrpl.ts";

describe("A list of codes", () => {
  it.each([undefined, null, 5, "a,b", { length: 0 }])("is not available for %j", (value) => {
    expect(codes(value)).toBe(NOT_AVAILABLE);
  });

  it("joins the codes, and an empty list is none", () => {
    expect(codes(["a", "b"])).toBe("a, b");
    expect(codes([])).toBe("none");
  });
});

describe("An XRPL amount whose asset is not text", () => {
  it.each([undefined, 7, null])("shows the value and an asset not available for %j", (asset) => {
    const readiness = XRPL_TYPES.find(({ id }) => id === "xrpl.payment_readiness");

    expect(readiness?.conclude([{ max_sendable: { asset, value: "5" } }])).toContain(
      "Max sendable: 5 not available.",
    );
  });
});
