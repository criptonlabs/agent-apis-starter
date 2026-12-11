import { z } from "zod";
import { bundledCatalog } from "../src/catalog/load.ts";
import type { QuestionInputs, QuestionType } from "../src/catalog/types.ts";
import type { Language } from "../src/dialogue/language.ts";
import { classifyLine } from "../src/dialogue/lines.ts";
import { NETWORKS } from "../src/networks/index.ts";
import { resolveByRules } from "../src/resolve/rules.ts";
import type { ModelChoice } from "../src/resolve/model.ts";
import { printableLine } from "../src/printable.ts";

/**
 * The evaluation of the question resolver: the labelled set and the baseline are read through
 * strict schemas, a line's outcome is the one the rules give, and the metrics are whole basis
 * points. Nothing here reads a file, a setting or the network; the script that runs it does.
 */

/** The most bytes that either evaluation file may hold. */
const MAX_BYTES = 262_144;
/** The most entries that the set may hold. */
const MAX_ENTRIES = 1000;
const MAX_TEXT = 2000;
const POINTS = 10_000;
const UNSAFE_KEY = "__proto__";

/** An evaluation file that is missing or does not pass its check; the message is one English line. */
export class EvaluationFileError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EvaluationFileError";
  }
}

export interface Utterance {
  readonly text: string;
  readonly language: Language;
  /** A type id, `none`, `greeting` or `command`. */
  readonly expect: string;
  /** The inputs in the form `assignInputs` gives. */
  readonly inputs?: Readonly<Record<string, string>>;
  readonly tags?: readonly ("typo" | "mixed")[];
}

export interface Baseline {
  readonly utterances: number;
  /** Basis points over 10000. */
  readonly top1: number;
  readonly inputs: number;
  readonly wrongNone: number;
}

export type Outcome =
  | { readonly kind: "command" }
  | { readonly kind: "greeting"; readonly language: Language }
  | { readonly kind: "type"; readonly id: string; readonly inputs: QuestionInputs }
  | { readonly kind: "tie" }
  | { readonly kind: "none" }
  | { readonly kind: "other" };

export interface Rate {
  readonly hits: number;
  readonly total: number;
  readonly bp: number;
}

export interface Metrics {
  readonly utterances: number;
  readonly top1: Rate;
  /** Type entries only; reported, never in the baseline. */
  readonly typeTop1: Rate;
  readonly inputs: Rate;
  readonly wrongNone: Rate;
}

const SPECIAL_EXPECTATIONS = ["none", "greeting", "command"] as const;

/** The input names of each catalog type, by type id. */
function inputNamesOf(typeIds: readonly string[]): ReadonlyMap<string, ReadonlySet<string>> {
  const known = new Map(
    bundledCatalog().types.map((type) => [type.id, new Set(type.inputs.map(({ name }) => name))]),
  );
  return new Map(typeIds.map((id) => [id, known.get(id) ?? new Set<string>()]));
}

/** The member names that the schemas of both files hold. */
const SCHEMA_NAMES: ReadonlySet<string> = new Set([
  "text",
  "language",
  "expect",
  "inputs",
  "tags",
  "utterances",
  "top1",
  "wrongNone",
]);

/** A member name that no schema holds and no catalog type takes as an input is never shown. */
function memberName(name: string): string {
  const known =
    SCHEMA_NAMES.has(name) ||
    bundledCatalog().types.some(({ inputs }) => inputs.some((input) => input.name === name));
  return known ? name : "(member)";
}

/** The problems of the inputs of one entry: only for a type, and each an input of that type. */
function inputProblems(
  entry: {
    readonly expect: string;
    readonly inputs?: Readonly<Record<string, string>> | undefined;
  },
  names: ReadonlyMap<string, ReadonlySet<string>>,
): readonly { readonly path: (string | number)[]; readonly message: string }[] {
  if (entry.inputs === undefined) return [];
  if (Object.keys(entry.inputs).length === 0)
    return [{ path: ["inputs"], message: "must not be empty" }];
  const own = names.get(entry.expect);
  if (own === undefined) return [{ path: ["inputs"], message: "only a type entry has inputs" }];
  return Object.keys(entry.inputs)
    .filter((key) => !own.has(key))
    .map((key) => ({ path: ["inputs", key], message: "not an input of the type" }));
}

/** The strict schema of the labelled set, for the catalog's type ids. */
export function utterancesSchema(typeIds: readonly string[]): z.ZodType<readonly Utterance[]> {
  const names = inputNamesOf(typeIds);
  const entry = z
    .strictObject({
      text: z
        .string()
        .min(1)
        .max(MAX_TEXT)
        .refine((text) => text.trim() !== "", { message: "must not be blank" }),
      language: z.enum(["en", "es"]),
      expect: z.enum([...typeIds, ...SPECIAL_EXPECTATIONS]),
      inputs: z.record(z.string(), z.string().max(MAX_TEXT)).optional(),
      tags: z
        .array(z.enum(["typo", "mixed"]))
        .refine((tags) => new Set(tags).size === tags.length, { message: "must not repeat a tag" })
        .optional(),
    })
    .superRefine((value, context) => {
      for (const problem of inputProblems(value, names))
        context.addIssue({ code: "custom", ...problem });
    });
  return z.array(entry).max(MAX_ENTRIES) as unknown as z.ZodType<readonly Utterance[]>;
}

const rateOf = z.number().min(0).max(1);

export const baselineSchema: z.ZodType<Baseline> = z.strictObject({
  utterances: z.number().int().min(1).max(MAX_ENTRIES),
  top1: rateOf,
  inputs: rateOf,
  wrongNone: rateOf,
});

interface Problem {
  readonly path: string;
  readonly problem: string;
}

const failure = (file: string, { path, problem }: Problem): EvaluationFileError =>
  new EvaluationFileError(
    printableLine(`Evaluation file ${file} is not valid: ${path}: ${problem}.`),
  );

/** The path of an issue: member names and `[n]` for an array position. */
function pathOf(path: readonly PropertyKey[]): string {
  if (path.length === 0) return "(root)";
  return path
    .map((part) => (typeof part === "number" ? `[${part}]` : `.${memberName(String(part))}`))
    .join("")
    .replace(/^\./, "");
}

const PROBLEMS: Readonly<Record<string, string>> = {
  invalid_type: "has the wrong type",
  invalid_value: "is not an allowed value",
  too_big: "is too large",
  too_small: "is too small",
  unrecognized_keys: "has an unknown member",
  not_multiple_of: "is not a whole number",
};

/** A fixed phrase for the issue; a value of the file is never part of it. */
function problemOf(issue: z.core.$ZodIssue): string {
  if (issue.code === "custom") return issue.message;
  return PROBLEMS[issue.code] ?? "is not valid";
}

/** The path of the first issue; an unknown member adds its name. */
function issuePath(issue: z.core.$ZodIssue): string {
  const keys = issue.code === "unrecognized_keys" ? issue.keys.slice(0, 1) : [];
  return pathOf([...issue.path, ...keys]);
}

/** Checks the size and the JSON of an evaluation file's text, and returns the document. */
function documentOf(text: string, file: string): unknown {
  if (Buffer.byteLength(text) > MAX_BYTES)
    throw failure(file, { path: "(root)", problem: `larger than ${MAX_BYTES} bytes` });
  if (text.trim() === "") throw failure(file, { path: "(root)", problem: "empty" });
  try {
    return JSON.parse(text);
  } catch {
    throw failure(file, { path: "(root)", problem: "not valid JSON" });
  }
}

/** Throws on the first issue of a parse; returns the data otherwise. */
function checked<T>(result: z.ZodSafeParseResult<T>, file: string): T {
  if (result.success) return result.data;
  const [issue] = result.error.issues as [z.core.$ZodIssue, ...z.core.$ZodIssue[]];
  throw failure(file, { path: issuePath(issue), problem: problemOf(issue) });
}

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * The position of the first entry whose inputs hold a `__proto__` key. `JSON.parse` keeps it as an
 * own key that the schema's record would drop without a word.
 */
function unsafeInputsAt(document: unknown): number | undefined {
  if (!Array.isArray(document)) return undefined;
  const index = document.findIndex(
    (entry: unknown) =>
      isRecord(entry) && isRecord(entry["inputs"]) && Object.hasOwn(entry["inputs"], UNSAFE_KEY),
  );
  return index < 0 ? undefined : index;
}

/** The labelled set from its text: the size, the JSON and the first problem of its shape. */
export function parseUtterances(
  text: string,
  file: string,
  typeIds: readonly string[],
): readonly Utterance[] {
  const document = documentOf(text, file);
  const unsafe = unsafeInputsAt(document);
  if (unsafe !== undefined)
    throw failure(file, {
      path: pathOf([unsafe, "inputs", UNSAFE_KEY]),
      problem: "not an input of the type",
    });
  return checked(utterancesSchema(typeIds).safeParse(document), file);
}

/** The baseline from its text: the size, the JSON and the first problem of its shape. */
export function parseBaseline(text: string, file: string): Baseline {
  return checked(baselineSchema.safeParse(documentOf(text, file)), file);
}

/** The text of an evaluation file; no text is a file that is missing. */
export function readEvaluationFile(text: string | undefined, file: string): string {
  if (text === undefined) throw new EvaluationFileError(`Evaluation file ${file} is missing.`);
  return text;
}

/** The outcome of one line: the line classifier first, then the rules, with no request. */
export function outcomeOf(text: string, types: readonly QuestionType[]): Outcome {
  const line = classifyLine(text, "chat");
  if (line.kind === "command") return { kind: "command" };
  if (line.kind === "greeting") return { kind: "greeting", language: line.language };
  if (line.kind !== "text") return { kind: "other" };
  const result = resolveByRules(text, types, NETWORKS);
  if (result.kind === "one") return { kind: "type", id: result.type.id, inputs: result.inputs };
  return { kind: result.kind };
}

/** The outcome of a model's choice: a chosen type, else none. */
export function outcomeOfChoice(choice: ModelChoice): Outcome {
  if (choice.kind !== "chosen") return { kind: "none" };
  return { kind: "type", id: choice.type.id, inputs: choice.inputs };
}

/** A rate in whole basis points, rounded half up; a total of 0 is an error, never a rate. */
function rateOfCounts(hits: number, total: number, name: string): Rate {
  if (total === 0) throw new Error(`The ${name} rate has no line to count.`);
  return { hits, total, bp: Math.round((hits / total) * POINTS) };
}

interface Pair {
  readonly utterance: Utterance;
  readonly outcome: Outcome;
}

const isTypeEntry = (utterance: Utterance): boolean =>
  !(SPECIAL_EXPECTATIONS as readonly string[]).includes(utterance.expect);

/** Whether the outcome is the kind that the entry expects; a type must be that type. */
function isHit({ utterance, outcome }: Pair): boolean {
  if (isTypeEntry(utterance)) return outcome.kind === "type" && outcome.id === utterance.expect;
  return outcome.kind === utterance.expect;
}

/** Whether two inputs hold the same names and values. */
function sameInputs(left: QuestionInputs, right: QuestionInputs): boolean {
  const names = Object.keys(left);
  return (
    names.length === Object.keys(right).length &&
    names.every((name) => Object.hasOwn(right, name) && left[name] === right[name])
  );
}

const inputsHit = ({ utterance, outcome }: Pair): boolean =>
  outcome.kind === "type" && sameInputs(outcome.inputs, utterance.inputs ?? {});

const isWrong = ({ outcome }: Pair): boolean =>
  outcome.kind === "type" || outcome.kind === "greeting" || outcome.kind === "command";

const countOf = (pairs: readonly Pair[], test: (pair: Pair) => boolean): number =>
  pairs.filter(test).length;

/** The three rates of a set and its outcomes, which must pair up one to one. */
export function evaluate(utterances: readonly Utterance[], outcomes: readonly Outcome[]): Metrics {
  if (utterances.length !== outcomes.length)
    throw new Error("The evaluation needs one outcome for each line.");
  const pairs = utterances.map((utterance, index): Pair => ({
    utterance,
    outcome: outcomes[index] ?? { kind: "other" },
  }));
  const expected = pairs.filter(({ utterance }) => utterance.expect !== "none");
  const typed = expected.filter(({ utterance }) => isTypeEntry(utterance));
  const right = typed.filter(isHit);
  const none = pairs.filter(({ utterance }) => utterance.expect === "none");
  return {
    utterances: utterances.length,
    top1: rateOfCounts(countOf(expected, isHit), expected.length, "top-1"),
    typeTop1: rateOfCounts(countOf(typed, isHit), typed.length, "type top-1"),
    inputs: rateOfCounts(countOf(right, inputsHit), right.length, "inputs"),
    wrongNone: rateOfCounts(countOf(none, isWrong), none.length, "wrong none"),
  };
}

/** The baseline of a run: each rate as basis points over 10000. */
export function baselineOf(metrics: Metrics): Baseline {
  return {
    utterances: metrics.utterances,
    top1: metrics.top1.bp / POINTS,
    inputs: metrics.inputs.bp / POINTS,
    wrongNone: metrics.wrongNone.bp / POINTS,
  };
}
