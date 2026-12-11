import { readFileSync } from "node:fs";
import { describe, expect, it } from "vite-plus/test";
import {
  bundledCatalog,
  catalogTypes,
  CatalogError,
  missingTools,
  parseCatalog,
  type CodeEntry,
  type ToolEntry,
} from "../src/catalog/load.ts";
import { SOLANA_TYPES } from "../src/catalog/solana.ts";
import type { QuestionType } from "../src/catalog/types.ts";
import { XRPL_TYPES } from "../src/catalog/xrpl.ts";
import { CATALOG_PATH, RECORDED, type RawCatalog } from "./helpers/catalog-record.ts";

type Mutable<T> = { -readonly [K in keyof T]: Mutable<T[K]> };
interface Header {
  schema: string;
  version: number;
  issued_at: string;
  expires_at: string;
}
type Draft = Header & Mutable<RawCatalog>;
type DraftType = Draft["types"][number];

const PREFIX = "The question catalog src/catalog/questions.json is not valid: ";
const MAX_BYTES = 262144;
const HIDDEN_TEXT = "Text must hold no control, hidden or unassigned character";
const NFC_TEXT = "Text must be in NFC form";
const EDGE_TEXT = "Text must not start or end with whitespace";
const PATTERN = /^Invalid string: must match pattern /;
const OPTION = /^Invalid option: expected one of /;

function draft(): Draft {
  return JSON.parse(JSON.stringify(bundledCatalog()));
}

function typeAt(d: Draft, index: number): DraftType {
  const type = d.types[index];
  if (type === undefined) throw new Error(`No type ${index}`);
  return type;
}

/** Two lowercase letters per number, for ids and names that are unique and fit any pattern. */
function letters(n: number): string {
  return String.fromCharCode(97 + Math.floor(n / 26)) + String.fromCharCode(97 + (n % 26));
}

function messageOf(text: string): string {
  try {
    parseCatalog(text);
  } catch (error) {
    if (!(error instanceof CatalogError)) throw error;
    return error.message;
  }
  throw new Error("parseCatalog accepted the text");
}

function refusalOf(d: unknown): string {
  return messageOf(JSON.stringify(d));
}

/** The index of the first recorded type that satisfies the test. */
function indexOf(test: (type: (typeof RECORDED)[number]) => boolean): number {
  const index = RECORDED.findIndex(test);
  if (index < 0) throw new Error("No such recorded type");
  return index;
}

const WITH_INPUTS = indexOf((type) => type.inputs.length > 0);
const WITH_TWO = indexOf((type) => type.inputs.length >= 2);
const WITH_CONVERSIONS = indexOf((type) =>
  type.inputs.some((input) => typeof input.probes["7"]?.value?.[input.name] === "number"),
);

interface Refusal {
  readonly name: string;
  readonly change: (d: Draft) => void;
  /** The zod path as the line prints it. */
  readonly path: string;
  /** A string is zod's own message, asserted whole; a pattern is a message that the design leaves to the schema. */
  readonly problem: string | RegExp;
}

type LineSpec = Pick<Refusal, "path" | "problem">;

function patternProblems(message: string, refusal: LineSpec): string[] {
  const { path, problem } = refusal;
  const rest = message.slice(PREFIX.length);
  const head = `${path}: `;
  const found: string[] = [];
  if (!rest.startsWith(head)) found.push(`path: expected ${head} in ${message}`);
  if (!rest.endsWith(".")) found.push(`no final period: ${message}`);
  if (typeof problem !== "string" && !problem.test(rest.slice(rest.indexOf(": ") + 2, -1))) {
    found.push(`problem: ${message}`);
  }
  return found;
}

/** What is wrong with a refusal line, one entry per mismatch. */
function lineProblems(message: string, refusal: LineSpec): string[] {
  if (!message.startsWith(PREFIX) || message.includes("\n")) return [`not one line: ${message}`];
  if (typeof refusal.problem !== "string") return patternProblems(message, refusal);
  const expected = `${PREFIX}${refusal.path}: ${refusal.problem}.`;
  return message === expected ? [] : [`expected ${expected} but got ${message}`];
}

function expectLine(message: string, refusal: LineSpec): void {
  expect(lineProblems(message, refusal)).toEqual([]);
}

function manyTopics(d: Draft): void {
  const [first] = d.topics;
  if (first === undefined) throw new Error("No topics");
  while (d.topics.length < 33) {
    d.topics.push({ ...first, id: `x${letters(d.topics.length)}` });
  }
}

function manyTypes(d: Draft): void {
  const first = typeAt(d, 0);
  while (d.types.length < 257) {
    d.types.push({ ...first, id: `xrpl.c${letters(d.types.length)}` });
  }
}

function manyInputs(d: Draft): void {
  const type = typeAt(d, WITH_INPUTS);
  const [first] = type.inputs;
  if (first === undefined) throw new Error("No inputs");
  while (type.inputs.length < 17) {
    type.inputs.push({ ...first, name: `extra${letters(type.inputs.length)}` });
  }
}

function manyKeywords(d: Draft): void {
  typeAt(d, 0).keywords.en = Array.from({ length: 25 }, (_, n) => `keyword ${letters(n)}`);
}

function manyFields(d: Draft): void {
  typeAt(d, 0).fields = Array.from({ length: 25 }, (_, n) => `field_${letters(n)}`);
}

function repeated(count: number): string {
  return "a".repeat(count);
}

function atFirstField(value: string): (d: Draft) => void {
  return (d) => {
    typeAt(d, 0).fields[0] = value;
  };
}

const SHAPE_REFUSALS: readonly Refusal[] = [
  {
    name: "schema other than question-catalog/1",
    change: (d) => {
      d.schema = "question-catalog/2";
    },
    path: "schema",
    problem: 'Invalid input: expected "question-catalog/1"',
  },
  {
    name: "0 English examples",
    change: (d) => {
      typeAt(d, 0).examples.en = [];
    },
    path: "types.0.examples.en",
    problem: "Too small: expected array to have >=1 items",
  },
  {
    name: "0 Spanish examples",
    change: (d) => {
      typeAt(d, 0).examples.es = [];
    },
    path: "types.0.examples.es",
    problem: "Too small: expected array to have >=1 items",
  },
  {
    name: "6 English examples",
    change: (d) => {
      typeAt(d, 0).examples.en = ["a", "b", "c", "d", "e", "f"];
    },
    path: "types.0.examples.en",
    problem: "Too big: expected array to have <=5 items",
  },
  {
    name: "6 Spanish examples",
    change: (d) => {
      typeAt(d, 0).examples.es = ["a", "b", "c", "d", "e", "f"];
    },
    path: "types.0.examples.es",
    problem: "Too big: expected array to have <=5 items",
  },
  {
    name: "an example of 161 characters",
    change: (d) => {
      typeAt(d, 0).examples.en[0] = repeated(161);
    },
    path: "types.0.examples.en.0",
    problem: "Too big: expected string to have <=160 characters",
  },
  {
    name: "25 keywords",
    change: manyKeywords,
    path: "types.0.keywords.en",
    problem: "Too big: expected array to have <=24 items",
  },
  {
    name: "a 41-character keyword",
    change: (d) => {
      typeAt(d, 0).keywords.en[0] = repeated(41);
    },
    path: "types.0.keywords.en.0",
    problem: "Too big: expected string to have <=40 characters",
  },
  {
    name: "25 fields",
    change: manyFields,
    path: "types.0.fields",
    problem: "Too big: expected array to have <=24 items",
  },
  {
    name: "a field path of 97 characters",
    change: atFirstField(repeated(97)),
    path: "types.0.fields.0",
    problem: "Too big: expected string to have <=96 characters",
  },
  {
    name: "a field path a..b",
    change: atFirstField("a..b"),
    path: "types.0.fields.0",
    problem: "Field path must be dotted names, each optionally ending in []",
  },
  {
    name: "a field path a.",
    change: atFirstField("a."),
    path: "types.0.fields.0",
    problem: "Field path must be dotted names, each optionally ending in []",
  },
  {
    name: "a field path .a",
    change: atFirstField(".a"),
    path: "types.0.fields.0",
    problem: "Field path must be dotted names, each optionally ending in []",
  },
  {
    name: "a field path a[][]",
    change: atFirstField("a[][]"),
    path: "types.0.fields.0",
    problem: "Field path must be dotted names, each optionally ending in []",
  },
  {
    name: "33 topics",
    change: manyTopics,
    path: "topics",
    problem: "Too big: expected array to have <=32 items",
  },
  {
    name: "257 types",
    change: manyTypes,
    path: "types",
    problem: "Too big: expected array to have <=256 items",
  },
  {
    name: "a duplicate topic id",
    change: (d) => {
      const [first] = d.topics;
      if (first !== undefined) d.topics.push({ ...first });
    },
    path: "topics.6.id",
    problem: "Topic ids must be unique",
  },
  {
    name: "a duplicate type id",
    change: (d) => {
      d.types.push({ ...typeAt(d, 0) });
    },
    path: "types.47.id",
    problem: "Type ids must be unique",
  },
  {
    name: "an input kind outside the 16",
    change: (d) => {
      const [input] = typeAt(d, WITH_INPUTS).inputs;
      if (input !== undefined) input.kind = "not-a-kind";
    },
    path: `types.${WITH_INPUTS}.inputs.0.kind`,
    problem: OPTION,
  },
  {
    name: "a profile outside the 7",
    change: (d) => {
      typeAt(d, 0).profiles[1] = "nobody";
    },
    path: "types.0.profiles.1",
    problem: OPTION,
  },
  {
    name: "a profile listed twice",
    change: (d) => {
      typeAt(d, 0).profiles = ["general", "general"];
    },
    path: "types.0.profiles.1",
    problem: "Profiles must be unique within a type",
  },
  {
    name: "a type id off its pattern",
    change: (d) => {
      typeAt(d, 0).id = "Bad Id!";
    },
    path: "types.0.id",
    problem: PATTERN,
  },
  {
    name: "a topic id off its pattern",
    change: (d) => {
      const [topic] = d.topics;
      if (topic !== undefined) topic.id = "Bad Topic!";
    },
    path: "topics.0.id",
    problem: PATTERN,
  },
  {
    name: "an input name off its pattern",
    change: (d) => {
      const [input] = typeAt(d, WITH_INPUTS).inputs;
      if (input !== undefined) input.name = "Bad Name!";
    },
    path: `types.${WITH_INPUTS}.inputs.0.name`,
    problem: PATTERN,
  },
  {
    name: "a 17th input",
    change: manyInputs,
    path: `types.${WITH_INPUTS}.inputs`,
    problem: "Too big: expected array to have <=16 items",
  },
  {
    name: "two inputs of one name",
    change: (d) => {
      const [first, second] = typeAt(d, WITH_TWO).inputs;
      if (first !== undefined && second !== undefined) second.name = first.name;
    },
    path: `types.${WITH_TWO}.inputs.1.name`,
    problem: "Input names must be unique within a type",
  },
  {
    name: "a type title of 121 characters",
    change: (d) => {
      typeAt(d, 0).title.en = repeated(121);
    },
    path: "types.0.title.en",
    problem: "Too big: expected string to have <=120 characters",
  },
  {
    name: "a topic title of 121 characters",
    change: (d) => {
      const [topic] = d.topics;
      if (topic !== undefined) topic.title.en = repeated(121);
    },
    path: "topics.0.title.en",
    problem: "Too big: expected string to have <=120 characters",
  },
  {
    name: "an input description of 161 characters",
    change: (d) => {
      const [input] = typeAt(d, WITH_INPUTS).inputs;
      if (input !== undefined) input.description.en = repeated(161);
    },
    path: `types.${WITH_INPUTS}.inputs.0.description.en`,
    problem: "Too big: expected string to have <=160 characters",
  },
  {
    name: "version 0",
    change: (d) => {
      d.version = 0;
    },
    path: "version",
    problem: "Too small: expected number to be >=1",
  },
  {
    name: "version 1.5",
    change: (d) => {
      d.version = 1.5;
    },
    path: "version",
    problem: "Invalid input: expected int, received number",
  },
  {
    name: "issued_at with an offset",
    change: (d) => {
      d.issued_at = "2026-01-01T00:00:00+00:00";
    },
    path: "issued_at",
    problem: "Invalid ISO datetime",
  },
  {
    name: "issued_at with no zone",
    change: (d) => {
      d.issued_at = "2026-01-01T00:00:00";
    },
    path: "issued_at",
    problem: "Invalid ISO datetime",
  },
  {
    name: "issued_at off the calendar",
    change: (d) => {
      d.issued_at = "2026-02-30T00:00:00Z";
    },
    path: "issued_at",
    problem: "Invalid ISO datetime",
  },
  {
    name: "expires_at with an offset",
    change: (d) => {
      d.expires_at = "2027-01-01T00:00:00+00:00";
    },
    path: "expires_at",
    problem: "Invalid ISO datetime",
  },
  {
    name: "expires_at equal to issued_at",
    change: (d) => {
      d.issued_at = "2026-06-01T00:00:00Z";
      d.expires_at = "2026-06-01T00:00:00Z";
    },
    path: "expires_at",
    problem: "Expiry must be after the issue date",
  },
  {
    name: "expires_at before issued_at",
    change: (d) => {
      d.issued_at = "2026-06-01T00:00:00Z";
      d.expires_at = "2026-05-31T23:59:59Z";
    },
    path: "expires_at",
    problem: "Expiry must be after the issue date",
  },
  {
    name: "a network that is not the id prefix",
    change: (d) => {
      typeAt(d, 0).network = "solana";
      typeAt(d, 0).tool = "solana_fee";
    },
    path: "types.0.network",
    problem: "Network must be the prefix of the id",
  },
  {
    name: "a tool whose prefix is not the network",
    change: (d) => {
      typeAt(d, 0).tool = "solana_fee";
    },
    path: "types.0.tool",
    problem: "Tool must start with the network",
  },
  {
    name: "conversions naming an undeclared input",
    change: (d) => {
      typeAt(d, WITH_CONVERSIONS).conversions = { numbers: ["ghostinput"] };
    },
    path: `types.${WITH_CONVERSIONS}.conversions.numbers.0`,
    problem: "Conversions must name declared inputs",
  },
  {
    name: "a topic that is not in topics",
    change: (d) => {
      typeAt(d, 0).topic = "nowhere";
    },
    path: "types.0.topic",
    problem: "Topic must be listed in topics",
  },
];

const BREAKERS: readonly [string, number][] = [
  ["a zero-width space U+200B", 0x200b],
  ["a right-to-left override U+202E", 0x202e],
  ["a line break", 0x0a],
  ["a line separator U+2028", 0x2028],
  ["a paragraph separator U+2029", 0x2029],
  ["a bidi isolate U+2066", 0x2066],
  ["a private-use character U+E000", 0xe000],
  ["an unassigned character U+0378", 0x0378],
  ["a NUL control", 0x00],
  ["a lone high surrogate U+D800", 0xd800],
  ["a lone low surrogate U+DC00", 0xdc00],
];

function badText(change: (d: Draft, text: string) => void, text: string): string {
  const d = draft();
  change(d, text);
  return refusalOf(d);
}

const TEXT_PLACES: readonly (readonly [string, string, (d: Draft, text: string) => void])[] = [
  [
    "a type title",
    "types.0.title.en",
    (d, text) => {
      typeAt(d, 0).title.en = text;
    },
  ],
  [
    "a Spanish type title",
    "types.0.title.es",
    (d, text) => {
      typeAt(d, 0).title.es = text;
    },
  ],
  [
    "a keyword",
    "types.0.keywords.es.0",
    (d, text) => {
      typeAt(d, 0).keywords.es[0] = text;
    },
  ],
  [
    "an example",
    "types.0.examples.en.0",
    (d, text) => {
      typeAt(d, 0).examples.en[0] = text;
    },
  ],
  [
    "a topic title",
    "topics.0.title.es",
    (d, text) => {
      const [topic] = d.topics;
      if (topic !== undefined) topic.title.es = text;
    },
  ],
  [
    "an input description",
    `types.${WITH_INPUTS}.inputs.0.description.es`,
    (d, text) => {
      const [input] = typeAt(d, WITH_INPUTS).inputs;
      if (input !== undefined) input.description.es = text;
    },
  ],
];

describe("Bundled catalog passes its check", () => {
  it("holds the 47 types, 32 XRPL then 15 Solana, in the recorded order", () => {
    const file = bundledCatalog();
    expect(file.schema).toBe("question-catalog/1");
    expect(file.types).toHaveLength(47);
    expect(file.types.map((type) => type.id)).toEqual(RECORDED.map((type) => type.id));
    expect(file.types.filter((type) => type.network === "xrpl")).toHaveLength(32);
    expect(file.types.filter((type) => type.network === "solana")).toHaveLength(15);
  });

  it("holds one to five examples per language for every type", () => {
    const counts = bundledCatalog().types.flatMap((type) => [
      type.examples.en.length,
      type.examples.es.length,
    ]);
    expect(counts.every((count) => count >= 1 && count <= 5)).toBe(true);
  });

  it("is the result of checking the file's own text, within the size cap", () => {
    const text = readFileSync(CATALOG_PATH, "utf8");
    expect(Buffer.byteLength(text)).toBeLessThanOrEqual(MAX_BYTES);
    expect(parseCatalog(text)).toEqual(bundledCatalog());
  });

  it("has an expiry after its issue date and version 2", () => {
    const file = bundledCatalog();
    expect(file.version).toBe(2);
    expect(Date.parse(file.expires_at)).toBeGreaterThan(Date.parse(file.issued_at));
  });
});

describe("Catalog with an unknown member is refused", () => {
  const unknown = (key: string): string => `unknown member ${key}`;

  it.each(["routes", "prepares", "price"])("refuses a type that also holds %s", (key) => {
    const d = draft();
    d.types[0] = Object.assign({}, typeAt(d, 0), { [key]: key === "routes" ? ["/v1/x"] : true });
    expect(refusalOf(d)).toBe(`${PREFIX}types.0: ${unknown(key)}.`);
  });

  it("refuses a top-level member that the shape does not list", () => {
    expect(refusalOf(Object.assign({}, draft(), { extra: 1 }))).toBe(
      `${PREFIX}(root): ${unknown("extra")}.`,
    );
  });

  it("refuses an unknown member of a nested object", () => {
    const d = draft();
    const type = typeAt(d, 0);
    type.title = Object.assign({}, type.title, { fr: "Frais" });
    expect(refusalOf(d)).toBe(`${PREFIX}types.0.title: ${unknown("fr")}.`);
  });

  it("refuses a member named __proto__ in a type, built as JSON text", () => {
    const text = JSON.stringify(draft()).replace(
      '"types":[{',
      '"types":[{"__proto__":{"polluted":true},',
    );
    expect(text).toContain('"__proto__"');
    expect(messageOf(text)).toBe(`${PREFIX}types.0: ${unknown("__proto__")}.`);
    expect(Object.hasOwn(Object.prototype, "polluted")).toBe(false);
  });

  it("refuses a top-level member named __proto__, built as JSON text", () => {
    const text = JSON.stringify(draft()).replace(/^\{/, '{"__proto__":{"polluted":true},');
    expect(messageOf(text)).toBe(`${PREFIX}(root): ${unknown("__proto__")}.`);
    expect(Object.hasOwn(Object.prototype, "polluted")).toBe(false);
  });

  it("names the first of several unknown members, in file order", () => {
    expect(refusalOf(Object.assign({}, draft(), { zeta: 1, alpha: 2 }))).toBe(
      `${PREFIX}(root): ${unknown("zeta")}.`,
    );
  });

  it("shows an unknown member name of 100 characters as its first 64 followed by ...", () => {
    const key = "k".repeat(100);
    const message = refusalOf(Object.assign({}, draft(), { [key]: 1 }));
    expect(message).toBe(`${PREFIX}(root): unknown member ${"k".repeat(64)}....`);
    expect(message).not.toContain("k".repeat(65));
  });

  it("shows an unknown member name of 64 characters in full", () => {
    const key = "k".repeat(64);
    expect(refusalOf(Object.assign({}, draft(), { [key]: 1 }))).toBe(
      `${PREFIX}(root): unknown member ${key}.`,
    );
  });

  it("shows an unknown member name escaped on one line, as printableLine does", () => {
    const key = `a${String.fromCodePoint(0x1b)}b\nc${String.fromCodePoint(0x202e)}d`;
    const text = JSON.stringify(draft()).replace(/^\{/, `{${JSON.stringify(key)}:1,`);
    const message = messageOf(text);
    expect(message).toBe(`${PREFIX}(root): unknown member a\\u001bb c\\u202ed.`);
    for (const code of [0x1b, 0x0a, 0x202e]) {
      expect(message).not.toContain(String.fromCodePoint(code));
    }
  });

  it("leaves no lone surrogate when the shortened name cuts an emoji in two", () => {
    const key = `${"k".repeat(63)}${String.fromCodePoint(0x1f600)}more text`;
    const text = JSON.stringify(draft()).replace(/^\{/, `{${JSON.stringify(key)}:1,`);
    const message = messageOf(text);
    expect(/\p{Cs}/u.test(message)).toBe(false);
    expect(message.endsWith("\uFFFD....")).toBe(true);
  });

  it("never uses zod's own wording for an unknown member", () => {
    const message = refusalOf(Object.assign({}, draft(), { extra: 1 }));
    expect(message).not.toMatch(/Unrecognized key/i);
  });
});

describe("Catalog text that breaks the text rule is refused", () => {
  const PLACE_CASES = TEXT_PLACES.flatMap(([place, path, change]) =>
    BREAKERS.map(([what, codePoint]) => [place, what, path, change, codePoint] as const),
  );

  it.each(PLACE_CASES)("refuses %s that holds %s", (_place, _what, path, change, codePoint) => {
    const message = badText(change, `a${String.fromCodePoint(codePoint)}b`);
    expectLine(message, { path, problem: HIDDEN_TEXT });
  });

  it.each([
    ["starts with a space", " Fee", EDGE_TEXT],
    ["ends with a space", "Fee ", EDGE_TEXT],
    ["starts with a tab", "\tFee", HIDDEN_TEXT],
    ["is not in NFC", `Cafe${String.fromCodePoint(0x301)}`, NFC_TEXT],
    ["holds a lone surrogate", `Fee${String.fromCharCode(0xd800)}x`, HIDDEN_TEXT],
  ])("refuses a title that %s", (_what, text, problem) => {
    expectLine(
      badText((d, value) => {
        typeAt(d, 0).title.en = value;
      }, text),
      { path: "types.0.title.en", problem },
    );
  });

  it("refuses a title longer than 120 characters with the length message", () => {
    const message = badText((d, text) => {
      typeAt(d, 0).title.en = text;
    }, repeated(121));
    expect(message).toBe(
      `${PREFIX}types.0.title.en: Too big: expected string to have <=120 characters.`,
    );
  });

  it("accepts a title of exactly 120 characters, and the same text composed in NFC", () => {
    const d = draft();
    typeAt(d, 0).title.en = repeated(120);
    typeAt(d, 1).title.en = `Caf${String.fromCodePoint(0xe9)}`;
    expect(parseCatalog(JSON.stringify(d)).types[0]?.title.en).toHaveLength(120);
  });
});

describe("Catalog shape rules are refused", () => {
  it.each(SHAPE_REFUSALS.map((refusal) => [refusal.name, refusal] as const))(
    "refuses %s with one line",
    (_name, refusal) => {
      const d = draft();
      refusal.change(d);
      expectLine(refusalOf(d), refusal);
    },
  );

  it("accepts the bundled catalog with each cap exactly met", () => {
    const d = draft();
    typeAt(d, 0).examples.en = ["a", "b", "c", "d", "e"];
    typeAt(d, 0).keywords.en = Array.from({ length: 24 }, (_, n) => `keyword ${letters(n)}`);
    typeAt(d, 0).keywords.en[0] = repeated(40);
    typeAt(d, 0).fields = Array.from({ length: 24 }, (_, n) => `field_${letters(n)}`);
    typeAt(d, 0).fields[0] = `${repeated(94)}[]`;
    expect(() => parseCatalog(JSON.stringify(d))).not.toThrow();
  });

  it("accepts the paths of the field pattern, including nested and array parts", () => {
    const d = draft();
    typeAt(d, 0).fields = ["a", "a.b", "a[].b", "a_1.b_2[]", "_x"];
    expect(() => parseCatalog(JSON.stringify(d))).not.toThrow();
  });

  it("reports only the first issue when a copy breaks two rules", () => {
    const d = draft();
    d.version = 0;
    typeAt(d, 0).title.en = repeated(121);
    const message = refusalOf(d);
    expect(message).toBe(`${PREFIX}version: Too small: expected number to be >=1.`);
  });

  it("refuses a root that is not an object", () => {
    expect(messageOf("null")).toBe(
      `${PREFIX}(root): Invalid input: expected object, received null.`,
    );
  });
});

describe("Catalog size and syntax", () => {
  const body = JSON.stringify(bundledCatalog());
  const padded = (bytes: number): string => body + " ".repeat(bytes - Buffer.byteLength(body));

  it("passes the size check at exactly 262144 bytes", () => {
    const text = padded(MAX_BYTES);
    expect(Buffer.byteLength(text)).toBe(MAX_BYTES);
    expect(parseCatalog(text).types).toHaveLength(47);
  });

  it("refuses 262145 bytes with a line that names only the size", () => {
    const text = padded(MAX_BYTES + 1);
    expect(Buffer.byteLength(text)).toBe(MAX_BYTES + 1);
    expect(messageOf(text)).toBe(`${PREFIX}(root): larger than 262144 bytes.`);
  });

  it("refuses an oversized text before it parses it", () => {
    expect(messageOf("x".repeat(MAX_BYTES + 1))).toBe(`${PREFIX}(root): larger than 262144 bytes.`);
  });

  it("counts bytes, not characters", () => {
    const text = "é".repeat(MAX_BYTES / 2 + 1);
    expect(text.length).toBeLessThan(MAX_BYTES);
    expect(Buffer.byteLength(text)).toBe(MAX_BYTES + 2);
    expect(messageOf(text)).toBe(`${PREFIX}(root): larger than 262144 bytes.`);
  });

  it("refuses text that is not JSON with a line that holds nothing of the text", () => {
    const message = messageOf("{ not json hidden-marker-text");
    expect(message).toBe(`${PREFIX}(root): not valid JSON.`);
    expect(message).not.toContain("hidden-marker-text");
  });

  it("refuses an empty text as not valid JSON", () => {
    expect(messageOf("")).toBe(`${PREFIX}(root): not valid JSON.`);
  });

  it("builds no question type from a refused text", () => {
    expect(() => parseCatalog("{")).toThrow(CatalogError);
  });
});

describe("Type without code", () => {
  const file = bundledCatalog();
  const own = (network: "xrpl" | "solana") => file.types.filter((type) => type.network === network);

  function maps(network: "xrpl" | "solana"): {
    code: Record<string, CodeEntry>;
    tools: Record<string, ToolEntry>;
  } {
    const types = own(network);
    return {
      code: Object.fromEntries(types.map((type) => [type.id, { conclude: () => "" }])),
      tools: Object.fromEntries(types.map((type) => [type.tool, { routes: [`/v1/${network}/x`] }])),
    };
  }

  function withExtraType(tool?: string): ReturnType<typeof parseCatalog> {
    const d = draft();
    d.types.splice(1, 0, {
      ...typeAt(d, 0),
      id: "xrpl.extra_type",
      tool: tool ?? typeAt(d, 0).tool,
    });
    return parseCatalog(JSON.stringify(d));
  }

  function failureOf(run: () => unknown): string {
    try {
      run();
    } catch (error) {
      if (!(error instanceof CatalogError)) throw error;
      return error.message;
    }
    throw new Error("catalogTypes built the types");
  }

  it("builds the 15 Solana types of the file", () => {
    const solana = maps("solana");
    expect(catalogTypes(file, "solana", solana.code, solana.tools)).toHaveLength(15);
  });

  it("builds the 32 XRPL types of the file, in order, with the new members", () => {
    const xrpl = maps("xrpl");
    const built = catalogTypes(file, "xrpl", xrpl.code, xrpl.tools);
    expect(built.map((type) => type.id)).toEqual(own("xrpl").map((type) => type.id));
  });

  it("gives the first built type the topic, titles and examples of its file entry", () => {
    const xrpl = maps("xrpl");
    const built = catalogTypes(file, "xrpl", xrpl.code, xrpl.tools);
    const first = built.at(0);
    const entry = own("xrpl").at(0);
    if (first === undefined || entry === undefined) throw new Error("No first type");
    expect([first.topic, first.titles, first.title, first.examples]).toEqual([
      entry.topic,
      entry.title,
      entry.title.en,
      entry.examples,
    ]);
  });

  it("builds every type of both networks with the file's topic, titles, examples and descriptions", () => {
    const built = (["xrpl", "solana"] as const).flatMap((network) => {
      const { code, tools } = maps(network);
      return catalogTypes(file, network, code, tools);
    });
    const shape = (type: {
      id: string;
      topic: string;
      titles: unknown;
      title: string;
      examples: unknown;
      inputs: readonly { name: string; descriptions: unknown; description: string }[];
    }) => [
      type.id,
      type.topic,
      type.titles,
      type.title,
      type.examples,
      type.inputs.map((input) => [input.name, input.descriptions, input.description]),
    ];
    const expected = file.types.map((entry) =>
      shape({
        id: entry.id,
        topic: entry.topic,
        titles: entry.title,
        title: entry.title.en,
        examples: entry.examples,
        inputs: entry.inputs.map((input) => ({
          name: input.name,
          descriptions: input.description,
          description: input.description.en,
        })),
      }),
    );
    expect(built.map(shape)).toEqual(expected);
  });

  it("refuses a type whose id has no conclusion code", () => {
    const { code, tools } = maps("xrpl");
    expect(failureOf(() => catalogTypes(withExtraType(), "xrpl", code, tools))).toBe(
      `${PREFIX}xrpl.extra_type: no conclusion code.`,
    );
  });

  it("refuses the first type that lost its code entry, by id", () => {
    const { code, tools } = maps("xrpl");
    const id = own("xrpl")[0]?.id ?? "";
    delete code[id];
    expect(failureOf(() => catalogTypes(file, "xrpl", code, tools))).toBe(
      `${PREFIX}${id}: no conclusion code.`,
    );
  });

  it("refuses code for a type that the catalog does not hold", () => {
    const { code, tools } = maps("xrpl");
    code["xrpl.ghost"] = { conclude: () => "" };
    expect(failureOf(() => catalogTypes(file, "xrpl", code, tools))).toBe(
      `${PREFIX}xrpl.ghost: no catalog type.`,
    );
  });

  it("refuses a type whose tool has no tool entry", () => {
    const { code, tools } = maps("xrpl");
    code["xrpl.extra_type"] = { conclude: () => "" };
    expect(
      failureOf(() => catalogTypes(withExtraType("xrpl_extra_tool"), "xrpl", code, tools)),
    ).toBe(`${PREFIX}xrpl.extra_type: no tool entry.`);
  });

  it("refuses a tool entry that no type uses", () => {
    const { code, tools } = maps("xrpl");
    tools["xrpl_ghost"] = { routes: ["/v1/xrpl/ghost"] };
    expect(failureOf(() => catalogTypes(file, "xrpl", code, tools))).toBe(
      `${PREFIX}xrpl_ghost: no catalog type.`,
    );
  });

  it("checks the entries of the other network against that network only", () => {
    const xrpl = maps("xrpl");
    const solana = maps("solana");
    const mixed = { ...xrpl.code, ...solana.code };
    expect(failureOf(() => catalogTypes(file, "solana", mixed, solana.tools))).toMatch(
      /: no catalog type\.$/,
    );
  });
});

describe("[5.2a] Tool that the kit does not have: missingTools", () => {
  const ALL: readonly QuestionType[] = [...XRPL_TYPES, ...SOLANA_TYPES];
  const toolsOf = (types: readonly QuestionType[]): string[] =>
    types.flatMap((type) => type.plan.map((step) => step.tool));

  /** A fake kit map that holds the tools of the types, each with a fake value, but those left out. */
  function mapOf(
    types: readonly QuestionType[],
    left: readonly string[] = [],
  ): Record<string, unknown> {
    const kept = toolsOf(types).filter((tool) => !left.includes(tool));
    return Object.fromEntries(kept.map((tool) => [tool, { fake: tool }]));
  }

  function nth(types: readonly QuestionType[], index: number): string {
    const tool = toolsOf(types)[index];
    if (tool === undefined) throw new Error(`No tool ${index}`);
    return tool;
  }

  it("[5.2a] finds no tool missing when each kit map holds its network's tools", () => {
    const maps = { xrpl: mapOf(XRPL_TYPES), solana: mapOf(SOLANA_TYPES) };

    expect(missingTools(ALL, maps)).toEqual([]);
  });

  it("[5.2a] finds no tool missing when a kit map holds more tools than the catalog names", () => {
    const maps = {
      xrpl: { ...mapOf(XRPL_TYPES), xrpl_extra_tool: {} },
      solana: { ...mapOf(SOLANA_TYPES), solana_extra_tool: {} },
    };

    expect(missingTools(ALL, maps)).toEqual([]);
  });

  it("[5.2a] names the one tool that its kit map lacks", () => {
    const tool = nth(XRPL_TYPES, 3);
    const maps = { xrpl: mapOf(XRPL_TYPES, [tool]), solana: mapOf(SOLANA_TYPES) };

    expect(missingTools(ALL, maps)).toEqual([tool]);
  });

  it("[5.2a] names the missing tools of both networks in catalog order", () => {
    const solanaTool = nth(SOLANA_TYPES, 0);
    const late = nth(XRPL_TYPES, 20);
    const early = nth(XRPL_TYPES, 2);
    const maps = {
      xrpl: mapOf(XRPL_TYPES, [late, early]),
      solana: mapOf(SOLANA_TYPES, [solanaTool]),
    };

    expect(missingTools(ALL, maps)).toEqual([early, late, solanaTool]);
  });

  it("[5.2a] looks for a type's tool in its own network's map only", () => {
    const tool = nth(SOLANA_TYPES, 4);
    const maps = {
      xrpl: { ...mapOf(XRPL_TYPES), [tool]: {} },
      solana: mapOf(SOLANA_TYPES, [tool]),
    };

    expect(missingTools(ALL, maps)).toEqual([tool]);
  });

  it("[5.2b] reports a tool that two types share, and that its kit map lacks, once", () => {
    const [first] = XRPL_TYPES;
    if (first === undefined) throw new Error("No XRPL type");
    // A second type made in the test with the same tool as the first.
    const twin: QuestionType = { ...first, id: `${first.id}_twin` };
    const tool = nth([first], 0);
    const maps = { xrpl: mapOf(XRPL_TYPES, [tool]), solana: mapOf(SOLANA_TYPES) };

    expect(twin.plan.map((step) => step.tool)).toContain(tool);
    expect(missingTools([first, twin], maps)).toEqual([tool]);
    expect(missingTools([twin, ...ALL], maps)).toEqual([tool]);
  });

  it("[5.2a] checks only the given types", () => {
    const tool = nth(SOLANA_TYPES, 1);
    const maps = { xrpl: mapOf(XRPL_TYPES), solana: mapOf(SOLANA_TYPES, [tool]) };

    expect(missingTools(XRPL_TYPES, maps)).toEqual([]);
  });
});
