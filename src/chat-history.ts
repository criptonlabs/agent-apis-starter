export const DEFAULT_HISTORY_TURNS = 5;

const INVALID_MESSAGE = "AGENT_HISTORY_TURNS must be a positive integer (for example 5).";

export function readHistoryTurns(
  env: Readonly<Record<string, string | undefined>>,
):
  | { readonly ok: true; readonly turns: number }
  | { readonly ok: false; readonly message: string } {
  const raw = env["AGENT_HISTORY_TURNS"];
  if (raw === undefined || raw === "") {
    return { ok: true, turns: DEFAULT_HISTORY_TURNS };
  }
  const turns = /^[0-9]+$/.test(raw) ? Number(raw) : 0;
  if (!Number.isSafeInteger(turns) || turns < 1) {
    return { ok: false, message: INVALID_MESSAGE };
  }
  return { ok: true, turns };
}
