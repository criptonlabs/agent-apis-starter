import { readdirSync, readFileSync } from "node:fs";
import type { Dirent } from "node:fs";
import { extname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vite-plus/test";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

/** The folders whose text files are read, when they exist. */
const FOLDERS = ["src", "test", "scripts", ".github", ".claude", ".cursor"];

/** Folders never read, at any depth. */
const SKIPPED_FOLDERS: ReadonlySet<string> = new Set(["node_modules", "dist", "coverage", ".git"]);

const TEXT_EXTENSIONS: ReadonlySet<string> = new Set([
  ".ts",
  ".mts",
  ".cts",
  ".js",
  ".mjs",
  ".cjs",
  ".json",
  ".md",
  ".yml",
  ".yaml",
  ".toml",
  ".txt",
  ".svg",
  ".sh",
]);

/** Zero-width and direction marks, bidi embeddings, overrides and isolates, and the byte order mark. */
const INVISIBLE = new RegExp("[\\u200b-\\u200f\\u202a-\\u202e\\u2066-\\u2069\\ufeff]", "gu");

/** A `.env` file is never opened, whatever follows its name. */
function isEnvFile(name: string): boolean {
  return name.startsWith(".env");
}

function isTextFile(name: string): boolean {
  return !isEnvFile(name) && (name.startsWith("README") || TEXT_EXTENSIONS.has(extname(name)));
}

function entriesOf(folder: string): readonly Dirent[] {
  try {
    return readdirSync(folder, { withFileTypes: true });
  } catch {
    return [];
  }
}

/** The text files under the folder, skipping the folders never read. */
function textFilesIn(folder: string): readonly string[] {
  return entriesOf(folder).flatMap((entry) => {
    const path = join(folder, entry.name);
    if (entry.isDirectory()) return SKIPPED_FOLDERS.has(entry.name) ? [] : textFilesIn(path);
    return entry.isFile() && isTextFile(entry.name) ? [path] : [];
  });
}

/** The root's own text files: `README*`, Markdown, JSON, YAML and the other text kinds. */
function rootFiles(): readonly string[] {
  return entriesOf(ROOT)
    .filter((entry) => entry.isFile() && isTextFile(entry.name))
    .map((entry) => join(ROOT, entry.name));
}

function allTextFiles(): readonly string[] {
  return [...rootFiles(), ...FOLDERS.flatMap((folder) => textFilesIn(join(ROOT, folder)))];
}

function codeOf(character: string): string {
  return `U+${(character.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, "0")}`;
}

/** Each invisible character of the file, as `<file>:<line>: U+XXXX`. */
function findingsIn(path: string): readonly string[] {
  const lines = readFileSync(path, "utf8").split("\n");
  return lines.flatMap((line, index) =>
    [...line.matchAll(INVISIBLE)].map(
      ([character]) => `${relative(ROOT, path)}:${index + 1}: ${codeOf(character)}`,
    ),
  );
}

describe("No invisible characters in source", () => {
  it("finds the starter's own text files and never a .env file", () => {
    const files = allTextFiles().map((path) => relative(ROOT, path));
    expect(files).toContain("package.json");
    expect(files).toContain("src/agent.ts");
    expect(files).toContain("test/source-text.test.ts");
    expect(files.filter((path) => path.split("/").some(isEnvFile))).toEqual([]);
    expect(
      files.filter((path) => path.split("/").some((part) => SKIPPED_FOLDERS.has(part))),
    ).toEqual([]);
  });

  it("holds no raw zero-width, bidi or byte order mark character", () => {
    expect(allTextFiles().flatMap(findingsIn)).toEqual([]);
  });
});
