import { describe, expect, it } from "vite-plus/test";
import {
  invalidKeyMessage,
  llmBaseUrlMessage,
  llmFailureLine,
  llmUsable,
  missingKeyMessage,
  NO_LLM_LINE,
  readLlmSettings,
} from "../src/llm-settings.ts";

// The starter's default OpenRouter model.
const DEFAULT_MODEL = "nvidia/nemotron-3-ultra-550b-a55b:free";
const OPENROUTER_URL = "https://openrouter.ai/api/v1";
const FAKE_KEY = "sk-or-test-not-a-real-key";

describe("LLM settings", () => {
  it("Defaults target OpenRouter", () => {
    const env = { LLM_API_KEY: FAKE_KEY };

    expect(readLlmSettings(env)).toEqual({
      baseURL: OPENROUTER_URL,
      apiKey: FAKE_KEY,
      model: DEFAULT_MODEL,
    });
    expect(missingKeyMessage(env)).toBeUndefined();
    expect(llmUsable(env)).toBe(true);
  });

  it("No key with the default endpoint", () => {
    const message = missingKeyMessage({});

    expect(readLlmSettings({})).toEqual({
      baseURL: OPENROUTER_URL,
      apiKey: undefined,
      model: DEFAULT_MODEL,
    });
    expect(message).toMatch(/openrouter/i);
    expect(message).toMatch(/ollama/i);
    // The agent still starts; only a question that reaches the model needs the LLM.
    expect(llmUsable({})).toBe(false);
  });

  it("No key with a remote endpoint", () => {
    const env = { LLM_BASE_URL: "https://ollama.com/v1", LLM_MODEL: "gpt-oss:120b" };
    const message = missingKeyMessage(env);

    expect(readLlmSettings(env)).toEqual({
      baseURL: "https://ollama.com/v1",
      apiKey: undefined,
      model: "gpt-oss:120b",
    });
    expect(message).toMatch(/openrouter/i);
    expect(message).toMatch(/ollama/i);
    expect(llmUsable(env)).toBe(false);
  });

  it("Local Ollama without a key", () => {
    const loopbackUrls = [
      "http://localhost:11434/v1",
      "http://127.0.0.1:11434/v1",
      "http://[::1]:11434/v1",
    ];

    for (const baseURL of loopbackUrls) {
      const env = { LLM_BASE_URL: baseURL, LLM_MODEL: "gemma4" };

      expect(readLlmSettings(env)).toEqual({ baseURL, apiKey: undefined, model: "gemma4" });
      expect(missingKeyMessage(env)).toBeUndefined();
      expect(llmUsable(env)).toBe(true);
      expect(llmUsable({ ...env, LLM_API_KEY: "" })).toBe(true);
    }
  });

  it("Hosted endpoint with a key", () => {
    const env = {
      LLM_BASE_URL: "https://ollama.com/v1",
      LLM_API_KEY: FAKE_KEY,
      LLM_MODEL: "gpt-oss:120b",
    };

    expect(readLlmSettings(env)).toEqual({
      baseURL: "https://ollama.com/v1",
      apiKey: FAKE_KEY,
      model: "gpt-oss:120b",
    });
    expect(missingKeyMessage(env)).toBeUndefined();
    expect(llmUsable(env)).toBe(true);
  });

  it("Empty LLM variables count as unset", () => {
    const env = { LLM_API_KEY: "", LLM_BASE_URL: "", LLM_MODEL: "" };
    const message = missingKeyMessage(env);

    expect(readLlmSettings(env)).toEqual({
      baseURL: OPENROUTER_URL,
      apiKey: undefined,
      model: DEFAULT_MODEL,
    });
    expect(message).toMatch(/openrouter/i);
    expect(message).toMatch(/ollama/i);
    expect(llmUsable(env)).toBe(false);
  });

  it("does not take a remote host that only starts like a loopback one as a loopback", () => {
    expect(llmUsable({ LLM_BASE_URL: "http://localhost.example.com/v1" })).toBe(false);
    expect(llmUsable({ LLM_BASE_URL: "http://127.0.0.1.example.com/v1" })).toBe(false);
    expect(llmUsable({ LLM_BASE_URL: "localhost:11434/v1" })).toBe(false);
  });

  it("names `pnpm configure` on one line when the model cannot be asked", () => {
    expect(NO_LLM_LINE).toContain("pnpm configure");
    expect(NO_LLM_LINE).not.toContain("\n");
  });
});

describe("LLM key check", () => {
  it.each([
    { name: "an inner space", key: `${FAKE_KEY} ${FAKE_KEY}` },
    { name: "a leading space", key: ` ${FAKE_KEY}` },
    { name: "a trailing space", key: `${FAKE_KEY} ` },
    { name: "a tab", key: `${FAKE_KEY}\t` },
    { name: "a line feed", key: `${FAKE_KEY}\n` },
    { name: "a carriage return", key: `${FAKE_KEY}\r` },
    { name: "a control character", key: `${FAKE_KEY}\u007f` },
    { name: "a non-ASCII character", key: `${FAKE_KEY}\u00e9` },
  ])("refuses a key with $name, without repeating it", ({ key }) => {
    expect(invalidKeyMessage({ LLM_API_KEY: key })).toBe(
      "LLM_API_KEY is not valid: it must not contain spaces, line breaks or non-ASCII characters.",
    );
  });

  it.each([
    { name: "a valid key", env: { LLM_API_KEY: FAKE_KEY } },
    { name: "a key of any printable ASCII characters", env: { LLM_API_KEY: "!#azAZ09_{~" } },
    { name: "no key", env: {} },
    { name: "an empty key", env: { LLM_API_KEY: "" } },
  ])("accepts $name", ({ env }) => {
    expect(invalidKeyMessage(env)).toBeUndefined();
  });
});

describe("LLM failure line", () => {
  it("a long error text takes no noticeable time", () => {
    const settings = { baseURL: OPENROUTER_URL, apiKey: FAKE_KEY, model: DEFAULT_MODEL };
    const text = "a".repeat(100_000);

    expect(llmFailureLine(settings, new TypeError(text)).endsWith(text)).toBe(true);
  });

  it.each([
    ["a scheme of 40 letters", "a".repeat(40)],
    ["a letter followed by 40 digits", `a${"1".repeat(40)}`],
  ])("hides a URL with user info and %s", (_name, scheme) => {
    const settings = { baseURL: OPENROUTER_URL, apiKey: FAKE_KEY, model: DEFAULT_MODEL };
    const error = new TypeError(
      `failed: ${scheme}://fake-user:fake-pass@host.example/v1/fake-secret?q=1`,
    );
    const line = llmFailureLine(settings, error);

    for (const secret of ["fake-user", "fake-pass", "fake-secret"]) {
      expect(line).not.toContain(secret);
    }
  });

  it("names the base URL, the model and the error on one line", () => {
    const settings = {
      baseURL: "https://ollama.com/v1",
      apiKey: FAKE_KEY,
      model: "gpt-oss:120b",
    };

    expect(llmFailureLine(settings, new TypeError("fetch failed\nconnection refused"))).toBe(
      "LLM request failed (LLM_BASE_URL=https://ollama.com/v1, LLM_MODEL=gpt-oss:120b): TypeError: fetch failed connection refused",
    );
  });

  it("leaves out the base URL's query and user info, and the API key", () => {
    const settings = {
      baseURL: "https://fake-user:fake-pass@llm.example.com:8443/v1?token=fake-token",
      apiKey: FAKE_KEY,
      model: DEFAULT_MODEL,
    };

    expect(llmFailureLine(settings, new TypeError("fetch failed"))).toBe(
      "LLM request failed (LLM_BASE_URL=https://llm.example.com:8443/v1, LLM_MODEL=nvidia/nemotron-3-ultra-550b-a55b:free): TypeError: fetch failed",
    );
  });

  it("hides the query and user info of every URL in the error", () => {
    const settings = {
      baseURL: "https://fake-user:fake^pass@LLM.Example.com:8443/v1?token=fake-token",
      apiKey: FAKE_KEY,
      model: "gpt-oss:120b",
    };
    const requested =
      "https://fake-user:fake%5Epass@llm.example.com:8443/v1?token=fake-token/chat/completions";
    const others =
      "HTTPS://fake-user:fake-pass@llm.example.com/v2?token=fake-token http://fake-user:fake-pass@localhost:11434/v1?token=fake-token";
    const error = new TypeError(
      `Request cannot be constructed from a URL that includes credentials: ${requested} ${requested} ${others}`,
    );

    expect(llmFailureLine(settings, error)).toBe(
      "LLM request failed (LLM_BASE_URL=https://llm.example.com:8443/v1, LLM_MODEL=gpt-oss:120b): TypeError: Request cannot be constructed from a URL that includes credentials: https://llm.example.com:8443/v1 https://llm.example.com:8443/v1 https://llm.example.com/v2 http://localhost:11434/v1",
    );
  });

  it("hides a URL in the error that is not a valid http or https URL", () => {
    const settings = {
      baseURL: "https://fake-user:fake-pass@:bad/v1",
      apiKey: FAKE_KEY,
      model: "gpt-oss:120b",
    };
    const error = new TypeError(
      "Failed to parse URL from https://fake-user:fake-pass@:bad/v1/chat/completions htps://fake-user:fake-pass@llm.example.com/v1",
    );

    expect(llmFailureLine(settings, error)).toBe(
      "LLM request failed (LLM_BASE_URL=not a valid URL, LLM_MODEL=gpt-oss:120b): TypeError: Failed to parse URL from not a valid URL not a valid URL",
    );
  });

  it("does not repeat a base URL that does not parse", () => {
    const baseUrls = ["llm.example.com/v1", "localhost:11434/v1", "user:pass@llm.example.com/v1"];

    for (const baseURL of baseUrls) {
      const settings = { baseURL, apiKey: FAKE_KEY, model: "gpt-oss:120b" };

      expect(llmFailureLine(settings, new TypeError("Invalid URL"))).toBe(
        "LLM request failed (LLM_BASE_URL=not a valid URL, LLM_MODEL=gpt-oss:120b): TypeError: Invalid URL",
      );
    }
  });

  it("hides the API key when the error repeats it", () => {
    const settings = {
      baseURL: "https://ollama.com/v1",
      apiKey: FAKE_KEY,
      model: "gpt-oss:120b",
    };
    const error = Object.assign(
      new Error(`Incorrect API key provided: ${FAKE_KEY} (${FAKE_KEY})`),
      {
        statusCode: 400,
      },
    );

    expect(llmFailureLine(settings, error)).toBe(
      "LLM request failed (LLM_BASE_URL=https://ollama.com/v1, LLM_MODEL=gpt-oss:120b, HTTP 400): Error: Incorrect API key provided: [LLM_API_KEY] ([LLM_API_KEY])",
    );
  });

  describe("response status", () => {
    const settings = { baseURL: OPENROUTER_URL, apiKey: FAKE_KEY, model: DEFAULT_MODEL };
    const prefix = `LLM request failed (LLM_BASE_URL=${OPENROUTER_URL}, LLM_MODEL=${DEFAULT_MODEL}`;

    // An error shaped like the AI SDK's, with the response fields that must never be printed.
    function apiError(fields: Record<string, unknown>): Error {
      return Object.assign(new Error("Provider returned error"), {
        responseBody: '{"fake":"fake-response-body"}',
        responseHeaders: { "x-fake-header": "fake-header-value" },
        data: { fake: "fake-data-value" },
        requestBodyValues: { fake: "fake-request-value" },
        ...fields,
      });
    }

    function retryError(lastError: unknown): Error {
      return Object.assign(
        new Error("Failed after 3 attempts. Last error: Provider returned error"),
        {
          lastError,
        },
      );
    }

    it("LLM failure shows the HTTP status", () => {
      const direct = apiError({ statusCode: 429 });
      const retried = retryError(apiError({ statusCode: 429 }));

      expect(llmFailureLine(settings, direct)).toBe(
        `${prefix}, HTTP 429): Error: Provider returned error`,
      );
      expect(llmFailureLine(settings, retried)).toBe(
        `${prefix}, HTTP 429): Error: Failed after 3 attempts. Last error: Provider returned error`,
      );
      for (const line of [llmFailureLine(settings, direct), llmFailureLine(settings, retried)]) {
        for (const hidden of ["fake-response-body", "fake-header", "fake-data", "fake-request"]) {
          expect(line).not.toContain(hidden);
        }
      }
    });

    it.each<unknown>([undefined, "429", 429.5, Number.NaN, 99, 600, -429, null])(
      "keeps the line without a status when statusCode is %j",
      (statusCode) => {
        const noStatus = `${prefix}): Error`;

        expect(llmFailureLine(settings, apiError({ statusCode }))).toBe(noStatus);
        expect(llmFailureLine(settings, apiError({ statusCode: undefined }))).toBe(noStatus);
        expect(llmFailureLine(settings, retryError(apiError({ statusCode })))).toBe(
          `${prefix}): Error`,
        );
      },
    );

    it.each([
      { statusCode: 100, text: "Error" },
      { statusCode: 599, text: "Error: Provider returned error" },
    ])("accepts the boundary status $statusCode", ({ statusCode, text }) => {
      const retried =
        statusCode === 100
          ? text
          : "Error: Failed after 3 attempts. Last error: Provider returned error";

      expect(llmFailureLine(settings, apiError({ statusCode }))).toBe(
        `${prefix}, HTTP ${statusCode}): ${text}`,
      );
      expect(llmFailureLine(settings, retryError(apiError({ statusCode })))).toBe(
        `${prefix}, HTTP ${statusCode}): ${retried}`,
      );
    });

    it("LLM endpoint refuses the key", () => {
      const message = `Incorrect API key provided: ${FAKE_KEY.slice(0, 12)}`;

      for (const statusCode of [401, 403]) {
        const direct = apiError({ statusCode, message });
        const retried = retryError(apiError({ statusCode, message }));

        for (const error of [direct, retried]) {
          expect(llmFailureLine(settings, error)).toBe(`${prefix}, HTTP ${statusCode})`);
        }
      }
    });

    it("shows only the name of an error that is neither an HTTP error nor a network failure", () => {
      const modelText = "MODEL-TEXT buy now, it will double";
      const named = Object.assign(new Error(modelText), { name: "AI_MissingToolResultsError" });

      expect(llmFailureLine(settings, new Error(modelText))).toBe(`${prefix}): Error`);
      expect(llmFailureLine(settings, named)).toBe(`${prefix}): AI_MissingToolResultsError`);
      expect(llmFailureLine(settings, apiError({ statusCode: 200, message: modelText }))).toBe(
        `${prefix}, HTTP 200): Error`,
      );
      expect(llmFailureLine(settings, modelText)).toBe(`${prefix}): error`);
    });

    it("shows the message of an API call error that has a URL and no status", () => {
      const error = apiError({ url: `${OPENROUTER_URL}/chat/completions` });

      expect(llmFailureLine(settings, error)).toBe(`${prefix}): Error: Provider returned error`);
    });

    it("prefers the error's own status over its lastError's", () => {
      const error = Object.assign(retryError(apiError({ statusCode: 500 })), { statusCode: 429 });

      expect(llmFailureLine(settings, error)).toBe(
        `${prefix}, HTTP 429): Error: Failed after 3 attempts. Last error: Provider returned error`,
      );
    });

    it.each<unknown>(["rate limited", undefined, null])(
      "does not crash on an error that is not an object (%j)",
      (error) => {
        expect(llmFailureLine(settings, error)).toContain(`${prefix}): `);
        expect(llmFailureLine(settings, error)).not.toContain("HTTP");
      },
    );
  });
});

describe("LLM base URL check", () => {
  const API_HOST_LINE = "LLM_BASE_URL is refused: it points to the Criptonlabs API host.";
  const PLAIN_HTTP_LINE =
    "LLM_BASE_URL is refused: plain http is only for a loopback host (localhost, 127.0.0.1 or [::1]).";
  const withKey = (env: Record<string, string>): Record<string, string> => ({
    LLM_API_KEY: FAKE_KEY,
    ...env,
  });

  it.each([
    "https://api.criptonlabs.com/v1",
    "https://API.CriptonLabs.com/v1",
    "https://api.criptonlabs.com:8443/v1",
    "https://api.criptonlabs.com./v1",
  ])("LLM base URL on the API host: refuses %s without repeating it", (url) => {
    const line = llmBaseUrlMessage(withKey({ LLM_BASE_URL: url }));

    expect(line).toBe(API_HOST_LINE);
  });

  it("LLM base URL on the API host: takes the host of CRIPTON_API_URL when it is set", () => {
    const env = withKey({
      CRIPTON_API_URL: "https://api.example.test",
      LLM_BASE_URL: "https://API.EXAMPLE.TEST/v1",
    });

    expect(llmBaseUrlMessage(env)).toBe(API_HOST_LINE);
  });

  it("LLM base URL on the API host: refuses the Criptonlabs API host while CRIPTON_API_URL is another host", () => {
    const env = withKey({
      CRIPTON_API_URL: "https://api.example.test",
      LLM_BASE_URL: "https://api.criptonlabs.com/v1",
    });

    expect(llmBaseUrlMessage(env)).toBe(API_HOST_LINE);
  });

  it("LLM base URL on the API host: CRIPTON_API_URL is compared by host and port", () => {
    const local = { CRIPTON_API_URL: "http://localhost:3000" };

    expect(
      llmBaseUrlMessage(withKey({ ...local, LLM_BASE_URL: "http://localhost:11434/v1" })),
    ).toBeUndefined();
    expect(llmBaseUrlMessage(withKey({ ...local, LLM_BASE_URL: "http://localhost:3000/v1" }))).toBe(
      API_HOST_LINE,
    );
    expect(llmBaseUrlMessage(withKey({ ...local, LLM_BASE_URL: "http://LOCALHOST:3000/v1" }))).toBe(
      API_HOST_LINE,
    );
  });

  it.each(["https://api.criptonlabs.com:443/v1", "https://api.criptonlabs.com:9000/v1"])(
    "LLM base URL on the API host: refuses %s on any port while CRIPTON_API_URL is local",
    (url) => {
      const env = withKey({ CRIPTON_API_URL: "http://localhost:3000", LLM_BASE_URL: url });

      expect(llmBaseUrlMessage(env)).toBe(API_HOST_LINE);
    },
  );

  it("Plain http LLM on a remote host: refused, and loopback hosts accepted", () => {
    expect(llmBaseUrlMessage(withKey({ LLM_BASE_URL: "http://llm.example.com/v1" }))).toBe(
      PLAIN_HTTP_LINE,
    );
    expect(llmBaseUrlMessage(withKey({ LLM_BASE_URL: "http://127.0.0.2.example.com/v1" }))).toBe(
      PLAIN_HTTP_LINE,
    );
    for (const url of [
      "http://127.0.0.1:11434/v1",
      "http://localhost:11434/v1",
      "http://[::1]:8080/v1",
    ]) {
      expect({ url, line: llmBaseUrlMessage(withKey({ LLM_BASE_URL: url })) }).toEqual({
        url,
        line: undefined,
      });
    }
  });

  it.each([
    { name: "no base URL", env: {} },
    { name: "the default endpoint", env: { LLM_BASE_URL: OPENROUTER_URL } },
    {
      name: "a host that only starts like the API host",
      env: { LLM_BASE_URL: "https://api.criptonlabs.com.example.test/v1" },
    },
    { name: "another https host", env: { LLM_BASE_URL: "https://ollama.com/v1" } },
  ])("accepts $name", ({ env }) => {
    expect(llmBaseUrlMessage(withKey(env))).toBeUndefined();
  });
});

describe("Part of the key in an LLM error", () => {
  const settings = { baseURL: OPENROUTER_URL, apiKey: FAKE_KEY, model: DEFAULT_MODEL };
  const prefix = `LLM request failed (LLM_BASE_URL=${OPENROUTER_URL}, LLM_MODEL=${DEFAULT_MODEL}`;
  const failure = (message: string): Error =>
    Object.assign(new Error(message), { statusCode: 500 });
  const runsOfKey = Array.from({ length: FAKE_KEY.length - 7 }, (_, start) =>
    FAKE_KEY.slice(start, start + 8),
  );

  it("masks the first 8 characters of the key where they were", () => {
    const line = llmFailureLine(settings, failure(`Unknown key ${FAKE_KEY.slice(0, 8)}... given`));

    expect(line).toBe(`${prefix}, HTTP 500): Error: Unknown key [LLM_API_KEY]... given`);
  });

  it("masks every run of 8 or more characters of the key, wherever it starts", () => {
    const message = `a ${FAKE_KEY.slice(3, 11)} b ${FAKE_KEY.slice(9)} c ${FAKE_KEY.slice(2, 20)}`;
    const line = llmFailureLine(settings, failure(message));

    expect(line).toBe(
      `${prefix}, HTTP 500): Error: a [LLM_API_KEY] b [LLM_API_KEY] c [LLM_API_KEY]`,
    );
    expect(runsOfKey.filter((run) => line.includes(run))).toEqual([]);
  });
});
