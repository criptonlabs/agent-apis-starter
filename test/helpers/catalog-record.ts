import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect } from "vite-plus/test";

export const CATALOG_PATH = fileURLToPath(
  new URL("../../src/catalog/questions.json", import.meta.url),
);

export interface Probe {
  readonly value?: Readonly<Record<string, unknown>>;
  readonly throws?: string;
}

export interface RecordedInput {
  readonly name: string;
  readonly kind: string;
  readonly required: boolean;
  readonly description: string;
  readonly probes: Readonly<Record<string, Probe>>;
}

export interface RecordedType {
  readonly id: string;
  readonly network: string;
  readonly title: string;
  readonly keywords: { readonly en: readonly string[]; readonly es: readonly string[] };
  readonly inputs: readonly RecordedInput[];
  readonly tool: string;
  readonly routes: readonly string[];
  readonly aliases: readonly string[];
  readonly prepares: boolean;
  readonly fields: readonly { readonly step: number; readonly path: string }[];
  readonly profiles: readonly string[];
}

/** The record of today's types, taken before the catalog moved to the file. */
export const RECORDED: readonly RecordedType[] = JSON.parse(
  readFileSync(
    fileURLToPath(new URL("../fixtures/catalog-snapshot.json", import.meta.url)),
    "utf8",
  ),
);

export interface Localized {
  readonly en: string;
  readonly es: string;
}

export interface FileInput {
  readonly name: string;
  readonly kind: string;
  readonly required: boolean;
  readonly description: Localized;
}

export interface FileType {
  readonly id: string;
  readonly network: string;
  readonly topic: string;
  readonly profiles: readonly string[];
  readonly title: Localized;
  readonly examples: { readonly en: readonly string[]; readonly es: readonly string[] };
  readonly keywords: { readonly en: readonly string[]; readonly es: readonly string[] };
  readonly tool: string;
  readonly inputs: readonly FileInput[];
  readonly conversions?: {
    readonly numbers?: readonly string[];
    readonly lists?: readonly string[];
    readonly booleans?: readonly string[];
    readonly blockhashes?: readonly string[];
  };
  readonly fields: readonly string[];
}

export interface FileTopic {
  readonly id: string;
  readonly title: Localized;
}

export interface RawCatalog {
  readonly types: readonly FileType[];
  readonly topics: readonly FileTopic[];
}

/** The catalog file as plain JSON, with no code of the starter; its absence is an assertion failure. */
export function rawCatalog(): RawCatalog {
  expect(existsSync(CATALOG_PATH), "src/catalog/questions.json exists").toBe(true);
  return JSON.parse(readFileSync(CATALOG_PATH, "utf8"));
}
