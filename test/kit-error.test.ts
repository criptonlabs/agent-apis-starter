import { createXrplAgentKit } from "@criptonlabs/agent-apis-xrpl";
import { createCriptonXrplTools } from "@criptonlabs/agent-apis-xrpl/ai-sdk";
import { Wallet } from "xrpl";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";
import { describeError, kitErrorJson } from "../src/kit-error.ts";

const API_ROUTES = "https://api.criptonlabs.com/v1/xrpl/";
// Fake credit token in the API grammar (clc_<kid>.<rid>.<rnd>.<mac>); not a real token.
const FAKE_CREDITS_TOKEN = "clc_fake.test.not.real";

const realFetch = globalThis.fetch;
let savedEnv: NodeJS.ProcessEnv;

/** Replaces the environment with the given variables and no CRIPTON_* value from the shell. */
function useEnv(vars: Record<string, string>): void {
  for (const name of Object.keys(process.env)) {
    if (name.startsWith("CRIPTON_")) delete process.env[name];
  }
  Object.assign(process.env, vars);
}

/** Routes kit requests to the fake answer; any other request fails the test. */
function installFetch(answer: (url: URL) => Promise<Response>): void {
  globalThis.fetch = async (input: string | URL | Request): Promise<Response> => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (!url.href.startsWith(API_ROUTES)) throw new Error(`Unexpected request to ${url.origin}`);
    return answer(url);
  };
}

async function rejectionOf(call: () => Promise<unknown>): Promise<unknown> {
  try {
    await call();
  } catch (error) {
    return error;
  }
  throw new Error("Expected the kit call to reject");
}

function thrownBy(call: () => unknown): unknown {
  try {
    call();
  } catch (error) {
    return error;
  }
  throw new Error("Expected the kit to throw");
}

beforeEach(() => {
  savedEnv = { ...process.env };
});

afterEach(() => {
  process.env = savedEnv;
  globalThis.fetch = realFetch;
});

describe("Kit error rendering", () => {
  it("Daily free quota exhausted", async () => {
    useEnv({});
    installFetch(async (url) =>
      Response.json(
        {
          type: "https://api.criptonlabs.com/errors/rate-limited.md",
          title: "Too Many Requests",
          status: 429,
          detail: "Daily free quota exhausted for this IP. Retry after the indicated delay.",
          retry_after_seconds: 3600,
          instance: url.pathname,
        },
        {
          status: 429,
          headers: { "content-type": "application/problem+json", "retry-after": "3600" },
        },
      ),
    );
    const error = await rejectionOf(() => createXrplAgentKit().data.fee());

    expect(kitErrorJson(error)).toMatchObject({ code: "rate-limited", retryAfterSeconds: 3600 });
    const line = describeError(error);
    expect(line).not.toContain("\n");
    expect(line).toContain("rate-limited");
    expect(line).toContain("3600");
  });

  it("API unreachable", async () => {
    useEnv({});
    installFetch(async () => {
      throw new TypeError("fetch failed");
    });
    const error = await rejectionOf(() => createXrplAgentKit().data.fee());

    expect(["network-error", "timeout"]).toContain(kitErrorJson(error)?.code);
    const line = describeError(error);
    expect(line).not.toContain("\n");
    expect(line).toMatch(/network-error|timeout/);
  });

  it("Session budget missing", () => {
    // Throwaway wallet generated in memory for this test only; never written, logged or funded.
    const seed = Wallet.generate().seed ?? "";
    expect(seed).not.toBe("");
    useEnv({
      CRIPTON_TIER: "pro",
      CRIPTON_XRPL_PAYER_SEED: seed,
      CRIPTON_XRPL_WS_URL: "ws://127.0.0.1:1",
      CRIPTON_MAX_PER_CALL: "0.08",
    });
    const error = thrownBy(() => createCriptonXrplTools());

    expect(kitErrorJson(error)).toMatchObject({
      code: "invalid-input",
      details: { field: "CRIPTON_SESSION_BUDGET" },
    });
    const line = describeError(error);
    expect(line).not.toContain("\n");
    expect(line).toContain("invalid-input");
    expect(line).toContain("CRIPTON_SESSION_BUDGET");
    expect(line).not.toContain(seed);
  });

  it("Credit token without the pro tier", () => {
    useEnv({ CRIPTON_CREDITS_TOKEN: FAKE_CREDITS_TOKEN });
    const error = thrownBy(() => createCriptonXrplTools());

    expect(kitErrorJson(error)).toMatchObject({
      code: "invalid-input",
      details: { field: "CRIPTON_TIER" },
    });
    const line = describeError(error);
    expect(line).not.toContain("\n");
    expect(line).toContain("invalid-input");
    expect(line).toContain("CRIPTON_TIER");
    expect(line).not.toContain(FAKE_CREDITS_TOKEN);
  });

  it("Kit errors are recognized by shape", () => {
    const json = {
      code: "payment-over-cap",
      message: "payment-over-cap",
      details: { options: [] },
    };
    const shaped = { code: "payment-over-cap", toJSON: () => json };

    expect(kitErrorJson(shaped)).toEqual(json);
    expect(kitErrorJson(new Error("plain failure"))).toBeUndefined();
    expect(kitErrorJson({ code: "payment-over-cap" })).toBeUndefined();
    expect(kitErrorJson({ toJSON: () => json })).toBeUndefined();
    const withField = {
      code: "invalid-input",
      toJSON: () => ({
        code: "invalid-input",
        message: "must be a positive decimal amount",
        details: { field: "maxAmount" },
      }),
    };
    expect(describeError(withField)).toContain("maxAmount");
  });

  it("Non-kit errors render on one line", () => {
    const missingTool = new Error("Missing tool xrpl_account_summary\nin the kit map");
    const unreachable = new TypeError("fetch failed");
    const notAnError = "LLM endpoint did not answer";

    expect(describeError(missingTool)).toBe(
      "Error: Missing tool xrpl_account_summary in the kit map",
    );
    expect(describeError(unreachable)).toBe("TypeError: fetch failed");
    expect(describeError(notAnError)).toBe("LLM endpoint did not answer");
    expect(kitErrorJson(missingTool)).toBeUndefined();
    expect(kitErrorJson(unreachable)).toBeUndefined();
    expect(kitErrorJson(notAnError)).toBeUndefined();
  });
});
