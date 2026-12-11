import { describe, expect, it } from "vite-plus/test";
import type { QuestionType } from "../src/catalog/types.ts";
import { modeText } from "../src/engine/modes.ts";
import type { PlanOutcome } from "../src/engine/run.ts";

const ZWSP = String.fromCodePoint(0x200b);
const ESC = "\u001B";
const ZWSP_ESCAPED = "\\u200b";
const ESC_ESCAPED = "\\u001b";

function typeWith(route: string, path: string): QuestionType {
  return {
    id: "xrpl.fee",
    network: "xrpl",
    title: "Fee",
    topic: "network",
    titles: { en: "Fee", es: "Tarifa" },
    examples: { en: ["fee"], es: ["tarifa"] },
    keywords: { en: [], es: [] },
    inputs: [],
    plan: [{ tool: "xrpl_fee", routes: [route], input: () => ({}) }],
    fields: [{ step: 0, path }],
    conclude: () => "",
    profiles: ["general"],
  };
}

function answered(result: unknown): PlanOutcome {
  return { kind: "answered", conclusion: "", results: [result] };
}

describe("modeText escapes API text itself", () => {
  it("escapes a zero-width space in a balanced field value", () => {
    const text = modeText(
      "balanced",
      typeWith("/v1/xrpl/fee", "note"),
      answered({ note: `a${ZWSP}b` }),
    );
    expect(text).toBe(`/v1/xrpl/fee note: "a${ZWSP_ESCAPED}b"`);
    expect(text).not.toContain(ZWSP);
  });

  it("keeps a balanced field on one line when a string holds a line break", () => {
    const text = modeText(
      "balanced",
      typeWith("/v1/xrpl/fee", "note"),
      answered({ note: "one\ntwo\r\nthree four" }),
    );
    expect(text.split("\n")).toHaveLength(1);
    expect(text).not.toContain(" ");
  });

  it("keeps the field line on one line when the label holds a line break", () => {
    const text = modeText(
      "balanced",
      typeWith("/v1/xrpl/fee\nfake: line", "note"),
      answered({ note: 1 }),
    );
    expect(text.split("\n")).toHaveLength(1);
  });

  it("leaves no escape character in a balanced field", () => {
    const text = modeText(
      "balanced",
      typeWith("/v1/xrpl/fee", "note"),
      answered({ note: `x${ESC}[2Jy` }),
    );
    expect(text).not.toContain(ESC);
    expect(text).toContain(ESC_ESCAPED);
  });

  it("escapes a zero-width space in the extended JSON", () => {
    const text = modeText(
      "extended",
      typeWith("/v1/xrpl/fee", "note"),
      answered({ note: `a${ZWSP}b` }),
    );
    expect(text).toContain(`a${ZWSP_ESCAPED}b`);
    expect(text).not.toContain(ZWSP);
  });

  it("leaves no escape character in the extended JSON", () => {
    const text = modeText(
      "extended",
      typeWith("/v1/xrpl/fee", "note"),
      answered({ note: `x${ESC}y` }),
    );
    expect(text).not.toContain(ESC);
    expect(text).toContain(ESC_ESCAPED);
  });
});
