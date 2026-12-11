import { readFileSync } from "node:fs";
import { describe, expect, it } from "vite-plus/test";

/** The four pure files of the dialogue (D1 "Purity by imports"). */
const PURE_FILES = ["machine.ts", "lines.ts", "suggestions.ts", "topics.ts"];
const ALLOWED = new Set(PURE_FILES.map((file) => `./${file}`));

/** A block comment that starts a line; a `/*` inside code or a string is never taken. */
const BLOCK_COMMENT = /^[ \t]*\/\*[\s\S]*?\*\//gm;
const LINE_COMMENT = /^\s*\/\/.*$/gm;
/** An `import ... from "x"` or `export ... from "x"` statement. */
const FROM_STATEMENT = /\b(?:import|export)\s([^;"'`]*?)\bfrom\s*["']([^"']+)["']/g;
/** A side-effect import: `import "x"`. */
const BARE_IMPORT = /\bimport\s*["']([^"']+)["']/g;

interface ModuleImport {
  readonly statement: string;
  readonly typeOnly: boolean;
  readonly specifier: string;
}

/** Runtime globals that a pure file never names: timers, the network, code evaluation, the process. */
const IMPURE_TOKENS =
  /\b(?:setTimeout|setInterval|setImmediate|queueMicrotask|fetch|eval|Function|globalThis|process)\b/;

const rawOf = (file: string): string =>
  readFileSync(new URL(`../src/dialogue/${file}`, import.meta.url), "utf8");

function sourceOf(file: string): string {
  return rawOf(file).replace(BLOCK_COMMENT, "").replace(LINE_COMMENT, "");
}

/** The lines of a stripped block that are not comment lines; none when the strip took only comments. */
const codeInBlocks = (text: string): readonly string[] =>
  [...text.matchAll(BLOCK_COMMENT)]
    .flatMap((found) => found[0].split("\n"))
    .map((row) => row.trim())
    .filter((row) => !row.startsWith("/*") && !row.startsWith("*"));

/** The import and export-from statements of a source, each with its specifier. */
function importsOf(source: string): readonly ModuleImport[] {
  const withFrom = [...source.matchAll(FROM_STATEMENT)].map((found) => {
    const clause = (found[1] ?? "").trim();
    return {
      statement: found[0],
      typeOnly: clause.startsWith("type ") || clause.startsWith("type{"),
      specifier: found[2] ?? "",
    };
  });
  const bare = [...source.matchAll(BARE_IMPORT)].map((found) => ({
    statement: found[0],
    typeOnly: false,
    specifier: found[1] ?? "",
  }));
  return [...withFrom, ...bare];
}

/** The runtime imports of a source that come from outside the four pure files. */
const outsideImports = (source: string): readonly string[] =>
  importsOf(source)
    .filter(({ typeOnly, specifier }) => !typeOnly && !ALLOWED.has(specifier))
    .map(({ statement }) => statement);

describe("Purity by imports", () => {
  it.each(PURE_FILES)(
    "src/dialogue/%s has no runtime import from outside the four pure files",
    (file) => {
      const source = sourceOf(file);

      expect(outsideImports(source)).toEqual([]);
      expect(source).not.toMatch(/\bimport\s*\(/);
      expect(source).not.toMatch(/\brequire\s*\(/);
      expect(source).not.toMatch(IMPURE_TOKENS);
    },
  );

  it.each(PURE_FILES)("src/dialogue/%s: the comment strip takes comment lines only", (file) => {
    expect(codeInBlocks(rawOf(file))).toEqual([]);
  });

  it("the token check catches timers, fetch, eval, Function, globalThis and process", () => {
    for (const token of [
      "setTimeout(f, 1)",
      "setInterval(f, 1)",
      "setImmediate(f)",
      "queueMicrotask(f)",
      "await fetch(url)",
      "eval(code)",
      "new Function(code)",
      "globalThis.x",
      "process.env",
    ]) {
      expect(token).toMatch(IMPURE_TOKENS);
    }
    expect("const fetched = refunction(processed);").not.toMatch(IMPURE_TOKENS);
  });

  it("the comment strip never takes code after a /* inside a string", () => {
    const source = 'const a = "/*";\nimport { x } from "../y.ts";\nconst b = "*/";';

    expect(source.replace(BLOCK_COMMENT, "")).toBe(source);
  });

  it("the check reads the import forms: a runtime import is caught, `import type` is allowed", () => {
    const source = [
      'import type { QuestionType } from "../catalog/types.ts";',
      'import { DIGITS } from "../catalog/types.ts";',
      'import {\n  type Messages,\n} from "./messages.ts";',
      'import "node:crypto";',
      'export { suggestionsOf } from "../resolve/options.ts";',
      'export type { Language } from "./language.ts";',
      'import { classifyLine } from "./lines.ts";',
      'export const NAMES = { help: "/help" };',
    ].join("\n");

    expect(outsideImports(source)).toEqual([
      'import { DIGITS } from "../catalog/types.ts"',
      'import {\n  type Messages,\n} from "./messages.ts"',
      'export { suggestionsOf } from "../resolve/options.ts"',
      'import "node:crypto"',
    ]);
  });
});
