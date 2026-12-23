import type { QuestionInputs, QuestionType } from "../catalog/types.ts";
import type { NetworkAdapter } from "../networks/types.ts";
import { findValues, type FoundValue, isTrade, tradeSide } from "./inputs.ts";
import { plainWord, wordsOf } from "./network-phrases.ts";
import { asksForTag } from "./tags.ts";
import { isAsset, isNamedAsset, isNumber, tokensOf, UNREAD_ASSET } from "./values.ts";

const TEST_NETWORKS: ReadonlySet<string> = new Set(["testnet", "devnet"]);

/** True when the question names a test network, which no question type reads. */
export const namesTestNetwork = (question: string): boolean =>
  wordsOf(question).some((word) => TEST_NETWORKS.has(word));

/**
 * The names of the type's empty inputs that the question speaks of but does not settle, such as a
 * tag with no number, an amount of `1.000` or an asset of `USD`. A plan without them would answer
 * another question, also when they are optional.
 */
export function unreadInputs(
  type: QuestionType,
  question: string,
  inputs: QuestionInputs,
  adapters: readonly NetworkAdapter[],
): readonly string[] {
  const values = findValues(question, adapters);
  const spokenOf: Readonly<Record<string, boolean>> = {
    destinationTag: asksForTag(tokensOf(question).map(plainWord)),
    amount: values.some(isNumber),
    asset: values.some(({ kinds }) => kinds.includes(UNREAD_ASSET)),
  };
  return type.inputs
    .map(({ name }) => name)
    .filter((name) => spokenOf[name] === true && inputs[name] === undefined);
}

/** True when an input holds the value, or the code of an asset whose issuer is another input. */
function isHeld(value: FoundValue, held: readonly string[]): boolean {
  return held.includes(value.text) || (isNamedAsset(value) && held.includes(codeOf(value.text)));
}

const codeOf = (id: string): string => id.split(".")[0] ?? id;

/** The parts of the question that the inputs of the plan do not hold, as the question writes them. */
export function unusedParts(
  type: QuestionType,
  question: string,
  inputs: QuestionInputs,
  adapters: readonly NetworkAdapter[],
): readonly string[] {
  const values = findValues(question, adapters);
  const held = Object.values(inputs);
  const takesAssets = type.inputs.some(({ kind }) => isAsset({ text: "", kinds: [kind] }));
  const left = values
    .filter((value) => takesAssets || !isNamedAsset(value))
    .filter((value) => !isHeld(value, held))
    .map(({ text, shown }) => shown ?? text);
  const side = tradeSide(values);
  const onlyBuys = isTrade(type) && !type.inputs.some(({ name }) => name === "side");
  return [...new Set(onlyBuys && side === "sell" ? [side, ...left] : left)];
}
