import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";
import { Wallet } from "xrpl";
import { SOLANA_TYPES } from "../src/catalog/solana.ts";
import type { InputSpec, PlanStep, QuestionInputs, QuestionType } from "../src/catalog/types.ts";
import { XRPL_TYPES } from "../src/catalog/xrpl.ts";
import type { AiSdkTool, NetworkId } from "../src/networks/index.ts";
import { solana } from "../src/networks/solana.ts";
import { xrpl } from "../src/networks/xrpl.ts";
import { randomBase58 } from "./helpers/base58.ts";

const ALL_TYPES: readonly QuestionType[] = [...XRPL_TYPES, ...SOLANA_TYPES];

/** The inputs that a step turns into numbers, a boolean or a list before the kit tool sees them. */
const NUMBER_INPUTS: readonly string[] = [
  "depth",
  "limit",
  "destinationTag",
  "lastLedgerSequence",
  "transactionCount",
  "signatures",
  "lastValidBlockHeight",
];
const LIST_INPUTS: readonly string[] = ["credentials", "sourceAssets", "figures"];
const BOOLEAN_INPUT = "includeTriangles";
const BLOCKHASH_INPUT = "blockhash";

const BAD_INTEGERS: readonly string[] = [
  "",
  " ",
  "1e3",
  "0x1F",
  "-1",
  "1.5",
  "abc",
  "9007199254740993",
];
const BAD_BOOLEANS: readonly string[] = ["TRUE", "True", "yes", "1", "", " true"];
const BAD_LISTS: readonly string[] = ["", " ", "a,,b", "a, ", ",a", "a,"];

const ISSUER = Wallet.generate().classicAddress;
const HEX_64 = "A".repeat(64);
const HEX_64_OTHER = "B".repeat(64);

const WINDOWS: Readonly<Record<string, string>> = {
  "xrpl.network_history": "30d",
  "xrpl.book_trend": "7d",
};

/** A value that the kit accepts for the input, for the question types of both networks. */
function sampleValue(type: QuestionType, input: InputSpec): string {
  const named: Readonly<Record<string, string>> = {
    window: WINDOWS[type.id] ?? "24h",
    side: "buy",
    feeTier: "standard",
    marker: "abc",
    credentials: `${HEX_64}, ${HEX_64_OTHER}`,
    sourceAssets: `XRP, USD.${ISSUER}`,
    figures: "spread_bps, depth_bid_10",
    includeTriangles: "true",
    transactionCount: "3",
    signatures: "2",
    reference: randomBase58(32),
    blockhash: randomBase58(32),
    base: "XRP",
    a: "XRP",
  };
  const byKind: Readonly<Record<string, string>> = {
    "xrpl-address": Wallet.generate().classicAddress,
    "solana-address": randomBase58(32),
    "xrpl-asset": `USD.${ISSUER}`,
    "solana-mint": randomBase58(32),
    decimal: "1.5",
    integer: "25",
    hex64: HEX_64,
    hex48: "0".repeat(48),
    "base58-signature": randomBase58(64),
  };
  return named[input.name] ?? byKind[input.kind] ?? "value";
}

function sampleInputs(type: QuestionType, onlyRequired = false): QuestionInputs {
  return Object.fromEntries(
    type.inputs
      .filter((input) => input.required || !onlyRequired)
      .map((input) => [input.name, sampleValue(type, input)]),
  );
}

/** The type's inputs, with one of them set to `value`. */
function withValue(type: QuestionType, name: string, value: string): QuestionInputs {
  return { ...sampleInputs(type), [name]: value };
}

/** What each step of the plan makes of the inputs. */
const converted = (type: QuestionType, inputs: QuestionInputs): readonly unknown[] =>
  type.plan.map((step) => step.input(inputs));

const refused = (type: QuestionType, inputs: QuestionInputs): boolean =>
  type.plan.every((step: PlanStep) => {
    try {
      step.input(inputs);
      return false;
    } catch {
      return true;
    }
  });

interface Located {
  readonly type: QuestionType;
  readonly input: InputSpec;
  readonly label: string;
}

const inputsNamed = (names: readonly string[]): readonly Located[] =>
  ALL_TYPES.flatMap((type) =>
    type.inputs
      .filter((input) => names.includes(input.name))
      .map((input) => ({ type, input, label: `${type.id} ${input.name}` })),
  );

const NUMBERS = inputsNamed(NUMBER_INPUTS);
const LISTS = inputsNamed(LIST_INPUTS);
const BOOLEANS = inputsNamed([BOOLEAN_INPUT]);
const BLOCKHASHES = inputsNamed([BLOCKHASH_INPUT]);

const memberOf = (value: unknown, name: string): unknown =>
  typeof value === "object" && value !== null ? Reflect.get(value, name) : undefined;

const realFetch = globalThis.fetch;
let savedEnv: NodeJS.ProcessEnv;

beforeEach(() => {
  savedEnv = { ...process.env };
  for (const name of Object.keys(process.env)) {
    if (name.startsWith("CRIPTON_")) delete process.env[name];
  }
  globalThis.fetch = async (): Promise<Response> => {
    throw new Error("No request is expected");
  };
});

afterEach(() => {
  process.env = savedEnv;
  globalThis.fetch = realFetch;
});

describe("Integer inputs", () => {
  it("are found in the catalog", () => {
    expect(NUMBERS.length).toBeGreaterThanOrEqual(10);
  });

  it.each(NUMBERS)("$label turns digits into a number", ({ type, input }) => {
    for (const [text, number] of [
      ["0", 0],
      ["25", 25],
      ["9007199254740991", 9007199254740991],
    ] as const) {
      const [step] = converted(type, withValue(type, input.name, text));
      expect(memberOf(step, input.name), `${text}`).toBe(number);
    }
  });

  it.each(NUMBERS)("$label refuses what is not a safe whole number", ({ type, input }) => {
    for (const bad of BAD_INTEGERS) {
      expect(refused(type, withValue(type, input.name, bad)), `${JSON.stringify(bad)}`).toBe(true);
    }
  });
});

describe("Boolean inputs", () => {
  it("are found in the catalog, with the boolean kind", () => {
    expect(BOOLEANS.map(({ type }) => type.id)).toEqual(["xrpl.arbitrage"]);
    expect(BOOLEANS.map(({ input }) => String(input.kind))).toEqual(["boolean"]);
  });

  it.each(BOOLEANS)("$label takes exactly true or false", ({ type, input }) => {
    const [yes] = converted(type, withValue(type, input.name, "true"));
    const [no] = converted(type, withValue(type, input.name, "false"));
    expect(memberOf(yes, input.name)).toBe(true);
    expect(memberOf(no, input.name)).toBe(false);
  });

  it.each(BOOLEANS)("$label refuses any other text", ({ type, input }) => {
    for (const bad of BAD_BOOLEANS) {
      expect(refused(type, withValue(type, input.name, bad)), `${JSON.stringify(bad)}`).toBe(true);
    }
  });
});

describe("List inputs", () => {
  it("are found in the catalog", () => {
    expect(LISTS.map(({ label }) => label)).toEqual([
      "xrpl.payment_readiness credentials",
      "xrpl.paths sourceAssets",
      "xrpl.book_trend figures",
    ]);
  });

  it.each(LISTS)("$label splits on commas and trims each item", ({ type, input }) => {
    const cases: readonly [string, readonly string[]][] = [
      ["a, b", ["a", "b"]],
      ["a", ["a"]],
      [" a ,b , c ", ["a", "b", "c"]],
    ];
    for (const [text, items] of cases) {
      const [step] = converted(type, withValue(type, input.name, text));
      expect(memberOf(step, input.name), `${text}`).toEqual(items);
    }
  });

  it.each(LISTS)("$label refuses an empty item", ({ type, input }) => {
    for (const bad of BAD_LISTS) {
      expect(refused(type, withValue(type, input.name, bad)), `${JSON.stringify(bad)}`).toBe(true);
    }
  });
});

describe("Blockhash input", () => {
  it("is found in the catalog, with its own kind", () => {
    expect(BLOCKHASHES.map(({ type }) => type.id)).toEqual(["solana.transaction_expiry"]);
    expect(BLOCKHASHES.map(({ input }) => String(input.kind))).toEqual(["base58-32"]);
  });

  it.each(BLOCKHASHES)("$label passes 32 bytes of base58 on as they are", ({ type, input }) => {
    const hash = randomBase58(32);
    const [step] = converted(type, withValue(type, input.name, hash));
    expect(memberOf(step, input.name)).toBe(hash);
  });

  it.each(BLOCKHASHES)("$label refuses anything else", ({ type, input }) => {
    const bad = [
      "",
      "abc",
      randomBase58(31),
      randomBase58(33),
      `0${randomBase58(32).slice(1)}`,
      `${randomBase58(32).slice(1)} `,
      "OOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOO",
    ];
    for (const text of bad) {
      expect(refused(type, withValue(type, input.name, text)), `${JSON.stringify(text)}`).toBe(
        true,
      );
    }
  });
});

describe("Converted inputs reach the kit tool's schema", () => {
  function toolMap(network: NetworkId): Record<string, AiSdkTool> {
    return (network === "xrpl" ? xrpl : solana).tools({ onApiCall: () => undefined });
  }

  it.each(ALL_TYPES.map((type) => ({ id: type.id, type })))(
    "$id: sample inputs of every kind pass the input schema",
    ({ type }) => {
      const tools = toolMap(type.network);
      for (const onlyRequired of [false, true]) {
        const inputs = sampleInputs(type, onlyRequired);
        for (const step of type.plan) {
          const parsed = tools[step.tool]?.inputSchema.safeParse(step.input(inputs));
          expect(parsed?.success, `${type.id} ${JSON.stringify(inputs)}`).toBe(true);
        }
      }
    },
  );
});
