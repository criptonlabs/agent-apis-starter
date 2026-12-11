import { getEventListeners } from "node:events";
import type * as NodeReadline from "node:readline";
import { setTimeout as delay } from "node:timers/promises";
import { stripVTControlCharacters } from "node:util";
import { Wallet } from "xrpl";
import { describe, expect, it, vi } from "vite-plus/test";
import { messagesFor } from "../src/dialogue/messages.ts";
import { NO_LLM_LINE } from "../src/llm-settings.ts";
import { NO_CANDIDATE } from "../src/resolve/options.ts";
import type * as Invitation from "../src/invitation.ts";
import type * as Keys from "../src/ui/keys.ts";
import type { PlanStep } from "../src/catalog/types.ts";
import type { PlanView } from "../src/engine/plan.ts";
import { orbiRows } from "../src/ui/orbi.ts";
import type { OrbiState } from "../src/ui/orbi.ts";
import { createStyledView } from "../src/ui/terminal.ts";
import type { TerminalOutput } from "../src/ui/view.ts";
import {
  API,
  answerOf,
  apiPaths,
  apiRequests,
  DISCLAIMER,
  FAKE_KEY,
  fakeInterrupts,
  installFetch,
  isOptionalPrompt,
  json,
  llmRoute,
  onCredits,
  OPENROUTER_CHAT,
  OPTION_PROMPT,
  optionLine,
  planOf,
  promptOf,
  recorded,
  runWith,
  seen,
  suggested,
  SOLANA_API,
  SUMMARY_URL,
  typeOf,
  XRPL_API,
  fakeCreditToken,
} from "./helpers/agent-run.ts";
import type { Answer, CostOf, FakeInterrupts, Json, Routes } from "./helpers/agent-run.ts";
import { badRequest, startHangingLlm, startLlm, chooses, choosesNone } from "./helpers/fake-llm.ts";
import type { Reply } from "./helpers/fake-llm.ts";
import { startNode } from "./helpers/fake-node.ts";
import { settled, signedRequests, xrplPaidRoute } from "./helpers/paid-api.ts";
import {
  escapeCount,
  expectedUiSequences,
  fgOf,
  HIDE_CURSOR,
  sequencesOf,
  SHOW_CURSOR,
} from "./helpers/palette-sequences.ts";
import { indexCost, indexRoute, priceIndexBody, REQUIREMENTS_PATH } from "./helpers/price-index.ts";
import { xrplSeed } from "./helpers/secrets.ts";
import {
  allRaws,
  CTRL_C,
  cursorUpsFrom,
  KEY,
  linesOf,
  liveLinesWiderThan,
  runStyled,
  screenOf,
  STOP,
  useTerminalTests,
} from "./helpers/terminal-run.ts";
import type { StyledResult, StyledRun, StyledSetup } from "./helpers/terminal-run.ts";

/** Each line interface that the agent opened while this file ran. */
const interfaces = vi.hoisted((): unknown[] => []);

vi.mock("node:readline", async (importOriginal) => {
  const original = await importOriginal<typeof NodeReadline>();
  return {
    ...original,
    createInterface: (...args: Parameters<typeof NodeReadline.createInterface>) => {
      interfaces.push(args[0]);
      return original.createInterface(...args);
    },
  };
});

/** When set, the invitation that every failed plan gets in this file, as if a server had written it. */
const invitation = vi.hoisted((): { text: string | undefined } => ({ text: undefined }));

vi.mock("../src/invitation.ts", async (importOriginal) => {
  const original = await importOriginal<typeof Invitation>();
  return {
    ...original,
    payInvitation: (error: unknown) => invitation.text ?? original.payInvitation(error),
  };
});

/** The stop signal that each styled reader got, with the `abort` listeners the reader added to it. */
const readerStops = vi.hoisted(
  (): { signal: AbortSignal | undefined; own: readonly unknown[] }[] => [],
);

vi.mock("../src/ui/keys.ts", async (importOriginal) => {
  const original = await importOriginal<typeof Keys>();
  return {
    ...original,
    createInputReader: (...args: Parameters<typeof Keys.createInputReader>) => {
      const signal = args[3];
      const before = signal === undefined ? [] : getEventListeners(signal, "abort");
      const reader = original.createInputReader(...args);
      const after = signal === undefined ? [] : getEventListeners(signal, "abort");
      readerStops.push({ signal, own: after.filter((listener) => !before.includes(listener)) });
      return reader;
    },
  };
});

/** The `abort` listeners on the run's stop signal now. */
function stopListeners(): readonly unknown[] {
  const signal = readerStops.at(-1)?.signal;
  return signal === undefined ? [] : getEventListeners(signal, "abort");
}

useTerminalTests();

// Every amount in this file is made up; every address and key is generated in memory for one test.

const W = 72;
const ESC = String.fromCodePoint(0x1b);
const CURSOR_UP = new RegExp(`${ESC}\\[\\d+A`, "gu");
const ONE_CURSOR_UP = new RegExp(`^${ESC}\\[[1-9]\\d{0,2}A$`, "u");

const HEADER = "criptonlabs agent  xrpl + solana · free tier · general · balanced";
const READY = "Ready. Ask me about XRPL and Solana.";
// [5.4a] The chat hints name the commands (D12).
const CHAT_HINT = "/help for commands · Ctrl+D to quit";
const NEXT_HINT = "Ask another question, /help, or Ctrl+D to quit";
const WORK_HINT = "Ctrl+C stops after this step";
const STOPPING = "Stopping after this step";
/** [5.4b] The note of a cancelled turn (D12 `cancelled`). */
const CANCELLED_NOTE = messagesFor("en").text("cancelled");
const FEE_STATUS = "Done · 1 request · no charge";
const FEE_WORKING = "Working · step 1 of 1 · xrpl_fee";
const MENU_HEADING = "Pick a question type";

/** The rules find no keyword in it. */
const NO_MATCH = "What can you check for me?";
/** Two types match it equally: `xrpl.network_health` and `solana.network_health`. */
const TIE = "How is the network health?";
/** Resolves to `xrpl.account_summary`, whose address is missing. */
const NO_ADDRESS = "account summary please";
const ADDRESS_PROMPT = "  The XRPL account address: ";
/** The English message texts (D12). */
const EN = messagesFor("en");
/** The optional inputs of `xrpl.prepare_payment`, in the type's order; the prepare questions give none. */
const PREPARE_OPTIONAL = [
  "destinationTag",
  "sourceAsset",
  "sendMaxTolerancePct",
  "feeTier",
  "maxFeeDrops",
];
/** An Enter at each optional prompt of a prepare-payment turn: each input is skipped. */
const SKIP_PREPARE_OPTIONAL: readonly string[] = PREPARE_OPTIONAL.map(() => "");
/** Each optional prompt of a prepare-payment turn as the styled view shows it, its trailing space trimmed. */
const PREPARE_OPTIONAL_PROMPTS = PREPARE_OPTIONAL.map(
  (name) => `  ${promptOf("xrpl.prepare_payment", name)}`,
);

/** The rows of the no-candidate block (D7), trimmed: the line, three suggestions, the closing line. */
function noCandidateBlock(chat: boolean): readonly string[] {
  return [
    EN.text("noCandidate"),
    ...suggested(),
    EN.text(chat ? "noCandidateChat" : "noCandidateCommandLine"),
  ];
}

/** The screen's rows trimmed, so a note matches whatever its indent. */
const trimmedRows = (shown: string): readonly string[] => linesOf(shown).map((line) => line.trim());

/** The prompts of the optional inputs that a run asked, unwrapped (a long prompt wraps on screen), trailing space trimmed. */
const optionalAsked = (result: StyledResult): readonly string[] =>
  linesOf(result.shown)
    .filter((line) => isOptionalPrompt(line))
    .map((line) => line.trimEnd());

/** A styled prepare-payment run, checked to have asked each optional input once, in order (D3). */
function expectPrepareOptionalAsked(result: StyledResult): StyledResult {
  expect(optionalAsked(result)).toEqual(PREPARE_OPTIONAL_PROMPTS);
  return result;
}

const FEE = recorded("xrpl", "fee");
const FEE_ROUTE: Routes = { [`${XRPL_API}/fee`]: json(FEE) };
const XRPL_HEALTH_ROUTE: Routes = {
  [`${XRPL_API}/network/health`]: json(recorded("xrpl", "network_health")),
};
const SOLANA_HEALTH_ROUTE: Routes = {
  [`${SOLANA_API}/health`]: json(recorded("solana", "network_health")),
};
const PRO_FEE = `${API}/v1/pro/xrpl/fee`;
const PRO_READINESS = `${API}/v1/pro/xrpl/payment-readiness`;
const READINESS_DATA = recorded("xrpl", "prepare_payment").readiness as Json;

// The payment of the recorded readiness response.
const PAYMENT = {
  source: "rfPKZx9RZZE5HwQPBAw3RbrBoPA3xpCgAW",
  destination: "rL16q76pfGNboFUrUCpggfvubZG662n6Z3",
  asset: "XRP",
  amount: "500",
};
const PREPARE_QUESTION = `prepare unsigned ${PAYMENT.amount} XRP from ${PAYMENT.source} to ${PAYMENT.destination}`;
/** The rules find no type in this question. */
const MOVE = `Move ${PAYMENT.amount} XRP from ${PAYMENT.source} to ${PAYMENT.destination} please`;
const PREPARE_ROUTES: Routes = {
  [`${XRPL_API}/payment-readiness`]: json(READINESS_DATA),
  ...FEE_ROUTE,
};

const ROWS: Readonly<Record<OrbiState, readonly string[]>> = {
  idle: [" ▄▄████▄▄ ", "██▀ ▄▀▀▄  ", "██▄ ▀▀▀▀  ", " ▀▀████▀▀ "],
  working: [" ▄▄████▄▄ ", "██▀ ▄▀▀▄  ", "██▄ ▀▀▀▀  ", " ▀▀████▀▀ "],
  done: [" ▄▄████▄▄ ", "██▀  ▄▄   ", "██▄ ▀  ▀  ", " ▀▀████▀▀ "],
};

const rule = (width: number): string => "─".repeat(width);

/** The side text of an Orbi row: cut with `...` at the columns minus the 14 columns before it. */
function side(text: string, columns = W): string {
  const room = columns - 14;
  return text.length > room ? `${text.slice(0, room - 3)}...` : text;
}

/** `text` in lines of at most `width`, broken between words. */
function wrapWords(text: string, width: number): readonly string[] {
  return text.split(" ").reduce<string[]>((lines, word) => {
    const last = lines.at(-1);
    if (last === undefined || last.length + 1 + word.length > width) return [...lines, word];
    return [...lines.slice(0, -1), `${last} ${word}`];
  }, []);
}

/** The rows that a terminal of `columns` shows for `lines`: a wider line wraps onto the next row. */
function rowsAt(lines: readonly string[], columns = W): readonly string[] {
  return lines.flatMap((line) => {
    const characters = Array.from(line);
    const count = Math.max(1, Math.ceil(characters.length / columns));
    return Array.from({ length: count }, (_, row) =>
      characters.slice(row * columns, (row + 1) * columns).join(""),
    );
  });
}

/** The disclaimer as the styled view shows it at the width W. */
const DISCLAIMER_ROWS = wrapWords(DISCLAIMER, W);

const heading = (name: string, width = W): string => `${name} ${rule(width - name.length - 1)}`;

/** The Orbi block's four lines after stripping, for the side lines given. */
/** The header beside the Orbi: whole, or cut at the last whole ` · ` part that fits, then ` ...`. */
function headerSide(text: string, columns = W): string {
  const room = columns - 14;
  if (text.length <= room) return text;
  const name = "criptonlabs agent  ";
  const parts = text.slice(name.length).split(" · ");
  const cuts = parts.map((_, count) => `${name}${parts.slice(0, count).join(" · ")} ...`);
  return cuts.findLast((cut, count) => count > 0 && cut.length <= room) ?? side(text, columns);
}

function orbiLines(state: OrbiState, sides: readonly string[], columns = W): readonly string[] {
  return ROWS[state].map((row, index) => {
    const line = sides[index];
    if (line === undefined) return `  ${row}`.trimEnd();
    // The first side line is the header, cut at a whole part; the others at a character.
    return `  ${row}  ${index === 0 ? headerSide(line, columns) : side(line, columns)}`;
  });
}

function bannerLines(chat: boolean, header = HEADER, ready = READY): readonly string[] {
  return [...orbiLines("idle", chat ? [header, ready, CHAT_HINT] : [header, ready]), rule(W)];
}

type ChosenBy = "rules" | "model" | "you" | "--type";

/** What the plain view's plan lines say, read back from them. */
interface PlanFacts {
  /** The summary's parts, which the styled view joins with ` · `. */
  readonly summary: readonly string[];
  readonly routes: readonly (readonly [string, string])[];
  readonly inputs: readonly (readonly [string, string])[];
  readonly repeat: string;
}

/** The value after `label` in the plain plan line that starts with it. */
function valueOf(lines: readonly string[], label: string): string {
  return (lines.find((line) => line.startsWith(label)) ?? "").slice(label.length);
}

/** `text` split at the first `separator`. */
function pairOf(text: string, separator: string): readonly [string, string] {
  const at = text.indexOf(separator);
  return [text.slice(0, at), text.slice(at + separator.length)];
}

function planFacts(
  id: string,
  chosenBy: ChosenBy,
  inputs: Readonly<Record<string, string>> = {},
  cost?: CostOf,
): PlanFacts {
  const lines = planOf(id, chosenBy, inputs, cost);
  const title = (lines[0] ?? "").slice(`Plan: ${id} (`.length, -1);
  const pairs = valueOf(lines, "Inputs: ");
  return {
    summary: [id, title, valueOf(lines, "Network: "), `chosen by ${chosenBy}`],
    routes: lines.filter((line) => line.startsWith("- ")).map((line) => pairOf(line.slice(2), " ")),
    inputs: pairs === "none" ? [] : pairs.split(", ").map((pair) => pairOf(pair, "=")),
    repeat: valueOf(lines, "Repeat: "),
  };
}

/** The summary's parts joined by ` · `, split at the separators into as few lines as fit. */
function summaryLines(parts: readonly string[], columns: number): readonly string[] {
  return parts
    .reduce<string[]>((lines, part) => {
      const last = lines.at(-1);
      if (last === undefined || `  ${last} · ${part}`.length > columns) return [...lines, part];
      return [...lines.slice(0, -1), `${last} · ${part}`];
    }, [])
    .map((line) => `  ${line}`);
}

/** `pairs` with each name padded to the longest, then two spaces and the value. */
function aligned(pairs: readonly (readonly [string, string])[]): readonly string[] {
  const longest = Math.max(0, ...pairs.map(([name]) => name.length));
  return pairs.map(([name, value]) => `  ${name.padEnd(longest)}  ${value}`);
}

/** The costs in one column when every pair fits; otherwise every cost under its route, indented 4. */
function routeLines(
  routes: readonly (readonly [string, string])[],
  columns: number,
): readonly string[] {
  const lines = aligned(routes);
  if (lines.every((line) => line.length <= columns)) return lines;
  return routes.flatMap(([route, cost]) => [`  ${route}`, `    ${cost}`]);
}

/** The `Plan` section of a turn block: the heading, the summary, a line per route and a line per input. */
function planSection(
  id: string,
  chosenBy: ChosenBy,
  inputs: Readonly<Record<string, string>> = {},
  cost?: CostOf,
  columns = W,
): readonly string[] {
  const facts = planFacts(id, chosenBy, inputs, cost);
  return [
    heading("Plan", Math.min(W, columns)),
    ...summaryLines(facts.summary, columns),
    ...routeLines(facts.routes, columns),
    ...aligned(facts.inputs),
  ];
}

/** The line after the `Cost` section that repeats the plan. */
const repeatLine = (id: string, inputs: Readonly<Record<string, string>> = {}): string =>
  `  Repeat  ${planFacts(id, "rules", inputs).repeat}`;

function blockLines(
  state: OrbiState,
  side: readonly string[],
  plan: readonly string[],
  steps: readonly string[],
): readonly string[] {
  return [...orbiLines(state, [HEADER, ...side]), "", ...plan, ...steps];
}

const FEE_PLAN = planSection("xrpl.fee", "rules");
const FEE_OK = "  ● xrpl_fee: ok";
const FEE_RUNNING = "  ◐ xrpl_fee: running";
const feeDone = (chat: boolean): readonly string[] =>
  blockLines("done", chat ? [FEE_STATUS, NEXT_HINT] : [FEE_STATUS], FEE_PLAN, [FEE_OK]);
const FEE_WORKING_BLOCK = blockLines("working", [FEE_WORKING, WORK_HINT], FEE_PLAN, []);

function answerLines(id: string, mode: "balanced" | "extended" = "balanced"): readonly string[] {
  const lines = answerOf(id, mode).flatMap((block) => block.split("\n"));
  // The answer's lines are written whole; the terminal wraps a wide one.
  return ["", heading("Answer"), ...rowsAt(lines.map((line) => `  ${line}`))];
}

const costSection = (...lines: readonly string[]): readonly string[] => [
  "",
  heading("Cost"),
  ...lines,
];
const END = ["", ...DISCLAIMER_ROWS];
const FEE_REPEAT = ["", repeatLine("xrpl.fee")];
/** The prepare-payment turn's `Repeat` line is whole, so the terminal wraps it. */
const PREPARE_REPEAT = ["", ...rowsAt([repeatLine("xrpl.prepare_payment", PAYMENT)])];
const FEE_REST = [
  ...answerLines("xrpl.fee"),
  ...costSection("  1 request · no charge"),
  ...FEE_REPEAT,
  ...END,
];
const NO_REQUEST_END = [...costSection("  No API requests."), ...END];

/** A receipt line: the path, dots to the width with a space on each side, and the cost. */
function receipt(path: string, cost: string): string {
  const dots = W - 2 - path.length - cost.length - 2;
  return dots < 3 ? `  ${path} ${cost}` : `  ${path} ${".".repeat(dots)} ${cost}`;
}

const total = (label: string, value: string): string => `  ${label.padEnd(21)}${value}`;

function frameLines(ids: readonly string[], highlighted: number): readonly string[] {
  const rows = ids.flatMap((id, index) => {
    const type = typeOf(id);
    const mark = index === highlighted ? "› " : "  ";
    const routes = type.plan.flatMap((step) => step.routes);
    return [
      `${mark}${index + 1}  ${type.title} · ${type.network}`,
      ...routes.map((route) => `       ${route} free (daily quota)`),
    ];
  });
  const none = highlighted === ids.length ? "›    None of these" : "     None of these";
  return [`${MENU_HEADING}  ↑↓ move · 1-${ids.length} · enter · esc`, ...rows, none];
}

const TIE_IDS = ["xrpl.network_health", "solana.network_health"];
const chosenLine = (id: string, number: number): string =>
  `${MENU_HEADING} › ${number}  ${typeOf(id).title}`;
const NONE_LINE = `${MENU_HEADING} › none`;

/** The lines without the empty ones at the end, where the cursor waits. */
function trimmed(lines: readonly string[]): readonly string[] {
  const last = lines.findLastIndex((line) => line !== "");
  return lines.slice(0, last + 1);
}

/** The lines from the first one equal to `run[0]`, as many as `run` has; none when it is missing. */
function windowOf(lines: readonly string[], run: readonly string[]): readonly string[] {
  const start = lines.findIndex(
    (_, index) => lines.slice(index, index + run.length).join("\n") === run.join("\n"),
  );
  const at = start === -1 ? lines.indexOf(run[0] ?? "") : start;
  return at === -1 ? [] : lines.slice(at, at + run.length);
}

const count = (lines: readonly string[], line: string): number =>
  lines.filter((candidate) => candidate === line).length;

/** The screen when the agent sent its API request number `index`. */
const atRequest = (result: StyledResult, index: number): readonly string[] =>
  linesOf(result.shown.slice(0, result.shownAtRequest[index]));

/** The screen when the script's input number `index` was written. */
const atInput = (result: StyledResult, index: number): readonly string[] =>
  linesOf(result.shown.slice(0, result.shownAtInput[index]));

const cursorUps = (text: string): readonly string[] => text.match(CURSOR_UP) ?? [];

/** Raw mode only while a menu was open, the cursor shown, no listener left on the input and the input paused. */
function expectRestored(result: StyledResult, rawMode: readonly boolean[]): void {
  expect(result.rawMode).toEqual(rawMode);
  const hidden = result.raw.lastIndexOf(HIDE_CURSOR);
  expect(hidden === -1 || result.raw.lastIndexOf(SHOW_CURSOR) > hidden).toBe(true);
  for (const event of ["data", "end", "close", "readable", "keypress"]) {
    expect(result.input.listenerCount(event)).toBe(0);
  }
  // An input that ended has nothing more to read; any other is paused, so the process can exit.
  expect(result.input.readableEnded || result.input.isPaused()).toBe(true);
}

/** The line of the `Plan` heading in a screen; the turn block's Orbi rows are 5 to 2 lines above it. */
function planAt(lines: readonly string[], nth = 0, width = W): number {
  const plan = heading("Plan", width);
  return lines.flatMap((line, index) => (line === plan ? [index] : []))[nth] ?? -1;
}

/** Whether the Orbi row 1 of the block whose `Plan` heading is `plan` is painted as `state`. */
function rowPainted(screen: readonly string[], plan: number, state: OrbiState): boolean {
  const [, row1 = "", row2 = ""] = orbiRows(state, "truecolor");
  return (
    (screen[plan - 4]?.startsWith(`  ${row1}`.trimEnd()) ?? false) &&
    (screen[plan - 3]?.startsWith(`  ${row2}`.trimEnd()) ?? false)
  );
}

/** An LLM key and an OpenRouter route whose model answers in turn. */
function modelAnswers(...answers: readonly (() => Response)[]): Routes {
  process.env["LLM_API_KEY"] = FAKE_KEY;
  return llmRoute(OPENROUTER_CHAT, ...answers);
}

async function useLocalLlm(...answers: readonly Reply[]): Promise<void> {
  const { baseURL } = await startLlm(...answers);
  Object.assign(process.env, { LLM_BASE_URL: baseURL, LLM_API_KEY: FAKE_KEY });
}

/** The answers of one route, one per request, in order. */
function inOrder(...answers: readonly Answer[]): Answer {
  const pending = [...answers];
  return (request) => {
    const reply = pending.shift();
    if (reply === undefined) throw new Error("Unexpected request");
    return reply(request);
  };
}

function unreachable(): Response {
  throw new TypeError("fetch failed");
}

// Payments from a throwaway wallet generated in memory for one test; never written, logged or funded.
function enablePayments(wsUrl: string): void {
  Object.assign(process.env, {
    CRIPTON_TIER: "pro",
    CRIPTON_MAX_PER_CALL: "0.08",
    CRIPTON_SESSION_BUDGET: "0.50",
    CRIPTON_XRPL_PAYER_SEED: Wallet.generate().seed,
    CRIPTON_XRPL_WS_URL: wsUrl,
  });
}

function summaryRoute(units: Readonly<Record<string, string>>): Routes {
  const pockets = Object.entries(units).map(([denomination, remaining]) => ({
    denomination,
    remaining,
    oldest_lot_expires_at: null,
  }));
  const summary = {
    pockets,
    lots: [],
    usage: [],
    usage_truncated: false,
    usage_complete_from: "2026-09-08",
    meta: { as_of: "2026-10-06T12:00:03.000Z", age_seconds: 0, cache: "miss", stale: false },
  };
  return { [SUMMARY_URL]: json(summary) };
}

/** A handle on the run, given by `ready`, for a fake answer that acts while its request is in flight. */
function runHandle(): { setup: Pick<StyledSetup, "ready">; get: () => StyledRun } {
  let run: StyledRun | undefined;
  return {
    setup: { ready: (given) => void (run = given) },
    get: () => {
      if (run === undefined) throw new Error("The run has not started");
      return run;
    },
  };
}

/** An answer that asks for the stop while its request is in flight and answers a tick later. */
function stoppingAnswer(
  controller: AbortController,
  answer: Answer,
  seenAtStop: string[],
  run: () => StyledRun,
): Answer {
  return async (request) => {
    controller.abort();
    await delay(5);
    seenAtStop.push(run().shown());
    return answer(request);
  };
}

/** [5.4b] An answer that fires the interrupts while its request is in flight and answers a tick later. */
function interruptingAnswer(interrupts: FakeInterrupts, answer: Answer): Answer {
  return async (request) => {
    interrupts.fire();
    await delay(5);
    return answer(request);
  };
}

/** [5.4b] The recorded price index, read once; the first read fires the interrupts while it is in flight. */
function interruptingIndex(interrupts: FakeInterrupts): Answer {
  let reads = 0;
  return async () => {
    reads += 1;
    if (reads === 1) interrupts.fire();
    await delay(5);
    return Response.json(priceIndexBody());
  };
}

describe("Interactive turn", () => {
  it("Interactive turn: the banner, the question, the done block, the answer, the cost and the disclaimer last", async () => {
    installFetch(FEE_ROUTE);
    const result = await runStyled(["xrpl fee now"]);
    const lines = trimmed(result.lines);
    const banner = bannerLines(false);
    const turn = [...feeDone(false), ...FEE_REST];
    const question = lines.indexOf("ask  xrpl fee now");

    expect(lines.slice(0, banner.length)).toEqual(banner);
    expect(question).toBeGreaterThanOrEqual(banner.length);
    expect(lines.slice(banner.length, question).filter((line) => line !== "")).toEqual([]);
    expect(lines.slice(-turn.length)).toEqual(turn);
    // One empty line between the question and the turn block.
    expect(lines.slice(question + 1, question + 3)).toEqual(["", turn[0]]);
    expect(result.out).toBe("");
    expect(result.err).toBe("");
    expect(result.code).toBe(0);
  });

  it("Interactive turn: while the step runs, the block shows the working Orbi, the step and its tool", async () => {
    installFetch(FEE_ROUTE);
    const result = await runStyled(["xrpl fee now"]);
    const during = atRequest(result, 0);
    const screen = screenOf(result.shown.slice(0, result.shownAtRequest[0]));

    expect(windowOf(during, [...FEE_WORKING_BLOCK, FEE_RUNNING])).toEqual([
      ...FEE_WORKING_BLOCK,
      FEE_RUNNING,
    ]);
    expect(rowPainted(screen, planAt(during), "working")).toBe(true);
    expect(rowPainted(result.screen, planAt(result.lines), "done")).toBe(true);
  });
});

describe("Start banner", () => {
  it("[5.4a] Start banner: a chat on both networks", async () => {
    const result = await runStyled([]);

    expect(result.lines.slice(0, 5)).toEqual(bannerLines(true));
    expect(rowPainted(result.screen, 5, "idle")).toBe(true);
    expect(result.lines).toContain("ask  ");
    expect(result.code).toBe(0);
  });

  it("[5.4a] Start banner: --profile market names XRPL only", async () => {
    const result = await runStyled(["--profile", "market"]);
    const header = "criptonlabs agent  xrpl · free tier · market · balanced";

    expect(result.lines.slice(0, 5)).toEqual(
      bannerLines(true, header, "Ready. Ask me about XRPL."),
    );
    expect(result.code).toBe(0);
  });
});

describe("[5.4a] Chat hints name the commands", () => {
  const READY_ES = "Listo. Pregúntame sobre XRPL y Solana.";
  const CHAT_HINT_ES = "/help para los comandos · Ctrl+D para salir";
  const NEXT_HINT_ES = "Haz otra pregunta, /help, o Ctrl+D para salir";

  it("[5.4a] Chat hints name the commands: the banner's hint, then the hint after the turn", async () => {
    installFetch(FEE_ROUTE);
    const result = await runStyled([], ["xrpl fee now"]);
    const done = orbiLines("done", [HEADER, FEE_STATUS, NEXT_HINT]);

    expect(result.lines.slice(0, 5)).toEqual([
      ...orbiLines("idle", [HEADER, READY, "/help for commands · Ctrl+D to quit"]),
      rule(W),
    ]);
    expect(windowOf(result.lines, done)).toEqual(done);
    expect(result.code).toBe(0);
  });

  it("[5.4a] Chat hints name the commands: with AGENT_LANGUAGE=es, the Spanish ready status and hints, the same header", async () => {
    process.env.AGENT_LANGUAGE = "es";
    installFetch(FEE_ROUTE);
    const result = await runStyled([], ["xrpl fee now"]);
    const done = orbiLines("done", [HEADER, FEE_STATUS, NEXT_HINT_ES]);

    expect(result.lines.slice(0, 5)).toEqual([
      ...orbiLines("idle", [HEADER, READY_ES, CHAT_HINT_ES]),
      rule(W),
    ]);
    expect(windowOf(result.lines, done)).toEqual(done);
    expect(result.code).toBe(0);
  });
});

describe("Mascot states", () => {
  it("[5.2b] [5.4a] Mascot states: idle banner, working blocks, done after an answer, idle after a failure, no block without a type", async () => {
    installFetch({ [`${XRPL_API}/fee`]: inOrder(json(FEE), unreachable) });
    const result = await runStyled([], ["xrpl fee now", "xrpl fee now", NO_MATCH]);
    const { lines, screen } = result;
    const first = planAt(lines, 0);
    const second = planAt(lines, 1);

    expect(rowPainted(screen, 5, "idle")).toBe(true);
    for (const index of [0, 1]) {
      const during = atRequest(result, index);
      const plan = planAt(during, index);
      expect(
        rowPainted(screenOf(result.shown.slice(0, result.shownAtRequest[index])), plan, "working"),
      ).toBe(true);
    }
    expect(lines.slice(first - 5, first - 1)).toEqual(
      orbiLines("done", [HEADER, FEE_STATUS, NEXT_HINT]),
    );
    expect(rowPainted(screen, first, "done")).toBe(true);
    expect(lines[second - 5]).toBe(orbiLines("idle", [HEADER])[0]);
    expect(rowPainted(screen, second, "idle")).toBe(true);
    expect(lines.filter((line) => line.startsWith("  ○ xrpl_fee: "))).toHaveLength(1);
    expect(planAt(lines, 2)).toBe(-1);
    // [5.2b] The third turn finds no type: the chat's no-candidate block, as notes (D7).
    expect(windowOf(trimmedRows(result.shown), noCandidateBlock(true))).toEqual(
      noCandidateBlock(true),
    );
    expect(linesOf(result.shown)).not.toContain(`  ${NO_CANDIDATE}`);
    expect(result.code).toBe(0);
  });
});

describe("Live block redrawn in place", () => {
  it("Live block redrawn in place: the working block, then back to its first line and the done block over it", async () => {
    installFetch(FEE_ROUTE);
    const result = await runStyled(["xrpl fee now"], [], { rows: 40 });
    const done = feeDone(false);
    // The block's first line: the Orbi row above the `Plan` heading, which no redraw moves.
    const ups = cursorUpsFrom(result.shown, planAt(result.lines) - 5);

    // Each redraw goes back up exactly as many lines as the block has written since it started.
    expect(ups.length).toBeGreaterThan(0);
    expect(ups.filter(({ up, written }) => up !== written)).toEqual([]);
    expect(count(result.lines, heading("Plan"))).toBe(1);
    expect(result.lines.filter((line) => line.includes("Working"))).toEqual([]);
    expect(windowOf(result.lines, done)).toEqual(done);
    expect(atRequest(result, 0)).toContain(FEE_WORKING_BLOCK[1]);
    expect(atRequest(result, 0)).toContain(FEE_RUNNING);
    expect(result.code).toBe(0);
  });
});

describe("Block taller than the terminal is appended", () => {
  it.each([
    { name: "8 rows", rows: 8 },
    { name: "no rows", rows: null },
  ])("Block taller than the terminal is appended: $name", async ({ rows }) => {
    installFetch(FEE_ROUTE);
    const result = await runStyled(["xrpl fee now"], [], { rows });
    const appended = [...FEE_WORKING_BLOCK, FEE_OK, `  ${FEE_STATUS}`, "", heading("Answer")];

    expect(cursorUps(result.shown)).toEqual([]);
    expect(windowOf(result.lines, appended)).toEqual(appended);
    expect(result.lines.filter((line) => line.startsWith("  ◐"))).toEqual([]);
    expect(result.code).toBe(0);
  });
});

describe("Typed text makes the block final", () => {
  it("Typed text makes the block final: no redraw after it, the step's end appended, the line dropped", async () => {
    const handle = runHandle();
    const typedAt: number[] = [];
    // Typed once, during the first request only, so that a line read as a question cannot loop.
    const typing: Answer = () => {
      if (typedAt.length === 0) {
        typedAt.push(handle.get().shown().length);
        handle.get().type("xrpl fee now");
      }
      return Response.json(FEE);
    };
    installFetch({ [`${XRPL_API}/fee`]: typing });
    const result = await runStyled([], ["xrpl fee now"], handle.setup);
    const appended = ["xrpl fee now", FEE_OK, `  ${FEE_STATUS}`];

    expect(cursorUps(result.shown.slice(typedAt[0]))).toEqual([]);
    expect(windowOf(result.lines, appended)).toEqual(appended);
    expect(apiPaths()).toEqual(["/v1/xrpl/fee"]);
    expect(count(result.lines, heading("Plan"))).toBe(1);
    expect(result.code).toBe(0);
  });
});

describe("Terminal escapes from the API are not run", () => {
  const csi = String.fromCodePoint(0x9b);
  const override = String.fromCodePoint(0x202e);
  const band = `low${ESC}[2J${ESC}]52;c;aGk=${String.fromCodePoint(7)}${csi}31m${override}x`;
  const allowed = new Set(expectedUiSequences());

  it.each([
    { mode: "balanced", argv: ["xrpl fee now"] },
    { mode: "extended", argv: ["--mode", "extended", "xrpl fee now"] },
  ])("Terminal escapes from the API are not run: $mode", async ({ argv }) => {
    installFetch({
      [`${XRPL_API}/fee`]: json({ ...FEE, congestion: { ...(FEE.congestion as Json), band } }),
    });
    const result = await runStyled(argv);
    const sequences = sequencesOf(result.raw);
    const text = result.lines.join("\n");

    expect(
      sequences.filter((sequence) => !allowed.has(sequence) && !ONE_CURSOR_UP.test(sequence)),
    ).toEqual([]);
    expect(escapeCount(result.raw)).toBe(sequences.length);
    for (const character of [csi, override, String.fromCodePoint(7)]) {
      expect(result.raw).not.toContain(character);
    }
    expect(text).toContain("\\u009b");
    expect(text).toContain("\\u202e");
    expect(result.code).toBe(0);
  });
});

describe("Option chosen in a terminal", () => {
  it.each([
    { name: "the down arrow and Enter", keys: [KEY.down, KEY.enter] },
    { name: "the digit 2 and Enter", keys: [KEY.digit(2), KEY.enter] },
  ])("Option chosen in a terminal: $name", async ({ keys }) => {
    installFetch({ ...SOLANA_HEALTH_ROUTE, ...modelAnswers(choosesNone) });
    const result = await runStyled([TIE], keys);
    const first = frameLines(TIE_IDS, 0);
    const moved = frameLines(TIE_IDS, 1);

    expect(windowOf(atInput(result, 0), first)).toEqual(first);
    expect(windowOf(atInput(result, 1), moved)).toEqual(moved);
    expect(result.lines).toContain(chosenLine("solana.network_health", 2));
    const plan = planSection("solana.network_health", "you");
    expect(windowOf(result.lines, plan)).toEqual(plan);
    expect(apiPaths()).toEqual(["/v1/solana/health"]);
    expectRestored(result, [true, false]);
    expect(result.code).toBe(0);
  });
});

describe("Digit that is no option", () => {
  it("Digit that is no option: the highlight stays, and the first option runs", async () => {
    installFetch(XRPL_HEALTH_ROUTE);
    const result = await runStyled([TIE], [KEY.digit(5), KEY.enter]);
    const first = frameLines(TIE_IDS, 0);

    expect(windowOf(atInput(result, 1), first)).toEqual(first);
    expect(result.lines).toContain(chosenLine("xrpl.network_health", 1));
    expect(apiPaths()).toEqual(["/v1/xrpl/network/health"]);
    expect(result.code).toBe(0);
  });
});

describe("Menu left without a choice", () => {
  it.each([
    { name: "Esc", keys: [KEY.esc], cancelled: 1 },
    { name: "None of these reached with the up arrow", keys: [KEY.up, KEY.enter], cancelled: 0 },
    { name: "Ctrl+C", keys: [KEY.ctrlC], cancelled: 1 },
    { name: "the end of the input", keys: [], cancelled: 0 },
  ])("[5.4b] Menu left without a choice: $name", async ({ keys, cancelled }) => {
    const result = await runStyled([TIE], keys);

    expect(apiRequests()).toEqual([]);
    expect(trimmed(result.lines).slice(-NO_REQUEST_END.length)).toEqual(NO_REQUEST_END);
    // Every close of the menu writes its closing line (D7), before any line of the turn's end.
    expect(count(result.lines, NONE_LINE)).toBe(1);
    // Esc and Ctrl+C give `cancel`: the note `Cancelled.` (D2).
    expect(count(trimmedRows(result.shown), CANCELLED_NOTE)).toBe(cancelled);
    expectRestored(result, [true, false]);
    expect(result.code).toBe(2);
  });

  it("Menu left without a choice: None of these is highlighted after the up arrow", async () => {
    const result = await runStyled([TIE], [KEY.up, KEY.enter]);
    const none = frameLines(TIE_IDS, 2);

    expect(windowOf(atInput(result, 1), none)).toEqual(none);
    expect(result.code).toBe(2);
  });

  it.each([
    { name: "Esc", keys: [KEY.esc], cancelled: 1 },
    { name: "None of these", keys: [KEY.up, KEY.enter], cancelled: 0 },
    { name: "Ctrl+C", keys: [KEY.ctrlC], cancelled: 1 },
  ])("[5.4b] Menu left without a choice: in a chat, $name", async ({ keys, cancelled }) => {
    installFetch(FEE_ROUTE);
    const result = await runStyled([], [TIE, ...keys, "xrpl fee now"]);
    const last = [...DISCLAIMER_ROWS, "ask  "];

    // The chat goes on to the next question, which is answered.
    expect(apiPaths()).toEqual(["/v1/xrpl/fee"]);
    expect(trimmed(result.lines).slice(-last.length)).toEqual(last);
    expect(count(trimmedRows(result.shown), CANCELLED_NOTE)).toBe(cancelled);
    expectRestored(result, [true, false]);
    expect(result.code).toBe(0);
  });
});

describe("Menu taller than the terminal", () => {
  it("Menu taller than the terminal: each move and the closing line are appended", async () => {
    installFetch(SOLANA_HEALTH_ROUTE);
    const result = await runStyled([TIE], [KEY.down, KEY.enter], { rows: 6 });
    const title = typeOf("solana.network_health").title;
    const appended = [
      ...frameLines(TIE_IDS, 0),
      `› 2  ${title}`,
      chosenLine("solana.network_health", 2),
    ];

    expect(cursorUps(result.shown)).toEqual([]);
    expect(windowOf(result.lines, appended)).toEqual(appended);
    expect(apiPaths()).toEqual(["/v1/solana/health"]);
    expect(result.code).toBe(0);
  });
});

describe("Prepared payment chosen by the model is not run: in a terminal", () => {
  const frame = frameLines(["xrpl.prepare_payment"], 0);

  it("[5.2b] Prepared payment chosen by the model is not run: Enter runs it, chosen by you, after its optional prompts", async () => {
    await useLocalLlm(chooses("xrpl.prepare_payment", PAYMENT));
    installFetch(PREPARE_ROUTES);
    const result = await runStyled([MOVE], [KEY.enter, ...SKIP_PREPARE_OPTIONAL]);

    expect(windowOf(atInput(result, 0), frame)).toEqual(frame);
    expect(optionalAsked(result)).toEqual(PREPARE_OPTIONAL_PROMPTS);
    const plan = planSection("xrpl.prepare_payment", "you", PAYMENT);
    expect(windowOf(result.lines, plan)).toEqual(plan);
    expect(apiPaths()).toEqual(["/v1/xrpl/payment-readiness", "/v1/xrpl/fee"]);
    expect(result.code).toBe(0);
  });

  it("Prepared payment chosen by the model is not run: Esc sends nothing", async () => {
    await useLocalLlm(chooses("xrpl.prepare_payment", PAYMENT));
    const result = await runStyled([MOVE], [KEY.esc]);

    expect(windowOf(atInput(result, 0), frame)).toEqual(frame);
    expect(apiRequests()).toEqual([]);
    expect(result.code).toBe(2);
  });
});

describe("Question with no candidate in a terminal", () => {
  it("[5.2b] Question with no candidate in a terminal: the no-LLM note, then the command line's block, no menu, no request", async () => {
    const result = await runStyled([NO_MATCH]);
    const rows = trimmedRows(result.shown);
    const block = noCandidateBlock(false);

    expect(linesOf(result.shown)).toContain(`  ${NO_LLM_LINE}`);
    expect(windowOf(rows, block)).toEqual(block);
    // The no-LLM line comes before the block (D-OP7 C).
    expect(rows.indexOf(NO_LLM_LINE)).toBeLessThan(rows.indexOf(EN.text("noCandidate")));
    expect(rows).not.toContain(NO_CANDIDATE);
    expect(result.lines.filter((line) => line.startsWith(MENU_HEADING))).toEqual([]);
    expect(trimmed(result.lines).slice(-NO_REQUEST_END.length)).toEqual(NO_REQUEST_END);
    expect(seen.requests).toEqual([]);
    expect(result.rawMode).toEqual([]);
    expect(result.code).toBe(2);
  });
});

describe("Missing input asked in a terminal", () => {
  // Throwaway addresses generated in memory.
  const address = Wallet.generate().classicAddress;
  const badAddress = `${address.slice(0, -1)}${address.endsWith("a") ? "b" : "a"}`;
  const summaryPath = `/v1/xrpl/account/${address}/summary`;

  it("Missing input asked in a terminal: asked again after a checksum that fails", async () => {
    installFetch({ [`${API}${summaryPath}`]: json(recorded("xrpl", "account_summary")) });
    const result = await runStyled([NO_ADDRESS], [badAddress, address]);

    expect(result.lines.filter((line) => line.startsWith(ADDRESS_PROMPT))).toEqual([
      `${ADDRESS_PROMPT}${badAddress}`,
      `${ADDRESS_PROMPT}${address}`,
    ]);
    expect(result.lines).toContain(`  address  ${address}`);
    expect(apiPaths()).toEqual([summaryPath]);
    expect(result.rawMode).toEqual([]);
    expect(result.code).toBe(0);
  });

  it.each([
    { name: "Ctrl+C", inputs: [CTRL_C], heard: true },
    { name: "Esc then Enter", inputs: [ESC], heard: false },
    { name: "/cancel", inputs: ["/cancel"], heard: false },
    { name: "the end of the input", inputs: [], heard: false },
  ])("[5.4b] Missing input left in a terminal with colors: $name", async ({ inputs, heard }) => {
    const result = await runStyled([NO_ADDRESS], inputs);

    // The agent heard the Ctrl+C: it did not wait for the end of the input.
    expect(result.interrupts.heard > 0).toBe(heard);
    expect(result.lines.filter((line) => line.startsWith(ADDRESS_PROMPT.trimEnd()))).toHaveLength(
      1,
    );
    expect(seen.requests).toEqual([]);
    expect(result.rawMode).toEqual([]);
    expect(result.code).toBe(2);
  });
});

describe("Chat in a terminal", () => {
  it("Chat in a terminal: two questions, then the end of the input", async () => {
    installFetch(FEE_ROUTE);
    const result = await runStyled([], ["xrpl fee now", "xrpl fee now"]);

    expect(count(result.lines, "ask  xrpl fee now")).toBe(2);
    expect(count(result.lines, heading("Plan"))).toBe(2);
    expect(apiPaths()).toEqual(["/v1/xrpl/fee", "/v1/xrpl/fee"]);
    expectRestored(result, []);
    expect(result.code).toBe(0);
  });

  it("[5.4b] Chat in a terminal: Ctrl+C at the chat prompt ends the chat", async () => {
    installFetch(FEE_ROUTE);
    const result = await runStyled([], ["xrpl fee now", CTRL_C, "xrpl fee now"]);

    expect(result.interrupts.heard).toBeGreaterThan(0);
    expect(apiPaths()).toEqual(["/v1/xrpl/fee"]);
    expectRestored(result, []);
    expect(result.code).toBe(0);
  });
});

describe("One reader in a terminal", () => {
  it("One reader in a terminal: the menu's digit is never a question, and a line typed during a step is dropped", async () => {
    const handle = runHandle();
    const listeners: number[][] = [];
    const watching: Answer = () => {
      const { input } = handle.get();
      listeners.push([
        input.listenerCount("data"),
        input.listenerCount("line"),
        input.listenerCount("keypress"),
      ]);
      handle.get().type("xrpl fee now");
      return Response.json(recorded("solana", "network_health"));
    };
    installFetch({ [`${SOLANA_API}/health`]: watching, ...FEE_ROUTE });
    interfaces.length = 0;
    const result = await runStyled(
      [],
      [TIE, KEY.digit(2), KEY.enter, "xrpl fee now"],
      handle.setup,
    );

    expect(apiPaths()).toEqual(["/v1/solana/health", "/v1/xrpl/fee"]);
    expect(count(result.lines, heading("Plan"))).toBe(2);
    expect(listeners).toEqual([[1, 0, 0]]);
    expect(interfaces).toEqual([]);
    expect(result.code).toBe(0);
  });
});

describe("Ctrl+C during a step", () => {
  it("Ctrl+C during a step: the step ends, the turn is printed whole, and the chat ends", async () => {
    const controller = new AbortController();
    const handle = runHandle();
    const atStop: string[] = [];
    installFetch({
      [`${XRPL_API}/fee`]: stoppingAnswer(controller, json(FEE), atStop, handle.get),
    });
    const result = await runStyled([], ["xrpl fee now", "xrpl fee now"], {
      stop: controller,
      ...handle.setup,
    });
    const stopping = linesOf(atStop[0] ?? "");

    expect(stopping.filter((line) => line.endsWith(`  ${STOPPING}`))).toHaveLength(1);
    expect(stopping).toContain(`${FEE_RUNNING} · stopping after this step`);
    expect(result.lines).toContain(FEE_OK);
    expect(trimmed(result.lines).slice(-FEE_REST.length)).toEqual(FEE_REST);
    expect(apiPaths()).toEqual(["/v1/xrpl/fee"]);
    expectRestored(result, []);
    expect(result.code).toBe(0);
  });

  it("Ctrl+C during a step: a command-line question exits with 0 and its answer", async () => {
    const controller = new AbortController();
    const handle = runHandle();
    installFetch({ [`${XRPL_API}/fee`]: stoppingAnswer(controller, json(FEE), [], handle.get) });
    const result = await runStyled(["xrpl fee now"], [], { stop: controller, ...handle.setup });

    expect(trimmed(result.lines).slice(-FEE_REST.length)).toEqual(FEE_REST);
    expect(result.code).toBe(0);
  });

  it("Ctrl+C during a step: a signed request completes and the receipt lists it", async () => {
    const node = await startNode();
    enablePayments(node.url);
    const controller = new AbortController();
    const handle = runHandle();
    const paid = stoppingAnswer(controller, settled(FEE), [], handle.get);
    installFetch({ ...indexRoute(), ...xrplPaidRoute(PRO_FEE, paid, "0.0727") });
    const result = await runStyled(["xrpl fee now"], [], { stop: controller, ...handle.setup });

    expect(signedRequests("/v1/pro/xrpl/fee")).toHaveLength(1);
    expect(result.lines).toContain(receipt("/v1/pro/xrpl/fee", "paid 0.0727 RLUSD on xrpl:0"));
    expect(result.lines).toContain(FEE_OK.replace("ok", "ok (paid 0.0727 RLUSD on xrpl:0)"));
    expect(trimmed(result.lines).at(-1)).toBe(DISCLAIMER_ROWS.at(-1));
    expect(result.code).toBe(0);
  });
});

/** The prepare-payment turn on the pro tier, both requests paid within the caps. */
async function paidPrepare(setup: StyledSetup = {}): Promise<StyledResult> {
  const node = await startNode();
  enablePayments(node.url);
  installFetch({
    ...indexRoute(),
    ...xrplPaidRoute(PRO_READINESS, settled(READINESS_DATA), "0.0613"),
    ...xrplPaidRoute(PRO_FEE, settled(FEE), "0.0727"),
  });
  return expectPrepareOptionalAsked(
    await runStyled([PREPARE_QUESTION], SKIP_PREPARE_OPTIONAL, setup),
  );
}

/** The prepare-payment turn on the pro tier, both requests paid with prepaid credits. */
async function creditsPrepare(): Promise<StyledResult> {
  Object.assign(process.env, { CRIPTON_TIER: "pro", CRIPTON_CREDITS_TOKEN: fakeCreditToken() });
  installFetch({
    ...indexRoute(),
    ...summaryRoute({ EUR: "0.3", USD: "5" }),
    [PRO_READINESS]: onCredits(READINESS_DATA, "EUR=0.25;USD=5"),
    [PRO_FEE]: onCredits(FEE, "EUR=0.1;USD=5"),
  });
  return expectPrepareOptionalAsked(await runStyled([PREPARE_QUESTION], SKIP_PREPARE_OPTIONAL));
}

/** The prepare-payment turn on the free tier: its plan's summary is wider than W, so it is split. */
async function freePrepare(columns = W): Promise<StyledResult> {
  installFetch(PREPARE_ROUTES);
  return expectPrepareOptionalAsked(
    await runStyled([PREPARE_QUESTION], SKIP_PREPARE_OPTIONAL, { columns }),
  );
}

/** The last `Done` status: the side line of a done Orbi, or the line appended after the steps. */
function doneStatus(result: StyledResult): string | undefined {
  return linesOf(result.shown).findLast((line) => line.includes("  Done · "));
}

describe("Cost receipt", () => {
  it("[5.2b] Cost receipt: a turn paid within the caps", async () => {
    const result = await paidPrepare();
    const cost = [
      ...costSection(
        receipt("/v1/pro/xrpl/payment-readiness", "paid 0.0613 RLUSD on xrpl:0"),
        receipt("/v1/pro/xrpl/fee", "paid 0.0727 RLUSD on xrpl:0"),
        `  ${rule(W - 2)}`,
        total("Paid", "0.134 RLUSD"),
        total("Session budget left", "0.366"),
      ),
      ...PREPARE_REPEAT,
      ...END,
    ];

    expect(signedRequests()).toHaveLength(2);
    expect(trimmed(result.lines).slice(-cost.length)).toEqual(cost);
    expect(result.code).toBe(0);
  });

  it("[5.2b] Cost receipt: a turn paid with prepaid credits", async () => {
    const result = await creditsPrepare();
    const cost = [
      ...costSection(
        receipt("/v1/pro/xrpl/payment-readiness", "prepaid credits"),
        receipt("/v1/pro/xrpl/fee", "prepaid credits"),
        `  ${rule(W - 2)}`,
        total("Credits spent", "EUR 0.2"),
        total("Credits left", "EUR 0.1, USD 5"),
      ),
      ...PREPARE_REPEAT,
      ...END,
    ];

    expect(trimmed(result.lines).slice(-cost.length)).toEqual(cost);
    expect(result.code).toBe(0);
  });

  it("Cost receipt: a free turn shows one line", async () => {
    installFetch(FEE_ROUTE);
    const result = await runStyled(["xrpl fee now"]);

    expect(trimmed(result.lines).slice(-(6 + DISCLAIMER_ROWS.length))).toEqual([
      ...costSection("  1 request · no charge"),
      ...FEE_REPEAT,
      ...END,
    ]);
    expect(result.lines.filter((line) => line.includes("Paid"))).toEqual([]);
  });
});

describe("Terminal with 16 colors", () => {
  it.each([4, 8])("Terminal with 16 colors: a depth of %i", async (depth) => {
    installFetch(FEE_ROUTE);
    const truecolor = await runStyled(["xrpl fee now"]);
    seen.requests.length = 0;
    const basic = await runStyled(["xrpl fee now"], [], { depth });

    expect(basic.raw).not.toMatch(/[34]8;2;/u);
    expect(basic.raw).toContain(fgOf("basic", "brand"));
    expect(truecolor.raw).toContain(fgOf("truecolor", "brand"));
    expect(basic.lines).toEqual(truecolor.lines);
    expect(basic.code).toBe(0);
  });
});

describe("No color with NO_COLOR", () => {
  it.each([
    { name: "NO_COLOR=1", forceColor: undefined },
    { name: "NO_COLOR=1 beside FORCE_COLOR=3", forceColor: "3" },
  ])("No color with NO_COLOR: $name", async ({ forceColor }) => {
    vi.stubEnv("NO_COLOR", "1");
    vi.stubEnv("FORCE_COLOR", forceColor);
    installFetch(SOLANA_HEALTH_ROUTE);
    const result = await runStyled([TIE], ["2"]);

    expect(result.raw).toBe("");
    expect(seen.err).toEqual([
      NO_LLM_LINE,
      optionLine(1, "xrpl.network_health"),
      optionLine(2, "solana.network_health"),
      OPTION_PROMPT,
      ...planOf("solana.network_health", "you"),
      "solana_network_health: ok",
    ]);
    expect(`${result.out}\n${result.err}`).not.toContain(ESC);
    expect(result.rawMode).toEqual([]);
    expect(result.code).toBe(0);
  });
});

describe("Width from the terminal", () => {
  it("Width from the terminal: 50 columns give rules of 50", async () => {
    installFetch(FEE_ROUTE);
    const result = await runStyled(["xrpl fee now"], [], { columns: 50 });

    expect(result.lines[0]).toBe(`  ${ROWS.idle[0]}  ${HEADER.slice(0, 33)}...`);
    expect(result.lines[4]).toBe(rule(50));
    for (const name of ["Plan", "Answer", "Cost"])
      expect(result.lines).toContain(heading(name, 50));
    expect(trimmed(result.lines).slice(-3)).toEqual(wrapWords(DISCLAIMER, 50).slice(-3));
    expect(result.code).toBe(0);
  });
});

describe("Live block within the columns", () => {
  const feeAt = (columns: number) => (): Promise<StyledResult> => {
    installFetch(FEE_ROUTE);
    return runStyled(["xrpl fee now"], [], { columns });
  };
  const chatFee = (): Promise<StyledResult> => {
    installFetch(FEE_ROUTE);
    return runStyled([], ["xrpl fee now"]);
  };

  it.each([
    { name: "the fee turn at 72 columns", columns: 72, live: true, run: feeAt(72) },
    { name: "the fee turn at 80 columns", columns: 80, live: true, run: feeAt(80) },
    { name: "a chat turn at 72 columns", columns: 72, live: true, run: chatFee },
    { name: "the fee turn at 50 columns", columns: 50, live: true, run: feeAt(50) },
    {
      name: "a paid prepare-payment turn at 72 columns",
      columns: 72,
      live: true,
      run: () => paidPrepare(),
    },
    {
      name: "a prepare-payment turn at 48 columns",
      columns: 48,
      live: false,
      run: () => freePrepare(48),
    },
  ])("[5.2b] Live block within the columns: $name", async ({ columns, live, run }) => {
    const result = await run();
    const start = planAt(result.lines, 0, Math.min(W, columns)) - 5;

    // Every line that a redraw goes back over fits the columns, so the redraw lands on the block's first row.
    expect(start).toBeGreaterThanOrEqual(0);
    expect(cursorUps(result.shown).length > 0).toBe(live);
    expect(liveLinesWiderThan(result.shown, columns)).toEqual([]);
    expect(
      cursorUpsFrom(result.shown, start, columns).filter(({ up, written }) => up !== written),
    ).toEqual([]);
    expect(result.code).toBe(0);
  });

  it.each([
    { columns: 72, header: `${HEADER.slice(0, 55)}...` },
    { columns: 80, header: HEADER },
  ])(
    "Live block within the columns: only the Orbi side text is cut, at $columns columns minus the Orbi column",
    async ({ columns, header }) => {
      installFetch(FEE_ROUTE);
      const result = await runStyled(["xrpl fee now"], [], { columns });
      const during = atRequest(result, 0);

      expect(during[0]).toBe(`  ${ROWS.idle[0]}  ${header}`);
      expect(windowOf(during, FEE_WORKING_BLOCK.slice(1))).toEqual(FEE_WORKING_BLOCK.slice(1));
      expect(linesOf(result.shown).filter((line) => line.endsWith("..."))).toEqual(
        header === HEADER ? [] : [during[0], during[0]],
      );
      expect(result.code).toBe(0);
    },
  );

  it("[5.2b] Live block within the columns: the paid prepare-payment turn at 72 columns is live, done inside its block", async () => {
    const result = await paidPrepare();
    const plan = planAt(result.lines);
    const summary = planSection("xrpl.prepare_payment", "rules", PAYMENT).slice(1, 3);

    expect(cursorUps(result.shown).length).toBeGreaterThan(0);
    expect(
      cursorUpsFrom(result.shown, plan - 5, W).filter(({ up, written }) => up !== written),
    ).toEqual([]);
    expect(result.lines.slice(plan - 5, plan - 1)).toEqual(
      orbiLines("done", [
        HEADER.replace("free tier", "pro tier"),
        "Done · 2 requests · paid 0.134 RLUSD",
      ]),
    );
    expect(result.lines.slice(plan + 1, plan + 3)).toEqual(summary);
    expect(summary).toEqual([
      "  xrpl.prepare_payment · Unsigned XRPL payment, prepared · xrpl",
      "  chosen by rules",
    ]);
    expect(result.lines.filter((line) => line.startsWith("  Done · "))).toEqual([]);
    expect(count(result.lines, heading("Plan"))).toBe(1);
    expect(result.code).toBe(0);
  });

  it("[5.2b] Live block within the columns: a plan line wider than the columns makes the block not live, every event appended in full", async () => {
    // At 48 columns, each input line of a 34-character address is 49 wide.
    const result = await freePrepare(48);
    const lines = linesOf(result.shown);
    const plan = planSection("xrpl.prepare_payment", "rules", PAYMENT, undefined, 48);

    expect(plan.filter((line) => line.length > 48)).toEqual([
      `  source       ${PAYMENT.source}`,
      `  destination  ${PAYMENT.destination}`,
    ]);
    expect(cursorUps(result.shown)).toEqual([]);
    expect(windowOf(lines, plan)).toEqual(plan);
    expect(lines.filter((line) => line.startsWith("  ● "))).toEqual([
      "  ● xrpl_prepare_payment: ok",
    ]);
    expect(lines).toContain("  Done · 2 requests · no charge");
    expect(lines.filter((line) => line.startsWith("  ◐"))).toEqual([]);
    expect(result.code).toBe(0);
  });
});

describe("Redraw only on a terminal at least W wide", () => {
  it.each([
    { name: "39 columns", columns: 39 },
    { name: "no columns", columns: null },
  ])(
    "Redraw only on a terminal at least W wide: $name appends every event",
    async ({ columns }) => {
      installFetch(FEE_ROUTE);
      const result = await runStyled(["xrpl fee now"], [], { columns });
      const lines = linesOf(result.shown);

      expect(cursorUps(result.shown)).toEqual([]);
      expect(count(lines, FEE_OK)).toBe(1);
      expect(lines).toContain(`  ${FEE_STATUS}`);
      expect(lines.filter((line) => line.startsWith("  ◐"))).toEqual([]);
      expect(result.code).toBe(0);
    },
  );
});

describe("Done status gives the turn's totals", () => {
  it("[5.2b] Done status gives the turn's totals: a paid turn", async () => {
    const result = await paidPrepare();

    expect(doneStatus(result)).toBe(
      orbiLines("done", [HEADER, "Done · 2 requests · paid 0.134 RLUSD"])[1],
    );
    expect(result.code).toBe(0);
  });

  it("[5.2b] Done status gives the turn's totals: a turn paid with credits", async () => {
    const result = await creditsPrepare();
    const status = doneStatus(result) ?? "";

    expect(status).toContain("Done · 2 requests · ");
    expect(status).toContain("EUR 0.2");
    expect(status).not.toContain("USD");
    expect(status).not.toContain("prepaid credits");
    expect(result.code).toBe(0);
  });

  it("Done status gives the turn's totals: a free turn", async () => {
    installFetch(FEE_ROUTE);
    const result = await runStyled(["xrpl fee now"]);

    expect(doneStatus(result)).toBe(orbiLines("done", [HEADER, FEE_STATUS])[1]);
    expect(result.code).toBe(0);
  });
});

describe("Disclaimer wrapped in the styled view", () => {
  it("Disclaimer wrapped in the styled view: on word boundaries at W, every row muted", async () => {
    installFetch(FEE_ROUTE);
    const result = await runStyled(["xrpl fee now"]);
    const rows = DISCLAIMER_ROWS.length;
    const screen = trimmed(result.screen).slice(-rows);

    expect(rows).toBeGreaterThan(1);
    expect(DISCLAIMER_ROWS.every((row) => row.length <= W)).toBe(true);
    expect(trimmed(result.lines).slice(-rows)).toEqual(DISCLAIMER_ROWS);
    expect(screen.filter((row) => !row.startsWith(fgOf("truecolor", "muted")))).toEqual([]);
    expect(result.code).toBe(0);
  });
});

describe("Compact turn block", () => {
  it("Compact turn block: the section headings are muted, not bold", async () => {
    installFetch(FEE_ROUTE);
    const result = await runStyled(["xrpl fee now"]);
    const rows = ["Plan", "Answer", "Cost"].map(
      (name) => result.screen[result.lines.indexOf(heading(name))] ?? "",
    );

    expect(rows.filter((row) => !row.startsWith(fgOf("truecolor", "muted")))).toEqual([]);
    expect(rows.filter((row) => row.includes(`${ESC}[1m`))).toEqual([]);
    expect(rows.filter((row) => row.includes(fgOf("truecolor", "white")))).toEqual([]);
  });

  it("Compact turn block: Repeat follows the Cost section, muted, and is not in the block", async () => {
    installFetch(FEE_ROUTE);
    const result = await runStyled(["xrpl fee now"]);
    const at = result.lines.indexOf(repeatLine("xrpl.fee"));

    expect(count(result.lines, repeatLine("xrpl.fee"))).toBe(1);
    expect(at).toBeGreaterThan(result.lines.indexOf(heading("Cost")));
    const row = result.screen[at] ?? "";
    expect(row.includes(fgOf("truecolor", "muted"))).toBe(true);
    expect(row.indexOf(fgOf("truecolor", "muted"))).toBeLessThan(row.indexOf("Repeat"));
    expect(result.lines.filter((line) => line.includes("Repeat:"))).toEqual([]);
  });

  it("[5.2b] Compact turn block: one line per input, and each route's cost beside it", async () => {
    const result = await freePrepare();
    const lines = linesOf(result.shown);

    for (const [name, value] of Object.entries(PAYMENT)) {
      expect(lines).toContain(`  ${name.padEnd("destination".length)}  ${value}`);
    }
    expect(lines).toContain("  /v1/xrpl/payment-readiness  free (daily quota)");
    expect(lines).toContain(`  ${"/v1/xrpl/fee".padEnd(26)}  free (daily quota)`);
    expect(lines.filter((line) => line.startsWith("  Inputs"))).toEqual([]);
  });

  it("Compact turn block: one empty line between the question and the block in a chat", async () => {
    installFetch(FEE_ROUTE);
    const result = await runStyled([], ["xrpl fee now"]);
    const question = result.lines.indexOf("ask  xrpl fee now");

    expect(question).toBeGreaterThan(0);
    expect(result.lines.slice(question + 1, question + 3)).toEqual([
      "",
      orbiLines("done", [HEADER])[0],
    ]);
  });

  it("[5.2b] Compact turn block: the plain view prints every plan line as before, after the optional prompts", async () => {
    vi.stubEnv("NO_COLOR", "1");
    installFetch(PREPARE_ROUTES);
    const result = await runStyled([PREPARE_QUESTION], SKIP_PREPARE_OPTIONAL);
    const plan = planOf("xrpl.prepare_payment", "rules", PAYMENT);
    const optional = PREPARE_OPTIONAL.map((name) => promptOf("xrpl.prepare_payment", name));

    expect(result.raw).toBe("");
    expect(seen.err.filter((line) => isOptionalPrompt(line))).toEqual(optional);
    expect(windowOf(seen.err, [...optional, ...plan])).toEqual([...optional, ...plan]);
    expect(windowOf(seen.err, plan)).toEqual(plan);
    expect(seen.err.filter((line) => line.includes("chosen by"))).toEqual([]);
    expect(result.code).toBe(0);
  });
});

describe("Terminal restored", () => {
  it.each([
    {
      name: "after a normal end",
      start: () => {
        installFetch(FEE_ROUTE);
        return runStyled(["xrpl fee now"]);
      },
      rawMode: [],
    },
    {
      name: "after Ctrl+C during a step",
      start: () => {
        const interrupts = fakeInterrupts();
        installFetch({ [`${XRPL_API}/fee`]: interruptingAnswer(interrupts, json(FEE)) });
        return runStyled([], ["xrpl fee now"], { interrupts });
      },
      rawMode: [],
    },
    {
      name: "after a chat with an answered turn, a menu left with Ctrl+C and a failed step",
      start: () => {
        installFetch({ [`${XRPL_API}/fee`]: inOrder(json(FEE), unreachable) });
        return runStyled([], ["xrpl fee now", TIE, KEY.ctrlC, "xrpl fee now"]);
      },
      rawMode: [true, false],
    },
    {
      name: "after the end of the input at the menu",
      start: () => runStyled([], [TIE]),
      rawMode: [true, false],
    },
    {
      name: "after a failed plan",
      start: () => {
        installFetch({ [`${XRPL_API}/fee`]: unreachable });
        return runStyled([], ["xrpl fee now"]);
      },
      rawMode: [],
    },
  ])("[5.4b] Terminal restored: $name", async ({ start, rawMode }) => {
    const result = await start();

    expectRestored(result, rawMode);
    expect(result.code).toBe(0);
  });

  it("Terminal restored: a refused start never sets raw mode", async () => {
    const result = await runStyled(["--profile", "nope"]);

    expect(result.rawMode).toEqual([]);
    expect(result.raw).toBe("");
    expect(result.code).toBe(1);
  });
});

describe("Plan precedes the requests in a terminal", () => {
  it.each([72, 80])(
    "[5.2b] Plan precedes the requests in a terminal: on the pro tier only the price index read comes first, after the optional prompts, at %i columns",
    async (columns) => {
      process.env.CRIPTON_TIER = "pro";
      installFetch({
        ...indexRoute(),
        [PRO_READINESS]: json(READINESS_DATA),
        [PRO_FEE]: json(FEE),
      });
      const result = expectPrepareOptionalAsked(
        await runStyled([PREPARE_QUESTION], SKIP_PREPARE_OPTIONAL, { columns }),
      );
      // Each plan line whole; a cost that does not fit beside its route goes on the next line.
      const plan = planSection("xrpl.prepare_payment", "rules", PAYMENT, indexCost, columns);

      expect(apiPaths()).toEqual([
        REQUIREMENTS_PATH,
        "/v1/pro/xrpl/payment-readiness",
        "/v1/pro/xrpl/fee",
      ]);
      expect(atRequest(result, 0)).not.toContain(heading("Plan"));
      for (const index of [1, 2]) expect(windowOf(atRequest(result, index), plan)).toEqual(plan);
      expect(result.code).toBe(0);
    },
  );
});

describe("Stop before or during the menu", () => {
  it("[5.4b] Stop before or during the menu: a stop already aborted before the menu opens nothing, and the turn ends as choosing | end", async () => {
    const controller = new AbortController();
    controller.abort();
    const result = await runStyled([TIE], [KEY.down, KEY.enter], { stop: controller });

    expect(result.rawMode).toEqual([]);
    expect(count(result.lines, heading("Plan"))).toBe(0);
    expect(apiRequests()).toEqual([]);
    // `choosing | end`: the cost line and the disclaimer, and no `Cancelled.`.
    expect(trimmed(result.lines).slice(-NO_REQUEST_END.length)).toEqual(NO_REQUEST_END);
    expect(count(trimmedRows(result.shown), CANCELLED_NOTE)).toBe(0);
    expect(result.code).toBe(2);
  });

  it("[5.4b] Stop before the menu opens: Ctrl+C while the model is asked on the command line stops, with no Cancelled.", async () => {
    const interrupts = fakeInterrupts();
    const interrupting = (): Response => {
      interrupts.fire();
      return choosesNone();
    };
    installFetch({ ...SOLANA_HEALTH_ROUTE, ...modelAnswers(interrupting) });
    const result = await runStyled([TIE], [KEY.down, KEY.enter], { interrupts });

    expect(interrupts.heard).toBeGreaterThan(0);
    expect(result.rawMode).toEqual([]);
    expect(count(result.lines, heading("Plan"))).toBe(0);
    expect(apiRequests()).toEqual([]);
    expect(count(trimmedRows(result.shown), CANCELLED_NOTE)).toBe(0);
    expect(result.code).toBe(2);
  });

  it("Stop before or during the menu: a stop from outside closes the open menu", async () => {
    const started = performance.now();
    const result = await runStyled([TIE], [STOP]);
    const elapsed = performance.now() - started;

    // Closed by the stop itself, well before the run's guard would end the input.
    expect(elapsed).toBeLessThan(2000);
    expect(count(result.lines, NONE_LINE)).toBe(1);
    expect(apiRequests()).toEqual([]);
    expectRestored(result, [true, false]);
    expect(result.code).toBe(2);
  });
});

/** A question that no rule resolves, so the model chooses its type. */
const MODEL_QUESTION = "What can you check for me?";

/** The pro tier with a credit token, and every API read that a turn of `xrpl.fee` could make. */
function proWithCredits(): Routes {
  Object.assign(process.env, { CRIPTON_TIER: "pro", CRIPTON_CREDITS_TOKEN: fakeCreditToken() });
  return {
    ...indexRoute(),
    [SUMMARY_URL]: json({}),
    [`${API}/v1/pro/xrpl/fee`]: json(recorded("xrpl", "fee")),
  };
}

/** A model reply that picks `xrpl.fee`, after the stop is asked while its request is in flight. */
function stopThenChoose(controller: AbortController): () => Response {
  return () => {
    controller.abort();
    return chooses("xrpl.fee")();
  };
}

describe("Stop before the plan", () => {
  it("Stop before the plan: the model picks one type in the styled view", async () => {
    const controller = new AbortController();
    installFetch({ ...proWithCredits(), ...modelAnswers(stopThenChoose(controller)) });
    const result = await runStyled([MODEL_QUESTION], [], { stop: controller });

    expect(count(result.lines, heading("Plan"))).toBe(0);
    expect(apiPaths()).toEqual([]);
    expect(result.code).toBe(2);
  });

  it("Stop before the plan: the model picks one type in the plain view", async () => {
    const controller = new AbortController();
    installFetch({ ...proWithCredits(), ...modelAnswers(stopThenChoose(controller)) });
    const { code } = await runWith([MODEL_QUESTION], [], {
      interactive: false,
      stop: controller.signal,
    });

    expect(seen.err.filter((line) => line.startsWith("Plan"))).toEqual([]);
    expect(apiPaths()).toEqual([]);
    expect(code).toBe(2);
  });
});

/** Whether `seen` turns true within `bound` milliseconds, checked every 10 ms. */
async function seenWithin(seen: () => boolean, bound: number): Promise<boolean> {
  const until = performance.now() + bound;
  while (!seen() && performance.now() < until) await delay(10);
  return seen();
}

describe("Stop during the price-index read", () => {
  it.each([
    { name: "a question the rules resolve, plain view", argv: ["xrpl fee now"], styled: false },
    { name: "--type xrpl.fee, plain view", argv: ["--type", "xrpl.fee"], styled: false },
    { name: "a question the rules resolve, styled view", argv: ["xrpl fee now"], styled: true },
    { name: "--type xrpl.fee, styled view", argv: ["--type", "xrpl.fee"], styled: true },
  ])("Stop during the price-index read: $name", async ({ argv, styled }) => {
    const controller = new AbortController();
    // The read is held until the stop is asked, then answered: a stop never cuts a request.
    const held: Answer = () => {
      controller.abort();
      return Response.json(priceIndexBody());
    };
    installFetch({ ...proWithCredits(), ...indexRoute(API, held) });
    const { code, lines } = styled
      ? await runStyled(argv, [], { stop: controller }).then((run) => ({
          code: run.code,
          lines: linesOf(run.shown),
        }))
      : await runWith(argv, [], { interactive: false, stop: controller.signal }).then((run) => ({
          code: run.code,
          lines: [...seen.err],
        }));

    expect(lines.filter((line) => line.startsWith("Plan"))).toEqual([]);
    expect(apiPaths()).toEqual([REQUIREMENTS_PATH]);
    expect(code).toBe(2);
  });
});

describe("The stop aborts the LLM request", () => {
  it.each([
    { view: "plain", styled: false },
    { view: "styled", styled: true },
  ])(
    "The stop aborts the LLM request: $view view",
    async ({ styled }) => {
      const controller = new AbortController();
      const llm = await startHangingLlm(() => controller.abort());
      Object.assign(process.env, { LLM_BASE_URL: llm.baseURL, LLM_API_KEY: FAKE_KEY });
      installFetch(proWithCredits());
      const started = performance.now();
      const running = styled
        ? runStyled([MODEL_QUESTION], [], { stop: controller }).then(({ code }) => code)
        : runWith([MODEL_QUESTION], [], { interactive: false, stop: controller.signal }).then(
            ({ code }) => code,
          );
      const code = await Promise.race([running, delay(3000).then(() => "still running")]);
      const elapsed = performance.now() - started;
      // The server sees the closed connection a moment after the client drops it.
      const aborted = await seenWithin(llm.aborted, 2000);
      // Let a run that is still waiting end, so nothing outlives the test.
      await llm.close();
      await running.catch(() => undefined);

      expect({ code, aborted }).toEqual({ code: 2, aborted: true });
      expect(elapsed).toBeLessThan(3000);
      expect(apiPaths()).toEqual([]);
      // Room for a run that is not stopped to finish its retries after the close.
    },
    30_000,
  );
});

describe("[5.4b] Ctrl+C in the menu of a chat", () => {
  it("[5.4b] Ctrl+C in the menu of a chat: raw mode off after the menu, Cancelled., no request, and the fee question answered", async () => {
    installFetch({ ...FEE_ROUTE, ...modelAnswers(choosesNone) });
    const result = await runStyled([], [TIE, KEY.ctrlC, "xrpl fee now"]);

    expect(count(trimmedRows(result.shown), CANCELLED_NOTE)).toBe(1);
    expect(apiPaths()).toEqual(["/v1/xrpl/fee"]);
    expect(count(result.lines, heading("Plan"))).toBe(1);
    expectRestored(result, [true, false]);
    expect(result.code).toBe(0);
  });

  it("[5.4b] Ctrl+C in the menu of a chat: Ctrl+C while the options are made opens no menu, sends nothing after the index read, and the chat goes on", async () => {
    const interrupts = fakeInterrupts();
    installFetch({
      ...proWithCredits(),
      ...indexRoute(API, interruptingIndex(interrupts)),
      ...modelAnswers(choosesNone),
    });
    const result = await runStyled([], [TIE, "xrpl fee now"], { interrupts });

    expect(result.rawMode).toEqual([]);
    expect(linesOf(result.shown).some((line) => line.includes(MENU_HEADING))).toBe(false);
    expect(count(trimmedRows(result.shown), CANCELLED_NOTE)).toBe(1);
    // The first turn read only the price index; the second is the fee turn.
    expect(apiPaths()[0]).toBe(REQUIREMENTS_PATH);
    expect(apiPaths().filter((path) => path.includes("health"))).toEqual([]);
    expect(apiPaths().at(-1)).toBe("/v1/pro/xrpl/fee");
    expect(count(result.lines, heading("Plan"))).toBe(1);
    expect(result.code).toBe(0);
  });
});

describe("[5.4b] Ctrl+C at an input prompt of a chat", () => {
  it("[5.4b] Ctrl+C at an input prompt of a chat: raw mode never set, the note Cancelled., no request for the turn, and the fee question answered", async () => {
    installFetch(FEE_ROUTE);
    const result = await runStyled([], [NO_ADDRESS, CTRL_C, "xrpl fee now"]);

    expect(result.rawMode).toEqual([]);
    expect(count(trimmedRows(result.shown), CANCELLED_NOTE)).toBe(1);
    expect(apiPaths()).toEqual(["/v1/xrpl/fee"]);
    expect(count(result.lines, heading("Plan"))).toBe(1);
    expect(result.code).toBe(0);
  });
});

describe("[5.4b] Ctrl+C while the model is asked in a chat", () => {
  it("[5.4b] Ctrl+C while the model is asked in a chat: the LLM request is aborted, Cancelled., no request, and the fee question answered", async () => {
    const interrupts = fakeInterrupts();
    const llm = await startHangingLlm(() => interrupts.fire());
    Object.assign(process.env, { LLM_BASE_URL: llm.baseURL, LLM_API_KEY: FAKE_KEY });
    installFetch(FEE_ROUTE);
    const running = runStyled([], [MODEL_QUESTION, "xrpl fee now"], { interrupts });
    const code = await Promise.race([
      running.then((result) => result.code),
      delay(5000).then(() => "still running"),
    ]);
    const aborted = await seenWithin(llm.aborted, 2000);
    // Let a run that is still waiting end, so nothing outlives the test.
    await llm.close();
    const result = await running;

    expect({ code, aborted }).toEqual({ code: 0, aborted: true });
    expect(count(trimmedRows(result.shown), CANCELLED_NOTE)).toBe(1);
    expect(apiPaths()).toEqual(["/v1/xrpl/fee"]);
  }, 30_000);

  it("[5.4b] A late model answer: the answer that arrives after Ctrl+C starts no plan, and the next question is answered", async () => {
    const interrupts = fakeInterrupts();
    const late = async (): Promise<Response> => {
      interrupts.fire();
      await delay(5);
      return chooses("xrpl.fee")();
    };
    process.env["LLM_API_KEY"] = FAKE_KEY;
    installFetch({ ...FEE_ROUTE, [OPENROUTER_CHAT]: late });
    const result = await runStyled([], [MODEL_QUESTION, "xrpl fee now"], { interrupts });

    expect(interrupts.heard).toBeGreaterThan(0);
    // `resolved: cancelled`: the note, and only the second question's plan and request.
    expect(count(trimmedRows(result.shown), CANCELLED_NOTE)).toBe(1);
    expect(count(result.lines, heading("Plan"))).toBe(1);
    expect(apiPaths()).toEqual(["/v1/xrpl/fee"]);
    expect(result.code).toBe(0);
  });
});

describe("[5.4b] Ctrl+C while a plan runs still stops", () => {
  it("[5.4b] Ctrl+C while a plan runs still stops: the request completes once, the turn ends with its cost and the disclaimer, and no later question is read", async () => {
    const interrupts = fakeInterrupts();
    installFetch({ [`${XRPL_API}/fee`]: interruptingAnswer(interrupts, json(FEE)) });
    const result = await runStyled([], ["xrpl fee now", "xrpl fee now"], { interrupts });

    expect(interrupts.heard).toBeGreaterThan(0);
    expect(apiPaths()).toEqual(["/v1/xrpl/fee"]);
    expect(trimmed(result.lines).slice(-FEE_REST.length)).toEqual(FEE_REST);
    expect(count(trimmedRows(result.shown), CANCELLED_NOTE)).toBe(0);
    expectRestored(result, []);
    expect(result.code).toBe(0);
  });
});

describe("[5.4b] Stop before the menu opens", () => {
  it("[5.4b] Stop before the menu opens: the model resolves one type, Ctrl+C while it is asked: no plan, no request, exit 2", async () => {
    const interrupts = fakeInterrupts();
    const interrupting = (): Response => {
      interrupts.fire();
      return chooses("xrpl.fee")();
    };
    installFetch({ ...proWithCredits(), ...modelAnswers(interrupting) });
    const result = await runStyled([MODEL_QUESTION], [], { interrupts });

    expect(interrupts.heard).toBeGreaterThan(0);
    expect(count(result.lines, heading("Plan"))).toBe(0);
    expect(apiPaths()).toEqual([]);
    expect(count(trimmedRows(result.shown), CANCELLED_NOTE)).toBe(0);
    expect(result.code).toBe(2);
  });

  it("[5.4b] Stop before the menu opens: Ctrl+C on the command line aborts the LLM request and exits 2", async () => {
    const interrupts = fakeInterrupts();
    const llm = await startHangingLlm(() => interrupts.fire());
    Object.assign(process.env, { LLM_BASE_URL: llm.baseURL, LLM_API_KEY: FAKE_KEY });
    installFetch(proWithCredits());
    const running = runStyled([MODEL_QUESTION], [], { interrupts });
    const code = await Promise.race([
      running.then((result) => result.code),
      delay(3000).then(() => "still running"),
    ]);
    const aborted = await seenWithin(llm.aborted, 2000);
    await llm.close();
    await running.catch(() => undefined);

    expect({ code, aborted }).toEqual({ code: 2, aborted: true });
    expect(apiPaths()).toEqual([]);
  }, 30_000);

  it("[5.4b] Stop before the menu opens: Ctrl+C while the options are made opens no menu, prints Cancelled. and exits 2", async () => {
    const interrupts = fakeInterrupts();
    installFetch({
      ...proWithCredits(),
      ...indexRoute(API, interruptingIndex(interrupts)),
      ...modelAnswers(choosesNone),
    });
    const result = await runStyled([TIE], [KEY.down, KEY.enter], { interrupts });

    expect(result.rawMode).toEqual([]);
    expect(count(trimmedRows(result.shown), CANCELLED_NOTE)).toBe(1);
    expect(apiPaths()).toEqual([REQUIREMENTS_PATH]);
    expect(count(result.lines, heading("Plan"))).toBe(0);
    expect(result.code).toBe(2);
  });
});

describe("Resize between events", () => {
  it("Resize between events: a terminal made narrower than W is no longer redrawn", async () => {
    const handle = runHandle();
    const resizedAt: number[] = [];
    const resizing: Answer = () => {
      resizedAt.push(handle.get().shown().length);
      handle.get().resize(60);
      return Response.json(FEE);
    };
    installFetch({ [`${XRPL_API}/fee`]: resizing });
    const result = await runStyled(["xrpl fee now"], [], { columns: 80, ...handle.setup });
    const lines = linesOf(result.shown);

    expect(cursorUps(result.shown.slice(0, resizedAt[0])).length).toBeGreaterThan(0);
    expect(cursorUps(result.shown.slice(resizedAt[0]))).toEqual([]);
    expect(count(lines, FEE_OK)).toBe(1);
    expect(lines).toContain(`  ${FEE_STATUS}`);
    expect(result.code).toBe(0);
  });
});

describe("Live block holds only printable ASCII and the view's glyphs", () => {
  const plan = (value: string): PlanView => ({
    id: "xrpl.fee",
    title: "XRPL fee tiers and congestion",
    network: "xrpl",
    chosenBy: "rules",
    routes: [{ route: "/v1/xrpl/fee", cost: "free (daily quota)" }],
    inputs: [["window", value]],
    repeat: "pnpm agent --type xrpl.fee",
  });
  const step: PlanStep = { tool: "xrpl_fee", routes: ["/v1/xrpl/fee"], input: () => ({}) };

  /** What the view writes for a block with an input `value`, then the start of its step. */
  function startedBlock(value: string): { readonly first: string; readonly later: string } {
    const writes: string[] = [];
    const terminal: TerminalOutput = {
      write: (text: string) => void writes.push(text),
      columns: 80,
      rows: 40,
      getColorDepth: () => 24,
    };
    const header = {
      networks: ["xrpl"],
      tier: "free",
      profile: "general",
      mode: "balanced",
    } as const;
    const view = createStyledView(terminal, "truecolor", {
      header,
      chat: false,
      messages: messagesFor("en"),
    });
    const block = view.turn(plan(value), [step.tool], false);
    const first = writes.join("");
    block.started(step);
    return { first, later: writes.join("").slice(first.length) };
  }

  it("Live block holds only printable ASCII and the view's glyphs: an ASCII input is redrawn", () => {
    expect(cursorUps(startedBlock("1h").later)).toHaveLength(1);
  });

  it.each([
    { name: "a TAB", value: `1h${String.fromCodePoint(9)}x` },
    { name: "a CJK character", value: `1h${String.fromCodePoint(0x8a9e)}` },
    { name: "an emoji", value: `1h${String.fromCodePoint(0x1f600)}` },
  ])(
    "Live block holds only printable ASCII and the view's glyphs: $name in an input makes the block not live",
    ({ value }) => {
      const { first, later } = startedBlock(value);

      expect(first).toContain("window");
      expect(cursorUps(later)).toEqual([]);
    },
  );
});

describe("Header cut at a whole part", () => {
  it.each([
    { columns: 60, header: "criptonlabs agent  xrpl + solana ..." },
    { columns: 72, header: "criptonlabs agent  xrpl + solana · free tier ..." },
    { columns: 80, header: "criptonlabs agent  xrpl + solana · free tier · stablecoins ..." },
  ])(
    "Header cut at a whole part: $columns columns with the stablecoins profile",
    async ({ columns, header }) => {
      const result = await runStyled(["--profile", "stablecoins"], [], { columns });

      expect(result.lines[0]).toBe(`  ${ROWS.idle[0]}  ${header}`);
      expect(result.code).toBe(0);
    },
  );
});

describe("Menu wider than the columns is appended", () => {
  /** The text written while the menu was open, from hiding the cursor to showing it again. */
  const menuText = (shown: string): string =>
    shown.slice(shown.indexOf(HIDE_CURSOR), shown.lastIndexOf(SHOW_CURSOR));

  it("Menu wider than the columns is appended: at 40 columns", async () => {
    installFetch(SOLANA_HEALTH_ROUTE);
    const result = await runStyled([TIE], [KEY.down, KEY.enter], { columns: 40 });
    const title = typeOf("solana.network_health").title;

    expect(cursorUps(menuText(result.shown))).toEqual([]);
    expect(linesOf(result.shown)).toContain(`› 2  ${title}`);
    expect(apiPaths()).toEqual(["/v1/solana/health"]);
    expect(result.code).toBe(0);
  });

  it("Menu wider than the columns is appended: with the pro tier's costs at 72 columns", async () => {
    process.env.CRIPTON_TIER = "pro";
    installFetch({
      ...indexRoute(),
      [`${API}/v1/pro/solana/health`]: json(recorded("solana", "network_health")),
    });
    const result = await runStyled([TIE], [KEY.down, KEY.enter]);
    const title = typeOf("solana.network_health").title;

    expect(cursorUps(menuText(result.shown))).toEqual([]);
    expect(linesOf(result.shown)).toContain(`› 2  ${title}`);
    expect(result.code).toBe(0);
  });
});

describe("No stop listener is left behind", () => {
  it("No stop listener is left behind: a turn's listener is removed when the turn ends", async () => {
    const counts: number[] = [];
    const counting: Answer = () => {
      counts.push(stopListeners().length);
      return Response.json(FEE);
    };
    installFetch({ [`${XRPL_API}/fee`]: counting });
    const result = await runStyled([], ["xrpl fee now", "xrpl fee now"]);

    // The second turn's step sees as many listeners as the first's: none of the first is left.
    expect(counts).toHaveLength(2);
    expect(counts[1]).toBe(counts[0]);
    expect(result.code).toBe(0);
  });

  it("No stop listener is left behind: the reader's listener is removed when it closes", async () => {
    installFetch(FEE_ROUTE);
    const result = await runStyled([], ["xrpl fee now"]);
    const reader = readerStops.at(-1);

    expect(reader?.own.length).toBeGreaterThan(0);
    expect(stopListeners().filter((listener) => reader?.own.includes(listener))).toEqual([]);
    expect(result.code).toBe(0);
  });
});

describe("No scroll region and no alternate screen", () => {
  it("No scroll region and no alternate screen: over every styled run of this file", () => {
    const forbidden = [`${ESC}[?1049h`, `${ESC}[?1049l`, `${ESC}[?47h`, `${ESC}[0J`, `${ESC}[J`];

    const styled = allRaws.filter((raw) => stripVTControlCharacters(raw).includes(heading("Plan")));

    expect(styled.length).toBeGreaterThan(10);
    for (const raw of allRaws) {
      for (const sequence of forbidden) expect(raw).not.toContain(sequence);
      expect(raw).not.toMatch(new RegExp(`${ESC}\\[\\d*;\\d*r`, "u"));
    }
  });
});

describe("Hostile text in the styled view", () => {
  const csi = String.fromCodePoint(0x9b);
  const override = String.fromCodePoint(0x202e);
  /** An escape sequence, a C1 control, a bidi control and a line break. */
  const hostile = `a${ESC}[31mb${csi}c${override}d${String.fromCodePoint(10)}e`;
  const allowed = new Set(expectedUiSequences());

  /** Every escape sequence the view wrote is its own, and no raw C1 or bidi control reached the terminal. */
  function expectNothingRaw(result: StyledResult): void {
    const sequences = sequencesOf(result.raw);
    const foreign = sequences.filter(
      (sequence) => !allowed.has(sequence) && !ONE_CURSOR_UP.test(sequence),
    );
    expect(foreign).toEqual([]);
    expect(escapeCount(result.raw)).toBe(sequences.length);
    expect(result.raw).not.toMatch(/[\u0080-\u009f\p{Bidi_Control}]/u);
  }

  it("Hostile text in the styled view: the invitation of a failed plan", async () => {
    invitation.text = hostile;
    try {
      installFetch({ [`${XRPL_API}/fee`]: unreachable });
      const result = await runStyled(["xrpl fee now"]);
      const text = result.lines.join("\n");

      expectNothingRaw(result);
      expect(text).toContain("a\\u001b[31mb\\u009bc\\u202ed");
      expect(result.code).toBe(1);
    } finally {
      invitation.text = undefined;
    }
  });

  it("Hostile text in the styled view: the echoed command-line question", async () => {
    installFetch(FEE_ROUTE);
    const result = await runStyled([`xrpl fee now ${hostile}`]);

    expectNothingRaw(result);
    expect(result.lines).toContain("ask  xrpl fee now a\\u001b[31mb\\u009bc\\u202ed e");
    expect(result.code).toBe(0);
  });

  it("Hostile text in the styled view: the note of an LLM failure", async () => {
    await useLocalLlm(badRequest(hostile));
    const result = await runStyled([NO_MATCH]);
    // The note's whole line, before the terminal wraps it.
    const notes = linesOf(result.shown).filter((line) => line.startsWith("  LLM request failed"));

    expectNothingRaw(result);
    expect(notes).toHaveLength(1);
    expect(notes[0]).toContain("a\\u001b[31mb\\u009bc\\u202ed e");
    expect(result.code).toBe(1);
  });

  it("Hostile text in the styled view: a refused command-line question is not echoed", async () => {
    // A throwaway seed generated in memory; never written, logged or funded.
    const seed = xrplSeed("secp256k1");
    const result = await runStyled([`xrpl fee now ${seed}`]);
    const runs = Array.from({ length: seed.length - 7 }, (_, start) =>
      seed.slice(start, start + 8),
    );

    expect(result.lines.filter((line) => line.startsWith("ask"))).toEqual([]);
    expect(runs.filter((run) => result.shown.includes(run))).toEqual([]);
    expect(result.lines.some((line) => line.startsWith("  Question refused:"))).toBe(true);
    expect(seen.requests).toEqual([]);
    expect(result.code).toBe(1);
  });
});
