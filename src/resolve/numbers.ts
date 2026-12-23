import { DIGITS } from "../catalog/types.ts";

/** What a number of a question counts: base units, `units` with no more detail, or not told. */
export type Units = "base" | "named";

/** A number of a question: the tokens it takes from its own, and what they say. */
export type NumberRead =
  | { readonly kind: "number"; readonly text: string; readonly size: number }
  | { readonly kind: "percent"; readonly text: string; readonly size: number }
  | { readonly kind: "window"; readonly text: string; readonly size: number }
  | { readonly kind: "unread"; readonly text: string; readonly size: number };

// Every word here is plain: lower case and without accents (`plainWord`).
const words = (text: string): ReadonlySet<string> => new Set(text.split(" "));

const SCALE_WORDS = words("k mil miles thousand million millions millon millones billion");
const PERCENT_WORDS = words("% percent pct porciento");
const MARGIN_WORDS = words("slippage tolerance margin deslizamiento tolerancia margen");
const MARGIN_FILLERS = words("of de del is es max maximum maximo at most a un una");
const LAST_WORDS = words("last past ultima ultimo ultimas ultimos");
const THIS_WORDS = words("this este esta");
const PAST_DAYS = words("yesterday ayer");
/** A number after one of these names a document, a ledger or an hour, never an amount. */
const REFERENCE_WORDS = words(
  "invoice factura receipt recibo order pedido ledger block bloque slot at las",
);
const REFERENCE_FILLERS = words("number numero no num id is es");
const SCALES = words("half twice thrice double triple mitad doble");
const TIMES_WORDS = words("times veces");
const NUMBER_WORDS = words(
  "one two three four five six seven eight nine ten eleven twelve fifteen twenty thirty forty fifty sixty seventy eighty ninety hundred thousand million un uno dos tres cuatro cinco seis siete ocho nueve diez once doce quince veinte treinta cuarenta cincuenta sesenta setenta ochenta noventa cien ciento doscientos quinientos mil millon",
);
const ALL_WORDS = words("all todo todos toda todas");
const OWN_WORDS = words("my mi mis our");
/** The letter of each period word, as in the API's windows, and its count of days, if any. */
const PERIODS: ReadonlyMap<string, string> = new Map(
  [
    ["h", "h hour hours hora horas"],
    ["d", "d day days dia dias"],
    ["w", "w week weeks semana semanas"],
    ["mo", "month months mes meses"],
    ["y", "y year years ano anos"],
    ["min", "min minute minutes minuto minutos"],
  ].flatMap(([unit = "", names = ""]) => names.split(" ").map((name) => [name, unit] as const)),
);
/** The windows of the API that are a whole number of another period. */
const SAME_WINDOW: Readonly<Record<string, string>> = {
  "1d": "24h",
  "1w": "7d",
  "1mo": "30d",
};
const GLUED_PERIOD = /^(\d{1,4})([a-z]{1,3})$/;
/** A dot before the only three decimals of 1 to 999: a decimal in English, thousands in Spanish. */
const TWO_READINGS = /^[1-9]\d{0,2}\.\d{3}$/;
/** A number in another form: a sign or a currency, then digits with their separators, then a suffix. */
const NUMBER_FORM = /^[-+~≈#$€£]{0,3}(\d[\d.,'_]*)([^\d]*)(\d*)$/;
const NUMBER_SUFFIXES = words("k m $ € £ xrp rlusd sol usdc eurc usd eur");
const EXPONENTS = words("e e- e+");

/** Digits with an optional fraction after a dot: no sign, no exponent, no decimal comma. */
export function isDecimal(text: string): boolean {
  const [whole = "", fraction, ...extra] = text.split(".");
  return (
    extra.length === 0 && DIGITS.test(whole) && (fraction === undefined || DIGITS.test(fraction))
  );
}

const isTwoReadings = (text: string): boolean => TWO_READINGS.test(text);

interface Period {
  readonly count: string;
  readonly unit: string | undefined;
  readonly size: number;
}

/** The count and the unit of a glued period, such as `7d`. */
function gluedPeriod(word: string): Period | undefined {
  const [, count, name = ""] = GLUED_PERIOD.exec(word) ?? [];
  return count === undefined ? undefined : { count, unit: PERIODS.get(name), size: 1 };
}

/** The count and the unit of `7d`, `7 days` or `last week` at `index`, and how many words it takes. */
function periodAt(plain: readonly string[], index: number): Period {
  const word = plain[index] ?? "";
  const glued = gluedPeriod(word);
  if (glued !== undefined) return glued;
  if (DIGITS.test(word)) return { count: word, unit: PERIODS.get(plain[index + 1] ?? ""), size: 2 };
  const isLast = LAST_WORDS.has(plain[index - 1] ?? "");
  return { count: "1", unit: isLast ? PERIODS.get(word) : undefined, size: 1 };
}

/** A period that no window of the API holds, such as `this month` or `yesterday`. */
function otherPeriodAt(plain: readonly string[], index: number): NumberRead | undefined {
  const word = plain[index] ?? "";
  if (PAST_DAYS.has(word)) return { kind: "window", text: word, size: 1 };
  const next = plain[index + 1] ?? "";
  if (!THIS_WORDS.has(word) || !PERIODS.has(next)) return undefined;
  return { kind: "window", text: `${word} ${next}`, size: 2 };
}

function windowAt(plain: readonly string[], index: number): NumberRead | undefined {
  const { count, unit, size } = periodAt(plain, index);
  if (unit === undefined) return undefined;
  const window = `${count}${unit}`;
  return { kind: "window", text: SAME_WINDOW[window] ?? window, size };
}

/** True when the words before `index` name a margin, such as `tolerance of` or `max slippage`. */
export function isMargin(plain: readonly string[], index: number): boolean {
  let at = index - 1;
  while (MARGIN_FILLERS.has(plain[at] ?? "")) at -= 1;
  return MARGIN_WORDS.has(plain[at] ?? "");
}

/** True when the words before `index` say that its number is no amount, such as `invoice number`. */
export function isReference(plain: readonly string[], index: number): boolean {
  let at = index - 1;
  while (REFERENCE_FILLERS.has(plain[at] ?? "")) at -= 1;
  return REFERENCE_WORDS.has(plain[at] ?? "");
}

/** True for a word that changes the amount beside it: `half`, `twice`, or `times` after a number. */
export function isScale(plain: readonly string[], index: number): boolean {
  const word = plain[index] ?? "";
  if (TIMES_WORDS.has(word)) return isCount(plain[index - 1] ?? "");
  return SCALES.has(word) && plain[index + 1] !== "check";
}

const isCount = (word: string): boolean => DIGITS.test(word) || NUMBER_WORDS.has(word);

/** An amount in words at `index`, such as `one hundred` or `all my`: its size and what is after it. */
export function spelledAt(
  plain: readonly string[],
  index: number,
): { readonly at: number; readonly size: number } | undefined {
  let at = index;
  while (NUMBER_WORDS.has(plain[at] ?? "")) at += 1;
  const isAll = ALL_WORDS.has(plain[at] ?? "") && OWN_WORDS.has(plain[at + 1] ?? "");
  if (isAll) at += 2;
  return at === index ? undefined : { at, size: at - index };
}

/** How many words after a number say that it is a percentage. */
function percentWords(plain: readonly string[], start: number): number {
  if (PERCENT_WORDS.has(plain[start] ?? "")) return 1;
  return plain[start] === "por" && plain[start + 1] === "ciento" ? 2 : 0;
}

function percentAt(plain: readonly string[], index: number): NumberRead | undefined {
  const word = plain[index] ?? "";
  const glued = word.endsWith("%") ? word.slice(0, -1) : "";
  if (isDecimal(glued)) return { kind: "percent", text: glued, size: 1 };
  const size = isDecimal(word) ? percentWords(plain, index + 1) : 0;
  return size === 0 ? undefined : { kind: "percent", text: word, size: size + 1 };
}

/** True for `10`, `10,5`, `$10`, `10k`, `1e3` or `10xrp`, and not for a word with digits inside. */
function isNumberLike(word: string): boolean {
  const [, , suffix = "", exponent = ""] = NUMBER_FORM.exec(word) ?? [undefined, undefined, "?"];
  if (exponent !== "") return EXPONENTS.has(suffix);
  return suffix === "" || NUMBER_SUFFIXES.has(suffix);
}

/** A number that is not a plain decimal, or that `mil`, `k` or `million` multiplies. */
function unreadAt(plain: readonly string[], index: number): NumberRead | undefined {
  const word = plain[index] ?? "";
  if (!isNumberLike(word)) return undefined;
  const next = plain[index + 1] ?? "";
  if (SCALE_WORDS.has(next)) return { kind: "unread", text: `${word} ${next}`, size: 2 };
  return isDecimal(word) && !isTwoReadings(word)
    ? undefined
    : { kind: "unread", text: word, size: 1 };
}

/** The number at `index` of a question's plain words; undefined for a word that is none. */
export function numberAt(plain: readonly string[], index: number): NumberRead | undefined {
  const special =
    otherPeriodAt(plain, index) ??
    windowAt(plain, index) ??
    percentAt(plain, index) ??
    unreadAt(plain, index);
  if (special !== undefined) return special;
  const word = plain[index] ?? "";
  return isDecimal(word) ? { kind: "number", text: word, size: 1 } : undefined;
}
