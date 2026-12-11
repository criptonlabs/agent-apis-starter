import { readFileSync } from "node:fs";
import { parseEnv } from "node:util";
import { Wallet } from "xrpl";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";
import { runConfigure } from "../src/configure.ts";
import type { EnvFiles } from "../src/env-files.ts";
import { invalidKeyMessage, llmBaseUrlMessage, missingKeyMessage } from "../src/llm-settings.ts";
import type { Prompts } from "../src/terminal.ts";
import { LLM_KEY_NAME } from "./helpers/llm-key.ts";
import {
  LANGUAGE_MENU,
  languageQuestion,
  PROFILE_MENU,
  profileQuestion,
} from "./helpers/profiles.ts";

const FAKE_KEY = "sk-or-test-not-a-real-key";
const OTHER_KEY = "sk-other-test-not-a-real-key";
const API_FEE = "https://api.criptonlabs.com/v1/xrpl/fee";
const OPENROUTER_CHAT = "https://openrouter.ai/api/v1/chat/completions";
const LOCAL_CHAT = "http://localhost:11434/v1/chat/completions";
const REMOTE_BASE = "https://llm.example.com/v1";
const REMOTE_CHAT = `${REMOTE_BASE}/chat/completions`;
const DEFAULT_MODEL = "nvidia/nemotron-3-ultra-550b-a55b:free";

const INTRO =
  "This sets up .env for the agent, on the free tier. It then makes one free API request and one LLM request. Press Ctrl+C to stop without changes.";
const SAVED = "Saved .env.";
const READY = "Ready. Run: pnpm agent";
const PAID_MODES =
  'Paid modes are optional: see "Pay per call" and "Prepaid credits" in README.md.';
const DECLINED =
  ".env was not changed, and nothing was checked. To start again, run: pnpm configure";
const STOPPED = "Stopped. Nothing was changed.";
const NO_TERMINAL =
  "pnpm configure needs an interactive terminal. Copy .env.example to .env and fill it in instead.";
const NOT_REGULAR = ".env is not a regular text file. Nothing was changed.";
const LEFTOVER =
  ".env was not changed: .env.new is left from another run and may hold a key. Delete it, then run: pnpm configure";
const CHECK_FAILED =
  ".env is saved, but a check failed. Fix it, or wait a minute if the service is busy, and run pnpm configure again: Enter keeps every value.";
const UNENCRYPTED = "Warning: with http:// your key and your questions travel unencrypted.";
const QUOTA_INVITATION =
  'The free daily quota is spent. To go on now with pnpm agent, pay per call (see "Pay per call" in README.md), or buy prepaid credits at https://api.criptonlabs.com/credits and set CRIPTON_TIER=pro and CRIPTON_CREDITS_TOKEN in .env. Or wait until 00:00 UTC.';
const BYTE_ORDER_MARK = String.fromCodePoint(0xfeff);

const EXAMPLE = readFileSync(new URL("../.env.example", import.meta.url), "utf8");

const FEE = {
  fee: { economy_drops: "10", standard_drops: "10", priority_drops: "12" },
  congestion: { score: 4, band: "low", load_factor_assumed: false, load_factor_multiplier: "3" },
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

interface Asked {
  readonly question: string;
  readonly hidden: boolean;
}

interface Written {
  readonly text: string;
  readonly mode: number;
}

// An in-memory `.env`, `.env.example` and the calls made on them.
interface FakeFiles extends EnvFiles {
  env: { text: string } | undefined | "invalid";
  mode: number;
  readonly saves: Written[];
  readonly calls: string[];
}

const NOT_TEXT = Symbol("a .env that is not a regular text file");

function fakeFiles(
  env: string | undefined | typeof NOT_TEXT,
  example: string | null = EXAMPLE,
  save: () => Promise<"saved" | "leftover"> = async () => "saved",
): FakeFiles {
  const files: FakeFiles = {
    env: typeof env === "string" ? { text: env } : env === NOT_TEXT ? "invalid" : env,
    mode: 0o644,
    saves: [],
    calls: [],
    readEnv: async () => files.env,
    readExample: async () => example ?? undefined,
    saveEnv: async (text) => {
      files.calls.push("saveEnv");
      const result = await save();
      if (result === "saved") {
        files.env = { text };
        files.mode = 0o600;
        files.saves.push({ text, mode: files.mode });
      }
      return result;
    },
    protectEnv: async () => {
      files.calls.push("protectEnv");
      files.mode = 0o600;
    },
  };
  return files;
}

// Answers in order, whatever the question; undefined is Ctrl+C or the end of the input.
function scripted(answers: readonly (string | undefined)[]): {
  prompts: Prompts;
  asked: Asked[];
  left: readonly (string | undefined)[];
} {
  const pending = [...answers];
  const asked: Asked[] = [];
  const next = (question: string, hidden: boolean): Promise<string | undefined> => {
    asked.push({ question, hidden });
    return Promise.resolve(pending.shift());
  };
  return {
    prompts: {
      ask: (question) => next(question, false),
      askHidden: (question) => next(question, true),
    },
    asked,
    // The answers that no question took.
    left: pending,
  };
}

type Answer = (request: Request) => Response | Promise<Response>;

function completion(message: object, finishReason: string): Response {
  return Response.json({
    id: "chatcmpl-test",
    object: "chat.completion",
    created: 1765100000,
    model: "test-model",
    choices: [
      { index: 0, message: { role: "assistant", ...message }, finish_reason: finishReason },
    ],
    usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
  });
}

// A model that calls the `ping` tool.
function callsPing(): Response {
  const call = { id: "call_1", type: "function", function: { name: "ping", arguments: "{}" } };
  return completion({ content: null, tool_calls: [call] }, "tool_calls");
}

function answersWithText(): Response {
  return completion({ content: "Hello, I am a model." }, "stop");
}

function apiOk(): Response {
  return Response.json(FEE);
}

function dailyQuota(): Response {
  const info = {
    bundle_version: "test-table",
    topup_url: "https://example.test/buy/{id}",
    assets: { USD: [{ asset: "TESTASSET", network: "xrpl:0" }] },
    bundles: [{ id: "test-small", amount: "2.50", credited_units: "2.50", approx_calls: 40 }],
    client_setup: { guide: "https://example.test/guide" },
  };
  return Response.json(
    {
      type: "https://api.criptonlabs.com/errors/rate-limited.md",
      title: "Too Many Requests",
      status: 429,
      detail: "Daily free quota exhausted for this IP. Retry after the indicated delay.",
      retry_after_seconds: 3600,
      instance: "/v1/xrpl/fee",
      extensions: {
        "com.criptonlabs/prepaid-credits": { info, schema: { type: "object" } },
      },
    },
    {
      status: 429,
      headers: { "content-type": "application/problem+json", "retry-after": "3600" },
    },
  );
}

const realFetch = globalThis.fetch;
let savedEnv: NodeJS.ProcessEnv;
let requests: Request[];
let apiAnswer: Answer;
let llmAnswer: Answer;

// The API route and any chat route are answered; any other URL throws, so nothing reaches a network.
function installFetch(): void {
  globalThis.fetch = async (
    input: string | URL | Request,
    init?: RequestInit,
  ): Promise<Response> => {
    const request = new Request(input, init);
    requests.push(request.clone());
    if (request.url === API_FEE) return apiAnswer(request);
    if (request.url.endsWith("/chat/completions")) return llmAnswer(request);
    throw new Error(`Unexpected request to ${request.url}`);
  };
}

interface Outcome {
  readonly code: number;
  readonly out: string;
  readonly err: string;
  readonly asked: Asked[];
  /** The scripted answers that no question took. */
  readonly left: readonly (string | undefined)[];
  readonly files: FakeFiles;
}

interface Setup {
  readonly answers: readonly (string | undefined)[];
  readonly files?: FakeFiles;
  readonly shell?: Readonly<Record<string, string | undefined>>;
  readonly interactive?: boolean;
}

async function configure({
  answers,
  files = fakeFiles(undefined),
  shell = {},
  interactive = true,
}: Setup): Promise<Outcome> {
  const { prompts, asked, left } = scripted(answers);
  const out: string[] = [];
  const err: string[] = [];
  const code = await runConfigure({
    interactive,
    prompts,
    files,
    shell,
    io: { out: (text) => void out.push(text), err: (text) => void err.push(text) },
  });
  return { code, out: out.join("\n"), err: err.join("\n"), asked, left: [...left], files };
}

function chatRequests(): Request[] {
  return requests.filter(({ url }) => url.endsWith("/chat/completions"));
}

function apiRequests(): Request[] {
  return requests.filter(({ url }) => url.startsWith("https://api.criptonlabs.com/"));
}

function savedText(outcome: Outcome): string {
  return outcome.files.saves.at(-1)?.text ?? "";
}

function lines(text: string): string[] {
  return text.split("\n");
}

// Nothing typed or stored as a key is shown: not on `out`, on `err` or in a question.
function expectNoKey(outcome: Outcome, keys: readonly string[]): void {
  const shown = [outcome.out, outcome.err, ...outcome.asked.map(({ question }) => question)];
  for (const key of keys) {
    for (const text of shown) expect(text).not.toContain(key);
  }
}

// Every scripted answer was taken by a question: an unused one would pass on its first run.
function expectNoneLeft(...outcomes: readonly Outcome[]): void {
  for (const outcome of outcomes) expect(outcome.left).toEqual([]);
}

function questionsOf(outcome: Outcome): string[] {
  return outcome.asked.map(({ question }) => question);
}

// What a developer sees of a line: a question, `out` or `err`.
function everythingShown(outcome: Outcome): string {
  return [outcome.out, outcome.err, ...questionsOf(outcome)].join("\n");
}

const WITH_KEY = `${EXAMPLE.replace(new RegExp(`^${LLM_KEY_NAME}=.*$`, "m"), `${LLM_KEY_NAME}=${FAKE_KEY}`)}`;

function envWith(values: Readonly<Record<string, string>>): string {
  let text = EXAMPLE;
  for (const [name, value] of Object.entries(values)) {
    text = text.replace(new RegExp(`^${name}=.*$`, "m"), `${name}=${value}`);
  }
  return text;
}

/** The text with the line of `name` set, or appended as the last line when it has none. */
function withLine(text: string, name: string, value: string): string {
  const line = new RegExp(`^${name}=.*$`, "m");
  if (line.test(text)) return text.replace(line, `${name}=${value}`);
  return `${text.endsWith("\n") ? text : `${text}\n`}${name}=${value}\n`;
}

/** The text with no line of `name`. */
function withoutLine(text: string, name: string): string {
  return text.replace(new RegExp(`^${name}=.*\\n`, "m"), "");
}

/** The agent's own line that refuses this LLM base URL at start. */
function refusalOf(env: Readonly<Record<string, string>>): string {
  const line = llmBaseUrlMessage(env);
  if (line === undefined) throw new Error("The agent accepts this LLM base URL.");
  return line;
}

// A refused base URL: the agent's line, then the input ends at the same question; nothing is saved or sent.
function expectRefusedBaseUrl(outcome: Outcome, url: string, line: string): void {
  expect(lines(outcome.err)).toEqual([line, STOPPED]);
  expect(outcome.asked).toHaveLength(3);
  expect(outcome.files.saves).toEqual([]);
  expect(outcome.files.calls).toEqual([]);
  expect(chatRequests()).toEqual([]);
  expect(apiRequests()).toEqual([]);
  expect(requests).toEqual([]);
  expect(outcome.out).not.toContain(READY);
  expect(everythingShown(outcome)).not.toContain(url);
  expect(outcome.code).toBe(1);
}

beforeEach(() => {
  savedEnv = { ...process.env };
  for (const name of Object.keys(process.env)) {
    if (/^(CRIPTON|LLM|AGENT)_/.test(name)) delete process.env[name];
  }
  requests = [];
  apiAnswer = apiOk;
  llmAnswer = callsPing;
  installFetch();
});

afterEach(() => {
  process.env = savedEnv;
  globalThis.fetch = realFetch;
});

describe("Guided set-up", () => {
  it("Set-up with OpenRouter", async () => {
    const outcome = await configure({ answers: ["", FAKE_KEY, "", "", ""] });

    expectNoneLeft(outcome);
    expect(savedText(outcome)).toBe(WITH_KEY);
    expect(outcome.code).toBe(0);
    expect(lines(outcome.out).at(-1)).toBe(READY);
    expect(outcome.out).toContain(INTRO);
    expect(outcome.out).toContain(SAVED);
    expect(outcome.out).toContain(PAID_MODES);
    expect(outcome.out).toContain("Get a free key at https://openrouter.ai/settings/keys");
    expect(outcome.out).toContain("API: ok");
    expect(outcome.out).toContain("LLM: ok");
    expect(outcome.asked.map(({ hidden }) => hidden)).toEqual([false, true, false, false, false]);
    expect(questionsOf(outcome)[0]).toMatch(/Choose 1, 2 or 3 \[1\]: $/);
    expect(questionsOf(outcome)[1]).toBe("LLM_API_KEY (not shown while you type): ");
    expect(questionsOf(outcome)[2]).toBe(`LLM_MODEL [${DEFAULT_MODEL}]: `);
    expect(questionsOf(outcome)[3]).toBe(profileQuestion(1));
    expect(questionsOf(outcome)[4]).toBe(languageQuestion(1));
    expect(outcome.asked).toHaveLength(5);
    expect(EXAMPLE).toMatch(/^AGENT_PROFILE=$/m);
    expect(EXAMPLE).toMatch(/^AGENT_LANGUAGE=$/m);
    expect(everythingShown(outcome)).toContain("1) OpenRouter (free key)");
    expectNoKey(outcome, [FAKE_KEY]);
    const chats = chatRequests();
    expect(chats.map(({ url }) => url)).toEqual([OPENROUTER_CHAT]);
    expect(chats[0]?.headers.get("authorization")).toBe(`Bearer ${FAKE_KEY}`);
  });

  it("Set-up with a local model server", async () => {
    const outcome = await configure({ answers: ["2", "", "", ""] });

    expectNoneLeft(outcome);
    expect(outcome.asked).toHaveLength(4);
    expect(outcome.code).toBe(0);
    expect(outcome.asked.every(({ hidden }) => !hidden)).toBe(true);
    expect(outcome.out).toContain(
      "Pull the model before you use it, for example: ollama pull gemma4",
    );
    expect(questionsOf(outcome)[1]).toBe("LLM_MODEL [gemma4]: ");
    expect(savedText(outcome)).toBe(
      envWith({ LLM_BASE_URL: "http://localhost:11434/v1", LLM_MODEL: "gemma4" }),
    );
    expect(chatRequests().map(({ url }) => url)).toEqual([LOCAL_CHAT]);
    expect(chatRequests()[0]?.headers.has("authorization")).toBe(false);
  });

  it("Set-up with another endpoint", async () => {
    const outcome = await configure({ answers: ["3", REMOTE_BASE, FAKE_KEY, "my/model", "", ""] });

    expectNoneLeft(outcome);
    expect(outcome.asked).toHaveLength(6);
    expect(outcome.code).toBe(0);
    expect(questionsOf(outcome)[1]).toBe("LLM_BASE_URL: ");
    expect(questionsOf(outcome)[3]).toBe("LLM_MODEL: ");
    expect(savedText(outcome)).toBe(
      envWith({ LLM_BASE_URL: REMOTE_BASE, LLM_API_KEY: FAKE_KEY, LLM_MODEL: "my/model" }),
    );
    expect(chatRequests().map(({ url }) => url)).toEqual([REMOTE_CHAT]);
    expectNoKey(outcome, [FAKE_KEY]);
  });

  it("Base URL with a password is kept and never shown", async () => {
    const password = "made-up-password";
    const baseURL = `https://user:${password}@llm.example.com/v1`;
    const text = envWith({ LLM_BASE_URL: baseURL, LLM_API_KEY: FAKE_KEY, LLM_MODEL: "my/model" });
    const outcome = await configure({ answers: ["3", "", "", "", "", ""], files: fakeFiles(text) });

    expectNoneLeft(outcome);
    expect(outcome.asked).toHaveLength(6);
    expect(questionsOf(outcome)[0]).toMatch(/Choose 1, 2 or 3 \[3\]: $/);
    expect(questionsOf(outcome)[1]).toBe("LLM_BASE_URL [keep the current one]: ");
    expect(outcome.files.saves).toEqual([]);
    expect(outcome.files.env).toEqual({ text });
    expect(outcome.out).toContain(".env already has these values.");
    for (const hidden of [baseURL, password, `user:${password}`]) {
      expect(everythingShown(outcome)).not.toContain(hidden);
    }
    expectNoKey(outcome, [FAKE_KEY]);
  });

  it("Endpoint without encryption", async () => {
    const plain = "http://llm.example.com/v1";
    const remote = await configure({
      answers: ["3", plain, REMOTE_BASE, FAKE_KEY, "my/model", "", ""],
    });
    const loopback = await configure({
      answers: ["3", "http://127.0.0.1:8080/v1", FAKE_KEY, "my/model", "", ""],
    });

    expectNoneLeft(remote, loopback);
    expect(remote.asked).toHaveLength(7);
    expect(loopback.asked).toHaveLength(6);
    expect(lines(remote.err)).toEqual([refusalOf({ LLM_BASE_URL: plain })]);
    expect(questionsOf(remote).slice(1, 3)).toEqual(["LLM_BASE_URL: ", "LLM_BASE_URL: "]);
    expect(savedText(remote)).toContain(`LLM_BASE_URL=${REMOTE_BASE}`);
    expect(savedText(remote)).not.toContain(plain);
    expect(requests.map(({ url }) => url).filter((url) => url.startsWith(plain))).toEqual([]);
    expect(loopback.err).toBe("");
    expect(savedText(loopback)).toContain("LLM_BASE_URL=http://127.0.0.1:8080/v1");
    for (const outcome of [remote, loopback]) {
      expect(outcome.code).toBe(0);
      expect(everythingShown(outcome)).not.toContain(UNENCRYPTED);
      expect(everythingShown(outcome)).not.toMatch(/unencrypted/i);
      expectNoKey(outcome, [FAKE_KEY]);
    }
  });

  it.each([
    { name: "the Criptonlabs API host", url: "https://api.criptonlabs.com/v1", shell: {} },
    {
      name: "the host of CRIPTON_API_URL in the shell",
      url: "https://api.example.test/v1",
      shell: { CRIPTON_API_URL: "https://api.example.test" },
    },
  ])("Set-up refuses the API host as the LLM URL: $name", async ({ url, shell }) => {
    const outcome = await configure({ answers: ["3", url], shell });

    expectRefusedBaseUrl(outcome, url, refusalOf({ LLM_BASE_URL: url, ...shell }));
    expect(questionsOf(outcome).slice(1)).toEqual(["LLM_BASE_URL: ", "LLM_BASE_URL: "]);
  });

  it("Set-up refuses the API host as the LLM URL: the host of CRIPTON_API_URL in .env", async () => {
    const url = "https://api.example.test/v1";
    const text = `${EXAMPLE}CRIPTON_API_URL=https://api.example.test\n`;
    const outcome = await configure({ answers: ["3", url], files: fakeFiles(text) });

    expectRefusedBaseUrl(
      outcome,
      url,
      refusalOf({ LLM_BASE_URL: url, CRIPTON_API_URL: "https://api.example.test" }),
    );
    expect(questionsOf(outcome).slice(1)).toEqual(["LLM_BASE_URL: ", "LLM_BASE_URL: "]);
    expect(outcome.files.env).toEqual({ text });
  });

  it("Set-up takes CRIPTON_API_URL from the shell over the one in .env for the LLM URL check", async () => {
    const shell = { CRIPTON_API_URL: "https://api.example.test" };
    const text = `${EXAMPLE}CRIPTON_API_URL=https://other.example.test\n`;
    const shellHost = "https://api.example.test/v1";
    const envHost = "https://other.example.test/v1";
    const refused = await configure({ answers: ["3", shellHost], files: fakeFiles(text), shell });

    expectRefusedBaseUrl(refused, shellHost, refusalOf({ LLM_BASE_URL: shellHost, ...shell }));
    expect(questionsOf(refused).slice(1)).toEqual(["LLM_BASE_URL: ", "LLM_BASE_URL: "]);

    requests = [];
    const accepted = await configure({
      answers: ["3", envHost, FAKE_KEY, "my/model", "", ""],
      files: fakeFiles(text),
      shell,
    });

    expectNoneLeft(accepted);
    expect(accepted.asked).toHaveLength(6);
    expect(accepted.err).toBe("");
    expect(accepted.code).toBe(0);
    expect(questionsOf(accepted).slice(1, 2)).toEqual(["LLM_BASE_URL: "]);
  });

  it("Set-up refuses a remote plain http LLM URL: typed", async () => {
    const url = "http://llm.example.com/v1";
    const outcome = await configure({ answers: ["3", url] });

    expectRefusedBaseUrl(outcome, url, refusalOf({ LLM_BASE_URL: url }));
    expect(questionsOf(outcome).slice(1)).toEqual(["LLM_BASE_URL: ", "LLM_BASE_URL: "]);
  });

  it("Set-up refuses a remote plain http LLM URL: kept from .env with Enter", async () => {
    const url = "http://llm.example.com/v1";
    const text = envWith({ LLM_BASE_URL: url, LLM_API_KEY: FAKE_KEY, LLM_MODEL: "my/model" });
    const outcome = await configure({ answers: ["", ""], files: fakeFiles(text) });
    const keep = "LLM_BASE_URL [keep the current one]: ";

    expectRefusedBaseUrl(outcome, url, refusalOf({ LLM_BASE_URL: url }));
    expect(questionsOf(outcome)[0]).toMatch(/Choose 1, 2 or 3 \[3\]: $/);
    expect(questionsOf(outcome).slice(1)).toEqual([keep, keep]);
    expect(outcome.files.env).toEqual({ text });
    expectNoKey(outcome, [FAKE_KEY]);
  });

  it("Answers that are not valid are asked again", async () => {
    const badKey = `${FAKE_KEY} 2`;
    const outcome = await configure({
      answers: ["9", "3", "ftp://x", REMOTE_BASE, "", badKey, FAKE_KEY, "", "my/model", "", ""],
    });
    const questions = questionsOf(outcome);
    const shown = everythingShown(outcome);

    expect(outcome.code).toBe(0);
    expectNoneLeft(outcome);
    expect(questions).toHaveLength(11);
    expect(questions[0]).toBe(questions[1]);
    expect(questions[2]).toBe(questions[3]);
    expect(questions[4]).toBe(questions[5]);
    expect(questions[5]).toBe(questions[6]);
    expect(questions[7]).toBe(questions[8]);
    expect(shown).toContain("Type 1, 2 or 3.");
    expect(shown).toContain("Type a URL that starts with http:// or https://.");
    expect(shown).toContain(missingKeyMessage({ LLM_BASE_URL: REMOTE_BASE }));
    expect(shown).toContain(invalidKeyMessage({ LLM_API_KEY: badKey }));
    expect(shown).toContain("Type the id of a model.");
    expect(savedText(outcome)).toContain(`LLM_API_KEY=${FAKE_KEY}`);
    expectNoKey(outcome, [FAKE_KEY, badKey]);
  });

  it("Set-up without a terminal", async () => {
    const outcome = await configure({ answers: ["", FAKE_KEY, "", ""], interactive: false });

    expect(outcome.code).not.toBe(0);
    expect(outcome.err).toContain(NO_TERMINAL);
    expect(outcome.asked).toEqual([]);
    expect(outcome.files.saves).toEqual([]);
    expect(outcome.files.calls).toEqual([]);
    expect(requests).toEqual([]);
  });

  it("Set-up without the example file", async () => {
    const outcome = await configure({
      answers: ["", FAKE_KEY, "", "", ""],
      files: fakeFiles(undefined, null),
    });

    expectNoneLeft(outcome);
    expect(outcome.code).toBe(0);
    expect(savedText(outcome).split("\n").filter(Boolean).toSorted()).toEqual([
      "AGENT_LANGUAGE=",
      "AGENT_PROFILE=",
      `LLM_API_KEY=${FAKE_KEY}`,
      "LLM_BASE_URL=",
      "LLM_MODEL=",
    ]);
  });
});

describe("Profile question", () => {
  /** The index of each menu line in what `out` shows, in menu order. */
  function menuLines(outcome: Outcome): number[] {
    const shown = lines(outcome.out);
    return PROFILE_MENU.map((line) => shown.indexOf(line));
  }

  it("Set-up asks for the profile: market from the menu", async () => {
    const outcome = await configure({ answers: ["", FAKE_KEY, "", "3", ""] });
    const at = menuLines(outcome);

    expectNoneLeft(outcome);
    expect(outcome.code).toBe(0);
    expect(PROFILE_MENU).toHaveLength(7);
    expect(at.every((index) => index >= 0)).toBe(true);
    expect(at).toEqual(at.toSorted((a, b) => a - b));
    expect(questionsOf(outcome)[3]).toBe(profileQuestion(1));
    expect(questionsOf(outcome)[4]).toBe(languageQuestion(1));
    expect(outcome.asked[3]?.hidden).toBe(false);
    expect(savedText(outcome)).toMatch(/^AGENT_PROFILE=market$/m);
    expect(parseEnv(savedText(outcome))["AGENT_PROFILE"]).toBe("market");
    expectNoKey(outcome, [FAKE_KEY]);
  });

  it("Set-up asks for the profile: Enter with no AGENT_PROFILE in .env", async () => {
    const outcome = await configure({ answers: ["", FAKE_KEY, "", "", ""] });

    expectNoneLeft(outcome);
    expect(outcome.code).toBe(0);
    expect(menuLines(outcome).every((index) => index >= 0)).toBe(true);
    expect(savedText(outcome)).toMatch(/^AGENT_PROFILE=$/m);
    expect(parseEnv(savedText(outcome))["AGENT_PROFILE"]).toBe("");
  });

  it("Set-up asks for the profile: Enter keeps the current one", async () => {
    const before = envWith({ LLM_API_KEY: FAKE_KEY, AGENT_PROFILE: "operations" });
    const outcome = await configure({ answers: ["", "", "", "", ""], files: fakeFiles(before) });

    expectNoneLeft(outcome);
    expect(questionsOf(outcome)[3]).toBe(profileQuestion(6));
    expect(outcome.files.saves).toEqual([]);
    expect(outcome.files.env).toEqual({ text: before });
    expect(outcome.code).toBe(0);
  });

  it("Set-up asks for the profile: a profile in .env that is not one is no current choice", async () => {
    const before = envWith({ LLM_API_KEY: FAKE_KEY, AGENT_PROFILE: "trading" });
    const outcome = await configure({
      answers: ["", "", "", "", "", "y"],
      files: fakeFiles(before),
    });
    const questions = questionsOf(outcome);

    expectNoneLeft(outcome);
    expect(before).toMatch(/^AGENT_PROFILE=trading$/m);
    expect(questions[3]).toBe(profileQuestion(1));
    expect(questions[4]).toBe(languageQuestion(1));
    expect(questions[5]).toBe("Change AGENT_PROFILE in .env? [y/N]: ");
    expect(savedText(outcome)).toBe(envWith({ LLM_API_KEY: FAKE_KEY }));
    expect(outcome.code).toBe(0);
  });

  it("Set-up asks for the profile: only a listed number is taken", async () => {
    const outcome = await configure({ answers: ["", FAKE_KEY, "", "8", "market", "7", ""] });
    const questions = questionsOf(outcome);

    expectNoneLeft(outcome);
    expect(questions.slice(3, 6)).toEqual(Array.from({ length: 3 }, () => profileQuestion(1)));
    expect(questions[6]).toBe(languageQuestion(1));
    expect(questions).toHaveLength(7);
    expect(outcome.err).toContain("Type a number from 1 to 7.");
    expect(parseEnv(savedText(outcome))["AGENT_PROFILE"]).toBe("verification");
  });
});

describe("Language question", () => {
  const KEPT = envWith({ LLM_API_KEY: FAKE_KEY });
  /** A `.env` with no `AGENT_LANGUAGE` line, as one written before the question existed. */
  const NO_LANGUAGE = withoutLine(KEPT, "AGENT_LANGUAGE");
  const CHANGE_LANGUAGE = "Change AGENT_LANGUAGE in .env? [y/N]: ";

  it.each([
    { name: "Español", answer: "3", stored: "es" },
    { name: "English", answer: "2", stored: "en" },
    { name: "Enter", answer: "", stored: "" },
  ])("Set-up asks for the language: $name from the menu", async ({ answer, stored }) => {
    const outcome = await configure({ answers: ["", FAKE_KEY, "", "", answer] });
    const shown = lines(outcome.out);
    const at = LANGUAGE_MENU.map((line) => shown.indexOf(line));

    expectNoneLeft(outcome);
    expect(outcome.code).toBe(0);
    expect(LANGUAGE_MENU).toHaveLength(3);
    expect(at.every((index) => index >= 0)).toBe(true);
    expect(at).toEqual(at.toSorted((a, b) => a - b));
    expect(questionsOf(outcome)[4]).toBe("Choose a language, 1 to 3 [1]: ");
    expect(questionsOf(outcome)[4]).toBe(languageQuestion(1));
    expect(outcome.asked[4]?.hidden).toBe(false);
    expect(savedText(outcome)).toMatch(new RegExp(`^AGENT_LANGUAGE=${stored}$`, "m"));
    expect(parseEnv(savedText(outcome))["AGENT_LANGUAGE"]).toBe(stored);
    expectNoKey(outcome, [FAKE_KEY]);
  });

  it("Set-up asks for the language: Enter with no line in .env leaves the file as it was", async () => {
    const files = fakeFiles(NO_LANGUAGE);
    const outcome = await configure({ answers: ["", "", "", "", ""], files });

    expectNoneLeft(outcome);
    expect(NO_LANGUAGE).not.toMatch(/^AGENT_LANGUAGE=/m);
    expect(questionsOf(outcome)[4]).toBe(languageQuestion(1));
    expect(outcome.files.saves).toEqual([]);
    expect(outcome.files.env).toEqual({ text: NO_LANGUAGE });
    expect(outcome.code).toBe(0);
  });

  it("Set-up asks for the language: English appends the line as the last one, with no question", async () => {
    const outcome = await configure({
      answers: ["", "", "", "", "2"],
      files: fakeFiles(NO_LANGUAGE),
    });
    const written = lines(savedText(outcome)).filter((line) => line !== "");

    expectNoneLeft(outcome);
    expect(written.at(-1)).toBe("AGENT_LANGUAGE=en");
    expect(savedText(outcome).startsWith(NO_LANGUAGE.trimEnd())).toBe(true);
    expect(written.filter((line) => line.startsWith("AGENT_LANGUAGE"))).toHaveLength(1);
    expect(questionsOf(outcome).some((question) => question.startsWith("Change "))).toBe(false);
    expect(outcome.code).toBe(0);
  });

  it("Set-up asks for the language: the profile line is appended before the language line", async () => {
    const before = withoutLine(NO_LANGUAGE, "AGENT_PROFILE");
    const outcome = await configure({
      answers: ["", "", "", "3", "2"],
      files: fakeFiles(before),
    });
    const written = lines(savedText(outcome)).filter((line) => line !== "");

    expectNoneLeft(outcome);
    expect(before).not.toMatch(/^AGENT_PROFILE=/m);
    expect(written.slice(-2)).toEqual(["AGENT_PROFILE=market", "AGENT_LANGUAGE=en"]);
    expect(outcome.code).toBe(0);
  });

  it("Set-up asks for the language: AGENT_LANGUAGE=es shows [3] and Enter writes nothing", async () => {
    const before = withLine(KEPT, "AGENT_LANGUAGE", "es");
    const outcome = await configure({ answers: ["", "", "", "", ""], files: fakeFiles(before) });

    expectNoneLeft(outcome);
    expect(questionsOf(outcome)[4]).toBe(languageQuestion(3));
    expect(outcome.files.saves).toEqual([]);
    expect(outcome.files.env).toEqual({ text: before });
    expect(outcome.code).toBe(0);
  });

  it("Set-up asks for the language: AGENT_LANGUAGE=en shows [2] and Enter writes nothing", async () => {
    const before = withLine(KEPT, "AGENT_LANGUAGE", "en");
    const outcome = await configure({ answers: ["", "", "", "", ""], files: fakeFiles(before) });

    expectNoneLeft(outcome);
    expect(questionsOf(outcome)[4]).toBe(languageQuestion(2));
    expect(outcome.files.saves).toEqual([]);
    expect(outcome.code).toBe(0);
  });

  it("Set-up asks for the language: AGENT_LANGUAGE=EN is no current choice, so a change is asked", async () => {
    const before = withLine(KEPT, "AGENT_LANGUAGE", "EN");
    const outcome = await configure({
      answers: ["", "", "", "", "", "y"],
      files: fakeFiles(before),
    });
    const questions = questionsOf(outcome);

    expectNoneLeft(outcome);
    expect(questions[4]).toBe(languageQuestion(1));
    expect(questions[5]).toBe(CHANGE_LANGUAGE);
    expect(savedText(outcome)).toBe(withLine(KEPT, "AGENT_LANGUAGE", ""));
    expect(outcome.code).toBe(0);
  });

  it("Set-up asks for the language: a shell AGENT_LANGUAGE does not seed the default", async () => {
    const outcome = await configure({
      answers: ["", FAKE_KEY, "", "", ""],
      shell: { AGENT_LANGUAGE: "es" },
    });

    expectNoneLeft(outcome);
    expect(questionsOf(outcome)[4]).toBe(languageQuestion(1));
    expect(savedText(outcome)).toMatch(/^AGENT_LANGUAGE=$/m);
    expect(parseEnv(savedText(outcome))["AGENT_LANGUAGE"]).toBe("");
    expect(outcome.code).toBe(0);
  });

  it("Set-up asks for the language: only a listed number is taken", async () => {
    const outcome = await configure({ answers: ["", FAKE_KEY, "", "", "4", "es", "0", "3"] });
    const questions = questionsOf(outcome);

    expectNoneLeft(outcome);
    expect(questions.slice(4)).toEqual(Array.from({ length: 4 }, () => languageQuestion(1)));
    expect(lines(outcome.err).filter((line) => line === "Type a number from 1 to 3.")).toHaveLength(
      3,
    );
    expect(parseEnv(savedText(outcome))["AGENT_LANGUAGE"]).toBe("es");
  });

  it("Language change needs a yes: English over es, declined with the default answer", async () => {
    const before = withLine(KEPT, "AGENT_LANGUAGE", "es");
    const files = fakeFiles(before);
    const outcome = await configure({ answers: ["", "", "", "", "2", ""], files });

    expectNoneLeft(outcome);
    expect(questionsOf(outcome).at(-1)).toBe(CHANGE_LANGUAGE);
    expect(files.saves).toEqual([]);
    expect(files.env).toEqual({ text: before });
    expect(outcome.err).toContain(DECLINED);
    expect(outcome.code).not.toBe(0);
  });

  it("Language change needs a yes: English over es, accepted with y", async () => {
    const before = withLine(KEPT, "AGENT_LANGUAGE", "es");
    const outcome = await configure({
      answers: ["", "", "", "", "2", "y"],
      files: fakeFiles(before),
    });

    expectNoneLeft(outcome);
    expect(questionsOf(outcome).at(-1)).toBe(CHANGE_LANGUAGE);
    expect(savedText(outcome)).toBe(withLine(before, "AGENT_LANGUAGE", "en"));
    expect(outcome.code).toBe(0);
  });

  it("Language change needs a yes: emptying es names it, with no note that it will be emptied", async () => {
    const before = withLine(KEPT, "AGENT_LANGUAGE", "es");
    const declined = await configure({
      answers: ["", "", "", "", "1", ""],
      files: fakeFiles(before),
    });
    const accepted = await configure({
      answers: ["", "", "", "", "1", "y"],
      files: fakeFiles(before),
    });

    expectNoneLeft(declined, accepted);
    expect(questionsOf(declined).at(-1)).toBe(CHANGE_LANGUAGE);
    expect(questionsOf(accepted).at(-1)).toBe(CHANGE_LANGUAGE);
    expect(questionsOf(accepted).join("\n")).not.toContain("emptied");
    expect(declined.files.saves).toEqual([]);
    expect(declined.files.env).toEqual({ text: before });
    expect(savedText(accepted)).toBe(withLine(before, "AGENT_LANGUAGE", ""));
  });

  it("Language change needs a yes: a changed profile and language are named in that order", async () => {
    const before = withLine(withLine(KEPT, "AGENT_PROFILE", "operations"), "AGENT_LANGUAGE", "es");
    const outcome = await configure({
      answers: ["", "", "", "1", "1", "y"],
      files: fakeFiles(before),
    });

    expectNoneLeft(outcome);
    expect(questionsOf(outcome).at(-1)).toBe(
      "Change AGENT_PROFILE, AGENT_LANGUAGE in .env? [y/N]: ",
    );
    expect(savedText(outcome)).toBe(
      withLine(withLine(before, "AGENT_PROFILE", ""), "AGENT_LANGUAGE", ""),
    );
  });
});

describe("Set-up keeps what is in .env", () => {
  it("Existing lines are kept", async () => {
    const before = [
      `${BYTE_ORDER_MARK}# My settings\r\n`,
      "LLM_BASE_URL=\r\n",
      `LLM_API_KEY=${FAKE_KEY}\n`,
      "LLM_MODEL=old/model\r\n",
      "# CRIPTON_TIER=pro\n",
      "OTHER_SETTING=1\r\n",
      "LAST_SETTING=kept",
    ].join("");
    const files = fakeFiles(before);
    const outcome = await configure({ answers: ["", "", "new/model", "", "", "y"], files });
    const questions = questionsOf(outcome);

    expectNoneLeft(outcome);
    expect(savedText(outcome)).toBe(before.replace("LLM_MODEL=old/model", "LLM_MODEL=new/model"));
    expect(files.mode).toBe(0o600);
    expect(outcome.code).toBe(0);
    expect(questions[1]).toBe("LLM_API_KEY (not shown while you type) [keep the current one]: ");
    expect(questions[2]).toBe("LLM_MODEL [old/model]: ");
    expect(questions[3]).toBe(profileQuestion(1));
    expect(questions[4]).toBe(languageQuestion(1));
    expect(questions[5]).toBe("Change LLM_MODEL in .env? [y/N]: ");
    expectNoKey(outcome, [FAKE_KEY]);
  });

  it("Empty values are filled in", async () => {
    const files = fakeFiles(EXAMPLE);
    const outcome = await configure({ answers: ["", FAKE_KEY, "", "", ""], files });

    expectNoneLeft(outcome);
    expect(savedText(outcome)).toBe(WITH_KEY);
    expect(files.mode).toBe(0o600);
    expect(questionsOf(outcome).some((question) => question.startsWith("Change "))).toBe(false);
    expectNoKey(outcome, [FAKE_KEY]);
  });

  it("Change declined", async () => {
    const before = envWith({ LLM_API_KEY: FAKE_KEY, LLM_MODEL: "old/model" });
    const files = fakeFiles(before);
    const outcome = await configure({ answers: ["", "", "new/model", "", "", ""], files });

    expectNoneLeft(outcome);
    expect(files.saves).toEqual([]);
    expect(files.env).toEqual({ text: before });
    expect(outcome.err).toContain(DECLINED);
    expect(outcome.code).not.toBe(0);
    expect(requests).toEqual([]);
    expectNoKey(outcome, [FAKE_KEY]);
  });

  it("Key is not carried to another endpoint", async () => {
    const files = fakeFiles(envWith({ LLM_API_KEY: FAKE_KEY }));
    const outcome = await configure({
      answers: ["3", REMOTE_BASE, "", OTHER_KEY, "my/model", "", "", "y"],
      files,
    });
    const questions = questionsOf(outcome);

    expectNoneLeft(outcome);
    expect(questions).toHaveLength(8);
    expect(questions[2]).toBe("LLM_API_KEY (not shown while you type): ");
    expect(questions[3]).toBe(questions[2]);
    expect(questions.at(-1)).toBe("Change LLM_API_KEY in .env? [y/N]: ");
    expect(savedText(outcome)).toContain(`LLM_API_KEY=${OTHER_KEY}`);
    expect(savedText(outcome)).not.toContain(FAKE_KEY);
    expectNoKey(outcome, [FAKE_KEY, OTHER_KEY]);
  });

  it("Key that will be emptied", async () => {
    const files = fakeFiles(envWith({ LLM_API_KEY: FAKE_KEY }));
    const outcome = await configure({ answers: ["2", "", "", "", "y"], files });
    const questions = questionsOf(outcome);

    expectNoneLeft(outcome);
    expect(questions).toHaveLength(5);
    expect(outcome.asked.some(({ hidden }) => hidden)).toBe(false);
    expect(questions.at(-1)).toBe("Change LLM_API_KEY (will be emptied) in .env? [y/N]: ");
    expect(savedText(outcome)).toBe(
      envWith({ LLM_BASE_URL: "http://localhost:11434/v1", LLM_MODEL: "gemma4" }),
    );
    expectNoKey(outcome, [FAKE_KEY]);
  });

  it("Value that cannot be stored", async () => {
    const unstorable = "made#up'\"`key";
    const outcome = await configure({ answers: ["", unstorable, "", "", ""] });

    expectNoneLeft(outcome);
    expect(outcome.err).toContain(".env cannot hold LLM_API_KEY: edit it by hand.");
    expect(outcome.files.saves).toEqual([]);
    expect(outcome.files.calls).toEqual([]);
    expect(outcome.code).not.toBe(0);
    expect(requests).toEqual([]);
    expectNoKey(outcome, [unstorable]);
  });

  it(".env that is not a regular file", async () => {
    const outcome = await configure({
      answers: ["", FAKE_KEY, "", ""],
      files: fakeFiles(NOT_TEXT),
    });

    expect(outcome.err).toContain(NOT_REGULAR);
    expect(outcome.asked).toEqual([]);
    expect(outcome.files.calls).toEqual([]);
    expect(outcome.code).not.toBe(0);
    expect(requests).toEqual([]);
  });

  it("Write that fails", async () => {
    const before = EXAMPLE;
    const leftover = await configure({
      answers: ["", FAKE_KEY, "", "", ""],
      files: fakeFiles(before, EXAMPLE, async () => "leftover"),
    });
    const failing = await configure({
      answers: ["", FAKE_KEY, "", "", ""],
      files: fakeFiles(before, EXAMPLE, () => Promise.reject(new Error("disk is full"))),
    });

    expectNoneLeft(leftover, failing);
    expect(leftover.err).toContain(LEFTOVER);
    expect(leftover.files.env).toEqual({ text: before });
    expect(leftover.code).not.toBe(0);
    expect(failing.err).toContain("Error: disk is full");
    expect(failing.files.env).toEqual({ text: before });
    expect(failing.code).not.toBe(0);
    expect(requests).toEqual([]);
    expectNoKey(leftover, [FAKE_KEY]);
    expectNoKey(failing, [FAKE_KEY]);
  });

  describe("Payment settings", () => {
    const CREDIT_TOKEN = "clc_test.not.a.real-token";
    // Throwaway wallet generated in memory for this test only; never written, logged or funded.
    const seed = Wallet.generate().seed ?? "";
    const paying = [
      "CRIPTON_TIER=pro",
      ["CRIPTON_XRPL_PAYER_SEED", seed].join("="),
      "CRIPTON_MAX_PER_CALL=0.08",
      "CRIPTON_SESSION_BUDGET=0.50",
      `CRIPTON_CREDITS_TOKEN=${CREDIT_TOKEN}`,
    ];

    function paidEnvironment(): void {
      process.env.CRIPTON_TIER = "pro";
      process.env["CRIPTON_XRPL_PAYER_SEED"] = seed;
      process.env.CRIPTON_MAX_PER_CALL = "0.08";
      process.env.CRIPTON_SESSION_BUDGET = "0.50";
      process.env.CRIPTON_CREDITS_TOKEN = CREDIT_TOKEN;
    }

    it("Payment settings are left alone", async () => {
      const before = `${EXAMPLE}${paying.join("\n")}\n`;
      const outcome = await configure({
        answers: ["", FAKE_KEY, "", "", ""],
        files: fakeFiles(before),
      });
      const after = lines(savedText(outcome));

      expectNoneLeft(outcome);
      for (const line of paying) expect(after).toContain(line);
      expect(outcome.code).toBe(0);
      expectNoKey(outcome, [FAKE_KEY, seed, CREDIT_TOKEN]);
    });

    it("Check never pays", async () => {
      paidEnvironment();
      const before = `${EXAMPLE}${paying.join("\n")}\n`;
      const outcome = await configure({
        answers: ["", FAKE_KEY, "", "", ""],
        files: fakeFiles(before),
      });
      const api = apiRequests();

      expectNoneLeft(outcome);
      expect(api.map(({ url }) => url)).toEqual([API_FEE]);
      for (const { headers } of api) {
        expect(headers.has("payment-signature")).toBe(false);
        expect(headers.has("authorization")).toBe(false);
      }
      expect(outcome.code).toBe(0);
      expectNoKey(outcome, [FAKE_KEY, seed, CREDIT_TOKEN]);
    });
  });
});

describe("Set-up secrets and interruption", () => {
  it.each([
    { name: "the kind of endpoint", answers: [undefined], env: undefined },
    { name: "the base URL", answers: ["3", undefined], env: undefined },
    { name: "the key", answers: ["", undefined], env: undefined },
    { name: "the model", answers: ["", FAKE_KEY, undefined], env: undefined },
    { name: "the profile", answers: ["", FAKE_KEY, "", undefined], env: undefined },
    { name: "the language", answers: ["", FAKE_KEY, "", "", undefined], env: undefined },
    {
      name: "the question before writing",
      answers: ["", "", "new/model", "", "", undefined],
      env: envWith({ LLM_API_KEY: FAKE_KEY, LLM_MODEL: "old/model" }),
    },
  ])("Interrupted set-up at $name", async ({ answers, env }) => {
    const files = fakeFiles(env);
    const before = files.env;
    const outcome = await configure({ answers, files });

    expectNoneLeft(outcome);
    expect(outcome.err).toContain(STOPPED);
    expect(outcome.code).not.toBe(0);
    expect(files.env).toEqual(before);
    expect(files.saves).toEqual([]);
    expect(requests).toEqual([]);
    expectNoKey(outcome, [FAKE_KEY]);
  });

  it("Interrupted set-up at the hidden question", async () => {
    const outcome = await configure({ answers: ["", undefined] });

    expect(outcome.asked.at(-1)?.hidden).toBe(true);
    expect(outcome.err).toContain(STOPPED);
  });
});

describe("Set-up checks", () => {
  it("Model that calls no tool", async () => {
    llmAnswer = answersWithText;
    const outcome = await configure({ answers: ["", FAKE_KEY, "", "", ""] });

    expectNoneLeft(outcome);
    expect(outcome.err).toContain(
      `LLM: ${DEFAULT_MODEL} did not call a tool. Set LLM_MODEL to a model that can call tools.`,
    );
    expect(lines(outcome.err).at(-1)).toBe(CHECK_FAILED);
    expect(savedText(outcome)).toBe(WITH_KEY);
    expect(outcome.code).not.toBe(0);
    expect(outcome.out).not.toContain(READY);
  });

  it("Both checks fail", async () => {
    apiAnswer = dailyQuota;
    llmAnswer = () =>
      Response.json(
        { error: { message: `Incorrect API key provided: ${FAKE_KEY.slice(0, 12)}` } },
        { status: 401 },
      );
    const outcome = await configure({ answers: ["", FAKE_KEY, "", "", ""] });
    const errLines = lines(outcome.err);

    expectNoneLeft(outcome);
    expect(errLines).toHaveLength(4);
    expect(errLines[0]).toContain("rate-limited");
    expect(errLines[1]).toBe(QUOTA_INVITATION);
    expect(errLines[2]).toMatch(/^LLM request failed \(.*, HTTP 401\)$/);
    expect(errLines[3]).toBe(CHECK_FAILED);
    expect(outcome.err).not.toContain("example.test");
    expect(savedText(outcome)).toBe(WITH_KEY);
    expect(outcome.code).not.toBe(0);
    expectNoKey(outcome, [FAKE_KEY, FAKE_KEY.slice(0, 12)]);
  });

  it("Busy LLM endpoint", async () => {
    llmAnswer = () => Response.json({ error: { message: "Busy" } }, { status: 429 });
    const outcome = await configure({ answers: ["", FAKE_KEY, "", "", ""] });

    expectNoneLeft(outcome);
    expect(chatRequests()).toHaveLength(1);
    expect(lines(outcome.err).at(-1)).toBe(CHECK_FAILED);
    expect(savedText(outcome)).toBe(WITH_KEY);
    expect(outcome.code).not.toBe(0);
  });

  it("Shell values that win", async () => {
    const outcome = await configure({
      answers: ["", FAKE_KEY, "", "", ""],
      shell: { LLM_MODEL: "shell/model", LLM_BASE_URL: "" },
    });

    expectNoneLeft(outcome);
    expect(outcome.out).toContain("Set in your shell, so they win over .env: LLM_MODEL.");
    expect(outcome.out).not.toContain("shell/model");
    expect(outcome.out).not.toContain("LLM_BASE_URL.");
  });

  it("Profile set in the shell", async () => {
    const named = await configure({
      answers: ["", FAKE_KEY, "", "", ""],
      shell: { AGENT_PROFILE: "shell-profile" },
    });
    const empty = await configure({
      answers: ["", FAKE_KEY, "", "", ""],
      shell: { AGENT_PROFILE: "" },
    });

    expectNoneLeft(named, empty);
    expect(named.out).toContain("Set in your shell, so they win over .env: AGENT_PROFILE.");
    expect(named.out).not.toContain("shell-profile");
    expect(empty.out).not.toContain("Set in your shell");
    expect(empty.out).not.toContain("AGENT_PROFILE");
  });

  it("Language set in the shell", async () => {
    const named = await configure({
      answers: ["", FAKE_KEY, "", "", ""],
      shell: { AGENT_LANGUAGE: "shell-language" },
    });
    const empty = await configure({
      answers: ["", FAKE_KEY, "", "", ""],
      shell: { AGENT_LANGUAGE: "" },
    });

    expectNoneLeft(named, empty);
    expect(named.out).toContain("Set in your shell, so they win over .env: AGENT_LANGUAGE.");
    expect(named.out).not.toContain("shell-language");
    expect(empty.out).not.toContain("Set in your shell");
    expect(empty.out).not.toContain("AGENT_LANGUAGE");
  });
});
