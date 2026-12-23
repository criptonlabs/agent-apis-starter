/** The part of a payment that a question gives an address: who pays, or who is paid. */
export type PartyMark = "source" | "destination";

// Every word here is plain: lower case and without accents (`plainWord`).
const SOURCE_WORDS: ReadonlySet<string> = new Set(["from", "desde"]);
const DESTINATION_WORDS: ReadonlySet<string> = new Set(["to", "a", "al", "hacia", "para"]);
/** `sent by` and its like mark who pays; `by` alone says nothing. */
const BY_WORDS: ReadonlySet<string> = new Set(["by", "por"]);
const PAID_WORDS: ReadonlySet<string> = new Set([
  "sent",
  "paid",
  "enviado",
  "enviada",
  "pagado",
  "pagada",
]);
/** `de` marks who pays only before a wallet noun: `de la cartera`, never `de` and an address. */
const OF_WORDS: ReadonlySet<string> = new Set(["de", "del"]);
const LINK_WORDS: ReadonlySet<string> = new Set([...OF_WORDS, "of"]);
const ARTICLES: ReadonlySet<string> = new Set(["the", "my", "la", "el", "mi"]);
const WALLET_NOUNS: ReadonlySet<string> = new Set([
  "wallet",
  "address",
  "account",
  "cartera",
  "billetera",
  "monedero",
  "direccion",
  "cuenta",
]);

const isIn = (set: ReadonlySet<string>, word: string | undefined): boolean =>
  word !== undefined && set.has(word);

/** True for a word that only names the address: a wallet noun, its article, or a `de` after one. */
function namesAddress(words: readonly string[], at: number): boolean {
  if (isIn(WALLET_NOUNS, words[at])) return true;
  if (isIn(LINK_WORDS, words[at])) return isIn(WALLET_NOUNS, words[at - 1]);
  return isIn(ARTICLES, words[at]) && isIn(WALLET_NOUNS, words[at + 1]);
}

/**
 * The mark of the address at `index`, from the phrase that ends right before it: `from`, `to` and
 * their Spanish forms, or `sent by`, with an optional name of the address, such as `my wallet`.
 */
export function partyMarkAt(words: readonly string[], index: number): PartyMark | undefined {
  let at = index - 1;
  while (namesAddress(words, at)) at -= 1;
  const word = words[at];
  if (isIn(SOURCE_WORDS, word)) return "source";
  if (isIn(DESTINATION_WORDS, word)) return "destination";
  if (isIn(BY_WORDS, word)) return isIn(PAID_WORDS, words[at - 1]) ? "source" : undefined;
  return isIn(OF_WORDS, word) && at < index - 1 ? "source" : undefined;
}

/** An address of a question with its mark, if any. */
export interface PartyAddress {
  readonly text: string;
  readonly marker?: PartyMark | undefined;
}

const countOf = (addresses: readonly PartyAddress[]): number =>
  new Set(addresses.map(({ text }) => text)).size;

/**
 * True when the question does not tell who pays and who is paid: two addresses have the same mark,
 * or it holds `from` or `desde` and two addresses, and none of them has a mark.
 */
export function partiesUnclear(
  words: readonly string[],
  addresses: readonly PartyAddress[],
): boolean {
  const withMark = (mark: PartyMark | undefined): number =>
    countOf(addresses.filter(({ marker }) => marker === mark));
  if (withMark("source") > 1 || withMark("destination") > 1) return true;
  return (
    withMark(undefined) > 1 &&
    addresses.every(({ marker }) => marker === undefined) &&
    words.some((word) => SOURCE_WORDS.has(word))
  );
}
