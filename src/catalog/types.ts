import { solana } from "../networks/solana.ts";
import type { NetworkId } from "../networks/types.ts";

export type { NetworkId };

/** The profiles that narrow the catalog; every type is in `general`. */
export type ProfileId =
  | "general"
  | "analyst"
  | "market"
  | "payments"
  | "stablecoins"
  | "operations"
  | "verification";

/** How the rules find an input in a question and how its value is checked. */
export type InputKind =
  | "xrpl-address"
  | "solana-address"
  | "xrpl-asset"
  | "xrpl-asset-or-mpt"
  | "solana-mint"
  | "solana-mint-or-sol"
  | "xrpl-currency"
  | "decimal"
  | "digits"
  | "integer"
  | "boolean"
  | "hex64"
  | "hex48"
  | "base58-signature"
  | "base58-32"
  | "word";

/** A text in both languages of the interface. */
export interface Localized {
  readonly en: string;
  readonly es: string;
}

/** A list of texts in both languages of the interface. */
export interface LocalizedList {
  readonly en: readonly string[];
  readonly es: readonly string[];
}

export interface InputSpec {
  /** The kit tool's input name, such as `address` or `destinationTag`. */
  readonly name: string;
  readonly required: boolean;
  readonly kind: InputKind;
  /** Shown in a missing-input question and in the model's list; the English text. */
  readonly description: string;
  /** The description in both languages; `description` is its English text. */
  readonly descriptions: Localized;
}

export type QuestionInputs = Readonly<Record<string, string>>;

export interface PlanStep {
  /** A tool name of the network's `/ai-sdk` map, such as `xrpl_fee`. */
  readonly tool: string;
  /** The `/v1/<network>/...` route templates that the tool requests. */
  readonly routes: readonly string[];
  /** The question's inputs under the tool's own names; no computation. */
  readonly input: (inputs: QuestionInputs) => Readonly<Record<string, unknown>>;
  /** True when the tool returns an unsigned transaction that the program prints as it is. */
  readonly prepares?: true;
}

export interface FieldRef {
  /** Index of the plan step whose result holds the field. */
  readonly step: number;
  /** Dotted path in that result, such as `fee.economy_drops`; `[]` marks each row of an array. */
  readonly path: string;
}

export interface QuestionType {
  /** `<network>.<name>`, such as `xrpl.fee`. */
  readonly id: string;
  readonly network: NetworkId;
  /** The id of the topic that holds the type. */
  readonly topic: string;
  /** One line, such as "XRPL fee tiers and congestion"; the English title. */
  readonly title: string;
  /** The title in both languages; `title` is its English text. */
  readonly titles: Localized;
  /** Sample questions in both languages. */
  readonly examples: LocalizedList;
  readonly keywords: LocalizedList;
  readonly inputs: readonly InputSpec[];
  readonly plan: readonly PlanStep[];
  /** Routes with the same body as a planned one, covered without a call. */
  readonly aliases?: readonly string[];
  /** What the conclusion uses, in order. */
  readonly fields: readonly FieldRef[];
  readonly conclude: (results: readonly unknown[]) => string;
  /** A kit refusal code to its template. */
  readonly refusals?: Readonly<
    Record<string, (details: Readonly<Record<string, unknown>>) => string>
  >;
  /** Always `general`, plus the profiles that list the type. */
  readonly profiles: readonly ProfileId[];
}

/** A required input. */
export const required = (name: string, kind: InputKind, description: string): InputSpec => ({
  name,
  required: true,
  kind,
  description,
  descriptions: { en: description, es: description },
});

/** An optional input. */
export const optional = (name: string, kind: InputKind, description: string): InputSpec => ({
  name,
  required: false,
  kind,
  description,
  descriptions: { en: description, es: description },
});

/** Field references to the first plan step, one per path. */
export const fieldsOf = (...paths: readonly string[]): readonly FieldRef[] =>
  paths.map((path) => ({ step: 0, path }));

/** The inputs whose tool schema expects a number, a text list or a boolean, and the ones that are checked as they are. */
export interface Conversions {
  readonly numbers?: readonly string[] | undefined;
  readonly lists?: readonly string[] | undefined;
  readonly booleans?: readonly string[] | undefined;
  readonly blockhashes?: readonly string[] | undefined;
}

/** A question input that the starter refuses before any request; the code is the one the runner reports. */
export class InvalidInputError extends Error {
  readonly json = { code: "invalid-input" } as const;

  constructor(name: string) {
    super(`Invalid value for ${name}`);
    this.name = "InvalidInputError";
  }
}

/** Digits only: no sign, no fraction, no exponent. */
export const DIGITS = /^\d+$/;

function toInteger(name: string, value: string): number {
  const number = Number(value);
  if (!DIGITS.test(value) || !Number.isSafeInteger(number)) throw new InvalidInputError(name);
  return number;
}

function toBoolean(name: string, value: string): boolean {
  if (value !== "true" && value !== "false") throw new InvalidInputError(name);
  return value === "true";
}

function toList(name: string, value: string): readonly string[] {
  const items = value.split(",").map((item) => item.trim());
  if (items.includes("")) throw new InvalidInputError(name);
  return items;
}

/** A blockhash is 32 bytes of base58, as a Solana address is. */
function toBlockhash(name: string, value: string): string {
  if (!solana.isAddress(value)) throw new InvalidInputError(name);
  return value;
}

const CONVERTERS: readonly {
  readonly key: keyof Conversions;
  readonly convert: (name: string, value: string) => unknown;
}[] = [
  { key: "numbers", convert: toInteger },
  { key: "lists", convert: toList },
  { key: "booleans", convert: toBoolean },
  { key: "blockhashes", convert: toBlockhash },
];

function convert(name: string, value: string, conversions: Conversions): unknown {
  const match = CONVERTERS.find(({ key }) => conversions[key]?.includes(name) === true);
  return match === undefined ? value : match.convert(name, value);
}

/** A step input that passes the question's inputs on, converting the ones that name a type; a value that does not fit its type throws `InvalidInputError`. */
export function forward(conversions: Conversions = {}): PlanStep["input"] {
  return (inputs) =>
    Object.fromEntries(
      Object.entries(inputs).map(([name, value]) => [name, convert(name, value, conversions)]),
    );
}
