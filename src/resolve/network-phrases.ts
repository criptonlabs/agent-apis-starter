import type { NetworkId } from "../networks/types.ts";

/** Words that tell the network of a question: they filter the types and add nothing to a score. */
export const NETWORK_PHRASES: readonly (readonly [
  phrase: readonly string[],
  network: NetworkId,
])[] = [
  [["xrpl"], "xrpl"],
  [["xrp", "ledger"], "xrpl"],
  [["ripple"], "xrpl"],
  [["solana"], "solana"],
  [["lamports"], "solana"],
];

/** A word in lower case and without accents. */
export function plainWord(text: string): string {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

/** The words of a text: lower case, no accents, split at anything that is not a letter or digit. */
export function wordsOf(text: string): readonly string[] {
  return plainWord(text)
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word !== "");
}

/** True when the words hold the phrase at `start`, whole words in order. */
export function phraseAt(words: readonly string[], phrase: readonly string[], start = 0): boolean {
  return phrase.length > 0 && phrase.every((word, offset) => words[start + offset] === word);
}

/** True when the words hold the phrase anywhere. */
export function holds(words: readonly string[], phrase: readonly string[]): boolean {
  return words.some((_, start) => phraseAt(words, phrase, start));
}

/** The length of the network phrase that starts at `start`, or 0. */
function networkPhraseLength(words: readonly string[], start: number): number {
  const found = NETWORK_PHRASES.find(([phrase]) => phraseAt(words, phrase, start));
  return found?.[0].length ?? 0;
}

/** The items of a text in order, with the words of every network phrase taken out. */
export function withoutNetworkPhrases<T>(
  items: readonly T[],
  wordOf: (item: T) => string,
): readonly T[] {
  const words = items.map(wordOf);
  const taken = new Set<number>();
  words.forEach((_, start) => {
    for (let offset = 0; offset < networkPhraseLength(words, start); offset += 1) {
      taken.add(start + offset);
    }
  });
  return items.filter((_, index) => !taken.has(index));
}
