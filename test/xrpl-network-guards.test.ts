import { createHash, randomBytes } from "node:crypto";
import { describe, expect, it } from "vite-plus/test";
import { Wallet } from "xrpl";
import { xrpl } from "../src/networks/xrpl.ts";

const XRPL_ALPHABET = "rpshnaf39wBUDNEGHJKLM4PQRST7VWXYZ2bcdeCg65jkm8oFqi1tuvAxyz";

/** The base58 text of bytes over the XRPL alphabet. */
function toXrplBase58(bytes: Uint8Array): string {
  let value = BigInt(`0x${Buffer.from(bytes).toString("hex")}`);
  let text = "";
  for (; value > 0n; value /= 58n) text = XRPL_ALPHABET.charAt(Number(value % 58n)) + text;
  const zeros = bytes.findIndex((byte) => byte !== 0);
  return XRPL_ALPHABET.charAt(0).repeat(zeros === -1 ? bytes.length : zeros) + text;
}

const checksumOf = (body: Uint8Array): Buffer =>
  createHash("sha256").update(createHash("sha256").update(body).digest()).digest().subarray(0, 4);

/** A family seed built in memory from its version bytes and random entropy; `broken` flips its checksum. */
function seedText(version: readonly number[], broken: boolean): string {
  const body = Buffer.concat([Buffer.from(version), randomBytes(16)]);
  const checksum = Buffer.from(checksumOf(body));
  if (broken) checksum[0] = 255 - (checksum[0] ?? 0);
  return toXrplBase58(Buffer.concat([body, checksum]));
}

describe("XRPL family seed check", () => {
  it.each([
    { name: "secp256k1", version: [0x21] },
    { name: "ed25519", version: [0x01, 0xe1, 0x4b] },
  ])("takes a $name seed only when its checksum matches", ({ version }) => {
    expect(xrpl.isSecretKey?.(seedText(version, false))).toBe(true);
    expect(xrpl.isSecretKey?.(seedText(version, true))).toBe(false);
  });
});

describe("XRPL asset check", () => {
  const asset = (code: string): boolean | undefined =>
    xrpl.formats["xrpl-asset"]?.(`${code}.${Wallet.generate().classicAddress}`);

  it.each(["AZ9", "az0", "?!@", "#$%", "^&*", "<>(", "){}", "[]|"])(
    "takes the 3-character code %j",
    (code) => {
      expect(asset(code)).toBe(true);
    },
  );

  it.each(["XRP", "AB", "ABCD", "A-B", "A B", "A_B", "A~B", "A\\B"])(
    "refuses the 3-character code %j",
    (code) => {
      expect(asset(code)).toBe(false);
    },
  );

  it("refuses a 40-character code that is not all hex", () => {
    const issuer = Wallet.generate().classicAddress;
    const hexCode = randomBytes(20).toString("hex");

    expect(xrpl.formats["xrpl-asset"]?.(`${hexCode}.${issuer}`)).toBe(true);
    expect(xrpl.formats["xrpl-asset"]?.(`x${hexCode.slice(1)}.${issuer}`)).toBe(false);
  });
});
