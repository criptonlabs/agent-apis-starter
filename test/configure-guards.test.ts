import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";
import { runConfigure } from "../src/configure.ts";
import type { EnvFiles } from "../src/env-files.ts";
import type { Prompts } from "../src/terminal.ts";
import { recorded } from "./helpers/agent-run.ts";
import { fakeOpenRouterKey } from "./helpers/secrets.ts";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const EXAMPLE = readFileSync(new URL("../.env.example", import.meta.url), "utf8");
const API_FEE = "https://api.criptonlabs.com/v1/xrpl/fee";
const ESC = String.fromCharCode(0x1b);
const PAID_MODES =
  'Paid modes are optional: see "Pay per call" and "Prepaid credits" in README.md.';
const CHECK_FAILED =
  ".env is saved, but a check failed. Fix it, or wait a minute if the service is busy, and run pnpm configure again: Enter keeps every value.";
const DECLINED =
  ".env was not changed, and nothing was checked. To start again, run: pnpm configure";

type Answer = () => Response;

const realFetch = globalThis.fetch;
let savedEnv: NodeJS.ProcessEnv;
let apiAnswer: Answer;
let llmAnswer: Answer;
let urls: string[];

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

function callsPing(): Response {
  const call = { id: "call_1", type: "function", function: { name: "ping", arguments: "{}" } };
  return completion({ content: null, tool_calls: [call] }, "tool_calls");
}

const answersWithText = (): Response => completion({ content: "No tool." }, "stop");

/** A per-minute refusal with no offer: no invitation follows it. */
function rateLimited(): Response {
  return Response.json(
    {
      type: "https://api.criptonlabs.com/errors/rate-limited.md",
      title: "Too Many Requests",
      status: 429,
      detail: "Too many requests.",
      retry_after_seconds: 3600,
      instance: "/v1/xrpl/fee",
    },
    { status: 429, headers: { "content-type": "application/problem+json", "retry-after": "3600" } },
  );
}

beforeEach(() => {
  savedEnv = { ...process.env };
  for (const name of Object.keys(process.env)) {
    if (/^(CRIPTON|LLM|AGENT)_/.test(name)) delete process.env[name];
  }
  urls = [];
  apiAnswer = () => Response.json(recorded("xrpl", "fee"));
  llmAnswer = callsPing;
  globalThis.fetch = async (input: string | URL | Request, init?: RequestInit) => {
    const request = new Request(input, init);
    urls.push(request.url);
    if (request.url === API_FEE) return apiAnswer();
    if (request.url.endsWith("/chat/completions")) return llmAnswer();
    throw new Error(`Unexpected request to ${request.url}`);
  };
});

afterEach(() => {
  process.env = savedEnv;
  globalThis.fetch = realFetch;
});

/** An in-memory `.env` (none when undefined) and `.env.example`; saving always works. */
function memoryFiles(env: string | undefined): EnvFiles {
  return {
    readEnv: async () => (env === undefined ? undefined : { text: env }),
    readExample: async () => EXAMPLE,
    saveEnv: async () => "saved",
    protectEnv: async () => undefined,
  };
}

interface Run {
  readonly code: number;
  readonly out: string[];
  readonly err: string[];
  readonly asked: string[];
}

async function configure(
  answers: readonly string[],
  env?: string,
  shell: Readonly<Record<string, string | undefined>> = {},
): Promise<Run> {
  const pending = [...answers];
  const asked: string[] = [];
  const next = async (question: string): Promise<string | undefined> => {
    asked.push(question);
    return pending.shift();
  };
  const prompts: Prompts = { ask: next, askHidden: next };
  const out: string[] = [];
  const err: string[] = [];
  const code = await runConfigure({
    interactive: true,
    prompts,
    files: memoryFiles(env),
    shell,
    io: { out: (text) => void out.push(text), err: (text) => void err.push(text) },
  });
  // Every scripted answer was taken by a question.
  expect(pending).toEqual([]);
  return { code, out, err, asked };
}

describe("What configure prints is escaped", () => {
  it("escapes a shell variable name on out", async () => {
    const { out, code } = await configure(["", fakeOpenRouterKey(), "", "", ""], undefined, {
      [`LLM_X${ESC}[2J`]: "1",
    });

    expect(out).toContain("Set in your shell, so they win over .env: LLM_X\\u001b[2J.");
    expect(code).toBe(0);
  });

  it("escapes a typed model name on err", async () => {
    llmAnswer = answersWithText;
    const { err, code } = await configure(["", fakeOpenRouterKey(), `m${ESC}[31m`, "", ""]);

    expect(err).toEqual([
      "LLM: m\\u001b[31m did not call a tool. Set LLM_MODEL to a model that can call tools.",
      CHECK_FAILED,
    ]);
    expect(code).toBe(1);
  });

  it("escapes a model name of .env in a question, on one line", async () => {
    const env = `LLM_MODEL="m${ESC}[31m\\nnext"\n`;
    const { asked } = await configure(["", fakeOpenRouterKey(), "", "", ""], env);

    expect(asked.at(-3)).toBe("LLM_MODEL [m\\u001b[31m next]: ");
  });
});

describe("Shell overrides", () => {
  it("names none when the shell sets no LLM value", async () => {
    const { out } = await configure(["", fakeOpenRouterKey(), "", "", ""], undefined, {
      LLM_MODEL: undefined,
      LLM_BASE_URL: "",
    });

    expect(out.slice(-4)).toEqual(["API: ok", "LLM: ok", PAID_MODES, "Ready. Run: pnpm agent"]);
  });
});

describe("Accepted base URL", () => {
  it.each([
    { name: "a loopback http URL", url: "http://127.0.0.1:8080/v1" },
    { name: "a localhost http URL", url: "http://localhost:8080/v1" },
    { name: "an https URL that holds http: in its path", url: "https://llm.example.com/http:/v1" },
  ])("accepts $name with no warning", async ({ url }) => {
    const { err, code } = await configure(["3", url, fakeOpenRouterKey(), "test-model", "", ""]);

    expect(err).toEqual([]);
    expect(urls).toContain(`${url}/chat/completions`);
    expect(code).toBe(0);
  });
});

describe("Confirmation of a change", () => {
  const ENV_WITH_MODEL = `${EXAMPLE}\nLLM_MODEL=old-model\n`;

  it.each(["yesterday", "nay", "no yes", "y es"])("declines on %j", async (answer) => {
    const { err, code } = await configure(
      ["", fakeOpenRouterKey(), "new-model", "", "", answer],
      ENV_WITH_MODEL,
    );

    expect(err).toEqual([DECLINED]);
    expect(code).toBe(1);
  });
});

describe("Refusals end with exit code 1", () => {
  it("a value that .env cannot hold", async () => {
    const { err, code } = await configure(["", "made#up'\"`key", "", "", ""]);

    expect(err).toEqual([".env cannot hold LLM_API_KEY: edit it by hand."]);
    expect(code).toBe(1);
  });

  it("an API refusal with no invitation prints only its line", async () => {
    apiAnswer = rateLimited;
    const { err, code } = await configure(["", fakeOpenRouterKey(), "", "", ""]);

    expect(err).toHaveLength(2);
    expect(err[0]).toMatch(/^rate-limited: /);
    expect(err[1]).toBe(CHECK_FAILED);
    expect(code).toBe(1);
  });
});

describe("Importing the program runs nothing", () => {
  it("prints nothing and exits 0 when configure is imported, not run", () => {
    const { status, stdout, stderr } = spawnSync(
      process.execPath,
      ["--input-type=module", "-e", "await import('./src/configure.ts');"],
      {
        cwd: ROOT,
        env: { PATH: process.env.PATH ?? "" },
        input: "",
        encoding: "utf8",
        timeout: 30_000,
      },
    );

    expect(stdout).toBe("");
    expect(stderr).toBe("");
    expect(status).toBe(0);
  });
});
