import type { QuestionCatalog } from "../networks/catalog.ts";
import type { CatalogFile, CatalogType } from "./schema.ts";
import type { InputSpec, QuestionType } from "./types.ts";

export interface OverlaidCatalog {
  readonly types: readonly QuestionType[];
  readonly topics: CatalogFile["topics"];
}

type ServedType = QuestionCatalog["types"][number];

const CONVERSION_KEYS = ["numbers", "lists", "booleans", "blockhashes"] as const;

function sameList(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((item, index) => item === right[index]);
}

function sameInputs(served: ServedType, bundled: CatalogType): boolean {
  return (
    served.inputs.length === bundled.inputs.length &&
    served.inputs.every((input, index) => {
      const other = bundled.inputs[index];
      return (
        other !== undefined &&
        input.name === other.name &&
        input.kind === other.kind &&
        input.required === other.required
      );
    })
  );
}

/** The same set of names; a missing key, an empty list and absent conversions are all empty. */
function sameNameSet(left: readonly string[] | undefined, right: readonly string[] | undefined) {
  const names = new Set(left ?? []);
  const others = new Set(right ?? []);
  return names.size === others.size && [...names].every((name) => others.has(name));
}

function sameConversions(served: ServedType, bundled: CatalogType): boolean {
  return CONVERSION_KEYS.every((key) =>
    sameNameSet(served.conversions?.[key], bundled.conversions?.[key]),
  );
}

/** True when the served type would be forwarded and checked exactly as the bundled one is. */
function sameStructure(served: ServedType, bundled: CatalogType): boolean {
  return [
    served.network === bundled.network,
    served.topic === bundled.topic,
    served.tool === bundled.tool,
    sameList(served.profiles, bundled.profiles),
    sameInputs(served, bundled),
    sameConversions(served, bundled),
    sameList(served.fields, bundled.fields),
  ].every(Boolean);
}

function withDescription(input: InputSpec, served: ServedType["inputs"][number]): InputSpec {
  return { ...input, description: served.description.en, descriptions: served.description };
}

function withServedTexts(type: QuestionType, served: ServedType): QuestionType {
  return {
    ...type,
    title: served.title.en,
    titles: served.title,
    examples: served.examples,
    keywords: served.keywords,
    inputs: type.inputs.map((input, index) => {
      const text = served.inputs[index];
      return text === undefined ? input : withDescription(input, text);
    }),
  };
}

function overlayType(
  type: QuestionType,
  bundledById: ReadonlyMap<string, CatalogType>,
  servedById: ReadonlyMap<string, ServedType>,
): QuestionType {
  const bundled = bundledById.get(type.id);
  const served = servedById.get(type.id);
  if (bundled === undefined || served === undefined) return type;
  return sameStructure(served, bundled) ? withServedTexts(type, served) : type;
}

function overlayTopics(
  bundled: CatalogFile["topics"],
  served: QuestionCatalog["topics"],
): CatalogFile["topics"] {
  const titles = new Map(served.map((topic) => [topic.id, topic.title]));
  return bundled.map((topic) => ({ ...topic, title: titles.get(topic.id) ?? topic.title }));
}

/**
 * Pure: served texts over the built types whose bundled `CatalogType` has the same id and structure
 * (D1). Topics come from `bundled.topics`. Output ids and order equal the input `types`.
 */
export function overlayServed(
  types: readonly QuestionType[],
  bundled: CatalogFile,
  served: QuestionCatalog,
): OverlaidCatalog {
  const bundledById = new Map(bundled.types.map((type) => [type.id, type]));
  const servedById = new Map(served.types.map((type) => [type.id, type]));
  return {
    types: types.map((type) => overlayType(type, bundledById, servedById)),
    topics: overlayTopics(bundled.topics, served.topics),
  };
}

/** Where a run's question catalog came from. */
export type CatalogSource = "served" | "cache" | "bundled";
