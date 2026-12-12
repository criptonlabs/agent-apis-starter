import { DISCLAIMER } from "../agent-tools.ts";
import { callCosts, creditsOf } from "../api-cost.ts";
import type { Balance } from "../api-cost.ts";
import type { CatalogSource } from "../catalog/served.ts";
import type { QuestionInputs, QuestionType } from "../catalog/types.ts";
import { modeData } from "../engine/modes.ts";
import type { ResponseMode } from "../engine/modes.ts";
import type { ChosenBy } from "../engine/plan.ts";
import type { PlanOutcome } from "../engine/run.ts";
import { printable } from "../printable.ts";
import type { OptionView } from "../resolve/options.ts";
import type { ApiCall } from "../networks/index.ts";

/** What a turn found out, for the view that prints it. Every member is absent when the turn did not get that far. */
export interface TurnRecord {
  readonly type?: QuestionType;
  readonly chosenBy?: ChosenBy;
  /** The inputs assigned to the type: all of them for a plan, the ones so far for a missing input. */
  readonly inputs?: QuestionInputs;
  readonly plan?: readonly { readonly route: string; readonly cost: string }[];
  readonly outcome?: PlanOutcome;
  readonly options?: readonly OptionView[];
  readonly missing?: readonly string[];
  /** The refusal, failure or no-candidate line of a turn that did not run a plan. */
  readonly error?: string;
  /** The three suggestions of a turn with no candidate or a greeting, in English. */
  readonly suggestions?: readonly string[];
}

/** What surrounds the turn: the response mode, the requests that ended during it, the credits before it and the run's catalog source. */
export interface TurnContext {
  readonly mode: ResponseMode;
  readonly calls: readonly ApiCall[];
  readonly credits: Balance | undefined;
  readonly catalog: CatalogSource;
}

type Members = Readonly<Record<string, unknown>>;

/** The inputs as an object, in the type's input order. */
function inputsMember(type: QuestionType, inputs: QuestionInputs): Members {
  const given = type.inputs.flatMap(({ name }) => {
    const value = inputs[name];
    return value === undefined ? [] : [[name, value] as const];
  });
  return Object.fromEntries(given);
}

/** The inputs member: null before a type was chosen. */
function inputsOrNull(record: TurnRecord): Members | null {
  const { type, inputs } = record;
  return type === undefined || inputs === undefined ? null : inputsMember(type, inputs);
}

/** The members that follow from the chosen type. */
function typeMembers(record: TurnRecord): Members {
  return {
    type: record.type?.id ?? null,
    network: record.type?.network ?? null,
    chosen_by: record.chosenBy ?? null,
    inputs: inputsOrNull(record),
    plan: record.plan ?? null,
  };
}

/** The failure code of a plan that failed. */
function failureCode(outcome: PlanOutcome | undefined): string | null {
  return outcome?.kind === "failed" ? outcome.code : null;
}

/** The members that follow from how the plan ended. */
function outcomeMembers(record: TurnRecord, mode: ResponseMode): Members {
  const { type, outcome } = record;
  const data =
    type === undefined || outcome === undefined
      ? { fields: null, responses: null }
      : modeData(mode, type, outcome);
  return {
    conclusion: outcome === undefined || outcome.kind === "failed" ? null : outcome.conclusion,
    transaction: (outcome?.kind === "answered" ? outcome.transaction : undefined) ?? null,
    fields: data.fields,
    responses: data.responses,
  };
}

/** The members that follow from the requests of the turn. */
function costMembers(record: TurnRecord, turn: TurnContext): Members {
  const { outcome } = record;
  return {
    calls: callCosts(turn.calls),
    credits: creditsOf(turn.calls, turn.credits) ?? null,
    invitation: (outcome?.kind === "failed" ? outcome.invitation : undefined) ?? null,
  };
}

/** The members of a turn that needs a choice, an input, or ended with a line. */
function endMembers(record: TurnRecord): Members {
  return {
    options: record.options ?? null,
    missing_inputs: record.missing ?? null,
    error: record.error ?? failureCode(record.outcome),
    disclaimer: DISCLAIMER,
    suggestions: record.suggestions ?? null,
  };
}

/** The document of a turn: every member, always, in this order, `null` where it does not apply. */
function jsonDocument(record: TurnRecord, turn: TurnContext): Members {
  return {
    ...typeMembers(record),
    ...outcomeMembers(record, turn.mode),
    ...costMembers(record, turn),
    ...endMembers(record),
    catalog: turn.catalog,
  };
}

/** Writes the document of a turn as one line; the text goes through `printable`, so no control character is written. */
export function printJsonTurn(
  out: (text: string) => void,
  record: TurnRecord,
  turn: TurnContext,
): void {
  out(printable(JSON.stringify(jsonDocument(record, turn))));
}
