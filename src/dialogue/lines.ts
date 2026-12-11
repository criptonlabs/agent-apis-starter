import type { Language } from "./language.ts";

/** The chat commands (D6). */
export type Command = "help" | "topics" | "exit" | "cancel" | "back";

/** The command names, English only (D-OP6), in the order of every list: help, topics, cancel, back, exit. */
export const COMMAND_NAMES: Readonly<Record<Command, string>> = {
  help: "/help",
  topics: "/topics",
  cancel: "/cancel",
  back: "/back",
  exit: "/exit",
};

export type LineKind =
  | { readonly kind: "blank" }
  | { readonly kind: "escape" }
  | { readonly kind: "command"; readonly command: Command }
  | { readonly kind: "unknownCommand" }
  | { readonly kind: "greeting"; readonly language: Language }
  | { readonly kind: "text"; readonly text: string };

const ESC = "\u001b";
const DIGITS_ONLY = /^\d+$/;
const TRAILING_MARKS = new Set(["!", ".", ",", "?"]);
const UPPER_ASCII = /[A-Z]/g;
const OPENING_MARKS = new Set(["¡", "¿"]);

/** The greeting words and their language (D4); no other word is a greeting. */
const GREETINGS: ReadonlyMap<string, Language> = new Map([
  ["hola", "es"],
  ["buenas", "es"],
  ["hi", "en"],
  ["hello", "en"],
  ["hey", "en"],
]);

const COMMANDS: ReadonlyMap<string, Command> = new Map(
  (Object.keys(COMMAND_NAMES) as Command[]).map((command) => [COMMAND_NAMES[command], command]),
);

/** The text with A-Z lower-cased and no other character changed (the Kelvin sign stays). */
const asciiLower = (text: string): string =>
  text.replace(UPPER_ASCII, (letter) => String.fromCharCode(letter.charCodeAt(0) + 32));

/** The text without its trailing run of `!`, `.`, `,` and `?`; linear, from the end. */
function withoutTrailingMarks(text: string): string {
  let end = text.length;
  while (end > 0 && TRAILING_MARKS.has(text.charAt(end - 1))) end -= 1;
  return text.slice(0, end);
}

/** The command of a trimmed line: exact text after lower-casing ASCII. */
const commandOf = (trimmed: string): Command | undefined => COMMANDS.get(asciiLower(trimmed));

/**
 * A line as the greeting reads it: trimmed, A-Z lower-cased, one leading `¡` or `¿` dropped and the
 * trailing run of `!.,?` dropped.
 */
export function normalizedLine(text: string): string {
  const lower = asciiLower(text.trim());
  const opened = OPENING_MARKS.has(lower.charAt(0)) ? lower.slice(1) : lower;
  return withoutTrailingMarks(opened).trim();
}

/** The language of a greeting: its normalized line is one of the greeting words. */
const greetingOf = (trimmed: string): Language | undefined =>
  GREETINGS.get(normalizedLine(trimmed));

/** A line at the chat that is no blank, escape or command. */
function chatLine(line: string, trimmed: string): LineKind {
  if (trimmed.startsWith("/")) return { kind: "unknownCommand" };
  const language = greetingOf(trimmed);
  return language === undefined ? { kind: "text", text: line } : { kind: "greeting", language };
}

/**
 * The kind of a line as read. It is trimmed to classify; the `text` returned is raw at the chat and
 * trimmed at a prompt. Greetings and unknown commands exist only at the chat.
 */
export function classifyLine(line: string, at: "chat" | "prompt"): LineKind {
  const trimmed = line.trim();
  if (trimmed === "") return { kind: "blank" };
  if (trimmed === ESC) return { kind: "escape" };
  const command = commandOf(trimmed);
  if (command !== undefined) return { kind: "command", command };
  return at === "prompt" ? { kind: "text", text: trimmed } : chatLine(line, trimmed);
}

/** The option number of a line: digits only, from 1 to `count`. */
export function optionNumber(line: string, count: number): number | undefined {
  if (!DIGITS_ONLY.test(line)) return undefined;
  const number = Number(line);
  return number >= 1 && number <= count ? number : undefined;
}
