import { readFile, writeFile } from "node:fs/promises";
import { parseEnv } from "node:util";
import { SOLANA_TYPES } from "../src/catalog/solana.ts";
import type { QuestionType } from "../src/catalog/types.ts";
import { XRPL_TYPES } from "../src/catalog/xrpl.ts";
import { envFiles, hasCode } from "../src/env-files.ts";
import {
  invalidKeyMessage,
  llmBaseUrlMessage,
  llmUsable,
  NO_LLM_LINE,
  readLlmSettings,
} from "../src/llm-settings.ts";
import type { LlmSettings } from "../src/llm-settings.ts";
import { NETWORKS } from "../src/networks/index.ts";
import { printableLine, shortened } from "../src/printable.ts";
import { chooseByModel } from "../src/resolve/model.ts";
import {
  baselineOf,
  EvaluationFileError,
  evaluate,
  outcomeOf,
  outcomeOfChoice,
  parseBaseline,
  parseUtterances,
  readEvaluationFile,
} from "./evaluation.ts";
import type { Metrics, Outcome, Rate, Utterance } from "./evaluation.ts";

/**
 * Runs the evaluation set through the resolver. `pnpm evaluate` prints the rates of the rules;
 * `--record` writes them as the baseline; `--model` also sends the lines that the rules leave
 * open to the configured model, which only the operator runs.
 */

const USAGE = "Usage: pnpm evaluate [--record | --model]";
const BOTH_FLAGS = "--record and --model cannot be used together; use one of them.";
const WRONG_NONE_LIMIT = 500;

const ALL_TYPES: readonly QuestionType[] = [...XRPL_TYPES, ...SOLANA_TYPES];
const TYPE_IDS = ALL_TYPES.map((type) => type.id);

const SET_FILE = "utterances.json";
const BASELINE_FILE = "baseline.json";

export interface EvaluateDeps {
  /** The only source of the `LLM_*` settings, besides `modelEnv`. */
  readonly env: Readonly<Record<string, string | undefined>>;
  /** The text of the labelled set; undefined when there is none. */
  readonly readSet: () => Promise<string | undefined>;
  /** The text of the recorded baseline; undefined when there is none. */
  readonly readBaseline: () => Promise<string | undefined>;
  /** Writes only the baseline. */
  readonly writeBaseline: (text: string) => Promise<void>;
  /** The settings of the starter's own file; called only under `--model`. */
  readonly modelEnv: () => Promise<Readonly<Record<string, string>>>;
  readonly out: (text: string) => void;
  readonly err: (text: string) => void;
  readonly choose: typeof chooseByModel;
}

/** The values of a settings text, as Node parses them. The process environment stays as it is. */
export function parseModelEnv(text: string): Readonly<Record<string, string>> {
  return Object.fromEntries(
    Object.entries(parseEnv(text)).flatMap(([name, value]): [string, string][] =>
      value === undefined ? [] : [[name, value]],
    ),
  );
}

/** The starter's settings through the shared reader; nothing when there is no file or it is not valid. */
export async function modelEnv(): Promise<Readonly<Record<string, string>>> {
  const read = await envFiles.readEnv();
  return read === undefined || read === "invalid" ? {} : parseModelEnv(read.text);
}

/** What the promise gives, or undefined when its file does not exist. */
async function unlessMissing(promise: Promise<string>): Promise<string | undefined> {
  try {
    return await promise;
  } catch (error) {
    if (hasCode(error, "ENOENT")) return undefined;
    throw error;
  }
}

const recordedSet = (): Promise<string | undefined> =>
  unlessMissing(readFile("test/fixtures/evaluation/utterances.json", "utf8"));

const recordedBaseline = (): Promise<string | undefined> =>
  unlessMissing(readFile("test/fixtures/evaluation/baseline.json", "utf8"));

/** What the promise gives; a failure is one fixed line that names the file, with no system message. */
async function settled<T>(promise: Promise<T>, file: string, verb: "read" | "written"): Promise<T> {
  try {
    return await promise;
  } catch {
    throw new EvaluationFileError(`Evaluation file ${file} could not be ${verb}.`);
  }
}

type Mode = "rules" | "record" | "model";

/** The two flags together, each once. */
const isBothFlags = (argv: readonly string[]): boolean =>
  argv.length === 2 && argv.includes("--record") && argv.includes("--model");

const SINGLE_FLAGS: ReadonlyMap<string, Mode> = new Map([
  ["--record", "record"],
  ["--model", "model"],
]);

/** The mode of the arguments; `both` for the two flags together, none for anything else. */
function modeOf(argv: readonly string[]): Mode | "both" | undefined {
  const [first] = argv;
  if (first === undefined) return "rules";
  if (argv.length === 1) return SINGLE_FLAGS.get(first);
  return isBothFlags(argv) ? "both" : undefined;
}

const percent = (rate: Rate): string =>
  `${(rate.bp / 100).toFixed(2)}% (${rate.hits}/${rate.total})`;

/** The lines of a report: the set size and the rates. */
function reportOf(title: string, metrics: Metrics): string {
  return [
    `${title}: ${metrics.utterances} lines`,
    `  top-1       ${percent(metrics.top1)}`,
    `  type top-1  ${percent(metrics.typeTop1)}`,
    `  inputs      ${percent(metrics.inputs)}`,
    `  wrong none  ${percent(metrics.wrongNone)}`,
  ].join("\n");
}

async function loadSet(deps: EvaluateDeps): Promise<readonly Utterance[]> {
  const text = await settled(deps.readSet(), SET_FILE, "read");
  return parseUtterances(readEvaluationFile(text, SET_FILE), SET_FILE, TYPE_IDS);
}

/** The recorded rates as a line; a baseline that is missing or not valid fails. */
async function baselineLine(deps: EvaluateDeps): Promise<string> {
  const text = await settled(deps.readBaseline(), BASELINE_FILE, "read");
  const baseline = parseBaseline(readEvaluationFile(text, BASELINE_FILE), BASELINE_FILE);
  const asPercent = (rate: number): string => `${(rate * 100).toFixed(2)}%`;
  return `Baseline: top-1 ${asPercent(baseline.top1)}, inputs ${asPercent(baseline.inputs)}, wrong none ${asPercent(baseline.wrongNone)}, ${baseline.utterances} lines`;
}

const rulesOutcomes = (utterances: readonly Utterance[]): Outcome[] =>
  utterances.map((line) => outcomeOf(line.text, ALL_TYPES));

/** The baseline is written only when the wrong none lines stay within the cap. */
async function record(metrics: Metrics, deps: EvaluateDeps): Promise<number> {
  if (metrics.wrongNone.bp > WRONG_NONE_LIMIT) {
    deps.err(
      `Nothing was written: ${percent(metrics.wrongNone)} of the none lines get a type, above ${WRONG_NONE_LIMIT / 100}%.`,
    );
    return 1;
  }
  const text = `${JSON.stringify(baselineOf(metrics), null, 2)}\n`;
  await settled(deps.writeBaseline(text), BASELINE_FILE, "written");
  deps.out(`${reportOf("Rules", metrics)}\nBaseline written.`);
  return 0;
}

interface ModelRun {
  readonly outcomes: Outcome[];
  readonly failed: number;
}

/** Sends each line that the rules leave as a tie or none to the model, one request at a time. */
async function withModel(
  utterances: readonly Utterance[],
  rules: readonly Outcome[],
  settings: LlmSettings,
  choose: typeof chooseByModel,
): Promise<ModelRun> {
  const outcomes: Outcome[] = [];
  let failed = 0;
  for (const [index, line] of utterances.entries()) {
    const ruled = rules[index] ?? { kind: "other" };
    if (ruled.kind !== "tie" && ruled.kind !== "none") {
      outcomes.push(ruled);
      continue;
    }
    const choice = await choose(line.text, ALL_TYPES, [], settings, NETWORKS);
    if (choice.kind === "failed") failed += 1;
    outcomes.push(outcomeOfChoice(choice));
  }
  return { outcomes, failed };
}

/** The line that refuses the model's settings, or nothing when they can be used. */
const settingsRefusal = (env: Readonly<Record<string, string | undefined>>): string | undefined =>
  llmBaseUrlMessage(env) ?? invalidKeyMessage(env);

async function runModel(deps: EvaluateDeps): Promise<number> {
  const env = { ...(await deps.modelEnv()), ...deps.env };
  if (!llmUsable(env)) {
    deps.out(NO_LLM_LINE);
    return 0;
  }
  const refusal = settingsRefusal(env);
  if (refusal !== undefined) {
    deps.err(refusal);
    return 1;
  }
  const utterances = await loadSet(deps);
  const rules = rulesOutcomes(utterances);
  const run = await withModel(utterances, rules, readLlmSettings(env), deps.choose);
  deps.out(reportOf("Rules", evaluate(utterances, rules)));
  deps.out(
    `${reportOf("Rules and model", evaluate(utterances, run.outcomes))}\nFailed model requests: ${run.failed}`,
  );
  return 0;
}

async function run(mode: Mode, deps: EvaluateDeps): Promise<number> {
  if (mode === "model") return runModel(deps);
  const utterances = await loadSet(deps);
  const metrics = evaluate(utterances, rulesOutcomes(utterances));
  if (mode === "record") return record(metrics, deps);
  deps.out(`${reportOf("Rules", metrics)}\n${await baselineLine(deps)}`);
  return 0;
}

const refused = (deps: EvaluateDeps, line: string): number => {
  deps.err(line);
  return 1;
};

/**
 * The exit code of one run. It reads no environment variable but the injected ones, writes no
 * stream but the injected ones and never exits the process.
 */
export async function runEvaluate(argv: readonly string[], deps: EvaluateDeps): Promise<number> {
  const mode = modeOf(argv);
  if (mode === undefined) return refused(deps, USAGE);
  if (mode === "both") return refused(deps, BOTH_FLAGS);
  try {
    return await run(mode, deps);
  } catch (error) {
    const reason = error instanceof Error ? shortened(error.message) : "The evaluation failed.";
    return refused(deps, printableLine(reason));
  }
}

if (import.meta.main) {
  process.exitCode = await runEvaluate(process.argv.slice(2), {
    env: process.env,
    readSet: recordedSet,
    readBaseline: recordedBaseline,
    writeBaseline: (text) => writeFile("test/fixtures/evaluation/baseline.json", text),
    modelEnv,
    out: console.log,
    err: console.error,
    choose: chooseByModel,
  });
}
