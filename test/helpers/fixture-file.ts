import { readFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { toBase58 } from "./base58.ts";
import { solanaSignature } from "./secrets.ts";

// A recorded response holds `"<signature>"` where a transaction signature goes, and
// `"<address>"` where a public key goes, so that no key-shaped text sits in the repository.
// Each placeholder becomes one value, generated in memory once per process, so every read of a
// placeholder gets the same value.

const PLACEHOLDER = /<[a-z0-9-]{1,20}>/g;
const KNOWN_NAMES = ["signature", "address"] as const;

function isKnown(placeholder: string): boolean {
  const name = placeholder.slice(1, -1);
  return KNOWN_NAMES.some(
    (known) =>
      name === known ||
      (/^\d+$/.test(name.slice(known.length + 1)) && name.startsWith(`${known}-`)),
  );
}

/** A throwaway 32-byte public key in base58, never starting with a zero byte. */
function publicKey(): string {
  const bytes = randomBytes(32);
  bytes[0] = 1 + ((bytes[0] ?? 0) % 255);
  return toBase58(bytes);
}

const generated = new Map<string, string>();

function valueFor(placeholder: string): string {
  const known = generated.get(placeholder);
  if (known !== undefined) return known;
  const fresh = placeholder.startsWith("<address") ? publicKey() : solanaSignature();
  generated.set(placeholder, fresh);
  return fresh;
}

/** The parsed JSON of a recorded response file, each signature placeholder replaced. */
export function readFixture(url: URL): unknown {
  const text = readFileSync(url, "utf8");
  return JSON.parse(
    text.replace(PLACEHOLDER, (found) => (isKnown(found) ? valueFor(found) : found)),
  );
}

/** The generated value of a placeholder, the same one that `readFixture` puts in the file. */
export function fixtureAddress(placeholder: `<address${string}>`): string {
  return valueFor(placeholder);
}
