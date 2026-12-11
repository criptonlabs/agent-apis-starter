import { PassThrough } from "node:stream";
import { stripVTControlCharacters } from "node:util";
import { runAgent } from "../../src/agent.ts";
import type { TerminalOutput } from "../../src/ui/view.ts";
import {
  API,
  CHAT_STARTED,
  CHAT_STARTED_ES,
  DISCLAIMER,
  fakeInterrupts,
  INTERRUPT,
  seen,
  useAgentTests,
  useViewEnv,
} from "./agent-run.ts";
import type { FakeInterrupts, Interrupt, RunOptions } from "./agent-run.ts";
import { expectedUiSequences } from "./palette-sequences.ts";

/**
 * A styled run in memory: the input is a terminal's (`isTTY`, a recorded `setRawMode`), the output
 * a terminal with its own size and color depth, and each input is written only when the agent
 * waits for it. The terminal's echo of a typed line (cooked mode) is kept apart from what the
 * agent writes, as a real terminal shows both.
 */

/**
 * A line typed in cooked mode, a key pressed while the menu is open, the `SIGINT` of Ctrl+C at a
 * prompt as today's stop, or that Ctrl+C as an interrupt event (D2).
 */
export type Input = string | { readonly key: string } | { readonly stop: true } | Interrupt;

export const KEY = {
  up: { key: "\u001b[A" },
  down: { key: "\u001b[B" },
  enter: { key: "\r" },
  esc: { key: "\u001b" },
  ctrlC: { key: "\u0003" },
  digit: (digit: number): { readonly key: string } => ({ key: String(digit) }),
} as const;

/** Ctrl+C at a prompt in cooked mode: the terminal sends `SIGINT`, which the entry turns into the stop. */
export const STOP: Input = { stop: true };

/** Ctrl+C at a prompt in cooked mode, given to the run's fake `Interrupts` (D2). */
export const CTRL_C: Input = INTERRUPT;

/** What a test can do while the run goes on. */
export interface StyledRun {
  readonly input: PassThrough;
  /** What the screen got so far: the agent's writes and the terminal's echo. */
  shown(): string;
  /** Types a line now, in cooked mode: the terminal echoes it and the agent reads it. */
  type(line: string): void;
  /** Resizes the terminal to `columns` now, as a window resize does. */
  resize(columns: number): void;
}

export interface StyledSetup {
  /** The terminal's height: 40 by default, `null` for a terminal that reports none. */
  readonly rows?: number | null;
  /** The terminal's width: 72 by default, `null` for a terminal that reports none. */
  readonly columns?: number | null;
  /** What `getColorDepth` gives: 24 by default. */
  readonly depth?: number;
  /** The test's own controller, whose signal is the run's stop. */
  readonly stop?: AbortController;
  /** The test's own fake `Interrupts`, which it may fire while a request is in flight. */
  readonly interrupts?: FakeInterrupts;
  /** Called before the run starts, with what the test may use during it. */
  readonly ready?: (run: StyledRun) => void;
}

export interface StyledResult {
  readonly code: number;
  /** What the agent wrote to the terminal, and only that. */
  readonly raw: string;
  /** The agent's writes with the terminal's echo of each typed line, in order. */
  readonly shown: string;
  /** The final screen of `shown` at the run's columns, each row stripped of its escape sequences. */
  readonly lines: readonly string[];
  /** The final screen of `shown` at the run's columns, with its colors. */
  readonly screen: readonly string[];
  /** Each `setRawMode` call's mode, in order. */
  readonly rawMode: readonly boolean[];
  readonly out: string;
  readonly err: string;
  /** The length of `shown` when each request to the API was sent. */
  readonly shownAtRequest: readonly number[];
  /** The length of `shown` when each input of the script was written. */
  readonly shownAtInput: readonly number[];
  readonly input: PassThrough;
  /** The run's fake `Interrupts`. */
  readonly interrupts: FakeInterrupts;
  /** The terminal's columns; undefined when it reports none. */
  readonly columns: number | undefined;
}

/** Each test starts with no configuration, a fetch that answers nothing and the color settings stubbed. */
export function useTerminalTests(): void {
  useAgentTests();
  useViewEnv();
}

/** Every `raw` of every styled run, for the checks that hold over all of them. */
export const allRaws: string[] = [];

const ESC = String.fromCodePoint(0x1b);
const TOKEN = new RegExp(`${ESC}\\[[0-9;?]*[ -/]*[@-~]|${ESC}[^[]?|\\r|\\n|[^${ESC}\\r\\n]+`, "gu");
const CURSOR_UP = new RegExp(`^${ESC}\\[([1-9][0-9]{0,2})A$`, "u");
const CURSOR_UPS = new RegExp(`${ESC}\\[(\\d+)A`, "gu");
const ERASE_LINE = `${ESC}[2K`;
const ERASES = new Set([ERASE_LINE]);
const CURSOR = new Set([`${ESC}[?25l`, `${ESC}[?25h`]);
const KEPT = new Set(expectedUiSequences().filter((sequence) => sequence !== ERASE_LINE));

interface Screen {
  readonly lines: string[];
  cursor: number;
  /** The width at which a row wraps; none when undefined. */
  readonly columns: number | undefined;
}

function moveUp(screen: Screen, count: number): void {
  if (count > screen.cursor) throw new Error(`screenOf: cursor up ${count} above the first line`);
  screen.cursor -= count;
}

function nextLine(screen: Screen): void {
  screen.cursor += 1;
  if (screen.lines.length <= screen.cursor) screen.lines.push("");
}

function appendToRow(screen: Screen, text: string): void {
  screen.lines[screen.cursor] = `${screen.lines[screen.cursor] ?? ""}${text}`;
}

/** How many of `wanted` characters fit on the cursor's row. */
function roomOf(screen: Screen, wanted: number): number {
  if (screen.columns === undefined) return wanted;
  const used = Array.from(stripVTControlCharacters(screen.lines[screen.cursor] ?? "")).length;
  return Math.max(0, screen.columns - used);
}

/** Text written on the cursor's row; past the last column it wraps onto the next row, as a terminal does. */
function addText(screen: Screen, text: string): void {
  let rest = Array.from(text);
  while (rest.length > 0) {
    if (roomOf(screen, rest.length) === 0) {
      nextLine(screen);
      screen.lines[screen.cursor] = "";
    }
    const fits = roomOf(screen, rest.length);
    appendToRow(screen, rest.slice(0, fits).join(""));
    rest = rest.slice(fits);
  }
}

/** Applies one escape sequence; fails on any that the view may not write. */
function applySequence(screen: Screen, sequence: string): void {
  const up = CURSOR_UP.exec(sequence);
  if (up !== null) return moveUp(screen, Number(up[1]));
  if (ERASES.has(sequence)) {
    screen.lines[screen.cursor] = "";
    return;
  }
  if (KEPT.has(sequence)) return appendToRow(screen, sequence);
  if (!CURSOR.has(sequence)) {
    throw new Error(`screenOf: sequence not modelled: ${JSON.stringify(sequence)}`);
  }
}

/** The line end moves to the next line; a carriage return keeps only what follows it on the line. */
const CONTROLS: ReadonlyMap<string, (screen: Screen) => void> = new Map([
  ["\n", nextLine],
  ["\r", (screen: Screen) => void (screen.lines[screen.cursor] = "")],
]);

function applyToken(screen: Screen, part: string): void {
  const control = CONTROLS.get(part);
  if (control !== undefined) return control(screen);
  if (part.startsWith(ESC)) return applySequence(screen, part);
  addText(screen, part);
}

/**
 * The screen that a terminal of `columns` shows for `raw`: a list of rows and a cursor row, with
 * only the cursor up, the erase line, the carriage return, the line end, the palette's colors, the
 * cursor shown or hidden and the wrap of a line wider than `columns` modelled. Any other escape
 * sequence fails the test. Without `columns`, a line never wraps.
 */
export function screenOf(raw: string, columns?: number): readonly string[] {
  return screenStateOf(raw, columns).lines;
}

function screenStateOf(raw: string, columns?: number): Screen {
  const screen: Screen = { lines: [""], cursor: 0, columns };
  for (const part of raw.match(TOKEN) ?? []) applyToken(screen, part);
  return screen;
}

/**
 * Each cursor up of `shown` with the number of rows written from `start` (a screen row) to the
 * cursor just before it, on a terminal of `columns`: a redraw of a block that starts at `start`
 * goes up exactly that many.
 */
export function cursorUpsFrom(
  shown: string,
  start: number,
  columns?: number,
): readonly { readonly up: number; readonly written: number }[] {
  const ups = [...shown.matchAll(CURSOR_UPS)];
  return ups.map((match) => ({
    up: Number(match[1]),
    written: screenStateOf(shown.slice(0, match.index), columns).cursor - start,
  }));
}

/** What a line shows: the text after its last carriage return, without escape sequences. */
function shownText(line: string): string {
  return stripVTControlCharacters(line.slice(line.lastIndexOf("\r") + 1));
}

/**
 * The lines that a redraw went back over and that are wider than `columns`: for each cursor up of
 * `n` lines, the `n` lines written just before it. A live block whose lines all fit has none.
 */
export function liveLinesWiderThan(shown: string, columns: number): readonly string[] {
  return [...shown.matchAll(CURSOR_UPS)].flatMap((match) => {
    const before = shown.slice(0, match.index).split("\n").slice(0, -1);
    return before
      .slice(-Number(match[1]))
      .map(shownText)
      .filter((line) => Array.from(line).length > columns);
  });
}

/** The final screen's rows, on a terminal of `columns`, after `stripVTControlCharacters`. */
export function linesOf(shown: string, columns?: number): readonly string[] {
  return screenOf(shown, columns).map((line) => stripVTControlCharacters(line));
}

/** What the agent waits for now: a line at a cooked prompt, a key at the open menu, or nothing. */
type Waiting = "line" | "key" | undefined;

interface Driver {
  raw: string;
  shown: string;
  lastErr: string;
  /**
   * Who wrote last: the agent on the terminal, the agent on `err`, the end of a turn on `out` (the
   * plain view's disclaimer, after which a chat reads its next line), or nobody yet.
   */
  last: "terminal" | "err" | "turnEnd" | "none";
  /** An input was written and the agent has not answered it yet. */
  busy: boolean;
  ended: boolean;
  readonly rawMode: boolean[];
  readonly pending: Input[];
  readonly shownAtInput: number[];
}

const MENU_HEADING = "Pick a question type";
const PROMPT_ENDS = ["ask  ", ": "];

function menuWaiting(driver: Driver): boolean {
  if (driver.rawMode.at(-1) !== true) return false;
  const text = stripVTControlCharacters(driver.shown);
  return text.slice(text.lastIndexOf(MENU_HEADING)).includes("None of these");
}

function waitingFor(driver: Driver): Waiting {
  if (menuWaiting(driver)) return "key";
  if (driver.rawMode.at(-1) === true) return undefined;
  if (driver.last === "turnEnd") return "line";
  if (driver.last === "err") return plainPrompt(driver.lastErr) ? "line" : undefined;
  const text = stripVTControlCharacters(driver.shown);
  return driver.last === "terminal" && PROMPT_ENDS.some((end) => text.endsWith(end))
    ? "line"
    : undefined;
}

/** The chat's first line in each language: the plain view then reads the chat's first line. */
const CHAT_LINES: readonly string[] = [CHAT_STARTED, CHAT_STARTED_ES];

/**
 * A prompt of the plain view on `err`, in English or Spanish: the option number, an input (required
 * or optional: both end with `:`), or the chat's start. The next turn of a chat is triggered by its
 * disclaimer on `out` instead (`turnEnd`).
 */
function plainPrompt(line: string): boolean {
  return line.endsWith(":") || CHAT_LINES.includes(line);
}

/** Only a digit may get no answer (one that is no option); every other key, and a stop, gets one. */
function mayGoUnanswered(item: Input): boolean {
  return typeof item !== "string" && "key" in item && /^\d$/u.test(item.key);
}

/** How long a key may go without an answer, as for a digit that is no option. */
const KEY_SETTLE_MS = 20;

/** A cooked-mode terminal echoes an ESC as `^[` (echoctl), never as the control character. */
function echoOf(line: string): string {
  return line.replaceAll(String.fromCodePoint(0x1b), "^[");
}

/** What a run's Ctrl+C reaches: the stop of today, or the interrupts. */
interface Signals {
  readonly stop: AbortController;
  readonly interrupts: FakeInterrupts;
}

function writeInput(driver: Driver, input: PassThrough, item: Input, signals: Signals): void {
  driver.shownAtInput.push(driver.shown.length);
  driver.busy = true;
  if (typeof item === "string") {
    driver.shown += `${echoOf(item)}\n`;
    input.write(`${item}\n`);
    return;
  }
  if ("stop" in item) signals.stop.abort();
  else if ("interrupt" in item) signals.interrupts.fire();
  else input.write(item.key);
}

/** Whether the item can be written now that the agent waits for `waiting`. */
function fits(item: Input, waiting: Exclude<Waiting, undefined>): boolean {
  if (typeof item === "string") return waiting === "line";
  return "stop" in item || "interrupt" in item || waiting === "key";
}

function settleLater(driver: Driver, pump: () => void): void {
  setTimeout(() => {
    driver.busy = false;
    pump();
  }, KEY_SETTLE_MS);
}

/** The run's columns: 72 by default, undefined for a terminal that reports none. */
function columnsOf(setup: StyledSetup): number | undefined {
  if (setup.columns === null) return undefined;
  return setup.columns ?? 72;
}

/** The terminal output of a test: a `PassThrough` with a size and its own color depth. */
function terminalOf(setup: StyledSetup, onWrite: (text: string) => void): TerminalOutput {
  const terminal = new PassThrough();
  const rows = setup.rows === undefined ? 40 : setup.rows;
  const columns = columnsOf(setup);
  Object.assign(terminal, {
    getColorDepth: () => setup.depth ?? 24,
    write: (text: string) => {
      onWrite(text);
      return true;
    },
  });
  if (rows !== null) Object.assign(terminal, { rows });
  if (columns !== undefined) Object.assign(terminal, { columns });
  return terminal as unknown as TerminalOutput;
}

/** Records the length of `shown` at each request to the API, around the test's fake fetch. */
function watchRequests(driver: Driver, at: number[]): () => void {
  const fake = globalThis.fetch;
  globalThis.fetch = (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = input instanceof Request ? input.url : String(input);
    if (url.startsWith(API)) at.push(driver.shown.length);
    return fake(input, init);
  };
  return () => {
    globalThis.fetch = fake;
  };
}

function newDriver(inputs: readonly Input[]): Driver {
  return {
    raw: "",
    shown: "",
    lastErr: "",
    last: "none",
    busy: false,
    ended: false,
    rawMode: [],
    pending: [...inputs],
    shownAtInput: [],
  };
}

function endInput(driver: Driver, input: PassThrough): void {
  if (driver.ended) return;
  driver.ended = true;
  input.end();
}

/** A run that waits for nothing the script can give ends its input after this long. */
const GUARD_MS = 4000;

/** The pump: writes the next input when the agent waits for it, and ends the input when none is left. */
function pumpOf(driver: Driver, input: PassThrough, signals: Signals): () => void {
  const pump = (): void => {
    const waiting = driver.busy || driver.ended ? undefined : waitingFor(driver);
    if (waiting === undefined) return;
    const next = driver.pending[0];
    if (next === undefined) return endInput(driver, input);
    if (!fits(next, waiting)) {
      // The plain view asks on `err`, where no key can answer: the input ends there.
      if (driver.last !== "terminal") endInput(driver, input);
      return;
    }
    driver.pending.shift();
    writeInput(driver, input, next, signals);
    if (mayGoUnanswered(next)) settleLater(driver, pump);
  };
  return pump;
}

/**
 * Runs the agent in a styled terminal (`interactive`, a terminal output and an input with raw
 * mode), writing each input only when the agent waits for it: a line when the screen ends with the
 * chat's `ask  ` or a missing input's `<description>: ` (or, in the plain view, when the last `err`
 * line is a prompt), a key while the menu is open. When the inputs are used up, the input ends.
 */
export async function runStyled(
  argv: readonly string[],
  inputs: readonly Input[] = [],
  setup: StyledSetup = {},
): Promise<StyledResult> {
  const driver = newDriver(inputs);
  const stop = setup.stop ?? new AbortController();
  const interrupts = setup.interrupts ?? fakeInterrupts();
  const input = new PassThrough();
  const pump = pumpOf(driver, input, { stop, interrupts });
  const activity = (): void => {
    driver.busy = false;
    setImmediate(pump);
  };
  const terminal = terminalOf(setup, (text) => {
    driver.raw += text;
    driver.shown += text;
    driver.last = "terminal";
    activity();
  });
  Object.assign(input, {
    isTTY: true,
    setRawMode: (mode: boolean) => {
      driver.rawMode.push(mode);
      activity();
      return input;
    },
  });
  const io = {
    out: (text: string) => {
      seen.out.push(text);
      // The plain view ends each turn with the disclaimer on `out`; a chat then reads its next line.
      if (!text.endsWith(DISCLAIMER)) return;
      driver.last = "turnEnd";
      activity();
    },
    err: (text: string) => {
      seen.err.push(text);
      driver.lastErr = text;
      driver.last = "err";
      activity();
    },
  };
  setup.ready?.({
    input,
    shown: () => driver.shown,
    type: (line) => {
      driver.shown += `${line}\n`;
      input.write(`${line}\n`);
    },
    resize: (columns) => void Object.assign(terminal, { columns }),
  });
  const shownAtRequest: number[] = [];
  const unwatch = watchRequests(driver, shownAtRequest);
  const guard = setTimeout(() => endInput(driver, input), GUARD_MS);
  let code: number;
  try {
    const options: RunOptions = { interactive: true, terminal, stop: stop.signal, interrupts };
    code = await runAgent(argv, io, input, options);
  } finally {
    clearTimeout(guard);
    unwatch();
  }
  driver.ended = true;
  allRaws.push(driver.raw);
  return {
    code,
    raw: driver.raw,
    shown: driver.shown,
    lines: linesOf(driver.shown, columnsOf(setup)),
    screen: screenOf(driver.shown, columnsOf(setup)),
    rawMode: driver.rawMode,
    out: seen.out.join("\n"),
    err: seen.err.join("\n"),
    shownAtRequest,
    shownAtInput: driver.shownAtInput,
    input,
    interrupts,
    columns: columnsOf(setup),
  };
}
