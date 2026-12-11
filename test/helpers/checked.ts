import type { InputKind } from "../../src/catalog/types.ts";

/** The `CheckResult` of a value that passes its kind's check. */
export const accepted = (value: string) => ({ ok: true as const, value });

/** The `CheckResult` of a value that fails its kind's check. */
export const refused = (kind: InputKind) => ({
  ok: false as const,
  reason: "format" as const,
  kind,
});

/**
 * A well-shaped XRPL address whose checksum fails: the last character of a valid one, replaced by
 * another of the same alphabet.
 */
export function withBadChecksum(address: string): string {
  const last = address.endsWith("x") ? "y" : "x";
  return `${address.slice(0, -1)}${last}`;
}
