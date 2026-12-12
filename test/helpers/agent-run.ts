import { randomBytes } from "node:crypto";
import { readFixture } from "./fixture-file.ts";
import { PassThrough, Readable } from "node:stream";
import { afterEach, beforeEach, vi } from "vite-plus/test";
import { runAgent } from "../../src/agent.ts";
import { bundledCatalog } from "../../src/catalog/load.ts";
import type { CatalogLoader } from "../../src/catalog/remote.ts";
import { SOLANA_TYPES } from "../../src/catalog/solana.ts";
import type { QuestionType } from "../../src/catalog/types.ts";
import { XRPL_TYPES } from "../../src/catalog/xrpl.ts";
import type { Language } from "../../src/dialogue/language.ts";
import { messagesFor } from "../../src/dialogue/messages.ts";
import type { NetworkId } from "../../src/networks/index.ts";
import type { TerminalOutput } from "../../src/ui/view.ts";
import type { ChatBody } from "./fake-llm.ts";
import { modeLines } from "./modes.ts";
import type { Mode } from "./modes.ts";

export type Json = Readonly<Record<string, unknown>>;
export type Answer = (request: Request) => Response | Promise<Response>;
export type Routes = Readonly<Record<string, Answer>>;

export const API = "https://api.criptonlabs.com";
/** The origin of the hosted service, whose requests the tests count. */
const SERVICE_ORIGIN = API;
export const XRPL_API = `${API}/v1/xrpl`;
export const SOLANA_API = `${API}/v1/solana`;
export const SUMMARY_URL = `${API}/v1/pro/credits/summary`;
export const OPENROUTER_CHAT = "https://openrouter.ai/api/v1/chat/completions";
export const DEFAULT_MODEL = "nvidia/nemotron-3-ultra-550b-a55b:free";
export const FAKE_KEY = "sk-or-test-not-a-real-key";

export const DISCLAIMER =
  "This agent only shows data from the Criptonlabs API. It cannot give investment, financial, legal or tax advice.";
/** The chat's first line in English (D12 `chatStarted`). */
export const CHAT_STARTED =
  "Chat started. Type /help for the commands. End it with /exit or Ctrl+D (Ctrl+Z, then Enter, on Windows).";
/** The chat's first line in Spanish (D12 `chatStarted`). */
export const CHAT_STARTED_ES =
  "Chat iniciado. Escribe /help para ver los comandos. Termínalo con /exit o Ctrl+D (Ctrl+Z y luego Enter en Windows).";
/** The text prompt for an option's number in a terminal. */
export const OPTION_PROMPT = "Option number:";
/** The line after the options when they cannot be asked. */
export const TYPE_HINT = "Run one with `pnpm agent --type <id>`.";
/** What a route costs when the price index cannot tell. */
export const UNKNOWN_COST = "cost not known";
/** What every route costs on the free tier. */
export const FREE_COST = "free (daily quota)";

/** The cost of each route as a plan or option line shows it: one text for all, or one per route. */
export type CostOf = string | ((route: string) => string);

const costText = (cost: CostOf, route: string): string =>
  typeof cost === "string" ? cost : cost(route);

export const ALL_TYPES: readonly QuestionType[] = [...XRPL_TYPES, ...SOLANA_TYPES];

/** What the agent printed and sent during one test. */
export const seen = {
  requests: [] as Request[],
  out: [] as string[],
  err: [] as string[],
  /** The number of `err` lines printed when each API request was sent. */
  errAtRequest: [] as number[],
};

export function typeOf(id: string): QuestionType {
  const type = ALL_TYPES.find((candidate) => candidate.id === id);
  if (type === undefined) throw new Error(`No question type ${id}`);
  return type;
}

/** The first step of a recorded response file. */
export function recorded(network: NetworkId, name: string): Json {
  const url = new URL(`../fixtures/responses/${network}/${name}.json`, import.meta.url);
  const { steps } = readFixture(url) as { readonly steps: readonly Json[] };
  const [first] = steps;
  if (first === undefined) throw new Error(`No recorded step in ${network}/${name}`);
  return first;
}

export const json =
  (body: Json): Answer =>
  () =>
    Response.json(body);

/** The conclusion of a one-step type over its recorded response. */
export function conclusionOf(id: string): string {
  const type = typeOf(id);
  return type.conclude([recorded(type.network, id.slice(type.network.length + 1))]);
}

/** What a one-step type answers over its recorded response in the mode: the conclusion, then the mode's lines. */
export function answerOf(id: string, mode: Mode = "balanced"): string[] {
  const type = typeOf(id);
  const result = recorded(type.network, id.slice(type.network.length + 1));
  return [type.conclude([result]), ...modeLines(mode, type, [result])];
}

function clearConfiguration(): void {
  for (const name of Object.keys(process.env)) {
    if (/^(CRIPTON|LLM|AGENT)_/.test(name)) delete process.env[name];
  }
}

const realFetch = globalThis.fetch;

/** Records every request, then answers it by its URL without the query. Requests to 127.0.0.1 are sent; any other URL throws. */
export function installFetch(routes: Routes): void {
  globalThis.fetch = async (
    input: string | URL | Request,
    init?: RequestInit,
  ): Promise<Response> => {
    const request = new Request(input, init);
    seen.requests.push(request);
    const { hostname, origin, pathname } = new URL(request.url);
    if (hostname === "127.0.0.1") return realFetch(input, init);
    if (origin === SERVICE_ORIGIN) seen.errAtRequest.push(seen.err.length);
    const answer = routes[`${origin}${pathname}`];
    if (answer === undefined) throw new Error(`Unexpected request to ${request.url}`);
    return answer(request);
  };
}

/** The language of the chat is English, whatever the machine's locale says: `AGENT_LANGUAGE=en`, no `LC_ALL` or `LANG`. */
function stubLanguage(): void {
  process.env.AGENT_LANGUAGE = "en";
  delete process.env.LC_ALL;
  delete process.env.LANG;
}

/** Each test starts with no CRIPTON_, LLM_ or AGENT_ variable (but `AGENT_LANGUAGE=en`, no locale) and a fetch that answers nothing. */
export function useAgentTests(): void {
  let savedEnv: NodeJS.ProcessEnv = {};
  beforeEach(() => {
    savedEnv = { ...process.env };
    clearSeen();
    clearConfiguration();
    stubLanguage();
    installFetch({});
  });
  afterEach(() => {
    process.env = savedEnv;
    globalThis.fetch = realFetch;
  });
}

/**
 * The color settings of a view's tests, the same on every machine: no `NO_COLOR`, `FORCE_COLOR`
 * or `CI`, and a terminal that says it has 24-bit color. A test may stub one again.
 */
export function useViewEnv(): void {
  beforeEach(() => {
    vi.stubEnv("NO_COLOR", undefined);
    vi.stubEnv("FORCE_COLOR", undefined);
    vi.stubEnv("CI", undefined);
    vi.stubEnv("TERM", "xterm-256color");
    vi.stubEnv("COLORTERM", "truecolor");
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });
}

export interface RunResult {
  readonly code: number;
  readonly out: string;
  readonly err: string;
}

function recordingIo(onOut: (text: string) => void, onErr: (text: string) => void) {
  return {
    out: (text: string) => {
      seen.out.push(text);
      onOut(text);
    },
    err: (text: string) => {
      seen.err.push(text);
      onErr(text);
    },
  };
}

function result(code: number): RunResult {
  return { code, out: seen.out.join("\n"), err: seen.err.join("\n") };
}

/** Forgets what earlier runs of the same test printed and sent, so the next run is read alone. */
export function clearSeen(): void {
  for (const list of [seen.requests, seen.out, seen.err, seen.errAtRequest]) list.length = 0;
}

/**
 * Runs the agent over piped input: every line is there from the start, and no terminal unless the
 * options give one. The options are passed to `runAgent` over `{ interactive: false }`.
 */
export async function run(
  argv: readonly string[],
  inputLines: readonly string[] = [],
  extra: Partial<RunOptions> = {},
): Promise<RunResult> {
  const io = recordingIo(
    () => undefined,
    () => undefined,
  );
  const input = Readable.from(inputLines.map((line) => `${line}\n`));
  const options: RunOptions = { interactive: false, ...extra };
  return result(await runAgent(argv, io, input, options));
}

/**
 * The fake `Interrupts` (design D2, Test Double Boundary): `subscribe` records the listener and
 * returns its unsubscribe, and `fire()` calls every recorded listener, as the entry's `SIGINT` does.
 */
export interface FakeInterrupts {
  subscribe(listener: () => void): () => void;
  fire(): void;
  /** How many listener calls `fire` made: 0 when the agent never subscribed. */
  readonly heard: number;
}

export function fakeInterrupts(): FakeInterrupts {
  const listeners = new Set<() => void>();
  let heard = 0;
  return {
    subscribe: (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    fire: () => {
      for (const listener of [...listeners]) {
        heard += 1;
        listener();
      }
    },
    get heard() {
      return heard;
    },
  };
}

/** A Ctrl+C at a prompt in cooked mode, given to the run as an interrupt event (D2). */
export const INTERRUPT = { interrupt: true } as const;
export type Interrupt = typeof INTERRUPT;

/** The options that the entry gives `runAgent`: a terminal output, a stop signal and the interrupts besides `interactive`. */
export interface RunOptions {
  readonly interactive: boolean;
  readonly terminal?: TerminalOutput;
  readonly stop?: AbortSignal;
  readonly interrupts?: FakeInterrupts;
  /** The served catalog's loader (design D3); without it the run reads no catalog. */
  readonly loadCatalog?: CatalogLoader;
}

/** What a test watches of a run beside its output. */
export interface RunHooks {
  /** Called with each `err` line as it is printed, before the agent goes on. */
  readonly onErr?: (line: string) => void;
  /** Gives the input a `setRawMode`, as a terminal's input has; each call's mode is kept here. */
  readonly rawModes?: boolean[];
}

/** Runs the agent over piped input, as `run` does: every line is there from the start, with the test's options. */
export async function runWith(
  argv: readonly string[],
  inputLines: readonly string[],
  options: RunOptions,
  hooks: RunHooks = {},
): Promise<RunResult> {
  const io = recordingIo(
    () => undefined,
    (text) => hooks.onErr?.(text),
  );
  const input = Readable.from(inputLines.map((line) => `${line}\n`));
  const { rawModes } = hooks;
  if (rawModes !== undefined) {
    Object.assign(input, { isTTY: true, setRawMode: (mode: boolean) => rawModes.push(mode) });
  }
  return result(await runAgent(argv, io, input, options));
}

/** A terminal run that waits for nothing its script can give ends its input after this long. */
const TERMINAL_GUARD_MS = 4000;

/**
 * Runs the agent in a terminal: a line of `script` is typed only when the agent waits for one,
 * that is after it prints one of `prompts` on `err` and, in a chat, at the start and after each
 * turn's disclaimer. When the script is used up, the input ends. An `INTERRUPT` item fires the
 * run's interrupts a moment after that prompt, as a Ctrl+C at it does.
 */
export async function runInTerminal(
  argv: readonly string[],
  script: readonly (string | Interrupt)[],
  prompts: readonly string[],
  interrupts: FakeInterrupts = fakeInterrupts(),
): Promise<RunResult> {
  const input = new PassThrough();
  const pending = [...script];
  const typeNext = (): void => {
    const item = pending.shift();
    if (item === undefined) return void input.end();
    if (typeof item === "string") return void input.write(`${item}\n`);
    // The prompt is printed just before its read opens: the interrupt comes a moment later.
    setTimeout(() => interrupts.fire(), 10);
  };
  const chat = argv.join(" ").trim() === "";
  const io = recordingIo(
    (text) => {
      if (chat && text.endsWith(DISCLAIMER)) typeNext();
    },
    (text) => {
      if (prompts.includes(text)) typeNext();
    },
  );
  if (chat) typeNext();
  const options: RunOptions = { interactive: true, interrupts };
  // An interrupt that nothing hears leaves the run waiting: the input ends after this long.
  const guard = setTimeout(() => input.end(), TERMINAL_GUARD_MS);
  try {
    return result(await runAgent(argv, io, input, options));
  } finally {
    clearTimeout(guard);
    input.end();
  }
}

/** The whole `out` of one turn: the blocks, the API requests with their cost, and the disclaimer. */
export function turnOut(blocks: readonly string[], ...costLines: readonly string[]): string {
  const cost = costLines.length === 0 ? ["API requests: none."] : ["API requests:", ...costLines];
  return [...blocks, ...cost, DISCLAIMER].join("\n");
}

/** The pairs of the inputs in the type's input order. */
function inputPairs(type: QuestionType, inputs: Readonly<Record<string, string>>): string[] {
  return type.inputs
    .filter(({ name }) => inputs[name] !== undefined)
    .map(({ name }) => `${name}=${inputs[name] ?? ""}`);
}

/** The plan's lines, each printed on its own, each route with its cost (the free tier's by default). */
export function planOf(
  id: string,
  chosenBy: "rules" | "model" | "you" | "--type",
  inputs: Readonly<Record<string, string>> = {},
  cost: CostOf = FREE_COST,
): string[] {
  const type = typeOf(id);
  const pairs = inputPairs(type, inputs);
  const routes = type.plan.flatMap((step) => step.routes);
  return [
    `Plan: ${id} (${type.title})`,
    ...routes.map((route) => `- ${route} ${costText(cost, route)}`),
    `Network: ${type.network}`,
    `Chosen by: ${chosenBy}`,
    `Inputs: ${pairs.length === 0 ? "none" : pairs.join(", ")}`,
    `Repeat: ${["pnpm agent --type", id, ...pairs.map((pair) => `--input ${pair}`)].join(" ")}`,
  ];
}

/**
 * An option as the agent numbers it, with its title in the language (English by default), network,
 * routes and cost (the free tier's by default).
 */
export function optionLine(
  number: number,
  id: string,
  cost: CostOf = FREE_COST,
  language: Language = "en",
): string {
  const type = typeOf(id);
  const routes = type.plan
    .flatMap((step) => step.routes)
    .map((route) => `${route} ${costText(cost, route)}`);
  return `${number}. ${id}: ${type.titles[language]}; ${type.network}; ${routes.join(", ")}`;
}

/** What follows an optional input's description in its prompt, per language (D12 `optionalPrompt`). */
const OPTIONAL_ENDS = {
  en: " (optional, Enter to skip):",
  es: " (opcional, Enter para omitir):",
} as const;

/** Whether a prompt line, plain or styled (trailing space trimmed), asks for an optional input. */
export function isOptionalPrompt(line: string): boolean {
  const text = line.trimEnd();
  return Object.values(OPTIONAL_ENDS).some((end) => text.endsWith(end));
}

/**
 * The prompt of a type's input as the plain view prints it (D12): `{description}:` for a required
 * input, `{description} (optional, Enter to skip):` for an optional one, in the language.
 */
export function promptOf(id: string, name: string, language: Language = "en"): string {
  const input = typeOf(id).inputs.find((candidate) => candidate.name === name);
  if (input === undefined) throw new Error(`No input ${name} in ${id}`);
  const description = input.descriptions[language];
  return input.required ? `${description}:` : `${description}${OPTIONAL_ENDS[language]}`;
}

/** The types whose first examples the general profile suggests, in order (D5). */
const GENERAL_SUGGESTED = ["xrpl.fee", "xrpl.orderbook", "xrpl.account_summary"] as const;

/** The three suggested questions of the general profile in the language, as the JSON lists them. */
export function suggested(language: Language = "en"): string[] {
  return GENERAL_SUGGESTED.map((id) => typeOf(id).examples[language][0] ?? "");
}

/** What `--list` prints in each language beside a type's id and title. */
const LIST_LABELS = {
  en: { example: "Example", routes: "Routes" },
  es: { example: "Ejemplo", routes: "Rutas" },
} as const;

/** How `--list` prints: the language of its texts, and whether each type's routes are listed. */
export interface ListingOptions {
  readonly language?: Language;
  readonly routes?: boolean;
}

/** The rows of one type in the listing: id and title, the first example, and with routes its routes. */
function listingRows(
  type: QuestionType,
  width: number,
  options: Required<ListingOptions>,
): string[] {
  const { language, routes } = options;
  const indent = " ".repeat(width + 4);
  const labels = LIST_LABELS[language];
  const rows = [
    `  ${type.id.padEnd(width)}  ${type.titles[language]}`,
    `${indent}${labels.example}: ${type.examples[language][0] ?? ""}`,
  ];
  if (!routes) return rows;
  const templates = type.plan.flatMap((step) => step.routes);
  return [...rows, `${indent}${labels.routes}: ${templates.join(", ")}`];
}

/**
 * The listing that `--list` prints for the types (D8): one heading per topic that holds a type, in
 * the catalog's topic order, then the rows of its types. Ids are padded to the longest listed id.
 */
export function listingOf(types: readonly QuestionType[], options: ListingOptions = {}): string {
  const full = { language: options.language ?? "en", routes: options.routes ?? false };
  const width = Math.max(0, ...types.map(({ id }) => id.length));
  return bundledCatalog()
    .topics.flatMap((topic) => {
      const held = types.filter((type) => type.topic === topic.id);
      if (held.length === 0) return [];
      const heading = `${topic.title[full.language]} (${held.length})`;
      return [heading, ...held.flatMap((type) => listingRows(type, width, full))];
    })
    .join("\n");
}

/** The five commands in their order, as every list of commands names them (D6). */
export const COMMAND_LIST = "/help, /topics, /cancel, /back, /exit";

/** The help lines of `/help` in the language: the intro, then one line per command (D6). */
export function helpLines(language: Language = "en"): string[] {
  const messages = messagesFor(language);
  const rows = [
    ["/help", "helpHelp"],
    ["/topics", "helpTopics"],
    ["/cancel", "helpCancel"],
    ["/back", "helpBack"],
    ["/exit", "helpExit"],
  ] as const;
  return [
    messages.text("helpIntro"),
    ...rows.map(([name, key]) => `  ${name.padEnd(7)}  ${messages.text(key)}`),
  ];
}

/** The reply to a greeting of the general profile in the language (D4): the greeting, the suggestions, the commands. */
export function greetingLines(language: Language = "en"): string[] {
  const messages = messagesFor(language);
  return [
    messages.text("greeting", { networks: messages.text("networksBoth") }),
    ...suggested(language).map((question) => `  ${question}`),
    messages.text("commands", { commands: COMMAND_LIST }),
  ];
}

/** The unknown-command line in the language, with the five English commands (D6). */
export function unknownCommandLine(language: Language = "en"): string {
  return messagesFor(language).text("unknownCommand", { commands: COMMAND_LIST });
}

/** A terminal output that keeps nothing, for a plain run whose `out` is a terminal. */
export function quietTerminal(): TerminalOutput {
  return { write: () => true, columns: 80, rows: 24, getColorDepth: () => 1 };
}

/** The line that names the missing inputs when they cannot be asked. */
export function missingLine(id: string, names: readonly string[]): string {
  return `Missing inputs for ${id}: ${names.join(", ")}.`;
}

/** An answer paid with prepaid credits, with the units left after it. */
export function onCredits(data: Json, left: string): Answer {
  return () => Response.json(data, { headers: { "x-credits-remaining": left } });
}

/** A fake credit token in the API's format, made for one test. */
export function fakeCreditToken(): string {
  const parts = Array.from({ length: 3 }, () => randomBytes(16).toString("base64url"));
  return ["clc_test", ...parts].join(".");
}

/** An LLM chat route that gives one answer per request, in order; a request beyond them throws. */
export function llmRoute(url: string, ...answers: readonly (() => Response)[]): Routes {
  const pending = [...answers];
  const next = (): Response => {
    const reply = pending.shift();
    if (reply === undefined) throw new Error("Unexpected chat request");
    return reply();
  };
  return { [url]: next };
}

export function apiRequests(): Request[] {
  return seen.requests.filter(({ url }) => url.startsWith(API));
}

export function apiPaths(): string[] {
  return apiRequests().map(({ url }) => new URL(url).pathname);
}

export function chatRequests(): Request[] {
  return seen.requests.filter(({ url }) => url.endsWith("/chat/completions"));
}

export async function sentBodies(): Promise<ChatBody[]> {
  return Promise.all(
    chatRequests().map(async (request) => (await request.clone().json()) as ChatBody),
  );
}
