import { PassThrough } from "node:stream";
import { describe, expect, it } from "vite-plus/test";
import { runAgent } from "../src/agent.ts";
import {
  API,
  apiPaths,
  DISCLAIMER,
  fakeCreditToken,
  installFetch,
  json,
  recorded,
  run,
  seen,
  SUMMARY_URL,
  useAgentTests,
} from "./helpers/agent-run.ts";
import { indexRoute, REQUIREMENTS_PATH } from "./helpers/price-index.ts";
import { solanaSecretKey, xrplSeed } from "./helpers/secrets.ts";

useAgentTests();

const ESC = String.fromCharCode(0x1b);

/** A credit summary with one pocket; the amounts are made up. */
const SUMMARY = {
  pockets: [{ denomination: "EUR", remaining: "5", oldest_lot_expires_at: null }],
  lots: [],
  usage: [],
  usage_truncated: false,
  usage_complete_from: "2026-09-08",
  meta: { as_of: "2026-10-06T12:00:03.000Z", age_seconds: 0, cache: "miss", stale: false },
};

describe("Credits are read once per run", () => {
  it("reads the credit summary once in a chat of two plans", async () => {
    Object.assign(process.env, { CRIPTON_TIER: "pro", CRIPTON_CREDITS_TOKEN: fakeCreditToken() });
    installFetch({
      ...indexRoute(),
      [SUMMARY_URL]: json(SUMMARY),
      [`${API}/v1/pro/xrpl/fee`]: json(recorded("xrpl", "fee")),
    });
    const { code } = await run([], ["xrpl fee now", "xrpl fee now"]);

    // The price index is read once too, first.
    expect(apiPaths()).toEqual([
      REQUIREMENTS_PATH,
      "/v1/pro/credits/summary",
      "/v1/pro/xrpl/fee",
      "/v1/pro/xrpl/fee",
    ]);
    expect(code).toBe(0);
  });
});

const QUOTA_INVITATION =
  'The free daily quota is spent. To go on now with pnpm agent, pay per call (see "Pay per call" in README.md), or buy prepaid credits at https://api.criptonlabs.com/credits and set CRIPTON_TIER=pro and CRIPTON_CREDITS_TOKEN in .env. Or wait until 00:00 UTC.';
const OFFER_PAGE = "https://example.test/buy";

/** The daily quota refusal, with the offer's top-up URL; the amounts are made up. */
function dailyQuota(): Response {
  return Response.json(
    {
      type: "https://api.criptonlabs.com/errors/rate-limited.md",
      title: "Too Many Requests",
      status: 429,
      detail: "Daily free quota exhausted for this IP. Retry after the indicated delay.",
      retry_after_seconds: 3600,
      instance: "/v1/xrpl/fee",
      extensions: {
        "com.criptonlabs/prepaid-credits": {
          info: {
            bundle_version: "test-table",
            topup_url: `${OFFER_PAGE}/{id}`,
            assets: { USD: [{ asset: "TESTASSET", network: "xrpl:0" }] },
            bundles: [
              { id: "test-small", amount: "2.50", credited_units: "2.50", approx_calls: 40 },
            ],
            client_setup: { guide: `${OFFER_PAGE}/guide` },
          },
          schema: { type: "object" },
        },
      },
    },
    { status: 429, headers: { "content-type": "application/problem+json", "retry-after": "3600" } },
  );
}

describe("A failed plan prints the invitation", () => {
  it("prints the daily quota invitation before the disclaimer", async () => {
    installFetch({ [`${API}/v1/xrpl/fee`]: dailyQuota });
    const { code } = await run(["xrpl fee now"]);

    expect(seen.out).toEqual([
      "API requests:\n- /v1/xrpl/fee: failed, no charge",
      QUOTA_INVITATION,
      DISCLAIMER,
    ]);
    expect(code).toBe(1);
  });
});

describe("Command-line text is printed on one line, escaped", () => {
  it("escapes a terminal escape and a line break of an unknown --type", async () => {
    const { code } = await run(["--type", `x${ESC}[31m\ny`]);

    expect(seen.err).toEqual([
      "Unknown question type: x\\u001b[31m y. List them with `pnpm agent --list`.",
    ]);
    expect(seen.requests).toEqual([]);
    expect(code).toBe(1);
  });
});

describe("Command-line text is printed on one line, escaped: AGENT_LANGUAGE", () => {
  it("escapes a terminal escape and a line break of an unknown AGENT_LANGUAGE", async () => {
    const escape = String.fromCodePoint(0x1b);
    const lineBreak = String.fromCodePoint(0x0a);
    process.env.AGENT_LANGUAGE = `x${escape}[31m${lineBreak}y`;
    const { code } = await run(["xrpl fee now"]);

    expect(seen.err).toEqual(["Unknown AGENT_LANGUAGE: x\\u001b[31m y"]);
    expect(seen.err.join("")).not.toContain(escape);
    expect(seen.requests).toEqual([]);
    expect(code).toBe(1);
  });
});

describe("The input is released when the run ends", () => {
  it("stops reading an input that is still open after a one-shot run", async () => {
    installFetch({ [`${API}/v1/xrpl/fee`]: json(recorded("xrpl", "fee")) });
    const input = new PassThrough();
    const io = { out: () => undefined, err: () => undefined };
    const code = await runAgent(["--type", "xrpl.fee"], io, input, { interactive: false });

    expect(code).toBe(0);
    expect(input.listenerCount("data")).toBe(0);
    expect(input.listenerCount("end")).toBe(0);
    input.end();
  });
});

describe("A long --input is refused before any check", () => {
  it("A long --input is refused before any check: the length cap of a question", async () => {
    const value = "[".repeat(50_000);
    const started = performance.now();
    const result = await run(["--type", "xrpl.account_summary", "--input", `address=${value}`]);
    const elapsed = performance.now() - started;

    expect(result.err).toContain("--input address");
    expect(result.err).toContain("more than 2,000 characters");
    expect(`${result.out}${result.err}`).not.toContain("[[[[[[[[");
    expect(seen.requests).toEqual([]);
    expect(result.code).not.toBe(0);
    // One second: a slow or busy runner passes, a quadratic pass does not.
    expect(elapsed).toBeLessThan(1_000);
  });
});

/** Throwaway secret-shaped values, made in memory for each case; never real. */
const START_SECRETS = [
  { name: "an XRPL family seed", value: () => xrplSeed("ed25519"), kind: "an XRPL family seed" },
  {
    name: "a Solana secret key",
    value: () => solanaSecretKey().base58,
    kind: "a Solana secret key",
  },
  { name: "a credit token", value: fakeCreditToken, kind: "a credit token" },
] as const;

/** Each start refusal that echoes a typed value: how the value is given, and what names it. */
const ECHOING_REFUSALS = [
  {
    where: "--input without =",
    names: "--input",
    argv: (value: string) => ["--type", "xrpl.fee", "--input", value],
  },
  {
    where: "an unknown --profile",
    names: "--profile",
    argv: (value: string) => ["--profile", value, "xrpl fee now"],
  },
  {
    where: "an unknown --mode",
    names: "--mode",
    argv: (value: string) => ["--mode", value, "xrpl fee now"],
  },
  { where: "an unknown --type", names: "--type", argv: (value: string) => ["--type", value] },
  { where: "an unknown AGENT_PROFILE", names: "AGENT_PROFILE", argv: () => ["xrpl fee now"] },
  { where: "an unknown AGENT_LANGUAGE", names: "AGENT_LANGUAGE", argv: () => ["xrpl fee now"] },
] as const;

/** Runs the agent with `value` given where the refusal reads it. */
async function runWithValue(
  refusal: (typeof ECHOING_REFUSALS)[number],
  value: string,
): Promise<{ code: number; out: string; err: string }> {
  if (refusal.names === "AGENT_PROFILE") process.env.AGENT_PROFILE = value;
  if (refusal.names === "AGENT_LANGUAGE") process.env.AGENT_LANGUAGE = value;
  return run(refusal.argv(value));
}

describe("Start refusal never echoes a secret", () => {
  it.each(
    ECHOING_REFUSALS.flatMap((refusal) => START_SECRETS.map((secret) => ({ ...refusal, secret }))),
  )("Start refusal never echoes a secret: $secret.name as $where", async (refusal) => {
    const value = refusal.secret.value();
    const { code, out, err } = await runWithValue(refusal, value);

    expect(seen.err).toHaveLength(1);
    expect(err).toContain(refusal.names);
    expect(err).toContain(refusal.secret.kind);
    expect(err).not.toContain(value);
    expect(out).not.toContain(value);
    expect(seen.out.join("\n")).not.toContain(value);
    expect(seen.requests).toEqual([]);
    expect(code).toBe(1);
  });

  it.each([
    { refusal: ECHOING_REFUSALS[0], value: "plain", line: "--input needs <name>=<value>: plain" },
    { refusal: ECHOING_REFUSALS[1], value: "trading", line: "Unknown --profile: trading" },
    { refusal: ECHOING_REFUSALS[2], value: "verbose", line: "Unknown --mode: verbose" },
    {
      refusal: ECHOING_REFUSALS[3],
      value: "xrpl.nope",
      line: "Unknown question type: xrpl.nope. List them with `pnpm agent --list`.",
    },
    { refusal: ECHOING_REFUSALS[4], value: "trading", line: "Unknown AGENT_PROFILE: trading" },
    { refusal: ECHOING_REFUSALS[5], value: "fr", line: "Unknown AGENT_LANGUAGE: fr" },
  ])(
    "Start refusal never echoes a secret: a value that is not secret-shaped is still echoed as $refusal.where",
    async ({ refusal, value, line }) => {
      const { code, out } = await runWithValue(refusal, value);

      expect(seen.err).toEqual([line]);
      expect(out).toBe("");
      expect(seen.requests).toEqual([]);
      expect(code).toBe(1);
    },
  );

  it.each(ECHOING_REFUSALS)(
    "Start refusal never echoes a secret: the configured LLM key as $where",
    async (refusal) => {
      // Not secret-shaped: only the configured key makes it a secret.
      const key = `test-llm-key-${Array.from({ length: 24 }, (_, at) => String.fromCodePoint(0x61 + (at % 26))).join("")}`;
      Object.assign(process.env, { LLM_API_KEY: key });
      const { code, out, err } = await runWithValue(refusal, key);

      expect(seen.err).toHaveLength(1);
      expect(err).toContain(refusal.names);
      expect(err).toContain("the LLM key");
      expect(err).not.toContain(key);
      expect(out).not.toContain(key);
      expect(seen.requests).toEqual([]);
      expect(code).toBe(1);
    },
  );

  it("Start refusal never echoes a secret: a long value that is not secret-shaped is shortened", async () => {
    const { code } = await run(["--mode", "y".repeat(100), "xrpl fee now"]);

    expect(seen.err).toEqual([`Unknown --mode: ${"y".repeat(64)}...`]);
    expect(code).toBe(1);
  });
});

describe("Unknown language is refused", () => {
  const LONG = "y".repeat(100_000);
  const SEED_LINE =
    "AGENT_LANGUAGE holds what looks like an XRPL family seed. Never paste a secret there.";

  it.each([
    { name: "fr", value: "fr", shown: "fr" },
    { name: "EN", value: "EN", shown: "EN" },
    { name: " es", value: " es", shown: " es" },
    { name: "100,000 characters", value: LONG, shown: `${"y".repeat(64)}...` },
  ])("Unknown language is refused: $name", async ({ value, shown }) => {
    for (const argv of [["xrpl fee now"], ["--list"]]) {
      seen.err.length = 0;
      seen.out.length = 0;
      process.env.AGENT_LANGUAGE = value;
      const { code, out } = await run(argv);

      expect(seen.err).toEqual([`Unknown AGENT_LANGUAGE: ${shown}`]);
      expect(out).toBe("");
      expect(seen.requests).toEqual([]);
      expect(code).toBe(1);
    }
  });

  it("Unknown language is refused: a seed is named and never echoed", async () => {
    const seed = xrplSeed("ed25519");
    for (const argv of [["xrpl fee now"], ["--list"]]) {
      seen.err.length = 0;
      process.env.AGENT_LANGUAGE = seed;
      const { code, out, err } = await run(argv);

      expect(seen.err).toEqual([SEED_LINE]);
      expect(err).not.toContain(seed);
      expect(out).not.toContain(seed);
      expect(seen.requests).toEqual([]);
      expect(code).toBe(1);
    }
  });

  it("Unknown language is refused: the profile's line comes first", async () => {
    process.env.AGENT_PROFILE = "trading";
    process.env.AGENT_LANGUAGE = "fr";
    const { code } = await run(["xrpl fee now"]);

    expect(seen.err).toEqual(["Unknown AGENT_PROFILE: trading"]);
    expect(seen.requests).toEqual([]);
    expect(code).toBe(1);
  });

  it("Unknown language is refused: an unknown --profile still comes first", async () => {
    process.env.AGENT_LANGUAGE = "fr";
    const { code } = await run(["--profile", "trading", "--list"]);

    expect(seen.err).toEqual(["Unknown --profile: trading"]);
    expect(code).toBe(1);
  });

  it("Unknown language is refused: a valid --profile does not hide it", async () => {
    process.env.AGENT_LANGUAGE = "fr";
    const { code } = await run(["--profile", "operations", "--list"]);

    expect(seen.err).toEqual(["Unknown AGENT_LANGUAGE: fr"]);
    expect(code).toBe(1);
  });
});

/** Secret-shaped values glued to a prefix or suffix, as a slip in `.env` or a flag might give them. */
const GLUED_SECRETS = [
  { name: "seed=<seed>", value: () => `seed=${xrplSeed("ed25519")}`, kind: "an XRPL family seed" },
  {
    name: "token:<credit token>",
    value: () => `token:${fakeCreditToken()}`,
    kind: "a credit token",
  },
  {
    name: "CRIPTON_XRPL_PAYER_SEED=<seed>",
    value: () => ["CRIPTON_XRPL_PAYER_SEED", xrplSeed("secp256k1")].join("="),
    kind: "an XRPL family seed",
  },
  {
    name: "a seed in quotes",
    value: () => `"${xrplSeed("ed25519")}"`,
    kind: "an XRPL family seed",
  },
  {
    name: "a credit token in brackets",
    value: () => `[${fakeCreditToken()}]`,
    kind: "a credit token",
  },
] as const;

/** The secret inside a glued value: the text after its prefix, without quotes or brackets. */
const innerSecret = (glued: string): string =>
  glued.replace(/^[^=:]*[=:]/u, "").replace(/^["[]|["\]]$/gu, "");

describe("Start refusal finds a glued secret", () => {
  it.each(
    ECHOING_REFUSALS.flatMap((refusal) => GLUED_SECRETS.map((secret) => ({ ...refusal, secret }))),
  )("Start refusal finds a glued secret: $secret.name as $where", async (refusal) => {
    const value = refusal.secret.value();
    const { code, out, err } = await runWithValue(refusal, value);

    expect(seen.err).toHaveLength(1);
    expect(err).toContain(refusal.names);
    expect(err).toContain(refusal.secret.kind);
    expect(err).not.toContain(innerSecret(value));
    expect(out).not.toContain(innerSecret(value));
    expect(seen.requests).toEqual([]);
    expect(code).toBe(1);
  });

  it.each(ECHOING_REFUSALS)(
    "Start refusal finds a glued secret: the configured LLM key inside other text as $where",
    async (refusal) => {
      const key = `test-llm-key-${"q".repeat(24)}`;
      Object.assign(process.env, { LLM_API_KEY: key });
      const { code, out, err } = await runWithValue(refusal, `x${key}y`);

      expect(err).toContain("the LLM key");
      expect(err).not.toContain(key.slice(0, 20));
      expect(out).not.toContain(key.slice(0, 20));
      expect(code).toBe(1);
    },
  );
});

describe("An --input name is never echoed when it looks like a secret", () => {
  it.each([
    {
      name: "with --type",
      argv: (token: string) => ["--type", "xrpl.fee", "--input", `${token}=x`],
    },
    { name: "without --type", argv: (token: string) => ["--input", `${token}=x`] },
    {
      name: "given twice, with --type",
      argv: (token: string) => [
        "--type",
        "xrpl.fee",
        "--input",
        `${token}=x`,
        "--input",
        `${token}=y`,
      ],
    },
    {
      name: "given twice, without --type",
      argv: (token: string) => ["--input", `${token}=x`, "--input", `${token}=y`],
    },
  ])("An --input name is never echoed when it looks like a secret: $name", async ({ argv }) => {
    const token = fakeCreditToken();
    const { code, out, err } = await run(argv(token));

    expect(seen.err).toHaveLength(1);
    expect(err).toContain("--input");
    expect(err).not.toContain(token);
    expect(out).not.toContain(token);
    expect(seen.requests).toEqual([]);
    expect(code).toBe(1);
  });

  it("An --input name is never echoed when it looks like a secret: the line names the kind", async () => {
    const token = fakeCreditToken();
    const { err } = await run(["--type", "xrpl.fee", "--input", `${token}=x`]);

    expect(err).toContain("a credit token");
  });

  it("An --input name is never echoed when it looks like a secret: a long name is cut to 64", async () => {
    const name = "n".repeat(100);
    const { code, err } = await run(["--type", "xrpl.fee", "--input", `${name}=x`]);

    expect(err).toContain(`${"n".repeat(64)}...`);
    expect(err).not.toContain("n".repeat(65));
    expect(code).toBe(1);
  });
});

describe("Every start-refusal echo is capped at 64", () => {
  it.each([
    {
      name: "--input without =",
      argv: ["--type", "xrpl.fee", "--input", "a".repeat(100)],
      text: "a",
    },
    { name: "an unknown --type", argv: ["--type", "t".repeat(100)], text: "t" },
    { name: "an unknown long option", argv: [`--${"o".repeat(100)}`, "xrpl fee now"], text: "o" },
  ])("Every start-refusal echo is capped at 64: $name", async ({ argv, text }) => {
    const { code, out, err } = await run(argv);

    expect(err).toContain(`${text.repeat(64)}...`);
    expect(err).not.toContain(text.repeat(65));
    expect(out).toBe("");
    expect(seen.requests).toEqual([]);
    expect(code).toBe(1);
  });

  it("Every start-refusal echo is capped at 64: an unknown long option holding a credit token", async () => {
    const token = fakeCreditToken();
    const { code, out, err } = await run([`--${token}`, "xrpl fee now"]);

    expect(err).toContain("a credit token");
    expect(err).not.toContain(token);
    expect(out).not.toContain(token);
    expect(seen.requests).toEqual([]);
    expect(code).toBe(1);
  });
});

describe("Start refusal finds a secret glued by a word character", () => {
  it.each([
    {
      name: "seed-<seed>",
      value: () => `seed-${xrplSeed("ed25519")}`,
      kind: "an XRPL family seed",
    },
    {
      name: "MY_TOKEN_<credit token>",
      value: () => `MY_TOKEN_${fakeCreditToken()}`,
      kind: "a credit token",
    },
    {
      name: "my.<Solana key>",
      value: () => `my.${solanaSecretKey().base58}`,
      kind: "a Solana secret key",
    },
  ])(
    "Start refusal finds a secret glued by a word character: $name as --profile",
    async ({ value, kind }) => {
      const glued = value();
      const { code, out, err } = await run(["--profile", glued, "xrpl fee now"]);

      expect(err).toContain("--profile");
      expect(err).toContain(kind);
      expect(err).not.toContain(glued.slice(-20));
      expect(out).not.toContain(glued.slice(-20));
      expect(seen.requests).toEqual([]);
      expect(code).toBe(1);
    },
  );
});
