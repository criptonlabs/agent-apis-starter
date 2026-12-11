import { describe, expect, it } from "vite-plus/test";
import type { QuestionType } from "../src/catalog/types.ts";
import { XRPL_TYPES } from "../src/catalog/xrpl.ts";
import { outcomeText, runPlan } from "../src/engine/run.ts";
import type { AiSdkTool } from "../src/networks/index.ts";
import { xrpl } from "../src/networks/xrpl.ts";

function feeType(): QuestionType {
  const fee = XRPL_TYPES.find(({ id }) => id === "xrpl.fee");
  if (fee === undefined) throw new Error("No xrpl.fee type");
  return fee;
}

describe("A plan whose tool is not in the kit map", () => {
  it("fails with the code of a plain error, not a type error", async () => {
    const lines: string[] = [];

    const outcome = await runPlan(feeType(), {}, { xrpl: {}, solana: {} }, (line) =>
      lines.push(line),
    );

    expect(outcome).toEqual({ kind: "failed", code: "Error" });
    expect(lines).toHaveLength(1);
  });
});

describe("A prepare step whose result holds no transaction", () => {
  it("is answered with no transaction", async () => {
    const fee = feeType();
    const [step] = fee.plan;
    if (step === undefined) throw new Error("No plan step");
    const base = xrpl.tools({ onApiCall: () => undefined })[step.tool];
    if (base === undefined) throw new Error(`No kit tool ${step.tool}`);
    const stub: AiSdkTool = { ...base, execute: async () => ({ queue_full: false }) };
    const marked: QuestionType = { ...fee, plan: [{ ...step, prepares: true }] };

    const outcome = await runPlan(marked, {}, { xrpl: { [step.tool]: stub }, solana: {} }, () => 0);

    expect(outcome.kind).toBe("answered");
    expect(outcome).not.toHaveProperty("transaction");
  });
});

describe("The printed outcome", () => {
  const ESC = String.fromCharCode(27);

  it.each([
    { kind: "answered", conclusion: `ok ${ESC}[2J`, results: [] },
    { kind: "refused", conclusion: `no ${ESC}[2J`, code: "not-ready" },
  ] as const)("escapes a control character of a $kind conclusion", (outcome) => {
    const text = outcomeText(outcome);

    expect(text).not.toContain(ESC);
    expect(text).toContain("\\u001b[2J");
  });
});
