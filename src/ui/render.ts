import { stripVTControlCharacters } from "node:util";
import { budgetLeft, callCosts, creditsOf, paidOf } from "../api-cost.ts";
import type { Balance } from "../api-cost.ts";
import type { ProfileId } from "../catalog/types.ts";
import type { Messages } from "../dialogue/messages.ts";
import type { ResponseMode } from "../engine/modes.ts";
import type { PlanView } from "../engine/plan.ts";
import type { ApiCall, NetworkId, SharedSessionBudget } from "../networks/index.ts";
import { printableLine } from "../printable.ts";
import type { OptionView } from "../resolve/options.ts";
import { orbiRows } from "./orbi.ts";
import type { OrbiState } from "./orbi.ts";
import { paint } from "./palette.ts";
import type { Depth } from "./view.ts";

const INDENT = "  ";
const MAX_WIDTH = 72;
const MIN_WIDTH = 40;
const NAME = "criptonlabs agent";
const MENU_HEADING = "Pick a question type";
const MENU_ROUTE_INDENT = "       ";
const LABEL_WIDTH = 21;
const MIN_DOTS = 3;
const ESC = String.fromCodePoint(0x1b);
const ORBI_COLUMN = 14;
const NETWORK_NAMES: Readonly<Record<NetworkId, string>> = { xrpl: "XRPL", solana: "Solana" };

/** The status and hint side lines of the start banner and the turn block; `messages` holds the ready status and the chat hints. */
export type Status =
  | {
      readonly kind: "ready";
      readonly networks: readonly NetworkId[];
      readonly chat: boolean;
      readonly messages: Messages;
    }
  | {
      readonly kind: "working";
      readonly step: number;
      readonly steps: number;
      readonly tool: string;
      readonly stopping: boolean;
      readonly messages: Messages;
    }
  | {
      readonly kind: "done" | "ended";
      readonly calls: readonly ApiCall[];
      readonly chat: boolean;
      /** The credits before the turn, for the credits it spent; undefined when not known. */
      readonly creditsBefore?: Balance | undefined;
      readonly messages: Messages;
    };

/** The width of the view: the terminal's columns, between 40 and 72; 72 when they are not known. */
export function widthOf(columns: number | undefined): number {
  return Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, columns ?? MAX_WIDTH));
}

function rule(width: number): string {
  return "─".repeat(width);
}

/** The header cut after the last whole part that fits, then ` ...`; at a character when no part fits. */
function cutAtPart(parts: readonly string[], width: number): string {
  for (let kept = parts.length - 1; kept >= 1; kept -= 1) {
    const text = `${NAME}  ${parts.slice(0, kept).join(" · ")} ...`;
    if (text.length <= width) return text;
  }
  return `${`${NAME}  ${parts.join(" · ")}`.slice(0, Math.max(0, width - 3))}...`;
}

/** The header side line: the name in bold white, the rest in muted, at most `width` characters. */
export function headerText(
  depth: Depth,
  width: number,
  header: {
    readonly networks: readonly NetworkId[];
    readonly tier: "free" | "pro";
    readonly profile: ProfileId;
    readonly mode: ResponseMode;
  },
): string {
  const parts = [header.networks.join(" + "), `${header.tier} tier`, header.profile, header.mode];
  const full = `${NAME}  ${parts.join(" · ")}`;
  const text = full.length > width ? cutAtPart(parts, width) : full;
  return (
    paint(depth, "white", text.slice(0, NAME.length), { bold: true }) +
    paint(depth, "muted", text.slice(NAME.length))
  );
}

function requestsText(count: number): string {
  return count === 1 ? "1 request" : `${count} requests`;
}

/** The distinct cost texts of the calls, in the order they first appear. */
function costsOf(calls: readonly ApiCall[]): readonly string[] {
  return [...new Set(callCosts(calls).map(({ cost }) => printableLine(cost)))];
}

/** The turn's totals, as the receipt's: what was paid, the credits spent; else the distinct cost texts. */
function totalsText(calls: readonly ApiCall[], before: Balance | undefined): string {
  const paid = paidOf(calls);
  const credits = creditsOf(calls, before);
  const totals = [
    ...(paid.length === 0 ? [] : [`paid ${paid.join(", ")}`]),
    ...(credits === undefined ? [] : [`credits ${spentText(credits.spent)}`]),
  ];
  return totals.length === 0 ? costsOf(calls).join(", ") : printableLine(totals.join(" · "));
}

function doneText(calls: readonly ApiCall[], before: Balance | undefined): string {
  if (calls.length === 0) return "no API requests";
  return `${requestsText(calls.length)} · ${totalsText(calls, before)}`;
}

/** The networks of the ready status: one network's name, else both in the language. */
function networksText(networks: readonly NetworkId[], messages: Messages): string {
  const [only] = networks;
  return networks.length === 1 && only !== undefined
    ? NETWORK_NAMES[only]
    : messages.text("networksBoth");
}

/** The status side line of a banner or block, also the final line of a block that is appended. */
export function statusText(depth: Depth, status: Status): string {
  switch (status.kind) {
    case "ready": {
      const networks = networksText(status.networks, status.messages);
      return status.messages.text("ready", { networks });
    }
    case "working": {
      const where = `step ${status.step} of ${status.steps} · ${printableLine(status.tool)}`;
      return `${paint(depth, "progress", "Working")} · ${where}`;
    }
    case "done":
      return `${paint(depth, "brand", "Done")} · ${doneText(status.calls, status.creditsBefore)}`;
    default:
      return `${paint(depth, "muted", "Done")} · ${doneText(status.calls, status.creditsBefore)}`;
  }
}

function hintText(status: Status): string | undefined {
  if (status.kind === "working") {
    return status.stopping ? "Stopping after this step" : "Ctrl+C stops after this step";
  }
  if (!status.chat) return undefined;
  return status.messages.text(status.kind === "ready" ? "readyHint" : "nextHint");
}

function sideLinesOf(depth: Depth, header: string, status: Status): readonly string[] {
  const hint = hintText(status);
  return [
    header,
    statusText(depth, status),
    ...(hint === undefined ? [] : [paint(depth, "muted", hint)]),
  ];
}

function orbiStateOf(status: Status): OrbiState {
  if (status.kind === "working") return "working";
  return status.kind === "done" ? "done" : "idle";
}

type Token = { readonly escape: boolean; readonly text: string };

/** The text in its escape sequences (`ESC ... m`) and its visible characters. */
function tokensOf(text: string): readonly Token[] {
  const found: Token[] = [];
  for (let at = 0; at < text.length;) {
    const end = text.codePointAt(at) === ESC.codePointAt(0) ? text.indexOf("m", at) + 1 : 0;
    const size = end > at ? end - at : String.fromCodePoint(text.codePointAt(at) ?? 0).length;
    found.push({ escape: end > at, text: text.slice(at, at + size) });
    at += size;
  }
  return found;
}

/** The text cut at `max` visible characters, ending in `...`; its escape sequences are all kept, so styles close. */
function cutAt(text: string, max: number): string {
  const tokens = tokensOf(text);
  if (tokens.filter(({ escape }) => !escape).length <= max) return text;
  const room = Math.max(0, max - 3);
  let shown = 0;
  return tokens
    .map(({ escape, text: part }) => {
      if (escape) return part;
      shown += 1;
      if (shown <= room) return part;
      return shown === room + 1 ? "..." : "";
    })
    .join("");
}

const OWN_GLYPHS = new Set(Array.from("▀▄█·─●○◐›↑↓"));

/** Whether every character of the lines is printable ASCII or one of the view's own glyphs. */
export function ownGlyphsOnly(lines: readonly string[]): boolean {
  return lines.every((line) =>
    Array.from(stripVTControlCharacters(line)).every((character) => {
      const code = character.codePointAt(0) ?? 0;
      return (code >= 0x20 && code <= 0x7e) || OWN_GLYPHS.has(character);
    }),
  );
}

/** The width of the widest line, after its escape sequences are taken away. */
export function widest(lines: readonly string[]): number {
  return Math.max(0, ...lines.map((line) => Array.from(stripVTControlCharacters(line)).length));
}

/** The width left beside the Orbi column (two spaces, 10 cells, two spaces) of a terminal of `columns`. */
export function sideWidthOf(columns: number | undefined, width: number): number {
  return (columns ?? width) - ORBI_COLUMN;
}

/**
 * The 4 rows of the Orbi, each indented, with a side line beside the rows that have one. Given a
 * side width, a longer side line is cut at it with `...`.
 */
export function orbiBlock(
  depth: Depth,
  state: OrbiState,
  sideLines: readonly string[],
  sideWidth = Number.POSITIVE_INFINITY,
): readonly string[] {
  return orbiRows(state, depth).map((row, index) => {
    const side = sideLines[index];
    return side === undefined
      ? `${INDENT}${row}`.trimEnd()
      : `${INDENT}${row}${INDENT}${cutAt(side, sideWidth)}`;
  });
}

/** The idle Orbi with the header and the ready status, then a rule of the width. */
export function startBanner(
  depth: Depth,
  width: number,
  banner: {
    readonly header: string;
    readonly status: Status;
    readonly columns?: number | undefined;
  },
): readonly string[] {
  const sides = sideLinesOf(depth, banner.header, banner.status);
  const sideWidth = sideWidthOf(banner.columns, width);
  return [...orbiBlock(depth, "idle", sides, sideWidth), paint(depth, "muted", rule(width))];
}

/** `Name ` and a rule up to the width. */
export function sectionHeading(
  depth: Depth,
  width: number,
  name: "Plan" | "Answer" | "Cost",
): string {
  return paint(depth, "muted", `${name} ${rule(width - name.length - 1)}`);
}

/** The summary's parts joined by ` · `, split at the separators into as few lines as fit `columns`. */
function summaryLines(parts: readonly string[], columns: number): readonly string[] {
  return parts
    .reduce<string[]>((lines, part) => {
      const last = lines.at(-1);
      if (last === undefined || `${INDENT}${last} · ${part}`.length > columns) {
        return [...lines, part];
      }
      return [...lines.slice(0, -1), `${last} · ${part}`];
    }, [])
    .map((line) => `${INDENT}${line}`);
}

/** The width of the longest name. */
function longestName(pairs: readonly (readonly [string, string])[]): number {
  return Math.max(0, ...pairs.map(([name]) => name.length));
}

/** The costs of the routes in one column when every padded line fits; else each cost under its route. */
function routeLines(depth: Depth, columns: number, plan: PlanView): readonly string[] {
  const pairs = plan.routes.map(
    ({ route, cost }) => [printableLine(route), printableLine(cost)] as const,
  );
  const longest = longestName(pairs);
  const fits = pairs.every(
    ([route, cost]) => `${INDENT}${route.padEnd(longest)}${INDENT}${cost}`.length <= columns,
  );
  return pairs.flatMap(([route, cost]) =>
    fits
      ? [`${INDENT}${route.padEnd(longest)}${INDENT}${paint(depth, "muted", cost)}`]
      : [`${INDENT}${route}`, `${INDENT}${INDENT}${paint(depth, "muted", cost)}`],
  );
}

/** One line per input, the names padded to the longest. */
function inputLines(plan: PlanView): readonly string[] {
  const pairs = plan.inputs.map(
    ([name, value]) => [printableLine(name), printableLine(value)] as const,
  );
  const longest = longestName(pairs);
  return pairs.map(([name, value]) => `${INDENT}${name.padEnd(longest)}${INDENT}${value}`);
}

/**
 * The compact `Plan` section: the muted heading, the summary split into as few lines as fit, a line
 * per route with its cost and a line per input. `columns` is the terminal's width, `width` when not given.
 */
export function planSection(
  depth: Depth,
  width: number,
  plan: PlanView,
  columns = width,
): readonly string[] {
  const summary = [plan.id, plan.title, plan.network, `chosen by ${plan.chosenBy}`];
  return [
    sectionHeading(depth, width, "Plan"),
    ...summaryLines(summary.map(printableLine), columns),
    ...routeLines(depth, columns, plan),
    ...inputLines(plan),
  ];
}

/** The line after the `Cost` section that repeats the plan, muted and whole. */
export function repeatLine(depth: Depth, plan: PlanView): string {
  return paint(depth, "muted", `${INDENT}Repeat  ${printableLine(plan.repeat)}`);
}

/** `text` in rows of at most `width`, broken between words, each muted; a longer word stays whole. */
export function disclaimerLines(depth: Depth, width: number, text: string): readonly string[] {
  const rows = printableLine(text)
    .split(" ")
    .reduce<string[]>((found, word) => {
      const last = found.at(-1);
      if (last === undefined || last.length + 1 + word.length > width) return [...found, word];
      return [...found.slice(0, -1), `${last} ${word}`];
    }, []);
  return rows.map((row) => paint(depth, "muted", row));
}

/** The mark and text of a step in its state. */
export function stepLine(
  depth: Depth,
  state: "running" | "stopping" | "ok" | "failed",
  tool: string,
  trace?: string,
): string {
  const name = printableLine(tool);
  if (state === "ok")
    return `${INDENT}${paint(depth, "brand", "●")} ${printableLine(trace ?? name)}`;
  if (state === "failed") {
    return `${INDENT}${paint(depth, "failed", "○")} ${printableLine(trace ?? name)}`;
  }
  const stopping = state === "stopping" ? paint(depth, "muted", " · stopping after this step") : "";
  return `${INDENT}${paint(depth, "progress", "◐")} ${name}: ${paint(depth, "progress", "running")}${stopping}`;
}

/** The turn block: the Orbi with its status, the plan, and the step lines. */
export function turnBlock(
  depth: Depth,
  width: number,
  turn: {
    readonly columns?: number | undefined;
    readonly header: string;
    readonly status: Status;
    readonly plan: PlanView;
    readonly steps: readonly string[];
  },
): readonly string[] {
  const sides = sideLinesOf(depth, turn.header, turn.status);
  const sideWidth = sideWidthOf(turn.columns, width);
  return [
    ...orbiBlock(depth, orbiStateOf(turn.status), sides, sideWidth),
    "",
    ...planSection(depth, width, turn.plan, turn.columns),
    ...turn.steps,
  ];
}

function fitsRows(
  block: { readonly lastWritten: boolean; readonly height: number },
  rows?: number,
): boolean {
  return block.lastWritten && rows !== undefined && block.height <= rows - 1;
}

/** Whether `columns` is known, at least the view's `width` and at least the `widest` line. */
function fitsColumns(columns: number | undefined, widestLine: number, width: number): boolean {
  return columns !== undefined && columns >= width && columns >= widestLine;
}

/**
 * Whether the old block is still the last thing written, `rows` is known and the new block fits in
 * `rows - 1`. With the terminal's `columns` and the `width` of the view, also whether `columns` is
 * known, at least `width` and at least the `widest` line: a terminal wraps a wider line onto more rows.
 */
export function redrawable(
  block: {
    readonly lastWritten: boolean;
    readonly height: number;
    readonly widest: number;
    /** False when a line holds a character that a terminal may show wider than one column. */
    readonly ownGlyphs: boolean;
  },
  terminal: { readonly rows: number | undefined; readonly columns: number | undefined },
  width: number,
): boolean {
  if (!block.ownGlyphs) return false;
  return fitsRows(block, terminal.rows) && fitsColumns(terminal.columns, block.widest, width);
}

/** Back to the top of the old block, then each line over an erased one. */
export function redraw(oldHeight: number, lines: readonly string[]): string {
  const up = oldHeight > 0 ? `${ESC}[${oldHeight}A` : "";
  return `\r${up}${lines.map((line) => `${ESC}[2K${line}\n`).join("")}`;
}

function menuHeadLines(depth: Depth, width: number, count: number): readonly string[] {
  const hint = `↑↓ move · 1-${count} · enter · esc`;
  if (MENU_HEADING.length + INDENT.length + hint.length <= width) {
    return [`${MENU_HEADING}${INDENT}${paint(depth, "muted", hint)}`];
  }
  return [MENU_HEADING, `${INDENT}${paint(depth, "muted", hint)}`];
}

function optionRows(depth: Depth, option: OptionView, highlighted: boolean): readonly string[] {
  const title = printableLine(option.title);
  const shown = highlighted ? paint(depth, "brand", title, { bold: true }) : title;
  const mark = highlighted ? paint(depth, "brand", "› ") : INDENT;
  const routes = option.plan.map(({ route, cost }) =>
    paint(depth, "muted", printableLine(`${route} ${cost}`)),
  );
  return [
    `${mark}${option.number}  ${shown} · ${printableLine(option.network)}`,
    ...routes.map((route) => `${MENU_ROUTE_INDENT}${route}`),
  ];
}

function noneRow(depth: Depth, highlighted: boolean): string {
  if (!highlighted) return `${INDENT}   None of these`;
  return `${paint(depth, "brand", "› ")}   ${paint(depth, "brand", "None of these", { bold: true })}`;
}

/** The option menu: the heading and hint, each option with its routes, and `None of these`. */
export function menuFrame(
  depth: Depth,
  width: number,
  options: readonly OptionView[],
  highlighted: number,
): readonly string[] {
  return [
    ...menuHeadLines(depth, width, options.length),
    ...options.flatMap((option, index) => optionRows(depth, option, index === highlighted)),
    noneRow(depth, highlighted === options.length),
  ];
}

/** The line that replaces a closed menu. */
export function menuResult(depth: Depth, chosen: OptionView | undefined): string {
  const answer = chosen === undefined ? "none" : `${chosen.number}  ${printableLine(chosen.title)}`;
  return `${MENU_HEADING} ${paint(depth, "brand", "›")} ${answer}`;
}

function amounts(balance: Balance): string {
  return Object.entries(balance)
    .map(([denomination, amount]) => `${denomination} ${amount}`)
    .join(", ");
}

function spentText(spent: Balance | null): string {
  if (spent === null) return "not known";
  const changed = Object.fromEntries(Object.entries(spent).filter(([, amount]) => amount !== "0"));
  return amounts(changed) || "0";
}

function oneCostLine(calls: readonly ApiCall[]): string {
  const failed = calls.filter(({ ok }) => !ok).length;
  const suffix = failed === 0 ? "" : ` · ${failed} failed`;
  return `${INDENT}${requestsText(calls.length)} · ${costsOf(calls).join(", ")}${suffix}`;
}

function receiptLine(
  depth: Depth,
  width: number,
  call: ReturnType<typeof callCosts>[number],
): string {
  const path = printableLine(call.path);
  const cost = `${call.ok ? "" : "failed, "}${printableLine(call.cost)}`;
  const dots = width - INDENT.length - path.length - cost.length - 2;
  if (dots < MIN_DOTS) return `${INDENT}${path} ${cost}`;
  return `${INDENT}${path} ${paint(depth, "muted", ".".repeat(dots))} ${cost}`;
}

function totalLine(depth: Depth, label: string, value: string): string {
  const pad = " ".repeat(Math.max(1, LABEL_WIDTH - label.length));
  return `${INDENT}${paint(depth, "muted", label)}${pad}${printableLine(value)}`;
}

function paidLines(
  depth: Depth,
  calls: readonly ApiCall[],
  budget?: SharedSessionBudget,
): readonly string[] {
  const paid = paidOf(calls);
  if (paid.length === 0) return [];
  const left = budget === undefined ? [] : [budgetLeft(budget.limit, budget.spent())];
  return [
    totalLine(depth, "Paid", paid.join(", ")),
    ...left.map((value) => totalLine(depth, "Session budget left", value)),
  ];
}

function creditLines(
  depth: Depth,
  calls: readonly ApiCall[],
  before: Balance | undefined,
): readonly string[] {
  const credits = creditsOf(calls, before);
  if (credits === undefined) return [];
  return [
    totalLine(depth, "Credits spent", spentText(credits.spent)),
    totalLine(depth, "Credits left", amounts(credits.left)),
  ];
}

/** The `Cost` section: the heading, then one line, or the receipt when a request cost money, credits or is not known. */
export function costLines(
  depth: Depth,
  width: number,
  turn: {
    readonly calls: readonly ApiCall[];
    readonly creditsBefore: Balance | undefined;
    readonly budget?: SharedSessionBudget;
  },
): readonly string[] {
  const heading = sectionHeading(depth, width, "Cost");
  if (turn.calls.length === 0) return [heading, `${INDENT}No API requests.`];
  if (turn.calls.every(({ cost }) => cost.kind === "none"))
    return [heading, oneCostLine(turn.calls)];
  return [
    heading,
    ...callCosts(turn.calls).map((call) => receiptLine(depth, width, call)),
    `${INDENT}${paint(depth, "muted", rule(width - INDENT.length))}`,
    ...paidLines(depth, turn.calls, turn.budget),
    ...creditLines(depth, turn.calls, turn.creditsBefore),
  ];
}
