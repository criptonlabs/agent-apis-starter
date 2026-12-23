/** The part of a payment that a question gives an address: who pays, or who is paid. */
export type PartyMark = "source" | "destination";

// Every word here is plain: lower case and without accents (`plainWord`). `pago` and `envio` are
// also the nouns, so they are no verbs here.
const words = (text: string): ReadonlySet<string> => new Set(text.split(" "));

const SOURCE_WORDS = words("from desde payer source sender pagador origen ordenante");
const DESTINATION_WORDS = words(
  "to a al hacia para payto pay-to recipient destination receiver beneficiary destinatario destino beneficiario",
);
/** The input that a word right before an address names, for an address that is no party. */
const LABELS: ReadonlyMap<string, string> = new Map([
  ["mint", "mint"],
  ["token", "mint"],
  ["issuer", "issuer"],
  ["emisor", "issuer"],
  ["reference", "reference"],
  ["referencia", "reference"],
]);

const PAY_VERBS = words(
  "pay pays paying send sends sending transfers paga pagan pagar pagara envia envian enviar enviara manda mandar transfiere transferir",
);
/** They say who pays before `by`, and in the passive who is paid. */
const PAID_WORDS = words("sent paid transferred enviado enviada pagado pagada transferido mandado");
const RECEIVE_VERBS = words(
  "receive receives receiving get gets got recibe reciben recibir recibira cobra cobrar",
);
const RECEIVED_WORDS = words("received recibido recibida cobrado");
const BY_WORDS = words("by por");
/** The most words between a participle and its `by`, as in `paid 10 XRP by`. */
const BY_DISTANCE = 3;
const PASSIVE_WORDS = words("is are was were be been being es fue sido siendo");
/** The words between an address and its verb, as in `is <address> ready to pay`. */
const AUXILIARIES = words(
  "can could will would should must has have had just already wants want ready able to ha han puede podria va a quiere debe listo lista para is are was were be been being es fue sido siendo",
);

/** `de` marks who pays only before a wallet noun: `de la cartera`, never `de` and an address. */
const OF_WORDS = words("de del");
const LINK_WORDS = words("de del of");
const ARTICLES = words("the my la el mi");
const WALLET_NOUNS = words("wallet address account cartera billetera monedero direccion cuenta");
const IS_WORDS = words("is es");
const JOIN_WORDS = words("and y e &");

const isIn = (set: ReadonlySet<string>, word: string | undefined): boolean =>
  word !== undefined && set.has(word);

/** True for a word that only names the address: a wallet noun, its article, or a `de` after one. */
function namesAddress(plain: readonly string[], at: number): boolean {
  if (isIn(WALLET_NOUNS, plain[at])) return true;
  if (isIn(LINK_WORDS, plain[at])) return isIn(WALLET_NOUNS, plain[at - 1]);
  return isIn(ARTICLES, plain[at]) && isIn(WALLET_NOUNS, plain[at + 1]);
}

/** Where the phrase of the address at `index` ends, before the words that only name the address. */
function phraseEnd(plain: readonly string[], index: number): number {
  let at = index - 1;
  while (namesAddress(plain, at)) at -= 1;
  return isIn(IS_WORDS, plain[at]) ? at - 1 : at;
}

/** The mark of a `by` at `at`: who sent or paid, or who received, a few words before it. */
function byMark(plain: readonly string[], at: number): PartyMark | undefined {
  const before = plain.slice(Math.max(0, at - 1 - BY_DISTANCE), at);
  if (isIn(RECEIVED_WORDS, plain[at - 1])) return "destination";
  return before.some((word) => PAID_WORDS.has(word)) ? "source" : undefined;
}

/** The mark of the phrase right before an address, such as `from my wallet`, `payer` or `sent by`. */
function phraseMark(plain: readonly string[], index: number): PartyMark | undefined {
  const at = phraseEnd(plain, index);
  const word = plain[at];
  if (isIn(SOURCE_WORDS, word)) return "source";
  if (isIn(DESTINATION_WORDS, word)) return "destination";
  if (isIn(BY_WORDS, word)) return byMark(plain, at);
  return isIn(OF_WORDS, word) && at < index - 1 ? "source" : undefined;
}

/** The mark of an address that is the subject of a verb, as in `<address> pays`. */
function subjectMark(plain: readonly string[], index: number): PartyMark | undefined {
  let at = index + 1;
  while (isIn(AUXILIARIES, plain[at])) at += 1;
  const verb = plain[at];
  if (isIn(RECEIVE_VERBS, verb)) return "destination";
  if (isIn(PAY_VERBS, verb)) return "source";
  if (!isIn(PAID_WORDS, verb)) return undefined;
  const isPassive = plain.slice(index + 1, at).some((word) => PASSIVE_WORDS.has(word));
  return isPassive || isIn(BY_WORDS, plain[at + 1]) ? "destination" : "source";
}

/** The mark of an address that is the object of a verb, as in `pays <address>`. */
function objectMark(plain: readonly string[], index: number): PartyMark | undefined {
  const verb = plain[phraseEnd(plain, index)];
  return isIn(PAY_VERBS, verb) || isIn(PAID_WORDS, verb) ? "destination" : undefined;
}

/**
 * The mark of the address at `index`: from the phrase that ends right before it, else from the
 * verb that it is the subject or the object of.
 */
export const partyMarkAt = (plain: readonly string[], index: number): PartyMark | undefined =>
  phraseMark(plain, index) ?? subjectMark(plain, index) ?? objectMark(plain, index);

/** The input that the word before the address at `index` names, such as `mint` or `issuer`. */
export const labelAt = (plain: readonly string[], index: number): string | undefined =>
  LABELS.get(plain[phraseEnd(plain, index)] ?? "");

/** True for an address that `and` joins to what is before it. */
export const isJoined = (plain: readonly string[], index: number): boolean =>
  isIn(JOIN_WORDS, plain[index - 1]);

/** An address of a question with its mark, if any. */
export interface PartyAddress {
  readonly text: string;
  readonly marker?: PartyMark | undefined;
}

const textsOf = (addresses: readonly PartyAddress[]): ReadonlySet<string> =>
  new Set(addresses.map(({ text }) => text));

/**
 * The test of the addresses whose part the question does not tell: all of them when two have the
 * same mark; else the ones with no mark when there are two or more, and any that has a mark elsewhere.
 */
export function unclearParties(
  addresses: readonly PartyAddress[],
): (address: PartyAddress) => boolean {
  const withMark = (mark: PartyMark): number =>
    textsOf(addresses.filter(({ marker }) => marker === mark)).size;
  if (withMark("source") > 1 || withMark("destination") > 1) return () => true;
  const marked = textsOf(addresses.filter(({ marker }) => marker !== undefined));
  const unmarked = textsOf(addresses.filter(({ text }) => !marked.has(text)));
  return ({ text, marker }) => marker === undefined && (unmarked.size > 1 || marked.has(text));
}
