import { readFileSync } from "node:fs";
import { readFixture } from "./helpers/fixture-file.ts";
import { describe, expect, it } from "vite-plus/test";
import { SOLANA_TYPES } from "../src/catalog/solana.ts";
import type { QuestionType } from "../src/catalog/types.ts";
import { XRPL_TYPES } from "../src/catalog/xrpl.ts";

/*
 * Every recorded response must have the shape of its route's 200 answer. The schemas are those
 * of the API's description (version 0.38.0), cut down to the 200 answer of each data route in
 * `fixtures/response-schemas.json`. The checker below knows only the keywords that file uses
 * (the first test fails when it holds another): $ref, type, properties, required, items,
 * enum, pattern, minimum, maximum, exclusiveMinimum, additionalProperties and anyOf.
 * The three composite kit tools are not routes; they are checked against the kit's own result
 * types, and the readiness each holds against its route's schema.
 */

type Json = unknown;
type Node = Readonly<Record<string, unknown>>;

interface SchemaFile {
  readonly source: string;
  readonly routes: Readonly<Record<string, Node>>;
  readonly components: Readonly<Record<string, Node>>;
}

interface Routes {
  readonly xrpl: readonly string[];
  readonly solana: readonly string[];
}

const read = (path: string): unknown =>
  JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8"));

const FILE = read("./fixtures/response-schemas.json") as SchemaFile;
const ROUTES = read("./fixtures/routes.json") as Routes;

const KEYWORDS: ReadonlySet<string> = new Set([
  "$ref",
  "type",
  "properties",
  "required",
  "items",
  "enum",
  "pattern",
  "minimum",
  "maximum",
  "exclusiveMinimum",
  "additionalProperties",
  "anyOf",
]);

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const asNode = (value: unknown): Node => (isRecord(value) ? value : {});

function resolve(schema: Node): Node {
  const ref = schema["$ref"];
  if (typeof ref !== "string") return schema;
  return resolve(asNode(FILE.components[ref.slice("#/components/".length)]));
}

// The checker.

const TYPE_TESTS: Readonly<Record<string, (value: Json) => boolean>> = {
  null: (value) => value === null,
  string: (value) => typeof value === "string",
  boolean: (value) => typeof value === "boolean",
  number: (value) => typeof value === "number",
  integer: (value) => Number.isInteger(value),
  array: (value) => Array.isArray(value),
  object: (value) => isRecord(value),
};

const typesOf = (schema: Node): readonly string[] => {
  const type = schema["type"];
  if (typeof type === "string") return [type];
  return Array.isArray(type) ? (type as readonly string[]) : [];
};

function typeIssues(value: Json, schema: Node, at: string): readonly string[] {
  const types = typesOf(schema);
  if (types.length === 0 || types.some((type) => TYPE_TESTS[type]?.(value) === true)) return [];
  return [`${at}: expected ${types.join(" or ")}`];
}

function enumIssues(value: Json, schema: Node, at: string): readonly string[] {
  const allowed = schema["enum"];
  if (!Array.isArray(allowed) || allowed.includes(value)) return [];
  return [`${at}: not one of ${allowed.join(", ")}`];
}

function patternIssues(value: Json, schema: Node, at: string): readonly string[] {
  const pattern = schema["pattern"];
  if (typeof pattern !== "string" || typeof value !== "string") return [];
  return new RegExp(pattern).test(value) ? [] : [`${at}: does not match the pattern`];
}

function rangeIssues(value: Json, schema: Node, at: string): readonly string[] {
  if (typeof value !== "number") return [];
  const { minimum, maximum, exclusiveMinimum } = schema;
  const issues: string[] = [];
  if (typeof minimum === "number" && value < minimum) issues.push(`${at}: below ${minimum}`);
  if (typeof maximum === "number" && value > maximum) issues.push(`${at}: above ${maximum}`);
  if (typeof exclusiveMinimum === "number" && value <= exclusiveMinimum) {
    issues.push(`${at}: not above ${exclusiveMinimum}`);
  }
  return issues;
}

function propertyIssues(value: Readonly<Record<string, unknown>>, schema: Node, at: string) {
  const properties = asNode(schema["properties"]);
  const extra = schema["additionalProperties"];
  return Object.entries(value).flatMap(([key, member]) => {
    if (Object.hasOwn(properties, key))
      return issuesOf(member, asNode(properties[key]), `${at}.${key}`);
    return isRecord(extra) ? issuesOf(member, extra, `${at}.${key}`) : [];
  });
}

function objectIssues(value: Json, schema: Node, at: string): readonly string[] {
  if (!isRecord(value)) return [];
  const required = Array.isArray(schema["required"]) ? (schema["required"] as string[]) : [];
  const missing = required.filter((key) => !Object.hasOwn(value, key));
  return [...missing.map((key) => `${at}: missing ${key}`), ...propertyIssues(value, schema, at)];
}

function arrayIssues(value: Json, schema: Node, at: string): readonly string[] {
  if (!Array.isArray(value) || !isRecord(schema["items"])) return [];
  const items = schema["items"];
  return value.flatMap((item, index) => issuesOf(item, items, `${at}[${index}]`));
}

function anyOfIssues(value: Json, schema: Node, at: string): readonly string[] {
  const branches = schema["anyOf"];
  if (!Array.isArray(branches)) return [];
  const found = branches.map((branch) => issuesOf(value, asNode(branch), at));
  if (found.some((issues) => issues.length === 0)) return [];
  const closest = found.toSorted((a, b) => a.length - b.length)[0] ?? [];
  return [`${at}: no branch of anyOf holds`, ...closest];
}

/** What is wrong with a value against a schema, as lines; none when it follows the schema. */
function issuesOf(value: Json, schema: Node, at = "$"): readonly string[] {
  const node = resolve(schema);
  return [
    ...typeIssues(value, node, at),
    ...enumIssues(value, node, at),
    ...patternIssues(value, node, at),
    ...rangeIssues(value, node, at),
    ...objectIssues(value, node, at),
    ...arrayIssues(value, node, at),
    ...anyOfIssues(value, node, at),
  ];
}

/** The keywords of a schema tree that the checker does not know. */
function unknownKeywords(schema: Json, at: string): readonly string[] {
  if (!isRecord(schema)) return [];
  const own = Object.keys(schema)
    .filter((key) => !KEYWORDS.has(key))
    .map((key) => `${at}: ${key}`);
  const properties = Object.entries(asNode(schema["properties"])).flatMap(([key, child]) =>
    unknownKeywords(child, `${at}.${key}`),
  );
  const branches = (Array.isArray(schema["anyOf"]) ? schema["anyOf"] : []).flatMap((child) =>
    unknownKeywords(child, `${at}|`),
  );
  return [
    ...own,
    ...properties,
    ...branches,
    ...unknownKeywords(schema["items"], `${at}[]`),
    ...unknownKeywords(schema["additionalProperties"], `${at}{}`),
  ];
}

// The fixtures.

interface Fixture {
  readonly steps: readonly unknown[];
}

const ALL_TYPES: readonly QuestionType[] = [...XRPL_TYPES, ...SOLANA_TYPES];

const fixtureOf = (type: QuestionType): Fixture =>
  readFixture(
    new URL(`./fixtures/responses/${type.network}/${type.id.split(".")[1]}.json`, import.meta.url),
  ) as Fixture;

/** The kit tools that return a result of their own, made of several routes. */
const COMPOSITE_TOOLS: ReadonlySet<string> = new Set([
  "xrpl_dex_quote",
  "xrpl_prepare_payment",
  "solana_prepare_transfer",
]);

const routeSchema = (route: string): Node => asNode(FILE.routes[route]);

/** The schema at a path of properties below a route's answer; `[]` marks the items of an array. */
function below(route: string, ...path: readonly string[]): Node {
  return path.reduce<Node>((schema, key) => {
    const node = resolve(schema);
    if (key === "[]") return asNode(node["items"]);
    return asNode(asNode(node["properties"])[key]);
  }, routeSchema(route));
}

const issuesAgainst = (value: unknown, schema: Node): readonly string[] => issuesOf(value, schema);

const memberOf = (value: unknown, key: string): unknown =>
  isRecord(value) ? value[key] : undefined;

const UNSIGNED_SHAPE: Node = {
  type: "object",
  required: ["TransactionType", "Account", "Destination", "Fee"],
  properties: {
    TransactionType: { type: "string" },
    Account: { type: "string" },
    Destination: { type: "string" },
    Fee: { type: "string", pattern: "^\\d+$" },
  },
};

/** Mirrors `DexQuote` of the kit: the venues and the meta are those of the slippage route. */
const DEX_QUOTE_SHAPE: Node = {
  type: "object",
  required: [
    "base",
    "quote",
    "amount",
    "filled",
    "partial",
    "insufficientLiquidity",
    "bestVenue",
    "ammStatus",
    "avgPrice",
    "slippagePct",
    "venues",
    "meta",
  ],
  properties: {
    base: { type: "string" },
    quote: { type: "string" },
    amount: { type: "string" },
    filled: { type: "string" },
    partial: { type: "boolean" },
    insufficientLiquidity: { type: "boolean" },
    bestVenue: { type: ["string", "null"] },
    ammStatus: { type: "string" },
    avgPrice: { type: ["string", "null"] },
    slippagePct: { type: ["string", "null"] },
  },
};

/** Mirrors `PreparedPayment` of the kit: the readiness and the meta are those of the readiness route. */
const PREPARED_PAYMENT_SHAPE: Node = {
  type: "object",
  required: ["transaction", "readiness", "path", "fee", "meta"],
  properties: {
    transaction: UNSIGNED_SHAPE,
    fee: {
      type: "object",
      required: ["tier", "drops", "congestionBand"],
      properties: {
        tier: { type: "string" },
        drops: { type: "string", pattern: "^\\d+$" },
        congestionBand: { type: "string" },
      },
    },
  },
};

/** Mirrors `PreparedTransfer` of the kit: the readiness and the meta are those of the readiness route. */
const PREPARED_TRANSFER_SHAPE: Node = {
  type: "object",
  required: ["transaction", "readiness", "ataCreation", "meta"],
  properties: {
    transaction: {
      type: "object",
      required: ["feePayer", "recentBlockhash", "instructions"],
      properties: {
        feePayer: { type: "string" },
        recentBlockhash: { type: "null" },
        instructions: {
          type: "array",
          items: {
            type: "object",
            required: ["programAddress", "accounts", "data"],
            properties: {
              programAddress: { type: "string" },
              accounts: { type: "array", items: { type: "object" } },
              data: { type: "string" },
            },
          },
        },
      },
    },
    ataCreation: {
      type: "object",
      required: ["required", "lamports"],
      properties: { required: { type: "boolean" }, lamports: { type: ["string", "null"] } },
    },
  },
};

const SLIPPAGE = "/v1/xrpl/slippage";
const XRPL_READINESS = "/v1/xrpl/payment-readiness";
const SOLANA_READINESS = "/v1/solana/transfer-readiness";

function dexQuoteIssues(result: unknown): readonly string[] {
  return [
    ...issuesAgainst(result, DEX_QUOTE_SHAPE),
    ...issuesAgainst(
      memberOf(memberOf(result, "venues"), "clob"),
      below(SLIPPAGE, "venues", "clob"),
    ),
    ...issuesAgainst(memberOf(memberOf(result, "venues"), "amm"), below(SLIPPAGE, "venues", "amm")),
    ...issuesAgainst(memberOf(result, "meta"), below(SLIPPAGE, "meta")),
  ];
}

function preparedPaymentIssues(result: unknown): readonly string[] {
  const path = memberOf(result, "path");
  const alternative = below("/v1/xrpl/paths", "alternatives", "[]");
  return [
    ...issuesAgainst(result, PREPARED_PAYMENT_SHAPE),
    ...issuesAgainst(memberOf(result, "readiness"), routeSchema(XRPL_READINESS)),
    ...issuesAgainst(memberOf(result, "meta"), below(XRPL_READINESS, "meta")),
    ...(path === null ? [] : issuesAgainst(path, alternative)),
  ];
}

function preparedTransferIssues(result: unknown): readonly string[] {
  return [
    ...issuesAgainst(result, PREPARED_TRANSFER_SHAPE),
    ...issuesAgainst(memberOf(result, "readiness"), routeSchema(SOLANA_READINESS)),
    ...issuesAgainst(memberOf(result, "meta"), below(SOLANA_READINESS, "meta")),
  ];
}

const COMPOSITE_CHECKS: Readonly<Record<string, (result: unknown) => readonly string[]>> = {
  xrpl_dex_quote: dexQuoteIssues,
  xrpl_prepare_payment: preparedPaymentIssues,
  solana_prepare_transfer: preparedTransferIssues,
};

function stepIssues(type: QuestionType, index: number, result: unknown): readonly string[] {
  const step = type.plan[index];
  if (step === undefined) return [`no plan step ${index}`];
  const composite = COMPOSITE_CHECKS[step.tool];
  if (composite !== undefined) return composite(result);
  const [route, ...others] = step.routes;
  if (route === undefined || others.length > 0) return [`${step.tool}: not a single route`];
  return Object.hasOwn(FILE.routes, route)
    ? issuesAgainst(result, routeSchema(route))
    : [`${route}: no schema`];
}

describe("Response schemas", () => {
  it("come from the API description of the routes in the route list", () => {
    expect(FILE.source).toBe("openapi 0.38.0");
    expect(Object.keys(FILE.routes).toSorted()).toEqual(
      [...ROUTES.xrpl, ...ROUTES.solana].toSorted(),
    );
  });

  it("use only the keywords that the checker knows", () => {
    const routes = Object.entries(FILE.routes).flatMap(([route, schema]) =>
      unknownKeywords(schema, route),
    );
    const components = Object.entries(FILE.components).flatMap(([name, schema]) =>
      unknownKeywords(schema, name),
    );

    expect([...routes, ...components]).toEqual([]);
  });

  it("refer only to components that the file holds", () => {
    const refs = [...JSON.stringify(FILE).matchAll(/"\$ref":\s*"#\/components\/([^"]+)"/g)].map(
      (match) => match[1] ?? "",
    );

    expect(refs.length).toBeGreaterThan(0);
    expect(refs.filter((name) => !Object.hasOwn(FILE.components, name))).toEqual([]);
  });
});

describe("The checker", () => {
  const fee = routeSchema("/v1/xrpl/fee");
  const valid = (fixtureOf(XRPL_TYPES[0] as QuestionType).steps[0] ?? {}) as Record<
    string,
    unknown
  >;

  it("accepts a recorded answer", () => {
    expect(issuesOf(valid, fee)).toEqual([]);
  });

  it("flags a missing required member", () => {
    const rest = Object.fromEntries(Object.entries(valid).filter(([key]) => key !== "queue_full"));
    expect(issuesOf(rest, fee)).toEqual(["$: missing queue_full"]);
  });

  it("flags a value of the wrong type", () => {
    expect(issuesOf({ ...valid, queue_full: "no" }, fee)).toEqual([
      "$.queue_full: expected boolean",
    ]);
  });

  it("flags a timestamp without milliseconds", () => {
    const meta = { ...(valid["meta"] as object), as_of: "2026-12-10T10:15:30Z" };
    expect(issuesOf({ ...valid, meta }, fee)).toEqual(["$.meta.as_of: does not match the pattern"]);
  });

  it("flags a value outside an enum", () => {
    const congestion = { ...(valid["congestion"] as object), band: "sideways" };
    expect(issuesOf({ ...valid, congestion }, fee)).toHaveLength(1);
  });

  it("flags a null where the schema has no null", () => {
    expect(issuesOf({ ...valid, queue_full: null }, fee)).toEqual([
      "$.queue_full: expected boolean",
    ]);
  });
});

describe("Recorded responses", () => {
  it("lists a fixture for every type, with one step for every plan step", () => {
    for (const type of ALL_TYPES) {
      expect(fixtureOf(type).steps, `${type.id}`).toHaveLength(type.plan.length);
    }
  });

  it("follow the 200 schema of the route of each step", () => {
    const issues = ALL_TYPES.flatMap((type) =>
      fixtureOf(type).steps.flatMap((result, index) =>
        stepIssues(type, index, result).map((line) => `${type.id} step ${index} ${line}`),
      ),
    );

    expect(issues).toEqual([]);
  });

  it("check each composite tool against the kit's result type", () => {
    const composites = ALL_TYPES.flatMap((type) => type.plan.map((step) => step.tool)).filter(
      (tool) => COMPOSITE_TOOLS.has(tool),
    );

    expect(composites.toSorted()).toEqual([...COMPOSITE_TOOLS].toSorted());
    expect(Object.keys(COMPOSITE_CHECKS).toSorted()).toEqual([...COMPOSITE_TOOLS].toSorted());
  });
});

// What the API sends for a currency: the readable text is absent for XRP and 3-character codes,
// a string for a 40-hex code whose text is printable, and null for a code whose text is not.

const HEX_CODE = /^[0-9A-F]{40}$/;
const TEXT_SUFFIX = "currency_ascii";
const CODE_KEYS = /^(currency|base|quote|against|asset|asset_[ab]|[a-z_]*_asset)$/;

type Entry = Readonly<Record<string, unknown>>;

const isTextKey = (key: string): boolean => key === TEXT_SUFFIX || key.endsWith(`_${TEXT_SUFFIX}`);

/** The key of the code that a text key describes: `currency_ascii` is for `currency`, or for `asset` of an amount. */
function codeKeyOf(value: Entry, textKey: string): string {
  if (textKey !== TEXT_SUFFIX) return textKey.slice(0, -`_${TEXT_SUFFIX}`.length);
  return Object.hasOwn(value, "currency") ? "currency" : "asset";
}

/** True when the object has the text member of the code at `codeKey`. */
function hasTextOf(value: Entry, codeKey: string): boolean {
  if (Object.hasOwn(value, `${codeKey}_${TEXT_SUFFIX}`)) return true;
  return (codeKey === "currency" || codeKey === "asset") && Object.hasOwn(value, TEXT_SUFFIX);
}

const codePart = (asset: string): string => asset.split(".")[0] ?? asset;

/** The text of a 40-hex code as the API makes it: no trailing zero bytes, and null unless every byte prints. */
function readableText(hex: string): string | null {
  const bytes = [...Buffer.from(hex, "hex")];
  while (bytes.at(-1) === 0) bytes.pop();
  const printable = bytes.length > 0 && bytes.every((byte) => byte >= 0x20 && byte <= 0x7e);
  return printable ? String.fromCharCode(...bytes) : null;
}

/** A text member that does not describe a 40-hex code, or does not hold its text. */
function sentTextIssues(value: Entry, key: string, at: string): readonly string[] {
  const asset = value[codeKeyOf(value, key)];
  const code = typeof asset === "string" ? codePart(asset) : "";
  if (!HEX_CODE.test(code)) return [`${at}.${key}: sent for something that is not a 40-hex code`];
  return value[key] === readableText(code) ? [] : [`${at}.${key}: is not the text of ${code}`];
}

/** A 40-hex code with no text member next to it. */
function missingTextIssues(value: Entry, key: string, at: string): readonly string[] {
  const asset = value[key];
  const hex = typeof asset === "string" && CODE_KEYS.test(key) && HEX_CODE.test(codePart(asset));
  return hex && !hasTextOf(value, key) ? [`${at}.${key}: 40-hex code, no text`] : [];
}

/** What is wrong with the currency text members of a value and of the values below it. */
function textIssues(value: unknown, at: string): readonly string[] {
  if (Array.isArray(value)) {
    return value.flatMap((item, index) => textIssues(item, `${at}[${index}]`));
  }
  if (!isRecord(value)) return [];
  const own = Object.keys(value).flatMap((key) => [
    ...(isTextKey(key) ? sentTextIssues(value, key, at) : []),
    ...missingTextIssues(value, key, at),
  ]);
  return [
    ...own,
    ...Object.entries(value).flatMap(([key, member]) => textIssues(member, `${at}.${key}`)),
  ];
}

describe("Recorded currency texts", () => {
  it("follow the API: none for XRP and 3-character codes, the text or null for a 40-hex code", () => {
    const issues = ALL_TYPES.flatMap((type) =>
      fixtureOf(type).steps.flatMap((result, index) => textIssues(result, `${type.id}[${index}]`)),
    );

    expect(issues).toEqual([]);
  });

  it("holds each kind of code at least once", () => {
    const all = JSON.stringify(ALL_TYPES.map((type) => fixtureOf(type)));

    expect(all).toContain('"currency_ascii":"RLUSD"');
    expect(all).toContain('"currency_ascii":null');
    expect(all).toContain('"currency":"USD"');
  });
});

// The price index: the API's own body of `GET /v1/pro/requirements`, with invented values.

const PRICE_INDEX = read("./fixtures/price-index.json");
const PRICE_INDEX_SCHEMA: Node = { $ref: "#/components/PriceIndex" };

interface IndexEntry {
  readonly resource: string;
  readonly denominations?: readonly unknown[];
  readonly prices?: readonly Readonly<Record<string, unknown>>[];
}

const indexEntries = (): readonly IndexEntry[] =>
  (asNode(PRICE_INDEX)["routes"] as readonly IndexEntry[] | undefined) ?? [];

const entryOf = (resource: string): IndexEntry | undefined =>
  indexEntries().find((entry) => entry.resource === resource);

describe("Recorded price index", () => {
  it("follows the API description's PriceIndex schema", () => {
    expect(Object.hasOwn(FILE.components, "PriceIndex")).toBe(true);
    expect(issuesOf(PRICE_INDEX, PRICE_INDEX_SCHEMA)).toEqual([]);
  });

  it("holds on an XRPL and a Solana route the prices of both networks, as the API sends them", () => {
    const shapes = ["/v1/pro/xrpl/fee", "/v1/pro/solana/health"].map((resource) =>
      (entryOf(resource)?.prices ?? []).map(
        ({ asset, mint, network, issuer, currency }) =>
          `${String(asset)} ${typeof mint} ${String(network)} ${typeof issuer} ${typeof currency}`,
      ),
    );
    const sent = [
      "USDC string undefined undefined undefined",
      "EURC string undefined undefined undefined",
      "RLUSD undefined xrpl:0 string string",
    ];

    expect(shapes).toEqual([sent, sent]);
  });

  it("holds the three routes of a prepared XRPL payment", () => {
    const routes = (XRPL_TYPES.find(({ id }) => id === "xrpl.prepare_payment")?.plan ?? []).flatMap(
      (step) => step.routes,
    );

    expect(routes).toHaveLength(3);
    expect(
      routes.filter((route) => entryOf(route.replace("/v1/", "/v1/pro/")) === undefined),
    ).toEqual([]);
  });

  it("holds an entry with denominations only, one with prices only and one with neither", () => {
    const parts = indexEntries().map(
      ({ denominations, prices }) => `${denominations !== undefined} ${prices !== undefined}`,
    );

    expect(parts).toContain("true false");
    expect(parts).toContain("false true");
    expect(parts).toContain("false false");
  });

  it("follows the API's currency texts", () => {
    expect(textIssues(PRICE_INDEX, "price-index")).toEqual([]);
  });

  it("refuses a denomination that is not a currency code, so a test makes that variant itself", () => {
    const routes = indexEntries().map((entry) =>
      entry.resource === "/v1/pro/xrpl/fee"
        ? { ...entry, denominations: [{ denomination: "EUR\nUSD", debit: "0.0137" }] }
        : entry,
    );

    expect(issuesOf({ ...asNode(PRICE_INDEX), routes }, PRICE_INDEX_SCHEMA)).toHaveLength(1);
  });
});
