import { randomBytes } from "node:crypto";
import { readFixture } from "./fixture-file.ts";
import { PassThrough, Readable } from "node:stream";
import { afterEach, beforeEach, vi } from "vite-plus/test";
import { runAgent } from "../../src/agent.ts";
import { SOLANA_TYPES } from "../../src/catalog/solana.ts";
import type { QuestionType } from "../../src/catalog/types.ts";
import { XRPL_TYPES } from "../../src/catalog/xrpl.ts";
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
export const CHAT_STARTED = "Chat started. End it with Ctrl+D (Ctrl+Z, then Enter, on Windows).";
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

/** Each test starts with no CRIPTON_, LLM_ or AGENT_ variable and a fetch that answers nothing. */
export function useAgentTests(): void {
  let savedEnv: NodeJS.ProcessEnv = {};
  beforeEach(() => {
    savedEnv = { ...process.env };
    for (const list of [seen.requests, seen.out, seen.err, seen.errAtRequest]) list.length = 0;
    clearConfiguration();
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

/** Runs the agent over piped input: every line is there from the start, and no terminal. */
export async function run(
  argv: readonly string[],
  inputLines: readonly string[] = [],
): Promise<RunResult> {
  const io = recordingIo(
    () => undefined,
    () => undefined,
  );
  const input = Readable.from(inputLines.map((line) => `${line}\n`));
  return result(await runAgent(argv, io, input, { interactive: false }));
}

/** The options that the entry gives `runAgent`: a terminal output and a stop signal besides `interactive`. */
export interface RunOptions {
  readonly interactive: boolean;
  readonly terminal?: TerminalOutput;
  readonly stop?: AbortSignal;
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

/**
 * Runs the agent in a terminal: a line of `script` is typed only when the agent waits for one,
 * that is after it prints one of `prompts` on `err` and, in a chat, at the start and after each
 * turn's disclaimer. When the script is used up, the input ends.
 */
export async function runInTerminal(
  argv: readonly string[],
  script: readonly string[],
  prompts: readonly string[],
): Promise<RunResult> {
  const input = new PassThrough();
  const pending = [...script];
  const typeNext = (): void => {
    const line = pending.shift();
    if (line === undefined) input.end();
    else input.write(`${line}\n`);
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
  const code = await runAgent(argv, io, input, { interactive: true });
  input.end();
  return result(code);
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

/** An option as the agent numbers it, with its title, network, routes and cost (the free tier's by default). */
export function optionLine(number: number, id: string, cost: CostOf = FREE_COST): string {
  const type = typeOf(id);
  const routes = type.plan
    .flatMap((step) => step.routes)
    .map((route) => `${route} ${costText(cost, route)}`);
  return `${number}. ${id}: ${type.title}; ${type.network}; ${routes.join(", ")}`;
}

/** A type as `--list` prints it. */
export function listLine(type: QuestionType): string {
  const routes = type.plan.flatMap((step) => step.routes);
  return `${type.id}: ${type.title}; ${type.network}; ${routes.join(", ")}`;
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
