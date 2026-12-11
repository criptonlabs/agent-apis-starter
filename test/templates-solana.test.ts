import { fixtureAddress, readFixture } from "./helpers/fixture-file.ts";
import { describe, expect, it } from "vite-plus/test";
import { SOLANA_TYPES } from "../src/catalog/solana.ts";
import type { QuestionType } from "../src/catalog/types.ts";

/** Throwaway addresses, the same ones the recorded responses hold. */
const ADDR = {
  a1: "Cos6ccXPV94CUwnviUKLTrsuR9pLL5rJgtxThNKNZB7b",
  a3: fixtureAddress("<address>"),
} as const;

const ROWS_NOTE = "--mode extended shows all";

type Result = Readonly<Record<string, unknown>>;

interface Fixture {
  readonly steps: readonly unknown[];
}

interface Case {
  readonly id: string;
  readonly expected: string;
}

const text = (...lines: readonly string[]): string => lines.join("\n");

// All 12 buckets of the response, oldest first.
const ALL_BUCKET_ROWS: readonly string[] = [
  "- 2026-12-09T22:00:00.000Z: uptime 100.00%, average latency 410 ms",
  "- 2026-12-09T23:00:00.000Z: uptime 99.83%, average latency 425 ms",
  "- 2026-12-10T00:00:00.000Z: uptime 100.00%, average latency not available",
  "- 2026-12-10T01:00:00.000Z: uptime 98.50%, average latency 431 ms",
  "- 2026-12-10T02:00:00.000Z: uptime 100.00%, average latency 398 ms",
  "- 2026-12-10T03:00:00.000Z: uptime 100.00%, average latency 402 ms",
  "- 2026-12-10T04:00:00.000Z: uptime 100.00%, average latency 415 ms",
  "- 2026-12-10T05:00:00.000Z: uptime 99.17%, average latency 409 ms",
  "- 2026-12-10T06:00:00.000Z: uptime 100.00%, average latency 420 ms",
  "- 2026-12-10T07:00:00.000Z: uptime 100.00%, average latency 417 ms",
  "- 2026-12-10T08:00:00.000Z: uptime 91.67%, average latency 640 ms",
  "- 2026-12-10T09:00:00.000Z: uptime 100.00%, average latency 405 ms",
];

// The API sends the buckets oldest first; the conclusion shows the last 10.
const BUCKET_ROWS: readonly string[] = ALL_BUCKET_ROWS.slice(2);

const CASES: readonly Case[] = [
  {
    id: "solana.latest_slot",
    expected: "Latest Solana slot: 312456789. Block time: 2026-12-10T10:15:30.000Z.",
  },
  {
    id: "solana.network_health",
    expected:
      "Solana network health: up. Slot: 312456790. Latency: 143.5 ms. Last probe: 2026-12-10T10:15:28.000Z.",
  },
  {
    id: "solana.health_history",
    expected: text(
      "Solana network health over 24h:",
      ...BUCKET_ROWS,
      `(last 10 of 12 rows shown; ${ROWS_NOTE})`,
    ),
  },
  {
    id: "solana.token",
    expected: `Solana token: verdict warn. Reasons: freeze_authority_set, transfer_fee. Decimals: 6. Supply: 8541230.55. Mint authority: none. Freeze authority: ${ADDR.a1}. Transfer fee: 0.50%. Permanent delegate: none. Paused: no.`,
  },
  {
    id: "solana.transfer_readiness",
    expected:
      "Solana transfer readiness: not ready. Reasons: insufficient_balance, destination_frozen. Warnings: memo_required. Checks failed: destination_token_account. Token account creation required: yes. Creation cost: 2039280 lamports. Net amount: 4975000 atomic units. Destination kind: wallet.",
  },
  {
    id: "solana.prepare_transfer",
    expected:
      "Unsigned Solana transfer prepared. Readiness: ready. Token account creation required: yes. Creation cost: 2039280 lamports.",
  },
  {
    id: "solana.address_kind",
    expected: `Solana address kind: token account. Payment hints: pay_token_owner. Token owner: ${ADDR.a3}. Associated token account of its owner and mint: yes. Frozen: no.`,
  },
  {
    id: "solana.stablecoin",
    expected:
      "Solana stablecoin check: canonical: yes. Registry entry: TSD, Sample Issuer Inc. Posture matches registry: no. Posture differences: freeze_authority_set, extensions.",
  },
  {
    id: "solana.payment_verify",
    expected:
      "Solana payment verification: reference mismatch. Failure code: none. Delivered: 100.25. Excess: 0. Slot: 312456900. Settled at: 2026-12-10T09:41:12.000Z.",
  },
  {
    id: "solana.fee_readiness",
    expected:
      "Solana fee readiness: not ready. Account kind: system. Required fee: 0.00001 SOL. Reasons: insufficient_sol_for_fees. Warnings: none.",
  },
  {
    id: "solana.token_hygiene",
    expected:
      "Solana token account hygiene: action available. Reasons: reclaimable_rent, active_token_delegates. Closable accounts: 4. Reclaimable rent: 0.00814912 SOL. Delegated accounts: 1. Frozen accounts: 0. Truncated: no.",
  },
  {
    id: "solana.x402_preflight",
    expected:
      "Solana x402 preflight: block. Blockers: destination_frozen. Warnings: none. Readiness: not ready.",
  },
  {
    id: "solana.transaction_expiry",
    expected: "Solana transaction expiry: re-sign. Blockhash valid: no.",
  },
  {
    id: "solana.fee_regime",
    expected:
      "Solana fee regime: elevated. Load regime: spike. Slot rate regime: slow. Reasons: none.",
  },
  {
    id: "solana.stablecoin_supply",
    expected:
      "Solana stablecoin supply change: net change -4200.5, from 2026-12-03T10:00:00.000Z to 2026-12-10T10:00:00.000Z. Reasons: gap.",
  },
];

const isRecord = (value: unknown): value is Result =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const shortName = (id: string): string => id.slice("solana.".length);

const typeOf = (id: string): QuestionType => {
  const found = SOLANA_TYPES.find((type) => type.id === id);
  if (found === undefined) throw new Error(`no catalog type ${id}`);
  return found;
};

const fixtureOf = (id: string): Fixture =>
  readFixture(
    new URL(`./fixtures/responses/solana/${shortName(id)}.json`, import.meta.url),
  ) as Fixture;

/** The step results of a type's recorded response, the first one changed by `patch`. */
const stepsWith = (id: string, patch: Result): readonly unknown[] => {
  const [first, ...rest] = fixtureOf(id).steps;
  return [{ ...(isRecord(first) ? first : {}), ...patch }, ...rest];
};

const conclusionOf = (id: string, steps: readonly unknown[] = fixtureOf(id).steps): string =>
  typeOf(id).conclude(steps);

/** The first `count` rows of a list member of the first step result. */
const firstRows = (id: string, member: string, count: number): readonly unknown[] => {
  const [first] = fixtureOf(id).steps;
  const rows = isRecord(first) ? first[member] : undefined;
  return Array.isArray(rows) ? rows.slice(0, count) : [];
};

/** The values at a dotted path, `[]` marking each row; undefined when a member is missing. */
function valuesAt(value: unknown, segments: readonly string[]): readonly unknown[] | undefined {
  const [head, ...rest] = segments;
  if (head === undefined) return [value];
  const each = head.endsWith("[]");
  const key = each ? head.slice(0, -2) : head;
  if (!isRecord(value) || !Object.hasOwn(value, key)) return undefined;
  const child = value[key];
  if (!each) return valuesAt(child, rest);
  return Array.isArray(child) && child.length > 0 ? rowsAt(child, rest) : undefined;
}

function rowsAt(rows: readonly unknown[], rest: readonly string[]): readonly unknown[] | undefined {
  const found = rows.map((row) => valuesAt(row, rest));
  return found.every((row) => row !== undefined) ? found.flatMap((row) => row ?? []) : undefined;
}

const NUMBER = /(?<![\w.])(?:\d+\.\d+|\d+)(?!\w|\.\d)/g;
const DECIMAL_TEXT = /^-?\d+\.\d+$|^-?\d+$/;
const ROWS_LINE = /^\((?:last )?\d+ of \d+ rows shown; .*\)$/gm;

const numbersIn = (conclusion: string): readonly string[] =>
  conclusion.replace(ROWS_LINE, "").match(NUMBER) ?? [];

/** Every number, and every string that is a plain decimal, that a response holds. */
function decimalsIn(value: unknown): readonly string[] {
  if (typeof value === "number") return [String(value)];
  if (typeof value === "string") return DECIMAL_TEXT.test(value) ? [value] : [];
  if (Array.isArray(value)) return value.flatMap(decimalsIn);
  return isRecord(value) ? Object.values(value).flatMap(decimalsIn) : [];
}

const refusalOf = (id: string, code: string, details: Result): string | undefined =>
  typeOf(id).refusals?.[code]?.(details);

describe("Every template field exists", () => {
  it("lists exactly the 15 Solana types", () => {
    expect(CASES.map((entry) => entry.id).sort()).toEqual(
      SOLANA_TYPES.map((type) => type.id).sort(),
    );
  });

  it.each(CASES)("$id: every field is in its step's result", ({ id }) => {
    const fixture = fixtureOf(id);
    expect(fixture.steps).toHaveLength(typeOf(id).plan.length);
    for (const ref of typeOf(id).fields) {
      const found = valuesAt(fixture.steps[ref.step], ref.path.split("."));
      expect(found, `${id} ${ref.path}`).toBeDefined();
    }
  });

  it.each(CASES)("$id: the conclusion is exact", ({ id, expected }) => {
    expect(conclusionOf(id)).toBe(expected);
  });

  it.each(CASES)("$id: the fixed text only holds numbers of its response", ({ id, expected }) => {
    const held = JSON.stringify(fixtureOf(id).steps);
    for (const number of numbersIn(expected)) expect(held, `${id} ${number}`).toContain(number);
  });
});

describe("Conclusion is made of response fields", () => {
  const id = "solana.transfer_readiness";
  const [response] = fixtureOf(id).steps;

  it("holds the verdict as fixed words and the listed members as sent", () => {
    const conclusion = conclusionOf(id);
    expect(conclusion).toContain("not ready");
    expect(conclusion).not.toContain("not_ready");
    expect(conclusion).toContain("insufficient_balance, destination_frozen");
    expect(conclusion).toContain("2039280 lamports");
    expect(conclusion).toContain("4975000");
  });

  it("holds no number that the response does not hold", () => {
    const held = decimalsIn(response);
    const numbers = numbersIn(conclusionOf(id));
    expect(numbers).toContain("4975000");
    for (const number of numbers) expect(held).toContain(number);
  });

  it("leaves out the response members that the template does not name", () => {
    const conclusion = conclusionOf(id);
    for (const unused of ["5000000", "42.75", "25000", "812"]) {
      expect(conclusion).not.toContain(unused);
    }
  });

  it("maps each verdict to its own words", () => {
    const ready = { verdict: "ready", reasons: [], warnings: [], checks_failed: [] };
    expect(conclusionOf(id, stepsWith(id, ready))).toMatch(/^Solana transfer readiness: ready\. /);
    expect(conclusionOf(id, stepsWith(id, { verdict: "unknown" }))).toMatch(
      /^Solana transfer readiness: unknown\. /,
    );
    expect(conclusionOf(id)).toMatch(/^Solana transfer readiness: not ready\. /);
  });
});

describe("Refusal answers the question", () => {
  const id = "solana.prepare_transfer";
  const notReady = {
    reasons: ["insufficient_balance", "destination_frozen"],
    warnings: ["memo_required"],
    checksFailed: [],
    untrustedApiText: true,
  };

  it("transfer-not-ready holds both reasons as sent", () => {
    const answer = refusalOf(id, "transfer-not-ready", notReady);
    expect(answer).toContain("insufficient_balance");
    expect(answer).toContain("destination_frozen");
    expect(answer).toContain("insufficient_balance, destination_frozen");
  });

  it("transfer-readiness-unknown holds the reasons and the failed checks as sent", () => {
    const answer = refusalOf(id, "transfer-readiness-unknown", {
      reasons: ["destination_not_wallet", "source_frozen"],
      warnings: [],
      checksFailed: ["source_token_account", "destination_token_account"],
      untrustedApiText: true,
    });
    expect(answer).toContain("destination_not_wallet, source_frozen");
    expect(answer).toContain("source_token_account, destination_token_account");
  });
});

describe("Refusal templates", () => {
  const id = "solana.prepare_transfer";

  it("transfer-not-ready", () => {
    const details = {
      reasons: ["insufficient_balance", "destination_frozen"],
      warnings: ["memo_required"],
      checksFailed: [],
      untrustedApiText: true,
    };
    expect(refusalOf(id, "transfer-not-ready", details)).toBe(
      "Transfer not prepared: not ready. Reasons: insufficient_balance, destination_frozen. Warnings: memo_required. Checks failed: none.",
    );
  });

  it("transfer-readiness-unknown", () => {
    const details = {
      reasons: [],
      warnings: ["transfer_fee_changing"],
      checksFailed: ["source_token_account"],
      untrustedApiText: true,
    };
    expect(refusalOf(id, "transfer-readiness-unknown", details)).toBe(
      "Transfer not prepared: readiness unknown. Reasons: none. Warnings: transfer_fee_changing. Checks failed: source_token_account.",
    );
  });

  it("a refusal never turns lamports or amounts into SOL", () => {
    const details = {
      reasons: ["insufficient_sol_for_fees"],
      warnings: [],
      checksFailed: [],
      untrustedApiText: true,
    };
    expect(refusalOf(id, "transfer-not-ready", details)).toBe(
      "Transfer not prepared: not ready. Reasons: insufficient_sol_for_fees. Warnings: none. Checks failed: none.",
    );
  });
});

describe("Values are copied as the API sent them", () => {
  it("prints lamports as sent and never as SOL", () => {
    for (const id of ["solana.transfer_readiness", "solana.prepare_transfer"]) {
      const conclusion = conclusionOf(id);
      expect(conclusion).toContain("Creation cost: 2039280 lamports.");
      expect(conclusion).not.toContain("0.00203928");
      expect(conclusion).not.toContain("0.002");
      expect(conclusion).not.toMatch(/\bSOL\b/);
    }
    const changed = stepsWith("solana.transfer_readiness", { ata_creation_lamports: "5000" });
    expect(conclusionOf("solana.transfer_readiness", changed)).toContain(
      "Creation cost: 5000 lamports.",
    );
  });

  it("prints an amount in SOL only when the API sent it in SOL", () => {
    expect(conclusionOf("solana.fee_readiness")).toContain("Required fee: 0.00001 SOL.");
    expect(conclusionOf("solana.token_hygiene")).toContain("Reclaimable rent: 0.00814912 SOL.");
  });

  it("keeps a decimal string with its trailing zeros", () => {
    expect(conclusionOf("solana.token")).toContain("Transfer fee: 0.50%.");
    expect(conclusionOf("solana.health_history")).toContain("uptime 100.00%");
    expect(conclusionOf("solana.health_history")).not.toMatch(/uptime 100%/);
  });

  it("keeps the sign of a decimal string", () => {
    expect(conclusionOf("solana.stablecoin_supply")).toContain("net change -4200.5,");
    const steps = stepsWith("solana.stablecoin_supply", {
      net_change: { value: "310.25", value_atomic: "310250000" },
    });
    expect(conclusionOf("solana.stablecoin_supply", steps)).toContain("net change 310.25,");
  });

  it("keeps the API's order of a list of codes", () => {
    expect(conclusionOf("solana.transfer_readiness")).toContain(
      "Reasons: insufficient_balance, destination_frozen.",
    );
    const steps = stepsWith("solana.fee_regime", {
      fee_regime: "normal",
      reasons: ["sample_unavailable", "warming_up"],
    });
    expect(conclusionOf("solana.fee_regime", steps)).toBe(
      "Solana fee regime: normal. Load regime: spike. Slot rate regime: slow. Reasons: sample_unavailable, warming_up.",
    );
  });

  it("shows an empty list of codes as none", () => {
    expect(conclusionOf("solana.fee_regime")).toContain("Reasons: none.");
    expect(conclusionOf("solana.x402_preflight")).toContain("Warnings: none.");
    expect(conclusionOf("solana.fee_readiness")).toContain("Warnings: none.");
    const clean = stepsWith("solana.token", { reasons: [] });
    expect(conclusionOf("solana.token", clean)).toContain("Reasons: none.");
  });

  it("shows null as not available", () => {
    const slot = stepsWith("solana.latest_slot", { block_time: null });
    expect(conclusionOf("solana.latest_slot", slot)).toBe(
      "Latest Solana slot: 312456789. Block time: not available.",
    );
    const health = stepsWith("solana.network_health", {
      status: "unavailable",
      slot: null,
      latency_ms: null,
      last_probe_at: null,
    });
    expect(conclusionOf("solana.network_health", health)).toBe(
      "Solana network health: unavailable. Slot: not available. Latency: not available. Last probe: not available.",
    );
    const regime = stepsWith("solana.fee_regime", {
      fee_regime: null,
      load_regime: null,
      slot_rate_regime: null,
    });
    expect(conclusionOf("solana.fee_regime", regime)).toBe(
      "Solana fee regime: not available. Load regime: not available. Slot rate regime: not available. Reasons: none.",
    );
  });

  it("shows the members of a payment, a supply change and a transfer that are null as not available", () => {
    const payment = stepsWith("solana.payment_verify", {
      delivered: { asset: "x", value: null, value_atomic: "0" },
      slot: null,
      settled_at: null,
    });
    expect(conclusionOf("solana.payment_verify", payment)).toContain(
      "Delivered: not available. Excess: 0. Slot: not available. Settled at: not available.",
    );
    const supply = stepsWith("solana.stablecoin_supply", {
      net_change: { value: null, value_atomic: "0" },
    });
    expect(conclusionOf("solana.stablecoin_supply", supply)).toContain("net change not available,");
    const ready = stepsWith("solana.transfer_readiness", {
      requires_ata_creation: false,
      ata_creation_lamports: null,
    });
    expect(conclusionOf("solana.transfer_readiness", ready)).toContain(
      "Token account creation required: no. Creation cost: none. Net amount:",
    );
  });

  it("prints none for the members that the API leaves null when they do not exist", () => {
    const verify = "solana.payment_verify";
    expect(conclusionOf(verify)).toContain("Failure code: none. Delivered: 100.25.");
    expect(conclusionOf(verify, stepsWith(verify, { failure_code: "wrong_amount" }))).toContain(
      "Failure code: wrong_amount. Delivered: 100.25.",
    );

    const token = "solana.token";
    expect(conclusionOf(token)).toContain("Transfer fee: 0.50%. Permanent delegate");
    expect(conclusionOf(token, stepsWith(token, { transfer_fee_pct: null }))).toContain(
      "Transfer fee: none. Permanent delegate",
    );

    const readiness = "solana.transfer_readiness";
    const free = { requires_ata_creation: false, ata_creation_lamports: null };
    expect(conclusionOf(readiness)).toContain("Creation cost: 2039280 lamports. Net amount");
    expect(conclusionOf(readiness, stepsWith(readiness, free))).toContain(
      "Token account creation required: no. Creation cost: none. Net amount",
    );

    const prepare = "solana.prepare_transfer";
    const noCreation = { ataCreation: { required: false, lamports: null } };
    expect(conclusionOf(prepare)).toContain("Creation cost: 2039280 lamports.");
    expect(conclusionOf(prepare, stepsWith(prepare, noCreation))).toBe(
      "Unsigned Solana transfer prepared. Readiness: ready. Token account creation required: no. Creation cost: none.",
    );

    const kind = "solana.address_kind";
    expect(conclusionOf(kind)).toContain(
      `Token owner: ${ADDR.a3}. Associated token account of its owner and mint: yes.`,
    );
    const wallet = { kind: "wallet", token_owner: null, is_ata: null };
    expect(conclusionOf(kind, stepsWith(kind, wallet))).toContain(
      "Token owner: none. Associated token account of its owner and mint: not a token account.",
    );
    expect(conclusionOf(kind, stepsWith(kind, { is_ata: false }))).toContain(
      "Associated token account of its owner and mint: no.",
    );

    const stable = "solana.stablecoin";
    expect(conclusionOf(stable)).toContain("Registry entry: TSD, Sample Issuer Inc.");
    expect(conclusionOf(stable, stepsWith(stable, { registry_entry: null }))).toContain(
      "Registry entry: none. Posture matches registry: no.",
    );
  });

  it("prints none for a renounced or unset authority", () => {
    const set = stepsWith("solana.token", {
      mint_authority: ADDR.a3,
      freeze_authority: ADDR.a1,
      permanent_delegate: ADDR.a3,
    });
    expect(conclusionOf("solana.token", set)).toContain(
      `Mint authority: ${ADDR.a3}. Freeze authority: ${ADDR.a1}. Transfer fee: 0.50%. Permanent delegate: ${ADDR.a3}.`,
    );
    const none = stepsWith("solana.token", {
      mint_authority: null,
      freeze_authority: null,
      permanent_delegate: null,
    });
    expect(conclusionOf("solana.token", none)).toContain(
      "Mint authority: none. Freeze authority: none. Transfer fee: 0.50%. Permanent delegate: none.",
    );
    expect(conclusionOf("solana.token", none)).not.toContain("Mint authority: not available");
  });

  it("shows the other null members of a token, an address and a registry check as not available", () => {
    const token = stepsWith("solana.token", { paused: null, supply: null });
    expect(conclusionOf("solana.token", token)).toContain(
      `Supply: not available. Mint authority: none. Freeze authority: ${ADDR.a1}. Transfer fee: 0.50%. Permanent delegate: none. Paused: not available.`,
    );
    const wallet = stepsWith("solana.address_kind", {
      kind: "wallet",
      token_owner: null,
      is_ata: null,
      frozen: null,
      payment_hints: [],
    });
    expect(conclusionOf("solana.address_kind", wallet)).toBe(
      "Solana address kind: wallet. Payment hints: none. Token owner: none. Associated token account of its owner and mint: not a token account. Frozen: not available.",
    );
    const registry = stepsWith("solana.stablecoin", {
      posture_matches_registry: null,
      posture_differences: [],
    });
    expect(conclusionOf("solana.stablecoin", registry)).toContain(
      "Posture matches registry: not available. Posture differences: none.",
    );
  });

  it("maps an enum value to fixed words", () => {
    const hygiene = stepsWith("solana.token_hygiene", { verdict: "clean", reasons: [] });
    expect(conclusionOf("solana.token_hygiene", hygiene)).toContain("hygiene: clean.");
    expect(conclusionOf("solana.token_hygiene")).toContain("hygiene: action available.");
    expect(conclusionOf("solana.x402_preflight")).toContain("Readiness: not ready.");
    expect(conclusionOf("solana.address_kind")).toContain("kind: token account.");
    const destination = stepsWith("solana.transfer_readiness", {
      destination_kind: "token_account",
    });
    expect(conclusionOf("solana.transfer_readiness", destination)).toContain(
      "Destination kind: token account.",
    );
    const verify = stepsWith("solana.payment_verify", { verdict: "not_found" });
    expect(conclusionOf("solana.payment_verify", verify)).toMatch(/verification: not found\. /);
  });
});

describe("Transaction expiry verdicts", () => {
  const id = "solana.transaction_expiry";

  it("gives wait and re-sign different words", () => {
    const wait = stepsWith(id, { verdict: "wait", blockhash_valid: true });
    expect(conclusionOf(id, wait)).toBe("Solana transaction expiry: wait. Blockhash valid: yes.");
    const resign = stepsWith(id, { verdict: "re_sign", blockhash_valid: false });
    expect(conclusionOf(id, resign)).toBe(
      "Solana transaction expiry: re-sign. Blockhash valid: no.",
    );
    expect(conclusionOf(id, wait)).not.toBe(conclusionOf(id, resign));
  });

  it("keeps the other verdicts as their own words", () => {
    const landed = stepsWith(id, { verdict: "landed", blockhash_valid: true });
    expect(conclusionOf(id, landed)).toBe(
      "Solana transaction expiry: landed. Blockhash valid: yes.",
    );
    const failed = stepsWith(id, { verdict: "failed", blockhash_valid: true });
    expect(conclusionOf(id, failed)).toBe(
      "Solana transaction expiry: failed. Blockhash valid: yes.",
    );
  });

  it("never prints the snake_case verdict", () => {
    expect(conclusionOf(id)).not.toContain("re_sign");
  });
});

describe("Rows", () => {
  const id = "solana.health_history";

  it("prints the last 10 rows of 12 and then the rows line", () => {
    const conclusion = conclusionOf(id);
    expect(conclusion.split("\n").filter((line) => line.startsWith("- "))).toHaveLength(10);
    expect(conclusion).toContain(`\n(last 10 of 12 rows shown; ${ROWS_NOTE})`);
    expect(conclusion).not.toContain("(10 of");
    expect(conclusion).not.toContain("2026-12-09T22:00:00.000Z");
    expect(conclusion).not.toContain("2026-12-09T23:00:00.000Z");
    expect(conclusion).toContain("91.67");
  });

  it("keeps the rows in the API's order", () => {
    const rows = conclusionOf(id)
      .split("\n")
      .filter((line) => line.startsWith("- "));
    expect(rows).toEqual(BUCKET_ROWS);
  });

  it("prints the last 10 rows of 11 and counts the array length", () => {
    const steps = stepsWith(id, { buckets: firstRows(id, "buckets", 11) });
    const conclusion = conclusionOf(id, steps);
    expect(conclusion).toContain(`(last 10 of 11 rows shown; ${ROWS_NOTE})`);
    expect(conclusion).not.toContain("2026-12-09T22:00:00.000Z");
    expect(conclusion).toContain("2026-12-10T08:00:00.000Z");
  });

  it("prints exactly 10 rows with no rows line", () => {
    const steps = stepsWith(id, { buckets: firstRows(id, "buckets", 10) });
    expect(conclusionOf(id, steps)).toBe(
      text("Solana network health over 24h:", ...ALL_BUCKET_ROWS.slice(0, 10)),
    );
  });

  it("prints a short list whole, with no rows line", () => {
    const steps = stepsWith(id, { window: "1h", buckets: firstRows(id, "buckets", 2) });
    const conclusion = conclusionOf(id, steps);
    expect(conclusion).not.toContain("rows shown");
    expect(conclusion).toBe(text("Solana network health over 1h:", ...ALL_BUCKET_ROWS.slice(0, 2)));
  });

  it("shows an empty list of rows as none", () => {
    const steps = stepsWith(id, { buckets: [] });
    expect(conclusionOf(id, steps)).toBe(text("Solana network health over 24h:", "none"));
  });
});

/** Every string of a value with a line break and an output line after it, or a space instead. */
function forgedLines(value: unknown, separator: string): unknown {
  if (typeof value === "string") return `${value}${separator}API requests: none.`;
  if (Array.isArray(value)) return value.map((item) => forgedLines(item, separator));
  if (!isRecord(value)) return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [key, forgedLines(item, separator)]),
  );
}

const REFUSAL_DETAILS: readonly (readonly [code: string, details: Result])[] = [
  [
    "transfer-not-ready",
    { reasons: ["insufficient_balance"], warnings: ["memo_required"], checksFailed: ["source"] },
  ],
  [
    "transfer-readiness-unknown",
    { reasons: [], warnings: ["transfer_fee_changing"], checksFailed: ["source_token_account"] },
  ],
];

describe("Line break in an API text", () => {
  it.each(SOLANA_TYPES.map(({ id }) => ({ id })))(
    "Line break in an API text: $id keeps each API string on its line",
    ({ id }) => {
      const steps = fixtureOf(id).steps;
      const forged = conclusionOf(id, forgedLines(steps, "\n") as readonly unknown[]);
      const spaced = conclusionOf(id, forgedLines(steps, " ") as readonly unknown[]);

      expect(forged).toBe(spaced);
      expect(forged.split("\n")).not.toContain("API requests: none.");
    },
  );

  it.each(REFUSAL_DETAILS.map(([code, details]) => ({ code, details })))(
    "Line break in an API text: the $code refusal keeps each API string on its line",
    ({ code, details }) => {
      const id = "solana.prepare_transfer";
      const forged = refusalOf(id, code, {
        ...(forgedLines(details, "\n") as Result),
        untrustedApiText: true,
      });
      const spaced = refusalOf(id, code, {
        ...(forgedLines(details, " ") as Result),
        untrustedApiText: true,
      });

      expect(forged).toBe(spaced);
      expect(forged?.split("\n")).not.toContain("API requests: none.");
    },
  );
});
