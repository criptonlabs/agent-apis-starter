import type { PlanStep, QuestionType } from "../../src/catalog/types.ts";

export type Mode = "minimal" | "balanced" | "extended";

/** A plan step's label: its routes joined with ` + `. */
export const stepLabel = (step: PlanStep | undefined): string => step?.routes.join(" + ") ?? "";

const memberOf = (value: unknown, key: string): unknown =>
  typeof value === "object" && value !== null ? (value as Record<string, unknown>)[key] : undefined;

const atPath = (value: unknown, path: string): unknown =>
  path.split(".").reduce<unknown>(memberOf, value);

/** The value at a field path; `rows[].name` is the list of each row's `name`. */
export function valueAt(value: unknown, path: string): unknown {
  const [rows, rest] = path.split("[].");
  if (rows === undefined || rest === undefined) return atPath(value, path);
  const list = atPath(value, rows);
  return Array.isArray(list) ? list.map((row) => atPath(row, rest)) : undefined;
}

/** A field value as JSON; `none` for a missing or `null` member. */
const shown = (value: unknown): string =>
  value === undefined || value === null ? "none" : JSON.stringify(value);

/** The lines that `balanced` adds: `<label> <path>: <value>` per field of the type, in order. */
export function fieldLines(type: QuestionType, results: readonly unknown[]): string[] {
  return type.fields.map(
    ({ step, path }) =>
      `${stepLabel(type.plan[step])} ${path}: ${shown(valueAt(results[step], path))}`,
  );
}

/** The lines that `extended` adds: each step's response under `Response (<label>):`, in step order. */
export function responseLines(type: QuestionType, results: readonly unknown[]): string[] {
  return type.plan.flatMap((step, index) => [
    `Response (${stepLabel(step)}):`,
    JSON.stringify(results[index], null, 2),
  ]);
}

/** What the mode adds after the conclusion of an answered question. */
export function modeLines(mode: Mode, type: QuestionType, results: readonly unknown[]): string[] {
  if (mode === "balanced") return fieldLines(type, results);
  return mode === "extended" ? responseLines(type, results) : [];
}
