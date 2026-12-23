import { describe, expect, it, vi } from "vite-plus/test";
import { Wallet } from "xrpl";
import { bundledCatalog } from "../src/catalog/load.ts";
import { profileTypes } from "../src/catalog/profiles.ts";
import { SOLANA_TYPES } from "../src/catalog/solana.ts";
import type { InputSpec, ProfileId, QuestionInputs, QuestionType } from "../src/catalog/types.ts";
import { XRPL_TYPES } from "../src/catalog/xrpl.ts";
import type { ChosenBy } from "../src/engine/plan.ts";
import type { Language } from "../src/dialogue/language.ts";
import { step } from "../src/dialogue/machine.ts";
import type {
  DialogueContext,
  DialogueEffect,
  DialogueEvent,
  DialogueState,
  Resolution,
  TurnFacts,
} from "../src/dialogue/machine.ts";
import { messagesFor } from "../src/dialogue/messages.ts";
import type { MessageKey } from "../src/dialogue/messages.ts";
import { suggestionsOf } from "../src/dialogue/suggestions.ts";
import { topicLines } from "../src/dialogue/topics.ts";
import { unreadInputs } from "../src/resolve/unused.ts";
import { NETWORKS } from "../src/networks/index.ts";
import { assignInputs, checkedInput, findValues, withIssuer } from "../src/resolve/inputs.ts";
import { NO_CANDIDATE } from "../src/resolve/options.ts";
import { promptRefusal } from "../src/resolve/question-check.ts";
import { xrplSeed } from "./helpers/secrets.ts";

// The machine runs with a context built from the real functions (D1, Test Double Boundary): no fake
// inside. The two context members that the rows must call are wrapped in spies around the real code.

const ALL_TYPES: readonly QuestionType[] = [...XRPL_TYPES, ...SOLANA_TYPES];
const ESC = "\u001b";
const COMMANDS = "/help, /topics, /cancel, /back, /exit";
const ADDRESS = "rHb9CJAWyB4rj91VRWn96DkukG4bwdtyTh";
const OTHER_ADDRESS = Wallet.generate().classicAddress;
const GENERAL_SUGGESTED = ["xrpl.fee", "xrpl.orderbook", "xrpl.account_summary"];

function typeOf(id: string): QuestionType {
  const type = ALL_TYPES.find((candidate) => candidate.id === id);
  if (type === undefined) throw new Error(`No type ${id}`);
  return type;
}

function inputOf(typeId: string, name: string): InputSpec {
  const input = typeOf(typeId).inputs.find((candidate) => candidate.name === name);
  if (input === undefined) throw new Error(`No input ${name} in ${typeId}`);
  return input;
}

interface Setup {
  readonly chat?: boolean;
  readonly interactive?: boolean;
  readonly styled?: boolean;
  readonly localized?: boolean;
  readonly language?: Language;
  readonly profile?: ProfileId;
}

/** The real context of a run, with spies around `inputsFor` and `withValue`. */
function harness(setup: Setup = {}) {
  const interactive = setup.interactive ?? true;
  const types = profileTypes(setup.profile ?? "general", ALL_TYPES);
  const messages = messagesFor(setup.language ?? "en");
  const topics = bundledCatalog().topics;
  const inputsFor = vi.fn<DialogueContext["inputsFor"]>((typeId, question) =>
    assignInputs(typeOf(typeId), findValues(question, NETWORKS)),
  );
  const withValue = vi.fn<DialogueContext["withValue"]>((typeId, inputs, name, value, typed) =>
    withIssuer(typeOf(typeId), { [name]: typed }, { ...inputs, [name]: value }, NETWORKS),
  );
  const context: DialogueContext = {
    unreadFor: (typeId, question, inputs) =>
      unreadInputs(typeOf(typeId), question, inputs, NETWORKS),
    chat: setup.chat ?? true,
    styled: setup.styled ?? false,
    interactive,
    localized: setup.localized ?? interactive,
    types,
    typeOf: (id) => ALL_TYPES.find((candidate) => candidate.id === id),
    noCandidate: NO_CANDIDATE,
    missingInputsLine: (typeId, names) => `Missing inputs for ${typeId}: ${names.join(", ")}.`,
    messages,
    messagesOf: messagesFor,
    check: (input, value) => checkedInput(input, value, NETWORKS),
    refusal: (name, value) => promptRefusal(name, value, NETWORKS, undefined),
    suggestions: (language) => suggestionsOf(types, topics, language),
    topicLines: () => topicLines(types, topics, messages, false),
    inputsFor,
    withValue,
  };
  return { context, inputsFor, withValue };
}

const contextOf = (setup: Setup = {}): DialogueContext => harness(setup).context;

// Contexts by run kind.
const CHAT = (): DialogueContext => contextOf();
const COMMAND_LINE = (): DialogueContext => contextOf({ chat: false });
const PIPED_CHAT = (): DialogueContext => contextOf({ interactive: false, localized: false });
const PIPED_COMMAND_LINE = (): DialogueContext =>
  contextOf({ chat: false, interactive: false, localized: false });

// Events.
const line = (text: string): DialogueEvent => ({ kind: "line", text });
const INTERRUPT: DialogueEvent = { kind: "interrupt" };
const END: DialogueEvent = { kind: "end" };
const MODEL_ASKED: DialogueEvent = { kind: "modelAsked" };
const menu = (picked: string): DialogueEvent => ({ kind: "menu", picked });
const resolved = (outcome: Resolution): DialogueEvent => ({ kind: "resolved", outcome });
const finished = (code: number): DialogueEvent => ({ kind: "finished", code });
const one = (typeId: string, chosenBy: ChosenBy, inputs: QuestionInputs = {}): Resolution => ({
  kind: "one",
  typeId,
  chosenBy,
  inputs,
});

// States.
const IDLE: DialogueState = { kind: "idle" };
const running = (question: string): DialogueState => ({ kind: "busy", phase: "running", question });
const resolvingState = (question: string, modelAsked = false): DialogueState => ({
  kind: "busy",
  phase: "resolving",
  question,
  modelAsked,
});
const RUNNING = running("a question");
const ended = (code: number): DialogueState => ({ kind: "ended", code });

// Effects.
const say = (...lines: readonly string[]): DialogueEffect => ({ kind: "say", lines });
const ask = (prompt: string): DialogueEffect => ({ kind: "ask", prompt });
const endTurn = (code: number, record: TurnFacts = {}): DialogueEffect => ({
  kind: "endTurn",
  code,
  record,
});
const runOf = (
  question: string,
  typeId: string,
  chosenBy: ChosenBy,
  inputs: QuestionInputs,
): DialogueEffect => ({ kind: "run", question, typeId, chosenBy, inputs });
const STOP: DialogueEffect = { kind: "stop" };
const ABORT_MODEL: DialogueEffect = { kind: "abortModel" };

// Texts.
const text = (key: MessageKey, language: Language = "en", params: Record<string, string> = {}) =>
  messagesFor(language).text(key, params);
const OPTION_PROMPT = text("optionPrompt");
const optionFormat = (count: number, language: Language = "en"): string =>
  text("optionFormat", language, { count: String(count) });
const CANCELLED = text("cancelled");

function promptOf(typeId: string, name: string, language: Language = "en"): string {
  const input = inputOf(typeId, name);
  const key = input.required ? "requiredPrompt" : "optionalPrompt";
  return text(key, language, { description: input.descriptions[language] });
}

const formatOf = (typeId: string, name: string, language: Language = "en"): string =>
  messagesFor(language).formatLine(inputOf(typeId, name).kind);

const firstExamples = (ids: readonly string[], language: Language): readonly string[] =>
  ids.map((id) => typeOf(id).examples[language][0] ?? "");

/** The three suggestions of the general profile, indented 2 spaces (D-OP6). */
const suggestionRows = (language: Language = "en"): readonly string[] =>
  firstExamples(GENERAL_SUGGESTED, language).map((suggestion) => `  ${suggestion}`);

/** The guidance tail: the suggestions, then the chat or the command-line line (D1). */
const guidanceTail = (chat: boolean, language: Language = "en"): readonly string[] => [
  ...suggestionRows(language),
  text(chat ? "noCandidateChat" : "noCandidateCommandLine", language),
];

const HELP_ROWS = [
  ["/help", "helpHelp"],
  ["/topics", "helpTopics"],
  ["/cancel", "helpCancel"],
  ["/back", "helpBack"],
  ["/exit", "helpExit"],
] as const;

function helpLines(language: Language): readonly string[] {
  const width = Math.max(...HELP_ROWS.map(([name]) => name.length));
  return [
    text("helpIntro", language),
    ...HELP_ROWS.map(([name, key]) => `  ${name.padEnd(width)}  ${text(key, language)}`),
  ];
}

function greetingLines(language: Language, networks: string): readonly string[] {
  return [
    text("greeting", language, { networks }),
    ...suggestionRows(language),
    text("commands", language, { commands: COMMANDS }),
  ];
}

const generalTopicLines = (language: Language = "en"): readonly string[] =>
  topicLines(
    profileTypes("general", ALL_TYPES),
    bundledCatalog().topics,
    messagesFor(language),
    false,
  );

/** The events in order from a state; the last step's state and effects. */
function stepAll(
  state: DialogueState,
  events: readonly DialogueEvent[],
  context: DialogueContext,
): { readonly state: DialogueState; readonly effects: readonly DialogueEffect[] } {
  let result: { readonly state: DialogueState; readonly effects: readonly DialogueEffect[] } = {
    state,
    effects: [],
  };
  for (const event of events) result = step(result.state, event, context);
  return result;
}

/** The state after a chat or command-line question is read: busy resolving. */
const resolving = (question: string, context: DialogueContext): DialogueState =>
  step(IDLE, line(question), context).state;

const resolvedFrom = (question: string, outcome: Resolution, context: DialogueContext) =>
  step(resolving(question, context), resolved(outcome), context);

const QUESTION = "fee or summary";
const OPTIONS = ["xrpl.fee", "xrpl.account_summary"];

const choosingOf = (context: DialogueContext): DialogueState =>
  resolvedFrom(QUESTION, { kind: "options", typeIds: OPTIONS }, context).state;

const collectingOf = (
  context: DialogueContext,
  typeId = "xrpl.account_summary",
  inputs: QuestionInputs = {},
  question = "summary of an account",
): DialogueState => resolvedFrom(question, one(typeId, "rules", inputs), context).state;

/** The effects never hold the value: every run of 8 characters of it is absent. */
function expectNoEcho(effects: readonly DialogueEffect[], value: string): void {
  const printed = JSON.stringify(effects);
  for (let start = 0; start + 8 <= value.length; start += 1) {
    expect(printed).not.toContain(value.slice(start, start + 8));
  }
}

describe("idle | blank line or escape", () => {
  it.each(["", "   ", ESC, ` ${ESC} `])("%j in a chat: idle, no effects", (value) => {
    expect(step(IDLE, line(value), CHAT())).toEqual({ state: IDLE, effects: [] });
  });

  it.each(["", "   ", ESC, ` ${ESC} `])(
    "[5.2b] %j on the command line: ended(2) and endTurn(2, {}) (D-OP7 B)",
    (value) => {
      const expected = { state: ended(2), effects: [endTurn(2, {})] };

      expect(step(IDLE, line(value), COMMAND_LINE())).toEqual(expected);
      expect(step(IDLE, line(value), PIPED_COMMAND_LINE())).toEqual(expected);
      expect(step(IDLE, line(value), contextOf({ chat: false, styled: true }))).toEqual(expected);
    },
  );

  it.each(["", "   ", ESC, ` ${ESC} `])(
    "[5.2b] %j in a chat gives no effect, piped or styled (D-OP7 B: the chat is unchanged)",
    (value) => {
      expect(step(IDLE, line(value), PIPED_CHAT())).toEqual({ state: IDLE, effects: [] });
      expect(step(IDLE, line(value), contextOf({ styled: true }))).toEqual({
        state: IDLE,
        effects: [],
      });
    },
  );

  it("keeps the previous options of a piped chat", () => {
    const previous: DialogueState = {
      kind: "idle",
      previous: { question: QUESTION, options: OPTIONS },
    };

    expect(step(previous, line(""), PIPED_CHAT())).toEqual({ state: previous, effects: [] });
  });
});

describe("idle | command", () => {
  it.each([
    ["/help", helpLines("en")],
    ["/topics", generalTopicLines()],
    ["/cancel", [text("nothingToCancel")]],
    ["/back", [text("nothingToGoBack")]],
  ] as const)("%s in a chat: idle, one say", (command, lines) => {
    expect(step(IDLE, line(command), CHAT())).toEqual({ state: IDLE, effects: [say(...lines)] });
    expect(step(IDLE, line(command), PIPED_CHAT())).toEqual({
      state: IDLE,
      effects: [say(...lines)],
    });
  });

  it.each([
    ["/help", helpLines("en")],
    ["/topics", generalTopicLines()],
    ["/cancel", [text("nothingToCancel")]],
    ["/back", [text("nothingToGoBack")]],
  ] as const)("%s on the command line: ended(0), the same say", (command, lines) => {
    expect(step(IDLE, line(command), COMMAND_LINE())).toEqual({
      state: ended(0),
      effects: [say(...lines)],
    });
  });

  it("/exit ends with 0 and no effects, in a chat and on the command line", () => {
    expect(step(IDLE, line("/exit"), CHAT())).toEqual({ state: ended(0), effects: [] });
    expect(step(IDLE, line(" /EXIT "), PIPED_CHAT())).toEqual({ state: ended(0), effects: [] });
    expect(step(IDLE, line("/exit"), COMMAND_LINE())).toEqual({ state: ended(0), effects: [] });
  });

  it("help in Spanish: the English names with the Spanish descriptions", () => {
    const context = contextOf({ language: "es" });

    expect(step(IDLE, line("/help"), context)).toEqual({
      state: IDLE,
      effects: [say(...helpLines("es"))],
    });
    expect(helpLines("es")[1]).toBe(`  /help    ${text("helpHelp", "es")}`);
  });

  it("topics in Spanish: the listing in Spanish, with no routes", () => {
    const context = contextOf({ language: "es" });

    expect(step(IDLE, line("/topics"), context)).toEqual({
      state: IDLE,
      effects: [say(...generalTopicLines("es"))],
    });
    expect(generalTopicLines("es").join("\n")).not.toContain("Rutas:");
  });
});

describe("idle | unknown command", () => {
  const unknown = (language: Language = "en") =>
    say(text("unknownCommand", language, { commands: COMMANDS }));

  it.each(["/ayuda", "/temas", "/salir", "/cancelar", "/atras", "/fee now", "/"])(
    "%s in a chat: idle, the unknown-command line",
    (value) => {
      expect(step(IDLE, line(value), CHAT())).toEqual({ state: IDLE, effects: [unknown()] });
    },
  );

  it("in a Spanish chat: the Spanish line with the English names", () => {
    expect(step(IDLE, line("/ayuda"), contextOf({ language: "es" }))).toEqual({
      state: IDLE,
      effects: [unknown("es")],
    });
    expect(text("unknownCommand", "es", { commands: COMMANDS })).toBe(
      "Comando desconocido. Comandos: /help, /topics, /cancel, /back, /exit.",
    );
  });

  it("on the command line: ended(2)", () => {
    expect(step(IDLE, line("/fee now"), COMMAND_LINE())).toEqual({
      state: ended(2),
      effects: [unknown()],
    });
  });

  it("/bac with a Kelvin sign is an unknown command, never /back", () => {
    expect(step(IDLE, line("/bac\u212A"), CHAT())).toEqual({ state: IDLE, effects: [unknown()] });
  });

  it("never holds the typed text, even a seed", () => {
    const seed = xrplSeed("ed25519");
    const result = step(IDLE, line(`/${seed}`), PIPED_CHAT());

    expect(result).toEqual({ state: IDLE, effects: [unknown()] });
    expectNoEcho(result.effects, seed);
  });
});

describe("idle | greeting", () => {
  it("off a terminal (localized false): the English reply, even to a Spanish greeting", () => {
    const result = step(IDLE, line("hola"), PIPED_CHAT());

    expect(result).toEqual({
      state: IDLE,
      effects: [
        say(...greetingLines("en", "XRPL and Solana")),
        endTurn(0, { suggestions: firstExamples(GENERAL_SUGGESTED, "en") }),
      ],
    });
  });

  it("on a terminal (localized true): a Spanish greeting gets the Spanish reply in an English chat", () => {
    expect(step(IDLE, line("¡Hola!"), CHAT())).toEqual({
      state: IDLE,
      effects: [
        say(...greetingLines("es", "XRPL y Solana")),
        endTurn(0, { suggestions: firstExamples(GENERAL_SUGGESTED, "en") }),
      ],
    });
  });

  it("on a terminal: an English greeting gets the English reply in a Spanish chat", () => {
    const result = step(IDLE, line("HEY."), contextOf({ language: "es" }));

    expect(result).toEqual({
      state: IDLE,
      effects: [
        say(...greetingLines("en", "XRPL and Solana")),
        endTurn(0, { suggestions: firstExamples(GENERAL_SUGGESTED, "en") }),
      ],
    });
  });

  it("names only the profile's network when it has one", () => {
    const result = step(IDLE, line("hello"), contextOf({ profile: "market" }));
    const first = result.effects[0];

    expect(first?.kind === "say" ? first.lines[0] : undefined).toBe(
      text("greeting", "en", { networks: "XRPL" }),
    );
  });

  it("on the command line: ended(0) with the same effects", () => {
    const result = step(IDLE, line("hello"), PIPED_COMMAND_LINE());

    expect(result).toEqual({
      state: ended(0),
      effects: [
        say(...greetingLines("en", "XRPL and Solana")),
        endTurn(0, { suggestions: firstExamples(GENERAL_SUGGESTED, "en") }),
      ],
    });
  });

  it("hello there is a question, not a greeting", () => {
    const result = step(IDLE, line("hello there"), PIPED_COMMAND_LINE());

    expect(result.state).toEqual(resolvingState("hello there"));
    expect(result.effects).toEqual([{ kind: "resolve", question: "hello there" }]);
  });
});

describe("idle(previous) | a number of the previous options, non-interactive", () => {
  const previous: DialogueState = {
    kind: "idle",
    previous: { question: QUESTION, options: OPTIONS },
  };

  it("runs the chosen type with the previous question, chosen by you, never choosing", () => {
    const { context, inputsFor } = harness({ interactive: false, localized: false });

    expect(step(previous, line("1"), context)).toEqual({
      state: running(QUESTION),
      effects: [runOf(QUESTION, "xrpl.fee", "you", {})],
    });
    expect(inputsFor.mock.calls).toEqual([["xrpl.fee", QUESTION]]);
  });

  it("a required input missing: the missing-inputs line and the record with missing", () => {
    const { context, inputsFor } = harness({ interactive: false, localized: false });

    expect(step(previous, line("2"), context)).toEqual({
      state: IDLE,
      effects: [
        say("Missing inputs for xrpl.account_summary: address."),
        endTurn(2, {
          typeId: "xrpl.account_summary",
          chosenBy: "you",
          inputs: {},
          missing: ["address"],
        }),
      ],
    });
    expect(inputsFor.mock.calls).toEqual([["xrpl.account_summary", QUESTION]]);
  });

  it("a number that is no option is a question", () => {
    const result = step(previous, line("3"), PIPED_CHAT());

    expect(result.state).toEqual(resolvingState("3"));
    expect(result.effects).toEqual([{ kind: "resolve", question: "3" }]);
  });
});

describe("idle | ESC followed by text", () => {
  it("is a question with the raw text, never an escape or a blank", () => {
    const raw = ` ${ESC}hola`;

    expect(step(IDLE, line(raw), CHAT())).toEqual({
      state: resolvingState(raw),
      effects: [{ kind: "resolve", question: raw }],
    });
  });
});

describe("idle(previous) | other lines, non-interactive", () => {
  const previous: DialogueState = {
    kind: "idle",
    previous: { question: QUESTION, options: OPTIONS },
  };

  it("/help keeps previous and prints the help lines", () => {
    expect(step(previous, line("/help"), PIPED_CHAT())).toEqual({
      state: previous,
      effects: [say(...helpLines("en"))],
    });
  });

  it("an ESC line keeps previous with no effects", () => {
    expect(step(previous, line(ESC), PIPED_CHAT())).toEqual({ state: previous, effects: [] });
  });

  it("a greeting drops previous", () => {
    const result = step(previous, line("hello"), PIPED_CHAT());

    expect(result.state).toEqual(IDLE);
    expect(result.effects).toEqual([
      say(...greetingLines("en", "XRPL and Solana")),
      endTurn(0, { suggestions: firstExamples(GENERAL_SUGGESTED, "en") }),
    ]);
  });

  it("a number with spaces around is trimmed: ' 1 ' runs xrpl.fee chosen by you", () => {
    expect(step(previous, line(" 1 "), PIPED_CHAT())).toEqual({
      state: running(QUESTION),
      effects: [runOf(QUESTION, "xrpl.fee", "you", {})],
    });
  });
});

describe("Unknown type id: the no-candidate turn", () => {
  const PIPED_EFFECTS = (): readonly DialogueEffect[] => [
    say(NO_CANDIDATE),
    endTurn(2, { error: NO_CANDIDATE, suggestions: firstExamples(GENERAL_SUGGESTED, "en") }),
  ];
  const INTERACTIVE_EFFECTS = (): readonly DialogueEffect[] => [
    say(text("noCandidate"), ...guidanceTail(true)),
    endTurn(2, { error: NO_CANDIDATE, suggestions: firstExamples(GENERAL_SUGGESTED, "en") }),
  ];

  it("resolved to an unknown id without an interactive terminal: NO_CANDIDATE and the record", () => {
    expect(resolvedFrom("q", one("xrpl.nope", "rules"), PIPED_CHAT())).toEqual({
      state: IDLE,
      effects: PIPED_EFFECTS(),
    });
  });

  it("resolved to an unknown id in an interactive chat: the D7 block and the record", () => {
    expect(resolvedFrom("q", one("xrpl.nope", "rules"), CHAT())).toEqual({
      state: IDLE,
      effects: INTERACTIVE_EFFECTS(),
    });
  });

  it("a menu pick of an unknown id: the D7 block and the record", () => {
    const context = contextOf({ styled: true });

    expect(step(choosingOf(context), menu("xrpl.nope"), context)).toEqual({
      state: IDLE,
      effects: INTERACTIVE_EFFECTS(),
    });
  });

  it("a previous number holding an unknown id: NO_CANDIDATE and the record", () => {
    const previous: DialogueState = {
      kind: "idle",
      previous: { question: QUESTION, options: ["xrpl.nope"] },
    };

    expect(step(previous, line("1"), PIPED_CHAT())).toEqual({
      state: IDLE,
      effects: PIPED_EFFECTS(),
    });
  });
});

describe("idle | other line", () => {
  it.each([
    ["a chat", CHAT],
    ["the command line", COMMAND_LINE],
    ["a piped chat", PIPED_CHAT],
  ] as const)("in %s: busy(resolving, false) and resolve with the raw line", (_, make) => {
    const raw = "  What is the XRPL fee?  ";
    const result = step(IDLE, line(raw), make());

    expect(result.state).toEqual(resolvingState(raw));
    expect(result.effects).toEqual([{ kind: "resolve", question: raw }]);
  });
});

describe("idle | end and interrupt", () => {
  it("end of input ends with 0", () => {
    expect(step(IDLE, END, CHAT())).toEqual({ state: ended(0), effects: [] });
    expect(step(IDLE, END, PIPED_CHAT())).toEqual({ state: ended(0), effects: [] });
  });

  it("Ctrl+C at the chat prompt ends with 0 (D-OP4 7)", () => {
    expect(step(IDLE, INTERRUPT, CHAT())).toEqual({ state: ended(0), effects: [] });
  });
});

describe("busy(resolving) | modelAsked and interrupt", () => {
  it("modelAsked turns modelAsked true, with no effects", () => {
    const context = CHAT();
    const state = resolving("a question", context);
    const result = step(state, MODEL_ASKED, context);

    expect(state).toEqual(resolvingState("a question"));
    expect(result).toEqual({ state: resolvingState("a question", true), effects: [] });
  });

  it("interrupt with the LLM request sent, in an interactive chat: abortModel, state unchanged", () => {
    const context = CHAT();
    const asked = step(resolving("a question", context), MODEL_ASKED, context).state;

    expect(step(asked, INTERRUPT, context)).toEqual({ state: asked, effects: [ABORT_MODEL] });
  });

  it.each([
    ["before the LLM request, in an interactive chat", CHAT, false],
    ["with the LLM request sent, in a piped chat", PIPED_CHAT, true],
    [
      "with the LLM request sent, chat over piped input to a terminal",
      () => contextOf({ interactive: false }),
      true,
    ],
    ["with the LLM request sent, on the command line", COMMAND_LINE, true],
    ["before the LLM request, on the command line", COMMAND_LINE, false],
    ["before the LLM request, in a piped chat", PIPED_CHAT, false],
  ] as const)("interrupt %s: stop, state unchanged", (_, make, modelAsked) => {
    const context = make();
    const start = resolving("a question", context);
    const state = modelAsked ? step(start, MODEL_ASKED, context).state : start;

    expect(state).toEqual(resolvingState("a question", modelAsked));
    expect(step(state, INTERRUPT, context)).toEqual({ state, effects: [STOP] });
  });
});

describe("busy(resolving) | resolved", () => {
  it("cancelled (the aborted LLM request): Cancelled. and endTurn(2) with an empty record", () => {
    expect(resolvedFrom("q", { kind: "cancelled" }, CHAT())).toEqual({
      state: IDLE,
      effects: [say(CANCELLED), endTurn(2, {})],
    });
  });

  it("cancelled in a Spanish chat: the Spanish line", () => {
    expect(resolvedFrom("q", { kind: "cancelled" }, contextOf({ language: "es" }))).toEqual({
      state: IDLE,
      effects: [say("Cancelado."), endTurn(2, {})],
    });
  });

  it("one type, nothing to ask: busy(running) and run", () => {
    expect(resolvedFrom("fee?", one("xrpl.fee", "rules"), CHAT())).toEqual({
      state: running("fee?"),
      effects: [runOf("fee?", "xrpl.fee", "rules", {})],
    });
    expect(resolvedFrom("fee?", one("xrpl.fee", "model"), PIPED_COMMAND_LINE())).toEqual({
      state: running("fee?"),
      effects: [runOf("fee?", "xrpl.fee", "model", {})],
    });
  });

  it("one type without a terminal: optional inputs are never asked", () => {
    const inputs = { address: ADDRESS };

    expect(resolvedFrom("lines", one("xrpl.account_lines", "rules", inputs), PIPED_CHAT())).toEqual(
      {
        state: running("lines"),
        effects: [runOf("lines", "xrpl.account_lines", "rules", inputs)],
      },
    );
  });

  it("one type, interactive, a required input missing: collecting(0, 0) and ask", () => {
    for (const make of [CHAT, COMMAND_LINE]) {
      expect(resolvedFrom("summary", one("xrpl.account_summary", "model"), make())).toEqual({
        state: {
          kind: "collecting",
          question: "summary",
          typeId: "xrpl.account_summary",
          chosenBy: "model",
          inputs: {},
          steps: [{ input: inputOf("xrpl.account_summary", "address"), optional: false }],
          index: 0,
          attempt: 0,
          asked: [],
        },
        effects: [ask(promptOf("xrpl.account_summary", "address"))],
      });
    }
  });

  it("one type, interactive: the optional inputs the question did not give, in the type's order", () => {
    const inputs = { address: ADDRESS, limit: "5" };
    const result = resolvedFrom("lines", one("xrpl.account_lines", "rules", inputs), CHAT());

    expect(result.state).toEqual({
      kind: "collecting",
      question: "lines",
      typeId: "xrpl.account_lines",
      chosenBy: "rules",
      inputs,
      steps: [
        { input: inputOf("xrpl.account_lines", "peer"), optional: true },
        { input: inputOf("xrpl.account_lines", "marker"), optional: true },
      ],
      index: 0,
      attempt: 0,
      asked: [],
    });
    expect(result.effects).toEqual([ask(promptOf("xrpl.account_lines", "peer"))]);
    expect(promptOf("xrpl.account_lines", "peer")).toMatch(/ \(optional, Enter to skip\):$/);
  });

  it("the prompt is in the output language", () => {
    const result = resolvedFrom(
      "x",
      one("xrpl.account_summary", "rules"),
      contextOf({ language: "es" }),
    );

    expect(result.effects).toEqual([ask("La dirección de la cuenta XRPL:")]);
  });

  it("typeOf finds a type outside the active profile", () => {
    const context = contextOf({ profile: "operations" });
    const result = resolvedFrom("summary", one("xrpl.account_summary", "--type"), context);

    expect(context.types.map(({ id }) => id)).not.toContain("xrpl.account_summary");
    expect(result.effects).toEqual([ask(promptOf("xrpl.account_summary", "address"))]);
  });

  it("one type, non-interactive, a required input missing: the line and the record with missing", () => {
    const inputs = { source: ADDRESS };
    const effects = [
      say("Missing inputs for xrpl.prepare_payment: destination, asset, amount."),
      endTurn(2, {
        typeId: "xrpl.prepare_payment",
        chosenBy: "rules",
        inputs,
        missing: ["destination", "asset", "amount"],
      }),
    ];

    expect(resolvedFrom("pay", one("xrpl.prepare_payment", "rules", inputs), PIPED_CHAT())).toEqual(
      {
        state: IDLE,
        effects,
      },
    );
    expect(
      resolvedFrom("pay", one("xrpl.prepare_payment", "rules", inputs), PIPED_COMMAND_LINE()),
    ).toEqual({ state: ended(2), effects });
  });

  it("options, interactive and plain: choosing(0), menu, then the option prompt", () => {
    expect(resolvedFrom(QUESTION, { kind: "options", typeIds: OPTIONS }, CHAT())).toEqual({
      state: { kind: "choosing", question: QUESTION, typeIds: OPTIONS, attempt: 0 },
      effects: [{ kind: "menu", typeIds: OPTIONS }, ask(OPTION_PROMPT)],
    });
  });

  it("options, interactive and styled: choosing(0) and the menu alone", () => {
    expect(
      resolvedFrom(QUESTION, { kind: "options", typeIds: OPTIONS }, contextOf({ styled: true })),
    ).toEqual({
      state: { kind: "choosing", question: QUESTION, typeIds: OPTIONS, attempt: 0 },
      effects: [{ kind: "menu", typeIds: OPTIONS }],
    });
  });

  it("options, non-interactive: idle(previous), the option lines with the hint, the record with optionIds", () => {
    const effects = [
      { kind: "optionLines", typeIds: OPTIONS, hint: true },
      endTurn(2, { optionIds: OPTIONS }),
    ];

    expect(resolvedFrom(QUESTION, { kind: "options", typeIds: OPTIONS }, PIPED_CHAT())).toEqual({
      state: { kind: "idle", previous: { question: QUESTION, options: OPTIONS } },
      effects,
    });
    expect(
      resolvedFrom(QUESTION, { kind: "options", typeIds: OPTIONS }, PIPED_COMMAND_LINE()),
    ).toEqual({ state: ended(2), effects });
  });

  it("no candidate, interactive chat: the block, one row per line, and the record", () => {
    expect(resolvedFrom("??", { kind: "none" }, CHAT())).toEqual({
      state: IDLE,
      effects: [
        say(text("noCandidate"), ...guidanceTail(true)),
        endTurn(2, { error: NO_CANDIDATE, suggestions: firstExamples(GENERAL_SUGGESTED, "en") }),
      ],
    });
  });

  it("no candidate in a Spanish terminal: the block in Spanish, the record's suggestions in English", () => {
    expect(resolvedFrom("??", { kind: "none" }, contextOf({ language: "es" }))).toEqual({
      state: IDLE,
      effects: [
        say(text("noCandidate", "es"), ...guidanceTail(true, "es")),
        endTurn(2, { error: NO_CANDIDATE, suggestions: firstExamples(GENERAL_SUGGESTED, "en") }),
      ],
    });
  });

  it("no candidate on the command line in a terminal: the command-line guidance, ended(2)", () => {
    expect(resolvedFrom("??", { kind: "none" }, COMMAND_LINE())).toEqual({
      state: ended(2),
      effects: [
        say(text("noCandidate"), ...guidanceTail(false)),
        endTurn(2, { error: NO_CANDIDATE, suggestions: firstExamples(GENERAL_SUGGESTED, "en") }),
      ],
    });
  });

  it("no candidate without an interactive terminal: NO_CANDIDATE unchanged, English suggestions in the record", () => {
    const effects = [
      say(NO_CANDIDATE),
      endTurn(2, { error: NO_CANDIDATE, suggestions: firstExamples(GENERAL_SUGGESTED, "en") }),
    ];

    expect(resolvedFrom("??", { kind: "none" }, PIPED_CHAT())).toEqual({ state: IDLE, effects });
    expect(resolvedFrom("??", { kind: "none" }, PIPED_COMMAND_LINE())).toEqual({
      state: ended(2),
      effects,
    });
  });

  it("ended(code): idle in a chat, ended(code) on the command line, no effects", () => {
    expect(resolvedFrom("q", { kind: "ended", code: 1 }, CHAT())).toEqual({
      state: IDLE,
      effects: [],
    });
    expect(resolvedFrom("q", { kind: "ended", code: 1 }, COMMAND_LINE())).toEqual({
      state: ended(1),
      effects: [],
    });
    expect(resolvedFrom("q", { kind: "ended", code: 0 }, PIPED_COMMAND_LINE())).toEqual({
      state: ended(0),
      effects: [],
    });
  });
});

describe("Forced run (--type)", () => {
  // A forced run with no question on the command line: the question is empty (D1).
  const FORCED = resolvingState("");
  const given = { asset: "USD", amount: "1000", payTo: ADDRESS, payer: OTHER_ADDRESS };

  it("starts in busy(resolving, false) and offers its optional inputs in a terminal", () => {
    const context = contextOf({ chat: false });
    const result = step(FORCED, resolved(one("xrpl.x402_preflight", "--type", given)), context);

    expect(result.state).toEqual({
      kind: "collecting",
      question: "",
      typeId: "xrpl.x402_preflight",
      chosenBy: "--type",
      inputs: given,
      steps: [
        { input: inputOf("xrpl.x402_preflight", "issuer"), optional: true },
        { input: inputOf("xrpl.x402_preflight", "destinationTag"), optional: true },
      ],
      index: 0,
      attempt: 0,
      asked: [],
    });
    expect(result.effects).toEqual([ask(promptOf("xrpl.x402_preflight", "issuer"))]);
  });

  it("an issuer typed and Enter at destinationTag: run with --type and the issuer only", () => {
    const context = contextOf({ chat: false });
    const start = step(FORCED, resolved(one("xrpl.x402_preflight", "--type", given)), context);
    const afterIssuer = step(start.state, line(OTHER_ADDRESS), context);
    const result = step(afterIssuer.state, line(""), context);

    expect(afterIssuer.effects).toEqual([ask(promptOf("xrpl.x402_preflight", "destinationTag"))]);
    expect(result.state).toEqual(running(""));
    expect(result.effects).toEqual([
      runOf("", "xrpl.x402_preflight", "--type", { ...given, issuer: OTHER_ADDRESS }),
    ]);
    expect(start.state).toMatchObject({ question: "" });
  });

  it("without a terminal it runs with no prompt", () => {
    const result = step(
      FORCED,
      resolved(one("xrpl.x402_preflight", "--type", given)),
      PIPED_COMMAND_LINE(),
    );

    expect(result).toEqual({
      state: running(""),
      effects: [runOf("", "xrpl.x402_preflight", "--type", given)],
    });
  });

  it("keeps the command-line question of a forced run for run", () => {
    const state = resolvingState("check this preflight");
    const result = step(state, resolved(one("xrpl.fee", "--type")), PIPED_COMMAND_LINE());

    expect(result).toEqual({
      state: running("check this preflight"),
      effects: [runOf("check this preflight", "xrpl.fee", "--type", {})],
    });
  });
});

describe("choosing | a number or a menu pick", () => {
  it("the number of a type with nothing to ask: busy(running), run, chosen by you", () => {
    const { context, inputsFor } = harness();

    expect(step(choosingOf(context), line("1"), context)).toEqual({
      state: running(QUESTION),
      effects: [runOf(QUESTION, "xrpl.fee", "you", {})],
    });
    expect(inputsFor.mock.calls).toEqual([["xrpl.fee", QUESTION]]);
  });

  it("the number of a type that needs an input: collecting with the options kept", () => {
    const { context, inputsFor } = harness();

    expect(step(choosingOf(context), line(" 2 "), context)).toEqual({
      state: {
        kind: "collecting",
        question: QUESTION,
        typeId: "xrpl.account_summary",
        chosenBy: "you",
        inputs: {},
        steps: [{ input: inputOf("xrpl.account_summary", "address"), optional: false }],
        index: 0,
        attempt: 0,
        asked: [],
        typeIds: OPTIONS,
      },
      effects: [ask(promptOf("xrpl.account_summary", "address"))],
    });
    expect(inputsFor.mock.calls).toEqual([["xrpl.account_summary", QUESTION]]);
  });

  it("the question's values go to the chosen type through inputsFor", () => {
    const { context, inputsFor } = harness();
    const question = `summary of ${ADDRESS}`;
    const state = resolvedFrom(question, { kind: "options", typeIds: OPTIONS }, context).state;

    expect(step(state, line("2"), context)).toEqual({
      state: running(question),
      effects: [runOf(question, "xrpl.account_summary", "you", { address: ADDRESS })],
    });
    expect(inputsFor).toHaveBeenCalledWith("xrpl.account_summary", question);
  });

  it("a menu pick behaves as its number", () => {
    const { context, inputsFor } = harness({ styled: true });
    const byMenu = step(choosingOf(context), menu("xrpl.account_summary"), context);

    expect(byMenu).toEqual(step(choosingOf(context), line("2"), context));
    expect(inputsFor).toHaveBeenCalledWith("xrpl.account_summary", QUESTION);
  });
});

describe("choosing | not attempts", () => {
  it.each(["", "  ", "/help", "/HELP"])(
    "%j: the option format and the prompt, state unchanged",
    (value) => {
      const context = CHAT();
      const state = choosingOf(context);

      expect(step(state, line(value), context)).toEqual({
        state,
        effects: [say(optionFormat(2)), ask(OPTION_PROMPT)],
      });
    },
  );

  it("/topics: the listing and the prompt, state unchanged", () => {
    const context = CHAT();
    const state = choosingOf(context);

    expect(step(state, line("/topics"), context)).toEqual({
      state,
      effects: [say(...generalTopicLines()), ask(OPTION_PROMPT)],
    });
  });
});

describe("choosing | rejected values", () => {
  it.each(["5", "x", "0", "-1", "1.0", "/x", "/ayuda", "hola"])(
    "%j: attempt + 1, the option format and the prompt",
    (value) => {
      const context = CHAT();
      const state = choosingOf(context);

      expect(step(state, line(value), context)).toEqual({
        state: { kind: "choosing", question: QUESTION, typeIds: OPTIONS, attempt: 1 },
        effects: [say(optionFormat(2)), ask(OPTION_PROMPT)],
      });
    },
  );

  it("a secret-shaped value: the option's refusal line, never the value", () => {
    const context = CHAT();
    const seed = xrplSeed("secp256k1");
    const result = step(choosingOf(context), line(seed), context);

    expect(result).toEqual({
      state: { kind: "choosing", question: QUESTION, typeIds: OPTIONS, attempt: 1 },
      effects: [
        say(
          "The option holds what looks like an XRPL family seed. Never paste a secret into an input.",
        ),
        ask(OPTION_PROMPT),
      ],
    });
    expectNoEcho(result.effects, seed);
  });

  it("a value over 2,000 characters: the option's length line", () => {
    const context = CHAT();

    expect(step(choosingOf(context), line("1".repeat(2001)), context)).toEqual({
      state: { kind: "choosing", question: QUESTION, typeIds: OPTIONS, attempt: 1 },
      effects: [say("The option has more than 2,000 characters."), ask(OPTION_PROMPT)],
    });
  });

  it("5, x and 0 on the command line: the third ends with 2, attemptsUsed and the guidance tail", () => {
    const context = COMMAND_LINE();
    const second = stepAll(choosingOf(context), [line("5"), line("x")], context);

    expect(second).toEqual({
      state: { kind: "choosing", question: QUESTION, typeIds: OPTIONS, attempt: 2 },
      effects: [say(optionFormat(2)), ask(OPTION_PROMPT)],
    });
    expect(step(second.state, line("0"), context)).toEqual({
      state: ended(2),
      effects: [say(optionFormat(2), text("attemptsUsed"), ...guidanceTail(false)), endTurn(2, {})],
    });
  });

  it("the third rejection in a chat: idle, the chat guidance", () => {
    const context = CHAT();
    const seed = xrplSeed("ed25519");
    const result = stepAll(choosingOf(context), [line("5"), line("x"), line(seed)], context);

    expect(result).toEqual({
      state: IDLE,
      effects: [
        say(
          "The option holds what looks like an XRPL family seed. Never paste a secret into an input.",
          text("attemptsUsed"),
          ...guidanceTail(true),
        ),
        endTurn(2, {}),
      ],
    });
  });
});

describe("choosing | cancel, none, back, exit", () => {
  it.each([
    ["escape", line(ESC)],
    ["/cancel", line("/cancel")],
    ["interrupt", INTERRUPT],
    ["menu cancel", menu("cancel")],
    ["/back", line("/back")],
  ] as const)(
    "%s: Cancelled. and endTurn(2); idle in a chat, ended(2) on the command line",
    (_, event) => {
      const chat = CHAT();
      const commandLine = COMMAND_LINE();
      const effects = [say(CANCELLED), endTurn(2, {})];

      expect(step(choosingOf(chat), event, chat)).toEqual({ state: IDLE, effects });
      expect(step(choosingOf(commandLine), event, commandLine)).toEqual({
        state: ended(2),
        effects,
      });
    },
  );

  it("menu none: the no-candidate block with no record (D-OP4 13)", () => {
    const context = contextOf({ styled: true });

    expect(step(choosingOf(context), menu("none"), context)).toEqual({
      state: IDLE,
      effects: [say(text("noCandidate"), ...guidanceTail(true)), endTurn(2, {})],
    });
  });

  it("menu none on the command line: the command-line guidance, ended(2)", () => {
    const context = contextOf({ styled: true, chat: false });

    expect(step(choosingOf(context), menu("none"), context)).toEqual({
      state: ended(2),
      effects: [say(text("noCandidate"), ...guidanceTail(false)), endTurn(2, {})],
    });
  });

  it.each([
    ["end", END],
    ["/exit", line("/exit")],
  ] as const)(
    "%s: endTurn(2), then ended(0) in a chat and ended(2) on the command line",
    (_, event) => {
      const chat = CHAT();
      const commandLine = COMMAND_LINE();

      expect(step(choosingOf(chat), event, chat)).toEqual({
        state: ended(0),
        effects: [endTurn(2, {})],
      });
      expect(step(choosingOf(commandLine), event, commandLine)).toEqual({
        state: ended(2),
        effects: [endTurn(2, {})],
      });
    },
  );
});

describe("Option views and Ctrl+C (D-OP6 H3, H3b)", () => {
  it("Ctrl+C before the menu shows, in an interactive chat: cancelled, the chat goes on", () => {
    for (const context of [CHAT(), contextOf({ styled: true })]) {
      const options = resolvedFrom(QUESTION, { kind: "options", typeIds: OPTIONS }, context);

      expect(step(options.state, INTERRUPT, context)).toEqual({
        state: IDLE,
        effects: [say(CANCELLED), endTurn(2, {})],
      });
    }
  });

  it("Ctrl+C before the menu shows, on the command line: cancelled with 2", () => {
    for (const context of [COMMAND_LINE(), contextOf({ styled: true, chat: false })]) {
      const options = resolvedFrom(QUESTION, { kind: "options", typeIds: OPTIONS }, context);

      expect(step(options.state, INTERRUPT, context)).toEqual({
        state: ended(2),
        effects: [say(CANCELLED), endTurn(2, {})],
      });
    }
  });
});

describe("collecting | a valid value", () => {
  it("the last step: busy(running) and run, through withValue", () => {
    const { context, withValue } = harness();
    const state = collectingOf(context);

    expect(step(state, line(ADDRESS), context)).toEqual({
      state: running("summary of an account"),
      effects: [
        runOf("summary of an account", "xrpl.account_summary", "rules", { address: ADDRESS }),
      ],
    });
    expect(withValue.mock.calls).toEqual([
      ["xrpl.account_summary", {}, "address", ADDRESS, ADDRESS],
    ]);
  });

  it("is trimmed before its checks", () => {
    const { context, withValue } = harness();

    expect(step(collectingOf(context), line(`  ${ADDRESS}\t`), context).effects).toEqual([
      runOf("summary of an account", "xrpl.account_summary", "rules", { address: ADDRESS }),
    ]);
    expect(withValue).toHaveBeenCalledWith("xrpl.account_summary", {}, "address", ADDRESS, ADDRESS);
  });

  it("takes the checked value: an asset name becomes its id", () => {
    const { context, withValue } = harness();
    const state = collectingOf(context, "xrpl.token", {}, "token posture");
    const checked = checkedInput(inputOf("xrpl.token", "asset"), "rlusd", NETWORKS);
    const value = checked.ok ? checked.value : "";

    expect(value).not.toBe("rlusd");
    expect(step(state, line("rlusd"), context).effects).toEqual([
      runOf("token posture", "xrpl.token", "rules", { asset: value }),
    ]);
    expect(withValue).toHaveBeenCalledWith("xrpl.token", {}, "asset", value, "rlusd");
  });

  it("a step before others: the next step, the step pushed on asked with the inputs before it", () => {
    const context = CHAT();
    const state = collectingOf(context, "xrpl.payment_readiness", {}, "can it pay");

    expect(step(state, line(ADDRESS), context)).toEqual({
      state: {
        ...state,
        inputs: { source: ADDRESS },
        index: 1,
        attempt: 0,
        asked: [{ index: 0, before: {} }],
      },
      effects: [ask(promptOf("xrpl.payment_readiness", "destination"))],
    });
  });

  it("the attempt resets for the next input", () => {
    const context = CHAT();
    const state = collectingOf(context, "xrpl.payment_readiness", {}, "can it pay");
    const result = stepAll(state, [line("x"), line(ADDRESS)], context);

    expect(result.state).toEqual({
      ...state,
      inputs: { source: ADDRESS },
      index: 1,
      attempt: 0,
      asked: [{ index: 0, before: {} }],
    });
  });
});

describe("collecting | the asset name fills the issuer", () => {
  const given = { amount: "1000", payTo: ADDRESS, payer: OTHER_ADDRESS };
  const start = (context: DialogueContext): DialogueState =>
    collectingOf(context, "xrpl.x402_preflight", given, "x402 preflight");

  it("RLUSD at the asset prompt fills issuer, which is skipped: destinationTag is next", () => {
    const { context, withValue } = harness();
    const state = start(context);
    const checked = checkedInput(inputOf("xrpl.x402_preflight", "asset"), "RLUSD", NETWORKS);
    const asset = checked.ok ? checked.value : "";
    const filled = withIssuer(
      typeOf("xrpl.x402_preflight"),
      { asset: "RLUSD" },
      { ...given, asset },
      NETWORKS,
    );

    expect(filled["issuer"]).toMatch(/^r/);
    expect(step(state, line("RLUSD"), context)).toEqual({
      state: {
        ...state,
        inputs: filled,
        index: 2,
        attempt: 0,
        asked: [{ index: 0, before: given }],
      },
      effects: [ask(promptOf("xrpl.x402_preflight", "destinationTag"))],
    });
    expect(withValue.mock.calls).toEqual([["xrpl.x402_preflight", given, "asset", asset, "RLUSD"]]);
  });

  it("/back after it returns to the asset step, never to issuer, and drops the derived issuer", () => {
    const context = CHAT();
    const state = start(context);
    const result = stepAll(state, [line("RLUSD"), line("/back")], context);

    expect(result).toEqual({
      state,
      effects: [ask(promptOf("xrpl.x402_preflight", "asset"))],
    });
  });

  it("Enter at destinationTag runs with the asset and the derived issuer", () => {
    const context = CHAT();
    const result = stepAll(start(context), [line("RLUSD"), line("")], context);

    const checked = checkedInput(inputOf("xrpl.x402_preflight", "asset"), "RLUSD", NETWORKS);
    const asset = checked.ok ? checked.value : "";
    const filled = withIssuer(
      typeOf("xrpl.x402_preflight"),
      { asset: "RLUSD" },
      { ...given, asset },
      NETWORKS,
    );

    expect(Object.keys(filled).toSorted()).toEqual(["amount", "asset", "issuer", "payTo", "payer"]);
    expect(result).toEqual({
      state: running("x402 preflight"),
      effects: [runOf("x402 preflight", "xrpl.x402_preflight", "rules", filled)],
    });
  });
});

describe("collecting | empty line", () => {
  it("at a required input: the format line and the prompt, state unchanged, not an attempt", () => {
    const context = CHAT();
    const state = collectingOf(context);

    expect(step(state, line(""), context)).toEqual({
      state,
      effects: [
        say(formatOf("xrpl.account_summary", "address")),
        ask(promptOf("xrpl.account_summary", "address")),
      ],
    });
  });

  it("at a required input in Spanish: the Spanish format line and prompt", () => {
    const context = contextOf({ language: "es" });
    const state = collectingOf(context);

    expect(step(state, line("  "), context)).toEqual({
      state,
      effects: [
        say(formatOf("xrpl.account_summary", "address", "es")),
        ask(promptOf("xrpl.account_summary", "address", "es")),
      ],
    });
  });

  it("at an optional input: the next step, pushed on asked, no withValue", () => {
    const { context, withValue } = harness();
    const inputs = { address: ADDRESS };
    const state = collectingOf(context, "xrpl.account_lines", inputs, "trust lines");

    expect(step(state, line(""), context)).toEqual({
      state: { ...state, index: 1, attempt: 0, asked: [{ index: 0, before: inputs }] },
      effects: [ask(promptOf("xrpl.account_lines", "limit"))],
    });
    expect(withValue).not.toHaveBeenCalled();
  });

  it("Optional inputs asked and skipped: peer, limit 10, marker; the plan's inputs are the address and limit", () => {
    const { context, withValue } = harness();
    const state = collectingOf(context, "xrpl.account_lines", { address: ADDRESS }, "trust lines");
    const prompts: string[] = [];
    let current = state;
    for (const value of ["", "10", ""]) {
      const result = step(current, line(value), context);
      prompts.push(
        ...result.effects.flatMap((effect) => (effect.kind === "ask" ? [effect.prompt] : [])),
      );
      current = result.state;
    }

    expect(prompts).toEqual([
      promptOf("xrpl.account_lines", "limit"),
      promptOf("xrpl.account_lines", "marker"),
    ]);
    expect(step(state, line(""), context).state).toMatchObject({ index: 1 });
    expect(current).toEqual(running("trust lines"));
    expect(withValue).toHaveBeenCalledTimes(1);
    expect(stepAll(state, [line(""), line("10"), line("")], context).effects).toEqual([
      runOf("trust lines", "xrpl.account_lines", "rules", { address: ADDRESS, limit: "10" }),
    ]);
  });
});

describe("collecting | not attempts", () => {
  it.each(["/help", " /Help "])("%j: the format line and the prompt, state unchanged", (value) => {
    const context = CHAT();
    const state = collectingOf(context);

    expect(step(state, line(value), context)).toEqual({
      state,
      effects: [
        say(formatOf("xrpl.account_summary", "address")),
        ask(promptOf("xrpl.account_summary", "address")),
      ],
    });
  });

  it("/topics: the listing and the same prompt, state unchanged", () => {
    const context = CHAT();
    const state = collectingOf(context);

    expect(step(state, line("/topics"), context)).toEqual({
      state,
      effects: [say(...generalTopicLines()), ask(promptOf("xrpl.account_summary", "address"))],
    });
  });

  it("two empty Enters and two rejections leave collecting with attempt 2 (deep equality)", () => {
    const context = CHAT();
    const state = collectingOf(context);
    const result = stepAll(state, [line(""), line("x"), line(""), line("y")], context);

    expect(result.state).toEqual({ ...state, attempt: 2 });
  });
});

describe("collecting | rejected values", () => {
  it.each(["x", "/x", "/ayuda", "hola", `${ESC}[A`, "rNotAnAddress"])(
    "%j fails its check: attempt + 1, the format line, never the value",
    (value) => {
      const context = CHAT();
      const state = collectingOf(context);
      const result = step(state, line(value), context);

      expect(result).toEqual({
        state: { ...state, attempt: 1 },
        effects: [
          say(formatOf("xrpl.account_summary", "address")),
          ask(promptOf("xrpl.account_summary", "address")),
        ],
      });
    },
  );

  it("a secret-shaped value: the input's refusal line, never the value", () => {
    const context = CHAT();
    const state = collectingOf(context);
    const seed = xrplSeed("ed25519");
    const result = step(state, line(seed), context);

    expect(result).toEqual({
      state: { ...state, attempt: 1 },
      effects: [
        say(
          "The value for address holds what looks like an XRPL family seed. Never paste a secret into an input.",
        ),
        ask(promptOf("xrpl.account_summary", "address")),
      ],
    });
    expectNoEcho(result.effects, seed);
  });

  it("a value over 2,000 characters: the input's length line", () => {
    const context = CHAT();
    const state = collectingOf(context);

    expect(step(state, line("r".repeat(2001)), context)).toEqual({
      state: { ...state, attempt: 1 },
      effects: [
        say("The value for address has more than 2,000 characters."),
        ask(promptOf("xrpl.account_summary", "address")),
      ],
    });
  });

  it("the third rejection in a chat: idle, the format line, attemptsUsed and the guidance tail", () => {
    const context = CHAT();
    const result = stepAll(collectingOf(context), [line("x"), line("y"), line("z")], context);

    expect(result).toEqual({
      state: IDLE,
      effects: [
        say(
          formatOf("xrpl.account_summary", "address"),
          text("attemptsUsed"),
          ...guidanceTail(true),
        ),
        endTurn(2, {}),
      ],
    });
  });

  it("the third rejection on the command line: ended(2), the command-line guidance", () => {
    const context = COMMAND_LINE();
    const result = stepAll(collectingOf(context), [line("x"), line("y"), line("z")], context);

    expect(result).toEqual({
      state: ended(2),
      effects: [
        say(
          formatOf("xrpl.account_summary", "address"),
          text("attemptsUsed"),
          ...guidanceTail(false),
        ),
        endTurn(2, {}),
      ],
    });
  });

  it("a secret as the third rejection: its refusal line ends the turn", () => {
    const context = CHAT();
    const result = stepAll(
      collectingOf(context),
      [line("x"), line("y"), line("r".repeat(2001))],
      context,
    );

    expect(result.effects[0]).toEqual(
      say(
        "The value for address has more than 2,000 characters.",
        text("attemptsUsed"),
        ...guidanceTail(true),
      ),
    );
  });
});

describe("collecting | /back", () => {
  it("with a step asked: that step again, attempt 0, the inputs it held before, popped", () => {
    const context = CHAT();
    const state = collectingOf(context, "xrpl.payment_readiness", {}, "can it pay");
    const result = stepAll(state, [line(ADDRESS), line("x"), line("/back")], context);

    expect(result).toEqual({ state, effects: [ask(promptOf("xrpl.payment_readiness", "source"))] });
  });

  it("Back to the previous input: the second source is the one kept", () => {
    const context = CHAT();
    const state = collectingOf(context, "xrpl.payment_readiness", {}, "can it pay");
    const result = stepAll(state, [line(ADDRESS), line("/back"), line(OTHER_ADDRESS)], context);

    expect(result.state).toEqual({
      ...state,
      inputs: { source: OTHER_ADDRESS },
      index: 1,
      attempt: 0,
      asked: [{ index: 0, before: {} }],
    });
  });

  it("with no step asked and a type from options: choosing(0), the menu and the prompt again", () => {
    const { context, inputsFor } = harness();
    const collecting = step(choosingOf(context), line("2"), context).state;
    const back = step(collecting, line("/back"), context);

    expect(back).toEqual({
      state: { kind: "choosing", question: QUESTION, typeIds: OPTIONS, attempt: 0 },
      effects: [{ kind: "menu", typeIds: OPTIONS }, ask(OPTION_PROMPT)],
    });
    expect(step(back.state, line("1"), context)).toEqual({
      state: running(QUESTION),
      effects: [runOf(QUESTION, "xrpl.fee", "you", {})],
    });
    expect(inputsFor.mock.calls).toEqual([
      ["xrpl.account_summary", QUESTION],
      ["xrpl.fee", QUESTION],
    ]);
  });

  it("back to the options and the same type again: inputsFor runs again", () => {
    const { context, inputsFor } = harness();
    const result = stepAll(choosingOf(context), [line("2"), line("/back"), line("2")], context);

    expect(result.effects).toEqual([ask(promptOf("xrpl.account_summary", "address"))]);
    expect(inputsFor).toHaveBeenCalledTimes(2);
  });

  it("with no step asked and a styled menu: the menu alone", () => {
    const context = contextOf({ styled: true });
    const collecting = step(choosingOf(context), menu("xrpl.account_summary"), context).state;

    expect(step(collecting, line("/back"), context).effects).toEqual([
      { kind: "menu", typeIds: OPTIONS },
    ]);
  });

  it("with no step asked and no options: as cancel", () => {
    const chat = CHAT();
    const commandLine = COMMAND_LINE();
    const effects = [say(CANCELLED), endTurn(2, {})];

    expect(step(collectingOf(chat), line("/back"), chat)).toEqual({ state: IDLE, effects });
    expect(step(collectingOf(commandLine), line("/back"), commandLine)).toEqual({
      state: ended(2),
      effects,
    });
  });
});

describe("collecting | cancel and exit", () => {
  it.each([
    ["escape", line(ESC)],
    ["escape with spaces", line(`  ${ESC} `)],
    ["/cancel", line("/cancel")],
    ["interrupt", INTERRUPT],
  ] as const)("%s: Cancelled. and endTurn(2)", (_, event) => {
    const chat = CHAT();
    const commandLine = COMMAND_LINE();
    const effects = [say(CANCELLED), endTurn(2, {})];

    expect(step(collectingOf(chat), event, chat)).toEqual({ state: IDLE, effects });
    expect(step(collectingOf(commandLine), event, commandLine)).toEqual({
      state: ended(2),
      effects,
    });
  });

  it("cancel after a step was asked sends no request", () => {
    const context = CHAT();
    const state = collectingOf(context, "xrpl.payment_readiness", {}, "can it pay");

    expect(stepAll(state, [line(ADDRESS), line("/cancel")], context)).toEqual({
      state: IDLE,
      effects: [say(CANCELLED), endTurn(2, {})],
    });
  });

  it.each([
    ["end", END],
    ["/exit", line("/exit")],
  ] as const)("%s: endTurn(2), ended(0) in a chat, ended(2) on the command line", (_, event) => {
    const chat = CHAT();
    const commandLine = COMMAND_LINE();

    expect(step(collectingOf(chat), event, chat)).toEqual({
      state: ended(0),
      effects: [endTurn(2, {})],
    });
    expect(step(collectingOf(commandLine), event, commandLine)).toEqual({
      state: ended(2),
      effects: [endTurn(2, {})],
    });
  });
});

describe("busy(running)", () => {
  it("interrupt: stop, state unchanged, in every run", () => {
    for (const context of [CHAT(), COMMAND_LINE(), PIPED_CHAT(), PIPED_COMMAND_LINE()]) {
      expect(step(RUNNING, INTERRUPT, context)).toEqual({ state: RUNNING, effects: [STOP] });
    }
  });

  it("finished(code): idle in a chat, ended(code) on the command line, no effects", () => {
    expect(step(RUNNING, finished(1), CHAT())).toEqual({ state: IDLE, effects: [] });
    expect(step(RUNNING, finished(0), PIPED_CHAT())).toEqual({ state: IDLE, effects: [] });
    expect(step(RUNNING, finished(1), COMMAND_LINE())).toEqual({ state: ended(1), effects: [] });
    expect(step(RUNNING, finished(0), PIPED_COMMAND_LINE())).toEqual({
      state: ended(0),
      effects: [],
    });
  });
});

describe("Any unlisted pair: state unchanged, no effects", () => {
  const MENU_EVENTS = [menu("xrpl.fee"), menu("none"), menu("cancel")];
  const RESOLUTIONS = [resolved({ kind: "none" }), resolved(one("xrpl.fee", "rules"))];

  function cases(): readonly (readonly [string, DialogueState, DialogueEvent, DialogueContext])[] {
    const chat = CHAT();
    const piped = PIPED_CHAT();
    const resolvingState = resolving("a question", chat);
    const asked = step(resolvingState, MODEL_ASKED, chat).state;
    const previous: DialogueState = {
      kind: "idle",
      previous: { question: QUESTION, options: OPTIONS },
    };
    const rows: [string, DialogueState, DialogueEvent[], DialogueContext][] = [
      ["idle", IDLE, [...MENU_EVENTS, MODEL_ASKED, ...RESOLUTIONS, finished(0)], chat],
      [
        "idle(previous)",
        previous,
        [...MENU_EVENTS, MODEL_ASKED, ...RESOLUTIONS, finished(0)],
        piped,
      ],
      [
        "busy(resolving, false)",
        resolvingState,
        [line("1"), line("/help"), line(""), END, ...MENU_EVENTS, finished(0)],
        chat,
      ],
      [
        "busy(resolving, true)",
        asked,
        [MODEL_ASKED, line("x"), END, ...MENU_EVENTS, finished(0)],
        chat,
      ],
      ["choosing", choosingOf(chat), [MODEL_ASKED, ...RESOLUTIONS, finished(0)], chat],
      [
        "collecting",
        collectingOf(chat),
        [...MENU_EVENTS, MODEL_ASKED, ...RESOLUTIONS, finished(0)],
        chat,
      ],
      [
        "busy(running)",
        RUNNING,
        [line("x"), line("/cancel"), line(ESC), END, ...MENU_EVENTS, MODEL_ASKED, ...RESOLUTIONS],
        chat,
      ],
      [
        "ended",
        ended(0),
        [
          line("x"),
          line("/help"),
          INTERRUPT,
          END,
          ...MENU_EVENTS,
          MODEL_ASKED,
          ...RESOLUTIONS,
          finished(1),
        ],
        chat,
      ],
    ];
    return rows.flatMap(([name, state, events, context]) =>
      events.map((event) => [`${name} | ${JSON.stringify(event)}`, state, event, context] as const),
    );
  }

  it("every pair of the table", () => {
    const pairs = cases();

    expect(pairs.length).toBeGreaterThan(50);
    for (const [, state, event, context] of pairs) {
      expect(step(state, event, context)).toEqual({ state, effects: [] });
    }
  });
});

describe("Text layout (D-OP6)", () => {
  it("lists the commands joined with a comma and a space, in the order help, topics, cancel, back, exit", () => {
    const result = step(IDLE, line("/nope"), CHAT());

    expect(result.effects).toEqual([say(`Unknown command. Commands: ${COMMANDS}.`)]);
  });

  it("help prints helpIntro, then one row per command: two spaces, the padded name, two spaces, the description", () => {
    expect(helpLines("en")).toEqual([
      "Ask in your own words. These commands also work:",
      "  /help    this help",
      "  /topics  the questions I can answer, by topic",
      "  /cancel  leave the current question (also Esc then Enter, or Ctrl+C)",
      "  /back    go back to the previous input",
      "  /exit    end the chat (also Ctrl+D)",
    ]);
    expect(step(IDLE, line("/help"), CHAT()).effects).toEqual([say(...helpLines("en"))]);
  });

  it("every say row is one printed line", () => {
    const context = CHAT();
    const effects = [
      ...step(IDLE, line("hello"), context).effects,
      ...step(IDLE, line("/help"), context).effects,
      ...step(IDLE, line("/topics"), context).effects,
      ...resolvedFrom("??", { kind: "none" }, context).effects,
    ];
    const rows = effects.flatMap((effect) => (effect.kind === "say" ? effect.lines : []));

    expect(rows.length).toBeGreaterThan(20);
    expect(rows.filter((row) => row.includes("\n") || row === "")).toEqual([]);
  });

  it("sets suggestions only on no-candidate and greeting turns", () => {
    const context = CHAT();
    const records = [
      ...resolvedFrom("q", { kind: "cancelled" }, context).effects,
      ...stepAll(collectingOf(context), [line("x"), line("y"), line("z")], context).effects,
      ...step(choosingOf(context), menu("none"), context).effects,
      ...step(choosingOf(context), INTERRUPT, context).effects,
      ...resolvedFrom(QUESTION, { kind: "options", typeIds: OPTIONS }, PIPED_CHAT()).effects,
    ].flatMap((effect) => (effect.kind === "endTurn" ? [effect.record] : []));

    expect(records).toHaveLength(5);
    expect(records.filter((record) => record.suggestions !== undefined)).toEqual([]);
  });
});
