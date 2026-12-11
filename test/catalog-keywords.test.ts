import { describe, expect, it } from "vite-plus/test";
import { SOLANA_TYPES } from "../src/catalog/solana.ts";
import { XRPL_TYPES } from "../src/catalog/xrpl.ts";
import { NETWORKS } from "../src/networks/index.ts";
import { resolveByRules } from "../src/resolve/rules.ts";

const TYPES = [...XRPL_TYPES, ...SOLANA_TYPES];

/** The type that the rules choose alone, or the result kind when they do not choose one. */
function chosen(question: string): string {
  const result = resolveByRules(question, TYPES, NETWORKS);
  return result.kind === "one" ? result.type.id : result.kind;
}

describe("A single keyword chooses its type", () => {
  it.each([
    { question: "Has my solana transaction expired?", id: "solana.transaction_expiry" },
    { question: "¿Qué reservas hay en xrpl?", id: "xrpl.amm" },
    { question: "¿Puede ser eliminada en xrpl?", id: "xrpl.account_commitments" },
    { question: "What is the basis on xrpl?", id: "xrpl.fx_basis" },
  ])("$question", ({ question, id }) => {
    expect(chosen(question)).toBe(id);
  });
});
