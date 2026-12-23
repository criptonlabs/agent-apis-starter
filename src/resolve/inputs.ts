import { DIGITS } from "../catalog/types.ts";
import type { InputKind, InputSpec, QuestionInputs, QuestionType } from "../catalog/types.ts";
import type { NetworkAdapter, NetworkId } from "../networks/types.ts";
import { plainWord, withoutNetworkPhrases } from "./network-phrases.ts";
import { partiesUnclear, partyMarkAt, type PartyMark } from "./party-marks.ts";

/** A value that a question holds, with the input kinds that it fits. */
export interface FoundValue {
  /** The text for the input; an asset name is already replaced by its adapter's id. */
  readonly text: string;
  readonly kinds: readonly string[];
  /** Set for an address that follows `from my wallet`, `to` and their like, in either language. */
  readonly marker?: PartyMark;
  /** Set for every address of a question that does not tell who pays and who is paid. */
  readonly unclear?: true;
  /** The network that the value belongs to, when its format tells. */
  readonly network?: NetworkId;
}

const TAG_WORDS: ReadonlySet<string> = new Set(["tag", "etiqueta"]);

const PAIR_SEPARATOR = /[/-]/u;
// The kit's currency codes: `STANDARD_CODE` and `HEX_CODE`, with `XRP` and its hex form refused.
const STANDARD_CODE = /^[A-Za-z0-9?!@#$%^&*<>(){}[\]|]{3}$/;
const HEX_CODE = /^[0-9A-Fa-f]{40}$/;
const XRP_HEX_CODE = "0000000000000000000000005852500000000000";
const LEADING_MARKS = /^[¿¡("']+/u;
const TRAILING_MARKS: ReadonlySet<string> = new Set(["?", "!", ".", ",", ";", ":", ")", '"', "'"]);
/** At most 128 characters, none of them a space, a control, a format or a separator character. */
const WORD = /^[^\s\p{C}\p{Z}]+$/u;
const WORD_LIMIT = 128;
const LAMPORTS = "lamports";

const XRP = "XRP";
const SOL = "SOL";
const TAG = "tag";
const ISSUER = "issuer";

/** The names of the inputs that a marked address may fill. */
const MARKED_INPUTS: Readonly<Record<PartyMark, readonly string[]>> = {
  source: ["source", "payer"],
  destination: ["destination", "payTo", "recipient", "peer"],
};

/** The kinds that a value of a format also fits. */
const IMPLIED_KINDS: Readonly<Record<string, readonly string[]>> = {
  "xrpl-asset": ["xrpl-currency", "xrpl-asset-or-mpt"],
  hex48: ["xrpl-asset-or-mpt"],
  "solana-mint": ["solana-mint-or-sol"],
  "solana-address": ["base58-32"],
};

const ASSET_KINDS: ReadonlySet<string> = new Set([
  "xrpl-asset",
  "xrpl-asset-or-mpt",
  "xrpl-currency",
  "solana-mint",
  "solana-mint-or-sol",
]);

const ADDRESS_KINDS: readonly string[] = ["xrpl-address", "solana-address"];

/** The network whose asset names an input kind takes. */
const NAME_NETWORKS: Readonly<Record<string, NetworkId>> = {
  "xrpl-asset": "xrpl",
  "xrpl-asset-or-mpt": "xrpl",
  "xrpl-currency": "xrpl",
  "solana-mint": "solana",
  "solana-mint-or-sol": "solana",
};

/** Digits with an optional fraction after a dot: no sign, no exponent, no decimal comma. */
function isDecimal(text: string): boolean {
  const [whole = "", fraction, ...extra] = text.split(".");
  return (
    extra.length === 0 && DIGITS.test(whole) && (fraction === undefined || DIGITS.test(fraction))
  );
}

/** The token without its trailing marks, found with a loop: a regex here is slow on a long run. */
function withoutTrailingMarks(token: string): string {
  let end = token.length;
  while (end > 0 && TRAILING_MARKS.has(token.charAt(end - 1))) end--;
  return token.slice(0, end);
}

const stripMarks = (token: string): string =>
  withoutTrailingMarks(token.replace(LEADING_MARKS, ""));

const isLamports = (token: string | undefined): boolean => token?.toLowerCase() === LAMPORTS;

/** A number right before or right after `lamports` is a count of lamports, never an amount. */
function nextToLamports(token: string, previous?: string, next?: string): boolean {
  return isDecimal(token) && (isLamports(previous) || isLamports(next));
}

/** The whole tokens of a question, with the network phrases and the lamport counts taken out. */
function tokensOf(question: string): readonly string[] {
  const tokens = question
    .split(/\s+/u)
    .map(stripMarks)
    .filter((token) => token !== "");
  const counted = tokens.filter(
    (token, index) => !nextToLamports(token, tokens[index - 1], tokens[index + 1]),
  );
  return withoutNetworkPhrases(counted, plainWord);
}

const isNativeSymbol = (text: string): boolean => [XRP, SOL].includes(text.toUpperCase());

/** `XRP` and `SOL` in any case are the values `XRP` and `SOL`. */
const canonical = (text: string): string => (isNativeSymbol(text) ? text.toUpperCase() : text);

/** The kinds of the network's formats that the text passes, with the kinds that they imply. */
function formatKinds(text: string, adapter: NetworkAdapter): readonly string[] {
  const passed = Object.entries(adapter.formats)
    .filter(([, check]) => check(text))
    .map(([kind]) => kind);
  return passed.flatMap((kind) => [kind, ...(IMPLIED_KINDS[kind] ?? [])]);
}

/** The value of an asset name of any adapter, in any case; its kinds are the asset ones. */
function namedAsset(text: string, adapters: readonly NetworkAdapter[]): FoundValue | undefined {
  const name = text.toLowerCase();
  for (const adapter of adapters) {
    const id = Object.entries(adapter.assets).find(([asset]) => asset.toLowerCase() === name)?.[1];
    if (id !== undefined) {
      const kinds = formatKinds(id, adapter).filter((kind) => ASSET_KINDS.has(kind));
      return { text: id, kinds, network: adapter.id };
    }
  }
  return undefined;
}

/** The value of a text that one adapter's formats recognize. */
function formatted(text: string, adapters: readonly NetworkAdapter[]): FoundValue | undefined {
  for (const adapter of adapters) {
    const kinds = formatKinds(text, adapter);
    if (kinds.length > 0) return { text, kinds, network: adapter.id };
  }
  return undefined;
}

function classify(token: string, adapters: readonly NetworkAdapter[]): FoundValue | undefined {
  const text = canonical(token);
  if (isDecimal(text))
    return { text, kinds: DIGITS.test(text) ? ["decimal", "digits"] : ["decimal"] };
  if (text === SOL) return { text, kinds: ["solana-mint-or-sol"], network: "solana" };
  return namedAsset(text, adapters) ?? formatted(text, adapters);
}

const isAsset = (value: FoundValue): boolean => value.kinds.some((kind) => ASSET_KINDS.has(kind));

/** The two assets of a `BASE/QUOTE` token; undefined for any other token. */
function assetPair(
  token: string,
  adapters: readonly NetworkAdapter[],
): readonly FoundValue[] | undefined {
  const parts = token.split(PAIR_SEPARATOR);
  if (parts.length !== 2) return undefined;
  const values = parts.map((part) => classify(part, adapters));
  const [base, quote] = values;
  return base !== undefined && quote !== undefined && isAsset(base) && isAsset(quote)
    ? [base, quote]
    : undefined;
}

const isAddress = (value: FoundValue): boolean =>
  ADDRESS_KINDS.some((kind) => value.kinds.includes(kind));

function marked(value: FoundValue, words: readonly string[], index: number): FoundValue {
  const marker = isAddress(value) ? partyMarkAt(words, index) : undefined;
  return marker === undefined ? value : { ...value, marker };
}

/** The values of the token at `index`; `words` are the plain words of the tokens. */
function valuesOf(
  token: string,
  words: readonly string[],
  index: number,
  adapters: readonly NetworkAdapter[],
): readonly FoundValue[] {
  if (TAG_WORDS.has(words[index - 1] ?? "") && DIGITS.test(token))
    return [{ text: token, kinds: [TAG] }];
  const pair = assetPair(token, adapters);
  if (pair !== undefined) return pair;
  const value = classify(token, adapters);
  return value === undefined ? [] : [marked(value, words, index)];
}

/** The address with no mark, as the question's marks do not tell who pays and who is paid. */
const unclear = ({ marker: _marker, ...value }: FoundValue): FoundValue => ({
  ...value,
  unclear: true,
});

/**
 * The values of a question in question order: numbers, destination tags, assets, addresses, hashes
 * and signatures. A number is a whole token, so digits inside a word and a decimal comma give none.
 */
export function findValues(
  question: string,
  adapters: readonly NetworkAdapter[],
): readonly FoundValue[] {
  const tokens = tokensOf(question);
  const words = tokens.map(plainWord);
  const values = tokens.flatMap((token, index) => valuesOf(token, words, index, adapters));
  if (!partiesUnclear(words, values.filter(isAddress))) return values;
  return values.map((value) => (isAddress(value) ? unclear(value) : value));
}

function accepts(input: InputSpec, value: FoundValue): boolean {
  if (value.kinds.includes(TAG)) return input.name === "destinationTag";
  return value.kinds.includes(input.kind);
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

/**
 * The input of a value of the second pass. Once no required input of its kind is empty, a marked
 * value goes to its marked inputs first.
 */
function restInput(
  type: QuestionType,
  inputs: Readonly<Record<string, string>>,
  value: FoundValue,
): InputSpec | undefined {
  const own = value.marker === undefined ? undefined : MARKED_INPUTS[value.marker];
  if (own === undefined || requiredEmpty(type, inputs, value))
    return emptyInput(type, inputs, value);
  return emptyInput(type, inputs, value, own) ?? emptyInput(type, inputs, value);
}

/**
 * The inputs of a type from the values of a question: the marked addresses first, then the other
 * values in question order, each into the first empty input of its kind. The parties of a payment
 * fill only their own inputs. `given` is kept.
 */
export function assignInputs(
  type: QuestionType,
  values: readonly FoundValue[],
  given: QuestionInputs = {},
): QuestionInputs {
  const inputs: Record<string, string> = { ...given };
  const rest: FoundValue[] = [];
  const parties = values.filter((value) => isParty(type, value));
  for (const value of parties) {
    const input = partyInput(type, inputs, value);
    if (input !== undefined) put(type, inputs, input, value);
  }
  for (const value of values.filter((found) => !isParty(type, found))) {
    const input = markedInput(type, inputs, value);
    if (input === undefined) rest.push(value);
    else put(type, inputs, input, value);
  }
  for (const value of rest) {
    const input = restInput(type, inputs, value);
    if (input !== undefined) put(type, inputs, input, value);
  }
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
