import type { NetworkAdapter, NetworkId } from "../networks/types.ts";

/** The most characters (code points) that a question may have. */
const QUESTION_LIMIT = 2000;
const KEY_ARRAY_BYTES = 64;

const LONG_LINE = "Question refused: it has more than 2,000 characters.";

const SECRET_KINDS: Readonly<Record<NetworkId, string>> = {
  xrpl: "an XRPL family seed",
  solana: "a Solana secret key",
};

const BYTE = /^\d{1,3}$/;
const WORD_CHARACTER = /\w/;
/** Every character that no secret holds: the base58 and base64url alphabets, `.`, `_` and `-`. A secret glued to other text ends at one. */
const OUTSIDE_SECRET_ALPHABETS = /[^A-Za-z0-9_.-]+/u;

const secretLine = (kind: string): string =>
  `Question refused: it holds what looks like ${kind}. Never paste a secret into a question.`;

/**
 * True when the text has more code points than the limit. A code point takes at most two UTF-16
 * units, so only the start of a long text is counted.
 */
export function tooLong(text: string): boolean {
  if (text.length <= QUESTION_LIMIT) return false;
  return Array.from(text.slice(0, 2 * QUESTION_LIMIT + 2)).length > QUESTION_LIMIT;
}

/**
 * The bracketed lists of the text, each from a `[` to the next `]`. One pass: a `[` with no `]`
 * after it ends the search, so a long run of `[` costs no more than its length.
 */
function bracketed(text: string): readonly string[] {
  const lists: string[] = [];
  for (let open = text.indexOf("["); open !== -1; open = text.indexOf("[", open + 1)) {
    const close = text.indexOf("]", open + 1);
    if (close === -1) break;
    lists.push(text.slice(open, close + 1));
    open = close;
  }
  return lists;
}

/** The word without the characters before its first and after its last word character. */
function trimmedWord(word: string): string {
  const characters = Array.from(word);
  const first = characters.findIndex((character) => WORD_CHARACTER.test(character));
  if (first === -1) return "";
  const last = characters.findLastIndex((character) => WORD_CHARACTER.test(character));
  return characters.slice(first, last + 1).join("");
}

/** True for a JSON array of 64 numbers from 0 to 255, as a keypair file holds. */
function isKeyArray(text: string): boolean {
  const items = text
    .slice(1, -1)
    .split(",")
    .map((item) => item.trim());
  return (
    items.length === KEY_ARRAY_BYTES &&
    items.every((item) => BYTE.test(item) && Number(item) <= 255)
  );
}

const isCreditToken = (token: string): boolean =>
  token.startsWith("clc_") && token.split(".").length >= 3;

/** The kind of secret that a token of the question looks like, if any. */
function tokenSecret(token: string, adapters: readonly NetworkAdapter[]): string | undefined {
  if (isCreditToken(token)) return "a credit token";
  const adapter = adapters.find((candidate) => candidate.isSecretKey?.(token) === true);
  return adapter === undefined ? undefined : SECRET_KINDS[adapter.id];
}

/** The kind of secret that the text holds, if any: the LLM key, a key array or a secret-shaped word. */
const PART_SEPARATORS = /[-_.]+/u;

/** True when a `clc_` of the word is followed by at least two dots: a credit token that starts inside it. */
function creditTokenInside(word: string): boolean {
  const first = word.indexOf("clc_");
  const secondLastDot = word.lastIndexOf(".", word.lastIndexOf(".") - 1);
  return first !== -1 && secondLastDot >= first;
}

/**
 * The kind of secret that a word holds: a credit token that starts anywhere in it, the word whole,
 * or any of its parts split at `-`, `_` and `.`. Each check reads the word once.
 */
function wordSecret(word: string, adapters: readonly NetworkAdapter[]): string | undefined {
  const whole = trimmedWord(word);
  if (creditTokenInside(whole)) return "a credit token";
  for (const part of [whole, ...whole.split(PART_SEPARATORS)]) {
    const kind = tokenSecret(part, adapters);
    if (kind !== undefined) return kind;
  }
  return undefined;
}

export function secretIn(
  question: string,
  llmKey: string | undefined,
  adapters: readonly NetworkAdapter[],
): string | undefined {
  if (llmKey !== undefined && llmKey !== "" && question.includes(llmKey)) return "the LLM key";
  if (bracketed(question).some(isKeyArray)) return "a JSON key array";
  for (const word of question.split(OUTSIDE_SECRET_ALPHABETS)) {
    const kind = wordSecret(word, adapters);
    if (kind !== undefined) return kind;
  }
  return undefined;
}

/**
 * The line for a start refusal that would echo `value`, a text the developer typed after `names` (a
 * flag or a variable): when the value looks like a secret, the line names `names` and the kind, and
 * holds nothing of the value (`llmKey` is the configured LLM key, if any); otherwise undefined, and the caller echoes the value as it is.
 */
export function secretNamed(
  names: string,
  value: string,
  adapters: readonly NetworkAdapter[],
  llmKey?: string,
): string | undefined {
  const kind = secretIn(value, llmKey, adapters);
  return kind === undefined
    ? undefined
    : `${names} holds what looks like ${kind}. Never paste a secret there.`;
}

/**
 * The line that refuses a value typed at a prompt (D3 step 4): more than 2,000 characters, then a
 * secret kind. It names the input, or the option when `name` is undefined, and never the value.
 */
export function promptRefusal(
  name: string | undefined,
  value: string,
  adapters: readonly NetworkAdapter[],
  llmKey: string | undefined,
): string | undefined {
  const subject = name === undefined ? "The option" : `The value for ${name}`;
  if (tooLong(value)) return `${subject} has more than 2,000 characters.`;
  const kind = secretIn(value, llmKey, adapters);
  return kind === undefined
    ? undefined
    : `${subject} holds what looks like ${kind}. Never paste a secret into an input.`;
}

/**
 * The line that refuses a question before the rules and the model: one of more than 2,000
 * characters, or one that holds a value shaped like a secret. Nothing of the question is in it.
 */
export function questionRefusal(
  question: string,
  llmKey: string | undefined,
  adapters: readonly NetworkAdapter[],
): string | undefined {
  if (tooLong(question)) return LONG_LINE;
  const kind = secretIn(question, llmKey, adapters);
  return kind === undefined ? undefined : secretLine(kind);
}
