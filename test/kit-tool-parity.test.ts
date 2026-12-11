import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { XRPL_TYPES } from "../src/catalog/xrpl.ts";
import type * as XrplNetwork from "../src/networks/xrpl.ts";
import { installFetch, json, run, seen, useAgentTests, XRPL_API } from "./helpers/agent-run.ts";

/** The tool that the XRPL kit map lacks in this file. */
const LACKING = "xrpl_fee";

/** The tools that the XRPL kit map lacks in the next run: `LACKING` unless a test sets others. */
const lacking = vi.hoisted((): { tools: readonly string[] } => ({ tools: [] }));

vi.mock("../src/networks/xrpl.ts", async (importOriginal) => {
  const original = await importOriginal<typeof XrplNetwork>();
  const tools: typeof original.xrpl.tools = (options) =>
    Object.fromEntries(
      Object.entries(original.xrpl.tools(options)).filter(
        ([name]) => !lacking.tools.includes(name),
      ),
    );
  return { ...original, xrpl: { ...original.xrpl, tools } };
});

useAgentTests();

beforeEach(() => {
  lacking.tools = [LACKING];
});

/** The tool of an XRPL type, by the type's id. */
function toolOf(id: string): string {
  const tool = XRPL_TYPES.find((type) => type.id === id)?.plan[0]?.tool;
  if (tool === undefined) throw new Error(`No tool for ${id}`);
  return tool;
}

describe("[5.2a] Tool that the kit does not have", () => {
  it("[5.2a] refuses the start with one line that names the tool, before any request", async () => {
    installFetch({ [`${XRPL_API}/fee`]: json({}) });
    const { code, out } = await run(["xrpl fee now"]);

    expect(seen.err).toEqual([
      `The question catalog names a tool that the kit does not have: ${LACKING}.`,
    ]);
    expect(out).toBe("");
    expect(seen.requests).toEqual([]);
    expect(code).toBe(1);
  });

  it("[5.2a] refuses a question of another type the same way: the check covers every type", async () => {
    const { code, out } = await run(["solana network health"]);

    expect(seen.err).toEqual([
      `The question catalog names a tool that the kit does not have: ${LACKING}.`,
    ]);
    expect(out).toBe("");
    expect(seen.requests).toEqual([]);
    expect(code).toBe(1);
  });
});

describe("[5.2b] Tools that the kit does not have", () => {
  it("[5.2b] names every missing tool once, in catalog order, joined with a comma", async () => {
    // Set in the reverse of the catalog order: the line follows the catalog, not the kit map.
    const early = toolOf("xrpl.fee");
    const late = toolOf("xrpl.account_summary");
    lacking.tools = [late, early];
    const { code, out } = await run(["xrpl fee now"]);

    // The plural line for several tools, joined by ", " in catalog order (D-OP7).
    expect(seen.err).toEqual([
      `The question catalog names tools that the kit does not have: ${early}, ${late}.`,
    ]);
    expect(out).toBe("");
    expect(seen.requests).toEqual([]);
    expect(code).toBe(1);
  });
});
