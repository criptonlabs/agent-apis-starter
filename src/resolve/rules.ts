import type { QuestionInputs, QuestionType } from "../catalog/types.ts";
import type { NetworkAdapter, NetworkId } from "../networks/types.ts";
import { assignInputs, findValues, type FoundValue } from "./inputs.ts";
import { holds, NETWORK_PHRASES, wordsOf, withoutNetworkPhrases } from "./network-phrases.ts";
import { missingInputs } from "./options.ts";

export type RulesResult =
  | {
      readonly kind: "one";
      readonly type: QuestionType;
      readonly inputs: QuestionInputs;
      readonly missing: readonly string[];
    }
  | { readonly kind: "tie"; readonly candidates: readonly QuestionType[] }
  | { readonly kind: "none" };

const NONE: RulesResult = { kind: "none" };

function networksOf(
  values: readonly FoundValue[],
  words: readonly string[],
): ReadonlySet<NetworkId> {
  const networks = new Set<NetworkId>();
  for (const { network } of values) if (network !== undefined) networks.add(network);
  for (const [phrase, network] of NETWORK_PHRASES) if (holds(words, phrase)) networks.add(network);
  return networks;
}

/** The number of distinct keywords of the type, in either language, that the words hold. */
function scoreOf(type: QuestionType, words: readonly string[]): number {
  const keywords = new Set(
    [...type.keywords.en, ...type.keywords.es].map((word) => wordsOf(word).join(" ")),
  );
  return [...keywords].filter((keyword) => holds(words, keyword.split(" "))).length;
}

/**
 * The type that a question names, by its words and values alone: the types of the question's
 * network, scored by their distinct keywords. One type with the highest score is the answer, with
 * the inputs found for it and the required ones still missing; two or more are a tie, whatever
 * inputs were found; values or words of both networks leave no candidate.
 */
export function resolveByRules(
  question: string,
  types: readonly QuestionType[],
  adapters: readonly NetworkAdapter[],
): RulesResult {
  const values = findValues(question, adapters);
  const words = wordsOf(question);
  const networks = networksOf(values, words);
  if (networks.size > 1) return NONE;
  const allowed = types.filter((type) => networks.size === 0 || networks.has(type.network));
  const scored = withoutNetworkPhrases(words, (word) => word);
  const scores = allowed.map((type) => scoreOf(type, scored));
  const best = Math.max(0, ...scores);
  const top = allowed.filter((_, index) => scores[index] === best);
  const [type] = top;
  if (best === 0 || type === undefined) return NONE;
  if (top.length > 1) return { kind: "tie", candidates: top };
  const inputs = assignInputs(type, values);
  return { kind: "one", type, inputs, missing: missingInputs(type, inputs) };
}
