import { readFileSync } from "node:fs";
import { PAY_ASSET_MINTS } from "@criptonlabs/agent-apis-solana";
import { RLUSD_CURRENCY_HEX, RLUSD_ISSUER } from "@criptonlabs/agent-apis-xrpl";
import { describe, expect, it } from "vite-plus/test";
import { required } from "../src/catalog/types.ts";
import type { InputKind } from "../src/catalog/types.ts";
import { NETWORKS } from "../src/networks/index.ts";
import { checkedInput } from "../src/resolve/inputs.ts";
import { accepted, refused, withBadChecksum } from "./helpers/checked.ts";

const HEX16 = "0123456789ABCDEF";
// A valid, well-known classic address (the D3 example); its bad-checksum twin is derived from it.
const XRPL_EXAMPLE = "rHb9CJAWyB4rj91VRWn96DkukG4bwdtyTh";
const RLUSD = `${RLUSD_CURRENCY_HEX}.${RLUSD_ISSUER.mainnet}`;
const USDC = PAY_ASSET_MINTS.USDC.mainnet;

interface Row {
  readonly kind: InputKind;
  /** The D3 example. */
  readonly example: string;
  /** What the kind's check gives for the example: the mapped value for the asset-name kinds. */
  readonly value: string;
  /** A value the kind refuses, of a shape a looser check would take. */
  readonly wrong: string;
}

const ROWS: readonly Row[] = [
  {
    kind: "xrpl-address",
    example: XRPL_EXAMPLE,
    value: XRPL_EXAMPLE,
    wrong: withBadChecksum(XRPL_EXAMPLE),
  },
  { kind: "solana-address", example: "1".repeat(32), value: "1".repeat(32), wrong: "nope" },
  { kind: "xrpl-asset", example: "RLUSD", value: RLUSD, wrong: "nope" },
  { kind: "xrpl-asset-or-mpt", example: "XRP", value: "XRP", wrong: "nope" },
  { kind: "solana-mint", example: "USDC", value: USDC, wrong: "nope" },
  { kind: "solana-mint-or-sol", example: "SOL", value: "SOL", wrong: "nope" },
  { kind: "xrpl-currency", example: "RLUSD", value: RLUSD_CURRENCY_HEX, wrong: "nope" },
  { kind: "decimal", example: "12.5", value: "12.5", wrong: "1e5" },
  { kind: "digits", example: "1000000", value: "1000000", wrong: "1.5" },
  { kind: "integer", example: "10", value: "10", wrong: "9007199254740992" },
  { kind: "boolean", example: "true", value: "true", wrong: "yes" },
  { kind: "hex64", example: HEX16.repeat(4), value: HEX16.repeat(4), wrong: HEX16.repeat(4) + "0" },
  { kind: "hex48", example: HEX16.repeat(3), value: HEX16.repeat(3), wrong: HEX16.repeat(3) + "0" },
  {
    kind: "base58-signature",
    example: "1".repeat(64),
    value: "1".repeat(64),
    wrong: "1".repeat(63),
  },
  { kind: "base58-32", example: "1".repeat(32), value: "1".repeat(32), wrong: "1".repeat(31) },
  { kind: "word", example: "marker", value: "marker", wrong: "two words" },
];

const specOf = (kind: InputKind) => required("value", kind, "A value");

describe("checkedInput gives a reason", () => {
  it("has one row for each kind of the message catalog, no more and no fewer", () => {
    const file: { en: { format: Record<string, unknown> } } = JSON.parse(
      readFileSync(`${import.meta.dirname}/../src/dialogue/messages.json`, "utf8"),
    );

    expect(ROWS.map(({ kind }) => kind).toSorted()).toEqual(Object.keys(file.en.format).toSorted());
  });

  it.each(ROWS)("$kind: the example is ok, with the value the kind takes", (row) => {
    expect(checkedInput(specOf(row.kind), row.example, NETWORKS)).toEqual(accepted(row.value));
  });

  it.each(ROWS)("$kind: a wrong value is refused with its format", (row) => {
    expect(checkedInput(specOf(row.kind), row.wrong, NETWORKS)).toEqual(refused(row.kind));
  });

  it("keeps SOL as SOL", () => {
    expect(checkedInput(specOf("solana-mint-or-sol"), "SOL", NETWORKS)).toEqual(accepted("SOL"));
  });

  it("refuses a well-shaped address with a bad checksum, as a format failure", () => {
    const result = checkedInput(specOf("xrpl-address"), withBadChecksum(XRPL_EXAMPLE), NETWORKS);

    expect(result).toEqual({ ok: false, reason: "format", kind: "xrpl-address" });
    expect(JSON.stringify(result)).not.toContain(withBadChecksum(XRPL_EXAMPLE));
  });
});
