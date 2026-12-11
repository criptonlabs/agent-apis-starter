import { isDeepStrictEqual, parseEnv } from "node:util";

/** The new text, or the name of the value that the file cannot hold. */
export type EnvEdit =
  | { readonly ok: true; readonly text: string }
  | { readonly ok: false; readonly name: string };

/** The start of a line that sets a value, up to the value, and the name in it. */
const LINE_START = /^[ \t]*(?:export +|)(\w+)[ \t]*=/;

const QUOTES: readonly string[] = ["", "'", '"', "`"];

const EXPORT = /^export +/;

/**
 * What Node reads in the text. It reads `export NAME=`, with no value, as a key named
 * `export NAME`; that line sets the name, so the key is left out.
 */
function readValues(text: string, name: string): Record<string, string | undefined> {
  const values = Object.entries(parseEnv(text));
  return Object.fromEntries(
    values.filter(([key]) => key === name || key.replace(EXPORT, "") !== name),
  );
}

/** Sets the last line that has the name, or adds one at the end. */
function setLine(text: string, name: string, value: string): string {
  const lines = text.split("\n");
  const starts = lines.map((line) => LINE_START.exec(line));
  const index = starts.findLastIndex((start) => start?.[1] === name);
  if (index === -1) {
    const lineBreak = text === "" || text.endsWith("\n") ? "" : "\n";
    return `${text}${lineBreak}${name}=${value}\n`;
  }
  const lineEnd = lines[index]?.endsWith("\r") ? "\r" : "";
  return lines.with(index, `${starts[index]?.[0]}${value}${lineEnd}`).join("\n");
}

/** Tries each kind of quotes until Node reads the new value, and every other value as it was. */
function setValue(text: string, name: string, value: string): string | undefined {
  const expected = { ...readValues(text, name), [name]: value };
  return QUOTES.map((quote) => setLine(text, name, `${quote}${value}${quote}`)).find((edited) =>
    isDeepStrictEqual(readValues(edited, name), expected),
  );
}

/** Sets values in the text of a `.env` file, and keeps its other lines as they are. */
export function setEnvValues(text: string, values: Readonly<Record<string, string>>): EnvEdit {
  let edited = text;
  for (const [name, value] of Object.entries(values)) {
    const next = setValue(edited, name, value);
    if (next === undefined) return { ok: false, name };
    edited = next;
  }
  return { ok: true, text: edited };
}
