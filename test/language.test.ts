import { describe, expect, it } from "vite-plus/test";
import { languageOfLocale, readLanguage } from "../src/dialogue/language.ts";
import { outputLanguage } from "../src/dialogue/messages.ts";
import { xrplSeed } from "./helpers/secrets.ts";

const SEED_LINE =
  "AGENT_LANGUAGE holds what looks like an XRPL family seed. Never paste a secret there.";

describe("languageOfLocale", () => {
  it.each([
    { name: "no variable", env: {}, language: "en" },
    { name: "LANG=es_ES.UTF-8", env: { LANG: "es_ES.UTF-8" }, language: "es" },
    {
      name: "LC_ALL=en_US.UTF-8 over LANG=es_ES.UTF-8",
      env: { LC_ALL: "en_US.UTF-8", LANG: "es_ES.UTF-8" },
      language: "en",
    },
    { name: "LANG=C", env: { LANG: "C" }, language: "en" },
    { name: "LC_ALL=es over LANG=en", env: { LC_ALL: "es", LANG: "en" }, language: "es" },
    { name: "an empty LC_ALL with LANG=es", env: { LC_ALL: "", LANG: "es" }, language: "es" },
    {
      name: "an undefined LC_ALL with LANG=es",
      env: { LC_ALL: undefined, LANG: "es" },
      language: "es",
    },
    { name: "LANG=ES_ar.UTF-8", env: { LANG: "ES_ar.UTF-8" }, language: "es" },
    { name: "LC_ALL=C over LANG=es", env: { LC_ALL: "C", LANG: "es" }, language: "en" },
    { name: "LC_ALL=es_MX alone", env: { LC_ALL: "es_MX" }, language: "es" },
    { name: "both empty", env: { LC_ALL: "", LANG: "" }, language: "en" },
    { name: "LANG=en_ES, whose es is not at the start", env: { LANG: "en_ES" }, language: "en" },
  ])("languageOfLocale: $name gives $language", ({ env, language }) => {
    expect(languageOfLocale(env)).toBe(language);
  });
});

describe("readLanguage", () => {
  it.each([
    { name: "en over LANG=es", env: { AGENT_LANGUAGE: "en", LANG: "es_ES.UTF-8" }, language: "en" },
    {
      name: "es over LC_ALL=en_US.UTF-8",
      env: { AGENT_LANGUAGE: "es", LC_ALL: "en_US.UTF-8" },
      language: "es",
    },
    { name: "en alone", env: { AGENT_LANGUAGE: "en" }, language: "en" },
    {
      name: "an empty value falls through to LANG=es_ES.UTF-8",
      env: { AGENT_LANGUAGE: "", LANG: "es_ES.UTF-8" },
      language: "es",
    },
    {
      name: "an unset value falls through to LC_ALL=es",
      env: { LC_ALL: "es", LANG: "en" },
      language: "es",
    },
    { name: "an empty value and no locale", env: { AGENT_LANGUAGE: "" }, language: "en" },
    { name: "nothing", env: {}, language: "en" },
  ])("readLanguage: $name", ({ env, language }) => {
    expect(readLanguage(env, undefined)).toEqual({ ok: true, language });
  });

  it.each(["fr", "EN", " es", "es ", "Es", "english", "es_ES"])(
    "readLanguage refuses %j, as AGENT_PROFILE does: exact, never trimmed",
    (value) => {
      const read = readLanguage({ AGENT_LANGUAGE: value }, undefined);

      expect(read).toEqual({ ok: false, message: `Unknown AGENT_LANGUAGE: ${value}` });
    },
  );

  it("readLanguage refuses an unknown value whatever the locale says", () => {
    const read = readLanguage({ AGENT_LANGUAGE: "fr", LANG: "es_ES.UTF-8" }, undefined);

    expect(read).toEqual({ ok: false, message: "Unknown AGENT_LANGUAGE: fr" });
  });

  it.each([
    { name: "100,000", value: "y".repeat(100_000), shown: `${"y".repeat(64)}...` },
    { name: "65", value: `${"y".repeat(64)}z`, shown: `${"y".repeat(64)}...` },
    { name: "64", value: `${"y".repeat(63)}z`, shown: `${"y".repeat(63)}z` },
  ])("readLanguage names an unknown value of $name characters, up to 64", ({ value, shown }) => {
    expect(readLanguage({ AGENT_LANGUAGE: value }, undefined)).toEqual({
      ok: false,
      message: `Unknown AGENT_LANGUAGE: ${shown}`,
    });
  });

  it("readLanguage names a seed-shaped value and never echoes it", () => {
    const seed = xrplSeed("ed25519");
    const read = readLanguage({ AGENT_LANGUAGE: seed }, undefined);

    expect(read).toEqual({ ok: false, message: SEED_LINE });
  });

  it("readLanguage names a seed glued to other text and never echoes it", () => {
    const seed = xrplSeed("secp256k1");
    const read = readLanguage({ AGENT_LANGUAGE: `seed=${seed}` }, undefined);

    expect(read).toEqual({ ok: false, message: SEED_LINE });
  });

  it("readLanguage names the LLM key and never echoes it", () => {
    // Not secret-shaped: only the configured key makes it a secret.
    const key = `test-llm-key-${"q".repeat(24)}`;
    const read = readLanguage({ AGENT_LANGUAGE: key }, key);

    expect(read).toEqual({
      ok: false,
      message: "AGENT_LANGUAGE holds what looks like the LLM key. Never paste a secret there.",
    });
  });
});

describe("outputLanguage", () => {
  it.each([
    { language: "es", terminal: true, json: false, shown: "es" },
    { language: "en", terminal: true, json: false, shown: "en" },
    { language: "es", terminal: false, json: false, shown: "en" },
    { language: "es", terminal: true, json: true, shown: "en" },
    { language: "es", terminal: false, json: true, shown: "en" },
  ] as const)(
    "outputLanguage: $language with terminal $terminal and json $json gives $shown",
    ({ language, terminal, json, shown }) => {
      expect(outputLanguage(language, terminal, json)).toBe(shown);
    },
  );
});
