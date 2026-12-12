import { readFileSync } from "node:fs";
import type { QuestionCatalog } from "@criptonlabs/agent-apis-core/catalog";
import { describe, expect, it } from "vite-plus/test";
import { bundledCatalog } from "../src/catalog/load.ts";
import type { CatalogFile } from "../src/catalog/schema.ts";
import { SOLANA_TYPES } from "../src/catalog/solana.ts";
import type { QuestionType } from "../src/catalog/types.ts";
import { XRPL_TYPES } from "../src/catalog/xrpl.ts";

type Mutable<T> = { -readonly [K in keyof T]: Mutable<T[K]> };
type ServedCatalog = Mutable<QuestionCatalog>;
type ServedType = ServedCatalog["types"][number];

const TYPES: readonly QuestionType[] = [...XRPL_TYPES, ...SOLANA_TYPES];
const RAW = readFileSync(`${import.meta.dirname}/../src/catalog/questions.json`, "utf8");

/** The module under test is imported inside each test, so a missing module fails each test alike. */
interface Overlaid {
  readonly types: readonly QuestionType[];
  readonly topics: CatalogFile["topics"];
}

async function overlay(served: QuestionCatalog): Promise<Overlaid> {
  const { overlayServed } = await import("../src/catalog/served.ts");
  return overlayServed(TYPES, bundledCatalog(), served);
}

/** A fresh copy of the bundled file as a served catalog, edited by `edit`. */
function served(edit: (catalog: ServedCatalog) => void = () => undefined): ServedCatalog {
  const catalog: ServedCatalog = structuredClone(JSON.parse(RAW));
  edit(catalog);
  return catalog;
}

function servedType(catalog: ServedCatalog, id: string): ServedType {
  const found = catalog.types.find((type) => type.id === id);
  if (found === undefined) throw new Error(`no served type ${id}`);
  return found;
}

function builtType(types: readonly QuestionType[], id: string): QuestionType {
  const found = types.find((type) => type.id === id);
  if (found === undefined) throw new Error(`no built type ${id}`);
  return found;
}

function firstInput(type: ServedType): ServedType["inputs"][number] {
  const [input] = type.inputs;
  if (input === undefined) throw new Error(`no input in ${type.id}`);
  return input;
}

/** What the first plan step passes to the tool for the values, or the name of what it throws. */
function converted(type: QuestionType, values: Readonly<Record<string, string>>): unknown {
  return type.plan[0]?.input(values);
}

const ORDERBOOK_VALUES = { base: "XRP", quote: "RLUSD", depth: "10" };
const PAYMENT_VALUES = {
  hash: "A".repeat(64),
  destination: "rDestination",
  asset: "XRP",
  amount: "1",
  destinationTag: "5",
  lastLedgerSequence: "100",
};
const AMM_VALUES = { a: "XRP", b: "RLUSD" };

function expectSamePlan(
  before: QuestionType,
  after: QuestionType,
  values: Readonly<Record<string, string>>,
): void {
  expect(after.plan[0]?.tool).toBe(before.plan[0]?.tool);
  expect(after.plan[0]?.routes).toStrictEqual(before.plan[0]?.routes);
  expect(converted(after, values)).toStrictEqual(converted(before, values));
}

function expectBundledTexts(before: QuestionType, after: QuestionType): void {
  expect(after.title).toBe(before.title);
  expect(after.titles).toStrictEqual(before.titles);
  expect(after.examples).toStrictEqual(before.examples);
  expect(after.keywords).toStrictEqual(before.keywords);
  expect(after.inputs).toStrictEqual(before.inputs);
}

describe("Served texts replace the bundled texts", () => {
  const catalog = served((file) => {
    const type = servedType(file, "xrpl.orderbook");
    type.title = { en: "Served book title", es: "Titulo servido del libro" };
    type.examples = { en: ["Served example of the book"], es: ["Ejemplo servido del libro"] };
    type.keywords = { en: ["served keyword"], es: ["palabra servida"] };
    const [base, , depth] = type.inputs;
    if (base === undefined || depth === undefined) throw new Error("inputs expected");
    base.description = { en: "Served base text", es: "Texto servido de base" };
    depth.description = { en: "Served depth text", es: "Texto servido de profundidad" };
    const topic = file.topics.find(({ id }) => id === "market");
    if (topic === undefined) throw new Error("topic expected");
    topic.title = { en: "Served market", es: "Mercado servido" };
  });

  it("sets title and titles together", async () => {
    const book = builtType((await overlay(catalog)).types, "xrpl.orderbook");
    expect(book.title).toBe("Served book title");
    expect(book.titles).toStrictEqual({ en: "Served book title", es: "Titulo servido del libro" });
  });

  it("replaces examples and keywords", async () => {
    const book = builtType((await overlay(catalog)).types, "xrpl.orderbook");
    expect(book.examples).toStrictEqual({
      en: ["Served example of the book"],
      es: ["Ejemplo servido del libro"],
    });
    expect(book.keywords).toStrictEqual({ en: ["served keyword"], es: ["palabra servida"] });
  });

  it("sets description and descriptions together for each input", async () => {
    const book = builtType((await overlay(catalog)).types, "xrpl.orderbook");
    const before = builtType(TYPES, "xrpl.orderbook");
    expect(book.inputs[0]?.description).toBe("Served base text");
    expect(book.inputs[0]?.descriptions).toStrictEqual({
      en: "Served base text",
      es: "Texto servido de base",
    });
    expect(book.inputs[2]?.description).toBe("Served depth text");
    expect(book.inputs[2]?.descriptions.es).toBe("Texto servido de profundidad");
    expect(book.inputs[1]).toStrictEqual(before.inputs[1]);
    expect(book.inputs.map(({ name, kind, required }) => [name, kind, required])).toStrictEqual(
      before.inputs.map(({ name, kind, required }) => [name, kind, required]),
    );
  });

  it("changes none of its arguments", async () => {
    const bundled = JSON.stringify(bundledCatalog());
    const given = JSON.stringify(catalog);
    await overlay(catalog);
    const texts = (types: readonly QuestionType[]): unknown =>
      types.map((type) => [
        type.titles,
        type.examples,
        type.keywords,
        type.inputs.map((input) => [input.description, input.descriptions]),
      ]);
    const fileTexts = bundledCatalog().types.map((type) => [
      type.title,
      type.examples,
      type.keywords,
      type.inputs.map((input) => [input.description.en, input.description]),
    ]);
    expect(texts(TYPES)).toStrictEqual(fileTexts);
    expect(TYPES.map(({ title }) => title)).toStrictEqual(
      bundledCatalog().types.map(({ title }) => title.en),
    );
    expect(JSON.stringify(bundledCatalog())).toBe(bundled);
    expect(JSON.stringify(catalog)).toBe(given);
  });

  it("takes topic titles by id and keeps the bundled order", async () => {
    const { topics } = await overlay(catalog);
    const bundled = bundledCatalog().topics;
    expect(topics.map(({ id }) => id)).toStrictEqual(bundled.map(({ id }) => id));
    expect(topics.find(({ id }) => id === "market")?.title).toStrictEqual({
      en: "Served market",
      es: "Mercado servido",
    });
    expect(topics.filter(({ id }) => id !== "market")).toStrictEqual(
      bundled.filter(({ id }) => id !== "market"),
    );
  });

  it("leaves the plan, routes and conversions as with the bundled catalog", async () => {
    const book = builtType((await overlay(catalog)).types, "xrpl.orderbook");
    expectSamePlan(builtType(TYPES, "xrpl.orderbook"), book, ORDERBOOK_VALUES);
    expect(converted(book, ORDERBOOK_VALUES)).toStrictEqual({
      base: "XRP",
      quote: "RLUSD",
      depth: 10,
    });
    expect(() => converted(book, { ...ORDERBOOK_VALUES, depth: "ten" })).toThrow(
      "Invalid value for depth",
    );
  });

  it("leaves the other types as they were", async () => {
    const { types } = await overlay(catalog);
    expect(types.filter(({ id }) => id !== "xrpl.orderbook")).toStrictEqual(
      TYPES.filter(({ id }) => id !== "xrpl.orderbook"),
    );
  });
});

const STRUCTURE_VARIANTS: readonly (readonly [string, (type: ServedType) => void])[] = [
  ["network", (type) => void (type.network = "solana")],
  ["tool", (type) => void (type.tool = "xrpl_other_tool")],
  ["topic", (type) => void (type.topic = "network")],
  ["profiles", (type) => void type.profiles.push("analyst")],
  ["profile order", (type) => void type.profiles.reverse()],
  ["input kind", (type) => void (firstInput(type).kind = "xrpl-currency")],
  ["input required", (type) => void (firstInput(type).required = false)],
  ["input name", (type) => void (firstInput(type).name = "origin")],
  ["input order", (type) => void type.inputs.reverse()],
  [
    "added input",
    (type) =>
      void type.inputs.push({
        name: "extra",
        kind: "word",
        required: false,
        description: { en: "An extra input", es: "Una entrada extra" },
      }),
  ],
  ["removed input", (type) => void type.inputs.pop()],
  [
    "conversion name added",
    (type) => void (type.conversions = { numbers: ["depth"], lists: ["domain"] }),
  ],
  ["conversion name removed", (type) => void (type.conversions = { numbers: [] })],
  ["conversion name swapped", (type) => void (type.conversions = { numbers: ["base"] })],
  ["conversion moved to another kind", (type) => void (type.conversions = { lists: ["depth"] })],
  ["fields", (type) => void type.fields.push("extra_field")],
  ["fields order", (type) => void type.fields.reverse()],
];

describe("Served structure changes are ignored", () => {
  it.each(STRUCTURE_VARIANTS)("Served structure changes are ignored: %s", async (_name, change) => {
    const catalog = served((file) => {
      const type = servedType(file, "xrpl.orderbook");
      change(type);
      type.title = { en: "Changed title", es: "Titulo cambiado" };
      servedType(file, "xrpl.fee").title = { en: "Fee served", es: "Comision servida" };
    });
    const { types } = await overlay(catalog);
    const book = builtType(types, "xrpl.orderbook");
    const before = builtType(TYPES, "xrpl.orderbook");
    expectBundledTexts(before, book);
    expectSamePlan(before, book, ORDERBOOK_VALUES);
    expect(builtType(types, "xrpl.fee").titles).toStrictEqual({
      en: "Fee served",
      es: "Comision servida",
    });
  });
});

interface EqualRow {
  readonly name: string;
  readonly id: string;
  readonly values: Readonly<Record<string, string>>;
  readonly edit: (type: ServedType) => void;
}

const EQUAL_ROWS: readonly EqualRow[] = [
  {
    name: "same names in another order",
    id: "xrpl.payment_verify",
    values: PAYMENT_VALUES,
    edit: (type) => void (type.conversions = { numbers: ["lastLedgerSequence", "destinationTag"] }),
  },
  {
    name: "an empty list where the bundled type has no such key",
    id: "xrpl.orderbook",
    values: ORDERBOOK_VALUES,
    edit: (type) => void (type.conversions = { numbers: ["depth"], lists: [] }),
  },
  {
    name: "an empty object where the bundled type has no conversions",
    id: "xrpl.amm",
    values: AMM_VALUES,
    edit: (type) => void (type.conversions = {}),
  },
  {
    name: "an empty list where the bundled type has no conversions",
    id: "xrpl.amm",
    values: AMM_VALUES,
    edit: (type) => void (type.conversions = { numbers: [] }),
  },
];

describe("Equal structure in another form is applied", () => {
  it.each(EQUAL_ROWS)("Equal structure in another form is applied: $name", async (row) => {
    const catalog = served((file) => {
      const type = servedType(file, row.id);
      row.edit(type);
      type.title = { en: "Equal title", es: "Titulo igual" };
      firstInput(type).description = { en: "Equal description", es: "Descripcion igual" };
    });
    const built = builtType((await overlay(catalog)).types, row.id);
    expect(built.title).toBe("Equal title");
    expect(built.titles.en).toBe("Equal title");
    expect(built.titles.es).toBe("Titulo igual");
    expect(built.inputs[0]?.description).toBe("Equal description");
    expect(built.inputs[0]?.descriptions).toStrictEqual({
      en: "Equal description",
      es: "Descripcion igual",
    });
    expectSamePlan(builtType(TYPES, row.id), built, row.values);
  });
});

describe("Unknown and missing served types", () => {
  const catalog = served((file) => {
    const fee = servedType(file, "xrpl.fee");
    fee.title = { en: "Fee served", es: "Comision servida" };
    file.types.push({ ...structuredClone(fee), id: "xrpl.unknown_thing" });
    file.types = file.types.filter(({ id }) => id !== "solana.network_health");
    file.topics.push({ id: "unknown", title: { en: "Unknown", es: "Desconocido" } });
    file.topics = file.topics.filter(({ id }) => id !== "verification");
  });

  it("keeps the bundled ids in the bundled order and drops the unknown type", async () => {
    const { types } = await overlay(catalog);
    expect(types.map(({ id }) => id)).toStrictEqual(TYPES.map(({ id }) => id));
    expect(types.some(({ id }) => id === "xrpl.unknown_thing")).toBe(false);
  });

  it("applies the served texts of the known type", async () => {
    const { types } = await overlay(catalog);
    expect(builtType(types, "xrpl.fee").titles).toStrictEqual({
      en: "Fee served",
      es: "Comision servida",
    });
  });

  it("keeps the bundled texts of the type the served catalog lacks", async () => {
    const { types } = await overlay(catalog);
    expect(builtType(types, "solana.network_health")).toStrictEqual(
      builtType(TYPES, "solana.network_health"),
    );
  });

  it("ignores the unknown topic and keeps the title of the missing one", async () => {
    const { topics } = await overlay(catalog);
    const bundled = bundledCatalog().topics;
    expect(topics.map(({ id }) => id)).toStrictEqual(bundled.map(({ id }) => id));
    expect(topics.find(({ id }) => id === "verification")).toStrictEqual(
      bundled.find(({ id }) => id === "verification"),
    );
  });
});
