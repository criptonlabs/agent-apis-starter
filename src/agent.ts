import type { Readable } from "node:stream";
import { balanceAfter } from "./api-cost.ts";
import type { Balance } from "./api-cost.ts";
import { bundledCatalog, missingTools } from "./catalog/load.ts";
import { catalogNotices, servedCatalogLoader, sourceOf } from "./catalog/remote.ts";
import type { CatalogLoader } from "./catalog/remote.ts";
import type { CatalogFile } from "./catalog/schema.ts";
import { overlayServed } from "./catalog/served.ts";
import type { CatalogSource } from "./catalog/served.ts";
import { SOLANA_TYPES } from "./catalog/solana.ts";
import { DEFAULT_MODES, profileTypes, readProfile } from "./catalog/profiles.ts";
import type { ProfileId, QuestionInputs, QuestionType } from "./catalog/types.ts";
import { XRPL_TYPES } from "./catalog/xrpl.ts";
import { readHistoryTurns } from "./chat-history.ts";
import { dialogueOf } from "./dialogue/driver.ts";
import type { Dialogue, Performer } from "./dialogue/driver.ts";
import { readLanguage } from "./dialogue/language.ts";
import type { Language } from "./dialogue/language.ts";
import { classifyLine } from "./dialogue/lines.ts";
import type { LineKind } from "./dialogue/lines.ts";
import type {
  DialogueContext,
  DialogueEffect,
  DialogueEvent,
  DialogueState,
  Resolution,
  TurnFacts,
} from "./dialogue/machine.ts";
import { messagesFor, outputLanguage } from "./dialogue/messages.ts";
import type { Messages } from "./dialogue/messages.ts";
import { suggestionsOf } from "./dialogue/suggestions.ts";
import { topicLines } from "./dialogue/topics.ts";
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
import type { QuestionCatalogResult } from "./networks/catalog.ts";
import { solana } from "./networks/solana.ts";
import { xrpl } from "./networks/xrpl.ts";
import { printableIo, shortened } from "./printable.ts";
import { assignInputs, checkedInput, findValues, withIssuer } from "./resolve/inputs.ts";
import { chooseByModel } from "./resolve/model.ts";
import type { HistoryTurn, ModelChoice } from "./resolve/model.ts";
import { NO_CANDIDATE, optionsOf, optionText, optionView } from "./resolve/options.ts";
import type { OptionView } from "./resolve/options.ts";
import {
  promptRefusal,
  questionRefusal,
  secretIn,
  secretNamed,
  tooLong,
} from "./resolve/question-check.ts";
import { resolveByRules } from "./resolve/rules.ts";
import { namesTestNetwork, unreadInputs, unusedParts } from "./resolve/unused.ts";
import { isInteractive } from "./terminal-mode.ts";
import { printJsonTurn } from "./ui/json.ts";
import type { TurnRecord } from "./ui/json.ts";
import { CANCELLED, createInputReader } from "./ui/keys.ts";
import type { InputReader, LineRead, MenuResult } from "./ui/keys.ts";
import { lineReader } from "./ui/line-reader.ts";
import type { LineReader } from "./ui/line-reader.ts";
import { printPlainTurn } from "./ui/plain.ts";
import { createStyledView } from "./ui/terminal.ts";
import type { RunHeader, StyledView, TurnBlock } from "./ui/terminal.ts";
import { viewOf } from "./ui/view.ts";
import type { TerminalOutput, View } from "./ui/view.ts";

const TYPE_HINT = "Run one with `pnpm agent --type <id>`.";
const ALL_TYPES: readonly QuestionType[] = [...XRPL_TYPES, ...SOLANA_TYPES];

interface AgentIo {
  readonly out: (text: string) => void;
  readonly err: (text: string) => void;
}

/** The styled view with the reader of its keys and lines. */
interface Styled {
  readonly view: StyledView;
  readonly keys: InputReader;
}

type RawInput = Readable & { setRawMode(mode: boolean): unknown };

/** The entry's Ctrl+C as interrupt events (D2): the entry turns each `SIGINT` into one. */
export interface Interrupts {
  /** Calls `listener` on each interrupt; returns the unsubscribe. */
  subscribe(listener: () => void): () => void;
}

/** Where a Ctrl+C goes (D1, D2): the run's own stop, the turn's LLM controller, or the state's read. */
interface Routing {
  /** Today's stop, which `stopOf` joins to the entry's signal. */
  readonly own: AbortController;
  /** The machine of the run, once it is driven. */
  dialogue: Dialogue | undefined;
  /** The turn's LLM controller, while the model is asked. */
  model: AbortController | undefined;
  /** The state in which a Ctrl+C came with no read open: the next read in that state is cancelled. */
  pending: DialogueState | undefined;
  /** `menu` builds its option views (D-OP6 H3). */
  building: boolean;
  /** A Ctrl+C came while `menu` built its views: fed as `interrupt` once they are built. */
  held: boolean;
}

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
  /** Where a Ctrl+C goes in the machine's state now. */
  readonly routing: Routing;
  /** The profile's types, a subset of `all`. */
  readonly types: readonly QuestionType[];
  /** Every type, with the served texts where the run's catalog load gave them. */
  readonly all: readonly QuestionType[];
  /** The topics, with the served titles where the run's catalog load gave them. */
  readonly topics: CatalogFile["topics"];
  /** Where the run's catalog came from, for the JSON document. */
  readonly catalog: CatalogSource;
  readonly settings: LlmSettings;
  readonly llm: boolean;
  /** The earlier turns that got a type, the last `keep` of them. */
  readonly history: HistoryTurn[];
  readonly keep: number;
  readonly cost: RouteCost;
  /** What follows the conclusion of an answered question. */
  readonly mode: ResponseMode;
  /** The message texts in the output language. */
  readonly messages: Messages;
  /** The run is a chat: no question on the command line and no `--type`. */
  readonly chat: boolean;
  /** `out` is a terminal and `--json` is not given: a greeting is answered in its own language (D4, D9). */
  readonly localized: boolean;
  /** The prepaid credits left before the current turn; undefined when not known. */
  credits: Balance | undefined;
  creditsRead: boolean;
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
  /** The language setting; the output language also depends on the output. */
  readonly language: Language;
  readonly forced: Extract<Forced, { readonly ok: true }> | undefined;
}

/** The reader of the styled view: a prompt is written first, and a stop ends the input there; a read with no line ends its prompt line. */
function styledReader(keys: InputReader, view: StyledView, stop: AbortSignal): LineReader {
  const stopped = new Promise<undefined>((resolve) => {
    stop.addEventListener("abort", () => resolve(undefined), { once: true });
  });
  return {
    next: async (prompt = "") => {
      if (stop.aborted) return undefined;
      const line = await Promise.race([keys.line(prompt), stopped]);
      if (line === undefined || line === CANCELLED) view.endPrompt();
      return line;
    },
    cancel: () => keys.cancel(),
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
  const turn = { mode: agent.mode, calls, credits: agent.credits, catalog: agent.catalog };
  if (agent.styled !== undefined) {
    agent.styled.view.endTurn(record, { ...turn, budget: agent.budget });
  } else if (agent.view.kind === "json") printJsonTurn(agent.rawOut, record, turn);
  else printPlainTurn(agent.io.out, record, turn);
  agent.credits = balanceAfter(calls, agent.credits);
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

/** Says what the plan leaves out of the question, before any request: its unused parts and a test network. */
function tellUnused(
  agent: Agent,
  question: string,
  type: QuestionType,
  inputs: QuestionInputs,
): void {
  const parts = unusedParts(type, question, inputs, NETWORKS).map(shortened);
  if (parts.length > 0)
    tell(agent, agent.messages.text("notUsed", { parts: parts.join(", ") }), "muted");
  if (namesTestNetwork(question)) tell(agent, agent.messages.text("testNetwork"), "muted");
}

/** Runs the chosen type's plan and ends the turn; resolves to the turn's exit code. */
async function runChosen(
  agent: Agent,
  question: string,
  type: QuestionType,
  inputs: QuestionInputs,
  chosenBy: ChosenBy,
): Promise<number> {
  // A stop asked before the plan ends the turn: no plan, no price-index read, no credit summary.
  if (agent.stop.aborted) return ended(agent, 2);
  const view = await planView(type, inputs, chosenBy, agent.cost);
  if (agent.stop.aborted) return ended(agent, 2);
  tellUnused(agent, question, type, inputs);
  const watch = await startPlan(agent, type, inputs, chosenBy, view);
  const outcome = await planOutcome(agent, type, inputs, watch);
  endTurn(agent, { type, chosenBy, inputs, plan: view.routes, outcome });
  remember(agent, question, type);
  return exitCodeOf(outcome);
}

/** Ends a turn that ran no plan, with what it found; resolves to its exit code. */
function ended(agent: Agent, code: number, record: TurnRecord = {}): number {
  endTurn(agent, record);
  return code;
}

/** Whether a Ctrl+C came in the machine's state now before its read opened; it is used up either way. */
function cancelledBefore(routing: Routing): boolean {
  const due = routing.pending !== undefined && routing.pending === routing.dialogue?.state();
  routing.pending = undefined;
  return due;
}

/**
 * A cancelled read uses up the pending Ctrl+C. The plain view ends the line where the terminal
 * echoed `^C` with an empty line on `err`, as `endPrompt` does in the styled view. Only a run in a
 * terminal cancels a read (`routeInterrupt`), so a piped or `--json` run never gets here.
 */
function readCancelled(agent: Agent): void {
  agent.routing.pending = undefined;
  if (agent.styled === undefined) agent.io.err("");
}

/** A read of the state's line, cancelled at once by a Ctrl+C that came in this state before it opened (D-OP7). */
async function readLine(agent: Agent, read: () => Promise<LineRead>): Promise<LineRead> {
  const line = cancelledBefore(agent.routing) ? CANCELLED : await read();
  if (line === CANCELLED) readCancelled(agent);
  return line;
}

/** Shows the prompt (the plain view prints it on `err`) and reads one line. */
function readAnswer(agent: Agent, prompt: string): Promise<LineRead> {
  return readLine(agent, () => {
    if (agent.styled !== undefined) return agent.reader.next(agent.styled.view.inputPrompt(prompt));
    agent.io.err(prompt);
    return agent.reader.next();
  });
}

const END: DialogueEvent = { kind: "end" };
const INTERRUPT: DialogueEvent = { kind: "interrupt" };
const MODEL_ASKED: DialogueEvent = { kind: "modelAsked" };

/** A line as read, the end of the input, or an interrupt for a read ended by `cancel()`. */
function lineEvent(line: LineRead): DialogueEvent {
  if (line === CANCELLED) return INTERRUPT;
  return line === undefined ? END : { kind: "line", text: line };
}

/** The type of an id, over every type of the run, as `--type` searches. */
const typeById = (agent: Agent, id: string): QuestionType | undefined =>
  agent.all.find((candidate) => candidate.id === id);

/** The type of an id that the dialogue already found. */
function knownType(agent: Agent, id: string): QuestionType {
  const type = typeById(agent, id);
  if (type === undefined) throw new Error(`No question type ${shortened(id)}.`);
  return type;
}

const missingInputsLine = (typeId: string, names: readonly string[]): string =>
  `Missing inputs for ${typeId}: ${names.join(", ")}.`;

/** The dialogue's context of a run (D1): the run's kind, its texts and the checks of its values. */
function dialogueContext(agent: Agent): DialogueContext {
  const { topics } = agent;
  return {
    chat: agent.chat,
    styled: agent.styled !== undefined,
    interactive: agent.interactive,
    localized: agent.localized,
    types: agent.types,
    typeOf: (id) => typeById(agent, id),
    noCandidate: NO_CANDIDATE,
    missingInputsLine,
    messages: agent.messages,
    messagesOf: messagesFor,
    check: (input, value) => checkedInput(input, value, NETWORKS),
    refusal: (name, value) => promptRefusal(name, value, NETWORKS, agent.settings.apiKey),
    suggestions: (language) => suggestionsOf(agent.types, topics, language),
    topicLines: () => topicLines(agent.types, topics, agent.messages, false),
    inputsFor: (typeId, question) =>
      assignInputs(knownType(agent, typeId), findValues(question, NETWORKS)),
    unreadFor: (typeId, question, inputs) =>
      unreadInputs(knownType(agent, typeId), question, inputs, NETWORKS),
    withValue: (typeId, inputs, name, value, typed) =>
      withIssuer(
        knownType(agent, typeId),
        { [name]: typed },
        { ...inputs, [name]: value },
        NETWORKS,
      ),
  };
}

/** The machine's lines: each on `err` in the plain view, each a muted note in the styled view (D-OP7 C). */
function say(agent: Agent, lines: readonly string[]): void {
  if (agent.styled === undefined) for (const line of lines) agent.io.err(line);
  else agent.styled.view.say(lines);
}

/** The options as data, every one built before any is shown (D1), with their titles in the language. */
function optionViews(
  agent: Agent,
  typeIds: readonly string[],
  language: Language,
): Promise<readonly OptionView[]> {
  return Promise.all(
    typeIds.map((id, index) => optionView(index + 1, knownType(agent, id), agent.cost, language)),
  );
}

/** What the styled menu gave: the picked type, `None of these`, a cancel (Esc or Ctrl+C), or the end (input or stop). */
function menuEvent(picked: MenuResult): DialogueEvent {
  if (picked === undefined) return END;
  return { kind: "menu", picked: typeof picked === "string" ? picked : picked.id };
}

/**
 * The option views of `menu`; undefined when a Ctrl+C came while they were built. It is held until
 * the read in flight completes, and no further request is sent (D-OP6 H3).
 */
async function heldViews(
  agent: Agent,
  typeIds: readonly string[],
): Promise<readonly OptionView[] | undefined> {
  const { routing } = agent;
  routing.building = true;
  try {
    const views = await optionViews(agent, typeIds, agent.messages.language);
    return routing.held ? undefined : views;
  } finally {
    routing.building = false;
    routing.held = false;
  }
}

/** The options of an interactive turn: the styled menu, or the plain view's numbered lines on `err`. */
async function offerOptions(
  agent: Agent,
  typeIds: readonly string[],
): Promise<DialogueEvent | undefined> {
  // A stop asked before the options would show them: nothing opens, and the turn ends (D1).
  if (agent.stop.aborted) return END;
  const views = await heldViews(agent, typeIds);
  // A Ctrl+C while the views were built cancels the turn: no menu and no option lines (D-OP6 H3, H3b).
  if (views === undefined) return INTERRUPT;
  if (agent.styled !== undefined) return menuEvent(await agent.styled.keys.menu(views));
  for (const view of views) agent.io.err(optionText(view));
  return undefined;
}

/** The options of a turn without an interactive terminal: the numbered lines, then the `--type` hint. */
async function printOptionLines(
  agent: Agent,
  typeIds: readonly string[],
  hint: boolean,
): Promise<undefined> {
  const views = await optionViews(agent, typeIds, agent.messages.language);
  for (const view of views) agent.io.err(optionText(view));
  if (hint) agent.io.err(TYPE_HINT);
  return undefined;
}

/** The record of what a turn found, for the view: the type by its id, the options as English views. */
async function recordOf(agent: Agent, facts: TurnFacts): Promise<TurnRecord> {
  const { typeId, optionIds, ...rest } = facts;
  const type = typeId === undefined ? {} : { type: knownType(agent, typeId) };
  const options =
    optionIds === undefined ? {} : { options: await optionViews(agent, optionIds, "en") };
  return { ...rest, ...type, ...options };
}

/** The candidates of a question as a resolution: the first options, or none. */
function candidatesOf(candidates: readonly QuestionType[]): Resolution {
  if (candidates.length === 0) return { kind: "none" };
  return { kind: "options", typeIds: optionsOf(candidates).map(({ id }) => id) };
}

/**
 * The model's choice, with the turn's own LLM controller joined to the stop: the machine is told
 * `modelAsked` as the request is sent, so a Ctrl+C in an interactive chat aborts only it (D2).
 */
async function askModel(
  agent: Agent,
  question: string,
  turn: AbortController,
): Promise<ModelChoice> {
  const { routing } = agent;
  routing.model = turn;
  routing.dialogue?.feedNow(MODEL_ASKED);
  try {
    const signal = AbortSignal.any([agent.stop, turn.signal]);
    return await chooseByModel(
      question,
      agent.types,
      agent.history,
      agent.settings,
      NETWORKS,
      signal,
    );
  } finally {
    routing.model = undefined;
  }
}

/** The model's layer, for a question that the rules left with a tie or with no type. */
async function modelResolution(
  agent: Agent,
  question: string,
  tied: readonly QuestionType[],
): Promise<Resolution> {
  const turn = new AbortController();
  const choice = await askModel(agent, question, turn);
  // A stop aborts the model's request: the turn ends with nothing run, not with a failure line.
  if (agent.stop.aborted) return { kind: "ended", code: ended(agent, 2) };
  // A model answer that comes after the turn's abort never starts a plan (D1).
  if (turn.signal.aborted) return { kind: "cancelled" };
  return choiceResolution(agent, choice, tied);
}

/** What the model's answer resolves to: its type, or the options left, or a failure that ends the turn. */
function choiceResolution(
  agent: Agent,
  choice: ModelChoice,
  tied: readonly QuestionType[],
): Resolution {
  if (choice.kind === "failed") {
    tell(agent, choice.line);
    return { kind: "ended", code: ended(agent, 1, { error: choice.line }) };
  }
  if (choice.kind === "chosen")
    return { kind: "one", typeId: choice.type.id, chosenBy: "model", inputs: choice.inputs };
  const named = choice.type === undefined ? [] : [choice.type];
  return candidatesOf(tied.length > 0 ? tied : named);
}

/** The exit code of a question refused before the rules and the model, after its turn; undefined for an acceptable one. */
function refusedQuestion(agent: Agent, question: string): number | undefined {
  const refusal = questionRefusal(question, agent.settings.apiKey, NETWORKS);
  if (refusal === undefined) return undefined;
  tell(agent, refusal);
  return ended(agent, 1, { error: refusal });
}

/** Today's order for a question: its checks, then the rules, then the model (or the no-LLM line). */
async function resolveQuestion(agent: Agent, question: string): Promise<Resolution> {
  const refused = refusedQuestion(agent, question);
  if (refused !== undefined) return { kind: "ended", code: refused };
  const rules = resolveByRules(question, agent.types, NETWORKS);
  if (rules.kind === "one")
    return { kind: "one", typeId: rules.type.id, chosenBy: "rules", inputs: rules.inputs };
  const tied = rules.kind === "tie" ? rules.candidates : [];
  if (agent.llm) return modelResolution(agent, question, tied);
  tell(agent, NO_LLM_LINE, "muted");
  return candidatesOf(tied);
}

/** Performs one effect of the machine; the event it reports, if any (D1). */
async function perform(agent: Agent, effect: DialogueEffect): Promise<DialogueEvent | undefined> {
  switch (effect.kind) {
    case "say":
      say(agent, effect.lines);
      return undefined;
    case "ask":
      return lineEvent(await readAnswer(agent, effect.prompt));
    case "menu":
      return offerOptions(agent, effect.typeIds);
    case "optionLines":
      return printOptionLines(agent, effect.typeIds, effect.hint);
    case "resolve":
      return { kind: "resolved", outcome: await resolveQuestion(agent, effect.question) };
    case "run": {
      const type = knownType(agent, effect.typeId);
      const code = await runChosen(agent, effect.question, type, effect.inputs, effect.chosenBy);
      return { kind: "finished", code };
    }
    case "endTurn":
      endTurn(agent, await recordOf(agent, effect.record));
      return undefined;
    default:
      abortFor(agent.routing, effect);
      return undefined;
  }
}

/** The agent as the machine's performer: its effects, and the chat prompt's next line. */
function performerOf(agent: Agent): Performer {
  const chatPrompt = (): Promise<LineRead> => agent.reader.next(agent.styled?.view.chatPrompt);
  return {
    perform: (effect) => perform(agent, effect),
    nextLine: async () => lineEvent(await readLine(agent, chatPrompt)),
  };
}

/** Today's stop for `stop`; the abort of the turn's LLM request for `abortModel` (D1). */
function abortFor(routing: Routing, effect: DialogueEffect): void {
  if (effect.kind === "stop") routing.own.abort();
  else if (effect.kind === "abortModel") routing.model?.abort();
}

/** A Ctrl+C in a prompt state: held while `menu` builds its views, else the state's read is cancelled. */
function cancelRead(agent: Agent, state: DialogueState): void {
  const { routing } = agent;
  if (routing.building) {
    routing.held = true;
    return;
  }
  // Routed by the state, not by an open read: a read that opens later in this state is cancelled too.
  routing.pending = state;
  agent.reader.cancel();
}

/**
 * Routes a Ctrl+C by the machine's state (D1, D2): without an interactive terminal it is today's
 * stop (D-OP5, D-OP7 A); while busy it is fed to the machine, which stops or aborts the model's
 * request; at the chat prompt, in the menu or at an input prompt it cancels the state's read.
 */
function routeInterrupt(agent: Agent): void {
  const { routing } = agent;
  const { dialogue } = routing;
  if (!agent.interactive || dialogue === undefined) return routing.own.abort();
  const state = dialogue.state();
  if (state.kind === "busy")
    for (const effect of dialogue.feedNow(INTERRUPT)) abortFor(routing, effect);
  else if (state.kind === "ended") routing.own.abort();
  else cancelRead(agent, state);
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
    if (!checked.ok) {
      const format = messagesFor("en").formatLine(checked.kind);
      return { ok: false, message: `Invalid value for the input ${name} of ${id}: ${format}` };
    }
    inputs[name] = checked.value;
  }
  return { ok: true, type, inputs: withIssuer(type, given, inputs, NETWORKS) };
}

/** The `--list` text: the topic listing in the language, with the routes for `--routes`. */
function listing(args: ParsedArgs, types: readonly QuestionType[], language: Language): string {
  const lines = topicLines(types, bundledCatalog().topics, messagesFor(language), args.routes);
  return lines.join("\n");
}

/** `--help` and `--list` answer without any kit or request: their exit code, or undefined for neither. */
function informational(
  args: ParsedArgs,
  types: readonly QuestionType[],
  io: AgentIo,
  language: Language,
): number | undefined {
  if (args.help) io.out(USAGE);
  else if (args.list) io.out(listing(args, types, language));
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

/**
 * The profile and language of a start that nothing refuses, else the line that refuses it:
 * `--routes` without `--list` first, then the profile's, then the language's.
 */
function startRefusal(
  args: ParsedArgs,
):
  | { readonly ok: false; readonly line: string }
  | { readonly ok: true; readonly profile: ProfileId; readonly language: Language } {
  if (args.routes && !args.list) return { ok: false, line: "--routes needs --list." };
  const chosen = profileFor(args);
  if (!chosen.ok) return { ok: false, line: chosen.message };
  const language = readLanguage(process.env, readLlmSettings(process.env).apiKey);
  return language.ok
    ? { ok: true, profile: chosen.profile, language: language.language }
    : { ok: false, line: language.message };
}

/**
 * Start-up steps 1 to 4: the flags, `--help` and `--list`, the key and history, the type and inputs.
 * `terminal` says that `out` is a terminal, for the language of `--list`.
 */
function begin(
  argv: readonly string[],
  io: AgentIo,
  output: { readonly terminal: boolean },
): Begun | number {
  const args = parseAgentArgs(argv, readLlmSettings(process.env).apiKey);
  if (!args.ok) return refused(io, args.message);
  const start = startRefusal(args);
  if (!start.ok) return refused(io, start.line);
  const { profile, language } = start;
  const types = profileTypes(profile, ALL_TYPES);
  const listed = outputLanguage(language, output.terminal, args.json);
  const answered = informational(args, types, io, listed);
  if (answered !== undefined) return answered;
  const keep = configuredTurns(io);
  if (keep === undefined) return 1;
  const forced = forcedOf(args);
  if (forced?.ok === false) return refused(io, forced.message);
  const mode = args.mode ?? DEFAULT_MODES[profile];
  return { args, types, mode, keep, profile, language, forced };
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

/** Both kits' tool maps, after a check that every catalog type's tool is in its kit's map; undefined, after a line on `err`, when not. */
function checkedTools(
  io: AgentIo,
  calls: ApiCall[],
  budget: SharedSessionBudget | undefined,
): ToolMaps | undefined {
  const tools = buildTools(io, calls, budget);
  if (tools === undefined) return undefined;
  const missing = missingTools(ALL_TYPES, tools);
  if (missing.length === 0) return tools;
  return reported(io, missingToolsLine(missing));
}

/** The start line for the catalog's tools that the kits lack: each once, in catalog order (D10). */
function missingToolsLine(missing: readonly string[]): string {
  return missing.length === 1
    ? `The question catalog names a tool that the kit does not have: ${missing.join("")}.`
    : `The question catalog names tools that the kit does not have: ${missing.join(", ")}.`;
}

/** The command-line lines that are echoed: a question or a greeting, never a blank, ESC-only or `/` line. */
const ECHOED: ReadonlySet<LineKind["kind"]> = new Set(["text", "greeting"]);

/**
 * Shows a command-line question like a chat line, unless it is refused: a refused one is never
 * echoed, and without `--type` neither is a blank, ESC-only, command or unknown-command line (D15).
 */
function echoQuestion(agent: Agent, question: string, forced: boolean): void {
  if (agent.styled === undefined || question.trim() === "") return;
  if (!forced && !ECHOED.has(classifyLine(question, "chat").kind)) return;
  if (questionRefusal(question, agent.settings.apiKey, NETWORKS) !== undefined) return;
  agent.styled.view.question(question);
}

const IDLE: DialogueState = { kind: "idle" };

/** The forced run (`--type`): its question's checks, then the machine fed the type with its inputs (D1). */
function runForced(
  agent: Agent,
  question: string,
  forced: NonNullable<Begun["forced"]>,
  performer: Performer,
): Promise<number> {
  const refused = refusedQuestion(agent, question);
  if (refused !== undefined) return Promise.resolve(refused);
  const inputs = assignInputs(forced.type, findValues(question, NETWORKS), forced.inputs);
  const state: DialogueState = { kind: "busy", phase: "resolving", question, modelAsked: false };
  const outcome: Resolution = { kind: "one", typeId: forced.type.id, chosenBy: "--type", inputs };
  return driven(agent, state, { kind: "resolved", outcome }, performer);
}

/** Drives the run's machine from `state`, so that a Ctrl+C is routed by its state (D1). */
function driven(
  agent: Agent,
  state: DialogueState,
  event: DialogueEvent | undefined,
  performer: Performer,
): Promise<number> {
  const dialogue = dialogueOf(state, dialogueContext(agent));
  agent.routing.dialogue = dialogue;
  return dialogue.drive(event, performer);
}

async function runBegun(agent: Agent, { args, forced }: Begun): Promise<number> {
  echoQuestion(agent, args.question, forced !== undefined);
  const performer = performerOf(agent);
  if (forced !== undefined) return runForced(agent, args.question, forced, performer);
  if (!agent.chat) return driven(agent, IDLE, { kind: "line", text: args.question }, performer);
  if (agent.styled === undefined) agent.io.err(agent.messages.text("chatStarted"));
  return driven(agent, IDLE, undefined, performer);
}

/** A blank question without `--type` opens a chat, as the styled view's banner says. */
const isChat = (begun: Begun): boolean =>
  begun.forced === undefined && begun.args.question.trim() === "";

/** The texts of the run's output (D9): the output language, and whether a greeting answers in its own. */
function outputOf(
  begun: Begun,
  terminal: boolean,
): { readonly messages: Messages; readonly localized: boolean } {
  const json = begun.args.json;
  return {
    messages: messagesFor(outputLanguage(begun.language, terminal, json)),
    localized: terminal && !json,
  };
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

/** The styled view and its reader of keys and lines, for a styled run. */
function styledOf(
  view: View,
  begun: Begun,
  run: {
    readonly terminal: TerminalOutput | undefined;
    readonly input: Readable;
    readonly tier: "free" | "pro";
    readonly stop: AbortSignal;
    readonly messages: Messages;
  },
): Styled | undefined {
  const { terminal, input } = run;
  if (view.kind !== "styled" || terminal === undefined || !hasRawMode(input)) return undefined;
  const chat = isChat(begun);
  const header = headerOf(begun, run.tier);
  const keys = createInputReader(input, terminal, view.depth, run.stop);
  const styledView = createStyledView(terminal, view.depth, {
    header,
    chat,
    messages: run.messages,
  });
  keys.onInput(() => styledView.typed());
  return { view: styledView, keys };
}

/** The stop of a run: the entry's signal joined to the run's own, which a Ctrl+C routed to today's stop aborts (D2). */
function stopOf(entry: AbortSignal | undefined, own: AbortSignal): AbortSignal {
  return AbortSignal.any(entry === undefined ? [own] : [entry, own]);
}

/**
 * Routes each of the entry's interrupts for the run (D2): before the agent exists (during the
 * catalog load) it is today's stop. The unsubscribe, a no-op without interrupts.
 */
function listenTo(
  interrupts: Interrupts | undefined,
  routing: Routing,
  agentNow: () => Agent | undefined,
): () => void {
  const route = (): void => {
    const agent = agentNow();
    if (agent === undefined) routing.own.abort();
    else routeInterrupt(agent);
  };
  return interrupts?.subscribe(route) ?? (() => undefined);
}

/** A run's routing before its machine is driven: a Ctrl+C then is today's stop. */
function routingOf(): Routing {
  return {
    own: new AbortController(),
    dialogue: undefined,
    model: undefined,
    pending: undefined,
    building: false,
    held: false,
  };
}

/** The run's types, topics and catalog source (D2). */
interface RunCatalog {
  readonly all: readonly QuestionType[];
  readonly topics: CatalogFile["topics"];
  readonly catalog: CatalogSource;
}

/** The bundled catalog: a run without a load, and a load that fell back. */
function bundledRun(): RunCatalog {
  return { all: ALL_TYPES, topics: bundledCatalog().topics, catalog: "bundled" };
}

/** The served texts over the bundled types and topics, for a served or cached catalog (D1). */
function runCatalogOf(result: QuestionCatalogResult): RunCatalog {
  if (result.source === "fallback") return bundledRun();
  const overlaid = overlayServed(ALL_TYPES, bundledCatalog(), result.catalog);
  return { all: overlaid.types, topics: overlaid.topics, catalog: sourceOf(result) };
}

/** The work's value, or undefined as soon as `stop` is aborted, whichever comes first. */
function untilStop<T>(work: Promise<T>, stop: AbortSignal): Promise<T | undefined> {
  if (stop.aborted) return Promise.resolve(undefined);
  return new Promise<T | undefined>((resolve, reject) => {
    const stopped = (): void => resolve(undefined);
    stop.addEventListener("abort", stopped, { once: true });
    void work.then(resolve, reject).finally(() => stop.removeEventListener("abort", stopped));
  });
}

/** What the catalog load needs from the run. */
interface LoadContext {
  readonly io: AgentIo;
  readonly tools: ToolMaps;
  readonly stop: AbortSignal;
  /** `out` is a terminal, for the kit update line. */
  readonly terminal: boolean;
}

/**
 * The run's catalog (D2, D3, D5): one load with both kits' tool names and `CRIPTON_API_URL` when
 * set and not empty, given the stop and raced against it, then its notices on `err`. Undefined after a stop;
 * the bundled catalog without a loader, which sends no request.
 */
async function loadedCatalog(
  load: CatalogLoader | undefined,
  { io, tools, stop, terminal }: LoadContext,
): Promise<RunCatalog | undefined> {
  if (load === undefined) return bundledRun();
  // An already-aborted stop starts no load (D2): the run ends as a stop, with no request.
  if (stop.aborted) return undefined;
  const knownTools = [...Object.keys(tools.xrpl), ...Object.keys(tools.solana)];
  const configured = process.env.CRIPTON_API_URL;
  const apiUrl = configured === "" ? undefined : configured;
  const result = await untilStop(load(knownTools, apiUrl, stop), stop);
  if (result === undefined) return undefined;
  for (const line of catalogNotices(result, terminal)) io.err(line);
  return runCatalogOf(result);
}

/** The options of `runAgent`. */
interface RunOptions {
  readonly interactive: boolean;
  readonly terminal?: TerminalOutput;
  readonly stop?: AbortSignal;
  readonly interrupts?: Interrupts;
  /** Reads the served question catalog once; without it the run uses the bundled one (D3). */
  readonly loadCatalog?: CatalogLoader;
}

/** What the checks before the catalog load leave for the agent. */
interface Checked {
  readonly io: AgentIo;
  readonly rawOut: (text: string) => void;
  readonly begun: Begun;
  readonly budget: SharedSessionBudget | undefined;
  readonly calls: ApiCall[];
  readonly tools: ToolMaps;
  readonly routing: Routing;
  readonly stop: AbortSignal;
}

/** The agent of a run whose checks passed and whose catalog is loaded. */
function agentOf(checked: Checked, run: RunCatalog, input: Readable, options: RunOptions): Agent {
  const { io, begun, routing, stop } = checked;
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
  const output = outputOf(begun, options.terminal !== undefined);
  const { messages } = output;
  const styled = styledOf(view, begun, { terminal: options.terminal, input, tier, stop, messages });
  const reader =
    styled === undefined ? lineReader(input, stop) : styledReader(styled.keys, styled.view, stop);
  return {
    io,
    rawOut: checked.rawOut,
    view,
    stop,
    styled,
    budget: checked.budget,
    tools: checked.tools,
    calls: checked.calls,
    interactive: options.interactive && view.kind !== "json",
    reader,
    routing,
    types: profileTypes(begun.profile, run.all),
    ...run,
    settings: readLlmSettings(process.env),
    llm: llmUsable(process.env),
    history: [],
    keep: begun.keep,
    cost,
    mode: begun.mode,
    ...output,
    chat: isChat(begun),
    credits: undefined,
    creditsRead: false,
  };
}

/** Shows the banner and runs the question or the chat; the reader is always closed. */
async function runReady(agent: Agent, begun: Begun): Promise<number> {
  try {
    agent.styled?.view.banner();
    return await runBegun(agent, begun);
  } finally {
    agent.reader.close();
  }
}

/** Subscribes to the interrupts, loads the catalog, then runs the agent; exit 2 for a stop during the load. */
async function runChecked(checked: Checked, input: Readable, options: RunOptions): Promise<number> {
  let agent: Agent | undefined;
  const unsubscribe = listenTo(options.interrupts, checked.routing, () => agent);
  try {
    const terminal = options.terminal !== undefined;
    const context = { io: checked.io, tools: checked.tools, stop: checked.stop, terminal };
    const run = await loadedCatalog(options.loadCatalog, context);
    // A stop during the load ends the run as a stop before the plan does: no plan, no request.
    if (run === undefined) return 2;
    agent = agentOf(checked, run, input, options);
    return await runReady(agent, checked.begun);
  } finally {
    unsubscribe();
  }
}

/**
 * Checks the arguments and the configuration before any request, then answers the question or
 * opens a chat without one, and resolves to the exit code.
 */
export async function runAgent(
  argv: readonly string[],
  rawIo: AgentIo,
  input: Readable,
  options: RunOptions,
): Promise<number> {
  const io = printableIo(rawIo);
  const begun = begin(argv, io, { terminal: options.terminal !== undefined });
  if (typeof begun === "number") return begun;
  const budget = sharedBudget(process.env.CRIPTON_SESSION_BUDGET);
  if (!budget.ok) return refused(io, budget.message);
  const calls: ApiCall[] = [];
  const tools = checkedTools(io, calls, budget.budget);
  if (tools === undefined) return 1;
  const routing = routingOf();
  const stop = stopOf(options.stop, routing.own.signal);
  const checked: Checked = {
    io,
    rawOut: rawIo.out,
    begun,
    budget: budget.budget,
    calls,
    tools,
    routing,
    stop,
  };
  return runChecked(checked, input, options);
}

/**
 * The entry's `SIGINT` as interrupts (D2). Its listener is registered once with `process.on`, never
 * `once`, and stays for the whole run: a second Ctrl+C is routed as the first, so a signed request
 * always completes and is never sent again.
 */
function sigintInterrupts(): Interrupts {
  const listeners = new Set<() => void>();
  process.on("SIGINT", () => {
    for (const listener of [...listeners]) listener();
  });
  return {
    subscribe: (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}

if (import.meta.main) {
  const { isTTY: stdinIsTTY } = process.stdin;
  const { isTTY: stdoutIsTTY } = process.stdout;
  process.exitCode = await runAgent(
    process.argv.slice(2),
    { out: console.log, err: console.error },
    process.stdin,
    {
      interactive: isInteractive(stdinIsTTY, stdoutIsTTY),
      ...(stdoutIsTTY === true ? { terminal: process.stdout } : {}),
      interrupts: sigintInterrupts(),
      loadCatalog: servedCatalogLoader(),
    },
  );
}
