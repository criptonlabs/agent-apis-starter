import type { CatalogFile } from "../catalog/schema.ts";
import type { QuestionType } from "../catalog/types.ts";
import type { Language } from "./language.ts";

const COUNT = 3;

/** The first type of the profile in each topic that holds one, in topic order. */
const firstOfTopics = (
  types: readonly QuestionType[],
  topics: CatalogFile["topics"],
): readonly QuestionType[] =>
  topics.flatMap((topic) => types.find((type) => type.topic === topic.id) ?? []);

/**
 * The three suggested questions (D5): the first example of the first type of each topic, in topic
 * order; then, while fewer than three, the next types of the profile in catalog order whose first
 * example is not taken yet. Deterministic: it never rotates.
 */
export function suggestionsOf(
  types: readonly QuestionType[],
  topics: CatalogFile["topics"],
  language: Language,
): readonly string[] {
  const chosen: string[] = [];
  for (const type of [...firstOfTopics(types, topics), ...types]) {
    const example = type.examples[language][0];
    if (example !== undefined && !chosen.includes(example)) chosen.push(example);
  }
  return chosen.slice(0, COUNT);
}
