import { Wallet } from "xrpl";
import { describe, expect, it } from "vite-plus/test";
import { parseAgentArgs, USAGE } from "../src/cli-args.ts";

// A throwaway address generated in memory.
const ADDRESS = Wallet.generate().classicAddress;

describe("Agent flags", () => {
  it("[5.2a] joins the words of the question with one space", () => {
    expect(parseAgentArgs(["What", "is", "the", "xrpl", "fee?"])).toEqual({
      ok: true,
      question: "What is the xrpl fee?",
      inputs: {},
      json: false,
      list: false,
      routes: false,
      help: false,
    });
  });

  it("[5.2a] reads no question as an empty one", () => {
    expect(parseAgentArgs([])).toEqual({
      ok: true,
      question: "",
      inputs: {},
      json: false,
      list: false,
      routes: false,
      help: false,
    });
  });

  it("[5.2a] Input value that holds an equals sign", () => {
    const argv = [
      "--type",
      "xrpl.account_lines",
      "--input",
      `address=${ADDRESS}`,
      "--input",
      "marker=a=b",
    ];

    expect(parseAgentArgs(argv)).toEqual({
      ok: true,
      question: "",
      type: "xrpl.account_lines",
      inputs: { address: ADDRESS, marker: "a=b" },
      json: false,
      list: false,
      routes: false,
      help: false,
    });
  });

  it("[5.2a] keeps the question beside a forced type", () => {
    const argv = ["summary", "--type", "xrpl.account_summary", "of", ADDRESS];

    expect(parseAgentArgs(argv)).toEqual({
      ok: true,
      question: `summary of ${ADDRESS}`,
      type: "xrpl.account_summary",
      inputs: {},
      json: false,
      list: false,
      routes: false,
      help: false,
    });
  });

  it("[5.2a] reads the profile, the listing and the help", () => {
    expect(parseAgentArgs(["--list", "--profile", "operations"])).toEqual({
      ok: true,
      question: "",
      inputs: {},
      profile: "operations",
      json: false,
      list: true,
      routes: false,
      help: false,
    });
    expect(parseAgentArgs(["--help"])).toEqual({
      ok: true,
      question: "",
      inputs: {},
      json: false,
      list: false,
      routes: false,
      help: true,
    });
  });

  it.each([
    { name: "an unknown flag", argv: ["--verbose", "fee"], names: "--verbose" },
    { name: "--input without --type", argv: ["--input", `address=${ADDRESS}`], names: "--type" },
    { name: "an unknown profile", argv: ["--profile", "trading", "fee"], names: "--profile" },
    { name: "an unknown mode", argv: ["--mode", "verbose", "fee"], names: "--mode" },
    { name: "--mode without its value", argv: ["--mode"], names: "--mode" },
    { name: "--type without its id", argv: ["--type"], names: "--type" },
  ])("refuses $name, naming it", ({ argv, names }) => {
    const parsed = parseAgentArgs(argv);

    expect(parsed.ok).toBe(false);
    expect(parsed.ok ? "" : parsed.message).toContain(names);
    expect(parsed.ok ? "" : parsed.message).not.toContain("\n");
  });

  it.each(["minimal", "balanced", "extended"] as const)("[5.2a] reads --mode %s", (mode) => {
    expect(parseAgentArgs(["--mode", mode, "xrpl", "fee"])).toEqual({
      ok: true,
      question: "xrpl fee",
      inputs: {},
      mode,
      json: false,
      list: false,
      routes: false,
      help: false,
    });
  });

  it("names the unknown mode", () => {
    expect(parseAgentArgs(["--mode", "verbose"])).toEqual({
      ok: false,
      message: "Unknown --mode: verbose",
    });
  });

  it.each([
    { flag: "--mode", name: "100,000", value: "y".repeat(100_000), shown: `${"y".repeat(64)}...` },
    { flag: "--mode", name: "65", value: `${"y".repeat(64)}z`, shown: `${"y".repeat(64)}...` },
    { flag: "--mode", name: "64", value: `${"y".repeat(63)}z`, shown: `${"y".repeat(63)}z` },
    {
      flag: "--profile",
      name: "100,000",
      value: "y".repeat(100_000),
      shown: `${"y".repeat(64)}...`,
    },
    { flag: "--profile", name: "65", value: `${"y".repeat(64)}z`, shown: `${"y".repeat(64)}...` },
    { flag: "--profile", name: "64", value: `${"y".repeat(63)}z`, shown: `${"y".repeat(63)}z` },
  ])("names an unknown $flag value of $name characters, up to 64", ({ flag, value, shown }) => {
    expect(parseAgentArgs([flag, value])).toEqual({
      ok: false,
      message: `Unknown ${flag}: ${shown}`,
    });
  });

  it.each([
    { name: "without a question", argv: ["--json"], question: "" },
    { name: "with a question", argv: ["--json", "xrpl", "fee"], question: "xrpl fee" },
  ])("[5.2a] reads --json $name", ({ argv, question }) => {
    expect(parseAgentArgs(argv)).toEqual({
      ok: true,
      question,
      inputs: {},
      json: true,
      list: false,
      routes: false,
      help: false,
    });
  });

  it("[5.2a] reads --routes beside the listing", () => {
    expect(parseAgentArgs(["--list", "--routes", "--profile", "stablecoins"])).toEqual({
      ok: true,
      question: "",
      inputs: {},
      profile: "stablecoins",
      json: false,
      list: true,
      routes: true,
      help: false,
    });
  });

  it("Repeated --json is accepted", () => {
    expect(parseAgentArgs(["--json", "--json"])).toMatchObject({ ok: true, json: true });
    expect(parseAgentArgs(["--list", "--list"])).toMatchObject({ ok: true, list: true });
    expect(parseAgentArgs(["--help", "--help"])).toMatchObject({ ok: true, help: true });
  });

  it("[5.2a] Help: the usage names every flag", () => {
    const flags = ["--type", "--input", "--profile", "--mode", "--json", "--list", "--routes"];
    for (const flag of [...flags, "--help"]) {
      expect(USAGE).toContain(flag);
    }
  });
});

describe("Repeated flag", () => {
  const OTHER = Wallet.generate().classicAddress;

  it.each([
    {
      name: "--type",
      flag: "--type",
      argv: ["--type", "xrpl.fee", "--type", "solana.network_health"],
    },
    { name: "--type with =", flag: "--type", argv: ["--type=xrpl.fee", "--type=xrpl.amm"] },
    {
      name: "--profile",
      flag: "--profile",
      argv: ["--profile", "market", "--profile", "operations"],
    },
    {
      name: "--mode",
      flag: "--mode",
      argv: ["--mode", "minimal", "--mode", "extended"],
    },
    {
      name: "the same --input name",
      flag: "--input",
      argv: [
        "--type",
        "xrpl.account_lines",
        "--input",
        `address=${ADDRESS}`,
        "--input",
        `address=${OTHER}`,
      ],
    },
  ])("refuses $name given twice, naming it on one line", ({ flag, argv }) => {
    const parsed = parseAgentArgs(argv);
    const message = parsed.ok ? "" : parsed.message;

    expect(parsed.ok).toBe(false);
    expect(message).toContain(flag);
    expect(message).not.toContain("\n");
  });

  it("Repeated flag: --mode given twice is refused with its line", () => {
    expect(parseAgentArgs(["--mode", "minimal", "--mode", "extended"])).toEqual({
      ok: false,
      message: "--mode is given more than once.",
    });
  });

  it("names the repeated input", () => {
    const argv = [
      "--type",
      "xrpl.account_lines",
      "--input",
      `address=${ADDRESS}`,
      "--input",
      `address=${OTHER}`,
    ];
    const parsed = parseAgentArgs(argv);

    expect(parsed.ok ? "" : parsed.message).toContain("address");
  });

  it("still takes two inputs of different names", () => {
    const argv = [
      "--type",
      "xrpl.account_lines",
      "--input",
      `address=${ADDRESS}`,
      "--input",
      `peer=${OTHER}`,
    ];

    expect(parseAgentArgs(argv)).toMatchObject({
      ok: true,
      inputs: { address: ADDRESS, peer: OTHER },
    });
  });
});
