import { z } from "zod";
import type { InputKind, ProfileId } from "./types.ts";

/** Every input kind, each once: a kind that is missing here or not in `InputKind` is a type error. */
const KIND_FLAGS = {
  "xrpl-address": true,
  "solana-address": true,
  "xrpl-asset": true,
  "xrpl-asset-or-mpt": true,
  "solana-mint": true,
  "solana-mint-or-sol": true,
  "xrpl-currency": true,
  decimal: true,
  digits: true,
  integer: true,
  boolean: true,
  hex64: true,
  hex48: true,
  "base58-signature": true,
  "base58-32": true,
  word: true,
} satisfies Record<InputKind, true>;

/** Every profile id, each once: a profile that is missing here or not in `ProfileId` is a type error. */
const PROFILE_FLAGS = {
  general: true,
  analyst: true,
  market: true,
  payments: true,
  stablecoins: true,
  operations: true,
  verification: true,
} satisfies Record<ProfileId, true>;

const KINDS = Object.keys(KIND_FLAGS) as [InputKind, ...InputKind[]];
const PROFILES = Object.keys(PROFILE_FLAGS) as [ProfileId, ...ProfileId[]];

const NETWORKS = ["xrpl", "solana"] as const;

const TOPIC_ID = /^[a-z][a-z0-9-]{0,31}$/;
const TYPE_ID = /^(xrpl|solana)\.[a-z][a-z0-9_]{0,47}$/;
const TOOL_NAME = /^(xrpl|solana)_[a-z0-9_]{1,63}$/;
const INPUT_NAME = /^[a-z][A-Za-z0-9]{0,31}$/;
const PATH_SEGMENT = /^[A-Za-z_][A-Za-z0-9_]*(\[\])?$/;
/** With the `u` flag, `\p{Cs}` matches only a lone surrogate: text that is not well formed. */
const HIDDEN = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Bidi_Control}\p{Co}\p{Cn}\p{Cs}]/u;

/** What is wrong with the text under the text rule, or nothing; it never holds the text. */
export function textProblem(value: string): string | undefined {
  if (value !== value.normalize("NFC")) return "Text must be in NFC form";
  if (HIDDEN.test(value)) return "Text must hold no control, hidden or unassigned character";
  if (value !== value.trim()) return "Text must not start or end with whitespace";
  return undefined;
}

/** A string of up to `max` characters that obeys the text rule. */
export const text = (max: number) =>
  z
    .string()
    .max(max)
    .check((payload) => {
      const message = textProblem(payload.value);
      if (message !== undefined) {
        payload.issues.push({ code: "custom", input: payload.value, message });
      }
    });

const localized = (max: number) => z.strictObject({ en: text(max), es: text(max) });

const fieldPath = text(96).refine(
  (path) => path.split(".").every((segment) => PATH_SEGMENT.test(segment)),
  { message: "Field path must be dotted names, each optionally ending in []" },
);

const inputName = z.string().regex(INPUT_NAME);

const input = z.strictObject({
  name: inputName,
  kind: z.enum(KINDS),
  required: z.boolean(),
  description: localized(160),
});

const conversionNames = z.array(inputName).max(16).optional();

const conversions = z.strictObject({
  numbers: conversionNames,
  lists: conversionNames,
  booleans: conversionNames,
  blockhashes: conversionNames,
});

const topic = z.strictObject({
  id: z.string().regex(TOPIC_ID),
  title: localized(120),
});

interface Problem {
  readonly path: readonly (string | number)[];
  readonly message: string;
}

/** The network is the prefix of the id and of the tool. */
function prefixProblems(type: {
  readonly id: string;
  readonly network: string;
  readonly tool: string;
}): readonly Problem[] {
  const found: Problem[] = [];
  if (!type.id.startsWith(`${type.network}.`)) {
    found.push({ path: ["network"], message: "Network must be the prefix of the id" });
  }
  if (!type.tool.startsWith(`${type.network}_`)) {
    found.push({ path: ["tool"], message: "Tool must start with the network" });
  }
  return found;
}

/** The index of each item whose key was seen before. */
function repeatedAt<T>(items: readonly T[], keyOf: (item: T) => string): readonly number[] {
  const seen = new Set<string>();
  return items.flatMap((item, index) => {
    const key = keyOf(item);
    if (seen.has(key)) return [index];
    seen.add(key);
    return [];
  });
}

/** Conversions name declared inputs only. */
function conversionProblems(
  declared: ReadonlySet<string>,
  conversionsOf: Readonly<Record<string, readonly string[] | undefined>>,
): readonly Problem[] {
  return Object.entries(conversionsOf).flatMap(([key, names]) =>
    (names ?? []).flatMap((name, index) =>
      declared.has(name)
        ? []
        : [
            {
              path: ["conversions", key, index],
              message: "Conversions must name declared inputs",
            },
          ],
    ),
  );
}

function typeProblems(type: {
  readonly id: string;
  readonly network: string;
  readonly tool: string;
  readonly profiles: readonly string[];
  readonly inputs: readonly { readonly name: string }[];
  readonly conversions?: Readonly<Record<string, readonly string[] | undefined>> | undefined;
}): readonly Problem[] {
  const names = new Set(type.inputs.map((item) => item.name));
  return [
    ...prefixProblems(type),
    ...repeatedAt(type.profiles, (item) => item).map((index) => ({
      path: ["profiles", index],
      message: "Profiles must be unique within a type",
    })),
    ...repeatedAt(type.inputs, (item) => item.name).map((index) => ({
      path: ["inputs", index, "name"],
      message: "Input names must be unique within a type",
    })),
    ...conversionProblems(names, type.conversions ?? {}),
  ];
}

const catalogType = z
  .strictObject({
    id: z.string().regex(TYPE_ID),
    network: z.enum(NETWORKS),
    topic: z.string().regex(TOPIC_ID),
    profiles: z.array(z.enum(PROFILES)).min(1).max(7),
    title: localized(120),
    examples: z.strictObject({
      en: z.array(text(160)).min(1).max(5),
      es: z.array(text(160)).min(1).max(5),
    }),
    keywords: z.strictObject({
      en: z.array(text(40)).max(24),
      es: z.array(text(40)).max(24),
    }),
    tool: z.string().regex(TOOL_NAME),
    inputs: z.array(input).max(16),
    conversions: conversions.optional(),
    fields: z.array(fieldPath).max(24),
  })
  .check((payload) => {
    for (const { path, message } of typeProblems(payload.value)) {
      payload.issues.push({ code: "custom", input: payload.value, path: [...path], message });
    }
  });

/** Ids that repeat and topics that are not listed, as problems of the file. */
function fileProblems(file: {
  readonly issued_at: string;
  readonly expires_at: string;
  readonly topics: readonly { readonly id: string }[];
  readonly types: readonly { readonly id: string; readonly topic: string }[];
}): readonly Problem[] {
  const listed = new Set(file.topics.map((item) => item.id));
  return [
    ...repeatedAt(file.topics, (item) => item.id).map((index) => ({
      path: ["topics", index, "id"],
      message: "Topic ids must be unique",
    })),
    ...repeatedAt(file.types, (item) => item.id).map((index) => ({
      path: ["types", index, "id"],
      message: "Type ids must be unique",
    })),
    ...file.types.flatMap((item, index) =>
      listed.has(item.topic)
        ? []
        : [{ path: ["types", index, "topic"], message: "Topic must be listed in topics" }],
    ),
    ...expiryProblems(file),
  ];
}

/** The expiry comes after the issue date; the clock is never read. */
function expiryProblems(file: {
  readonly issued_at: string;
  readonly expires_at: string;
}): readonly Problem[] {
  const issued = Date.parse(file.issued_at);
  const expires = Date.parse(file.expires_at);
  if (expires > issued) return [];
  return [{ path: ["expires_at"], message: "Expiry must be after the issue date" }];
}

/** The question catalog of the shared shape `question-catalog/1`; every object refuses unknown members. */
export const catalogSchema = z
  .strictObject({
    schema: z.literal("question-catalog/1"),
    version: z.int().min(1),
    issued_at: z.iso.datetime(),
    expires_at: z.iso.datetime(),
    topics: z.array(topic).max(32),
    types: z.array(catalogType).max(256),
  })
  .check((payload) => {
    for (const { path, message } of fileProblems(payload.value)) {
      payload.issues.push({ code: "custom", input: payload.value, path: [...path], message });
    }
  });

export type CatalogFile = z.output<typeof catalogSchema>;
export type CatalogType = CatalogFile["types"][number];
