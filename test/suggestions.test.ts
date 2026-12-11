import { describe, expect, it } from "vite-plus/test";
import { bundledCatalog } from "../src/catalog/load.ts";
import { PROFILES, profileTypes } from "../src/catalog/profiles.ts";
import { SOLANA_TYPES } from "../src/catalog/solana.ts";
import type { ProfileId, QuestionType } from "../src/catalog/types.ts";
import { XRPL_TYPES } from "../src/catalog/xrpl.ts";
import type { Language } from "../src/dialogue/language.ts";
import { suggestionsOf } from "../src/dialogue/suggestions.ts";

const ALL_TYPES: readonly QuestionType[] = [...XRPL_TYPES, ...SOLANA_TYPES];

function typeOf(id: string): QuestionType {
  const type = ALL_TYPES.find((candidate) => candidate.id === id);
  if (type === undefined) throw new Error(`No type ${id}`);
  return type;
}

/** The first example of each type, in the language. */
const firstExamples = (ids: readonly string[], language: Language): readonly string[] =>
  ids.map((id) => typeOf(id).examples[language][0] ?? "");

const suggestions = (profile: ProfileId, language: Language): readonly string[] =>
  suggestionsOf(profileTypes(profile, ALL_TYPES), bundledCatalog().topics, language);

/**
 * The types whose first example each profile suggests, by D5 over the D11 topics: the first type of
 * each topic in topic order, then (step 3) the next types of the profile in catalog order.
 */
const EXPECTED: Readonly<Record<ProfileId, readonly string[]>> = {
  general: ["xrpl.fee", "xrpl.orderbook", "xrpl.account_summary"],
  analyst: ["xrpl.network_health", "xrpl.amm", "xrpl.account_summary"],
  market: ["xrpl.orderbook", "xrpl.account_offers", "xrpl.paths"],
  payments: ["xrpl.fee", "xrpl.payment_readiness", "xrpl.payment_verify"],
  stablecoins: ["xrpl.stablecoin", "xrpl.peg", "xrpl.fx_basis"],
  operations: ["xrpl.network_health", "xrpl.health_history", "xrpl.latest_ledger"],
  verification: ["solana.token_hygiene", "xrpl.address_kind", "xrpl.payment_verify"],
};

describe("Suggestions of the general profile", () => {
  it("are the first English examples of xrpl.fee, xrpl.orderbook and xrpl.account_summary", () => {
    expect(suggestions("general", "en")).toEqual(
      firstExamples(["xrpl.fee", "xrpl.orderbook", "xrpl.account_summary"], "en"),
    );
  });

  it("are the same list on a second call: they never rotate", () => {
    const first = suggestions("general", "en");
    const second = suggestions("general", "en");

    expect(second).toEqual(first);
    expect(suggestions("general", "es")).toEqual(suggestions("general", "es"));
  });
});

describe("Suggestions of a profile with one topic", () => {
  it("operations in Spanish: the first examples of network_health, health_history and latest_ledger", () => {
    expect(suggestions("operations", "es")).toEqual(
      firstExamples(["xrpl.network_health", "xrpl.health_history", "xrpl.latest_ledger"], "es"),
    );
  });

  it("fills with the next types of the profile, one example per type (step 3)", () => {
    expect(suggestions("stablecoins", "en")).toEqual(
      firstExamples(["xrpl.stablecoin", "xrpl.peg", "xrpl.fx_basis"], "en"),
    );
    expect(suggestions("verification", "en")).toEqual(
      firstExamples(["solana.token_hygiene", "xrpl.address_kind", "xrpl.payment_verify"], "en"),
    );
  });
});

describe("Suggestions of every profile", () => {
  it.each(PROFILES)("%s gives three different questions in each language", (profile) => {
    for (const language of ["en", "es"] as const) {
      const list = suggestions(profile, language);

      expect(list).toHaveLength(3);
      expect(new Set(list).size).toBe(3);
      expect(list).toEqual(firstExamples(EXPECTED[profile], language));
    }
  });

  it("walks the topics given, in their order", () => {
    const reversed = bundledCatalog().topics.toReversed();
    const types = profileTypes("general", ALL_TYPES);

    expect(suggestionsOf(types, reversed, "en")).toEqual(
      firstExamples(["xrpl.address_kind", "xrpl.stablecoin", "xrpl.payment_readiness"], "en"),
    );
  });
});
