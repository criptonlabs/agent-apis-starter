import { describeError } from "./kit-error.ts";

export interface LlmSettings {
  readonly baseURL: string;
  readonly apiKey: string | undefined;
  readonly model: string;
}

type Env = Readonly<Record<string, string | undefined>>;

export const DEFAULT_LLM_BASE_URL = "https://openrouter.ai/api/v1";

export const DEFAULT_LLM_MODEL = "nvidia/nemotron-3-ultra-550b-a55b:free";

const LOOPBACK_HOSTS: readonly string[] = ["localhost", "127.0.0.1", "[::1]"];

const NO_KEY_MESSAGE = [
  "LLM_API_KEY is not set.",
  "Set LLM_API_KEY to a free OpenRouter key (see https://openrouter.ai/docs/quickstart),",
  "or use Ollama locally by setting LLM_BASE_URL=http://localhost:11434/v1 and LLM_MODEL to a model you pulled.",
].join(" ");

const INVALID_KEY_MESSAGE =
  "LLM_API_KEY is not valid: it must not contain spaces, line breaks or non-ASCII characters.";

/** Printable ASCII characters other than the space. */
const VALID_KEY = /^[\x21-\x7e]+$/;

const INVALID_URL = "not a valid URL";

const ANY_URL = /[a-z0-9+.-]{1,32}:\/\/\S*/gi;

function valueOrDefault(value: string | undefined, fallback: string): string {
  return value === undefined || value === "" ? fallback : value;
}

export function isLoopback(baseURL: string): boolean {
  try {
    return LOOPBACK_HOSTS.includes(new URL(baseURL).hostname);
  } catch {
    return false;
  }
}

export function readLlmSettings(env: Env): LlmSettings {
  const apiKey = env.LLM_API_KEY;
  return {
    baseURL: valueOrDefault(env.LLM_BASE_URL, DEFAULT_LLM_BASE_URL),
    apiKey: apiKey === undefined || apiKey === "" ? undefined : apiKey,
    model: valueOrDefault(env.LLM_MODEL, DEFAULT_LLM_MODEL),
  };
}

export function missingKeyMessage(env: Env): string | undefined {
  const settings = readLlmSettings(env);
  if (settings.apiKey !== undefined) return undefined;
  return isLoopback(settings.baseURL) ? undefined : NO_KEY_MESSAGE;
}

/** Refuses a key that no request can carry, without its value: the failed request's error could print it. */
export function invalidKeyMessage(env: Env): string | undefined {
  const { apiKey } = readLlmSettings(env);
  return apiKey === undefined || VALID_KEY.test(apiKey) ? undefined : INVALID_KEY_MESSAGE;
}

/** The URL's origin and path: its user info, query and fragment may hold secrets. */
function printableUrl(url: string): string {
  if (!URL.canParse(url)) return INVALID_URL;
  const { protocol, origin, pathname } = new URL(url);
  return protocol === "http:" || protocol === "https:" ? `${origin}${pathname}` : INVALID_URL;
}

/** The shortest run of the key's characters that an error may not show. */
const KEY_RUN = 8;
const KEY_MARK = "[LLM_API_KEY]";

/** The length of the longest run of the key's characters that starts at `start`, from 8 on; else 0. */
function keyRunAt(text: string, start: number, apiKey: string): number {
  if (!apiKey.includes(text.slice(start, start + KEY_RUN)) || start + KEY_RUN > text.length)
    return 0;
  let end = start + KEY_RUN;
  while (end < text.length && apiKey.includes(text.slice(start, end + 1))) end++;
  return end - start;
}

/** The text with every run of 8 or more characters of the key shown as `[LLM_API_KEY]`. */
function hideApiKey(text: string, apiKey: string | undefined): string {
  if (apiKey === undefined || apiKey.length < KEY_RUN) return text;
  const parts: string[] = [];
  let start = 0;
  while (start < text.length) {
    const run = keyRunAt(text, start, apiKey);
    parts.push(run === 0 ? text.charAt(start) : KEY_MARK);
    start += Math.max(run, 1);
  }
  return parts.join("");
}

/** A property of any value, read by shape: `undefined` when the value is not an object or the read throws. */
function readField(value: unknown, key: string): unknown {
  if (typeof value !== "object" || value === null) return undefined;
  try {
    return Reflect.get(value, key);
  } catch {
    return undefined;
  }
}

function validStatus(value: unknown): number | undefined {
  return typeof value === "number" && Number.isInteger(value) && value >= 100 && value <= 599
    ? value
    : undefined;
}

/** The HTTP status of the error, or else of its `lastError`; the response body and headers are never read. */
function httpStatus(error: unknown): number | undefined {
  return (
    validStatus(readField(error, "statusCode")) ??
    validStatus(readField(readField(error, "lastError"), "statusCode"))
  );
}

/** A network failure or an API call error: its message comes from the transport, not from the model. */
function isTransportError(error: unknown): boolean {
  return (
    error instanceof TypeError ||
    typeof readField(error, "url") === "string" ||
    typeof readField(readField(error, "lastError"), "url") === "string"
  );
}

/** The message only after an HTTP error or a network failure: any other message can hold the model's text. */
function failureReason(error: unknown, status: number | undefined): string {
  const showMessage = status === undefined ? isTransportError(error) : status >= 400;
  if (showMessage) return describeError(error);
  return error instanceof Error ? error.name : "error";
}

/** One console line for a failed LLM request, with the HTTP status when there is one, without the API key or any URL's user info or query. */
export function llmFailureLine(settings: LlmSettings, error: unknown): string {
  const status = httpStatus(error);
  const suffix = status === undefined ? "" : `, HTTP ${status}`;
  const head = `LLM request failed (LLM_BASE_URL=${printableUrl(settings.baseURL)}, LLM_MODEL=${settings.model}${suffix})`;
  // Some endpoints repeat part of the key in a refusal, so nothing follows the status.
  if (status === 401 || status === 403) return head;
  const reason = hideApiKey(failureReason(error, status), settings.apiKey).replace(
    ANY_URL,
    printableUrl,
  );
  return `${head}: ${reason}`;
}

/** True when an LLM request may be sent: a key is set, or the base URL is a loopback. */
export function llmUsable(env: Env): boolean {
  const settings = readLlmSettings(env);
  return settings.apiKey !== undefined || isLoopback(settings.baseURL);
}

export const NO_LLM_LINE =
  "The model was not asked: set an LLM key or a local endpoint with `pnpm configure`.";

const API_HOST = "api.criptonlabs.com";

const API_HOST_LINE = "LLM_BASE_URL is refused: it points to the Criptonlabs API host.";
const PLAIN_HTTP_LINE =
  "LLM_BASE_URL is refused: plain http is only for a loopback host (localhost, 127.0.0.1 or [::1]).";

/** A host name in lower case, without the dot that may end a fully qualified name. */
const hostName = (url: URL): string => url.hostname.toLowerCase().replace(/\.$/, "");

/** The port of a URL, with the default one of its scheme when none is written. */
function portOf(url: URL): string {
  if (url.port !== "") return url.port;
  return url.protocol === "https:" ? "443" : "80";
}

/** The host and port of a URL: the Criptonlabs host is the API on any port; the `CRIPTON_API_URL` one on its own port. */
function isApi(url: URL, env: Env): boolean {
  if (hostName(url) === API_HOST) return true;
  const set = env.CRIPTON_API_URL;
  if (set === undefined || !URL.canParse(set)) return false;
  const api = new URL(set);
  return hostName(url) === hostName(api) && portOf(url) === portOf(api);
}

/**
 * The line that refuses `LLM_BASE_URL` at start: on the API's host, where the key would go to the
 * API, or plain http to a host that is not a loopback. Its value is never in the line.
 */
export function llmBaseUrlMessage(env: Env): string | undefined {
  const { baseURL } = readLlmSettings(env);
  if (!URL.canParse(baseURL)) return undefined;
  const url = new URL(baseURL);
  if (isApi(url, env)) return API_HOST_LINE;
  return url.protocol === "http:" && !isLoopback(baseURL) ? PLAIN_HTTP_LINE : undefined;
}
