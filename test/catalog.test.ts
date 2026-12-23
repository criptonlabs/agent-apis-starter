import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";
import { Wallet } from "xrpl";
import { SOLANA_TYPES } from "../src/catalog/solana.ts";
import type { QuestionType } from "../src/catalog/types.ts";
import { XRPL_TYPES } from "../src/catalog/xrpl.ts";
import type { AiSdkTool, NetworkId } from "../src/networks/index.ts";
import { solana } from "../src/networks/solana.ts";
import { xrpl } from "../src/networks/xrpl.ts";

interface Routes {
  readonly source: string;
  readonly xrpl: readonly string[];
  readonly solana: readonly string[];
  readonly aliases: readonly string[];
}

/** One expected type: its id, kit tools, extra profiles, inputs and routes below the network prefix. */
type Row = readonly [id: string, tools: string, profiles: string, inputs: string, routes: string];

const ROUTES = JSON.parse(
  readFileSync(new URL("./fixtures/routes.json", import.meta.url), "utf8"),
) as Routes;

// Inputs: required names before `;`, optional names after it.
const XRPL_ROWS: readonly Row[] = [
  ["xrpl.fee", "xrpl_fee", "payments", "", "fee"],
  ["xrpl.network_health", "xrpl_network_health", "analyst,operations", "", "network/health"],
  ["xrpl.health_history", "xrpl_health_history", "operations", ";window", "health/history"],
  ["xrpl.latest_ledger", "xrpl_latest_ledger", "analyst,operations", "", "ledger/latest"],
  ["xrpl.orderbook", "xrpl_orderbook", "market", "base,quote;depth,domain", "orderbook"],
  ["xrpl.slippage", "xrpl_slippage", "market", "base,quote,amount;side,depth,domain", "slippage"],
  [
    "xrpl.dex_quote",
    "xrpl_dex_quote",
    "market",
    "base,quote,amount;maxSlippagePct,depth",
    "slippage",
  ],
  ["xrpl.amm", "xrpl_amm", "analyst,market", "a,b", "amm/{a}/{b}"],
  [
    "xrpl.account_summary",
    "xrpl_account_summary",
    "analyst",
    "address",
    "account/{address}/summary",
  ],
  [
    "xrpl.account_lines",
    "xrpl_account_lines",
    "analyst",
    "address;peer,limit,marker",
    "account/{address}/lines",
  ],
  [
    "xrpl.account_transactions",
    "xrpl_account_transactions",
    "analyst",
    "address;limit,marker",
    "account/{address}/transactions",
  ],
  ["xrpl.token", "xrpl_token", "analyst", "asset", "token/{asset}"],
  [
    "xrpl.payment_readiness",
    "xrpl_payment_readiness",
    "payments",
    "source,destination;asset,amount,destinationTag,credentials",
    "payment-readiness",
  ],
  [
    "xrpl.paths",
    "xrpl_paths",
    "market",
    "source,destination,asset,amount;sendMaxAsset,sendMax,sourceAssets",
    "paths",
  ],
  [
    "xrpl.prepare_payment",
    "xrpl_prepare_payment",
    "payments",
    "source,destination,asset,amount;destinationTag,sourceAsset,sendMaxTolerancePct,feeTier,maxFeeDrops",
    "payment-readiness,paths,fee",
  ],
  ["xrpl.address_kind", "xrpl_address_kind", "verification", "address", "address/{address}/kind"],
  ["xrpl.stablecoin", "xrpl_stablecoin", "stablecoins", "asset", "stablecoin/{asset}"],
  ["xrpl.mpt", "xrpl_mpt", "analyst", "mptIssuanceId", "mpt/{mpt_issuance_id}"],
  [
    "xrpl.payment_verify",
    "xrpl_payment_verify",
    "payments,verification",
    "hash,destination,asset,amount;destinationTag,source,lastLedgerSequence",
    "payment/verify",
  ],
  [
    "xrpl.x402_preflight",
    "xrpl_x402_preflight",
    "payments",
    "asset,amount,payTo,payer;issuer,destinationTag",
    "x402/preflight",
  ],
  [
    "xrpl.domain_eligibility",
    "xrpl_domain_eligibility",
    "verification",
    "domainId,account",
    "domain/{domain_id}/eligibility",
  ],
  [
    "xrpl.account_offers",
    "xrpl_account_offers",
    "analyst,market",
    "address;limit,marker",
    "account/{address}/offers",
  ],
  [
    "xrpl.account_commitments",
    "xrpl_account_commitments",
    "analyst",
    "address",
    "account/{address}/commitments",
  ],
  ["xrpl.market_pressure", "xrpl_metrics_pressure", "market", "base,quote", "metrics/pressure"],
  ["xrpl.peg", "xrpl_metrics_peg", "stablecoins", "asset;against", "metrics/peg"],
  ["xrpl.fx_basis", "xrpl_metrics_fx_basis", "stablecoins", "", "metrics/fx-basis"],
  [
    "xrpl.arbitrage",
    "xrpl_metrics_arbitrage",
    "market",
    "base,quote;includeTriangles",
    "metrics/arbitrage",
  ],
  [
    "xrpl.liquidity_stress",
    "xrpl_metrics_liquidity_stress",
    "market,stablecoins",
    "asset",
    "metrics/liquidity-stress",
  ],
  ["xrpl.network_metrics", "xrpl_metrics_network", "operations", ";window", "metrics/network"],
  [
    "xrpl.network_history",
    "xrpl_metrics_network_history",
    "operations",
    ";window",
    "metrics/network-history",
  ],
  ["xrpl.amm_flow", "xrpl_metrics_amm_flow", "analyst,market", "a,b;window", "metrics/amm-flow"],
  [
    "xrpl.book_trend",
    "xrpl_metrics_book_trend",
    "market",
    "base,quote;window,figures",
    "metrics/book-trend",
  ],
];

const SOLANA_ROWS: readonly Row[] = [
  ["solana.latest_slot", "solana_latest_slot", "analyst,operations", "", "slot/latest"],
  ["solana.network_health", "solana_network_health", "analyst,operations", "", "health"],
  ["solana.health_history", "solana_health_history", "operations", ";window", "health/history"],
  ["solana.token", "solana_token", "analyst", "mint", "token/{mint}"],
  [
    "solana.transfer_readiness",
    "solana_transfer_readiness",
    "payments",
    "source,destination,mint,amount",
    "transfer-readiness",
  ],
  [
    "solana.prepare_transfer",
    "solana_prepare_transfer",
    "payments",
    "source,destination,mint,amount",
    "transfer-readiness",
  ],
  [
    "solana.address_kind",
    "solana_address_kind",
    "verification",
    "address",
    "address/{address}/kind",
  ],
  ["solana.stablecoin", "solana_stablecoin", "stablecoins", "mint", "stablecoin/{mint}"],
  [
    "solana.payment_verify",
    "solana_payment_verify",
    "payments,verification",
    "signature,recipient,mint,amount;reference,source",
    "payment/verify",
  ],
  [
    "solana.fee_readiness",
    "solana_fee_readiness",
    "payments",
    "address;transactionCount,signatures",
    "account/{address}/fee-readiness",
  ],
  [
    "solana.token_hygiene",
    "solana_token_hygiene",
    "verification",
    "address",
    "account/{address}/token-hygiene",
  ],
  [
    "solana.x402_preflight",
    "solana_x402_preflight",
    "payments",
    "asset,amount,payTo,payer",
    "x402/preflight",
  ],
  [
    "solana.transaction_expiry",
    "solana_transaction_expiry",
    "verification",
    "signature,blockhash;lastValidBlockHeight",
    "transaction/expiry",
  ],
  ["solana.fee_regime", "solana_metrics_fee_regime", "operations", "", "metrics/fee-regime"],
  [
    "solana.stablecoin_supply",
    "solana_metrics_stablecoin_supply",
    "stablecoins",
    "mint;window",
    "metrics/stablecoin-supply",
  ],
];

const INPUT_KINDS = [
  "xrpl-address",
  "solana-address",
  "xrpl-asset",
  "xrpl-asset-or-mpt",
  "solana-mint",
  "solana-mint-or-sol",
  "xrpl-currency",
  "decimal",
  "digits",
  "integer",
  "boolean",
  "base58-32",
  "hex64",
  "hex48",
  "base58-signature",
  "word",
];

const FORBIDDEN_TOOLS = ["xrpl_submit_payment", "solana_submit_transfer", "solana_credits_topup"];

const NETWORK_TYPES: Readonly<Record<NetworkId, readonly QuestionType[]>> = {
  xrpl: XRPL_TYPES,
  solana: SOLANA_TYPES,
};
const NETWORK_ROWS: Readonly<Record<NetworkId, readonly Row[]>> = {
  xrpl: XRPL_ROWS,
  solana: SOLANA_ROWS,
};
const NETWORK_ROUTES: Readonly<Record<NetworkId, readonly string[]>> = {
  xrpl: ROUTES.xrpl,
  solana: ROUTES.solana,
};
const NETWORK_IDS: readonly NetworkId[] = ["xrpl", "solana"];
const OTHER: Readonly<Record<NetworkId, NetworkId>> = { xrpl: "solana", solana: "xrpl" };

const ALL_TYPES: readonly QuestionType[] = [...XRPL_TYPES, ...SOLANA_TYPES];
const ALL_ROWS: readonly Row[] = [...XRPL_ROWS, ...SOLANA_ROWS];

const split = (text: string): string[] => (text === "" ? [] : text.split(","));
const sorted = (items: readonly string[]): string[] => [...items].toSorted();
const stepRoutes = (type: QuestionType): string[] => type.plan.flatMap((step) => [...step.routes]);
const stepTools = (type: QuestionType): string[] => type.plan.map((step) => step.tool);
const prefixOf = (network: NetworkId): string => `/v1/${network}/`;

function rowOf(id: string): Row {
  const row = ALL_ROWS.find(([rowId]) => rowId === id);
  if (row === undefined) throw new Error(`No row for ${id}`);
  return row;
}

/** The required and optional input names of a row. */
function expectedInputs(row: Row): { required: string[]; optional: string[] } {
  const [required = "", optional = ""] = row[3].split(";");
  return { required: split(required), optional: split(optional) };
}

/** The tool map of a network, built with no `CRIPTON_*` variable and no request. */
function toolMap(network: NetworkId): Record<string, AiSdkTool> {
  const adapter = network === "xrpl" ? xrpl : solana;
  return adapter.tools({ onApiCall: () => undefined });
}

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

describe("Route fixture", () => {
  it("lists the routes of both networks and the alias", () => {
    expect(ROUTES.source).toBe("openapi 0.38.0");
    expect(ROUTES.xrpl).toHaveLength(31);
    expect(ROUTES.solana).toHaveLength(14);
    expect(ROUTES.aliases).toEqual(["/v1/xrpl/health"]);
    expect(ROUTES.xrpl.every((route) => route.startsWith(prefixOf("xrpl")))).toBe(true);
    expect(ROUTES.solana.every((route) => route.startsWith(prefixOf("solana")))).toBe(true);
  });
});

describe("Type ids", () => {
  it.each(NETWORK_IDS)("are exactly the expected list for %s, in order", (network) => {
    expect(NETWORK_TYPES[network].map((type) => type.id)).toEqual(
      NETWORK_ROWS[network].map(([id]) => id),
    );
  });

  it("count 32 for the XRP Ledger and 15 for Solana", () => {
    expect(XRPL_TYPES).toHaveLength(32);
    expect(SOLANA_TYPES).toHaveLength(15);
  });

  it("are unique", () => {
    const ids = ALL_TYPES.map((type) => type.id);

    expect(new Set(ids).size).toBe(ids.length);
  });

  it.each(NETWORK_IDS)("are named <network>.<name> for the own network of %s", (network) => {
    for (const type of NETWORK_TYPES[network]) {
      expect(type.network).toBe(network);
      expect(type.id).toMatch(new RegExp(`^${network}\\.[a-z0-9_]+$`));
    }
  });
});

describe("Route coverage", () => {
  it.each(NETWORK_IDS)(
    "is whole for %s: every route is planned or an alias, and back",
    (network) => {
      const types = NETWORK_TYPES[network];
      const known = new Set(NETWORK_ROUTES[network]);
      const planned = new Set(types.flatMap(stepRoutes));
      const aliases = new Set(types.flatMap((type) => type.aliases ?? []));

      expect([...known].filter((route) => !planned.has(route) && !aliases.has(route))).toEqual([]);
      expect([...planned].filter((route) => !known.has(route))).toEqual([]);
      expect([...aliases].filter((route) => !known.has(route))).toEqual([]);
    },
  );

  it("Every network route is covered", () => {
    const types = ALL_TYPES;
    const planned = new Set(types.flatMap(stepRoutes));
    const aliases = new Set(types.flatMap((type) => type.aliases ?? []));
    const known = new Set([...ROUTES.xrpl, ...ROUTES.solana]);

    expect([...known].filter((route) => !planned.has(route) && !aliases.has(route))).toEqual([]);
    expect([...planned, ...aliases].filter((route) => !known.has(route))).toEqual([]);
    expect(planned.size + aliases.size).toBe(known.size);
  });

  it("keeps /v1/xrpl/health as the alias of xrpl.network_health and in no plan", () => {
    const owners = ALL_TYPES.filter((type) => type.aliases?.includes("/v1/xrpl/health"));
    const planned = ALL_TYPES.flatMap(stepRoutes);

    expect(owners.map((type) => type.id)).toEqual(["xrpl.network_health"]);
    expect(planned).not.toContain("/v1/xrpl/health");
    expect(ROUTES.aliases).toEqual(["/v1/xrpl/health"]);
  });

  it("gives an alias to no other type", () => {
    const withAliases = ALL_TYPES.filter((type) => (type.aliases ?? []).length > 0);

    expect(withAliases.map((type) => type.id)).toEqual(["xrpl.network_health"]);
  });

  it.each(ALL_ROWS.map((row) => ({ id: row[0], routes: row[4] })))(
    "plans the routes of $id",
    ({ id, routes }) => {
      const type = ALL_TYPES.find((candidate) => candidate.id === id);
      const prefix = prefixOf(id.startsWith("xrpl.") ? "xrpl" : "solana");
      const expected = split(routes).map((route) => `${prefix}${route}`);

      expect(sorted(type === undefined ? [] : stepRoutes(type))).toEqual(sorted(expected));
    },
  );
});

describe("Plan tools", () => {
  it.each(ALL_ROWS.map((row) => ({ id: row[0], tools: row[1] })))(
    "run the tools of the table for $id",
    ({ id, tools }) => {
      const type = ALL_TYPES.find((candidate) => candidate.id === id);

      expect(type === undefined ? [] : stepTools(type)).toEqual(split(tools));
    },
  );

  it("Every planned tool exists in its kit", () => {
    const maps = { xrpl: toolMap("xrpl"), solana: toolMap("solana") };
    const missing = ALL_TYPES.flatMap((type) =>
      stepTools(type)
        .filter((tool) => !Object.keys(maps[type.network]).includes(tool))
        .map((tool) => `${type.id}: ${tool}`),
    );

    expect(missing).toEqual([]);
  });

  it("name no submit, top-up or credit tool", () => {
    const tools = ALL_TYPES.flatMap(stepTools);

    for (const tool of tools) {
      expect(FORBIDDEN_TOOLS).not.toContain(tool);
      expect(tool).not.toMatch(/_credits_(status|summary)$/);
    }
  });

  it("name only tools of the own network", () => {
    for (const type of ALL_TYPES) {
      expect(stepTools(type).every((tool) => tool.startsWith(`${type.network}_`))).toBe(true);
    }
  });
});

describe("Payment settings", () => {
  /** Throwaway values: a generated seed, random key bytes and invented limits. */
  function configurePaying(): void {
    Object.assign(process.env, {
      CRIPTON_TIER: "pro",
      CRIPTON_MAX_PER_CALL: "0.01",
      CRIPTON_SESSION_BUDGET: "0.05",
      CRIPTON_XRPL_PAYER_SEED: Wallet.generate().seed ?? "",
      CRIPTON_XRPL_SEND_MAX: "XRP=1",
      CRIPTON_XRPL_SEND_BUDGET: "XRP=2",
      CRIPTON_SOLANA_PAYER_KEY: toBase58(randomBytes(64)),
      CRIPTON_SOLANA_SEND_MAX: "SOL=1",
      CRIPTON_SOLANA_SEND_BUDGET: "SOL=2",
      CRIPTON_TOPUP_MAX: "1",
      CRIPTON_TOPUP_BUDGET: "2",
    });
  }

  it("No plan submits or buys", () => {
    configurePaying();

    const offered = [...Object.keys(toolMap("xrpl")), ...Object.keys(toolMap("solana"))];
    const planned = ALL_TYPES.flatMap(stepTools);

    // The guard is only meaningful when the kits do offer the tools it keeps out.
    expect(offered).toContain("xrpl_submit_payment");
    expect(offered).toContain("solana_submit_transfer");
    for (const tool of planned) {
      expect(FORBIDDEN_TOOLS).not.toContain(tool);
      expect(tool).not.toMatch(/submit|topup|_credits_/);
    }
  });
});

const BITCOIN_ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

/** Encodes bytes in base58 over the Bitcoin alphabet. */
function toBase58(bytes: Uint8Array): string {
  const digits: number[] = [];
  for (const byte of bytes) {
    let carry = byte;
    for (let i = 0; i < digits.length; i++) {
      carry += (digits[i] ?? 0) * 256;
      digits[i] = carry % 58;
      carry = Math.floor(carry / 58);
    }
    while (carry > 0) {
      digits.push(carry % 58);
      carry = Math.floor(carry / 58);
    }
  }
  const zeros = bytes.findIndex((byte) => byte !== 0);
  const lead = zeros === -1 ? bytes.length : zeros;
  return (
    "1".repeat(lead) +
    digits
      .toReversed()
      .map((digit) => BITCOIN_ALPHABET.charAt(digit))
      .join("")
  );
}

describe("Shape of every type", () => {
  it.each(ALL_ROWS.map((row) => ({ id: row[0], profiles: row[2] })))(
    "pins the profiles of $id: general plus the table's",
    ({ id, profiles }) => {
      const type = ALL_TYPES.find((candidate) => candidate.id === id);

      expect(type?.profiles).toContain("general");
      expect(sorted(type?.profiles ?? [])).toEqual(sorted(["general", ...split(profiles)]));
    },
  );

  it.each(ALL_ROWS.map((row) => ({ id: row[0] })))("pins the inputs of $id", ({ id }) => {
    const type = ALL_TYPES.find((candidate) => candidate.id === id);
    const { required, optional } = expectedInputs(rowOf(id));
    const inputs = type?.inputs ?? [];

    expect(inputs.filter((input) => input.required).map((input) => input.name)).toEqual(required);
    expect(inputs.filter((input) => !input.required).map((input) => input.name)).toEqual(optional);
  });

  it.each(NETWORK_IDS)("plans only routes of %s, never of the other network", (network) => {
    const other = prefixOf(OTHER[network]);

    for (const type of NETWORK_TYPES[network]) {
      const routes = [...stepRoutes(type), ...(type.aliases ?? [])];

      expect(routes.every((route) => route.startsWith(prefixOf(network)))).toBe(true);
      expect(routes.some((route) => route.startsWith(other))).toBe(false);
    }
  });

  it("gives every input a known kind and a description", () => {
    for (const type of ALL_TYPES) {
      for (const input of type.inputs) {
        expect(INPUT_KINDS).toContain(input.kind);
        expect(input.description.trim()).not.toBe("");
      }
    }
  });

  it("gives the triangles flag the boolean kind and the blockhash its own kind", () => {
    const kindOf = (id: string, name: string): string | undefined =>
      ALL_TYPES.find((type) => type.id === id)?.inputs.find((input) => input.name === name)?.kind;

    expect(kindOf("xrpl.arbitrage", "includeTriangles")).toBe("boolean");
    expect(kindOf("solana.transaction_expiry", "blockhash")).toBe("base58-32");
  });

  it("gives the Solana x402 preflight amount the digits kind, in base units", () => {
    const amount = ALL_TYPES.find((type) => type.id === "solana.x402_preflight")?.inputs.find(
      (input) => input.name === "amount",
    );

    expect(amount?.kind).toBe("digits");
    expect(amount?.required).toBe(true);
  });

  it("gives SOL-accepting mints and the XRPL x402 currency their own kinds", () => {
    const kindOf = (id: string, name: string): string | undefined =>
      ALL_TYPES.find((type) => type.id === id)?.inputs.find((input) => input.name === name)?.kind;
    const mints = ALL_TYPES.flatMap((type) =>
      type.inputs
        .filter((input) => input.kind === "solana-mint-or-sol")
        .map((input) => `${type.id}.${input.name}`),
    );

    expect(mints).toEqual([
      "solana.transfer_readiness.mint",
      "solana.prepare_transfer.mint",
      "solana.payment_verify.mint",
    ]);
    for (const id of ["solana.token", "solana.stablecoin", "solana.stablecoin_supply"]) {
      expect(kindOf(id, "mint")).toBe("solana-mint");
    }
    expect(kindOf("solana.x402_preflight", "asset")).toBe("solana-mint");
    expect(kindOf("xrpl.x402_preflight", "asset")).toBe("xrpl-currency");
    expect(kindOf("xrpl.x402_preflight", "issuer")).toBe("xrpl-address");
    expect(
      ALL_TYPES.flatMap((type) => type.inputs).filter((input) => input.kind === "xrpl-currency"),
    ).toHaveLength(1);
  });

  it("marks the prepare step of each prepare type, and no other step", () => {
    const marks = ALL_TYPES.flatMap((type) =>
      type.plan.map((step, index) => ({
        id: type.id,
        index,
        mark: Reflect.get(step, "prepares"),
      })),
    );

    expect(marks.filter(({ mark }) => mark === true)).toEqual([
      { id: "xrpl.prepare_payment", index: 0, mark: true },
      { id: "solana.prepare_transfer", index: 0, mark: true },
    ]);
    expect(marks.filter(({ mark }) => mark !== undefined && mark !== true)).toEqual([]);
  });

  it.each([
    {
      id: "xrpl.account_summary",
      paths: ["trust_lines[].currency", "trust_lines[].currency_ascii"],
    },
    { id: "xrpl.account_lines", paths: ["lines[].currency", "lines[].currency_ascii"] },
    { id: "xrpl.token", paths: ["currency", "currency_ascii"] },
    { id: "xrpl.fx_basis", paths: ["legs[].usd_asset", "legs[].usd_asset_currency_ascii"] },
  ])("lists the currency and its text among the fields of $id", ({ id, paths }) => {
    const type = ALL_TYPES.find((candidate) => candidate.id === id);
    const listed = (type?.fields ?? []).map((field) => field.path);

    for (const path of paths) expect(listed).toContain(path);
  });

  it("gives every type keyword lists, a one-line title and a conclusion", () => {
    for (const type of ALL_TYPES) {
      expect(Array.isArray(type.keywords.en)).toBe(true);
      expect(Array.isArray(type.keywords.es)).toBe(true);
      expect(type.title.trim()).not.toBe("");
      expect(type.title).not.toMatch(/[\r\n]/);
      expect(typeof type.conclude).toBe("function");
    }
  });

  it("points every field at a step of the plan", () => {
    for (const type of ALL_TYPES) {
      for (const field of type.fields) {
        expect(Number.isInteger(field.step)).toBe(true);
        expect(field.step).toBeGreaterThanOrEqual(0);
        expect(field.step).toBeLessThan(type.plan.length);
        expect(field.path.trim()).not.toBe("");
      }
    }
  });

  it("gives every type at least one step and one field", () => {
    for (const type of ALL_TYPES) {
      expect(type.plan.length).toBeGreaterThan(0);
      expect(type.fields.length).toBeGreaterThan(0);
    }
  });
});

const typeOf = (id: string): QuestionType => {
  const type = ALL_TYPES.find((candidate) => candidate.id === id);
  if (type === undefined) throw new Error(`No type ${id}`);
  return type;
};

describe("Prepare types list no transaction field", () => {
  it.each([
    { id: "xrpl.prepare_payment", first: "readiness.verdict" },
    { id: "solana.prepare_transfer", first: "ataCreation.required" },
  ])("Prepare types list no transaction field: $id", ({ id, first }) => {
    const paths = typeOf(id).fields.map((field) => field.path);

    expect(paths).not.toContain("transaction");
    expect(paths[0]).toBe(first);
  });
});

const inputSpecOf = (id: string, name: string) => {
  const input = typeOf(id).inputs.find((candidate) => candidate.name === name);
  if (input === undefined) throw new Error(`No input ${name} in ${id}`);
  return input;
};

/** The names of the fields that a kit tool takes. */
function kitFields(network: NetworkId, tool: string): readonly string[] {
  const schema = toolMap(network)[tool]?.inputSchema as { shape?: object } | undefined;
  return Object.keys(schema?.shape ?? {});
}

/** The description that a kit tool gives one of its inputs. */
function kitDescription(network: NetworkId, tool: string, name: string): string {
  const schema = toolMap(network)[tool]?.inputSchema as
    | { shape?: Record<string, { description?: string }> }
    | undefined;
  return schema?.shape?.[name]?.description ?? "";
}

describe("Input checks follow the kits", () => {
  it("Input checks follow the kits: every input is a field of its tool", () => {
    const unknown = ALL_TYPES.flatMap((type) =>
      type.inputs
        .filter(({ name }) => !kitFields(type.network, type.plan[0]?.tool ?? "").includes(name))
        .map(({ name }) => `${type.id}: ${name}`),
    );

    expect(unknown).toEqual([]);
  });

  it("Input checks follow the kits: the Solana payment reference is a Solana address", () => {
    expect(inputSpecOf("solana.payment_verify", "reference").kind).toBe("solana-address");
    expect(kitDescription("solana", "solana_payment_verify", "reference")).toMatch(
      /^Reference key/,
    );
  });

  it("Input checks follow the kits: the XRPL payment assets take an MPT issuance id", () => {
    for (const id of ["xrpl.payment_readiness", "xrpl.payment_verify"]) {
      const tool = typeOf(id).plan[0]?.tool ?? "";

      expect({ id, kind: inputSpecOf(id, "asset").kind }).toEqual({
        id,
        kind: "xrpl-asset-or-mpt",
      });
      expect(kitDescription("xrpl", tool, "asset")).toContain("48-hex MPT issuance id");
    }
    const others = ALL_TYPES.flatMap((type) =>
      type.inputs.filter((input) => input.kind === "xrpl-asset-or-mpt").map(() => type.id),
    );
    expect(others.toSorted()).toEqual(["xrpl.payment_readiness", "xrpl.payment_verify"]);
  });

  it("Input checks follow the kits: the XRPL x402 amount is in drops for XRP and in token units for an issued asset", () => {
    const help = inputSpecOf("xrpl.x402_preflight", "amount").description;

    expect(kitDescription("xrpl", "xrpl_x402_preflight", "amount")).toContain(
      "in drops for XRP and in token units for an issued asset",
    );
    expect(help).toContain("in drops for XRP and in token units for an issued asset");
  });
});

describe("Help texts and titles", () => {
  it("says that depth is the levels per side, in buckets of 10, 50 or 100", () => {
    for (const id of ["xrpl.orderbook", "xrpl.slippage", "xrpl.dex_quote"]) {
      const depth = typeOf(id).inputs.find((input) => input.name === "depth");
      expect({ id, help: depth?.description }).toEqual({
        id,
        help: expect.stringMatching(/per side.*buckets of 10, 50 or 100/),
      });
    }
  });

  it("names a SOL or token transfer in the Solana transfer titles", () => {
    expect(typeOf("solana.transfer_readiness").title).toContain("SOL or token transfer");
    expect(typeOf("solana.prepare_transfer").title).toContain("SOL or token transfer");
  });

  it("names a registry stablecoin in the liquidity stress title", () => {
    expect(typeOf("xrpl.liquidity_stress").title).toContain("registry stablecoin");
  });
});

describe("Prepared payment route order", () => {
  it("lists the readiness, then the paths, then the fee", () => {
    expect(stepRoutes(typeOf("xrpl.prepare_payment"))).toEqual([
      "/v1/xrpl/payment-readiness",
      "/v1/xrpl/paths",
      "/v1/xrpl/fee",
    ]);
  });
});

type Json = Readonly<Record<string, unknown>>;

/** The first step of a recorded XRPL response. */
function recordedStep(name: string): Json {
  const file = new URL(`./fixtures/responses/xrpl/${name}.json`, import.meta.url);
  const { steps } = JSON.parse(readFileSync(file, "utf8")) as { steps: Json[] };
  return steps[0] ?? {};
}

const member = (value: unknown, key: string): unknown =>
  typeof value === "object" && value !== null ? (value as Json)[key] : undefined;

const decimalOf = (value: unknown): number => Number(value as string);

/** Half a unit of the last decimal place of a recorded decimal text. */
const halfUnit = (value: unknown): number => {
  const places = String(value).split(".")[1]?.length ?? 0;
  return 0.5 * 10 ** -places;
};

/** True when a recorded decimal equals the computed value, to the precision it was written with. */
const agrees = (recorded: unknown, computed: number): boolean =>
  Math.abs(decimalOf(recorded) - computed) <= halfUnit(recorded) + 1e-12;

describe("Recorded quotes agree with themselves", () => {
  it("slippage: the totals are the order book's, and the best venue has the lower buy price", () => {
    const step = recordedStep("slippage");
    const venues = member(step, "venues");
    const clob = member(venues, "clob");
    const amm = member(venues, "amm");
    const filled = decimalOf(step.filled);
    const spot = decimalOf(member(amm, "spot_price"));
    const fee = decimalOf(member(amm, "trading_fee_pct"));
    const best = decimalOf(step.best_price);

    expect(step.side).toBe("buy");
    expect([member(clob, "avg_price"), member(clob, "slippage_pct")]).toEqual([
      step.avg_price,
      step.slippage_pct,
    ]);
    expect(agrees(member(clob, "cost"), decimalOf(member(clob, "avg_price")) * filled)).toBe(true);
    expect(agrees(member(amm, "cost"), decimalOf(member(amm, "avg_price")) * filled)).toBe(true);
    expect(
      agrees(
        member(clob, "slippage_pct"),
        ((decimalOf(member(clob, "avg_price")) - best) / best) * 100,
      ),
    ).toBe(true);
    expect(
      agrees(member(amm, "slippage_pct"), (decimalOf(member(amm, "avg_price")) / spot - 1) * 100),
    ).toBe(true);
    expect(agrees(member(amm, "spot_price_with_fee"), spot / (1 - fee / 100))).toBe(true);
    expect(member(venues, "best")).toBe("amm");
    expect(decimalOf(member(amm, "avg_price"))).toBeLessThan(decimalOf(member(clob, "avg_price")));
  });

  it("DEX quote: no AMM venue without a pool, and the order book's cost and price", () => {
    const step = recordedStep("dex_quote");
    const venues = member(step, "venues");
    const clob = member(venues, "clob");

    expect([step.ammStatus, member(venues, "amm"), step.bestVenue]).toEqual([
      "no_pool",
      null,
      "clob",
    ]);
    expect([member(clob, "avg_price"), member(clob, "slippage_pct")]).toEqual([
      step.avgPrice,
      step.slippagePct,
    ]);
    expect(agrees(member(clob, "cost"), decimalOf(step.avgPrice) * decimalOf(step.filled))).toBe(
      true,
    );
  });
});
