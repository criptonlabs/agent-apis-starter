import { createInterface } from "node:readline";
import type { Readable } from "node:stream";
import { balanceAfter } from "./api-cost.ts";
import type { Balance } from "./api-cost.ts";
import { SOLANA_TYPES } from "./catalog/solana.ts";
import { DEFAULT_MODES, profileTypes, readProfile } from "./catalog/profiles.ts";
import type { ProfileId, QuestionInputs, QuestionType } from "./catalog/types.ts";
import { XRPL_TYPES } from "./catalog/xrpl.ts";
import { readHistoryTurns } from "./chat-history.ts";
import { parseAgentArgs, USAGE } from "./cli-args.ts";
import type { AgentArgs } from "./cli-args.ts";
import { createRouteCost } from "./engine/cost.ts";
import type { ResponseMode } from "./engine/modes.ts";
import { planLines, planView } from "./engine/plan.ts";
import type { ChosenBy, PlanView, RouteCost } from "./engine/plan.ts";
import { exitCodeOf, runPlan } from "./engine/run.ts";
import type { PlanObserver, PlanOutcome } from "./engine/run.ts";
import { describeError } from "./kit-error.ts";
import {
  invalidKeyMessage,
  llmBaseUrlMessage,
  llmUsable,
  NO_LLM_LINE,
  readLlmSettings,
} from "./llm-settings.ts";
import type { LlmSettings } from "./llm-settings.ts";
import { NETWORKS, readPriceIndex, sharedBudget } from "./networks/index.ts";
import type {
  AiSdkTool,
  ApiCall,
  NetworkId,
  SharedSessionBudget,
  ToolOptions,
} from "./networks/index.ts";
import { solana } from "./networks/solana.ts";
import { xrpl } from "./networks/xrpl.ts";
import { printableIo, shortened } from "./printable.ts";
import { assignInputs, checkedInput, findValues, withIssuer } from "./resolve/inputs.ts";
import { chooseByModel } from "./resolve/model.ts";
import type { HistoryTurn } from "./resolve/model.ts";
import {
  chosenOption,
  listLine,
  missingInputs,
  NO_CANDIDATE,
  optionLine,
  optionsOf,
  optionView,
} from "./resolve/options.ts";
import { questionRefusal, secretIn, secretNamed, tooLong } from "./resolve/question-check.ts";
import { resolveByRules } from "./resolve/rules.ts";
import { isInteractive } from "./terminal-mode.ts";
import { printJsonTurn } from "./ui/json.ts";
import type { TurnRecord } from "./ui/json.ts";
import { createInputReader } from "./ui/keys.ts";
import type { InputReader } from "./ui/keys.ts";
import { printPlainTurn } from "./ui/plain.ts";
import { createStyledView } from "./ui/terminal.ts";
import type { RunHeader, StyledView, TurnBlock } from "./ui/terminal.ts";
import { viewOf } from "./ui/view.ts";
import type { TerminalOutput, View } from "./ui/view.ts";

const CHAT_STARTED = "Chat started. End it with Ctrl+D (Ctrl+Z, then Enter, on Windows).";
const OPTION_PROMPT = "Option number:";
const TYPE_HINT = "Run one with `pnpm agent --type <id>`.";
const ALL_TYPES: readonly QuestionType[] = [...XRPL_TYPES, ...SOLANA_TYPES];

interface AgentIo {
  readonly out: (text: string) => void;
  readonly err: (text: string) => void;
}

/** The lines of the input, read one at a time; one reader serves every prompt of a run. */
interface LineReader {
  /** The styled view's prompt is written first; the plain view prints its prompts itself. */
  next(prompt?: string): Promise<string | undefined>;
  close(): void;
}

/** The styled view with the reader of its keys and lines. */
interface Styled {
  readonly view: StyledView;
  readonly keys: InputReader;
}

type RawInput = Readable & { setRawMode(mode: boolean): unknown };

type ToolMaps = Readonly<Record<NetworkId, Readonly<Record<string, AiSdkTool>>>>;

interface Agent {
  readonly io: AgentIo;
  /** The unwrapped `out`: the JSON view escapes its own document. */
  readonly rawOut: (text: string) => void;
  readonly view: View;
  /** Asked for when the developer interrupts; never cuts a request in flight. */
  readonly stop: AbortSignal;
  /** The styled view, when the run has one. */
  readonly styled: Styled | undefined;
  readonly budget: SharedSessionBudget | undefined;
  readonly tools: ToolMaps;
  /** The API requests of the current turn, in the order in which they ended. */
  readonly calls: ApiCall[];
  readonly interactive: boolean;
  readonly reader: LineReader;
  readonly types: readonly QuestionType[];
  readonly settings: LlmSettings;
  readonly llm: boolean;
  /** The earlier turns that got a type, the last `keep` of them. */
  readonly history: HistoryTurn[];
  readonly keep: number;
  readonly cost: RouteCost;
  /** What follows the conclusion of an answered question. */
  readonly mode: ResponseMode;
  /** The prepaid credits left before the current turn; undefined when not known. */
  credits: Balance | undefined;
  creditsRead: boolean;
}

/** How a turn ended: its exit code, and the options it showed when a number may choose one next. */
interface TurnEnd {
  readonly code: number;
  readonly options?: { readonly types: readonly QuestionType[]; readonly question: string };
}

/** What the kit's credits status tool returns, which sends no request. */
interface CreditsStatus {
  readonly hasToken: boolean;
  readonly balance: Balance | null;
}

type ParsedArgs = Extract<AgentArgs, { readonly ok: true }>;

type Forced =
  | { readonly ok: true; readonly type: QuestionType; readonly inputs: QuestionInputs }
  | { readonly ok: false; readonly message: string };

/** What the start-up checks leave for the run. */
interface Begun {
  readonly args: ParsedArgs;
  readonly types: readonly QuestionType[];
  readonly mode: ResponseMode;
  readonly keep: number;
  readonly profile: ProfileId;
  readonly forced: Extract<Forced, { readonly ok: true }> | undefined;
}

/** The reader of the input's lines; a stop ends the input for the read that waits and for every later one. */
function lineReader(input: Readable, stop: AbortSignal): LineReader {
  const rl = createInterface({ input, terminal: false });
  const lines = rl[Symbol.asyncIterator]();
  const stopped = new Promise<undefined>((resolve) => {
    stop.addEventListener("abort", () => resolve(undefined), { once: true });
  });
  return {
    next: async () => {
      if (stop.aborted) return undefined;
      const result = await Promise.race([lines.next(), stopped]);
      return result === undefined || result.done === true ? undefined : result.value;
    },
    close: () => rl.close(),
  };
}

/** The reader of the styled view: a prompt is written first, and a stop ends the input there. */
function styledReader(keys: InputReader, view: StyledView, stop: AbortSignal): LineReader {
  const stopped = new Promise<undefined>((resolve) => {
    stop.addEventListener("abort", () => resolve(undefined), { once: true });
  });
  return {
    next: async (prompt = "") => {
      if (stop.aborted) return undefined;
      const line = await Promise.race([keys.line(prompt), stopped]);
      if (line === undefined) view.endPrompt();
      return line;
    },
    close: () => keys.close(),
  };
}

/** The prepaid credits of the configured token; undefined without one or when they cannot be read. */
async function readCredits(
  kitTools: Readonly<Record<string, AiSdkTool>>,
): Promise<Balance | undefined> {
  const status = async () =>
    (await kitTools.xrpl_credits_status?.execute({})) as CreditsStatus | undefined;
  try {
    if (!(await status())?.hasToken) return undefined;
    // The API allows few summary reads a day, so this is the only one. The status then has the balance.
    await kitTools.xrpl_credits_summary?.execute({});
    return (await status())?.balance ?? undefined;
  } catch {
    return undefined;
  }
}

/** Reads the credits once per run, just before the first plan. */
async function ensureCredits(agent: Agent): Promise<void> {
  if (agent.creditsRead) return;
  agent.creditsRead = true;
  agent.credits = await readCredits(agent.tools.xrpl);
}

/** Ends every turn: the view prints what the turn found, the API requests and their cost, and the disclaimer. */
function endTurn(agent: Agent, record: TurnRecord = {}): void {
  const calls = agent.calls.splice(0);
  const turn = { mode: agent.mode, calls, credits: agent.credits };
  if (agent.styled !== undefined) {
    agent.styled.view.endTurn(record, { ...turn, budget: agent.budget });
  } else if (agent.view.kind === "json") printJsonTurn(agent.rawOut, record, turn);
  else printPlainTurn(agent.io.out, record, turn);
  agent.credits = balanceAfter(calls, agent.credits);
}

/** A turn that sent no request and ended with exit code 2. */
function stopped(agent: Agent, record: TurnRecord = {}, options?: TurnEnd["options"]): TurnEnd {
  endTurn(agent, record);
  return options === undefined ? { code: 2 } : { code: 2, options };
}

function remember(agent: Agent, question: string, type: QuestionType): void {
  agent.history.push({ question, typeId: type.id });
  agent.history.splice(0, agent.history.length - agent.keep);
}

/** A line that the plain view prints on `err`, and the styled view shows as a note. */
function tell(agent: Agent, line: string, tone: "failed" | "muted" = "failed"): void {
  if (agent.styled === undefined) agent.io.err(line);
  else agent.styled.view.note(line, tone);
}

/** What `runPlan` reports to: the trace lines, the steps and whether a stop was asked, so that no further step starts. */
interface Watch {
  readonly err: (line: string) => void;
  readonly observer: PlanObserver;
  /** The plan is over. */
  readonly finish: (outcome: PlanOutcome) => void;
  /** Removes what the watch listens to; called whatever the plan did. */
  readonly release: () => void;
}

/** The plain and JSON views: the trace lines go to `err`, and the steps are not shown. */
function plainWatch(agent: Agent): Watch {
  const observer: PlanObserver = {
    started: () => undefined,
    ended: () => undefined,
    stopRequested: () => agent.stop.aborted,
  };
  return { err: agent.io.err, observer, finish: () => undefined, release: () => undefined };
}

/** The styled view: the block follows the steps and the stop, and the trace lines are its step lines. */
function styledWatch(agent: Agent, block: TurnBlock): Watch {
  const asked = (): void => block.stopAsked();
  if (agent.stop.aborted) asked();
  else agent.stop.addEventListener("abort", asked, { once: true });
  const observer: PlanObserver = {
    started: (step) => block.started(step),
    ended: (step, ok) => block.ended(step, ok),
    stopRequested: () => agent.stop.aborted,
  };
  const release = (): void => agent.stop.removeEventListener("abort", asked);
  const finish = (outcome: PlanOutcome): void => {
    const kind = outcome.kind === "answered" ? "done" : "ended";
    block.finish(kind, [...agent.calls], agent.credits);
  };
  return { err: (line) => block.trace(line), observer, finish, release };
}

/** Shows the plan before any step: the plain view prints its lines, the styled view draws the block. */
async function startPlan(
  agent: Agent,
  type: QuestionType,
  inputs: QuestionInputs,
  chosenBy: ChosenBy,
  view: PlanView,
): Promise<Watch> {
  if (agent.styled !== undefined) {
    const tools = type.plan.map(({ tool }) => tool);
    return styledWatch(agent, agent.styled.view.turn(view, tools, agent.stop.aborted));
  }
  for (const line of await planLines(type, inputs, chosenBy, agent.cost)) agent.io.err(line);
  return plainWatch(agent);
}

/** Runs the plan, tells the watch how it ended, and always removes the watch's listener. */
async function planOutcome(
  agent: Agent,
  type: QuestionType,
  inputs: QuestionInputs,
  watch: Watch,
): Promise<PlanOutcome> {
  try {
    await ensureCredits(agent);
    const outcome = await runPlan(type, inputs, agent.tools, watch.err, watch.observer);
    watch.finish(outcome);
    return outcome;
  } finally {
    watch.release();
  }
}

async function runChosen(
  agent: Agent,
  question: string,
  type: QuestionType,
  inputs: QuestionInputs,
  chosenBy: ChosenBy,
): Promise<TurnEnd> {
  // A stop asked before the plan ends the turn: no plan, no price-index read, no credit summary.
  if (agent.stop.aborted) return stopped(agent);
  const view = await planView(type, inputs, chosenBy, agent.cost);
  if (agent.stop.aborted) return stopped(agent);
  const watch = await startPlan(agent, type, inputs, chosenBy, view);
  const outcome = await planOutcome(agent, type, inputs, watch);
  endTurn(agent, { type, chosenBy, inputs, plan: view.routes, outcome });
  remember(agent, question, type);
  return { code: exitCodeOf(outcome) };
}

/** Shows the prompt (the plain view prints it on `err`) and reads one line. */
function readAnswer(agent: Agent, prompt: string): Promise<string | undefined> {
  if (agent.styled !== undefined) return agent.reader.next(agent.styled.view.inputPrompt(prompt));
  agent.io.err(prompt);
  return agent.reader.next();
}

/** Prints the prompt and reads lines until one is accepted; undefined when the input ends. */
async function ask<T>(
  agent: Agent,
  prompt: string,
  accept: (line: string) => T | undefined,
): Promise<T | undefined> {
  for (;;) {
    const line = await readAnswer(agent, prompt);
    if (line === undefined) return undefined;
    const value = accept(line.trim());
    if (value !== undefined) return value;
  }
}

/** The answers to the questions of the missing inputs, in order; undefined when the input ends. */
async function askMissing(
  agent: Agent,
  type: QuestionType,
  inputs: QuestionInputs,
  missing: readonly string[],
): Promise<QuestionInputs | undefined> {
  const filled: Record<string, string> = { ...inputs };
  for (const inputSpec of type.inputs.filter(({ name }) => missing.includes(name))) {
    const value = await ask(agent, `${inputSpec.description}:`, (line) =>
      checkedInput(inputSpec, line, NETWORKS),
    );
    if (value === undefined) return undefined;
    filled[inputSpec.name] = value;
  }
  return filled;
}

async function withInputs(
  agent: Agent,
  question: string,
  type: QuestionType,
  inputs: QuestionInputs,
  chosenBy: ChosenBy,
): Promise<TurnEnd> {
  const missing = missingInputs(type, inputs);
  if (missing.length === 0) return runChosen(agent, question, type, inputs, chosenBy);
  if (!agent.interactive) {
    agent.io.err(`Missing inputs for ${type.id}: ${missing.join(", ")}.`);
    return stopped(agent, { type, chosenBy, inputs, missing });
  }
  const filled = await askMissing(agent, type, inputs, missing);
  if (filled === undefined) return stopped(agent);
  return runChosen(agent, question, type, filled, chosenBy);
}

/** A type that the human chose: the question's values go to its inputs. */
function chooseType(agent: Agent, question: string, type: QuestionType): Promise<TurnEnd> {
  const inputs = assignInputs(type, findValues(question, NETWORKS));
  return withInputs(agent, question, type, inputs, "you");
}

/** The styled view's menu: a chosen option runs; `None of these`, Esc, Ctrl+C or the end of the input end the turn. */
async function pickOption(
  agent: Agent,
  styled: Styled,
  question: string,
  options: readonly QuestionType[],
): Promise<TurnEnd> {
  // A stop asked before the menu would open it: the turn ends with nothing run.
  if (agent.stop.aborted) return stopped(agent);
  const views = await Promise.all(
    options.map((type, index) => optionView(index + 1, type, agent.cost)),
  );
  const picked = await styled.keys.menu(views);
  const chosen = picked === undefined || picked === "none" ? undefined : options[picked.number - 1];
  return chosen === undefined ? stopped(agent) : chooseType(agent, question, chosen);
}

async function showOptions(
  agent: Agent,
  question: string,
  candidates: readonly QuestionType[],
): Promise<TurnEnd> {
  if (candidates.length === 0) {
    tell(agent, NO_CANDIDATE);
    return stopped(agent, { error: NO_CANDIDATE });
  }
  const options = optionsOf(candidates);
  if (agent.styled !== undefined) return pickOption(agent, agent.styled, question, options);
  for (const [index, type] of options.entries()) {
    agent.io.err(await optionLine(index + 1, type, agent.cost));
  }
  if (!agent.interactive) {
    agent.io.err(TYPE_HINT);
    const views = await Promise.all(
      options.map((type, index) => optionView(index + 1, type, agent.cost)),
    );
    return stopped(agent, { options: views }, { types: options, question });
  }
  const chosen = await ask(agent, OPTION_PROMPT, (line) => chosenOption(line, options));
  return chosen === undefined ? stopped(agent) : chooseType(agent, question, chosen);
}

/** The model's layer, for a question that the rules left with a tie or with no type. */
async function runModel(
  agent: Agent,
  question: string,
  tied: readonly QuestionType[],
): Promise<TurnEnd> {
  const choice = await chooseByModel(
    question,
    agent.types,
    agent.history,
    agent.settings,
    NETWORKS,
    agent.stop,
  );
  // A stop aborts the model's request: the turn ends with nothing run, not with a failure line.
  if (agent.stop.aborted) return stopped(agent);
  if (choice.kind === "failed") {
    tell(agent, choice.line);
    endTurn(agent, { error: choice.line });
    return { code: 1 };
  }
  if (choice.kind === "chosen")
    return withInputs(agent, question, choice.type, choice.inputs, "model");
  const named = choice.type === undefined ? [] : [choice.type];
  return showOptions(agent, question, tied.length > 0 ? tied : named);
}

/** The turn of a question that is refused before the rules and the model; undefined for an acceptable one. */
function refusedQuestion(agent: Agent, question: string): TurnEnd | undefined {
  const refusal = questionRefusal(question, agent.settings.apiKey, NETWORKS);
  if (refusal === undefined) return undefined;
  tell(agent, refusal);
  endTurn(agent, { error: refusal });
  return { code: 1 };
}

async function runTurn(agent: Agent, question: string): Promise<TurnEnd> {
  const refused = refusedQuestion(agent, question);
  if (refused !== undefined) return refused;
  const rules = resolveByRules(question, agent.types, NETWORKS);
  if (rules.kind === "one") return withInputs(agent, question, rules.type, rules.inputs, "rules");
  const tied = rules.kind === "tie" ? rules.candidates : [];
  if (agent.llm) return runModel(agent, question, tied);
  tell(agent, NO_LLM_LINE, "muted");
  return showOptions(agent, question, tied);
}

/** The turn of one chat line: a number alone chooses an option of the previous turn when piped. */
function runLine(agent: Agent, line: string, previous: TurnEnd["options"]): Promise<TurnEnd> {
  const chosen = agent.interactive ? undefined : chosenOption(line.trim(), previous?.types);
  return chosen === undefined || previous === undefined
    ? runTurn(agent, line)
    : chooseType(agent, previous.question, chosen);
}

/** Runs one turn for each input line, until the input ends. */
async function runChat(agent: Agent): Promise<number> {
  if (agent.styled === undefined) agent.io.err(CHAT_STARTED);
  const prompt = agent.styled?.view.chatPrompt;
  let previous: TurnEnd["options"];
  for (
    let line = await agent.reader.next(prompt);
    line !== undefined;
    line = await agent.reader.next(prompt)
  ) {
    if (line.trim() !== "") previous = (await runLine(agent, line, previous)).options;
  }
  return 0;
}

/** The line that refuses an `--input` value that looks like a secret, naming the kind and the input, never the value. */
function secretInputLine(
  name: string,
  value: string,
  llmKey: string | undefined,
): string | undefined {
  // The same cap as a question, before any pattern runs over the value.
  if (tooLong(value)) return `--input ${shortened(name)} has more than 2,000 characters.`;
  const kind = secretIn(value, llmKey, NETWORKS);
  if (kind === undefined) return undefined;
  return `--input ${shortened(name)} holds what looks like ${kind}. Never paste a secret into an input.`;
}

/** The type of `--type` with its `--input` values checked by kind, before any request. */
function forcedType(id: string, given: QuestionInputs, llmKey: string | undefined): Forced {
  const type = ALL_TYPES.find((candidate) => candidate.id === id);
  if (type === undefined) {
    const message =
      secretNamed("--type", id, NETWORKS, llmKey) ??
      `Unknown question type: ${shortened(id)}. List them with \`pnpm agent --list\`.`;
    return { ok: false, message };
  }
  const inputs: Record<string, string> = {};
  for (const [name, value] of Object.entries(given)) {
    const refusal = secretInputLine(name, value, llmKey);
    if (refusal !== undefined) return { ok: false, message: refusal };
    const inputSpec = type.inputs.find((input) => input.name === name);
    if (inputSpec === undefined)
      return { ok: false, message: `${id} has no input ${shortened(name)}.` };
    const checked = checkedInput(inputSpec, value, NETWORKS);
    if (checked === undefined) {
      return { ok: false, message: `Invalid value for the input ${name} of ${id}.` };
    }
    inputs[name] = checked;
  }
  return { ok: true, type, inputs: withIssuer(type, given, inputs, NETWORKS) };
}

/** `--help` and `--list` answer without any kit or request: their exit code, or undefined for neither. */
function informational(
  args: ParsedArgs,
  types: readonly QuestionType[],
  io: AgentIo,
): number | undefined {
  if (args.help) io.out(USAGE);
  else if (args.list) io.out(types.map(listLine).join("\n"));
  else return undefined;
  return 0;
}

/** Prints the line on `err`; no value, for a start-up step that cannot go on. */
function reported(io: AgentIo, line: string): undefined {
  io.err(line);
  return undefined;
}

/** Prints the line on `err` and gives the exit code of a refused start. */
function refused(io: AgentIo, line: string): number {
  io.err(line);
  return 1;
}

/** The number of history turns to keep; undefined, after a line on `err`, for a problem of the configuration. */
function configuredTurns(io: AgentIo): number | undefined {
  const keyProblem = invalidKeyMessage(process.env) ?? llmBaseUrlMessage(process.env);
  if (keyProblem !== undefined) return reported(io, keyProblem);
  const history = readHistoryTurns(process.env);
  if (!history.ok) return reported(io, history.message);
  return history.turns;
}

/** The type of `--type` with its inputs checked; undefined without `--type`. */
function forcedOf(args: ParsedArgs): Forced | undefined {
  if (args.type === undefined) return undefined;
  return forcedType(args.type, args.inputs, readLlmSettings(process.env).apiKey);
}

/** The profile of `--profile`, else of `AGENT_PROFILE`; a line for a refused start. */
function profileFor(args: ParsedArgs): ReturnType<typeof readProfile> {
  return args.profile === undefined
    ? readProfile(process.env, readLlmSettings(process.env).apiKey)
    : { ok: true, profile: args.profile };
}

/** Start-up steps 1 to 4: the flags, `--help` and `--list`, the key and history, the type and inputs. */
function begin(argv: readonly string[], io: AgentIo): Begun | number {
  const args = parseAgentArgs(argv, readLlmSettings(process.env).apiKey);
  if (!args.ok) return refused(io, args.message);
  const chosen = profileFor(args);
  if (!chosen.ok) return refused(io, chosen.message);
  const types = profileTypes(chosen.profile, ALL_TYPES);
  const answered = informational(args, types, io);
  if (answered !== undefined) return answered;
  const keep = configuredTurns(io);
  if (keep === undefined) return 1;
  const forced = forcedOf(args);
  if (forced?.ok === false) return refused(io, forced.message);
  const mode = args.mode ?? DEFAULT_MODES[chosen.profile];
  return { args, types, mode, keep, profile: chosen.profile, forced };
}

/** Both kits' tool maps, built once with one observer; undefined, after a line on `err`, when a kit refuses its settings. */
function buildTools(
  io: AgentIo,
  calls: ApiCall[],
  budget: SharedSessionBudget | undefined,
): ToolMaps | undefined {
  try {
    const onApiCall = (call: ApiCall): void => void calls.push(call);
    const options: ToolOptions =
      budget === undefined ? { onApiCall } : { onApiCall, sessionBudget: budget };
    return { xrpl: xrpl.tools(options), solana: solana.tools(options) };
  } catch (error) {
    return reported(io, describeError(error));
  }
}

/** Shows a command-line question like a chat line, unless it is refused: a refused one is never echoed. */
function echoQuestion(agent: Agent, question: string): void {
  if (agent.styled === undefined || question.trim() === "") return;
  if (questionRefusal(question, agent.settings.apiKey, NETWORKS) !== undefined) return;
  agent.styled.view.question(question);
}

async function runBegun(agent: Agent, { args, forced }: Begun): Promise<number> {
  echoQuestion(agent, args.question);
  if (forced !== undefined) {
    const refused = refusedQuestion(agent, args.question);
    if (refused !== undefined) return refused.code;
    const values = findValues(args.question, NETWORKS);
    const inputs = assignInputs(forced.type, values, forced.inputs);
    return (await withInputs(agent, args.question, forced.type, inputs, "--type")).code;
  }
  if (args.question.trim() === "") return runChat(agent);
  return (await runTurn(agent, args.question)).code;
}

function hasRawMode(input: Readable): input is RawInput {
  return typeof (input as { setRawMode?: unknown }).setRawMode === "function";
}

/** The banner's header: the profile's networks in catalog order, the tier, the profile and the mode. */
function headerOf(begun: Begun, tier: "free" | "pro"): RunHeader {
  const networks = NETWORKS.map(({ id }) => id).filter((id) =>
    begun.types.some((type) => type.network === id),
  );
  return { networks, tier, profile: begun.profile, mode: begun.mode };
}

/** The styled view and its reader of keys and lines, for a styled run; a Ctrl+C in its menu asks for the stop. */
function styledOf(
  view: View,
  begun: Begun,
  run: {
    readonly terminal: TerminalOutput | undefined;
    readonly input: Readable;
    readonly tier: "free" | "pro";
    readonly menuStop: AbortController;
    readonly stop: AbortSignal;
  },
): Styled | undefined {
  const { terminal, input } = run;
  if (view.kind !== "styled" || terminal === undefined || !hasRawMode(input)) return undefined;
  const chat = begun.forced === undefined && begun.args.question.trim() === "";
  const header = headerOf(begun, run.tier);
  const keys = createInputReader(input, terminal, view.depth, run.stop);
  const styledView = createStyledView(terminal, view.depth, { header, chat });
  keys.onInput(() => styledView.typed());
  keys.onStop(() => run.menuStop.abort());
  return { view: styledView, keys };
}

/** The stop of a run: the entry's signal, or a Ctrl+C read inside the styled menu. */
function stopOf(entry: AbortSignal | undefined, menuStop: AbortController): AbortSignal {
  return AbortSignal.any(entry === undefined ? [menuStop.signal] : [entry, menuStop.signal]);
}

/**
 * Checks the arguments and the configuration before any request, then answers the question or
 * opens a chat without one, and resolves to the exit code.
 */
export async function runAgent(
  argv: readonly string[],
  rawIo: AgentIo,
  input: Readable,
  options: {
    readonly interactive: boolean;
    readonly terminal?: TerminalOutput;
    readonly stop?: AbortSignal;
  },
): Promise<number> {
  const io = printableIo(rawIo);
  const begun = begin(argv, io);
  if (typeof begun === "number") return begun;
  const budget = sharedBudget(process.env.CRIPTON_SESSION_BUDGET);
  if (!budget.ok) return refused(io, budget.message);
  const calls: ApiCall[] = [];
  const tools = buildTools(io, calls, budget.budget);
  if (tools === undefined) return 1;
  const tier = process.env.CRIPTON_TIER === "pro" ? "pro" : "free";
  const apiUrl = process.env.CRIPTON_API_URL;
  const cost = createRouteCost(tier, () => readPriceIndex(apiUrl), NETWORKS);
  const view = viewOf({
    json: begun.args.json,
    interactive: options.interactive,
    terminal: options.terminal,
    rawMode: hasRawMode(input),
    env: process.env,
  });
  const menuStop = new AbortController();
  const stop = stopOf(options.stop, menuStop);
  const styled = styledOf(view, begun, { terminal: options.terminal, input, tier, menuStop, stop });
  const reader =
    styled === undefined ? lineReader(input, stop) : styledReader(styled.keys, styled.view, stop);
  const agent: Agent = {
    io,
    rawOut: rawIo.out,
    view,
    stop,
    styled,
    budget: budget.budget,
    tools,
    calls,
    interactive: options.interactive && view.kind !== "json",
    reader,
    types: begun.types,
    settings: readLlmSettings(process.env),
    llm: llmUsable(process.env),
    history: [],
    keep: begun.keep,
    cost,
    mode: begun.mode,
    credits: undefined,
    creditsRead: false,
  };
  try {
    styled?.view.banner();
    return await runBegun(agent, begun);
  } finally {
    reader.close();
  }
}

if (import.meta.main) {
  const { isTTY: stdinIsTTY } = process.stdin;
  const { isTTY: stdoutIsTTY } = process.stdout;
  const interrupt = new AbortController();
  // Kept for the whole run: a second Ctrl+C asks for the same stop, so a signed request always completes.
  process.on("SIGINT", () => interrupt.abort());
  process.exitCode = await runAgent(
    process.argv.slice(2),
    { out: console.log, err: console.error },
    process.stdin,
    {
      interactive: isInteractive(stdinIsTTY, stdoutIsTTY),
      ...(stdoutIsTTY === true ? { terminal: process.stdout } : {}),
      stop: interrupt.signal,
    },
  );
}
