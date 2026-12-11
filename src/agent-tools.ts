import { kitErrorJson } from "./kit-error.ts";
import { adapterOfTool } from "./networks/index.ts";

/** What a paid call cost, as the kit reports it. */
export interface PaymentReceipt {
  readonly amount: string;
  readonly asset: string;
  readonly network: string;
}

/** One line: the tool name, then `ok` (with the payment of a paid call) or the error code. */
export function traceLine(
  toolName: string,
  outcome:
    | { readonly ok: true; readonly paid?: PaymentReceipt }
    | { readonly ok: false; readonly code: string },
): string {
  if (!outcome.ok) return `${toolName}: ${outcome.code}`;
  const { paid } = outcome;
  if (paid === undefined) return `${toolName}: ok`;
  return `${toolName}: ok (paid ${paid.amount} ${adapterOfTool(toolName)?.assetName(paid.asset) ?? paid.asset} on ${paid.network})`;
}

/** Ends every turn of the agent. */
export const DISCLAIMER =
  "This agent only shows data from the Criptonlabs API. It cannot give investment, financial, legal or tax advice.";

/** The code in the `json` that a kit tool's error carries. */
function toolJsonCode(error: unknown): string | undefined {
  const candidate = error as { json?: { code?: unknown } | null } | null | undefined;
  const code = candidate?.json?.code;
  return typeof code === "string" ? code : undefined;
}

/** A short code for a failed tool call: the kit's code, the error's name, or `error`. */
export function toolErrorCode(error: unknown): string {
  const kitCode = toolJsonCode(error) ?? kitErrorJson(error)?.code;
  if (kitCode !== undefined) return kitCode;
  return error instanceof Error ? error.name : "error";
}
