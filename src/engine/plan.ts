import { COST_NOT_KNOWN } from "../api-cost.ts";
import type { QuestionInputs, QuestionType } from "../catalog/types.ts";
import type { NetworkId } from "../networks/types.ts";

/** The cost of one planned route, as text. */
export type RouteCost = (network: NetworkId, route: string) => Promise<string>;

/** Until the price index is read, no route has a known cost. */
export const unknownCost: RouteCost = async () => COST_NOT_KNOWN;

export type ChosenBy = "rules" | "model" | "you" | "--type";

const SHELL_SAFE = /^[A-Za-z0-9_./:=,@%+-]*$/;

/** The value as a POSIX shell reads it: in single quotes unless it holds only safe characters. */
function shellQuoted(value: string): string {
  return SHELL_SAFE.test(value) ? value : `'${value.replaceAll("'", "'\\''")}'`;
}

/** The given inputs as `[name, value]`, in the type's input order. */
function givenInputs(type: QuestionType, inputs: QuestionInputs): [string, string][] {
  return type.inputs.flatMap(({ name }) => {
    const value = inputs[name];
    return value === undefined ? [] : [[name, value] as [string, string]];
  });
}

/** Each route of the type with its cost, in plan order. */
export async function routeCostPairs(
  type: QuestionType,
  cost: RouteCost,
): Promise<readonly { readonly route: string; readonly cost: string }[]> {
  const routes = type.plan.flatMap((step) => step.routes);
  return Promise.all(
    routes.map(async (route) => ({ route, cost: await cost(type.network, route) })),
  );
}

/** The plan as data: the routes with their costs, the inputs given, and the text that repeats it. */
export interface PlanView {
  readonly id: string;
  readonly title: string;
  readonly network: NetworkId;
  readonly chosenBy: ChosenBy;
  readonly routes: readonly { readonly route: string; readonly cost: string }[];
  readonly inputs: readonly (readonly [name: string, value: string])[];
  readonly repeat: string;
}

export async function planView(
  type: QuestionType,
  inputs: QuestionInputs,
  chosenBy: ChosenBy,
  cost: RouteCost,
): Promise<PlanView> {
  const given = givenInputs(type, inputs);
  const flags = given.map(([name, value]) => `--input ${name}=${shellQuoted(value)}`);
  return {
    id: type.id,
    title: type.title,
    network: type.network,
    chosenBy,
    routes: await routeCostPairs(type, cost),
    inputs: given,
    repeat: ["pnpm agent --type", type.id, ...flags].join(" "),
  };
}

/** The plan's lines, each one for its own `err` call. */
export async function planLines(
  type: QuestionType,
  inputs: QuestionInputs,
  chosenBy: ChosenBy,
  cost: RouteCost,
): Promise<readonly string[]> {
  const view = await planView(type, inputs, chosenBy, cost);
  const pairs = view.inputs.map(([name, value]) => `${name}=${value}`);
  return [
    `Plan: ${view.id} (${view.title})`,
    ...view.routes.map(({ route, cost: text }) => `- ${route} ${text}`),
    `Network: ${view.network}`,
    `Chosen by: ${view.chosenBy}`,
    `Inputs: ${pairs.length === 0 ? "none" : pairs.join(", ")}`,
    `Repeat: ${view.repeat}`,
  ];
}
