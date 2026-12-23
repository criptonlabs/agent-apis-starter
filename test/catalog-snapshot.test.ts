import { randomBytes } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { PAY_ASSET_MINTS } from "@criptonlabs/agent-apis-solana";
import { RLUSD_CURRENCY_HEX, RLUSD_ISSUER } from "@criptonlabs/agent-apis-xrpl";
import { describe, expect, it } from "vite-plus/test";
import { Wallet } from "xrpl";
import { SOLANA_TYPES } from "../src/catalog/solana.ts";
import { forward, type QuestionType } from "../src/catalog/types.ts";
import { XRPL_TYPES } from "../src/catalog/xrpl.ts";
import { NETWORKS } from "../src/networks/index.ts";
import { findValues } from "../src/resolve/inputs.ts";
import { resolveByRules } from "../src/resolve/rules.ts";
import { randomBase58 } from "./helpers/base58.ts";
import {
  rawCatalog,
  RECORDED,
  type FileType,
  type Probe,
  type RecordedInput,
  type RecordedType,
} from "./helpers/catalog-record.ts";

const BUILT: readonly QuestionType[] = [...XRPL_TYPES, ...SOLANA_TYPES];
const PROFILES = [
  "general",
  "analyst",
  "market",
  "payments",
  "stablecoins",
  "operations",
  "verification",
];

/** The design's topic table (D11), as data. */
const TOPIC_TABLE = [
  {
    id: "network",
    en: "Network",
    es: "Red",
    types: [
      "xrpl.fee",
      "xrpl.network_health",
      "xrpl.health_history",
      "xrpl.latest_ledger",
      "xrpl.network_metrics",
      "xrpl.network_history",
      "solana.latest_slot",
      "solana.network_health",
      "solana.health_history",
      "solana.fee_regime",
    ],
  },
  {
    id: "market",
    en: "Market",
    es: "Mercado",
    types: [
      "xrpl.orderbook",
      "xrpl.slippage",
      "xrpl.dex_quote",
      "xrpl.amm",
      "xrpl.market_pressure",
      "xrpl.arbitrage",
      "xrpl.amm_flow",
      "xrpl.book_trend",
    ],
  },
  {
    id: "accounts",
    en: "Accounts and tokens",
    es: "Cuentas y tokens",
    types: [
      "xrpl.account_summary",
      "xrpl.account_lines",
      "xrpl.account_transactions",
      "xrpl.token",
      "xrpl.mpt",
      "xrpl.account_offers",
      "xrpl.account_commitments",
      "solana.token",
      "solana.token_hygiene",
    ],
  },
  {
    id: "payments",
    en: "Payments",
    es: "Pagos",
    types: [
      "xrpl.payment_readiness",
      "xrpl.paths",
      "xrpl.prepare_payment",
      "xrpl.x402_preflight",
      "solana.transfer_readiness",
      "solana.prepare_transfer",
      "solana.fee_readiness",
      "solana.x402_preflight",
    ],
  },
  {
    id: "stablecoins",
    en: "Stablecoins",
    es: "Stablecoins",
    types: [
      "xrpl.stablecoin",
      "xrpl.peg",
      "xrpl.fx_basis",
      "xrpl.liquidity_stress",
      "solana.stablecoin",
      "solana.stablecoin_supply",
    ],
  },
  {
    id: "verification",
    en: "Verification",
    es: "Verificación",
    types: [
      "xrpl.address_kind",
      "xrpl.payment_verify",
      "xrpl.domain_eligibility",
      "solana.address_kind",
      "solana.payment_verify",
      "solana.transaction_expiry",
    ],
  },
] as const;

const TOPIC_OF = new Map<string, string>(
  TOPIC_TABLE.flatMap((topic) => topic.types.map((id): [string, string] => [id, topic.id])),
);

type Step = (inputs: Readonly<Record<string, string>>) => unknown;

function outcomeOf(run: () => unknown): Probe {
  try {
    return { value: run() as Readonly<Record<string, unknown>> };
  } catch (error) {
    return { throws: error instanceof Error ? error.message : String(error) };
  }
}

function differs(input: RecordedInput, step: Step, sample: string): boolean {
  const expected = input.probes[sample];
  const actual = outcomeOf(() => step({ [input.name]: sample }));
  return !isDeepStrictEqual(actual, expected);
}

/** One line per input and sample whose outcome differs from the recorded probe. */
function probeFailures(type: RecordedType, step: Step): readonly string[] {
  return type.inputs.flatMap((input) =>
    Object.keys(input.probes)
      .filter((sample) => differs(input, step, sample))
      .map((sample) => `${type.id} ${input.name} ${JSON.stringify(sample)}`),
  );
}

function fileTypeOf(types: readonly FileType[], id: string): FileType {
  const type = types.find((entry) => entry.id === id);
  if (type === undefined) throw new Error(`No file type ${id}`);
  return type;
}

function builtOf(id: string): QuestionType {
  const type = BUILT.find((entry) => entry.id === id);
  if (type === undefined) throw new Error(`No built type ${id}`);
  return type;
}

const ASSET_IDS: ReadonlySet<string> = new Set(
  NETWORKS.flatMap((network) => Object.values(network.assets)),
);
const WHOLE = /^\d+$/;
const DECIMAL = /^\d+\.\d+$/;
/** A period, such as `7d` for `last week`, or `this week`, which no window holds. */
const PERIOD = /^(?:\d+(?:h|d|w|mo|y|min)|this week|esta semana)$/;

/** A found value passes when it is a number, a period, XRP, SOL, or an asset id that the example names by symbol. */
function passesExampleRule(text: string, example: string): boolean {
  if (WHOLE.test(text) || DECIMAL.test(text) || text === "XRP" || text === "SOL") return true;
  if (PERIOD.test(text)) return true;
  return ASSET_IDS.has(text) && !example.includes(text);
}

function exampleViolations(example: string): readonly string[] {
  return findValues(example, NETWORKS)
    .map(({ text }) => text)
    .filter((text) => !passesExampleRule(text, example));
}

function resolutionFailure(id: string, language: string, example: string): string | undefined {
  const result = resolveByRules(example, BUILT, NETWORKS);
  if (result.kind === "one" && result.type.id === id) return undefined;
  const got =
    result.kind === "tie"
      ? `tie ${result.candidates.map((candidate) => candidate.id).join(", ")}`
      : result.kind === "one"
        ? `resolves to ${result.type.id}`
        : "no type";
  return `${id} ${language} ${JSON.stringify(example)}: ${got}`;
}

describe("Every type has its recorded topic", () => {
  it("pins the table: 47 types, each in one topic, with 10, 8, 9, 8, 6 and 6 types", () => {
    expect(TOPIC_TABLE.map((topic) => topic.types.length)).toEqual([10, 8, 9, 8, 6, 6]);
    expect(TOPIC_OF.size).toBe(47);
    expect([...TOPIC_OF.keys()].toSorted()).toEqual(RECORDED.map((type) => type.id).toSorted());
  });

  it("lists the six topics of the file in table order with their English and Spanish titles", () => {
    expect(
      rawCatalog().topics.map((topic) => ({
        id: topic.id,
        en: topic.title.en,
        es: topic.title.es,
      })),
    ).toEqual(TOPIC_TABLE.map(({ id, en, es }) => ({ id, en, es })));
  });

  it("gives each type of the file the topic that the table records", () => {
    const actual = rawCatalog().types.map((type) => [type.id, type.topic]);
    expect(actual).toEqual(RECORDED.map((type) => [type.id, TOPIC_OF.get(type.id)]));
  });

  it("holds 10, 8, 9, 8, 6 and 6 types in the six topics", () => {
    const { types } = rawCatalog();
    expect(
      TOPIC_TABLE.map((topic) => types.filter((type) => type.topic === topic.id).length),
    ).toEqual([10, 8, 9, 8, 6, 6]);
  });

  it("gives each built type its topic", () => {
    expect(BUILT.map((type) => [type.id, type.topic])).toEqual(
      RECORDED.map((type) => [type.id, TOPIC_OF.get(type.id)]),
    );
  });

  it("gives each built type its titles, examples and input descriptions", () => {
    const actual = BUILT.map((type) => [
      type.titles?.en === type.title,
      (type.examples?.en.length ?? 0) >= 1 && (type.examples?.es.length ?? 0) >= 1,
      type.inputs.every((input) => input.descriptions?.en === input.description),
    ]);
    expect(actual).toEqual(BUILT.map(() => [true, true, true]));
  });
});

describe("Profiles keep their types", () => {
  it("keeps every profile list of the file as recorded, general first", () => {
    const actual = rawCatalog().types.map((type) => [type.id, type.profiles]);
    expect(actual).toEqual(RECORDED.map((type) => [type.id, type.profiles]));
    expect(RECORDED.every((type) => type.profiles[0] === "general")).toBe(true);
  });

  it("keeps the types of each of the seven profiles", () => {
    const { types } = rawCatalog();
    for (const profile of PROFILES) {
      const expected = RECORDED.filter((type) => type.profiles.includes(profile)).map(
        (type) => type.id,
      );
      const actual = types.filter((type) => type.profiles.includes(profile)).map((type) => type.id);
      expect([profile, actual]).toEqual([profile, expected]);
    }
  });

  it("holds all 47 types in general", () => {
    const general = rawCatalog().types.filter((type) => type.profiles.includes("general"));
    expect(general).toHaveLength(47);
  });

  it("keeps the profiles of the built types as recorded", () => {
    expect(BUILT.map((type) => [type.id, type.profiles])).toEqual(
      RECORDED.map((type) => [type.id, type.profiles]),
    );
  });
});

describe("Catalog data unchanged by the move", () => {
  it("holds the recorded types in the recorded order", () => {
    const { types } = rawCatalog();
    expect(types.map((type) => [type.id, type.network])).toEqual(
      RECORDED.map((type) => [type.id, type.network]),
    );
    expect(types.filter((type) => type.network === "xrpl")).toHaveLength(32);
    expect(types.filter((type) => type.network === "solana")).toHaveLength(15);
  });

  it("keeps each English title and tool", () => {
    const { types } = rawCatalog();
    const actual = types.map((type) => [type.id, type.title.en, type.tool]);
    expect(actual).toEqual(RECORDED.map((type) => [type.id, type.title, type.tool]));
  });

  it("keeps each type's keywords in both languages", () => {
    const { types } = rawCatalog();
    expect(types.map((type) => [type.id, type.keywords])).toEqual(
      RECORDED.map((type) => [type.id, type.keywords]),
    );
  });

  it("keeps each type's inputs with their English descriptions", () => {
    const { types } = rawCatalog();
    const actual = types.map((type) => [
      type.id,
      type.inputs.map((input) => [input.name, input.kind, input.required, input.description.en]),
    ]);
    const expected = RECORDED.map((type) => [
      type.id,
      type.inputs.map((input) => [input.name, input.kind, input.required, input.description]),
    ]);
    expect(actual).toEqual(expected);
  });

  it("keeps each type's field paths, all of the first step", () => {
    const { types } = rawCatalog();
    expect(RECORDED.every((type) => type.fields.every((field) => field.step === 0))).toBe(true);
    expect(types.map((type) => [type.id, type.fields])).toEqual(
      RECORDED.map((type) => [type.id, type.fields.map((field) => field.path)]),
    );
  });

  it("declares conversions for declared inputs only", () => {
    const stray = rawCatalog().types.flatMap((type) => {
      const declared = new Set(type.inputs.map((input) => input.name));
      const named = Object.values(type.conversions ?? {}).flat();
      return named.filter((name) => !declared.has(name)).map((name) => `${type.id} ${name}`);
    });
    expect(stray).toEqual([]);
  });

  it("converts the four samples of every input as recorded, through the conversions of the file", () => {
    const { types } = rawCatalog();
    const failures = RECORDED.flatMap((type) =>
      probeFailures(type, forward(fileTypeOf(types, type.id).conversions)),
    );
    expect(failures).toEqual([]);
  });

  it("has recorded probes for four samples of all 47 types", () => {
    const probed = RECORDED.flatMap((type) => type.inputs.map((input) => input.probes));
    expect(RECORDED).toHaveLength(47);
    expect(probed.every((probes) => Object.keys(probes).length === 4)).toBe(true);
  });

  it("builds types that equal the record, with the same conversion of every probe", () => {
    const actual = BUILT.map((type) => ({
      id: type.id,
      network: type.network,
      title: type.title,
      keywords: type.keywords,
      inputs: type.inputs.map(({ name, kind, required, description }) => ({
        name,
        kind,
        required,
        description,
      })),
      tool: type.plan[0]?.tool,
      routes: type.plan[0]?.routes,
      aliases: type.aliases ?? [],
      prepares: type.plan[0]?.prepares === true,
      fields: type.fields,
      profiles: type.profiles,
    }));
    const expected = RECORDED.map((type) => ({
      id: type.id,
      network: type.network,
      title: type.title,
      keywords: type.keywords,
      inputs: type.inputs.map(({ name, kind, required, description }) => ({
        name,
        kind,
        required,
        description,
      })),
      tool: type.tool,
      routes: type.routes,
      aliases: type.aliases,
      prepares: type.prepares,
      fields: type.fields,
      profiles: type.profiles,
    }));
    expect(actual).toEqual(expected);
    const failures = RECORDED.flatMap((type) =>
      probeFailures(type, builtOf(type.id).plan[0]?.input ?? (() => ({}))),
    );
    expect(failures).toEqual([]);
  });

  it("keeps routes, aliases and the unsigned-transaction flag of the record out of the file", () => {
    const keys = rawCatalog().types.flatMap((type) => Object.keys(type));
    for (const key of ["routes", "aliases", "prepares", "plan", "conclude", "refusals"]) {
      expect(keys).not.toContain(key);
    }
  });
});

describe("Examples of the catalog file", () => {
  it("holds one to five examples per language for each of the 47 types", () => {
    const { types } = rawCatalog();
    expect(types).toHaveLength(47);
    const counts = types.flatMap((type) => [type.examples.en.length, type.examples.es.length]);
    expect(counts.every((count) => count >= 1 && count <= 5)).toBe(true);
  });

  it("resolves every example, in both languages, by the rules to its own type alone", () => {
    const failures = rawCatalog().types.flatMap((type) =>
      (["en", "es"] as const).flatMap((language) =>
        type.examples[language]
          .map((example) => resolutionFailure(type.id, language, example))
          .filter((failure): failure is string => failure !== undefined),
      ),
    );
    expect(failures).toEqual([]);
  });

  it("names no value other than a number, XRP, SOL or an asset symbol in any example", () => {
    const failures = rawCatalog().types.flatMap((type) =>
      [...type.examples.en, ...type.examples.es]
        .filter((example) => exampleViolations(example).length > 0)
        .map((example) => `${type.id} ${JSON.stringify(example)}`),
    );
    expect(failures).toEqual([]);
  });
});

describe("The example rule", () => {
  const issuer = Wallet.generate().classicAddress;
  const hex64 = randomBytes(32).toString("hex");
  const hex48 = randomBytes(24).toString("hex");
  const rlusdId = `${RLUSD_CURRENCY_HEX}.${RLUSD_ISSUER.mainnet}`;

  const refused: readonly (readonly [string, string])[] = [
    ["xrpl-address", `balance of ${Wallet.generate().classicAddress}`],
    ["solana-address", `balance of ${randomBase58(32)}`],
    ["hex64", `look up transaction ${hex64}`],
    ["hex48", `look up ledger entry ${hex48}`],
    ["base58-signature", `look up signature ${randomBase58(64)}`],
    ["base58-32", `check blockhash ${randomBase58(32)}`],
    ["a raw mint address", `token posture of mint ${randomBase58(32)}`],
    ["the raw USDC mint", `token posture of ${PAY_ASSET_MINTS.USDC.mainnet}`],
    ["a CODE.issuer asset", `trust line USD.${issuer}`],
    ["the raw RLUSD id", `token posture of ${rlusdId}`],
  ];

  it.each(refused)("fails an example that holds %s", (_kind, example) => {
    expect(exampleViolations(example).length).toBeGreaterThan(0);
  });

  it.each([
    "token posture of RLUSD",
    "token posture of USDC",
    "is 100 XRP enough to send",
    "price of 2.5 SOL",
    "show me 7 hours of fees",
  ])("passes %s", (example) => {
    expect(exampleViolations(example)).toEqual([]);
  });
});
