import { DISCLAIMER } from "../agent-tools.ts";
import { costBlock } from "../api-cost.ts";
import { modeText } from "../engine/modes.ts";
import { outcomeText } from "../engine/run.ts";
import type { TurnContext, TurnRecord } from "./json.ts";

/** The blocks that a plan's outcome puts on `out`: its own text, then what the mode adds. */
function outcomeBlocks(record: TurnRecord, turn: TurnContext): readonly string[] {
  const { type, outcome } = record;
  if (type === undefined || outcome === undefined) return [];
  return [outcomeText(outcome), modeText(turn.mode, type, outcome)].filter((block) => block !== "");
}

/** Prints what the turn answered, the API requests and their cost, the invitation and the disclaimer. */
export function printPlainTurn(
  out: (text: string) => void,
  record: TurnRecord,
  turn: TurnContext,
): void {
  const { outcome } = record;
  for (const block of outcomeBlocks(record, turn)) out(block);
  out(costBlock(turn.calls, turn.credits));
  if (outcome?.kind === "failed" && outcome.invitation !== undefined) out(outcome.invitation);
  out(DISCLAIMER);
}
