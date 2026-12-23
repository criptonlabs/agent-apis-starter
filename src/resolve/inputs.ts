import { DIGITS } from "../catalog/types.ts";
import type { InputKind, InputSpec, QuestionInputs, QuestionType } from "../catalog/types.ts";
import type { NetworkAdapter, NetworkId } from "../networks/types.ts";
import { isDecimal } from "./numbers.ts";
import type { PartyMark } from "./party-marks.ts";
import { otherSide, type Side } from "./trade.ts";
import {
  canonical,
  findValues,
  type FoundValue,
  isNamedAsset,
  isNativeSymbol,
  isNumber,
  PAIR_SEPARATOR,
  PERCENT,
  TAG,
  tokensOf,
  UNKNOWN_ASSET,
  WINDOW,
} from "./values.ts";

export { findValues, type FoundValue } from "./values.ts";

// The kit's currency codes: `STANDARD_CODE` and `HEX_CODE`, with `XRP` and its hex form refused.
const STANDARD_CODE = /^[A-Za-z0-9?!@#$%^&*<>(){}[\]|]{3}$/;
const HEX_CODE = /^[0-9A-Fa-f]{40}$/;
const XRP_HEX_CODE = "0000000000000000000000005852500000000000";
/** At most 128 characters, none of them a space, a control, a format or a separator character. */
const WORD = /^[^\s\p{C}\p{Z}]+$/u;
const WORD_LIMIT = 128;
const XRP = "XRP";
const SOL = "SOL";
const ISSUER = "issuer";
const PERCENT_INPUTS: ReadonlySet<string> = new Set(["sendMaxTolerancePct", "maxSlippagePct"]);

/** The names of the inputs that a marked address may fill. */
const MARKED_INPUTS: Readonly<Record<PartyMark, readonly string[]>> = {
  source: ["source", "payer"],
  destination: ["destination", "payTo", "recipient", "peer"],
};

/** The network whose asset names an input kind takes. */
const NAME_NETWORKS: Readonly<Record<string, NetworkId>> = {
  "xrpl-asset": "xrpl",
  "xrpl-asset-or-mpt": "xrpl",
  "xrpl-currency": "xrpl",
  "solana-mint": "solana",
  "solana-mint-or-sol": "solana",
};

/** The windows that an input's description lists, such as `1h`, `24h` or `7d`. */
const windowsOf = (input: InputSpec): readonly string[] =>
  input.description.match(/\b\d+[hdy]\b/g) ?? [];

/** The inputs that take a value of each kind that is no input kind. */
const SPECIAL_KINDS: Readonly<Record<string, (input: InputSpec, text: string) => boolean>> = {
  [TAG]: (input) => input.name === "destinationTag",
  [PERCENT]: (input) => PERCENT_INPUTS.has(input.name),
  [WINDOW]: (input, text) => input.name === "window" && windowsOf(input).includes(text),
};

function accepts(input: InputSpec, value: FoundValue): boolean {
  const special = SPECIAL_KINDS[value.kinds[0] ?? ""];
  return special === undefined ? value.kinds.includes(input.kind) : special(input, value.text);
}

/** The first empty input of the type that takes the value, among `names` when given. */
function emptyInput(
  type: QuestionType,
  inputs: Readonly<Record<string, string>>,
  value: FoundValue,
  names?: readonly string[],
): InputSpec | undefined {
  return type.inputs.find(
    (input) =>
      inputs[input.name] === undefined &&
      (names === undefined || names.includes(input.name)) &&
      accepts(input, value),
  );
}

/** True when a required input of the type that takes the value is still empty. */
function requiredEmpty(
  type: QuestionType,
  inputs: Readonly<Record<string, string>>,
  value: FoundValue,
): boolean {
  return type.inputs.some(
    (input) => input.required && inputs[input.name] === undefined && accepts(input, value),
  );
}

/** True when the type is about a payment: it has an input for each party that takes the value. */
function hasParties(type: QuestionType, value: FoundValue): boolean {
  return Object.values(MARKED_INPUTS).every((names) =>
    type.inputs.some((input) => names.includes(input.name) && accepts(input, value)),
  );
}

/** True for an address that the question gives a part in the type's payment, clear or not. */
const isParty = (type: QuestionType, value: FoundValue): boolean =>
  (value.marker !== undefined || value.unclear === true) && hasParties(type, value);

/**
 * The input of a party of a payment: the one of its mark, or none. It never fills another input,
 * such as the other party's or a mint, and an unclear one fills nothing, so it is asked for.
 */
function partyInput(
  type: QuestionType,
  inputs: Readonly<Record<string, string>>,
  value: FoundValue,
): InputSpec | undefined {
  if (value.marker === undefined) return undefined;
  return emptyInput(type, inputs, value, MARKED_INPUTS[value.marker]);
}

/** The code and the issuer of an asset id: the parts of `CODE.issuer`, or a code alone. */
function splitAsset(id: string): { readonly code: string; readonly issuer?: string } {
  const [code = id, issuer] = id.split(".");
  return issuer === undefined ? { code } : { code, issuer };
}

/** The type's `issuer` input is empty and can take the issuer of an `xrpl-currency` asset. */
function canTakeIssuer(type: QuestionType, inputs: Readonly<Record<string, string>>): boolean {
  return type.inputs.some(({ name }) => name === ISSUER) && inputs[ISSUER] === undefined;
}

/** An asset for an `xrpl-currency` input is its code; its issuer goes to the type's empty `issuer`. */
function putCurrency(
  type: QuestionType,
  inputs: Record<string, string>,
  input: InputSpec,
  id: string,
): void {
  const { code, issuer } = splitAsset(id);
  inputs[input.name] = code;
  if (issuer !== undefined && canTakeIssuer(type, inputs)) inputs[ISSUER] = issuer;
}

function put(
  type: QuestionType,
  inputs: Record<string, string>,
  input: InputSpec,
  value: FoundValue,
): void {
  if (input.kind === "xrpl-currency") putCurrency(type, inputs, input, value.text);
  else inputs[input.name] = value.text;
}

/**
 * The input that a marked value fills first. A marked value leaves an optional input to the
 * unmarked pass while a required input of its kind is still empty.
 */
function markedInput(
  type: QuestionType,
  inputs: Readonly<Record<string, string>>,
  value: FoundValue,
): InputSpec | undefined {
  if (value.marker === undefined) return undefined;
  const input = emptyInput(type, inputs, value, MARKED_INPUTS[value.marker]);
  return input?.required === false && requiredEmpty(type, inputs, value) ? undefined : input;
}

/** True for a value that no input is left for: it is named, or joined to one, for another use. */
function isElsewhere(
  type: QuestionType,
  inputs: Readonly<Record<string, string>>,
  value: FoundValue,
): boolean {
  if (value.label !== undefined)
    return hasParties(type, value) || inputs[value.label] === value.text;
  return value.joined === true && !requiredEmpty(type, inputs, value);
}

/**
 * The input of a value of the second pass. Once no required input of its kind is empty, a marked
 * value goes to its marked inputs first.
 */
function restInput(
  type: QuestionType,
  inputs: Readonly<Record<string, string>>,
  value: FoundValue,
): InputSpec | undefined {
  if (isElsewhere(type, inputs, value)) return undefined;
  const own = value.marker === undefined ? undefined : MARKED_INPUTS[value.marker];
  if (own === undefined || requiredEmpty(type, inputs, value))
    return emptyInput(type, inputs, value);
  return emptyInput(type, inputs, value, own) ?? emptyInput(type, inputs, value);
}

const hasInput = (type: QuestionType, name: string): boolean =>
  type.inputs.some((input) => input.name === name);

/** True for a type about a trade of an amount of a base asset. */
export const isTrade = (type: QuestionType): boolean =>
  ["base", "quote", "amount"].every((name) => hasInput(type, name));

/** True for a type about an amount of one asset, such as a payment. */
const isPayment = (type: QuestionType): boolean =>
  hasInput(type, "amount") && (hasInput(type, "asset") || hasInput(type, "mint"));

/** The asset that a trade's amount counts, else the one that its verb names. */
const baseOf = (assets: readonly FoundValue[]): FoundValue | undefined =>
  assets.find(({ counted }) => counted) ?? assets.find(({ traded }) => traded !== undefined);

/**
 * The side of the trade seen from its base asset: `buy RLUSD with 100 XRP` sells 100 XRP.
 * Undefined when the question has no trade verb.
 */
export function tradeSide(values: readonly FoundValue[]): Side | undefined {
  const assets = values.filter(isNamedAsset);
  const object = assets.find(({ traded }) => traded !== undefined);
  if (object?.traded === undefined) return undefined;
  return baseOf(assets)?.text === object.text ? object.traded : otherSide(object.traded);
}

/** The assets of a payment: the delivered ones first, and of those the ones with a number. */
const byDelivery = (one: FoundValue, other: FoundValue): number =>
  Number(one.spent ?? false) - Number(other.spent ?? false) ||
  Number(other.counted ?? false) - Number(one.counted ?? false);

/** The assets with each one once, where it comes first. */
const once = (assets: readonly FoundValue[]): readonly FoundValue[] =>
  assets.filter(({ text }, index) => assets.findIndex((other) => other.text === text) === index);

/** The named assets in the order in which the type's inputs take them. */
function orderedAssets(type: QuestionType, values: readonly FoundValue[]): readonly FoundValue[] {
  const assets = values.filter(isNamedAsset);
  if (values.find(({ of }) => of !== undefined)?.of === UNKNOWN_ASSET && hasInput(type, "amount"))
    return [];
  if (isPayment(type)) return assets.toSorted(byDelivery);
  const base = isTrade(type) ? baseOf(assets) : undefined;
  return base === undefined ? assets : [base, ...assets.filter((asset) => asset !== base)];
}

/** True when the type states the amount of the asset in base units: drops, or a token's smallest unit. */
function inBaseUnits(type: QuestionType, input: InputSpec, asset: string | undefined): boolean {
  if (input.kind === "digits") return true;
  const coded = type.inputs.some(({ kind }) => kind === "xrpl-currency");
  return coded && (asset ?? XRP) === XRP;
}

/** True when the number's units are the ones of the input; a bare number with no asset is taken. */
function unitsFit(value: FoundValue, base: boolean): boolean {
  if (!base) return value.units !== "base";
  return value.units !== undefined || value.of === undefined;
}

/** True when the number counts the asset, or when it or the question names none. */
const countsAsset = ({ of }: FoundValue, asset: string | undefined): boolean =>
  of === undefined || asset === undefined || of === asset;

/** Puts in the input the number that counts the asset, when its units are the input's. */
function putAmount(
  type: QuestionType,
  inputs: Record<string, string>,
  name: string,
  numbers: readonly FoundValue[],
  asset: string | undefined,
): void {
  const input = type.inputs.find((candidate) => candidate.name === name);
  if (input === undefined || inputs[name] !== undefined) return;
  const base = inBaseUnits(type, input, asset);
  const found = numbers.find(
    (value) =>
      countsAsset(value, asset) && value.kinds.includes(input.kind) && unitsFit(value, base),
  );
  if (found !== undefined) inputs[name] = found.text;
}

/** Fills the amounts and the side, which depend on the assets that the type takes. */
function putNumbers(
  type: QuestionType,
  inputs: Record<string, string>,
  values: readonly FoundValue[],
  assets: readonly FoundValue[],
): void {
  const numbers = values.filter(isNumber);
  const [first, second] = assets;
  putAmount(type, inputs, "amount", numbers, first?.text);
  if (second !== undefined)
    putAmount(
      type,
      inputs,
      "sendMax",
      numbers.filter(({ of }) => of !== undefined),
      second.text,
    );
  const side = tradeSide(values);
  if (side !== undefined && hasInput(type, "side")) inputs["side"] ??= side;
}

/**
 * The inputs of a type from the values of a question: the marked and named addresses first, then the other
 * values in question order, each into the first empty input of its kind. The parties of a payment
 * fill only their own inputs, the delivered asset goes before the spent one, and an amount is the
 * number of its asset. `given` is kept.
 */
export function assignInputs(
  type: QuestionType,
  values: readonly FoundValue[],
  given: QuestionInputs = {},
): QuestionInputs {
  const inputs: Record<string, string> = { ...given };
  const rest: FoundValue[] = [];
  const fill = (value: FoundValue, input: InputSpec | undefined): void => {
    if (input !== undefined) put(type, inputs, input, value);
  };
  for (const value of values.filter((found) => isParty(type, found)))
    fill(value, partyInput(type, inputs, value));
  for (const value of values.filter(({ label }) => label !== undefined))
    fill(value, emptyInput(type, inputs, value, [value.label ?? ""]));
  const assets = once(orderedAssets(type, values));
  const others = values.filter(
    (value) => !isParty(type, value) && !isNamedAsset(value) && !isNumber(value),
  );
  for (const value of [...assets, ...others]) {
    const input = markedInput(type, inputs, value);
    if (input === undefined) rest.push(value);
    fill(value, input);
  }
  for (const value of rest) fill(value, restInput(type, inputs, value));
  putNumbers(type, inputs, values, assets);
  return inputs;
}

const isSafeInteger = (text: string): boolean =>
  DIGITS.test(text) && Number.isSafeInteger(Number(text));

/** The kit's currency code: `XRP`, a 3-character code, or 40 hex that is not the code of `XRP`. */
function isCurrencyCode(text: string): boolean {
  if (text === XRP || STANDARD_CODE.test(text)) return true;
  return HEX_CODE.test(text) && text.toUpperCase() !== XRP_HEX_CODE;
}

const PLAIN_CHECKS: Readonly<Record<string, (text: string) => boolean>> = {
  decimal: (text) => isDecimal(text),
  digits: (text) => DIGITS.test(text),
  integer: isSafeInteger,
  boolean: (text) => text === "true" || text === "false",
  word: (text) => WORD.test(text) && Array.from(text).length <= WORD_LIMIT,
  "xrpl-currency": isCurrencyCode,
};

function passesFormat(kind: string, text: string, adapters: readonly NetworkAdapter[]): boolean {
  return adapters.some((adapter) => adapter.formats[kind]?.(text) === true);
}

function passes(kind: string, text: string, adapters: readonly NetworkAdapter[]): boolean {
  const plain = PLAIN_CHECKS[kind];
  if (plain !== undefined) return plain(text);
  if (kind === "solana-mint-or-sol")
    return text === SOL || passesFormat("solana-mint", text, adapters);
  if (kind === "xrpl-asset-or-mpt")
    return passesFormat("xrpl-asset", text, adapters) || passesFormat("hex48", text, adapters);
  return passesFormat(kind === "base58-32" ? "solana-address" : kind, text, adapters);
}

/** The id of an asset name for an input kind that takes names, of its network only. */
function nameFor(
  kind: string,
  value: string,
  adapters: readonly NetworkAdapter[],
): string | undefined {
  const network = NAME_NETWORKS[kind];
  const adapter = adapters.find(({ id }) => id === network);
  const name = value.toLowerCase();
  return Object.entries(adapter?.assets ?? {}).find(([asset]) => asset.toLowerCase() === name)?.[1];
}

/** An asset name becomes its id; for an `xrpl-currency` input, the code of its id. */
function mapped(kind: string, value: string, adapters: readonly NetworkAdapter[]): string {
  const id = nameFor(kind, value, adapters);
  if (id === undefined) return value;
  return kind === "xrpl-currency" ? splitAsset(id).code : id;
}

/** The result of a kind's check: the value as the input takes it, or the kind that it failed. */
export type CheckResult =
  | { readonly ok: true; readonly value: string }
  | { readonly ok: false; readonly reason: "format"; readonly kind: InputKind };

/**
 * The value as the input takes it, or the format reason when it fails the check of the input's
 * kind. An asset name of the input's network is replaced by its id first.
 */
export function checkedInput(
  input: InputSpec,
  value: string,
  adapters: readonly NetworkAdapter[],
): CheckResult {
  const text = mapped(input.kind, value, adapters);
  if (!passes(input.kind, text, adapters)) {
    return { ok: false, reason: "format", kind: input.kind };
  }
  return { ok: true, value: text };
}

/**
 * The type's empty `issuer` filled from the asset names that were given for its `xrpl-currency`
 * inputs, as a name such as `RLUSD` stands for a code and an issuer; `inputs` otherwise.
 */
export function withIssuer(
  type: QuestionType,
  given: Readonly<Record<string, string>>,
  inputs: QuestionInputs,
  adapters: readonly NetworkAdapter[],
): QuestionInputs {
  if (!canTakeIssuer(type, inputs)) return inputs;
  for (const input of type.inputs) {
    const id = nameFor(input.kind, given[input.name] ?? "", adapters);
    const issuer =
      input.kind === "xrpl-currency" && id !== undefined ? splitAsset(id).issuer : undefined;
    if (issuer !== undefined) return { ...inputs, [ISSUER]: issuer };
  }
  return inputs;
}

/** True for the values that are the same in any case: `XRP`, `SOL` and the adapters' asset names. */
function caseless(token: string, adapters: readonly NetworkAdapter[]): boolean {
  const name = token.toLowerCase();
  return (
    isNativeSymbol(token) ||
    adapters.some((adapter) =>
      Object.keys(adapter.assets).some((asset) => asset.toLowerCase() === name),
    )
  );
}

/**
 * The value as the question holds it, when it is a whole value of the question: a token or one
 * part of a pair, never a piece of one. `XRP`, `SOL` and asset names may differ in case, and
 * `XRP` and `SOL` are returned in capitals.
 */
export function wholeValue(
  question: string,
  value: string,
  adapters: readonly NetworkAdapter[],
): string | undefined {
  const same = value.toLowerCase();
  const found = tokensOf(question)
    .flatMap((token) => [token, ...token.split(PAIR_SEPARATOR)])
    .find((part) => part === value || (part.toLowerCase() === same && caseless(part, adapters)));
  return found === undefined ? undefined : canonical(found);
}

const OTHER_MARK: Readonly<Record<PartyMark, PartyMark>> = {
  source: "destination",
  destination: "source",
};

/** True when the inputs put a marked value in an input of the other mark, or give another tag. */
function contradicts(inputs: QuestionInputs, value: FoundValue): boolean {
  if (value.kinds.includes(TAG)) {
    return inputs["destinationTag"] !== undefined && inputs["destinationTag"] !== value.text;
  }
  if (value.marker === undefined) return false;
  return MARKED_INPUTS[OTHER_MARK[value.marker]].some((name) => inputs[name] === value.text);
}

/**
 * True when inputs from elsewhere than the rules, such as the model, contradict what the question
 * marks: an address after `from` as a destination, one after `to` as a source, or another tag.
 */
export function contradictsMarks(
  inputs: QuestionInputs,
  question: string,
  adapters: readonly NetworkAdapter[],
): boolean {
  return findValues(question, adapters).some((value) => contradicts(inputs, value));
}
