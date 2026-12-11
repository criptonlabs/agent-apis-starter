/** Shared formatting of step results: values are selected and printed as the API sent them. */

import type { QuestionType } from "./types.ts";
import { printableLine } from "../printable.ts";

export const NOT_AVAILABLE = "not available";
const ROWS_SHOWN = 10;

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** The value at a dotted path, or undefined when a member is missing. */
export function field(value: unknown, path: string): unknown {
  return path
    .split(".")
    .reduce<unknown>((current, key) => (isRecord(current) ? current[key] : undefined), value);
}

/** A string or a number as received; anything else is not available. */
export function show(value: unknown): string {
  return typeof value === "string" || typeof value === "number" ? String(value) : NOT_AVAILABLE;
}

/** A value as received, with a fixed word for a documented `null`; used only at the fields that define one. */
export function orWord(value: unknown, fixed: string): string {
  return value === null ? fixed : show(value);
}

/** A value as received, `none` when the API documents `null` as absent. */
export const orNone = (value: unknown): string => orWord(value, "none");

/** `yes` or `no`. */
export function yesNo(value: unknown): string {
  if (typeof value !== "boolean") return NOT_AVAILABLE;
  return value ? "yes" : "no";
}

/** Enum values whose words are not the value with its underscores replaced by spaces. */
const FIXED_WORDS: ReadonlyMap<string, string> = new Map([["re_sign", "re-sign"]]);

/** An enum value as words: `not_ready` is `not ready`. */
export function words(value: unknown): string {
  if (typeof value !== "string") return NOT_AVAILABLE;
  return FIXED_WORDS.get(value) ?? value.replaceAll("_", " ");
}

/** `none` for a documented `null`, else the value as `render` shows it. */
export function noneOr(value: unknown, render: (present: unknown) => string): string {
  return value === null ? "none" : render(value);
}

/** The readable text when the API sent a string, else the fallback. */
export function readable(sent: unknown, fallback: string): string {
  return typeof sent === "string" ? sent : fallback;
}

/** A list of codes joined with a comma; an empty list is `none`. */
export function codes(value: unknown): string {
  if (!Array.isArray(value)) return NOT_AVAILABLE;
  return value.length === 0 ? "none" : value.map(show).join(", ");
}

/** A value followed by its unit; not available has no unit. */
function withUnit(value: unknown, suffix: string): string {
  const shown = show(value);
  return shown === NOT_AVAILABLE ? shown : `${shown}${suffix}`;
}

/** A renderer that shows a value followed by its unit. */
export const unit =
  (suffix: string) =>
  (value: unknown): string =>
    withUnit(value, suffix);

export const text = (source: unknown, path: string): string => show(field(source, path));
export const flag = (source: unknown, path: string): string => yesNo(field(source, path));
export const word = (source: unknown, path: string): string => words(field(source, path));
export const list = (source: unknown, path: string): string => codes(field(source, path));
export const measure = (source: unknown, path: string, suffix: string): string =>
  withUnit(field(source, path), suffix);

/** A table cell: a list of codes is joined with a comma, an empty one is `none`. */
export function cell(value: unknown): string {
  if (!Array.isArray(value)) return show(value);
  return value.length === 0 ? "none" : value.map(cell).join(", ");
}

function shownRows(rows: readonly unknown[], series: boolean): readonly unknown[] {
  return series ? rows.slice(-ROWS_SHOWN) : rows.slice(0, ROWS_SHOWN);
}

/**
 * The lines of an array of rows: at most 10, a note when longer, `none` when empty. A series that
 * the API sends oldest first shows its last 10 rows, still in the API's order.
 */
export function rowLines(
  rows: unknown,
  format: (row: unknown) => string,
  series = false,
): readonly string[] {
  if (!Array.isArray(rows)) return [NOT_AVAILABLE];
  if (rows.length === 0) return ["none"];
  const lines = shownRows(rows, series).map((row) => `- ${format(row)}`);
  if (rows.length <= ROWS_SHOWN) return lines;
  const which = series ? `last ${ROWS_SHOWN}` : String(ROWS_SHOWN);
  return [...lines, `(${which} of ${rows.length} rows shown; --mode extended shows all)`];
}

/** A registry entry as `<symbol>, <issuer name>`; not available when there is none. */
export function registryText(source: unknown): string {
  if (field(source, "registry_entry") === null) return "none";
  return `${text(source, "registry_entry.symbol")}, ${text(source, "registry_entry.issuer_name")}`;
}

/** The value with every string on one line, so a line break the API sent cannot fake an output line. */
export function oneLine(value: unknown): unknown {
  if (typeof value === "string") return printableLine(value);
  if (Array.isArray(value)) return value.map(oneLine);
  if (!isRecord(value)) return value;
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, oneLine(item)]));
}

/** A conclusion made from the results with every API string on one line. */
export const onOneLine =
  (conclude: QuestionType["conclude"]): QuestionType["conclude"] =>
  (results) =>
    conclude(oneLine(results) as readonly unknown[]);

/** The refusal templates, each made from details with every API string on one line. */
export function refusalsOnOneLine(
  refusals: NonNullable<QuestionType["refusals"]>,
): NonNullable<QuestionType["refusals"]> {
  return Object.fromEntries(
    Object.entries(refusals).map(([code, refusal]) => [
      code,
      (details: Readonly<Record<string, unknown>>) =>
        refusal(oneLine(details) as Readonly<Record<string, unknown>>),
    ]),
  );
}
