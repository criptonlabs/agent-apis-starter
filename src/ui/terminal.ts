import { DISCLAIMER } from "../agent-tools.ts";
import type { Balance } from "../api-cost.ts";
import type { PlanStep, ProfileId } from "../catalog/types.ts";
import type { Messages } from "../dialogue/messages.ts";
import { modeText } from "../engine/modes.ts";
import type { ResponseMode } from "../engine/modes.ts";
import type { PlanView } from "../engine/plan.ts";
import { outcomeText } from "../engine/run.ts";
import type { ApiCall, NetworkId, SharedSessionBudget } from "../networks/index.ts";
import { printable, printableLine } from "../printable.ts";
import type { TurnRecord } from "./json.ts";
import { paint } from "./palette.ts";
import {
  costLines,
  disclaimerLines,
  headerText,
  ownGlyphsOnly,
  redraw,
  redrawable,
  repeatLine,
  sectionHeading,
  sideWidthOf,
  startBanner,
  statusText,
  stepLine,
  turnBlock,
  widest,
  widthOf,
} from "./render.ts";
import type { Status } from "./render.ts";
import type { Depth, TerminalOutput } from "./view.ts";

const INDENT = "  ";

/** What the header line of the banner and of every turn block says about the run. */
export interface RunHeader {
  readonly networks: readonly NetworkId[];
  readonly tier: "free" | "pro";
  readonly profile: ProfileId;
  readonly mode: ResponseMode;
}

/** The live turn block: it follows the plan's events, redrawn in place while it is the last thing written. */
export interface TurnBlock {
  started(step: PlanStep): void;
  /** The trace line of the step that ends next. */
  trace(line: string): void;
  ended(step: PlanStep, ok: boolean): void;
  stopAsked(): void;
  /** The plan is over: `done` after an answered outcome, `ended` after a refused or failed one. */
  finish(
    kind: "done" | "ended",
    calls: readonly ApiCall[],
    creditsBefore: Balance | undefined,
  ): void;
  /** Something was typed: the block is final, whatever comes next is appended. */
  typed(): void;
}

/** What surrounds a turn: the response mode, its requests, the credits before it and the session budget. */
export interface TurnEnd {
  readonly mode: ResponseMode;
  readonly calls: readonly ApiCall[];
  readonly credits: Balance | undefined;
  readonly budget: SharedSessionBudget | undefined;
}

export interface StyledView {
  /** The chat's prompt, `ask  `. */
  readonly chatPrompt: string;
  /** The prompt of a missing input, from its question text. */
  inputPrompt(text: string): string;
  banner(): void;
  /** The command-line question, shown like a chat line. */
  question(text: string): void;
  note(line: string, tone: "failed" | "muted"): void;
  /** The dialogue's lines, each a muted note (D-OP7 C). */
  say(lines: readonly string[]): void;
  /** Ends the line of a prompt that got no answer: the input ended or the read was cancelled. */
  endPrompt(): void;
  /** Draws the working block of a plan that starts. */
  turn(plan: PlanView, tools: readonly string[], stopping: boolean): TurnBlock;
  /** Something was typed while no prompt was open. */
  typed(): void;
  /** The answer, the cost, the invitation and the disclaimer. */
  endTurn(record: TurnRecord, turn: TurnEnd): void;
}

interface Context {
  readonly terminal: TerminalOutput;
  readonly depth: Depth;
  readonly width: number;
  readonly columns: number | undefined;
  readonly header: string;
  readonly chat: boolean;
  readonly messages: Messages;
}

function lineText(lines: readonly string[]): string {
  return lines.map((line) => `${line}\n`).join("");
}

interface Live {
  readonly steps: string[];
  running: number | undefined;
  begun: number;
  tool: string;
  stopping: boolean;
  height: number;
  final: boolean;
  traced: string;
}

function workingStatus(live: Live, tools: readonly string[], messages: Messages): Status {
  return {
    messages,
    kind: "working",
    step: Math.max(1, live.begun),
    steps: tools.length,
    tool: live.tool,
    stopping: live.stopping,
  };
}

/** The turn block, drawn now; every later event redraws it in place or appends to it. */
function createBlock(
  ctx: Context,
  plan: PlanView,
  tools: readonly string[],
  stopping: boolean,
): TurnBlock {
  const live: Live = {
    steps: [],
    running: undefined,
    begun: 0,
    tool: tools[0] ?? "",
    stopping,
    height: 0,
    final: false,
    traced: "",
  };
  const linesFor = (status: Status): readonly string[] =>
    turnBlock(ctx.depth, ctx.width, {
      columns: ctx.terminal.columns,
      header: ctx.header,
      status,
      plan,
      steps: live.steps,
    });
  // Redraws in place when the block is still the last thing written and fits; else the event is appended.
  const show = (status: Status, appended: string | undefined): void => {
    const next = linesFor(status);
    const block = {
      lastWritten: !live.final,
      height: next.length,
      widest: widest(next),
      ownGlyphs: ownGlyphsOnly(next),
    };
    const { rows, columns } = ctx.terminal;
    const fits = redrawable(block, { rows, columns }, ctx.width);
    if (fits) {
      ctx.terminal.write(redraw(live.height, next));
      live.height = next.length;
      return;
    }
    live.final = true;
    if (appended !== undefined) ctx.terminal.write(`${appended}\n`);
  };
  const working = (): Status => workingStatus(live, tools, ctx.messages);
  const first = linesFor(working());
  // One empty line between the question and the block.
  ctx.terminal.write(`\n${lineText(first)}`);
  live.height = first.length;
  const place = (line: string): void => {
    if (live.running === undefined) live.steps.push(line);
    else live.steps[live.running] = line;
  };
  return {
    started: (step) => {
      live.begun += 1;
      live.tool = step.tool;
      live.steps.push(stepLine(ctx.depth, live.stopping ? "stopping" : "running", step.tool));
      live.running = live.steps.length - 1;
      show(working(), undefined);
    },
    trace: (line) => void (live.traced = line),
    ended: (step, ok) => {
      const line = stepLine(ctx.depth, ok ? "ok" : "failed", step.tool, live.traced);
      place(line);
      live.running = undefined;
      show(working(), line);
    },
    stopAsked: () => {
      live.stopping = true;
      const { running } = live;
      if (running !== undefined) place(stepLine(ctx.depth, "stopping", live.tool));
      const note = paint(ctx.depth, "muted", "Stopping after this step");
      show(working(), `${INDENT}${note}`);
    },
    finish: (kind, calls, creditsBefore) => {
      const status: Status = { kind, calls, chat: ctx.chat, creditsBefore, messages: ctx.messages };
      show(status, `${INDENT}${statusText(ctx.depth, status)}`);
    },
    typed: () => void (live.final = true),
  };
}

/** The lines of what a turn answered: the outcome's text, then what the mode adds. */
function answerLines(record: TurnRecord, mode: ResponseMode): readonly string[] {
  const { type, outcome } = record;
  if (type === undefined || outcome === undefined) return [];
  return [outcomeText(outcome), modeText(mode, type, outcome)]
    .filter((block) => block !== "")
    .flatMap((block) => block.split("\n"))
    .map((line) => `${INDENT}${line}`);
}

/** The invitation of a failed outcome, one indented line each. */
function invitationLines(ctx: Context, record: TurnRecord): readonly string[] {
  const { outcome } = record;
  if (outcome?.kind !== "failed" || outcome.invitation === undefined) return [];
  return printable(outcome.invitation)
    .split("\n")
    .map((line) => `${INDENT}${paint(ctx.depth, "progress", line)}`);
}

function endLines(
  ctx: Context,
  record: TurnRecord,
  turn: TurnEnd,
  plan: PlanView | undefined,
): readonly string[] {
  const answer = answerLines(record, turn.mode);
  const cost = costLines(ctx.depth, ctx.width, {
    calls: turn.calls,
    creditsBefore: turn.credits,
    ...(turn.budget === undefined ? {} : { budget: turn.budget }),
  });
  return [
    ...(answer.length === 0 ? [] : ["", sectionHeading(ctx.depth, ctx.width, "Answer"), ...answer]),
    "",
    ...cost,
    ...(plan === undefined ? [] : ["", repeatLine(ctx.depth, plan)]),
    ...invitationLines(ctx, record),
    "",
    ...disclaimerLines(ctx.depth, ctx.width, DISCLAIMER),
  ];
}

/**
 * The styled view: everything goes to `terminal`, in order. It draws the banner, the live turn
 * block, the answer and the cost, with the pure builders of `render.ts`; no text reaches it that has
 * not been through `printable` or `printableLine`. The ready status and the chat hints are in the
 * language of `messages`.
 */
export function createStyledView(
  terminal: TerminalOutput,
  depth: Depth,
  run: { readonly header: RunHeader; readonly chat: boolean; readonly messages: Messages },
): StyledView {
  const { messages } = run;
  const width = widthOf(terminal.columns);
  const { columns } = terminal;
  const ctx: Context = {
    terminal,
    depth,
    width,
    columns,
    header: headerText(depth, sideWidthOf(columns, width), run.header),
    chat: run.chat,
    messages,
  };
  let block: TurnBlock | undefined;
  let plan: PlanView | undefined;
  const note = (line: string, tone: "failed" | "muted"): void => {
    terminal.write(`${INDENT}${paint(depth, tone, printableLine(line))}\n`);
  };
  return {
    chatPrompt: `${paint(depth, "brand", "ask")}  `,
    inputPrompt: (text) => paint(depth, "muted", `${INDENT}${printableLine(text)} `),
    banner: () => {
      const { networks } = run.header;
      const status: Status = { kind: "ready", networks, chat: run.chat, messages };
      const banner = { header: ctx.header, status, columns };
      terminal.write(lineText(startBanner(depth, width, banner)));
    },
    question: (text) => {
      terminal.write(`${paint(depth, "brand", "ask")}  ${printableLine(text)}\n`);
    },
    note,
    say: (lines) => {
      for (const line of lines) note(line, "muted");
    },
    endPrompt: () => void terminal.write("\n"),
    turn: (given, tools, stopping) => {
      plan = given;
      block = createBlock(ctx, given, tools, stopping);
      return block;
    },
    typed: () => block?.typed(),
    endTurn: (record, turn) => {
      terminal.write(lineText(endLines(ctx, record, turn, plan)));
      plan = undefined;
    },
  };
}
