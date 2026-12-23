import { readFileSync } from "node:fs";
import { z } from "zod";
import { text } from "../catalog/schema.ts";
import type { InputKind } from "../catalog/types.ts";
import type { Language } from "./language.ts";

/** One line of the catalog: the text rule, at most 240 characters. The rule refuses a line break. */
const line = text(240);

const withExample = z.strictObject({ format: line, example: line });
const withoutExample = z.strictObject({ format: line });

/** The format text of every input kind, each with an example except `word`. */
const formats = z.strictObject({
  "xrpl-address": withExample,
  "solana-address": withExample,
  "xrpl-asset": withExample,
  "xrpl-asset-or-mpt": withExample,
  "solana-mint": withExample,
  "solana-mint-or-sol": withExample,
  "xrpl-currency": withExample,
  decimal: withExample,
  digits: withExample,
  integer: withExample,
  boolean: withExample,
  hex64: withExample,
  hex48: withExample,
  "base58-signature": withExample,
  "base58-32": withExample,
  word: withoutExample,
});

/** The texts of one language: every key, and the formats. */
const languageSchema = z.strictObject({
  ready: line,
  chatStarted: line,
  readyHint: line,
  nextHint: line,
  optionPrompt: line,
  optionFormat: line,
  requiredPrompt: line,
  optionalPrompt: line,
  formatWithExample: line,
  attemptsUsed: line,
  cancelled: line,
  nothingToCancel: line,
  nothingToGoBack: line,
  unknownCommand: line,
  noCandidate: line,
  noCandidateChat: line,
  noCandidateCommandLine: line,
  greeting: line,
  notUsed: line,
  testNetwork: line,
  networksBoth: line,
  commands: line,
  helpIntro: line,
  helpHelp: line,
  helpTopics: line,
  helpCancel: line,
  helpBack: line,
  helpExit: line,
  listHeading: line,
  listExample: line,
  listRoutes: line,
  format: formats,
});

type LanguageFile = z.output<typeof languageSchema>;

/** The key of each message text. */
export type MessageKey = Exclude<keyof LanguageFile, "format">;

/** The message catalog: both languages. */
export interface MessagesFile {
  readonly en: LanguageFile;
  readonly es: LanguageFile;
}

const PLACEHOLDER = /\{([A-Za-z]+)\}/g;

/** The placeholder names of a text, sorted, without repeats. */
function placeholdersOf(value: string): readonly string[] {
  const names = [...value.matchAll(PLACEHOLDER)].map((found) => found[1] ?? "");
  return [...new Set(names)].toSorted();
}

/** The keys whose placeholders differ between the languages. */
function placeholderMismatches(file: MessagesFile): readonly MessageKey[] {
  const keys = Object.keys(file.en).filter((key): key is MessageKey => key !== "format");
  return keys.filter(
    (key) => placeholdersOf(file.en[key]).join(",") !== placeholdersOf(file.es[key]).join(","),
  );
}

const messagesSchema = z
  .strictObject({ en: languageSchema, es: languageSchema })
  .check((payload) => {
    for (const key of placeholderMismatches(payload.value)) {
      payload.issues.push({
        code: "custom",
        input: payload.value,
        path: ["es", key],
        message: "Placeholders must be the same in both languages",
      });
    }
  });

/** The most bytes that the messages file may hold. */
const MAX_BYTES = 262_144;

/** The one line that says where the data is not valid and why; it never holds a value of the data. */
function refusal(path: string, problem: string): Error {
  return new Error(
    `The message catalog src/dialogue/messages.json is not valid: ${path === "" ? "(root)" : path}: ${problem}.`,
  );
}

function issueRefusal(issue: z.core.$ZodIssue | undefined): Error {
  const path = (issue?.path ?? []).map(String).join(".");
  const problem = issue?.code === "unrecognized_keys" ? "unknown member" : issue?.message;
  return refusal(path, problem ?? "not valid");
}

/** Validates the data of `messages.json`: both languages, the same keys and placeholders, the formats; throws. */
export function parseMessages(json: unknown): MessagesFile {
  const parsed = messagesSchema.safeParse(json);
  if (parsed.success) return parsed.data;
  throw issueRefusal(parsed.error.issues[0]);
}

function parsedJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw refusal("(root)", "not valid JSON");
  }
}

/** Checks the text of a messages file: its size first, then its JSON, then its shape; throws one line that holds none of the text. */
export function parseMessagesText(text: string): MessagesFile {
  if (new TextEncoder().encode(text).length > MAX_BYTES) {
    throw refusal("(root)", `larger than ${MAX_BYTES} bytes`);
  }
  return parseMessages(parsedJson(text));
}

export interface Messages {
  readonly language: Language;
  /** The text of the key with every `{name}` filled in one pass; throws when a placeholder has no param. */
  text(key: MessageKey, params?: Readonly<Record<string, string>>): string;
  /** The format of the kind with its example, or the format alone for `word`. */
  formatLine(kind: InputKind): string;
}

/** Fills each `{name}` once: a filled value is never scanned again. */
function filled(template: string, params: Readonly<Record<string, string>>): string {
  return template.replace(PLACEHOLDER, (_, name: string) => {
    const value = Object.hasOwn(params, name) ? params[name] : undefined;
    if (value === undefined) throw new Error(`The message text has no value for {${name}}.`);
    return value;
  });
}

/** The texts of one language of an already parsed file. */
export function messagesOf(file: MessagesFile, language: Language): Messages {
  const texts = file[language];
  const textOf = (key: MessageKey, params: Readonly<Record<string, string>> = {}): string =>
    filled(texts[key], params);
  return {
    language,
    text: textOf,
    formatLine(kind) {
      const entry = texts.format[kind];
      if (!("example" in entry)) return entry.format;
      return textOf("formatWithExample", { format: entry.format, example: entry.example });
    },
  };
}

let bundled: MessagesFile | undefined;

/** The bundled file, read and checked once. */
function bundledMessages(): MessagesFile {
  bundled ??= parseMessagesText(readFileSync(`${import.meta.dirname}/messages.json`, "utf8"));
  return bundled;
}

/** The texts of one language, from the bundled `messages.json`. */
export function messagesFor(language: Language): Messages {
  return messagesOf(bundledMessages(), language);
}

/** The language of the output: `language` on a terminal without `--json`, else English. */
export function outputLanguage(language: Language, terminal: boolean, json: boolean): Language {
  return terminal && !json ? language : "en";
}
