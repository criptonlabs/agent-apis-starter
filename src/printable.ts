/**
 * Text that is safe to show in a terminal: each control or text-direction character becomes its
 * `\uXXXX` escape, so text from a model or a server cannot hide or fake what the agent or the quickstart prints.
 * Tabs and line breaks stay, and JSON stays valid.
 */
export function printable(text: string): string {
  return text
    .replaceAll("\r\n", "\n")
    .replace(/(?![\n\t])[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Bidi_Control}]/gu, unicodeEscape);
}

/** Escapes control characters in everything printed: the servers can send any text. */
export function printableIo(io: {
  readonly out: (text: string) => void;
  readonly err: (text: string) => void;
}): { readonly out: (text: string) => void; readonly err: (text: string) => void } {
  return {
    out: (text) => io.out(printable(text)),
    err: (text) => io.err(printableLine(text)),
  };
}

/** Printable text on a single line, so a line break in a tool name or an error cannot fake a line. */
export function printableLine(text: string): string {
  return printable(text).replaceAll("\n", " ");
}

function unitEscape(unit: number): string {
  return `\\u${unit.toString(16).padStart(4, "0")}`;
}

/** The escape of each UTF-16 unit of the character, as JSON writes a character outside the basic plane. */
function unicodeEscape(character: string): string {
  return Array.from({ length: character.length }, (_, index) =>
    unitEscape(character.charCodeAt(index)),
  ).join("");
}

const ECHO_LIMIT = 64;

/** The text as is up to 64 characters, else its first 64 followed by `...`: an echo of a value that is not trusted. */
export function shortened(text: string): string {
  return text.length > ECHO_LIMIT ? `${text.slice(0, ECHO_LIMIT)}...` : text;
}
