import { describe, expect, it } from "vite-plus/test";
import {
  DEFAULT_MODES,
  PROFILE_DESCRIPTIONS,
  PROFILES,
  profileTypes,
  readProfile,
} from "../src/catalog/profiles.ts";
import { NETWORKS } from "../src/networks/index.ts";
import { NO_CANDIDATE } from "../src/resolve/options.ts";
import { resolveByRules } from "../src/resolve/rules.ts";
import {
  ALL_TYPES,
  apiRequests,
  conclusionOf,
  fakeCreditToken,
  installFetch,
  json,
  listLine,
  llmRoute,
  OPENROUTER_CHAT,
  FAKE_KEY,
  recorded,
  run,
  seen,
  sentBodies,
  SUMMARY_URL,
  turnOut,
  typeOf,
  useAgentTests,
  XRPL_API,
} from "./helpers/agent-run.ts";
import type { Routes } from "./helpers/agent-run.ts";
import { choosesNone } from "./helpers/fake-llm.ts";
import type { ChatBody } from "./helpers/fake-llm.ts";
import { modeLines } from "./helpers/modes.ts";
import { PROFILE_TABLE } from "./helpers/profiles.ts";

useAgentTests();

const IDS = PROFILE_TABLE.map(({ id }) => id);
const MARKET = ALL_TYPES.filter(({ profiles }) => profiles.includes("market"));
const OPERATIONS = ALL_TYPES.filter(({ profiles }) => profiles.includes("operations"));
const FEE_ROUTE: Routes = { [`${XRPL_API}/fee`]: json(recorded("xrpl", "fee")) };

/** A question about an order book: the rules give a market type under `general`. */
const ORDER_BOOK = "Show me the XRPL order book";

// An unknown value far over the 64 characters that a refusal echoes.
const LONG_VALUE = "y".repeat(100_000);
const LONG_ECHO = `${"y".repeat(64)}...`;

/** What a refusal echoes of an unknown value: all of it, or its first 64 characters and `...`. */
const echoOf = (value: string): string => (value.length > 64 ? LONG_ECHO : value);

/** The types that the model's tool lists, `none` left out. */
function listedTypes(body: ChatBody | undefined): string[] {
  const [tool] = body?.tools ?? [];
  const parameters = tool?.function.parameters as
    | { properties?: { type?: { enum?: string[] } } }
    | undefined;
  return (parameters?.properties?.type?.enum ?? []).filter((id) => id !== "none");
}

describe("Profile list", () => {
  it("holds the seven profiles in their order", () => {
    expect(PROFILES).toEqual(IDS);
  });

  it("gives each profile its default mode", () => {
    expect(DEFAULT_MODES).toEqual(
      Object.fromEntries(PROFILE_TABLE.map(({ id, mode }) => [id, mode])),
    );
  });

  it("gives each profile its one-line description", () => {
    expect(PROFILE_DESCRIPTIONS).toEqual(
      Object.fromEntries(PROFILE_TABLE.map(({ id, description }) => [id, description])),
    );
    for (const description of Object.values(PROFILE_DESCRIPTIONS)) {
      expect(description).not.toContain("\n");
      expect(description).toMatch(/^[A-Z][^\n]*\.$/);
    }
  });

  it.each(IDS)("profileTypes gives the types of %s in catalog order", (profile) => {
    expect(profileTypes(profile, ALL_TYPES)).toEqual(
      ALL_TYPES.filter(({ profiles }) => profiles.includes(profile)),
    );
  });
});

describe("Profile from the environment variable", () => {
  it.each([
    { name: "unset", env: {}, profile: "general" },
    { name: "empty", env: { AGENT_PROFILE: "" }, profile: "general" },
    ...IDS.map((id) => ({ name: id, env: { AGENT_PROFILE: id }, profile: id })),
  ])("readProfile reads $name", ({ env, profile }) => {
    expect(readProfile(env)).toEqual({ ok: true, profile });
  });

  it.each(["trading", "Operations", " operations", "general "])(
    "readProfile refuses %j, naming AGENT_PROFILE",
    (value) => {
      const read = readProfile({ AGENT_PROFILE: value });

      expect(read.ok).toBe(false);
      expect(read.ok ? "" : read.message).toContain("AGENT_PROFILE");
      expect(read.ok ? "" : read.message).not.toContain("\n");
    },
  );

  it("readProfile names the unknown value", () => {
    expect(readProfile({ AGENT_PROFILE: "trading" })).toEqual({
      ok: false,
      message: "Unknown AGENT_PROFILE: trading",
    });
  });

  it.each([
    { name: "100,000", value: LONG_VALUE, shown: LONG_ECHO },
    { name: "65", value: `${"y".repeat(64)}z`, shown: LONG_ECHO },
    { name: "64", value: `${"y".repeat(63)}z`, shown: `${"y".repeat(63)}z` },
  ])("readProfile names an unknown value of $name characters, up to 64", ({ value, shown }) => {
    expect(readProfile({ AGENT_PROFILE: value })).toEqual({
      ok: false,
      message: `Unknown AGENT_PROFILE: ${shown}`,
    });
  });
});

describe("Profiles", () => {
  it.each([
    { name: "--profile", argv: ["--profile", "operations", ORDER_BOOK], env: {} },
    { name: "AGENT_PROFILE", argv: [ORDER_BOOK], env: { AGENT_PROFILE: "operations" } },
  ])("Profile limits the candidates: from $name", async ({ argv, env }) => {
    Object.assign(process.env, env, { LLM_API_KEY: FAKE_KEY });
    installFetch(llmRoute(OPENROUTER_CHAT, choosesNone));
    const { code, out } = await run(argv);
    const [body] = await sentBodies();
    const offered = listedTypes(body);

    expect(resolveByRules(ORDER_BOOK, ALL_TYPES, NETWORKS)).toMatchObject({
      type: typeOf("xrpl.orderbook"),
    });
    expect(offered.toSorted()).toEqual(OPERATIONS.map(({ id }) => id).toSorted());
    for (const { id } of MARKET) expect(offered).not.toContain(id);
    expect(seen.err).toEqual([NO_CANDIDATE]);
    expect(out).toBe(turnOut([]));
    expect(apiRequests()).toEqual([]);
    expect(code).toBe(2);
  });

  it.each([
    { name: "analyst", argv: ["--profile", "analyst"], env: {}, mode: "extended" },
    { name: "operations", argv: ["--profile", "operations"], env: {}, mode: "minimal" },
    { name: "general", argv: ["--profile", "general"], env: {}, mode: "balanced" },
    { name: "no profile", argv: [], env: {}, mode: "balanced" },
    {
      name: "AGENT_PROFILE=analyst",
      argv: [],
      env: { AGENT_PROFILE: "analyst" },
      mode: "extended",
    },
    {
      name: "AGENT_PROFILE=operations",
      argv: [],
      env: { AGENT_PROFILE: "operations" },
      mode: "minimal",
    },
  ] as const)("Default mode of a profile: $name gives $mode", async ({ argv, env, mode }) => {
    const data = recorded("xrpl", "latest_ledger");
    const type = typeOf("xrpl.latest_ledger");
    Object.assign(process.env, env);
    installFetch({ [`${XRPL_API}/ledger/latest`]: json(data) });
    const { code, out } = await run([...argv, "--type", "xrpl.latest_ledger"]);

    expect(type.profiles).toEqual(["general", "analyst", "operations"]);
    expect(out).toBe(
      turnOut(
        [conclusionOf("xrpl.latest_ledger"), ...modeLines(mode, type, [data])],
        "- /v1/xrpl/ledger/latest: no charge",
      ),
    );
    expect(code).toBe(0);
  });

  it.each([
    { name: "AGENT_PROFILE with a question", argv: ["xrpl fee now"], value: "trading" },
    { name: "AGENT_PROFILE with --list", argv: ["--list"], value: "trading" },
    { name: "AGENT_PROFILE with a forced type", argv: ["--type", "xrpl.fee"], value: "trading" },
    {
      name: "AGENT_PROFILE of 100,000 characters with a question",
      argv: ["xrpl fee now"],
      value: LONG_VALUE,
    },
    {
      name: "AGENT_PROFILE of 100,000 characters with --list",
      argv: ["--list"],
      value: LONG_VALUE,
    },
  ])("Unknown profile is refused: $name", async ({ argv, value }) => {
    process.env.AGENT_PROFILE = value;
    process.env.CRIPTON_CREDITS_TOKEN = fakeCreditToken();
    installFetch({ ...FEE_ROUTE, [SUMMARY_URL]: json({}) });
    const { code, out, err } = await run(argv);

    expect(seen.err).toEqual([`Unknown AGENT_PROFILE: ${echoOf(value)}`]);
    expect(err).toContain("AGENT_PROFILE");
    expect(out).toBe("");
    expect(seen.requests).toEqual([]);
    expect(code).toBe(1);
  });

  it.each([
    { name: "--profile with a question", argv: ["xrpl fee now"], value: "trading" },
    { name: "--profile with --list", argv: ["--list"], value: "trading" },
    {
      name: "--profile of 100,000 characters with a question",
      argv: ["xrpl fee now"],
      value: LONG_VALUE,
    },
    { name: "--profile of 100,000 characters with --list", argv: ["--list"], value: LONG_VALUE },
  ])("Unknown profile is refused: $name", async ({ argv, value }) => {
    process.env.CRIPTON_CREDITS_TOKEN = fakeCreditToken();
    installFetch({ ...FEE_ROUTE, [SUMMARY_URL]: json({}) });
    const { code, out, err } = await run(["--profile", value, ...argv]);

    expect(seen.err).toEqual([`Unknown --profile: ${echoOf(value)}`]);
    expect(err).toContain("--profile");
    expect(out).toBe("");
    expect(seen.requests).toEqual([]);
    expect(code).toBe(1);
  });

  it.each([
    {
      name: "AGENT_PROFILE=operations",
      argv: ["--list"],
      env: { AGENT_PROFILE: "operations" },
      types: OPERATIONS,
    },
    {
      name: "an empty AGENT_PROFILE",
      argv: ["--list"],
      env: { AGENT_PROFILE: "" },
      types: ALL_TYPES,
    },
    {
      name: "--profile operations over AGENT_PROFILE=market",
      argv: ["--list", "--profile", "operations"],
      env: { AGENT_PROFILE: "market" },
      types: OPERATIONS,
    },
    {
      name: "--profile operations beside an unknown AGENT_PROFILE",
      argv: ["--list", "--profile", "operations"],
      env: { AGENT_PROFILE: "trading" },
      types: OPERATIONS,
    },
  ])("Profile from the environment: $name", async ({ argv, env, types }) => {
    Object.assign(process.env, env);
    const { code, out, err } = await run(argv);

    expect(out).toBe(types.map(listLine).join("\n"));
    expect(err).toBe("");
    expect(seen.requests).toEqual([]);
    expect(code).toBe(0);
  });
});
