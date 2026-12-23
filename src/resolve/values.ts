import { DIGITS } from "../catalog/types.ts";
import type { NetworkAdapter, NetworkId } from "../networks/types.ts";
import { plainWord, withoutNetworkPhrases } from "./network-phrases.ts";
import {
  isDecimal,
  isMargin,
  isReference,
  isScale,
  numberAt,
  type NumberRead,
  spelledAt,
  type Units,
} from "./numbers.ts";
import { isJoined, labelAt, partyMarkAt, type PartyMark, unclearParties } from "./party-marks.ts";
import { tagOf, type TagRead } from "./tags.ts";
import { isBeforeOther, isSpent, type Side, verbOf } from "./trade.ts";

/** A value that a question holds, with the input kinds that it fits. */
export interface FoundValue {
  /** The text for the input; an asset name is already replaced by its adapter's id. */
  readonly text: string;
  readonly kinds: readonly string[];
  /** Set for an address that follows `from my wallet`, `to` and their like, in either language. */
  readonly marker?: PartyMark;
  /** Set for an address that a word names as another input, such as `mint` or `issuer`. */
  readonly label?: string;
  /** Set for an address that `and` joins to what is before it. */
  readonly joined?: true;
  /** Set for an address when the question does not tell whether it pays or is paid. */
  readonly unclear?: true;
  /** The text as the question writes it, when `text` is another form of it. */
  readonly shown?: string;
  /** Set for a number: the text of the asset it counts, or `UNKNOWN_ASSET`. */
  readonly of?: string;
  readonly units?: Units;
  /** Set for a word that changes the amount beside it, such as `half` or `twice`. */
  readonly scales?: true;
  /** Set for an asset with a number of its own. */
  readonly counted?: true;
  /** Set for an asset that the question says is spent, as in `with my XRP`. */
  readonly spent?: true;
  /** Set for the asset that the question's trade verb names, with the side of the verb. */
  readonly traded?: Side;
  /** The network that the value belongs to, when its format tells. */
  readonly network?: NetworkId;
}

/** The asset of a number whose symbol no adapter knows, such as `USD` with no issuer. */
export const UNKNOWN_ASSET = "?";

/** The kinds of what a question holds that no format of a network tells. */
export const TAG = "tag";
export const PERCENT = "percent";
export const WINDOW = "window";
export const UNREAD_NUMBER = "unread-number";
export const UNREAD_ASSET = "unread-asset";
/** A number that names something else than an amount, such as `invoice 42`. */
const REFERENCE = "reference";

export const PAIR_SEPARATOR = /[/-]/u;
const LEADING_MARKS = /^[¿¡("']+/u;
const TRAILING_MARKS: ReadonlySet<string> = new Set(["?", "!", ".", ",", ";", ":", ")", '"', "'"]);
const LAMPORTS = "lamports";
/** A field name glued to its value, such as `payTo=` or `amount:`; a tag is read on its own. */
const GLUED_FIELD =
  /^(payer|payto|source|sender|destination|recipient|receiver|issuer|mint|reference|amount|asset|side)[=:](?=.)/i;

const XRP = "XRP";
const SOL = "SOL";

// Plain words: lower case and without accents.
const NAMED_UNITS: ReadonlySet<string> = new Set(["unit", "units", "unidad", "unidades"]);
const BASE_UNITS: ReadonlySet<string> = new Set(
  "base atomic atomicas minimas smallest minimum drop drops".split(" "),
);
const DROPS: ReadonlySet<string> = new Set(["drop", "drops"]);
const OF_WORDS: ReadonlySet<string> = new Set(["of", "de"]);
const SYMBOL = /^[A-Z][A-Z0-9]{2,5}$/;
const CURRENCIES: ReadonlySet<string> = new Set(
  "usd dollar dollars dolar dolares eur euro euros btc bitcoin eth usdt".split(" "),
);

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
export function tokensOf(question: string): readonly string[] {
  const tokens = question
    .split(/\s+/u)
    .flatMap((token) => token.replace(GLUED_FIELD, "$1 ").split(" "))
    .map(stripMarks)
    .filter((token) => token !== "");
  const counted = tokens.filter(
    (token, index) => !nextToLamports(token, tokens[index - 1], tokens[index + 1]),
  );
  return withoutNetworkPhrases(counted, plainWord);
}

export const isNativeSymbol = (text: string): boolean => [XRP, SOL].includes(text.toUpperCase());

/** `XRP` and `SOL` in any case are the values `XRP` and `SOL`. */
export const canonical = (text: string): string =>
  isNativeSymbol(text) ? text.toUpperCase() : text;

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

/** The value of a token that is no number: a symbol, an asset name, or a text of a known format. */
function classify(token: string, adapters: readonly NetworkAdapter[]): FoundValue | undefined {
  const text = canonical(token);
  if (isDecimal(text)) return undefined;
  if (text === SOL) return { text, kinds: ["solana-mint-or-sol"], network: "solana" };
  return namedAsset(text, adapters) ?? formatted(text, adapters);
}

export const isAsset = (value: FoundValue): boolean =>
  value.kinds.some((kind) => ASSET_KINDS.has(kind));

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

export const isAddress = (value: FoundValue): boolean =>
  ADDRESS_KINDS.some((kind) => value.kinds.includes(kind));

function marked(value: FoundValue, words: readonly string[], index: number): FoundValue {
  if (!isAddress(value)) return value;
  const label = labelAt(words, index);
  if (label !== undefined) return { ...value, label };
  const marker = partyMarkAt(words, index);
  if (marker !== undefined) return { ...value, marker };
  return isJoined(words, index) ? { ...value, joined: true } : value;
}

/** The address with no mark, as the question's marks do not tell who pays and who is paid. */
const unclear = ({ marker: _marker, ...value }: FoundValue): FoundValue => ({
  ...value,
  unclear: true,
});

/** An asset by its name or its id with an issuer, never an address that may also be a mint. */
export const isNamedAsset = (value: FoundValue): boolean => isAsset(value) && !isAddress(value);

/** True for a number that is an amount, read or not. */
export const isNumber = (value: FoundValue): boolean =>
  value.kinds.includes("decimal") || value.kinds.includes(UNREAD_NUMBER);

/** The values that start at a token, and how many tokens they take. */
interface Cell {
  readonly index: number;
  readonly size: number;
  readonly values: readonly FoundValue[];
}

interface Reading {
  readonly tokens: readonly string[];
  readonly words: readonly string[];
  readonly adapters: readonly NetworkAdapter[];
  readonly tag: TagRead | undefined;
}

const NUMBER_KINDS: Readonly<Record<NumberRead["kind"], readonly string[]>> = {
  number: ["decimal"],
  percent: [PERCENT],
  window: [WINDOW],
  unread: [UNREAD_NUMBER],
};

function numberCell({ tokens, words }: Reading, index: number): Cell | undefined {
  const read = numberAt(words, index);
  if (read === undefined) return undefined;
  const { kind, text, size } = read;
  const kinds = kind === "number" && DIGITS.test(text) ? ["decimal", "digits"] : NUMBER_KINDS[kind];
  const shown = tokens.slice(index, index + size).join(" ");
  return { index, size, values: [shown === text ? { text, kinds } : { text, kinds, shown }] };
}

/** True for a token that is an asset or a currency, such as `RLUSD` or `euros`. */
function isMoney({ tokens, words, adapters }: Reading, index: number): boolean {
  const value = classify(tokens[index] ?? "", adapters);
  return value === undefined ? CURRENCIES.has(words[index] ?? "") : isNamedAsset(value);
}

/** An amount in words before its asset, such as `ten` or `all my`, or a word that changes one. */
function spelledCell(reading: Reading, index: number): Cell | undefined {
  const { tokens, words } = reading;
  const kinds = [UNREAD_NUMBER];
  if (isScale(words, index))
    return cell(index, [{ text: tokens[index] ?? "", kinds, scales: true }]);
  const spelled = spelledAt(words, index);
  if (spelled === undefined || !isMoney(reading, spelled.at)) return undefined;
  const text = tokens.slice(index, spelled.at).join(" ");
  return { index, size: spelled.size, values: [{ text, kinds }] };
}

const cell = (index: number, values: readonly FoundValue[]): Cell => ({ index, size: 1, values });

function cellAt(reading: Reading, index: number): Cell | undefined {
  const { tokens, words, adapters, tag } = reading;
  const token = tokens[index] ?? "";
  if (tag?.end === index) return cell(index, [{ text: tag.text, kinds: [TAG] }]);
  const pair = assetPair(token, adapters);
  if (pair !== undefined) return cell(index, pair);
  const value = classify(token, adapters);
  if (value === undefined) return numberCell(reading, index) ?? spelledCell(reading, index);
  const found = marked(value, words, index);
  return cell(index, [found.text === token ? found : { ...found, shown: token }]);
}

function cellsOf(reading: Reading): readonly Cell[] {
  const cells: Cell[] = [];
  for (let index = 0; index < reading.tokens.length;) {
    const found = cellAt(reading, index);
    if (found !== undefined) cells.push(found);
    index += found?.size ?? 1;
  }
  return cells;
}

/** What follows a number: where its asset may be, and its units, as in `5000 base units of`. */
function unitsAfter(
  words: readonly string[],
  start: number,
): { readonly at: number; readonly units?: Units; readonly drops: boolean } {
  let at = start;
  const isUnit = (word: string): boolean => NAMED_UNITS.has(word) || BASE_UNITS.has(word);
  while (isUnit(words[at] ?? "") || OF_WORDS.has(words[at] ?? "")) at += 1;
  const skipped = words.slice(start, at);
  const drops = skipped.some((word) => DROPS.has(word));
  if (skipped.some((word) => BASE_UNITS.has(word))) return { at, units: "base", drops };
  return skipped.some((word) => NAMED_UNITS.has(word))
    ? { at, units: "named", drops }
    : { at, drops };
}

/** The numbers with the asset that each counts, and the assets with a number, by token index. */
interface Links {
  /** From a number's index to its asset and units. */
  readonly numbers: Map<number, Pick<FoundValue, "of" | "units">>;
  /** From an asset's index to the index where its phrase starts: its own, or its number's. */
  readonly assets: Map<number, number>;
  readonly unknown: Map<number, FoundValue>;
}

const assetOf = (found: Cell | undefined): FoundValue | undefined =>
  found?.values.find(isNamedAsset);

/** The unknown asset symbol at a token that holds no value, such as `USD` or `euros`. */
function unknownAt({ tokens, words }: Reading, at: number): FoundValue | undefined {
  const token = tokens[at] ?? "";
  if (!SYMBOL.test(token) && !CURRENCIES.has(words[at] ?? "")) return undefined;
  return { text: token, kinds: [UNREAD_ASSET] };
}

/** The asset right before a number, when no other number counts it. */
const assetBefore = (
  byIndex: ReadonlyMap<number, Cell>,
  index: number,
  links: Links,
): FoundValue | undefined =>
  links.assets.has(index - 1) ? undefined : assetOf(byIndex.get(index - 1));

/** Links one number to the asset after it, else to the one right before it that has no number. */
function linkNumber(
  reading: Reading,
  byIndex: ReadonlyMap<number, Cell>,
  { index, size }: Cell,
  links: Links,
): string | undefined {
  const { at, drops } = unitsAfter(reading.words, index + size);
  const next = assetOf(byIndex.get(at));
  if (next !== undefined) {
    links.assets.set(at, index);
    return next.text;
  }
  const unknown = byIndex.has(at) ? undefined : unknownAt(reading, at);
  if (unknown !== undefined) {
    links.unknown.set(at, unknown);
    return UNKNOWN_ASSET;
  }
  const before = assetBefore(byIndex, index, links);
  if (before === undefined) return drops ? XRP : undefined;
  links.assets.set(index - 1, index - 1);
  return before.text;
}

/** The units that a number's phrase says, before its asset or after it. */
function unitsOf(words: readonly string[], { index, size }: Cell): Units | undefined {
  const { at, units } = unitsAfter(words, index + size);
  return units ?? unitsAfter(words, at + 1).units;
}

function linksOf(reading: Reading, cells: readonly Cell[]): Links {
  const byIndex = new Map(cells.map((found) => [found.index, found]));
  const links: Links = { numbers: new Map(), assets: new Map(), unknown: new Map() };
  for (const found of cells) {
    if (!found.values.some(isNumber)) continue;
    const of = linkNumber(reading, byIndex, found, links);
    const units = unitsOf(reading.words, found);
    links.numbers.set(found.index, {
      ...(of === undefined ? {} : { of }),
      ...(units === undefined ? {} : { units }),
    });
  }
  return links;
}

/** The first asset with what the words say of it: a number of its own, spent, or traded. */
function assetFacts(
  { words }: Reading,
  { index }: Cell,
  links: Links,
  traded: { readonly index: number; readonly side: Side } | undefined,
): Partial<FoundValue> {
  const start = links.assets.get(index);
  return {
    ...(start === undefined ? {} : { counted: true }),
    ...(isSpent(words, start ?? index) ? { spent: true } : {}),
    ...(traded?.index === index ? { traded: traded.side } : {}),
  };
}

/** The asset that a trade verb at `index` names: the next one or, in `sold for`, the one before. */
function objectOf(
  words: readonly string[],
  cells: readonly Cell[],
  index: number,
): Cell | undefined {
  const assets = cells.filter((found) => assetOf(found) !== undefined);
  const next = assets.find((found) => found.index > index);
  const before = assets.findLast((found) => found.index < index);
  if (!isBeforeOther(words, index)) return next ?? before;
  return before ?? assets.find((found) => found !== next) ?? next;
}

/** The asset of the first trade verb, with the side of the verb. */
function tradedAsset(
  words: readonly string[],
  cells: readonly Cell[],
): { readonly index: number; readonly side: Side } | undefined {
  const verb = verbOf(words);
  if (verb === undefined) return undefined;
  const object = objectOf(words, cells, verb.index);
  return object === undefined ? undefined : { index: object.index, side: verb.side };
}

/** What a number with no asset is, from the words before it: a margin, a reference or an amount. */
function kindsAlone(words: readonly string[], index: number, value: FoundValue): readonly string[] {
  if (value.scales) return value.kinds;
  if (value.kinds.includes("decimal") && isMargin(words, index)) return [PERCENT];
  return isReference(words, index) ? [REFERENCE] : value.kinds;
}

/** A number with its asset and units or, with no asset, with the kind that its phrase tells. */
function linkedNumber(
  reading: Reading,
  index: number,
  value: FoundValue,
  links: Links,
): FoundValue {
  const link = links.numbers.get(index) ?? {};
  if (link.of !== undefined) return { ...value, ...link };
  return { ...value, ...link, kinds: kindsAlone(reading.words, index, value) };
}

/** Every value of the cells in question order, with the facts of its phrase. */
function linkedValues(reading: Reading, cells: readonly Cell[]): readonly FoundValue[] {
  const links = linksOf(reading, cells);
  const traded = tradedAsset(reading.words, cells);
  const found = cells.map(({ values, ...at }): Cell => {
    const [first, ...rest] = values;
    if (first === undefined) return { ...at, values };
    if (isNumber(first)) return { ...at, values: [linkedNumber(reading, at.index, first, links)] };
    if (!isNamedAsset(first)) return { ...at, values };
    const facts = assetFacts(reading, { ...at, values }, links, traded);
    return { ...at, values: [{ ...first, ...facts }, ...rest] };
  });
  const unknown = [...links.unknown].map(([index, value]) => cell(index, [value]));
  return [...found, ...unknown]
    .toSorted((one, other) => one.index - other.index)
    .flatMap(({ values }) => values);
}

/**
 * No number may be the amount when a word such as `half` changes it. Else the ones that may be it
 * are the ones that count an asset or, when none does, the only one. Any other is not read, so that
 * it is never taken for the amount.
 */
function settledNumbers(values: readonly FoundValue[]): readonly FoundValue[] {
  const numbers = values.filter(isNumber);
  const scaled = numbers.some(({ scales }) => scales);
  const linked = numbers.some(({ of }) => of !== undefined);
  if (!scaled && !linked && numbers.length < 2) return values;
  return values.map((value) =>
    isNumber(value) && (scaled || value.of === undefined)
      ? { ...value, kinds: [UNREAD_NUMBER] }
      : value,
  );
}

/**
 * The values of a question in question order: numbers, destination tags, assets, addresses, hashes,
 * signatures, percentages and periods. A number with two readings, such as `1.000` or `10,5`, and
 * an unknown asset symbol are values of their own kind, which no input takes.
 */
export function findValues(
  question: string,
  adapters: readonly NetworkAdapter[],
): readonly FoundValue[] {
  const tokens = tokensOf(question);
  const words = tokens.map(plainWord);
  const reading: Reading = { tokens, words, adapters, tag: tagOf(words) };
  const values = settledNumbers(linkedValues(reading, cellsOf(reading)));
  const isParty = (value: FoundValue): boolean => isAddress(value) && value.label === undefined;
  const isUnclear = unclearParties(values.filter(isParty));
  return values.map((value) => (isParty(value) && isUnclear(value) ? unclear(value) : value));
}
