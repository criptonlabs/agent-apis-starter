import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import {
  baselineOf,
  baselineSchema,
  EvaluationFileError,
  evaluate,
  outcomeOf,
  outcomeOfChoice,
  parseBaseline,
  parseUtterances,
  readEvaluationFile,
} from "../scripts/evaluation.ts";
import type { Baseline, Metrics, Outcome, Rate, Utterance } from "../scripts/evaluation.ts";
import { parseModelEnv, runEvaluate } from "../scripts/evaluate.ts";
import type { EvaluateDeps } from "../scripts/evaluate.ts";
import { SOLANA_TYPES } from "../src/catalog/solana.ts";
import { XRPL_TYPES } from "../src/catalog/xrpl.ts";
import { hasCode } from "../src/env-files.ts";
import { COMMAND_NAMES, classifyLine, normalizedLine } from "../src/dialogue/lines.ts";
import { NO_LLM_LINE } from "../src/llm-settings.ts";
import { NETWORKS } from "../src/networks/index.ts";
import { findValues } from "../src/resolve/inputs.ts";
import type { ModelChoice } from "../src/resolve/model.ts";
import { holds, NETWORK_PHRASES, wordsOf } from "../src/resolve/network-phrases.ts";
import { questionRefusal } from "../src/resolve/question-check.ts";

const root = new URL("../", import.meta.url);
const readText = (name: string): string => readFileSync(new URL(name, root), "utf8");

const textOrUndefined = (name: string): string | undefined => {
  try {
    return readText(name);
  } catch {
    return undefined;
  }
};

const SET_FILE = "test/fixtures/evaluation/utterances.json";
const BASELINE_FILE = "test/fixtures/evaluation/baseline.json";
const TYPES = [...XRPL_TYPES, ...SOLANA_TYPES];
const TYPE_IDS = TYPES.map((type) => type.id);
const SPECIAL = new Set(["none", "greeting", "command"]);

// A sentinel LLM key, built here so that no file holds it.
const SENTINEL = ["probe", "key", randomBytes(12).toString("hex")].join("-");
// A value that an invalid file holds and that no error line may echo.
const LEAK = ["leak", randomBytes(6).toString("hex")].join("-");

const fetchSpy = vi.fn<typeof fetch>(() => Promise.reject(new Error("no network in tests")));

beforeEach(() => {
  fetchSpy.mockClear();
  vi.stubGlobal("fetch", fetchSpy);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const rawSet = (): Utterance[] => JSON.parse(readText(SET_FILE)) as Utterance[];
const typeEntries = (): Utterance[] => rawSet().filter((entry) => !SPECIAL.has(entry.expect));
const entriesOf = (expectation: string): Utterance[] =>
  rawSet().filter((entry) => entry.expect === expectation);
const countIn = (entries: readonly Utterance[], language: string): number =>
  entries.filter((entry) => entry.language === language).length;
const typeOfId = (id: string) => TYPES.find((type) => type.id === id);

const rate = (hits: number, total: number): Rate => ({
  hits,
  total,
  bp: Math.round((hits / total) * 10000),
});
const asBp = (value: number): number => Math.round(value * 10000);

// What the accuracy test compares, as whole basis points (D13).
function gateFailures(metrics: Metrics, baseline: Baseline): string[] {
  const failures: string[] = [];
  if (metrics.utterances !== baseline.utterances) failures.push("size");
  if (metrics.top1.bp < asBp(baseline.top1) - 200) failures.push("top1");
  if (metrics.inputs.bp < asBp(baseline.inputs) - 200) failures.push("inputs");
  if (metrics.wrongNone.bp > 500) failures.push("wrongNone");
  if (asBp(baseline.wrongNone) > 500) failures.push("baselineWrongNone");
  return failures;
}

describe("the labelled set", () => {
  it("holds the composition of the design", () => {
    const set = rawSet();
    const typeLines = typeEntries();

    expect(set).toHaveLength(248);
    expect(typeLines).toHaveLength(188);
    expect(entriesOf("none")).toHaveLength(40);
    expect(countIn(entriesOf("none"), "en")).toBe(20);
    expect(countIn(entriesOf("none"), "es")).toBe(20);
    expect(entriesOf("greeting")).toHaveLength(10);
    expect(countIn(entriesOf("greeting"), "en")).toBe(5);
    expect(countIn(entriesOf("greeting"), "es")).toBe(5);
    expect(entriesOf("command")).toHaveLength(10);
    expect(new Set(entriesOf("command").map((entry) => entry.language))).toEqual(new Set(["en"]));
  });

  it("gives every catalog type four lines, two per language", () => {
    const shapeOf = (id: string): string => {
      const lines = entriesOf(id);
      return `${id}:${countIn(lines, "en")}:${countIn(lines, "es")}:${lines.length}`;
    };

    expect(TYPE_IDS).toHaveLength(47);
    expect(TYPE_IDS.map(shapeOf)).toEqual(TYPE_IDS.map((id) => `${id}:2:2:4`));
    expect(typeEntries().every((entry) => TYPE_IDS.includes(entry.expect))).toBe(true);
  });

  it("holds enough values, missing values, typos and mixed lines", () => {
    const typeLines = typeEntries();
    const withInputs = typeLines.filter((entry) => entry.inputs !== undefined);
    const withoutValue = typeLines.filter(
      (entry) =>
        entry.inputs === undefined &&
        typeOfId(entry.expect)?.inputs.some((input) => input.required) === true,
    );
    const tagged = (tag: "typo" | "mixed"): number =>
      rawSet().filter((entry) => entry.tags?.includes(tag) === true).length;

    expect(withInputs.length).toBeGreaterThanOrEqual(30);
    expect(withoutValue.length).toBeGreaterThanOrEqual(20);
    expect(tagged("typo")).toBeGreaterThanOrEqual(20);
    expect(tagged("mixed")).toBeGreaterThanOrEqual(10);
  });

  it("names the network of every type line, and only that one", () => {
    const networksNamed = (entry: Utterance): string[] => {
      const words = wordsOf(entry.text);
      const phrased = NETWORK_PHRASES.filter(([phrase]) => holds(words, phrase)).map(
        ([, network]) => network,
      );
      const valued = findValues(entry.text, NETWORKS).flatMap((value) =>
        value.network === undefined ? [] : [value.network],
      );
      return [...new Set([...phrased, ...valued])];
    };
    const wrong = typeEntries().filter((entry) => {
      const named = networksNamed(entry);
      return named.length !== 1 || named[0] !== typeOfId(entry.expect)?.network;
    });

    expect(wrong.map((entry) => entry.text)).toEqual([]);
  });

  it("classifies each greeting as a greeting of its language and each command as a command", () => {
    const greetings = entriesOf("greeting");
    const commands = entriesOf("command");
    const names = commands.map((entry) => classifyLine(entry.text, "chat"));
    const texts = commands.map((entry) => entry.text);

    expect(greetings.map((entry) => classifyLine(entry.text, "chat"))).toEqual(
      greetings.map((entry) => ({ kind: "greeting", language: entry.language })),
    );
    expect(names.every((line) => line.kind === "command")).toBe(true);
    expect(
      new Set(names.flatMap((line) => (line.kind === "command" ? [line.command] : []))),
    ).toEqual(new Set(Object.keys(COMMAND_NAMES)));
    expect(texts.some((text) => text !== text.trim())).toBe(true);
    expect(texts.some((text) => text.trim() !== text.trim().toLowerCase())).toBe(true);
  });

  it("holds no line that the question check refuses", () => {
    const refused = rawSet().filter(
      (entry) => questionRefusal(entry.text, undefined, NETWORKS) !== undefined,
    );

    expect(refused.map((entry) => entry.text)).toEqual([]);
  });

  it("holds no seed, token or key shape in a text or an input value", () => {
    const guards = [
      /\bs[1-9A-HJ-NP-Za-km-z]{28}\b/,
      /clc_/,
      /sk-or-v1-/,
      /\b[1-9A-HJ-NP-Za-km-z]{87,88}\b/,
    ];
    const values = rawSet().flatMap((entry) => [entry.text, ...Object.values(entry.inputs ?? {})]);

    expect(values.filter((value) => guards.some((guard) => guard.test(value)))).toEqual([]);
  });

  it("parses under the strict schema", () => {
    const parsed = parseUtterances(readText(SET_FILE), "utterances.json", TYPE_IDS);

    expect(parsed).toHaveLength(248);
    expect(parsed).toEqual(rawSet());
  });
});

describe("the labelled lines stay apart from the examples", () => {
  const examples = TYPES.flatMap((type) => [...type.examples.en, ...type.examples.es]);
  const keywords = TYPES.flatMap((type) => [...type.keywords.en, ...type.keywords.es]);
  const joined = (text: string): string => wordsOf(text).join(" ");

  it("equals no example after the greeting's normalization", () => {
    const normalized = new Set(examples.map(normalizedLine));
    const copies = rawSet().filter((entry) => normalized.has(normalizedLine(entry.text)));

    expect(copies.map((entry) => entry.text)).toEqual([]);
  });

  it("equals no example or keyword without accents and punctuation", () => {
    const known = new Set([...examples, ...keywords].map(joined));
    const copies = rawSet().filter((entry) => known.has(joined(entry.text)));

    expect(copies.map((entry) => entry.text)).toEqual([]);
  });

  it("holds no keyword phrase in a none line", () => {
    const phrases = keywords.map((keyword) => wordsOf(keyword));
    const holding = entriesOf("none").filter((entry) =>
      phrases.some((phrase) => holds(wordsOf(entry.text), phrase)),
    );

    expect(holding.map((entry) => entry.text)).toEqual([]);
  });

  it("normalizes a line as the greeting does", () => {
    expect(normalizedLine("  ¡Hola!! ")).toBe("hola");
    expect(normalizedLine("¿HELLO?")).toBe("hello");
    expect(normalizedLine("Qué ÁRBOL.")).toBe("qué Árbol");
  });
});

describe("the outcome of a line", () => {
  it("is the kind of a command, a greeting or an ignored line", () => {
    expect(outcomeOf("/help", TYPES)).toEqual({ kind: "command" });
    expect(outcomeOf("¡Hola!", TYPES)).toEqual({ kind: "greeting", language: "es" });
    expect(outcomeOf("/unknown", TYPES)).toEqual({ kind: "other" });
    expect(outcomeOf("   ", TYPES)).toEqual({ kind: "other" });
    expect(outcomeOf("\u001b", TYPES)).toEqual({ kind: "other" });
  });

  it("is a type with its inputs, a tie or none by the rules", () => {
    expect(outcomeOf("Tell me the XRPL fee", TYPES)).toEqual({
      kind: "type",
      id: "xrpl.fee",
      inputs: {},
    });
    expect(outcomeOf("health", TYPES)).toEqual({ kind: "tie" });
    expect(outcomeOf("Write a poem about the sea", TYPES)).toEqual({ kind: "none" });
  });

  it("turns a model choice into an outcome", () => {
    const [type] = TYPES;
    if (type === undefined) throw new Error("the catalog is empty");
    const chosen: ModelChoice = { kind: "chosen", type, inputs: { a: "b" }, missing: [] };

    expect(outcomeOfChoice(chosen)).toEqual({ kind: "type", id: type.id, inputs: { a: "b" } });
    expect(outcomeOfChoice({ kind: "options" })).toEqual({ kind: "none" });
    expect(outcomeOfChoice({ kind: "options", type })).toEqual({ kind: "none" });
    expect(outcomeOfChoice({ kind: "failed", line: LEAK })).toEqual({ kind: "none" });
  });
});

describe("the metrics", () => {
  const entry = (expectation: string, inputs?: Record<string, string>): Utterance => ({
    text: `line for ${expectation}`,
    language: "en",
    expect: expectation,
    ...(inputs === undefined ? {} : { inputs }),
  });
  const typed = (id: string, inputs: Record<string, string> = {}): Outcome => ({
    kind: "type",
    id,
    inputs,
  });

  // Eight lines of types, greetings and commands, and six `none` lines.
  const utterances: Utterance[] = [
    entry("xrpl.fee"),
    entry("xrpl.token", { asset: "X" }),
    entry("xrpl.token", { asset: "X" }),
    entry("xrpl.fee"),
    entry("xrpl.fee"),
    entry("xrpl.fee"),
    entry("greeting"),
    entry("command"),
    ...Array.from({ length: 6 }, () => entry("none")),
  ];
  const outcomes: Outcome[] = [
    typed("xrpl.fee"),
    typed("xrpl.token", { asset: "X" }),
    typed("xrpl.token"),
    { kind: "tie" },
    { kind: "none" },
    typed("xrpl.token"),
    { kind: "greeting", language: "en" },
    { kind: "command" },
    { kind: "tie" },
    { kind: "other" },
    { kind: "none" },
    typed("xrpl.fee"),
    { kind: "greeting", language: "es" },
    { kind: "command" },
  ];

  it("counts the three rates in whole basis points with a rounded value", () => {
    const metrics = evaluate(utterances, outcomes);

    expect(metrics.utterances).toBe(14);
    expect(metrics.top1).toEqual({ hits: 5, total: 8, bp: 6250 });
    expect(metrics.typeTop1).toEqual({ hits: 3, total: 6, bp: 5000 });
    expect(metrics.inputs).toEqual({ hits: 2, total: 3, bp: 6667 });
    expect(metrics.wrongNone).toEqual({ hits: 3, total: 6, bp: 5000 });
  });

  it("rounds a half up", () => {
    const lines = [entry("xrpl.fee"), ...Array.from({ length: 32 }, () => entry("none"))];
    const results: Outcome[] = [
      typed("xrpl.fee"),
      typed("xrpl.fee"),
      ...Array.from({ length: 31 }, (): Outcome => ({ kind: "none" })),
    ];

    expect(evaluate(lines, results).wrongNone).toEqual({ hits: 1, total: 32, bp: 313 });
  });

  it("counts a tie as a miss on a type line even when the expected type is a candidate", () => {
    const lines = [
      { text: "health", language: "en", expect: "xrpl.network_health" },
      { text: "Tell me the XRPL fee", language: "en", expect: "xrpl.fee" },
      { text: "health", language: "en", expect: "none" },
      { text: "Write a poem about the sea", language: "en", expect: "none" },
    ] satisfies Utterance[];
    const metrics = evaluate(
      lines,
      lines.map((line) => outcomeOf(line.text, TYPES)),
    );

    expect(metrics.top1).toEqual({ hits: 1, total: 2, bp: 5000 });
    expect(metrics.wrongNone).toEqual({ hits: 0, total: 2, bp: 0 });
  });

  it("counts a tie, an unknown command and none as not wrong on a none line", () => {
    const lines = [entry("xrpl.fee"), entry("none"), entry("none"), entry("none")];
    const results: Outcome[] = [
      typed("xrpl.fee"),
      { kind: "tie" },
      { kind: "other" },
      { kind: "none" },
    ];

    expect(evaluate(lines, results).wrongNone.hits).toBe(0);
  });

  it("counts the same keys with another value as a miss on the inputs metric", () => {
    const lines = [
      entry("xrpl.token", { asset: "X" }),
      entry("xrpl.token", { asset: "X" }),
      entry("none"),
    ];
    const results: Outcome[] = [
      typed("xrpl.token", { asset: "X" }),
      typed("xrpl.token", { asset: "Y" }),
      { kind: "none" },
    ];

    expect(evaluate(lines, results).inputs).toEqual({ hits: 1, total: 2, bp: 5000 });
  });

  it("counts the same value under another input name as a miss on the inputs metric", () => {
    const lines = [
      entry("xrpl.token", { asset: "X" }),
      entry("xrpl.token", { asset: "X" }),
      entry("none"),
    ];
    const results: Outcome[] = [
      typed("xrpl.token", { asset: "X" }),
      typed("xrpl.token", { other: "X" }),
      { kind: "none" },
    ];

    expect(evaluate(lines, results).inputs).toEqual({ hits: 1, total: 2, bp: 5000 });
  });

  it("[6.4] throws when the outcomes do not match the lines in number", () => {
    const lines = [entry("xrpl.fee"), entry("none")];

    expect(() => evaluate(lines, [typed("xrpl.fee")])).toThrow(Error);
    expect(() => evaluate(lines, [typed("xrpl.fee"), { kind: "none" }, { kind: "none" }])).toThrow(
      Error,
    );
  });

  it("throws on a zero denominator", () => {
    const noNone = [entry("xrpl.fee")];
    const noType = [entry("none")];
    const noHit = [entry("xrpl.fee"), entry("none")];

    expect(() => evaluate(noNone, [typed("xrpl.fee")])).toThrow(Error);
    expect(() => evaluate(noType, [{ kind: "none" }])).toThrow(Error);
    expect(() => evaluate(noHit, [{ kind: "none" }, { kind: "none" }])).toThrow(Error);
  });

  it("writes the baseline from the metrics as basis points over 10000", () => {
    const metrics = evaluate(utterances, outcomes);

    expect(baselineOf(metrics)).toEqual({
      utterances: 14,
      top1: 0.625,
      inputs: 0.6667,
      wrongNone: 0.5,
    });
    expect(Object.keys(baselineOf(metrics))).toEqual(["utterances", "top1", "inputs", "wrongNone"]);
  });

  it("gates on whole basis points at the boundaries", () => {
    const baseline: Baseline = { utterances: 248, top1: 0.9, inputs: 0.8, wrongNone: 0.01 };
    const metricsOf = (top1: Rate, inputs: Rate, wrongNone: Rate): Metrics => ({
      utterances: 248,
      top1,
      typeTop1: top1,
      inputs,
      wrongNone,
    });
    const at = (bp: number): Rate => ({ hits: bp, total: 10000, bp });

    expect(gateFailures(metricsOf(at(8800), at(7800), rate(2, 40)), baseline)).toEqual([]);
    expect(gateFailures(metricsOf(at(8799), at(7800), rate(2, 40)), baseline)).toEqual(["top1"]);
    expect(gateFailures(metricsOf(at(8800), at(7799), rate(2, 40)), baseline)).toEqual(["inputs"]);
    expect(gateFailures(metricsOf(at(9000), at(8000), rate(3, 40)), baseline)).toEqual([
      "wrongNone",
    ]);
    expect(
      gateFailures(metricsOf(at(9000), at(8000), rate(0, 40)), { ...baseline, utterances: 247 }),
    ).toEqual(["size"]);
    expect(
      gateFailures(metricsOf(at(9000), at(8000), rate(0, 40)), { ...baseline, wrongNone: 0.0501 }),
    ).toEqual(["baselineWrongNone"]);
  });

  it("stays within the recorded baseline", () => {
    const utterancesOfSet = parseUtterances(readText(SET_FILE), "utterances.json", TYPE_IDS);
    const baseline = parseBaseline(
      readEvaluationFile(textOrUndefined(BASELINE_FILE), "baseline.json"),
      "baseline.json",
    );
    const metrics = evaluate(
      utterancesOfSet,
      utterancesOfSet.map((line) => outcomeOf(line.text, TYPES)),
    );

    expect(gateFailures(metrics, baseline)).toEqual([]);
  });
});

describe("the evaluation files", () => {
  const LINE = /^Evaluation file utterances\.json is not valid: [^\n]+\.$/;
  const BASELINE_LINE = /^Evaluation file baseline\.json is not valid: [^\n]+\.$/;
  const VALID_ENTRY = { text: "Tell me the XRPL fee", language: "en", expect: "xrpl.fee" };
  const VALID_BASELINE = { utterances: 248, top1: 0.9, inputs: 0.8, wrongNone: 0.01 };
  const SUMMARY = { expect: "xrpl.account_summary" };
  const entryText = (patch: Record<string, unknown>): string =>
    JSON.stringify([{ ...VALID_ENTRY, ...patch }]);

  function failureOf(run: () => unknown): string {
    try {
      run();
    } catch (error) {
      if (error instanceof EvaluationFileError) return error.message;
      throw error;
    }
    return "did not throw";
  }

  const BAD_SETS: readonly (readonly [string, string])[] = [
    ["a blank text", entryText({ text: "   " })],
    ["an empty text", entryText({ text: "" })],
    ["a text of 2001 characters", entryText({ text: "a".repeat(2001) })],
    ["an unknown language", entryText({ language: LEAK })],
    ["an expect that is no catalog id", entryText({ expect: LEAK })],
    ["inputs on a none entry", entryText({ expect: "none", inputs: { address: LEAK } })],
    ["inputs on a greeting entry", entryText({ expect: "greeting", inputs: { address: LEAK } })],
    ["an input that is not one of the type", entryText({ ...SUMMARY, inputs: { bogus: LEAK } })],
    ["a constructor key", entryText({ ...SUMMARY, inputs: { constructor: LEAK } })],
    ["a prototype key", entryText({ ...SUMMARY, inputs: { prototype: LEAK } })],
    [
      "a __proto__ key",
      `[{"text":"x","language":"en","expect":"xrpl.account_summary","inputs":{"__proto__":"${LEAK}"}}]`,
    ],
    [
      "an input value over 2000 characters",
      entryText({ ...SUMMARY, inputs: { address: "a".repeat(2001) } }),
    ],
    ["an input value that is no string", entryText({ ...SUMMARY, inputs: { address: 5 } })],
    ["[6.4] empty inputs", entryText({ ...SUMMARY, inputs: {} })],
    ["[6.4] duplicate tags", entryText({ tags: ["typo", "typo"] })],
    ["an unknown tag", entryText({ tags: [LEAK] })],
    ["tags that are no array", entryText({ tags: LEAK })],
    ["an unknown member", entryText({ extra: LEAK })],
    ["a missing member", JSON.stringify([{ language: "en", expect: "none" }])],
    ["a document that is no array", JSON.stringify({ text: LEAK })],
    ["1001 entries", JSON.stringify(Array.from({ length: 1001 }, () => VALID_ENTRY))],
    ["a JSON syntax error", `[{"text": "${LEAK}"`],
    ["an empty file", ""],
    ["a file over 262144 bytes", `${JSON.stringify([VALID_ENTRY])}${" ".repeat(262_144)}`],
  ];

  it.each(BAD_SETS)("refuses a set with %s with one line that echoes no value", (_name, text) => {
    const message = failureOf(() => parseUtterances(text, "utterances.json", TYPE_IDS));

    expect(message).toMatch(LINE);
    expect(message).not.toContain(LEAK);
  });

  it("accepts the limits of the set", () => {
    const thousand = JSON.stringify(Array.from({ length: 1000 }, () => VALID_ENTRY));
    const tagged = entryText({ tags: ["typo", "mixed"] });
    const valued = entryText({
      ...SUMMARY,
      inputs: { address: "rHb9CJAWyB4rj91VRWn96DkukG4bwdtyTh" },
    });

    expect(parseUtterances(thousand, "utterances.json", TYPE_IDS)).toHaveLength(1000);
    expect(parseUtterances(tagged, "utterances.json", TYPE_IDS)[0]?.tags).toEqual([
      "typo",
      "mixed",
    ]);
    expect(parseUtterances(valued, "utterances.json", TYPE_IDS)[0]?.inputs).toEqual({
      address: "rHb9CJAWyB4rj91VRWn96DkukG4bwdtyTh",
    });
  });

  const BAD_BASELINES: readonly (readonly [string, string])[] = [
    ["a rate of 1.5", JSON.stringify({ ...VALID_BASELINE, top1: 1.5 })],
    ["a rate of -0.1", JSON.stringify({ ...VALID_BASELINE, inputs: -0.1 })],
    ["a rate that is a string", JSON.stringify({ ...VALID_BASELINE, wrongNone: LEAK })],
    ["a rate that is a numeric string", JSON.stringify({ ...VALID_BASELINE, top1: "0.5" })],
    ["a missing member", JSON.stringify({ utterances: 248, top1: 0.9, wrongNone: 0.01 })],
    ["an unknown member", JSON.stringify({ ...VALID_BASELINE, extra: LEAK })],
    ["a size of 0", JSON.stringify({ ...VALID_BASELINE, utterances: 0 })],
    ["a size of 1.5", JSON.stringify({ ...VALID_BASELINE, utterances: 1.5 })],
    ["a size of 1001", JSON.stringify({ ...VALID_BASELINE, utterances: 1001 })],
    ["a document that is no object", JSON.stringify([LEAK])],
    ["a JSON syntax error", `{"utterances": ${LEAK}`],
    ["an empty file", ""],
  ];

  it.each(BAD_BASELINES)(
    "refuses a baseline with %s with one line that echoes no value",
    (_name, text) => {
      const message = failureOf(() => parseBaseline(text, "baseline.json"));

      expect(message).toMatch(BASELINE_LINE);
      expect(message).not.toContain(LEAK);
    },
  );

  it("refuses a rate that is not a number, from an object", () => {
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      expect(baselineSchema.safeParse({ ...VALID_BASELINE, top1: bad }).success).toBe(false);
    }
  });

  it("accepts the limits of the baseline", () => {
    const low = { utterances: 1, top1: 0, inputs: 0, wrongNone: 0 };
    const high = { utterances: 1000, top1: 1, inputs: 1, wrongNone: 1 };

    expect(parseBaseline(JSON.stringify(low), "baseline.json")).toEqual(low);
    expect(parseBaseline(JSON.stringify(high), "baseline.json")).toEqual(high);
  });

  it("[6.4] names the file when there is none and returns the text otherwise", () => {
    const message = failureOf(() => readEvaluationFile(undefined, "baseline.json"));

    expect(message).toBe("Evaluation file baseline.json is missing.");
    expect(readEvaluationFile("text", "baseline.json")).toBe("text");
  });

  it("[6.4] shows the name of a real input of the catalog", () => {
    const wrongValue = failureOf(() =>
      parseUtterances(
        entryText({ expect: "xrpl.token", inputs: { asset: 5 } }),
        "utterances.json",
        TYPE_IDS,
      ),
    );
    const wrongType = failureOf(() =>
      parseUtterances(
        entryText({ expect: "xrpl.fee", inputs: { asset: LEAK } }),
        "utterances.json",
        TYPE_IDS,
      ),
    );

    for (const message of [wrongValue, wrongType]) {
      expect(message).toMatch(LINE);
      expect(message).toContain("asset");
      expect(message).not.toContain("(member)");
      expect(message).not.toContain(LEAK);
    }
  });

  it("[6.4] shows an unknown key as (member) and never echoes it", () => {
    const seed = ["s", "a".repeat(28)].join("");
    const cases = [
      failureOf(() => parseUtterances(entryText({ [seed]: "v" }), "utterances.json", TYPE_IDS)),
      failureOf(() =>
        parseUtterances(
          entryText({ ...SUMMARY, inputs: { [seed]: LEAK } }),
          "utterances.json",
          TYPE_IDS,
        ),
      ),
      failureOf(() =>
        parseBaseline(JSON.stringify({ ...VALID_BASELINE, [seed]: 1 }), "baseline.json"),
      ),
    ];

    for (const message of cases) {
      expect(message).toContain("(member)");
      expect(message).not.toContain(seed);
      expect(message).not.toContain(LEAK);
    }
  });
});

describe("[6.4] hasCode", () => {
  it("matches an Error with the code and nothing else", () => {
    const withCode = (code: string): Error => Object.assign(new Error("x"), { code });

    expect(hasCode(withCode("ENOENT"), "ENOENT")).toBe(true);
    expect(hasCode(withCode("EACCES"), "ENOENT")).toBe(false);
    expect(hasCode({ code: "ENOENT" }, "ENOENT")).toBe(false);
    expect(hasCode(new Error("x"), "ENOENT")).toBe(false);
  });
});

interface Rig {
  readonly deps: EvaluateDeps;
  readonly out: ReturnType<typeof vi.fn<EvaluateDeps["out"]>>;
  readonly err: ReturnType<typeof vi.fn<EvaluateDeps["err"]>>;
  readonly readSet: ReturnType<typeof vi.fn<EvaluateDeps["readSet"]>>;
  readonly readBaseline: ReturnType<typeof vi.fn<EvaluateDeps["readBaseline"]>>;
  readonly writeBaseline: ReturnType<typeof vi.fn<EvaluateDeps["writeBaseline"]>>;
  readonly loadEnv: ReturnType<typeof vi.fn<EvaluateDeps["modelEnv"]>>;
  readonly choose: ReturnType<typeof vi.fn<EvaluateDeps["choose"]>>;
}

const BASELINE_TEXT = `${JSON.stringify({ utterances: 248, top1: 0.9, inputs: 0.8, wrongNone: 0.01 }, null, 2)}\n`;

// The deps carry no path: the set and the baseline come as text, and only the baseline is written.
function rig(
  set: string,
  env: Record<string, string> = { LLM_API_KEY: SENTINEL },
  loaded: Record<string, string> = { LLM_API_KEY: SENTINEL },
): Rig {
  const readSet = vi.fn<EvaluateDeps["readSet"]>(() => Promise.resolve(set));
  const readBaseline = vi.fn<EvaluateDeps["readBaseline"]>(() => Promise.resolve(BASELINE_TEXT));
  const out = vi.fn<EvaluateDeps["out"]>();
  const err = vi.fn<EvaluateDeps["err"]>();
  const writeBaseline = vi.fn<EvaluateDeps["writeBaseline"]>(() => Promise.resolve());
  const loadEnv = vi.fn<EvaluateDeps["modelEnv"]>(() => Promise.resolve(loaded));
  const choose = vi.fn<EvaluateDeps["choose"]>();
  const deps: EvaluateDeps = {
    env,
    readSet,
    readBaseline,
    writeBaseline,
    out,
    err,
    modelEnv: loadEnv,
    choose,
  };
  return { deps, out, err, readSet, readBaseline, writeBaseline, loadEnv, choose };
}

const everythingPrinted = (run: Rig): string =>
  [...run.out.mock.calls, ...run.err.mock.calls].map(([text]) => text).join("\n");
const linesPrinted = (run: Rig): string[] =>
  everythingPrinted(run)
    .split("\n")
    .filter((line) => line !== "");

function expectNoModelRun(run: Rig): void {
  expect(run.loadEnv).not.toHaveBeenCalled();
  expect(run.choose).not.toHaveBeenCalled();
  expect(fetchSpy).not.toHaveBeenCalled();
  expect(everythingPrinted(run)).not.toContain(SENTINEL);
}

describe("the evaluation run, in process", () => {
  it("prints the metrics with no model, no loader and no request", async () => {
    const run = rig(readText(SET_FILE));

    expect(await runEvaluate([], run.deps)).toBe(0);

    expect(run.out).toHaveBeenCalled();
    expect(run.writeBaseline).not.toHaveBeenCalled();
    expectNoModelRun(run);
  });

  it("records the baseline once, with the metrics of the set", async () => {
    const run = rig(readText(SET_FILE));

    expect(await runEvaluate(["--record"], run.deps)).toBe(0);

    expect(run.writeBaseline).toHaveBeenCalledTimes(1);
    const [text = ""] = run.writeBaseline.mock.calls[0] ?? [];
    const utterances = parseUtterances(readText(SET_FILE), "utterances.json", TYPE_IDS);
    const metrics = evaluate(
      utterances,
      utterances.map((line) => outcomeOf(line.text, TYPES)),
    );
    expect(parseBaseline(text, "baseline.json")).toEqual(baselineOf(metrics));
    expect(text).toBe(`${JSON.stringify(baselineOf(metrics), null, 2)}\n`);
    expect(baselineOf(metrics).utterances).toBe(248);
    expectNoModelRun(run);
  });

  it("refuses to record above 500 basis points of wrong none lines", async () => {
    const set = JSON.stringify([
      { text: "Tell me the XRPL fee", language: "en", expect: "xrpl.fee" },
      { text: "Tell me the XRPL fee now", language: "en", expect: "none" },
      { text: "Write a poem about the sea", language: "en", expect: "none" },
      { text: "Draw a cat on a bike", language: "en", expect: "none" },
    ]);
    const run = rig(set);

    expect(await runEvaluate(["--record"], run.deps)).toBe(1);

    expect(run.writeBaseline).not.toHaveBeenCalled();
    expect(run.err).toHaveBeenCalledTimes(1);
    expectNoModelRun(run);
  });

  it("refuses the record and model options together, reading and writing nothing", async () => {
    const run = rig(readText(SET_FILE));

    expect(await runEvaluate(["--record", "--model"], run.deps)).toBe(1);
    expect(await runEvaluate(["--model", "--record"], run.deps)).toBe(1);

    expect(run.readSet).not.toHaveBeenCalled();
    expect(run.readBaseline).not.toHaveBeenCalled();
    expect(run.writeBaseline).not.toHaveBeenCalled();
    expect(run.err).toHaveBeenCalledTimes(2);
    expect(run.out).not.toHaveBeenCalled();
    expectNoModelRun(run);
  });

  it.each([["--help"], ["--unknown"], ["extra"], ["--record", "--record"], ["--model", "--model"]])(
    "exits 1 with the usage for the arguments %s",
    async (...argv) => {
      const run = rig(readText(SET_FILE));

      expect(await runEvaluate(argv, run.deps)).toBe(1);

      expect(run.writeBaseline).not.toHaveBeenCalled();
      expect(run.err).toHaveBeenCalledTimes(1);
      expect(linesPrinted(run)).toHaveLength(1);
      expect(everythingPrinted(run)).toContain("--record");
      expect(everythingPrinted(run)).toContain("--model");
      expectNoModelRun(run);
    },
  );

  const gone = (): Promise<never> =>
    Promise.reject(Object.assign(new Error(`ENOENT: no such file ${LEAK}`), { code: "ENOENT" }));
  const failures: readonly (readonly [string, string[], string])[] = [
    ["readSet", [], "Evaluation file utterances.json could not be read."],
    ["readBaseline", [], "Evaluation file baseline.json could not be read."],
    ["writeBaseline", ["--record"], "Evaluation file baseline.json could not be written."],
  ];

  it.each(failures)("[6.4] gives one fixed line when %s fails", async (name, argv, line) => {
    const run = rig(readText(SET_FILE));
    if (name === "readSet") run.readSet.mockImplementation(gone);
    if (name === "readBaseline") run.readBaseline.mockImplementation(gone);
    if (name === "writeBaseline") run.writeBaseline.mockImplementation(gone);

    expect(await runEvaluate(argv, run.deps)).toBe(1);

    expect(linesPrinted(run)).toEqual([line]);
    expect(everythingPrinted(run)).not.toContain("ENOENT");
    expect(everythingPrinted(run)).not.toContain(LEAK);
  });

  it("leaves the process environment and exit code alone", async () => {
    const before = { ...process.env };
    const code = process.exitCode;
    const run = rig(readText(SET_FILE));

    await runEvaluate([], run.deps);
    await runEvaluate(["--record"], run.deps);

    expect({ ...process.env }).toEqual(before);
    expect(process.exitCode).toBe(code);
  });
});

describe("the model run", () => {
  it("parses the values of a settings text and leaves the process environment unchanged", () => {
    const before = { ...process.env };

    expect(parseModelEnv(`LLM_API_KEY=${SENTINEL}\nLLM_MODEL=probe-model\n`)).toEqual({
      LLM_API_KEY: SENTINEL,
      LLM_MODEL: "probe-model",
    });

    expect({ ...process.env }).toEqual(before);
    expect(parseModelEnv("")).toEqual({});
  });

  // A choose that answers like the real one for some lines, and records the settings it gets.
  function answering(run: Rig): void {
    const [type] = TYPES;
    if (type === undefined) throw new Error("the catalog is empty");
    run.choose.mockImplementation((question) =>
      Promise.resolve(
        question.length % 2 === 0
          ? { kind: "chosen", type, inputs: {}, missing: [] }
          : { kind: "options" },
      ),
    );
  }

  it("runs with a usable key, writes no baseline, sends no request and prints no key", async () => {
    const env = { LLM_API_KEY: SENTINEL, LLM_BASE_URL: "https://llm.test/v1" };
    const run = rig(readText(SET_FILE), env, {});
    answering(run);

    const code = await runEvaluate(["--model"], run.deps);

    expect(code).toBe(0);
    expect(run.choose).toHaveBeenCalled();
    expect(run.writeBaseline).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(everythingPrinted(run)).not.toContain(SENTINEL);
  });

  it("[6.4] refuses a base URL that is not allowed, with one line and no value printed", async () => {
    const host = randomBytes(6).toString("hex");
    const env = { LLM_API_KEY: SENTINEL, LLM_BASE_URL: `http://${host}.example/x` };
    const run = rig(readText(SET_FILE), env, {});
    answering(run);

    expect(await runEvaluate(["--model"], run.deps)).toBe(1);

    expect(run.err).toHaveBeenCalledTimes(1);
    expect(run.choose).not.toHaveBeenCalled();
    expect(run.writeBaseline).not.toHaveBeenCalled();
    expect(everythingPrinted(run)).not.toContain(host);
    expect(everythingPrinted(run)).not.toContain(SENTINEL);
  });

  it("lets the injected environment win over the settings file", async () => {
    const fromFile = ["file", "key", randomBytes(6).toString("hex")].join("-");
    const run = rig(readText(SET_FILE), { LLM_API_KEY: SENTINEL }, { LLM_API_KEY: fromFile });
    answering(run);

    await runEvaluate(["--model"], run.deps);

    const keys = run.choose.mock.calls.map(([, , , settings]) => settings.apiKey);
    expect(keys.length).toBeGreaterThan(0);
    expect(new Set(keys)).toEqual(new Set([SENTINEL]));
    expect(everythingPrinted(run)).not.toContain(fromFile);
  });

  it("says that the model was not asked, and sends nothing, without a usable LLM", async () => {
    const run = rig(readText(SET_FILE), {}, {});

    expect(await runEvaluate(["--model"], run.deps)).toBe(0);

    expect(linesPrinted(run)).toEqual([NO_LLM_LINE]);
    expect(run.choose).not.toHaveBeenCalled();
    expect(run.writeBaseline).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe("the evaluation never reads the developer's settings by itself", () => {
  const manifest = JSON.parse(readText("package.json")) as { scripts?: Record<string, string> };

  it("runs the script with no flag that loads a settings file", () => {
    expect(manifest.scripts?.["evaluate"]).toBe("node scripts/evaluate.ts");
    expect(manifest.scripts?.["evaluate"]).not.toContain("--env-file");
  });

  it("[6.4] holds no settings path literal, and envFiles only inside modelEnv, with no flag", () => {
    const source = readText("scripts/evaluate.ts");
    const start = source.indexOf("export async function modelEnv");
    const end = source.indexOf("\n}\n", start);
    const settingsPath = new RegExp(`[/"'\`]\\${"."}env\\b`);
    const outside = `${source.slice(0, start)}${source.slice(end)}`
      .split("\n")
      .filter((line) => !/^import\b/.test(line) && !/^\} from /.test(line))
      .join("\n");

    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    expect(source).not.toMatch(settingsPath);
    expect(source).not.toContain("--env-file");
    expect(source.slice(start, end)).toContain("envFiles");
    expect(outside).not.toContain("envFiles");
  });

  it("keeps the pure module free of files, util and the process environment", () => {
    const source = readText("scripts/evaluation.ts");

    expect(source).not.toMatch(/node:fs/);
    expect(source).not.toMatch(/node:util/);
    expect(source).not.toMatch(/process\.env/);
  });

  it("keeps this test free of child processes and settings paths", () => {
    const source = readText("test/evaluation.test.ts");
    const childProcess = new RegExp(`node:child${"_"}process`);
    const settingsPath = new RegExp(`[/"'\`]\\${"."}env\\b`);

    expect(source).not.toMatch(childProcess);
    expect(source).not.toMatch(settingsPath);
  });
});
