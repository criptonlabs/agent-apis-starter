/** The destination tag of a question: its number and the tokens that hold it. */
export interface TagRead {
  readonly text: string;
  readonly start: number;
  readonly end: number;
}

// Every word here is plain: lower case and without accents (`plainWord`).
const TAG_WORDS: ReadonlySet<string> = new Set(["tag", "etiqueta"]);
const FILLERS: ReadonlySet<string> = new Set(
  "destination destino de is es number numero no nº n.º num = : # of the la el".split(" "),
);
const NEGATIONS: ReadonlySet<string> = new Set(["no", "without", "sin"]);
const BEFORE_TAG: ReadonlySet<string> = new Set(["a", "any", "destination", "una", "ninguna"]);
const TAG_NUMBER = /^#?(\d+)$/;
const GLUED_TAG = /^(?:tag|etiqueta)[=:#]+(\d+)$/;

/** The number after the tag word at `start`, past words such as `de destino` or `number`. */
function numberAfter(words: readonly string[], start: number): TagRead | undefined {
  let end = start + 1;
  while (FILLERS.has(words[end] ?? "")) end += 1;
  const text = TAG_NUMBER.exec(words[end] ?? "")?.[1];
  return text === undefined ? undefined : { text, start, end };
}

/** The first destination tag of a question's plain words. */
export function tagOf(words: readonly string[]): TagRead | undefined {
  for (const [start, word] of words.entries()) {
    const glued = GLUED_TAG.exec(word)?.[1];
    if (glued !== undefined) return { text: glued, start, end: start };
    const found = TAG_WORDS.has(word) ? numberAfter(words, start) : undefined;
    if (found !== undefined) return found;
  }
  return undefined;
}

/** True for a tag word that `without`, `no` or `sin` takes away. */
function isNegated(words: readonly string[], index: number): boolean {
  let at = index - 1;
  while (BEFORE_TAG.has(words[at] ?? "")) at -= 1;
  return NEGATIONS.has(words[at] ?? "");
}

/** True when the question asks for a destination tag and gives no number that is one. */
export function asksForTag(words: readonly string[]): boolean {
  const named = words.some((word, index) => TAG_WORDS.has(word) && !isNegated(words, index));
  return named && tagOf(words) === undefined;
}
