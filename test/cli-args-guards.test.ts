import { describe, expect, it } from "vite-plus/test";
import { parseAgentArgs, USAGE } from "../src/cli-args.ts";

const PROFILES = [
  "general",
  "analyst",
  "market",
  "payments",
  "stablecoins",
  "operations",
  "verification",
] as const;

describe("Profiles", () => {
  it.each(PROFILES)("[5.2a] accepts the profile %s", (profile) => {
    expect(parseAgentArgs(["--profile", profile])).toEqual({
      ok: true,
      question: "",
      inputs: {},
      profile,
      json: false,
      list: false,
      routes: false,
      help: false,
    });
  });
});

describe("Usage", () => {
  it("[5.2a] is the fixed help text", () => {
    expect(USAGE).toBe(
      [
        "Usage: pnpm agent [question] [flags]",
        "  --type <id>             run this question type, with no model",
        "  --input <name>=<value>  an input of the type (repeatable; needs --type)",
        "  --profile <profile>     the question types to consider and the default mode: general, analyst, market, payments, stablecoins, operations or verification",
        "  --mode <mode>           what follows the answer: minimal, balanced or extended",
        "  --json                  print one JSON document per question and never ask",
        "  --list                  list the question types",
        "  --routes                with --list, also print each type's routes",
        "  --help                  show this help",
      ].join("\n"),
    );
  });
});

describe("Input names", () => {
  it("takes a name of one character", () => {
    const parsed = parseAgentArgs(["--type", "xrpl.fee", "--input", "a=1"]);

    expect(parsed.ok ? parsed.inputs : undefined).toEqual({ a: "1" });
  });

  it.each(["novalue", "=5"])("refuses %j, which has no name", (item) => {
    expect(parseAgentArgs(["--type", "xrpl.fee", "--input", item])).toEqual({
      ok: false,
      message: `--input needs <name>=<value>: ${item}`,
    });
  });
});

describe("Parser refusals", () => {
  it("keeps only the first line of the parser's message", () => {
    expect(parseAgentArgs(["--ab\ncd"])).toEqual({ ok: false, message: "Unknown option '--ab" });
  });
});
