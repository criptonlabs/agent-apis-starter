import type { PlanStep, QuestionType } from "../catalog/types.ts";
import { printable, printableLine } from "../printable.ts";
import type { PlanOutcome } from "./run.ts";

/** What follows the conclusion: nothing, the fields the type uses, or every response in full. */
export type ResponseMode = "minimal" | "balanced" | "extended";

const ROWS = "[].";

/** The member of a value, when it is an object that has it. */
function memberOf(value: unknown, key: string): unknown {
  if (typeof value !== "object" || value === null) return undefined;
  return (value as Readonly<Record<string, unknown>>)[key];
}

/** The value at a dotted path; `rows[].name` is the list of each row's `name`. */
function valueAt(value: unknown, path: string): unknown {
  const at = path.indexOf(ROWS);
  if (at === -1) return path.split(".").reduce<unknown>(memberOf, value);
  const rows = valueAt(value, path.slice(0, at));
  const rest = path.slice(at + ROWS.length);
  return Array.isArray(rows) ? rows.map((row: unknown) => valueAt(row, rest)) : undefined;
}

/** A step's label: its routes joined with ` + `. */
function labelOf(step: PlanStep | undefined): string {
  return step === undefined ? "" : step.routes.join(" + ");
}

/** A field's value as JSON; `none` when the member is missing or null. */
function shown(value: unknown): string {
  return value === undefined || value === null ? "none" : JSON.stringify(value);
}

type FieldData = { readonly route: string; readonly path: string; readonly value: unknown };
type ResponseData = { readonly route: string; readonly value: unknown };

/** The mode's content as data, with the raw values: `null` for what the mode and the outcome do not give. */
export function modeData(
  mode: ResponseMode,
  type: QuestionType,
  outcome: PlanOutcome,
): {
  readonly fields: readonly FieldData[] | null;
  readonly responses: readonly ResponseData[] | null;
} {
  if (outcome.kind !== "answered" || mode === "minimal") return { fields: null, responses: null };
  if (mode === "extended") {
    const responses = type.plan.map((step, index) => ({
      route: labelOf(step),
      value: outcome.results[index],
    }));
    return { fields: null, responses };
  }
  const fields = type.fields.map((ref) => ({
    route: labelOf(type.plan[ref.step]),
    path: ref.path,
    value: valueAt(outcome.results[ref.step], ref.path) ?? null,
  }));
  return { fields, responses: null };
}

function fieldLine({ route, path, value }: FieldData): string {
  return printableLine(`${route} ${path}: ${shown(value)}`);
}

function responseBlock({ route, value }: ResponseData): string {
  return printable(`Response (${route}):\n${JSON.stringify(value, null, 2)}`);
}

/**
 * The text that follows an outcome's own text: for an answered outcome, the fields of the type
 * (`balanced`) or each step's response (`extended`); empty for `minimal` and for any other outcome.
 */
export function modeText(mode: ResponseMode, type: QuestionType, outcome: PlanOutcome): string {
  const { fields, responses } = modeData(mode, type, outcome);
  if (fields !== null) return fields.map(fieldLine).join("\n");
  return responses === null ? "" : responses.map(responseBlock).join("\n");
}
