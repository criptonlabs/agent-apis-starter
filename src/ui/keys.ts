import { emitKeypressEvents } from "node:readline";
import type { Key } from "node:readline";
import { PassThrough } from "node:stream";
import type { Readable } from "node:stream";
import { StringDecoder } from "node:string_decoder";
import { printableLine } from "../printable.ts";
import type { OptionView } from "../resolve/options.ts";
import { paint } from "./palette.ts";
import {
  menuFrame,
  menuResult,
  ownGlyphsOnly,
  redraw,
  redrawable,
  widest,
  widthOf,
} from "./render.ts";
import type { Depth, TerminalOutput } from "./view.ts";

/** The cancel marker: what a line read gives when `cancel()` ends it (D2, D-OP7). */
export const CANCELLED: unique symbol = Symbol("cancelled");

/** A line, the end of the input (undefined), or a read ended by `cancel()`. */
export type LineRead = string | undefined | typeof CANCELLED;

/** The styled view's only reader of `input`: cooked mode, but while an option menu is open. */
export interface InputReader {
  /** Writes the prompt, then reads one line in cooked mode; undefined when the input ends. */
  line(prompt: string): Promise<LineRead>;
  /**
   * Raw mode is on while the menu is open and off when it closes, on every path. `"none"` is the
   * `None of these` row; `"cancel"` is Esc or Ctrl+C; undefined is the end of the input or the run's stop.
   */
  menu(options: readonly OptionView[]): Promise<MenuResult>;
  /** Ends the open line read with `CANCELLED`; nothing when no read is open. */
  cancel(): void;
  /** Any chunk that arrives while no prompt is open. */
  onInput(listener: () => void): void;
  /** Removes the listeners, leaves raw mode and the cursor as they were, and pauses the input. */
  close(): void;
}

export type MenuResult = OptionView | "none" | "cancel" | undefined;

const ESC = String.fromCodePoint(0x1b);
const HIDE_CURSOR = `${ESC}[?25l`;
const SHOW_CURSOR = `${ESC}[?25h`;
const ERASE_LINE = `${ESC}[2K`;
const LINE_END = /\r\n|\n|\r/u;
const DIGIT = /^[1-9]$/u;

type Move =
  | { readonly kind: "highlight"; readonly index: number }
  | { readonly kind: "choose" | "cancel" };

/** The move of a digit key: the option it names, or undefined when the menu has none. */
function digitMove(count: number, str: string | undefined): Move | undefined {
  if (str === undefined || !DIGIT.test(str)) return undefined;
  const index = Number(str) - 1;
  return index < count ? { kind: "highlight", index } : undefined;
}

/** What a key does to a menu with `count` options and the `None of these` row, or undefined for no effect. */
function keyMove(
  count: number,
  highlighted: number,
  str: string | undefined,
  key: Key | undefined,
): Move | undefined {
  const rows = count + 1;
  if (key?.ctrl === true) return key.name === "c" ? { kind: "cancel" } : undefined;
  const named = new Map<string | undefined, Move>([
    ["up", { kind: "highlight", index: (highlighted + rows - 1) % rows }],
    ["down", { kind: "highlight", index: (highlighted + 1) % rows }],
    ["return", { kind: "choose" }],
    ["enter", { kind: "choose" }],
    ["escape", { kind: "cancel" }],
  ]);
  return named.get(key?.name) ?? digitMove(count, str);
}

interface OpenMenu {
  readonly options: readonly OptionView[];
  readonly keys: PassThrough;
  /** True when each move redraws the frame; false when each move appends one line. */
  readonly inPlace: boolean;
  readonly height: number;
  highlighted: number;
}

interface State {
  readonly input: Readable & { setRawMode(mode: boolean): unknown };
  readonly terminal: TerminalOutput;
  readonly depth: Depth;
  readonly decoder: StringDecoder;
  readonly inputListeners: (() => void)[];
  /** The run's stop: an open menu closes when it is aborted. */
  readonly stop: AbortSignal | undefined;
  waiting: ((line: LineRead) => void) | undefined;
  menu: OpenMenu | undefined;
  finishMenu: ((result: MenuResult) => void) | undefined;
  pending: string;
  ended: boolean;
  closed: boolean;
}

function textOf(lines: readonly string[]): string {
  return lines.map((line) => `${line}\n`).join("");
}

function frameOf(state: State, menu: OpenMenu): readonly string[] {
  const width = widthOf(state.terminal.columns);
  return menuFrame(state.depth, width, menu.options, menu.highlighted);
}

/** The one line that a move appends when the frame is not redrawn. */
function movedLine(state: State, menu: OpenMenu): string {
  const option = menu.options[menu.highlighted];
  const mark = paint(state.depth, "brand", "›");
  return option === undefined
    ? `${mark} None of these\n`
    : `${mark} ${option.number}  ${printableLine(option.title)}\n`;
}

function highlight(state: State, menu: OpenMenu, index: number): void {
  if (index === menu.highlighted) return;
  menu.highlighted = index;
  state.terminal.write(
    menu.inPlace ? redraw(menu.height, frameOf(state, menu)) : movedLine(state, menu),
  );
}

/** What replaces a closed menu: one line. */
function closingText(state: State, menu: OpenMenu, chosen: OptionView | undefined): string {
  const line = menuResult(state.depth, chosen);
  if (!menu.inPlace) return `${line}\n`;
  const rest = menu.height - 1;
  const erased = `${ERASE_LINE}\n`.repeat(rest);
  return `\r${ESC}[${menu.height}A${ERASE_LINE}${line}\n${erased}${ESC}[${rest}A`;
}

/** Leaves raw mode, then ends the menu's wait; the cursor is shown before, whatever failed. */
function leaveRawMode(state: State, done: () => void): void {
  try {
    state.input.setRawMode(false);
  } finally {
    done();
  }
}

function showCursor(state: State, menu: OpenMenu, done: () => void): void {
  menu.keys.removeAllListeners();
  menu.keys.destroy();
  try {
    state.terminal.write(SHOW_CURSOR);
  } finally {
    leaveRawMode(state, done);
  }
}

/** Closes the menu: its closing line, then, whatever failed, the cursor, raw mode and the wait. */
function closeMenu(state: State, menu: OpenMenu, result: MenuResult): void {
  const finish = state.finishMenu;
  state.menu = undefined;
  state.finishMenu = undefined;
  const chosen = typeof result === "object" ? result : undefined;
  try {
    state.terminal.write(closingText(state, menu, chosen));
  } finally {
    showCursor(state, menu, () => finish?.(result));
  }
}

function chosenOf(menu: OpenMenu): MenuResult {
  return menu.options[menu.highlighted] ?? "none";
}

function onKey(state: State, menu: OpenMenu, str: string | undefined, key: Key | undefined): void {
  if (state.menu !== menu) return;
  const move = keyMove(menu.options.length, menu.highlighted, str, key);
  if (move === undefined) return;
  if (move.kind === "highlight") return highlight(state, menu, move.index);
  closeMenu(state, menu, move.kind === "choose" ? chosenOf(menu) : "cancel");
}

function openMenu(
  state: State,
  options: readonly OptionView[],
  done: (result: MenuResult) => void,
): void {
  const keys = new PassThrough();
  emitKeypressEvents(keys);
  const frame = menuFrame(state.depth, widthOf(state.terminal.columns), options, 0);
  const block = {
    lastWritten: true,
    height: frame.length,
    widest: widest(frame),
    ownGlyphs: ownGlyphsOnly(frame),
  };
  const { rows, columns } = state.terminal;
  const inPlace = redrawable(block, { rows, columns }, widthOf(columns));
  const menu: OpenMenu = { options, keys, inPlace, height: frame.length, highlighted: 0 };
  state.menu = menu;
  state.finishMenu = done;
  keys.on("keypress", (str: string | undefined, key: Key | undefined) =>
    onKey(state, menu, str, key),
  );
  state.input.setRawMode(true);
  state.terminal.write(`${HIDE_CURSOR}${textOf(frame)}`);
}

function readMenu(state: State, options: readonly OptionView[]): Promise<MenuResult> {
  if (state.ended || state.closed || state.stop?.aborted === true)
    return Promise.resolve(undefined);
  return new Promise((resolve) => openMenu(state, options, resolve));
}

function readLine(state: State, prompt: string): Promise<LineRead> {
  if (state.ended || state.closed) return Promise.resolve(undefined);
  return new Promise((resolve) => {
    state.pending = "";
    state.waiting = resolve;
    state.terminal.write(prompt);
  });
}

/** Ends the open line read with the cancel marker; what was typed of it is dropped. */
function cancelLine(state: State): void {
  const waiting = state.waiting;
  if (waiting === undefined) return;
  state.waiting = undefined;
  state.pending = "";
  waiting(CANCELLED);
}

/** Gives the first complete line of the pending text to the waiting prompt; the rest is dropped. */
function deliver(state: State, text: string): void {
  // Only the new text is searched, so a long line costs no more than its length.
  const end = text.search(LINE_END);
  if (end === -1) {
    state.pending += text;
    return;
  }
  const line = `${state.pending}${text.slice(0, end)}`;
  state.pending = "";
  const waiting = state.waiting;
  state.waiting = undefined;
  waiting?.(line);
}

function receive(state: State, chunk: Buffer | string): void {
  if (state.menu !== undefined) {
    state.menu.keys.write(chunk);
    return;
  }
  const text = typeof chunk === "string" ? chunk : state.decoder.write(chunk);
  if (state.waiting !== undefined) return deliver(state, text);
  // No prompt is open: what was typed is dropped, and a live block stops being the last thing written.
  state.pending = "";
  for (const listener of state.inputListeners) listener();
}

function endInput(state: State): void {
  state.ended = true;
  const rest = `${state.pending}${state.decoder.end()}`;
  state.pending = "";
  if (state.menu !== undefined) return closeMenu(state, state.menu, undefined);
  const waiting = state.waiting;
  state.waiting = undefined;
  waiting?.(rest === "" ? undefined : rest);
}

/** Leaves the terminal as it was found: a menu still open is closed, which restores raw mode and the cursor. */
function shutdown(state: State): void {
  state.closed = true;
  try {
    if (state.menu !== undefined) closeMenu(state, state.menu, undefined);
  } finally {
    const waiting = state.waiting;
    state.waiting = undefined;
    waiting?.(undefined);
  }
}

/**
 * The only `data` listener on `input` while the view runs: it routes each chunk to the line prompt
 * in cooked mode, or, while a menu is open, to a private stream whose keys `emitKeypressEvents` decodes.
 */
export function createInputReader(
  input: Readable & { setRawMode(mode: boolean): unknown },
  terminal: TerminalOutput,
  depth: Depth,
  stop?: AbortSignal,
): InputReader {
  const state: State = {
    input,
    terminal,
    depth,
    decoder: new StringDecoder("utf8"),
    inputListeners: [],
    stop,
    waiting: undefined,
    menu: undefined,
    finishMenu: undefined,
    pending: "",
    ended: false,
    closed: false,
  };
  const onData = (chunk: Buffer | string): void => receive(state, chunk);
  const onEnd = (): void => endInput(state);
  input.on("data", onData);
  input.on("end", onEnd);
  input.on("close", onEnd);
  input.on("error", onEnd);
  const onAbort = (): void => {
    if (state.menu !== undefined) closeMenu(state, state.menu, undefined);
  };
  stop?.addEventListener("abort", onAbort, { once: true });
  return {
    line: (prompt) => readLine(state, prompt),
    menu: (options) => readMenu(state, options),
    cancel: () => cancelLine(state),
    onInput: (listener) => void state.inputListeners.push(listener),
    close: () => {
      if (state.closed) return;
      try {
        shutdown(state);
      } finally {
        stop?.removeEventListener("abort", onAbort);
        input.off("data", onData);
        input.off("end", onEnd);
        input.off("close", onEnd);
        input.off("error", onEnd);
        input.pause();
      }
    },
  };
}
