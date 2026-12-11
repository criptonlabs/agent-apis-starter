import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vite-plus/test";
import { llmBaseUrlMessage, llmFailureLine, missingKeyMessage } from "../src/llm-settings.ts";
import type { LlmSettings } from "../src/llm-settings.ts";

const BASE = "https://llm.example.com/v1";
const PREFIX = `LLM request failed (LLM_BASE_URL=${BASE}, LLM_MODEL=test-model)`;

/** A throwaway key, generated in memory. */
const testKey = (): string => `test-${randomBytes(16).toString("hex")}`;

const settingsWith = (apiKey: string): LlmSettings => ({
  baseURL: BASE,
  apiKey,
  model: "test-model",
});

describe("The message for a missing key", () => {
  it("is the fixed text", () => {
    expect(missingKeyMessage({})).toBe(
      "LLM_API_KEY is not set. Set LLM_API_KEY to a free OpenRouter key (see https://openrouter.ai/docs/quickstart), or use Ollama locally by setting LLM_BASE_URL=http://localhost:11434/v1 and LLM_MODEL to a model you pulled.",
    );
  });
});

describe("The key in a failure line", () => {
  it("is hidden when it ends the message", () => {
    const key = testKey();

    expect(llmFailureLine(settingsWith(key), new TypeError(`refused ${key}`))).toBe(
      `${PREFIX}: TypeError: refused [LLM_API_KEY]`,
    );
  });

  it("is hidden when a run of 8 of its characters is the whole message", () => {
    const key = testKey();

    expect(llmFailureLine(settingsWith(key), new TypeError(key.slice(0, 8)))).toBe(
      `${PREFIX}: TypeError: [LLM_API_KEY]`,
    );
  });
});

describe("A key of exactly 8 characters", () => {
  it("is hidden in a failure line", () => {
    const key = randomBytes(4).toString("hex");

    expect(llmFailureLine(settingsWith(key), new TypeError(`refused ${key} here`))).toBe(
      `${PREFIX}: TypeError: refused [LLM_API_KEY] here`,
    );
  });
});

describe("A failure with no key", () => {
  it("is shown whole when no key is set", () => {
    const settings: LlmSettings = { baseURL: BASE, apiKey: undefined, model: "test-model" };

    expect(llmFailureLine(settings, new TypeError("fetch failed"))).toBe(
      `${PREFIX}: TypeError: fetch failed`,
    );
  });

  it("is shown whole with a key shorter than 8 characters", () => {
    expect(llmFailureLine(settingsWith("abc"), new TypeError("abc refused"))).toBe(
      `${PREFIX}: TypeError: abc refused`,
    );
  });
});

describe("URLs in a failure line", () => {
  it("hides a URL whose scheme holds a plus sign, with its scheme", () => {
    const error = new TypeError("see git+ssh://user:secret@host.example/x");

    expect(llmFailureLine(settingsWith(testKey()), error)).toBe(
      `${PREFIX}: TypeError: see not a valid URL`,
    );
  });
});

describe("An API URL that does not parse", () => {
  it("leaves the Criptonlabs host as the API host", () => {
    const env = { CRIPTON_API_URL: "not a url" };

    expect(llmBaseUrlMessage({ ...env, LLM_BASE_URL: "https://api.criptonlabs.com/v1" })).toBe(
      "LLM_BASE_URL is refused: it points to the Criptonlabs API host.",
    );
    expect(llmBaseUrlMessage({ ...env, LLM_BASE_URL: BASE })).toBeUndefined();
  });
});
