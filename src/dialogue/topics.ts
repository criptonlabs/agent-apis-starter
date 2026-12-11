import type { CatalogFile } from "../catalog/schema.ts";
import type { QuestionType } from "../catalog/types.ts";
import type { Messages } from "./messages.ts";

/** The full route templates of a type's plan, never its aliases. */
const routesOf = (type: QuestionType): string =>
  type.plan.flatMap(({ routes }) => routes).join(", ");

/** The rows of one type: id and title, the example, and with routes the routes. */
function typeRows(
  type: QuestionType,
  width: number,
  messages: Messages,
  withRoutes: boolean,
): readonly string[] {
  const indent = `  ${" ".repeat(width)}  `;
  const example = type.examples[messages.language][0] ?? "";
  const rows = [
    `  ${type.id.padEnd(width)}  ${type.titles[messages.language]}`,
    `${indent}${messages.text("listExample", { example })}`,
  ];
  return withRoutes
    ? [...rows, `${indent}${messages.text("listRoutes", { routes: routesOf(type) })}`]
    : rows;
}

/**
 * The topic listing (D8): one heading per topic that holds a type, in the file's topic order, then
 * the rows of its types in catalog order. Ids are padded to the longest id of the whole listing.
 */
export function topicLines(
  types: readonly QuestionType[],
  topics: CatalogFile["topics"],
  messages: Messages,
  withRoutes: boolean,
): readonly string[] {
  const width = Math.max(0, ...types.map(({ id }) => id.length));
  return topics.flatMap((topic) => {
    const held = types.filter((type) => type.topic === topic.id);
    if (held.length === 0) return [];
    const heading = messages.text("listHeading", {
      topic: topic.title[messages.language],
      count: String(held.length),
    });
    return [heading, ...held.flatMap((type) => typeRows(type, width, messages, withRoutes))];
  });
}
