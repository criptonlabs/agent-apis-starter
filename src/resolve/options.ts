import { DIGITS } from "../catalog/types.ts";
import type { QuestionInputs, QuestionType } from "../catalog/types.ts";
import { routeCostPairs } from "../engine/plan.ts";
import type { RouteCost } from "../engine/plan.ts";
import type { NetworkId } from "../networks/types.ts";

const MAX_OPTIONS = 9;

export const NO_CANDIDATE =
  "No question type was chosen. List the question types with `pnpm agent --list` and run one with `pnpm agent --type <id>`.";

/** The first options of the candidates, in catalog order. */
export function optionsOf(candidates: readonly QuestionType[]): readonly QuestionType[] {
  return candidates.slice(0, MAX_OPTIONS);
}

/** The option that a line chooses: a number alone, within the previous options. */
export function chosenOption(
  line: string,
  previous: readonly QuestionType[] | undefined,
): QuestionType | undefined {
  if (previous === undefined || !DIGITS.test(line)) return undefined;
  const number = Number(line);
  return number >= 1 ? previous[number - 1] : undefined;
}

/** The names of the required inputs that the inputs leave empty, in the type's order. */
export function missingInputs(type: QuestionType, inputs: QuestionInputs): readonly string[] {
  return type.inputs
    .filter((input) => input.required && inputs[input.name] === undefined)
    .map(({ name }) => name);
}

/** One option as data: id, title, network and each route with its cost. */
export interface OptionView {
  readonly number: number;
  readonly id: string;
  readonly title: string;
  readonly network: NetworkId;
  readonly plan: readonly { readonly route: string; readonly cost: string }[];
}

export async function optionView(
  number: number,
  type: QuestionType,
  cost: RouteCost,
): Promise<OptionView> {
  return {
    number,
    id: type.id,
    title: type.title,
    network: type.network,
    plan: await routeCostPairs(type, cost),
  };
}

/** One numbered option: id, title, network, and each route with its cost. */
export async function optionLine(
  number: number,
  type: QuestionType,
  cost: RouteCost,
): Promise<string> {
  const view = await optionView(number, type, cost);
  const routes = view.plan.map((pair) => `${pair.route} ${pair.cost}`);
  return `${view.number}. ${view.id}: ${view.title}; ${view.network}; ${routes.join(", ")}`;
}

/** One line of `--list`: id, title, network and routes. */
export function listLine(type: QuestionType): string {
  const routes = type.plan.flatMap((step) => step.routes);
  return `${type.id}: ${type.title}; ${type.network}; ${routes.join(", ")}`;
}
