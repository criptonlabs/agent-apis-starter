import { parseArgs } from "node:util";
import { profileOf } from "./catalog/profiles.ts";
import type { ProfileId, QuestionInputs } from "./catalog/types.ts";
import type { ResponseMode } from "./engine/modes.ts";
import { NETWORKS } from "./networks/index.ts";
import { shortened } from "./printable.ts";
import { secretNamed } from "./resolve/question-check.ts";

export type AgentArgs =
  | {
      readonly ok: true;
      readonly question: string;
      readonly type?: string;
      readonly inputs: QuestionInputs;
      readonly profile?: ProfileId;
      readonly mode?: ResponseMode;
      readonly json: boolean;
      readonly list: boolean;
      readonly routes: boolean;
      readonly help: boolean;
    }
  | { readonly ok: false; readonly message: string };

const MODES: readonly ResponseMode[] = ["minimal", "balanced", "extended"];

export const USAGE = [
  "Usage: pnpm agent [question] [flags]",
  "  --type <id>             run this question type, with no model",
  "  --input <name>=<value>  an input of the type (repeatable; needs --type)",
  "  --profile <profile>     the question types to consider and the default mode: general, analyst, market, payments, stablecoins, operations or verification",
  "  --mode <mode>           what follows the answer: minimal, balanced or extended",
  "  --json                  print one JSON document per question and never ask",
  "  --list                  list the question types",
  "  --routes                with --list, also print each type's routes",
  "  --help                  show this help",
].join("\n");

const refuse = (message: string): AgentArgs => ({ ok: false, message });

/** Each `name=value`, split at its first `=`; the text of the problem when one has no name. */
function inputsOf(raw: readonly string[], llmKey?: string): QuestionInputs | string {
  // No prototype: `__proto__` is an own key here, so the agent refuses it as an unknown input.
  const inputs: Record<string, string> = Object.create(null) as Record<string, string>;
  for (const item of raw) {
    const at = item.indexOf("=");
    if (at < 1) {
      const refusal = secretNamed("--input", item, NETWORKS, llmKey);
      return refusal ?? `--input needs <name>=<value>: ${shortened(item)}`;
    }
    const name = item.slice(0, at);
    const named = secretNamed("--input", name, NETWORKS, llmKey);
    if (named !== undefined) return named;
    if (Object.hasOwn(inputs, name)) return `--input ${shortened(name)} is given more than once.`;
    inputs[name] = item.slice(at + 1);
  }
  return inputs;
}

function modeOf(name: string | undefined): ResponseMode | undefined {
  return MODES.find((mode) => mode === name);
}

type Flags = ReturnType<typeof flagsOf>;

function flagsOf(argv: readonly string[]) {
  return parseArgs({
    args: [...argv],
    options: {
      type: { type: "string", multiple: true },
      input: { type: "string", multiple: true },
      profile: { type: "string", multiple: true },
      mode: { type: "string", multiple: true },
      json: { type: "boolean" },
      list: { type: "boolean" },
      routes: { type: "boolean" },
      help: { type: "boolean" },
    },
    allowPositionals: true,
    strict: true,
  });
}

/** The parsed flags, or the first line of the parser's refusal. */
const UNKNOWN_OPTION = "Unknown option '";

/** An option name cut at 64 characters after its dashes. */
function cappedOption(option: string): string {
  const name = option.replace(/^-+/u, "");
  return `${option.slice(0, option.length - name.length)}${shortened(name)}`;
}

/**
 * The first line of the parser's message. An unknown option's name is echoed cut at 64 characters,
 * and a name that looks like a secret is not echoed at all.
 */
function parserRefusal(reason: string, llmKey?: string): string {
  const line = reason.split("\n")[0] ?? reason;
  if (!line.startsWith(UNKNOWN_OPTION)) return line;
  const rest = line.slice(UNKNOWN_OPTION.length);
  const close = rest.indexOf("'");
  const option = close === -1 ? rest : rest.slice(0, close);
  const refusal = secretNamed("The unknown option", option, NETWORKS, llmKey);
  if (refusal !== undefined) return refusal;
  const tail = close === -1 ? "" : `'${rest.slice(close + 1).split(", as in ")[0] ?? ""}`;
  return `${UNKNOWN_OPTION}${cappedOption(option)}${tail}`;
}

function parsed(argv: readonly string[], llmKey?: string): Flags | string {
  try {
    return flagsOf(argv);
  } catch (error) {
    return parserRefusal(error instanceof Error ? error.message : "invalid arguments", llmKey);
  }
}

/** The flag named when it is given more than once. */
function repeated(values: Flags["values"]): string | undefined {
  const flag = (["type", "profile", "mode"] as const).find(
    (name) => (values[name]?.length ?? 0) > 1,
  );
  return flag === undefined ? undefined : `--${flag} is given more than once.`;
}

/** The refusal of a value that is not one of the flag's choices, when the flag is given. */
function unknownChoice(
  flag: "profile" | "mode",
  value: string | undefined,
  known: (name: string) => unknown,
  llmKey?: string,
): string | undefined {
  if (value === undefined || known(value) !== undefined) return undefined;
  const refusal = secretNamed(`--${flag}`, value, NETWORKS, llmKey);
  return refusal ?? `Unknown --${flag}: ${shortened(value)}`;
}

/** The text of the first problem in the flags, if any. */
function problemOf({ values }: Flags, llmKey?: string): string | undefined {
  const twice = repeated(values);
  if (twice !== undefined) return twice;
  if (values.input !== undefined && values.type === undefined) return "--input needs --type.";
  return (
    unknownChoice("profile", values.profile?.[0], profileOf, llmKey) ??
    unknownChoice("mode", values.mode?.[0], modeOf, llmKey)
  );
}

/** The `type` member of the arguments, when `--type` was given. */
function typeOf(types: readonly string[] | undefined): { readonly type?: string } {
  const [type] = types ?? [];
  return type === undefined ? {} : { type };
}

/** The `profile` and `mode` members of the arguments, for the flags that were given. */
function choicesOf(values: Flags["values"]): { profile?: ProfileId; mode?: ResponseMode } {
  const profile = profileOf(values.profile?.[0]);
  const mode = modeOf(values.mode?.[0]);
  return {
    ...(profile === undefined ? {} : { profile }),
    ...(mode === undefined ? {} : { mode }),
  };
}

export function parseAgentArgs(argv: readonly string[], llmKey?: string): AgentArgs {
  const flags = parsed(argv, llmKey);
  if (typeof flags === "string") return refuse(flags);
  const problem = problemOf(flags, llmKey);
  if (problem !== undefined) return refuse(problem);
  const { values, positionals } = flags;
  const inputs = inputsOf(values.input ?? [], llmKey);
  if (typeof inputs === "string") return refuse(inputs);
  return {
    ok: true,
    question: positionals.join(" "),
    ...typeOf(values.type),
    inputs,
    ...choicesOf(values),
    json: values.json === true,
    list: values.list === true,
    routes: values.routes === true,
    help: values.help === true,
  };
}
