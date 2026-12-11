import { payInvitation } from "./invitation.ts";
import { describeError } from "./kit-error.ts";
import { NETWORKS } from "./networks/index.ts";
import type { NetworkAdapter } from "./networks/index.ts";
import { printable, printableLine } from "./printable.ts";

type Outcome =
  | { readonly adapter: NetworkAdapter; readonly data: unknown }
  | { readonly adapter: NetworkAdapter; readonly error: unknown };

async function attempt(adapter: NetworkAdapter): Promise<Outcome> {
  try {
    const result = await adapter.quickstart();
    return { adapter, data: result.data };
  } catch (error) {
    return { adapter, error };
  }
}

function failureLines(failures: readonly { adapter: NetworkAdapter; error: unknown }[]): string[] {
  const lines = failures.map(({ adapter, error }) =>
    printableLine(`${adapter.name}: ${describeError(error)}`),
  );
  const invitations = failures.map(({ error }) => payInvitation(error));
  for (const text of new Set(invitations)) {
    if (text !== undefined) lines.push(printableLine(text));
  }
  return lines;
}

export async function runQuickstart(io: {
  readonly out: (text: string) => void;
  readonly err: (text: string) => void;
}): Promise<number> {
  const outcomes = await Promise.all(NETWORKS.map(attempt));
  const answers = Object.fromEntries(
    outcomes.flatMap((outcome) => ("data" in outcome ? [[outcome.adapter.id, outcome.data]] : [])),
  );
  if (Object.keys(answers).length > 0) io.out(printable(JSON.stringify(answers, null, 2)));
  const failures = outcomes.flatMap((outcome) => ("error" in outcome ? [outcome] : []));
  for (const line of failureLines(failures)) io.err(line);
  return failures.length === 0 ? 0 : 1;
}

if (import.meta.main)
  process.exitCode = await runQuickstart({ out: console.log, err: console.error });
