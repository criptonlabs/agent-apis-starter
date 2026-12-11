/** The output stream of a terminal: what the styled view needs of `tty.WriteStream`. */
export interface TerminalOutput {
  write(text: string): unknown;
  readonly columns?: number;
  /** Undefined: an unknown height, so nothing is redrawn. */
  readonly rows?: number;
  getColorDepth(env?: Readonly<Record<string, string | undefined>>): number;
}

export type Depth = "truecolor" | "basic";

export type View =
  | { readonly kind: "json" }
  | { readonly kind: "plain"; readonly prompts: boolean }
  | { readonly kind: "styled"; readonly depth: Depth };

type Env = Readonly<Record<string, string | undefined>>;

const BASIC_COLORS = 4;
const TRUE_COLOR = 24;

/** The environment without an empty `NO_COLOR`, which a terminal of Node 24.3.0 reads as no color. */
function withoutEmptyNoColor(env: Env): Env {
  if (env["NO_COLOR"] !== "") return env;
  return Object.fromEntries(Object.entries(env).filter(([name]) => name !== "NO_COLOR"));
}

/** The colors the terminal shows with this environment; 0 when there is nothing to color. */
function colorDepth(terminal: TerminalOutput | undefined, env: Env): number {
  if (terminal === undefined) return 0;
  const noColor = env["NO_COLOR"];
  if (noColor !== undefined && noColor !== "") return 0;
  return terminal.getColorDepth(withoutEmptyNoColor(env));
}

/** Which view a run uses: `--json`, the styled terminal, or plain text. */
export function viewOf(run: {
  readonly json: boolean;
  readonly interactive: boolean;
  readonly terminal: TerminalOutput | undefined;
  readonly rawMode: boolean;
  readonly env: Env;
}): View {
  if (run.json) return { kind: "json" };
  const depth = colorDepth(run.terminal, run.env);
  if (!run.interactive || !run.rawMode || depth < BASIC_COLORS) {
    return { kind: "plain", prompts: run.interactive };
  }
  return { kind: "styled", depth: depth >= TRUE_COLOR ? "truecolor" : "basic" };
}
