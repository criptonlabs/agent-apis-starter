import type { InputSpec, NetworkId, QuestionInputs, QuestionType } from "../catalog/types.ts";
import type { ChosenBy } from "../engine/plan.ts";
import type { CheckResult } from "../resolve/inputs.ts";
import type { Language } from "./language.ts";
import type { Command, LineKind } from "./lines.ts";
import { COMMAND_NAMES, classifyLine, optionNumber } from "./lines.ts";
import type { MessageKey, Messages } from "./messages.ts";

export interface PromptStep {
  readonly input: InputSpec;
  readonly optional: boolean;
}

type Idle = {
  readonly kind: "idle";
  readonly previous?: { readonly question: string; readonly options: readonly string[] };
};
type Resolving = {
  readonly kind: "busy";
  readonly phase: "resolving";
  readonly question: string; // raw; the forced run's command-line question
  readonly modelAsked: boolean;
};
type Running = { readonly kind: "busy"; readonly phase: "running"; readonly question: string };
type Choosing = {
  readonly kind: "choosing";
  readonly question: string;
  readonly typeIds: readonly string[];
  readonly attempt: number;
};
type Collecting = {
  readonly kind: "collecting";
  readonly question: string;
  readonly typeId: string;
  readonly chosenBy: ChosenBy;
  readonly inputs: QuestionInputs;
  readonly steps: readonly PromptStep[];
  readonly index: number;
  readonly attempt: number;
  /** The steps asked so far, last on top, each with the inputs before its value. */
  readonly asked: readonly { readonly index: number; readonly before: QuestionInputs }[];
  /** The options, when the type came from a choice. */
  readonly typeIds?: readonly string[];
};

export type DialogueState =
  | Idle
  | Resolving
  | Running
  | Choosing
  | Collecting
  | { readonly kind: "ended"; readonly code: number };

type One = {
  readonly kind: "one";
  readonly typeId: string;
  readonly chosenBy: ChosenBy;
  readonly inputs: QuestionInputs;
};

export type Resolution =
  | One
  | { readonly kind: "options"; readonly typeIds: readonly string[] }
  | { readonly kind: "none" }
  | { readonly kind: "cancelled" } // the turn's LLM request was aborted by Ctrl+C in an interactive chat
  | { readonly kind: "ended"; readonly code: number };

export type DialogueEvent =
  | { readonly kind: "line"; readonly text: string } // raw; step classifies it (ESC-only gives escape)
  | { readonly kind: "interrupt" }
  | { readonly kind: "end" }
  // `picked`: the chosen type id, "none" (the `None of these` row) or "cancel" (Esc and Ctrl+C).
  | { readonly kind: "menu"; readonly picked: string }
  | { readonly kind: "modelAsked" } // the turn's LLM request is being sent
  | { readonly kind: "resolved"; readonly outcome: Resolution }
  | { readonly kind: "finished"; readonly code: number };

/** What a turn found out; the agent maps it to TurnRecord (typeOf for the type, OptionView for the ids). */
export interface TurnFacts {
  readonly typeId?: string;
  readonly chosenBy?: ChosenBy;
  readonly inputs?: QuestionInputs;
  readonly missing?: readonly string[];
  readonly optionIds?: readonly string[];
  readonly error?: string;
  readonly suggestions?: readonly string[]; // always English (the JSON document's)
}

export type DialogueEffect =
  | { readonly kind: "say"; readonly lines: readonly string[] }
  | { readonly kind: "ask"; readonly prompt: string }
  // Styled: the menu; plain interactive: the numbered lines (the machine then asks). Views built here.
  | { readonly kind: "menu"; readonly typeIds: readonly string[] }
  // Non-interactive: the numbered lines, then the `--type` hint when `hint`.
  | { readonly kind: "optionLines"; readonly typeIds: readonly string[]; readonly hint: boolean }
  | { readonly kind: "resolve"; readonly question: string } // the raw line
  | {
      readonly kind: "run";
      readonly question: string;
      readonly typeId: string;
      readonly chosenBy: ChosenBy;
      readonly inputs: QuestionInputs;
    }
  | { readonly kind: "endTurn"; readonly code: number; readonly record: TurnFacts }
  | { readonly kind: "abortModel" }
  | { readonly kind: "stop" };

export interface DialogueContext {
  readonly chat: boolean;
  readonly styled: boolean;
  readonly interactive: boolean; // stdin and stdout terminals, no --json
  readonly localized: boolean; // stdout a terminal and no --json (D9): greetings answer in their language
  readonly types: readonly QuestionType[]; // the active profile's, for suggestions and topics
  readonly typeOf: (id: string) => QuestionType | undefined; // over all types, as forcedType searches
  readonly noCandidate: string; // NO_CANDIDATE
  readonly missingInputsLine: (typeId: string, names: readonly string[]) => string; // today's line
  readonly messages: Messages; // the output language (D9)
  readonly messagesOf: (language: Language) => Messages;
  readonly check: (input: InputSpec, value: string) => CheckResult;
  /** Length cap, then secret kinds; names the input (undefined: the option prompt), never the value. */
  readonly refusal: (name: string | undefined, value: string) => string | undefined;
  readonly suggestions: (language: Language) => readonly string[];
  readonly topicLines: () => readonly string[];
  /** The question's values assigned to a chosen type (today's `chooseType` assignment). */
  readonly inputsFor: (typeId: string, question: string) => QuestionInputs;
  /** The empty inputs that the question speaks of but does not settle, optional ones included. */
  readonly unreadFor: (
    typeId: string,
    question: string,
    inputs: QuestionInputs,
  ) => readonly string[];
  /** The inputs with one accepted prompt value set, and an empty `issuer` filled from an asset name. */
  readonly withValue: (
    typeId: string,
    inputs: QuestionInputs,
    name: string,
    value: string, // the checked value
    typed: string, // the trimmed line, read by `withIssuer`
  ) => QuestionInputs;
}

type Step = { readonly state: DialogueState; readonly effects: readonly DialogueEffect[] };

/** The last attempt of a prompt, counted from 0: at most 3 per prompt (D-OP1 1). */
const LAST_ATTEMPT = 2;

const NETWORK_NAMES: Readonly<Record<NetworkId, string>> = { xrpl: "XRPL", solana: "Solana" };

const HELP_KEYS: readonly (readonly [Command, MessageKey])[] = [
  ["help", "helpHelp"],
  ["topics", "helpTopics"],
  ["cancel", "helpCancel"],
  ["back", "helpBack"],
  ["exit", "helpExit"],
];

const IDLE: Idle = { kind: "idle" };
const STOP: DialogueEffect = { kind: "stop" };
const ABORT_MODEL: DialogueEffect = { kind: "abortModel" };

// Small builders.

const result = (state: DialogueState, effects: readonly DialogueEffect[] = []): Step => ({
  state,
  effects,
});
const ended = (code: number): DialogueState => ({ kind: "ended", code });
const say = (lines: readonly string[]): DialogueEffect => ({ kind: "say", lines });
const ask = (prompt: string): DialogueEffect => ({ kind: "ask", prompt });
const endTurn = (code: number, record: TurnFacts = {}): DialogueEffect => ({
  kind: "endTurn",
  code,
  record,
});
const indented = (lines: readonly string[]): readonly string[] => lines.map((line) => `  ${line}`);
const commandList = (): string => Object.values(COMMAND_NAMES).join(", ");

/** Where a finished turn leaves the run: the chat prompt, or the end with the code. */
const afterTurn = (context: DialogueContext, code: number): DialogueState =>
  context.chat ? IDLE : ended(code);

/** A turn that ends here: its lines, if any, then `endTurn`. */
function turnEnd(
  context: DialogueContext,
  code: number,
  lines: readonly string[],
  record: TurnFacts = {},
): Step {
  const said = lines.length === 0 ? [] : [say(lines)];
  return result(afterTurn(context, code), [...said, endTurn(code, record)]);
}

const cancel = (context: DialogueContext): Step =>
  turnEnd(context, 2, [context.messages.text("cancelled")]);

/** `/exit` or the end of input inside a turn: the turn ends with 2, then the chat with 0. */
const exitTurn = (context: DialogueContext): Step =>
  result(ended(context.chat ? 0 : 2), [endTurn(2)]);

/** The guidance tail (D1): the suggestions, then the chat or the command-line line. */
const guidanceTail = (context: DialogueContext): readonly string[] => [
  ...indented(context.suggestions(context.messages.language)),
  context.messages.text(context.chat ? "noCandidateChat" : "noCandidateCommandLine"),
];

const noCandidateBlock = (context: DialogueContext): readonly string[] => [
  context.messages.text("noCandidate"),
  ...guidanceTail(context),
];

/** The turn at the attempt limit: the rejection line, `attemptsUsed` and the guidance tail. */
const attemptsUsed = (line: string, context: DialogueContext): Step =>
  turnEnd(context, 2, [line, context.messages.text("attemptsUsed"), ...guidanceTail(context)]);

// Texts.

function helpLines(messages: Messages): readonly string[] {
  const width = Math.max(...HELP_KEYS.map(([command]) => COMMAND_NAMES[command].length));
  return [
    messages.text("helpIntro"),
    ...HELP_KEYS.map(
      ([command, key]) => `  ${COMMAND_NAMES[command].padEnd(width)}  ${messages.text(key)}`,
    ),
  ];
}

function networksOf(types: readonly QuestionType[], messages: Messages): string {
  const networks = [...new Set(types.map(({ network }) => network))];
  const [only] = networks;
  return networks.length === 1 && only !== undefined
    ? NETWORK_NAMES[only]
    : messages.text("networksBoth");
}

const promptOf = (current: PromptStep, messages: Messages): string =>
  messages.text(current.optional ? "optionalPrompt" : "requiredPrompt", {
    description: current.input.descriptions[messages.language],
  });

const formatOf = (current: PromptStep, context: DialogueContext): string =>
  context.messages.formatLine(current.input.kind);

const optionFormat = (state: Choosing, context: DialogueContext): string =>
  context.messages.text("optionFormat", { count: String(state.typeIds.length) });

// Applying a type.

/** The steps to ask: the missing required inputs, then the optional inputs not given (D3). */
function stepsOf(type: QuestionType, inputs: QuestionInputs): readonly PromptStep[] {
  const absent = type.inputs.filter(({ name }) => inputs[name] === undefined);
  return [
    ...absent.filter((input) => input.required).map((input) => ({ input, optional: false })),
    ...absent.filter((input) => !input.required).map((input) => ({ input, optional: true })),
  ];
}

type Chosen = Omit<One, "kind">;

/** The type, its chooser and inputs, with no other member. */
const chosenOf = ({ typeId, chosenBy, inputs }: Chosen): Chosen => ({ typeId, chosenBy, inputs });

const run = (question: string, one: Chosen): Step =>
  result({ kind: "busy", phase: "running", question }, [
    {
      kind: "run",
      question,
      typeId: one.typeId,
      chosenBy: one.chosenBy,
      inputs: one.inputs,
    },
  ]);

/** A non-interactive run: the plan, or the missing-inputs line and its record. */
function runOrMissing(
  question: string,
  type: QuestionType,
  one: Chosen,
  context: DialogueContext,
): Step {
  const unread = context.unreadFor(type.id, question, one.inputs);
  const missing = type.inputs
    .filter(({ name, required }) => required || unread.includes(name))
    .filter(({ name }) => one.inputs[name] === undefined)
    .map(({ name }) => name);
  if (missing.length === 0) return run(question, one);
  const line = context.missingInputsLine(type.id, missing);
  return turnEnd(context, 2, [line], { ...one, missing });
}

/** A known type, resolved or chosen: the plan, its prompts, or the missing-inputs line. */
function applyType(
  question: string,
  type: QuestionType,
  one: Chosen,
  context: DialogueContext,
  typeIds?: readonly string[],
): Step {
  if (!context.interactive) return runOrMissing(question, type, one, context);
  const steps = stepsOf(type, one.inputs);
  const [first] = steps;
  if (first === undefined) return run(question, one);
  const state: Collecting = {
    kind: "collecting",
    question,
    ...one,
    steps,
    index: 0,
    attempt: 0,
    asked: [],
    ...(typeIds === undefined ? {} : { typeIds }),
  };
  return result(state, [ask(promptOf(first, context.messages))]);
}

/** The step for the type of an id, or the no-candidate turn when no type has that id. */
function withType(
  typeId: string,
  context: DialogueContext,
  then: (type: QuestionType) => Step,
): Step {
  const type = context.typeOf(typeId);
  return type === undefined ? noCandidate(context) : then(type);
}

/** A type the question resolved to. */
const resolvedType = (question: string, one: Chosen, context: DialogueContext): Step =>
  withType(one.typeId, context, (type) => applyType(question, type, chosenOf(one), context));

/** A type chosen from the options: the question's values through `inputsFor`, chosen by you. */
const choose = (
  question: string,
  typeId: string,
  context: DialogueContext,
  typeIds?: readonly string[],
): Step =>
  withType(typeId, context, (type) => {
    const one: Chosen = { typeId, chosenBy: "you", inputs: context.inputsFor(typeId, question) };
    return applyType(question, type, one, context, typeIds);
  });

/** The id of the option a line names by its number, if any. */
function pickedId(text: string, ids: readonly string[]): string | undefined {
  const number = optionNumber(text, ids.length);
  return number === undefined ? undefined : ids[number - 1];
}

/** The options of an interactive turn: the menu, and in the plain view the option prompt. */
function offer(question: string, typeIds: readonly string[], context: DialogueContext): Step {
  const menu: DialogueEffect = { kind: "menu", typeIds };
  const effects = context.styled ? [menu] : [menu, ask(context.messages.text("optionPrompt"))];
  return result({ kind: "choosing", question, typeIds, attempt: 0 }, effects);
}

/** The options of a non-interactive turn: the option lines with the hint, kept as `previous`. */
function listOptions(question: string, typeIds: readonly string[], context: DialogueContext): Step {
  const state: DialogueState = context.chat
    ? { kind: "idle", previous: { question, options: typeIds } }
    : ended(2);
  return result(state, [
    { kind: "optionLines", typeIds, hint: true },
    endTurn(2, { optionIds: typeIds }),
  ]);
}

function noCandidate(context: DialogueContext): Step {
  const lines = context.interactive ? noCandidateBlock(context) : [context.noCandidate];
  return turnEnd(context, 2, lines, {
    error: context.noCandidate,
    suggestions: context.suggestions("en"),
  });
}

// idle

const CHAT_COMMANDS: Readonly<
  Record<Exclude<Command, "exit">, (context: DialogueContext) => readonly string[]>
> = {
  help: (context) => helpLines(context.messages),
  topics: (context) => context.topicLines(),
  cancel: (context) => [context.messages.text("nothingToCancel")],
  back: (context) => [context.messages.text("nothingToGoBack")],
};

function idleCommand(state: Idle, command: Command, context: DialogueContext): Step {
  if (command === "exit") return result(ended(0));
  return result(context.chat ? state : ended(0), [say(CHAT_COMMANDS[command](context))]);
}

const unknownCommand = (state: Idle, context: DialogueContext): Step =>
  result(context.chat ? state : ended(2), [
    say([context.messages.text("unknownCommand", { commands: commandList() })]),
  ]);

/**
 * A blank or ESC-only line: nothing in a chat; on the command line nothing to answer, a turn that
 * ends with 2, so every question still gives its cost line and disclaimer, or one document (D-OP7 B).
 */
const nothingAsked = (state: Idle, context: DialogueContext): Step =>
  context.chat ? result(state) : result(ended(2), [endTurn(2)]);

function greet(language: Language, context: DialogueContext): Step {
  const reply = context.localized ? language : "en";
  const messages = context.messagesOf(reply);
  const lines = [
    messages.text("greeting", { networks: networksOf(context.types, messages) }),
    ...indented(context.suggestions(reply)),
    messages.text("commands", { commands: commandList() }),
  ];
  return result(context.chat ? IDLE : ended(0), [
    say(lines),
    endTurn(0, { suggestions: context.suggestions("en") }),
  ]);
}

/** A question, or the number of a previous option (only a non-interactive run keeps `previous`). */
function question(state: Idle, text: string, context: DialogueContext): Step {
  const { previous } = state;
  if (previous !== undefined) {
    const typeId = pickedId(text.trim(), previous.options);
    if (typeId !== undefined) return choose(previous.question, typeId, context);
  }
  return result({ kind: "busy", phase: "resolving", question: text, modelAsked: false }, [
    { kind: "resolve", question: text },
  ]);
}

function idleLine(state: Idle, line: LineKind, context: DialogueContext): Step {
  switch (line.kind) {
    case "blank":
    case "escape":
      return nothingAsked(state, context);
    case "command":
      return idleCommand(state, line.command, context);
    case "unknownCommand":
      return unknownCommand(state, context);
    case "greeting":
      return greet(line.language, context);
    default:
      return question(state, line.text, context);
  }
}

function idleStep(state: Idle, event: DialogueEvent, context: DialogueContext): Step {
  if (event.kind === "end" || event.kind === "interrupt") return result(ended(0));
  if (event.kind !== "line") return result(state);
  return idleLine(state, classifyLine(event.text, "chat"), context);
}

// busy

function resolvedStep(state: Resolving, outcome: Resolution, context: DialogueContext): Step {
  switch (outcome.kind) {
    case "cancelled":
      return cancel(context);
    case "one":
      return resolvedType(state.question, outcome, context);
    case "options":
      return context.interactive
        ? offer(state.question, outcome.typeIds, context)
        : listOptions(state.question, outcome.typeIds, context);
    case "none":
      return noCandidate(context);
    default:
      return result(afterTurn(context, outcome.code));
  }
}

/** Ctrl+C while resolving: abort the LLM request in an interactive chat once sent, else stop. */
const interruptResolving = (state: Resolving, context: DialogueContext): Step =>
  result(state, [state.modelAsked && context.chat && context.interactive ? ABORT_MODEL : STOP]);

function resolvingStep(state: Resolving, event: DialogueEvent, context: DialogueContext): Step {
  switch (event.kind) {
    case "modelAsked":
      return result({ ...state, modelAsked: true });
    case "interrupt":
      return interruptResolving(state, context);
    case "resolved":
      return resolvedStep(state, event.outcome, context);
    default:
      return result(state);
  }
}

function runningStep(state: Running, event: DialogueEvent, context: DialogueContext): Step {
  if (event.kind === "interrupt") return result(state, [STOP]);
  if (event.kind === "finished") return result(afterTurn(context, event.code));
  return result(state);
}

// prompts (choosing and collecting)

/** The lines, then the same prompt again; the state is unchanged unless given. */
const again = (state: Choosing | Collecting, lines: readonly string[], prompt: string): Step =>
  result(state, [say(lines), ask(prompt)]);

/** A rejected value: an attempt, the line and the prompt again; the third ends the turn. */
function reject(
  state: Choosing | Collecting,
  line: string,
  prompt: string,
  context: DialogueContext,
): Step {
  if (state.attempt >= LAST_ATTEMPT) return attemptsUsed(line, context);
  return again({ ...state, attempt: state.attempt + 1 }, [line], prompt);
}

/** What a prompt does with each kind of line, beyond what every prompt shares. */
interface PromptHandlers {
  readonly prompt: string;
  /** The format line: `/help`, and an empty line where it is asked again. */
  readonly format: string;
  readonly blank: () => Step;
  readonly back: () => Step;
  readonly typed: (text: string) => Step;
  readonly menu: (picked: string) => Step;
}

/**
 * A typed value (D3 steps 4 and 5): refused for its length or a secret kind first, then `valueOf`
 * gives the accepted value, or undefined when it fails its check.
 */
function typedValue<T>(
  state: Choosing | Collecting,
  name: string | undefined,
  text: string,
  on: PromptHandlers,
  check: { readonly valueOf: () => T | undefined; readonly accept: (value: T) => Step },
  context: DialogueContext,
): Step {
  const refused = context.refusal(name, text);
  if (refused !== undefined) return reject(state, refused, on.prompt, context);
  const value = check.valueOf();
  return value === undefined ? reject(state, on.format, on.prompt, context) : check.accept(value);
}

function promptCommand(
  state: Choosing | Collecting,
  command: Command,
  on: PromptHandlers,
  context: DialogueContext,
): Step {
  switch (command) {
    case "help":
      return again(state, [on.format], on.prompt);
    case "topics":
      return again(state, context.topicLines(), on.prompt);
    case "back":
      return on.back();
    case "exit":
      return exitTurn(context);
    default:
      return cancel(context);
  }
}

function promptLine(
  state: Choosing | Collecting,
  line: LineKind,
  on: PromptHandlers,
  context: DialogueContext,
): Step {
  switch (line.kind) {
    case "escape":
      return cancel(context);
    case "command":
      return promptCommand(state, line.command, on, context);
    case "blank":
      return on.blank();
    case "text":
      return on.typed(line.text);
    default:
      return result(state);
  }
}

/** The events of an open prompt, shared by `choosing` and `collecting`. */
function promptStep(
  state: Choosing | Collecting,
  event: DialogueEvent,
  on: PromptHandlers,
  context: DialogueContext,
): Step {
  switch (event.kind) {
    case "line":
      return promptLine(state, classifyLine(event.text, "prompt"), on, context);
    case "menu":
      return on.menu(event.picked);
    case "interrupt":
      return cancel(context);
    case "end":
      return exitTurn(context);
    default:
      return result(state);
  }
}

// choosing

function menuPick(state: Choosing, picked: string, context: DialogueContext): Step {
  if (picked === "cancel") return cancel(context);
  if (picked === "none") return turnEnd(context, 2, noCandidateBlock(context));
  return choose(state.question, picked, context, state.typeIds);
}

function choosingStep(state: Choosing, event: DialogueEvent, context: DialogueContext): Step {
  const on: PromptHandlers = {
    prompt: context.messages.text("optionPrompt"),
    format: optionFormat(state, context),
    blank: () => again(state, [on.format], on.prompt),
    back: () => cancel(context),
    typed: (text) =>
      typedValue(
        state,
        undefined,
        text,
        on,
        {
          valueOf: () => pickedId(text, state.typeIds),
          accept: (typeId) => choose(state.question, typeId, context, state.typeIds),
        },
        context,
      ),
    menu: (picked) => menuPick(state, picked, context),
  };
  return promptStep(state, event, on, context);
}

// collecting

/** Step i done: push it on `asked`, then the next step not yet given, or the plan after the last. */
function advance(state: Collecting, inputs: QuestionInputs, context: DialogueContext): Step {
  const asked = [...state.asked, { index: state.index, before: state.inputs }];
  const index = state.steps.findIndex(
    ({ input }, at) => at > state.index && inputs[input.name] === undefined,
  );
  const next = state.steps[index];
  if (next === undefined) return run(state.question, { ...state, inputs });
  return result({ ...state, inputs, index, attempt: 0, asked }, [
    ask(promptOf(next, context.messages)),
  ]);
}

/** `/back`: the last asked step with the inputs it held before, the options, or cancel. */
function back(state: Collecting, context: DialogueContext): Step {
  const top = state.asked.at(-1);
  const previous = top === undefined ? undefined : state.steps[top.index];
  if (top !== undefined && previous !== undefined) {
    const restored = { inputs: top.before, index: top.index, attempt: 0 };
    const asked = state.asked.slice(0, -1);
    return result({ ...state, ...restored, asked }, [ask(promptOf(previous, context.messages))]);
  }
  if (state.typeIds !== undefined) return offer(state.question, state.typeIds, context);
  return cancel(context);
}

/** The checked value of a typed line, through `withValue` (which may fill `issuer`). */
const inputCheck = (
  state: Collecting,
  current: PromptStep,
  text: string,
  context: DialogueContext,
) => ({
  valueOf: () => {
    const checked = context.check(current.input, text);
    return checked.ok ? checked.value : undefined;
  },
  accept: (value: string) =>
    advance(
      state,
      context.withValue(state.typeId, state.inputs, current.input.name, value, text),
      context,
    ),
});

function collectingStep(state: Collecting, event: DialogueEvent, context: DialogueContext): Step {
  const current = state.steps[state.index];
  if (current === undefined) return result(state);
  const on: PromptHandlers = {
    prompt: promptOf(current, context.messages),
    format: formatOf(current, context),
    blank: () =>
      current.optional
        ? advance(state, state.inputs, context)
        : again(state, [on.format], on.prompt),
    back: () => back(state, context),
    typed: (text) =>
      typedValue(
        state,
        current.input.name,
        text,
        on,
        inputCheck(state, current, text, context),
        context,
      ),
    menu: () => result(state),
  };
  return promptStep(state, event, on, context);
}

/**
 * One transition of the dialogue (D1): pure, no I/O. A (state, event) pair the table does not list
 * leaves the state unchanged and gives no effects.
 */
export function step(state: DialogueState, event: DialogueEvent, context: DialogueContext): Step {
  switch (state.kind) {
    case "idle":
      return idleStep(state, event, context);
    case "busy":
      return state.phase === "resolving"
        ? resolvingStep(state, event, context)
        : runningStep(state, event, context);
    case "choosing":
      return choosingStep(state, event, context);
    case "collecting":
      return collectingStep(state, event, context);
    default:
      return result(state);
  }
}
