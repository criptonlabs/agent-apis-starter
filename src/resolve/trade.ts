export type Side = "buy" | "sell";

// Every word here is plain: lower case and without accents (`plainWord`).
const VERBS: ReadonlyMap<string, Side> = new Map(
  (
    [
      ["buy", "buy buying bought purchase purchasing comprar comprando compro compra comprase"],
      ["sell", "sell selling sold sale vender vendiendo vendo venta vendiese"],
      ["sell", "swap swapping convert converting exchange exchanging"],
      ["sell", "cambiar cambiando cambio intercambiar intercambiando convertir convirtiendo"],
    ] as const
  ).flatMap(([side, names]) => names.split(" ").map((name) => [name, side] as const)),
);

/** `get for 100 XRP` gives 100 XRP: these words sell only before `for`. */
const RECEIVE_WORDS: ReadonlySet<string> = new Set(
  "get receive obtengo obtener recibo recibir consigo dan darian".split(" "),
);
const FOR_WORDS: ReadonlySet<string> = new Set(["for", "por"]);

/** After a verb, these words come before the other asset: `sold for RLUSD`, `bought with XRP`. */
const OTHER_WORDS: ReadonlySet<string> = new Set(["for", "por", "with", "con"]);

const SPEND_WORDS: ReadonlySet<string> = new Set(
  "with using spending spend con usando gastando gastar utilizando".split(" "),
);
const SPEND_FILLERS: ReadonlySet<string> = new Set(
  "at most up to max maximum only a my the como maximo hasta mi mis el la los solo un una".split(
    " ",
  ),
);

/** The side of the first trade verb of the plain words, and where it is. */
export function verbOf(
  words: readonly string[],
): { readonly side: Side; readonly index: number } | undefined {
  for (const [index, word] of words.entries()) {
    const receives = RECEIVE_WORDS.has(word) && FOR_WORDS.has(words[index + 1] ?? "");
    const side = receives ? "sell" : VERBS.get(word);
    if (side !== undefined) return { side, index };
  }
  return undefined;
}

/** True when the asset after the trade verb at `index` is the other one, as in `sold for`. */
export const isBeforeOther = (words: readonly string[], index: number): boolean =>
  VERBS.has(words[index] ?? "") && OTHER_WORDS.has(words[index + 1] ?? "");

export const otherSide = (side: Side): Side => (side === "buy" ? "sell" : "buy");

/** True when the words before `index` say that the asset there is spent, such as `with my`. */
export function isSpent(words: readonly string[], index: number): boolean {
  let at = index - 1;
  while (SPEND_FILLERS.has(words[at] ?? "")) at -= 1;
  return SPEND_WORDS.has(words[at] ?? "");
}
