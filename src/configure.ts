import { parseEnv } from "node:util";
import { generateText, jsonSchema } from "ai";
import type { ToolSet } from "ai";
import { PROFILE_DESCRIPTIONS, PROFILES, profileOf } from "./catalog/profiles.ts";
import type { ProfileId } from "./catalog/types.ts";
import type { Language } from "./dialogue/language.ts";
import { envFiles } from "./env-files.ts";
import type { EnvFiles } from "./env-files.ts";
import { setEnvValues } from "./env-text.ts";
import { payInvitation } from "./invitation.ts";
import { describeError } from "./kit-error.ts";
import { createModel } from "./llm-model.ts";
import { xrpl } from "./networks/xrpl.ts";
import {
  DEFAULT_LLM_BASE_URL,
  DEFAULT_LLM_MODEL,
  invalidKeyMessage,
  isLoopback,
  llmBaseUrlMessage,
  llmFailureLine,
  missingKeyMessage,
  readLlmSettings,
} from "./llm-settings.ts";
import type { LlmSettings } from "./llm-settings.ts";
import { printableIo, printableLine } from "./printable.ts";
import { isInteractive } from "./terminal-mode.ts";
import { createPrompts } from "./terminal.ts";
import type { Prompts } from "./terminal.ts";

interface Io {
  readonly out: (text: string) => void;
  readonly err: (text: string) => void;
}

interface Setup {
  readonly interactive: boolean;
  readonly prompts: Prompts;
  readonly files: EnvFiles;
  readonly shell: Readonly<Record<string, string | undefined>>;
  readonly io: Io;
}

type Choice = "1" | "2" | "3";

/** A valid answer, or the line that says what is needed. */
type Check<T> = { readonly value: T } | { readonly problem: string };

const INTRO =
  "This sets up .env for the agent, on the free tier. It then makes one free API request and one LLM request. Press Ctrl+C to stop without changes.";
const MENU =
  "1) OpenRouter (free key)  2) a model on this computer, such as Ollama (no key)  3) another OpenAI-compatible endpoint";
const KEY_HINT = "Get a free key at https://openrouter.ai/settings/keys";
const PULL_HINT = "Pull the model before you use it, for example: ollama pull gemma4";
const ALREADY_SET = ".env already has these values.";
const SAVED = "Saved .env.";
const READY = "Ready. Run: pnpm agent";
const PAID_MODES =
  'Paid modes are optional: see "Pay per call" and "Prepaid credits" in README.md.';
const STOPPED = "Stopped. Nothing was changed.";
const DECLINED =
  ".env was not changed, and nothing was checked. To start again, run: pnpm configure";
const NO_TERMINAL =
  "pnpm configure needs an interactive terminal. Copy .env.example to .env and fill it in instead.";
const NOT_REGULAR = ".env is not a regular text file. Nothing was changed.";
const LEFTOVER =
  ".env was not changed: .env.new is left from another run and may hold a key. Delete it, then run: pnpm configure";
const CHECK_FAILED =
  ".env is saved, but a check failed. Fix it, or wait a minute if the service is busy, and run pnpm configure again: Enter keeps every value.";

const LOCAL_BASE_URL = "http://localhost:11434/v1";
const MODEL_SUGGESTIONS: Readonly<Record<Choice, string | undefined>> = {
  "1": DEFAULT_LLM_MODEL,
  "2": "gemma4",
  "3": undefined,
};

/** No answer: Ctrl+C or the end of the input. */
class Stopped extends Error {}

function isChoice(answer: string): answer is Choice {
  return answer === "1" || answer === "2" || answer === "3";
}

async function askUntilValid<T>(
  { prompts, io }: Pick<Setup, "prompts" | "io">,
  question: string,
  hidden: boolean,
  check: (answer: string) => Check<T>,
): Promise<T> {
  const shown = printableLine(question);
  const answer = await (hidden ? prompts.askHidden(shown) : prompts.ask(shown));
  if (answer === undefined) throw new Stopped();
  const result = check(answer.trim());
  if ("value" in result) return result.value;
  io.err(result.problem);
  return askUntilValid({ prompts, io }, question, hidden, check);
}

function defaultChoice(current: LlmSettings): Choice {
  if (current.baseURL === DEFAULT_LLM_BASE_URL) return "1";
  return isLoopback(current.baseURL) ? "2" : "3";
}

function askChoice(setup: Setup, current: LlmSettings): Promise<Choice> {
  setup.io.out(MENU);
  const fallback = defaultChoice(current);
  return askUntilValid(setup, `Choose 1, 2 or 3 [${fallback}]: `, false, (answer) => {
    const choice = answer === "" ? fallback : answer;
    return isChoice(choice) ? { value: choice } : { problem: "Type 1, 2 or 3." };
  });
}

function isHttpUrl(text: string): boolean {
  return /^https?:\/\//i.test(text) && URL.canParse(text);
}

function askOtherBaseURL(
  setup: Setup,
  current: LlmSettings,
  apiUrl: string | undefined,
): Promise<string> {
  const keep = defaultChoice(current) === "3";
  const question = keep ? "LLM_BASE_URL [keep the current one]: " : "LLM_BASE_URL: ";
  return askUntilValid(setup, question, false, (answer): Check<string> => {
    const url = answer === "" && keep ? current.baseURL : answer;
    if (!isHttpUrl(url)) return { problem: "Type a URL that starts with http:// or https://." };
    const refused = llmBaseUrlMessage({ LLM_BASE_URL: url, CRIPTON_API_URL: apiUrl });
    return refused === undefined ? { value: url } : { problem: refused };
  });
}

function chooseBaseURL(
  setup: Setup,
  choice: Choice,
  current: LlmSettings,
  apiUrl: string | undefined,
): Promise<string> {
  if (choice === "1") return Promise.resolve(DEFAULT_LLM_BASE_URL);
  if (choice === "3") return askOtherBaseURL(setup, current, apiUrl);
  return Promise.resolve(isLoopback(current.baseURL) ? current.baseURL : LOCAL_BASE_URL);
}

/** An empty answer keeps the current key; a key that the endpoint needs, or that cannot be sent, is asked again. */
function checkKey(
  answer: string,
  kept: string | undefined,
  baseURL: string,
): Check<string | undefined> {
  const key = answer === "" ? kept : answer;
  const problem =
    missingKeyMessage({ LLM_BASE_URL: baseURL, LLM_API_KEY: key }) ??
    invalidKeyMessage({ LLM_API_KEY: key });
  return problem === undefined ? { value: key } : { problem };
}

async function chooseKey(
  setup: Setup,
  choice: Choice,
  current: LlmSettings,
  baseURL: string,
): Promise<string | undefined> {
  // A key belongs to its endpoint: it is kept only while the base URL stays.
  const kept = baseURL === current.baseURL ? current.apiKey : undefined;
  if (choice === "2") return kept;
  if (choice === "1") setup.io.out(KEY_HINT);
  const keep = kept === undefined ? "" : " [keep the current one]";
  const question = `LLM_API_KEY (not shown while you type)${keep}: `;
  return askUntilValid(setup, question, true, (answer) => checkKey(answer, kept, baseURL));
}

function chooseModel(
  setup: Setup,
  choice: Choice,
  current: LlmSettings,
  baseURL: string,
): Promise<string> {
  if (choice === "2") setup.io.out(PULL_HINT);
  const suggestion = baseURL === current.baseURL ? current.model : MODEL_SUGGESTIONS[choice];
  const question = suggestion === undefined ? "LLM_MODEL: " : `LLM_MODEL [${suggestion}]: `;
  return askUntilValid(setup, question, false, (answer): Check<string> => {
    const model = answer === "" ? suggestion : answer;
    return model === undefined ? { problem: "Type the id of a model." } : { value: model };
  });
}

/** What `AGENT_LANGUAGE` holds: empty follows the system, else a language. */
type LanguageText = "" | Language;

/** What the set-up asks for: the LLM, the profile and the language. */
interface Answers {
  readonly llm: LlmSettings;
  readonly profile: ProfileId;
  readonly language: LanguageText;
}

/** The choices of the language question, in menu order. */
const LANGUAGE_CHOICES: readonly LanguageText[] = ["", "en", "es"];
const LANGUAGE_MENU: readonly string[] = [
  "1) From the system (LC_ALL, LANG)",
  "2) English",
  "3) Español",
];

/** The menu of profiles, one line each, numbered from 1. */
function profileMenu(): readonly string[] {
  return PROFILES.map((id, index) => `${index + 1}) ${id}: ${PROFILE_DESCRIPTIONS[id]}`);
}

/** The profile whose menu number is the answer; only the listed numbers count. */
function profileAt(answer: string): ProfileId | undefined {
  return PROFILES.find((_, index) => String(index + 1) === answer);
}

async function askProfile(setup: Setup, current: ProfileId): Promise<ProfileId> {
  for (const line of profileMenu()) setup.io.out(line);
  const fallback = PROFILES.indexOf(current) + 1;
  const question = `Choose a profile, 1 to ${PROFILES.length} [${fallback}]: `;
  return askUntilValid(setup, question, false, (answer): Check<ProfileId> => {
    const profile = answer === "" ? current : profileAt(answer);
    return profile === undefined
      ? { problem: `Type a number from 1 to ${PROFILES.length}.` }
      : { value: profile };
  });
}

/** The choice that `AGENT_LANGUAGE` holds now; a value that is none of them is no current choice. */
function currentLanguage(stored: string): LanguageText {
  return LANGUAGE_CHOICES.find((choice) => choice === stored) ?? "";
}

/** The language whose menu number is the answer; only the listed numbers count. */
function languageAt(answer: string): LanguageText | undefined {
  return LANGUAGE_CHOICES.find((_, index) => String(index + 1) === answer);
}

async function askLanguage(setup: Setup, stored: string): Promise<LanguageText> {
  for (const line of LANGUAGE_MENU) setup.io.out(line);
  const current = currentLanguage(stored);
  const fallback = LANGUAGE_CHOICES.indexOf(current) + 1;
  const question = `Choose a language, 1 to ${LANGUAGE_CHOICES.length} [${fallback}]: `;
  return askUntilValid(setup, question, false, (answer): Check<LanguageText> => {
    const language = answer === "" ? current : languageAt(answer);
    return language === undefined
      ? { problem: `Type a number from 1 to ${LANGUAGE_CHOICES.length}.` }
      : { value: language };
  });
}

async function askSettings(
  setup: Setup,
  current: LlmSettings,
  apiUrl: string | undefined,
): Promise<LlmSettings> {
  const choice = await askChoice(setup, current);
  const baseURL = await chooseBaseURL(setup, choice, current, apiUrl);
  const apiKey = await chooseKey(setup, choice, current, baseURL);
  const model = await chooseModel(setup, choice, current, baseURL);
  return { baseURL, apiKey, model };
}

/** What each setting line holds: a value that equals the default is empty, so that it follows the default. */
function fileValues({ llm, profile, language }: Answers): Record<string, string> {
  return {
    LLM_BASE_URL: llm.baseURL === DEFAULT_LLM_BASE_URL ? "" : llm.baseURL,
    LLM_API_KEY: llm.apiKey ?? "",
    LLM_MODEL: llm.model === DEFAULT_LLM_MODEL ? "" : llm.model,
    AGENT_PROFILE: profile === "general" ? "" : profile,
    AGENT_LANGUAGE: language,
  };
}

/** The values to write: every one for a new file, else those whose effective setting changes. */
function valuesToWrite(before: Before, after: Answers, hadEnv: boolean): Record<string, string> {
  const old: Record<string, string> = {
    ...fileValues({ llm: before.llm, profile: "general", language: "" }),
    AGENT_PROFILE: before.profileText,
    AGENT_LANGUAGE: before.languageText,
  };
  const entries = Object.entries(fileValues(after));
  return Object.fromEntries(entries.filter(([name, value]) => !hadEnv || old[name] !== value));
}

/** The names, for the question, of the values that are not empty in `.env` and change. */
function namesToConfirm(text: string, values: Readonly<Record<string, string>>): string[] {
  const existing = parseEnv(text);
  return Object.entries(values)
    .filter(([name]) => (existing[name] ?? "") !== "")
    .map(([name, value]) =>
      name === "LLM_API_KEY" && value === "" ? "LLM_API_KEY (will be emptied)" : name,
    );
}

async function confirmChange(setup: Setup, names: readonly string[]): Promise<boolean> {
  if (names.length === 0) return true;
  const answer = await askUntilValid(
    setup,
    `Change ${names.join(", ")} in .env? [y/N]: `,
    false,
    (typed) => ({ value: typed }),
  );
  return /^y(es)?$/i.test(answer);
}

/** Writes the changes; resolves to the exit code when the set-up ends here, else to the text that `.env` now has. */
async function saveChanges(
  setup: Setup,
  text: string,
  values: Readonly<Record<string, string>>,
): Promise<number | string> {
  const { files, io } = setup;
  if (Object.keys(values).length === 0) {
    io.out(ALREADY_SET);
    await files.protectEnv();
    return text;
  }
  const edit = setEnvValues(text, values);
  if (!edit.ok) {
    io.err(`.env cannot hold ${edit.name}: edit it by hand.`);
    return 1;
  }
  if (!(await confirmChange(setup, namesToConfirm(text, values)))) {
    io.err(DECLINED);
    return 1;
  }
  if ((await files.saveEnv(edit.text)) === "leftover") {
    io.err(LEFTOVER);
    return 1;
  }
  io.out(SAVED);
  return edit.text;
}

async function checkApi(io: Io): Promise<boolean> {
  try {
    // A kit with no configuration: free tier, no wallet, whatever `.env` says.
    await xrpl.quickstart();
    io.out("API: ok");
    return true;
  } catch (error) {
    io.err(describeError(error));
    const invitation = payInvitation(error);
    if (invitation !== undefined) io.err(invitation);
    return false;
  }
}

/** A tool with no input and no `execute`: the run ends at the model's call. */
const PING_TOOLS: ToolSet = {
  ping: {
    description: "Answers that the tool call worked.",
    inputSchema: jsonSchema({ type: "object", properties: {}, additionalProperties: false }),
  },
};

async function checkLlm(io: Io, settings: LlmSettings): Promise<boolean> {
  try {
    // One request: a retry would hide a busy endpoint behind a long wait.
    const run = await generateText({
      model: createModel(settings),
      maxRetries: 0,
      tools: PING_TOOLS,
      prompt: "Call the ping tool.",
    });
    if (run.toolCalls.some(({ toolName }) => toolName === "ping")) {
      io.out("LLM: ok");
      return true;
    }
    io.err(
      `LLM: ${settings.model} did not call a tool. Set LLM_MODEL to a model that can call tools.`,
    );
  } catch (error) {
    io.err(llmFailureLine(settings, error));
  }
  return false;
}

function shellOverrides(shell: Setup["shell"]): string[] {
  return Object.keys(shell).filter(
    (name) =>
      (name.startsWith("LLM_") || name === "AGENT_PROFILE" || name === "AGENT_LANGUAGE") &&
      (shell[name] ?? "") !== "",
  );
}

/** The last lines, and the exit code. */
function finish({ io, shell }: Setup, passed: boolean): number {
  const overrides = shellOverrides(shell);
  if (overrides.length > 0) {
    io.out(`Set in your shell, so they win over .env: ${overrides.join(", ")}.`);
  }
  io.out(PAID_MODES);
  if (!passed) {
    io.err(CHECK_FAILED);
    return 1;
  }
  io.out(READY);
  return 0;
}

/** The settings that `.env` holds now. */
interface Before {
  readonly llm: LlmSettings;
  /** The text of `AGENT_PROFILE`, empty for unset or `general`. */
  readonly profileText: string;
  /** The text of `AGENT_LANGUAGE` as `.env` holds it, empty for unset. */
  readonly languageText: string;
}

interface EnvState {
  /** The text to edit: `.env`, else `.env.example`, else nothing. */
  readonly text: string;
  readonly current: Before;
  readonly exists: boolean;
  /** `CRIPTON_API_URL` as the agent reads it: the shell's value when set, else `.env`'s. */
  readonly apiUrl: string | undefined;
}

/** The profile text of `.env`, where `general` and unset are the same empty value. */
function profileTextOf(value: string | undefined): string {
  return value === undefined || value === "general" ? "" : value;
}

/** The settings that the stored values of `.env` give. */
function beforeOf(stored: Readonly<Record<string, string | undefined>>): Before {
  return {
    llm: readLlmSettings(stored),
    profileText: profileTextOf(stored.AGENT_PROFILE),
    languageText: stored.AGENT_LANGUAGE ?? "",
  };
}

/** `CRIPTON_API_URL` as the agent reads it: the shell's value when set, else the one in `.env`. */
function apiUrlOf(
  shell: Setup["shell"],
  stored: Readonly<Record<string, string | undefined>>,
): string | undefined {
  return shell.CRIPTON_API_URL ?? stored.CRIPTON_API_URL;
}

/** Refuses a terminal-less start and a `.env` that is not a regular text file, before any question. */
async function loadEnv({ interactive, files, io, shell }: Setup): Promise<number | EnvState> {
  if (!interactive) {
    io.err(NO_TERMINAL);
    return 1;
  }
  const env = await files.readEnv();
  if (env === "invalid") {
    io.err(NOT_REGULAR);
    return 1;
  }
  const text = env?.text ?? (await files.readExample()) ?? "";
  const stored = parseEnv(env?.text ?? "");
  return {
    text,
    current: beforeOf(stored),
    exists: env !== undefined,
    apiUrl: apiUrlOf(shell, stored),
  };
}

async function configure(setup: Setup): Promise<number> {
  const state = await loadEnv(setup);
  if (typeof state === "number") return state;
  setup.io.out(INTRO);
  const asked = await askSettings(setup, state.current.llm, state.apiUrl);
  const profile = await askProfile(setup, profileOf(state.current.profileText) ?? "general");
  const language = await askLanguage(setup, state.current.languageText);
  const values = valuesToWrite(state.current, { llm: asked, profile, language }, state.exists);
  const saved = await saveChanges(setup, state.text, values);
  if (typeof saved === "number") return saved;
  // Both checks run, even when the first fails.
  const api = await checkApi(setup.io);
  const llm = await checkLlm(setup.io, readLlmSettings(parseEnv(saved)));
  return finish(setup, api && llm);
}

/** Asks about the LLM, the profile and the language, writes `.env`, checks the API and the LLM, and resolves to the exit code. */
export async function runConfigure(setup: Setup): Promise<number> {
  const io = printableIo(setup.io);
  try {
    return await configure({ ...setup, io });
  } catch (error) {
    io.err(error instanceof Stopped ? STOPPED : describeError(error));
    return 1;
  }
}

if (import.meta.main) {
  const { isTTY: stdinIsTTY } = process.stdin;
  const { isTTY: stdoutIsTTY } = process.stdout;
  process.exitCode = await runConfigure({
    interactive: isInteractive(stdinIsTTY, stdoutIsTTY),
    prompts: createPrompts(process.stdin, process.stdout),
    files: envFiles,
    shell: process.env,
    io: { out: console.log, err: console.error },
  });
}
