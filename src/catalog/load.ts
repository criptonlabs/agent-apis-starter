import { readFileSync } from "node:fs";
import type { NetworkId } from "../networks/types.ts";
import { printableLine, shortened } from "../printable.ts";
import { catalogSchema, type CatalogFile, type CatalogType } from "./schema.ts";
import { fieldsOf, forward, type InputSpec, type PlanStep, type QuestionType } from "./types.ts";

/** The most bytes that the catalog file may hold. */
const MAX_BYTES = 262_144;
/** A half of a surrogate pair on its own, which `shortened` can leave at its cut. */
const LONE_SURROGATE = /\p{Cs}/gu;
const HEAD = "The question catalog src/catalog/questions.json is not valid: ";

/** A catalog that does not pass its check; the message is one English line. */
export class CatalogError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CatalogError";
  }
}

/** What the code keeps for one question type: how it concludes and how it words a refusal. */
export interface CodeEntry {
  readonly conclude: QuestionType["conclude"];
  readonly refusals?: QuestionType["refusals"];
}

/** What the code keeps for one kit tool: the routes below the network prefix, their aliases and whether it prepares. */
export interface ToolEntry {
  readonly routes: readonly string[];
  readonly aliases?: readonly string[];
  readonly prepares?: true;
}

function refusal(path: string, problem: string): CatalogError {
  return new CatalogError(
    printableLine(`${HEAD}${path}: ${problem}.`).replace(LONE_SURROGATE, "\uFFFD"),
  );
}

interface FirstIssue {
  readonly code: string;
  readonly message: string;
  readonly path: readonly PropertyKey[];
  readonly keys?: readonly string[];
}

function problemOf(issue: FirstIssue | undefined): string {
  if (issue === undefined) return "not valid";
  if (issue.code === "unrecognized_keys")
    return `unknown member ${shortened(issue.keys?.[0] ?? "")}`;
  return issue.message;
}

function pathOf(issue: FirstIssue | undefined): string {
  const path = (issue?.path ?? []).map(String).join(".");
  return path === "" ? "(root)" : path;
}

function parsedJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw refusal("(root)", "not valid JSON");
  }
}

/** Checks the text of a catalog file: its size first, then its JSON, then the first problem of its shape. */
export function parseCatalog(text: string): CatalogFile {
  if (Buffer.byteLength(text) > MAX_BYTES)
    throw refusal("(root)", `larger than ${MAX_BYTES} bytes`);
  const result = catalogSchema.safeParse(parsedJson(text));
  if (result.success) return result.data;
  const [issue] = result.error.issues;
  throw refusal(pathOf(issue), problemOf(issue));
}

let bundled: CatalogFile | undefined;

/** The catalog file that the starter ships, read once from its own folder. */
export function bundledCatalog(): CatalogFile {
  bundled ??= parseCatalog(readFileSync(`${import.meta.dirname}/questions.json`, "utf8"));
  return bundled;
}

function inputOf(input: CatalogType["inputs"][number]): InputSpec {
  return {
    name: input.name,
    required: input.required,
    kind: input.kind,
    description: input.description.en,
    descriptions: input.description,
  };
}

function stepOf(type: CatalogType, tool: ToolEntry): PlanStep {
  return {
    tool: type.tool,
    routes: tool.routes.map((route) => `/v1/${type.network}/${route}`),
    input: forward(type.conversions),
    ...(tool.prepares === true ? { prepares: true } : {}),
  };
}

function typeOf(type: CatalogType, code: CodeEntry, tool: ToolEntry): QuestionType {
  return {
    id: type.id,
    network: type.network,
    topic: type.topic,
    title: type.title.en,
    titles: type.title,
    examples: type.examples,
    keywords: type.keywords,
    inputs: type.inputs.map(inputOf),
    plan: [stepOf(type, tool)],
    ...(tool.aliases === undefined ? {} : { aliases: tool.aliases }),
    fields: fieldsOf(...type.fields),
    conclude: code.conclude,
    ...(code.refusals === undefined ? {} : { refusals: code.refusals }),
    profiles: type.profiles,
  };
}

/** The entry of the table under the key, if the table itself holds it. */
function ownEntry<T>(table: Readonly<Record<string, T>>, key: string): T | undefined {
  return Object.hasOwn(table, key) ? table[key] : undefined;
}

/** The first code or tool entry that no type of the file uses. */
function orphanOf(
  types: readonly CatalogType[],
  code: Readonly<Record<string, CodeEntry>>,
  tools: Readonly<Record<string, ToolEntry>>,
): string | undefined {
  const ids = new Set(types.map((type) => type.id));
  const names = new Set(types.map((type) => type.tool));
  const unused = [
    ...Object.keys(code).filter((id) => !ids.has(id)),
    ...Object.keys(tools).filter((tool) => !names.has(tool)),
  ];
  return unused[0];
}

/** The question types of one network, built from the file and the code of that network. */
export function catalogTypes(
  file: CatalogFile,
  network: NetworkId,
  code: Readonly<Record<string, CodeEntry>>,
  tools: Readonly<Record<string, ToolEntry>>,
): readonly QuestionType[] {
  const own = file.types.filter((type) => type.network === network);
  const built = own.map((type) => {
    const entry = ownEntry(code, type.id);
    if (entry === undefined) throw refusal(type.id, "no conclusion code");
    const tool = ownEntry(tools, type.tool);
    if (tool === undefined) throw refusal(type.id, "no tool entry");
    return typeOf(type, entry, tool);
  });
  const orphan = orphanOf(own, code, tools);
  if (orphan !== undefined) throw refusal(orphan, "no catalog type");
  return built;
}

/**
 * The tools of the types that their network's kit map does not hold, each once, in catalog order;
 * empty when every tool is there.
 */
export function missingTools(
  types: readonly QuestionType[],
  maps: Readonly<Record<NetworkId, Readonly<Record<string, unknown>>>>,
): readonly string[] {
  const missing = types.flatMap((type) =>
    type.plan.map(({ tool }) => tool).filter((tool) => !Object.hasOwn(maps[type.network], tool)),
  );
  return [...new Set(missing)];
}
