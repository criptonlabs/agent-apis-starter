import { randomBytes } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";
import { runQuickstart } from "../src/quickstart.ts";

const API_HOST = "https://api.criptonlabs.com";
const XRPL_PATH = "/v1/xrpl/fee";
const SOLANA_PATH = "/v1/solana/health";

const XRPL_BODY = {
  fee: {
    economy_drops: "10",
    standard_drops: "10",
    priority_drops: "12",
  },
  congestion: {
    score: 4,
    band: "low",
    load_factor_assumed: false,
    load_factor_multiplier: "3",
  },
  queue_full: false,
  escalation_multiplier: "1",
  base_fee_drops: "10",
  median_fee_drops: "5000",
  minimum_fee_drops: "10",
  open_ledger_fee_drops: "10",
  current_queue_size: 0,
  max_queue_size: 2000,
  current_ledger_size: 137,
  expected_ledger_size: 1000,
  ledger_fill_ratio: "0.137",
  meta: {
    ledger_index: 100234567,
    ledger_state: "open",
    as_of: "2026-10-06T12:00:03.000Z",
    age_seconds: 1,
    cache: "hit",
    stale: false,
  },
};

const SOLANA_BODY = {
  status: "up",
  slot: 456943158,
  latency_ms: 180,
  last_probe_at: "2026-10-14T12:00:00.000Z",
  meta: {
    slot: 456943158,
    commitment: "finalized",
    as_of: "2026-10-14T12:00:07.000Z",
    age_seconds: 4,
    cache: "miss",
    stale: false,
  },
};

const QUOTA_INVITATION =
  'The free daily quota is spent. To go on now with pnpm agent, pay per call (see "Pay per call" in README.md), or buy prepaid credits at https://api.criptonlabs.com/credits and set CRIPTON_TIER=pro and CRIPTON_CREDITS_TOKEN in .env. Or wait until 00:00 UTC.';

// A 429 `rate-limited` problem for the route, with the given prepaid-credits `info` in its extensions, if any. The amounts are made up.
function quota429(instance: string, info?: object): Response {
  return Response.json(
    {
      type: "https://api.criptonlabs.com/errors/rate-limited.md",
      title: "Too Many Requests",
      status: 429,
      detail: "Daily free quota exhausted for this IP. Retry after the indicated delay.",
      retry_after_seconds: 3600,
      instance,
      ...(info === undefined
        ? {}
        : {
            extensions: { "com.criptonlabs/prepaid-credits": { info, schema: { type: "object" } } },
          }),
    },
    {
      status: 429,
      headers: { "content-type": "application/problem+json", "retry-after": "3600" },
    },
  );
}

const DAILY_OFFER = {
  bundle_version: "test-table",
  topup_url: "https://example.test/buy/{id}",
  assets: { USD: [{ asset: "TESTASSET", network: "xrpl:0" }] },
  bundles: [{ id: "test-small", amount: "2.50", credited_units: "2.50", approx_calls: 40 }],
  client_setup: { guide: "https://example.test/guide" },
};

const MINUTE_HINT = {
  bundle_version: "test-table",
  bundles: [{ id: "test-small", amount: "2.50", credited_units: "2.50", activation: "now" }],
  requirements_url: "https://example.test/requirements",
  guide: "https://example.test/guide",
};

const realFetch = globalThis.fetch;
let savedEnv: NodeJS.ProcessEnv;
let requests: { url: string; headers: Headers }[];

function clearConfiguration(): void {
  for (const name of Object.keys(process.env)) {
    if (name.startsWith("CRIPTON_") || name.startsWith("LLM_")) delete process.env[name];
  }
}

type Router = (path: string) => Response | Promise<Response>;

function installFetch(route: Router): void {
  globalThis.fetch = async (
    input: string | URL | Request,
    init?: RequestInit,
  ): Promise<Response> => {
    const request = input instanceof Request ? input : undefined;
    const url = input instanceof Request ? input.url : input instanceof URL ? input.href : input;
    const headers = new Headers(request?.headers);
    new Headers(init?.headers).forEach((value, name) => headers.set(name, value));
    requests.push({ url, headers });
    return route(new URL(url).pathname);
  };
}

function bothRoutes(xrpl: () => Response, solana: () => Response): Router {
  return (path) => {
    if (path === XRPL_PATH) return xrpl();
    if (path === SOLANA_PATH) return solana();
    return new Response("unexpected route", { status: 404 });
  };
}

function urlsRequested(): string[] {
  return requests.map((request) => request.url);
}

function expectNothingSigned(): void {
  for (const request of requests) {
    expect(request.headers.has("payment-signature")).toBe(false);
  }
}

async function run(): Promise<{ code: number; out: string[]; err: string[] }> {
  const out: string[] = [];
  const err: string[] = [];
  const code = await runQuickstart({
    out: (text) => out.push(text),
    err: (text) => err.push(text),
  });
  return { code, out, err };
}

const HOSTILE = "a\u001b[31mb\u009bc\u202ed";

const HOSTILE_BODY = { ...XRPL_BODY, meta: { ...XRPL_BODY.meta, as_of: HOSTILE } };

function hostileProblem(instance: string): Response {
  return Response.json(
    {
      type: "https://api.criptonlabs.com/errors/bad-request.md",
      title: "Bad Request",
      status: 400,
      detail: `first ${HOSTILE}\nsecond\r\nthird`,
      instance,
    },
    { status: 400, headers: { "content-type": "application/problem+json" } },
  );
}

function expectEscaped(text: string): void {
  for (const raw of ["\u001b", "\u009b", "\u202e"]) expect(text).not.toContain(raw);
  expect(text).toContain("\\u001b");
  expect(text).toContain("\\u009b");
  expect(text).toContain("\\u202e");
}

function unreachable(): Response {
  throw new TypeError("fetch failed");
}

beforeEach(() => {
  savedEnv = { ...process.env };
  requests = [];
  clearConfiguration();
});

afterEach(() => {
  process.env = savedEnv;
  globalThis.fetch = realFetch;
});

const xrplQuota = (info?: object): Response => quota429(XRPL_PATH, info);
const solanaQuota = (info?: object): Response => quota429(SOLANA_PATH, info);

describe("Quickstart", () => {
  it("Quickstart ignores a paying configuration", async () => {
    const token = ["clc", randomBytes(12).toString("hex")].join("_");
    process.env["CRIPTON_TIER"] = "pro";
    process.env["CRIPTON_CREDITS_TOKEN"] = token;
    process.env["CRIPTON_MAX_PER_CALL"] = "0.03";
    installFetch(
      bothRoutes(
        () => Response.json(XRPL_BODY),
        () => Response.json(SOLANA_BODY),
      ),
    );
    const { code } = await run();

    expect(code).toBe(0);
    expect(urlsRequested().toSorted()).toEqual([
      `${API_HOST}${SOLANA_PATH}`,
      `${API_HOST}${XRPL_PATH}`,
    ]);
    for (const request of requests) {
      expect(request.headers.has("authorization")).toBe(false);
      expect(request.headers.has("payment-signature")).toBe(false);
    }
  });

  it("Quickstart prints free-tier data with no configuration", async () => {
    installFetch(
      bothRoutes(
        () => Response.json(XRPL_BODY),
        () => Response.json(SOLANA_BODY),
      ),
    );
    const { code, out, err } = await run();

    expect(code).toBe(0);
    expect(err).toEqual([]);
    expect(out).toHaveLength(1);
    const printed = JSON.parse(out.join("\n"));
    expect(Object.keys(printed)).toEqual(["xrpl", "solana"]);
    expect(printed).toEqual({ xrpl: XRPL_BODY, solana: SOLANA_BODY });
    for (const network of ["xrpl", "solana"]) {
      for (const key of ["as_of", "age_seconds", "cache", "stale"]) {
        expect(printed[network].meta).toHaveProperty(key);
      }
    }
    expect(printed.xrpl.meta).toEqual(XRPL_BODY.meta);
    expect(printed.solana.meta).toEqual(SOLANA_BODY.meta);
    expect(urlsRequested().toSorted()).toEqual([
      `${API_HOST}${SOLANA_PATH}`,
      `${API_HOST}${XRPL_PATH}`,
    ]);
    for (const request of requests) {
      expect(request.headers.has("payment-signature")).toBe(false);
      expect(request.headers.has("authorization")).toBe(false);
    }
  });

  it("Daily free quota exhausted", async () => {
    installFetch(bothRoutes(xrplQuota, solanaQuota));
    const { code, out, err } = await run();

    expect(code).not.toBe(0);
    expect(out).toEqual([]);
    expect(err).toHaveLength(2);
    expect(err[0]).toMatch(/^XRP Ledger: /);
    expect(err[1]).toMatch(/^Solana: /);
    for (const line of err) {
      expect(line).toContain("rate-limited");
      expect(line).toContain("3600");
    }
    expect(requests).toHaveLength(2);
    expectNothingSigned();
  });

  it("Daily free quota exhausted on one network only", async () => {
    installFetch(bothRoutes(() => Response.json(XRPL_BODY), solanaQuota));
    const solanaFails = await run();

    expect(solanaFails.code).not.toBe(0);
    expect(requests).toHaveLength(2);
    expect(solanaFails.out).toHaveLength(1);
    expect(JSON.parse(solanaFails.out.join("\n"))).toEqual({ xrpl: XRPL_BODY });
    expect(solanaFails.err).toHaveLength(1);
    expect(solanaFails.err[0]).toMatch(/^Solana: .*rate-limited/);
    expect(solanaFails.err[0]).toContain("3600");
    expectNothingSigned();

    requests = [];
    installFetch(bothRoutes(xrplQuota, () => Response.json(SOLANA_BODY)));
    const xrplFails = await run();

    expect(xrplFails.code).not.toBe(0);
    expect(requests).toHaveLength(2);
    expect(xrplFails.out).toHaveLength(1);
    expect(JSON.parse(xrplFails.out.join("\n"))).toEqual({ solana: SOLANA_BODY });
    expect(xrplFails.err).toHaveLength(1);
    expect(xrplFails.err[0]).toMatch(/^XRP Ledger: .*rate-limited/);
    expect(xrplFails.err[0]).toContain("3600");
    expectNothingSigned();
  });

  it("Quickstart invites to pay when the daily quota is spent", async () => {
    installFetch(
      bothRoutes(
        () => xrplQuota(DAILY_OFFER),
        () => solanaQuota(DAILY_OFFER),
      ),
    );
    const both = await run();

    expect(both.code).not.toBe(0);
    expect(both.out).toEqual([]);
    expect(both.err).toHaveLength(3);
    expect(both.err[0]).toMatch(/^XRP Ledger: .*rate-limited/);
    expect(both.err[1]).toMatch(/^Solana: .*rate-limited/);
    expect(both.err[2]).toBe(QUOTA_INVITATION);
    expect(both.err.join("\n")).not.toContain("example.test");

    installFetch(
      bothRoutes(
        () => Response.json(XRPL_BODY),
        () => solanaQuota(DAILY_OFFER),
      ),
    );
    const one = await run();

    expect(one.code).not.toBe(0);
    expect(one.err).toHaveLength(2);
    expect(one.err[0]).toMatch(/^Solana: .*rate-limited/);
    expect(one.err[1]).toBe(QUOTA_INVITATION);
  });

  it("Quickstart does not invite without a top-up URL", async () => {
    installFetch(
      bothRoutes(
        () => xrplQuota(MINUTE_HINT),
        () => solanaQuota(MINUTE_HINT),
      ),
    );
    const hint = await run();
    installFetch(
      bothRoutes(
        () => xrplQuota(),
        () => solanaQuota(),
      ),
    );
    const bare = await run();

    expect(hint.code).not.toBe(0);
    expect(hint.err).toHaveLength(2);
    expect(bare.code).not.toBe(0);
    expect(bare.err).toHaveLength(2);
    for (const { err } of [hint, bare]) {
      expect(err.join("\n")).not.toContain("free daily quota is spent");
    }
  });

  it("API unreachable", async () => {
    installFetch(bothRoutes(unreachable, unreachable));
    const { code, out, err } = await run();

    expect(code).not.toBe(0);
    expect(out).toEqual([]);
    expect(err).toHaveLength(2);
    expect(err[0]).toMatch(/^XRP Ledger: .*(network-error|timeout)/);
    expect(err[1]).toMatch(/^Solana: .*(network-error|timeout)/);
  });

  it("API unreachable on one network only", async () => {
    installFetch(bothRoutes(() => Response.json(XRPL_BODY), unreachable));
    const solanaDown = await run();

    expect(solanaDown.code).not.toBe(0);
    expect(JSON.parse(solanaDown.out.join("\n"))).toEqual({ xrpl: XRPL_BODY });
    expect(solanaDown.err).toHaveLength(1);
    expect(solanaDown.err[0]).toMatch(/^Solana: .*(network-error|timeout)/);

    installFetch(bothRoutes(unreachable, () => Response.json(SOLANA_BODY)));
    const xrplDown = await run();

    expect(xrplDown.code).not.toBe(0);
    expect(JSON.parse(xrplDown.out.join("\n"))).toEqual({ solana: SOLANA_BODY });
    expect(xrplDown.err).toHaveLength(1);
    expect(xrplDown.err[0]).toMatch(/^XRP Ledger: .*(network-error|timeout)/);
  });

  it("Quickstart output with escape sequences", async () => {
    installFetch(
      bothRoutes(
        () => Response.json(HOSTILE_BODY),
        () => Response.json(SOLANA_BODY),
      ),
    );
    const ok = await run();

    expect(ok.code).toBe(0);
    expect(ok.out).toHaveLength(1);
    expectEscaped(ok.out.join("\n"));
    expect(JSON.parse(ok.out.join("\n"))).toEqual({ xrpl: HOSTILE_BODY, solana: SOLANA_BODY });

    installFetch(
      bothRoutes(
        () => hostileProblem(XRPL_PATH),
        () => hostileProblem(SOLANA_PATH),
      ),
    );
    const failed = await run();

    expect(failed.code).not.toBe(0);
    expect(failed.err).toHaveLength(2);
    for (const line of failed.err) {
      expectEscaped(line);
      expect(line).not.toMatch(/[\r\n]/);
    }
  });
});
