import type { QuestionInputs, QuestionType } from "../catalog/types.ts";
import { routeCostPairs } from "../engine/plan.ts";
import type { RouteCost } from "../engine/plan.ts";
import type { Language } from "../dialogue/language.ts";
import type { NetworkId } from "../networks/types.ts";

const MAX_OPTIONS = 9;

export const NO_CANDIDATE =
  "No question type was chosen. List the question types with `pnpm agent --list` and run one with `pnpm agent --type <id>`.";

/** The first options of the candidates, in catalog order. */
export function optionsOf(candidates: readonly QuestionType[]): readonly QuestionType[] {
  return candidates.slice(0, MAX_OPTIONS);
}

/** The names of the required inputs that the inputs leave empty, in the type's order. */
export function missingInputs(type: QuestionType, inputs: QuestionInputs): readonly string[] {
  return type.inputs
    .filter((input) => input.required && inputs[input.name] === undefined)
    .map(({ name }) => name);
}

/** One option as data: id, title (in the output language; English in JSON), network and each route with its cost. */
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
  language: Language = "en",
): Promise<OptionView> {
  return {
    number,
    id: type.id,
    title: type.titles[language],
    network: type.network,
    plan: await routeCostPairs(type, cost),
  };
}

/** The line of an option already built: number, id, title, network, and each route with its cost. */
export function optionText(view: OptionView): string {
  const routes = view.plan.map((pair) => `${pair.route} ${pair.cost}`);
  return `${view.number}. ${view.id}: ${view.title}; ${view.network}; ${routes.join(", ")}`;
}
