import { toolErrorCode, traceLine } from "../agent-tools.ts";
import type { PaymentReceipt } from "../agent-tools.ts";
import type { PlanStep, QuestionInputs, QuestionType } from "../catalog/types.ts";
import { isKitRefusal, payInvitation, refusalOf } from "../invitation.ts";
import type { AiSdkTool, NetworkId } from "../networks/index.ts";
import { printable } from "../printable.ts";

/** How a plan ended: answered, refused with the type's own text, or failed with a code. */
export type PlanOutcome =
  | {
      readonly kind: "answered";
      readonly conclusion: string;
      readonly results: readonly unknown[];
      readonly transaction?: { readonly tool: string; readonly value: unknown };
    }
  | { readonly kind: "refused"; readonly conclusion: string; readonly code: string }
  | { readonly kind: "failed"; readonly code: string; readonly invitation?: string };

type ToolMaps = Readonly<Record<NetworkId, Readonly<Record<string, AiSdkTool>>>>;

type StepEnd =
  | { readonly ok: true; readonly value: unknown }
  | { readonly ok: false; readonly error: unknown };

/** The receipt that the kit adds to the result of a paid call. */
function paymentReceipt(value: unknown): PaymentReceipt | undefined {
  return (value as { receipt?: PaymentReceipt } | null | undefined)?.receipt;
}

async function executeStep(
  step: PlanStep,
  inputs: QuestionInputs,
  tools: Readonly<Record<string, AiSdkTool>>,
): Promise<StepEnd> {
  try {
    const tool = tools[step.tool];
    if (tool === undefined) throw new Error(`Tool missing from the kit map: ${step.tool}`);
    return { ok: true, value: await tool.execute(step.input(inputs)) };
  } catch (error) {
    return { ok: false, error };
  }
}

/** The text that the type has for a refusal of the error, if it has one. */
function refusalText(
  type: QuestionType,
  error: unknown,
): { code: string; text: string } | undefined {
  const refusal = refusalOf(error);
  if (refusal === undefined || !isKitRefusal(refusal)) return undefined;
  const template = type.refusals?.[refusal.code];
  if (template === undefined) return undefined;
  const details = refusal.details;
  const known = typeof details === "object" && details !== null ? details : {};
  return { code: refusal.code, text: template(known as Readonly<Record<string, unknown>>) };
}

function failure(type: QuestionType, error: unknown): PlanOutcome {
  const refused = refusalText(type, error);
  if (refused !== undefined) {
    return { kind: "refused", conclusion: refused.text, code: refused.code };
  }
  const invitation = payInvitation(error);
  const code = toolErrorCode(error);
  return invitation === undefined ? { kind: "failed", code } : { kind: "failed", code, invitation };
}

/** The unsigned transaction of the first prepare step, as its result holds it. */
function transactionOf(
  plan: readonly PlanStep[],
  results: readonly unknown[],
): { readonly tool: string; readonly value: unknown } | undefined {
  const index = plan.findIndex(({ prepares }) => prepares === true);
  const value = (results[index] as { transaction?: unknown } | null | undefined)?.transaction;
  const step = plan[index];
  return step === undefined || value === undefined ? undefined : { tool: step.tool, value };
}

function answered(type: QuestionType, results: readonly unknown[]): PlanOutcome {
  const conclusion = type.conclude(results);
  const transaction = transactionOf(type.plan, results);
  return transaction === undefined
    ? { kind: "answered", conclusion, results }
    : { kind: "answered", conclusion, results, transaction };
}

/** What a view hears of a plan: each step as it starts and ends, and whether a stop was asked. */
export interface PlanObserver {
  started(step: PlanStep): void;
  ended(step: PlanStep, ok: boolean): void;
  stopRequested(): boolean;
}

const NEEDS_APPROVAL = "needs-approval";
const INTERRUPTED = "interrupted";

/** Prints the trace line of a step that did not run or did not succeed, and tells the observer. */
function endFailed(
  step: PlanStep,
  code: string,
  err: (line: string) => void,
  observer: PlanObserver | undefined,
): void {
  err(traceLine(step.tool, { ok: false, code }));
  observer?.ended(step, false);
}

/** A step that ran: its value; or the outcome that ends the plan. */
type StepResult = { readonly value: unknown } | { readonly ended: PlanOutcome };

/** One step: skipped when a stop was asked, else started, executed and reported to the observer. */
async function runStep(
  type: QuestionType,
  step: PlanStep,
  inputs: QuestionInputs,
  toolMap: Readonly<Record<string, AiSdkTool>>,
  err: (line: string) => void,
  observer: PlanObserver | undefined,
): Promise<StepResult> {
  // A stop never cuts a request in flight: it only keeps the next step from starting.
  if (observer?.stopRequested() === true) {
    endFailed(step, INTERRUPTED, err, observer);
    return { ended: { kind: "failed", code: INTERRUPTED } };
  }
  observer?.started(step);
  const end = await executeStep(step, inputs, toolMap);
  if (!end.ok) {
    endFailed(step, toolErrorCode(end.error), err, observer);
    return { ended: failure(type, end.error) };
  }
  const paid = paymentReceipt(end.value);
  err(traceLine(step.tool, paid ? { ok: true, paid } : { ok: true }));
  observer?.ended(step, true);
  return { value: end.value };
}

/** The failed outcome of a plan with a step that needs approval, told before any step runs. */
function heldOutcome(
  type: QuestionType,
  toolMap: Readonly<Record<string, AiSdkTool>>,
  err: (line: string) => void,
  observer: PlanObserver | undefined,
): PlanOutcome | undefined {
  // A tool that needs approval never runs here: the plan fails before any step.
  const held = type.plan.find((step) => toolMap[step.tool]?.needsApproval === true);
  if (held === undefined) return undefined;
  endFailed(held, NEEDS_APPROVAL, err, observer);
  return { kind: "failed", code: NEEDS_APPROVAL };
}

/** Runs the plan's steps in order, each once, with the question's inputs only; the first error ends it. */
export async function runPlan(
  type: QuestionType,
  inputs: QuestionInputs,
  tools: ToolMaps,
  err: (line: string) => void,
  observer?: PlanObserver,
): Promise<PlanOutcome> {
  const toolMap = tools[type.network];
  const held = heldOutcome(type, toolMap, err, observer);
  if (held !== undefined) return held;
  const results: unknown[] = [];
  for (const step of type.plan) {
    const result = await runStep(type, step, inputs, toolMap, err, observer);
    if ("ended" in result) return result.ended;
    results.push(result.value);
  }
  return answered(type, results);
}

/** 1 for a failed plan, 0 for any other. */
export function exitCodeOf(outcome: PlanOutcome): number {
  return outcome.kind === "failed" ? 1 : 0;
}

/** What the program prints on `out` for the outcome: nothing for a failed plan. */
export function outcomeText(outcome: PlanOutcome): string {
  if (outcome.kind === "failed") return "";
  const { transaction } = outcome.kind === "answered" ? outcome : { transaction: undefined };
  if (transaction === undefined) return printable(outcome.conclusion);
  const block = `Unsigned transaction (${transaction.tool}):\n${JSON.stringify(transaction.value, null, 2)}`;
  return printable(`${outcome.conclusion}\n${block}`);
}
