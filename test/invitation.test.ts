import { createXrplAgentKit } from "@criptonlabs/agent-apis-xrpl";
import { createCriptonXrplTools } from "@criptonlabs/agent-apis-xrpl/ai-sdk";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";
import { payInvitation } from "../src/invitation.ts";

const QUOTA_INVITATION =
  'The free daily quota is spent. To go on now with pnpm agent, pay per call (see "Pay per call" in README.md), or buy prepaid credits at https://api.criptonlabs.com/credits and set CRIPTON_TIER=pro and CRIPTON_CREDITS_TOKEN in .env. Or wait until 00:00 UTC.';
const CREDITS_INVITATION =
  'Your prepaid credits have run out or expired. Buy more at https://api.criptonlabs.com/credits and put any new token in CRIPTON_CREDITS_TOKEN in .env, or pay per call (see "Pay per call" in README.md).';
const OFFER_KEY = "com.criptonlabs/prepaid-credits";
// Not the fixed page: the invitation must never print it.
const OFFER_PAGE = "https://example.test/buy";

interface ErrorJson {
  readonly code: string;
  readonly message: string;
  readonly details?: Readonly<Record<string, unknown>>;
}

// An error as a kit client throws it: a string `code` and a `toJSON()`.
function kitShape(json: ErrorJson): object {
  return Object.assign(new Error(json.message), { code: json.code, toJSON: () => json });
}

// An error as a kit tool rejects: the bounded JSON in `json`.
function toolShape(json: ErrorJson): object {
  return Object.assign(new Error(JSON.stringify(json)), { json });
}

const SHAPES = [
  { shape: "a kit error", build: kitShape },
  { shape: "a tool error", build: toolShape },
];

function problem(status: number, extra: object, headers: Record<string, string> = {}): Response {
  return Response.json(
    {
      type: "https://api.criptonlabs.com/errors/rate-limited.md",
      title: "Too Many Requests",
      status,
      detail: "Daily free quota exhausted for this IP. Retry after the indicated delay.",
      retry_after_seconds: 3600,
      instance: "/v1/xrpl/fee",
      ...extra,
    },
    { status, headers: { "content-type": "application/problem+json", ...headers } },
  );
}

// The daily refusal in the API's shape: the full offer, with made-up amounts.
function dailyQuota(): Response {
  const info = {
    bundle_version: "test-table",
    topup_url: `${OFFER_PAGE}/{id}`,
    assets: { USD: [{ asset: "TESTASSET", network: "xrpl:0" }] },
    bundles: [{ id: "test-small", amount: "2.50", credited_units: "2.50", approx_calls: 40 }],
    client_setup: { guide: `${OFFER_PAGE}/guide` },
  };
  return problem(
    429,
    { extensions: { [OFFER_KEY]: { info, schema: { type: "object" } } } },
    { "retry-after": "3600" },
  );
}

// The per-minute refusal in the API's shape: the hint, with no top-up URL.
function minuteHint(): Response {
  const info = {
    bundle_version: "test-table",
    bundles: [{ id: "test-small", amount: "2.50", credited_units: "2.50", activation: "now" }],
    requirements_url: `${OFFER_PAGE}/requirements`,
    guide: `${OFFER_PAGE}/guide`,
  };
  return problem(
    429,
    { extensions: { [OFFER_KEY]: { info, schema: { type: "object" } } } },
    { "retry-after": "60" },
  );
}

const realFetch = globalThis.fetch;
let savedEnv: NodeJS.ProcessEnv;

function installAnswer(answer: () => Response): void {
  globalThis.fetch = async (): Promise<Response> => answer();
}

async function rejectionOf(call: () => Promise<unknown>): Promise<unknown> {
  try {
    await call();
  } catch (error) {
    return error;
  }
  throw new Error("Expected the call to reject");
}

async function realErrors(answer: () => Response): Promise<{ kit: unknown; tool: unknown }> {
  installAnswer(answer);
  const kit = await rejectionOf(() => createXrplAgentKit().data.fee());
  const tool = await rejectionOf(() => {
    const fee = createCriptonXrplTools()["xrpl_fee"];
    if (fee === undefined) throw new Error("No fee tool");
    return fee.execute({});
  });
  return { kit, tool };
}

beforeEach(() => {
  savedEnv = { ...process.env };
  for (const name of Object.keys(process.env)) {
    if (name.startsWith("CRIPTON_")) delete process.env[name];
  }
});

afterEach(() => {
  process.env = savedEnv;
  globalThis.fetch = realFetch;
});

describe("Invitation to pay", () => {
  it("gives the quota text for a daily refusal, from a kit error and from a tool error", async () => {
    const { kit, tool } = await realErrors(dailyQuota);

    expect(payInvitation(kit)).toBe(QUOTA_INVITATION);
    expect(payInvitation(tool)).toBe(QUOTA_INVITATION);
  });

  it.each(SHAPES)("gives the quota text for $shape, and nothing of its offer", ({ build }) => {
    const error = build({
      code: "rate-limited",
      message: "Too many requests",
      details: { prepaidOffer: { bundleVersion: "test-table", topupUrl: `${OFFER_PAGE}/{id}` } },
    });

    expect(payInvitation(error)).toBe(QUOTA_INVITATION);
    expect(payInvitation(error)).not.toContain("example.test");
  });

  it.each(
    SHAPES.flatMap(({ shape, build }) =>
      ["credits_insufficient", "credits_expired"].flatMap((reason) =>
        [
          "payment-disabled",
          "payment-over-cap",
          "payment-budget-exhausted",
          "credits-required",
        ].map((code) => ({ shape, build, reason, code })),
      ),
    ),
  )("gives the credits text for $reason with code $code ($shape)", ({ build, reason, code }) => {
    const text = payInvitation(build({ code, message: "Refused", details: { reason } }));

    expect(text).toBe(CREDITS_INVITATION);
    expect(text).not.toContain("00:00 UTC");
  });

  it.each(
    SHAPES.flatMap(({ shape, build }) =>
      [
        {
          name: "a per-minute hint with no top-up URL",
          code: "rate-limited",
          details: {
            prepaidOffer: { bundleVersion: "t", requirementsUrl: `${OFFER_PAGE}/requirements` },
          },
        },
        { name: "a 429 with no details", code: "rate-limited", details: undefined },
        {
          name: "a 429 with no offer",
          code: "rate-limited",
          details: { instance: "/v1/xrpl/fee" },
        },
        {
          name: "a top-up URL that is not text",
          code: "rate-limited",
          details: { prepaidOffer: { topupUrl: 5 } },
        },
        {
          name: "a top-up URL on another code",
          code: "payment-disabled",
          details: { prepaidOffer: { topupUrl: `${OFFER_PAGE}/{id}` } },
        },
        {
          name: "the reason credits_invalid",
          code: "payment-disabled",
          details: { reason: "credits_invalid" },
        },
        {
          name: "the reason credits_pending",
          code: "payment-disabled",
          details: { reason: "credits_pending" },
        },
        {
          name: "the reason credits_only",
          code: "payment-disabled",
          details: { reason: "credits_only" },
        },
        {
          name: "the reason siwx_invalid",
          code: "payment-disabled",
          details: { reason: "siwx_invalid" },
        },
        { name: "a reason that is not text", code: "payment-disabled", details: { reason: 7 } },
        { name: "a network error", code: "network-error", details: undefined },
      ].map((entry) => ({ shape, build, ...entry })),
    ),
  )("invites to nothing for $name ($shape)", ({ build, code, details }) => {
    const json =
      details === undefined ? { code, message: "Refused" } : { code, message: "Refused", details };

    expect(payInvitation(build(json))).toBeUndefined();
  });

  it("invites to nothing for a per-minute refusal as the API sends it", async () => {
    const { kit, tool } = await realErrors(minuteHint);

    expect(payInvitation(kit)).toBeUndefined();
    expect(payInvitation(tool)).toBeUndefined();
  });

  it.each<[string, unknown]>([
    ["undefined", undefined],
    ["null", null],
    ["a text", "rate-limited"],
    ["a number", 429],
    ["an empty object", {}],
    ["an error with a code and no JSON", Object.assign(new Error("x"), { code: "rate-limited" })],
    ["a plain error", new Error("rate-limited")],
    ["a tool error with no JSON object", { json: null }],
    ["a tool error whose code is not text", { json: { code: 429, details: {} } }],
  ])("invites to nothing for %s", (_name, error) => {
    expect(payInvitation(error)).toBeUndefined();
  });
});
