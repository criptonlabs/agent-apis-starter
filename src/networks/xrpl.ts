import { createHash } from "node:crypto";
import { RLUSD_CURRENCY_HEX, RLUSD_ISSUER, createXrplAgentKit } from "@criptonlabs/agent-apis-xrpl";
import { createCriptonXrplTools } from "@criptonlabs/agent-apis-xrpl/ai-sdk";
import { decodeBase58 } from "./base58.ts";
import type { NetworkAdapter } from "./types.ts";

const ALPHABET = "rpshnaf39wBUDNEGHJKLM4PQRST7VWXYZ2bcdeCg65jkm8oFqi1tuvAxyz";
const CHECKSUM_LENGTH = 4;
const ADDRESS_LENGTH = 1 + 20 + CHECKSUM_LENGTH;

/** The names of the currencies that payments use, by the asset that a receipt gives. */
const CURRENCY_NAMES: ReadonlyMap<string, string> = new Map([
  [RLUSD_CURRENCY_HEX, "RLUSD"],
  [`${RLUSD_CURRENCY_HEX}.${RLUSD_ISSUER.mainnet}`, "RLUSD"],
]);

function doubleSha256(bytes: Uint8Array): Buffer {
  const first = createHash("sha256").update(bytes).digest();
  return createHash("sha256").update(first).digest();
}

/** True for a classic address: version 0, 20 bytes of account and the first 4 bytes of the hash. */
function isClassicAddress(text: string): boolean {
  const bytes = decodeBase58(text, ALPHABET, ADDRESS_LENGTH);
  if (bytes?.length !== ADDRESS_LENGTH || bytes[0] !== 0) return false;
  const body = bytes.subarray(0, ADDRESS_LENGTH - CHECKSUM_LENGTH);
  const checksum = Buffer.from(bytes.subarray(ADDRESS_LENGTH - CHECKSUM_LENGTH));
  return doubleSha256(body).subarray(0, CHECKSUM_LENGTH).equals(checksum);
}

/** The version bytes of a family seed: secp256k1 and ed25519. */
const SEED_VERSIONS: readonly (readonly number[])[] = [[0x21], [0x01, 0xe1, 0x4b]];
const SEED_BYTES = 16;

/** True for an XRPL family seed: its version bytes, 16 bytes of entropy and a checksum. */
function isFamilySeed(text: string): boolean {
  const bytes = decodeBase58(text, ALPHABET, 3 + SEED_BYTES + CHECKSUM_LENGTH);
  if (bytes === undefined) return false;
  const body = bytes.subarray(0, bytes.length - CHECKSUM_LENGTH);
  const checksum = Buffer.from(bytes.subarray(bytes.length - CHECKSUM_LENGTH));
  const versioned = SEED_VERSIONS.some(
    (version) =>
      body.length === version.length + SEED_BYTES &&
      version.every((byte, index) => body[index] === byte),
  );
  return versioned && doubleSha256(body).subarray(0, CHECKSUM_LENGTH).equals(checksum);
}

const HEX_64 = /^[0-9a-fA-F]{64}$/;
const HEX_48 = /^[0-9a-fA-F]{48}$/;
const HEX_40 = /^[0-9a-fA-F]{40}$/;
/** The kit's 3-character code: letters, digits and `?!@#$%^&*<>(){}[]|`. */
const CODE_3 = /^[A-Za-z0-9?!@#$%^&*<>(){}[\]|]{3}$/;
/** The 40-hex form of the code XRP, which the kit refuses as an issued code. */
const XRP_HEX = "0000000000000000000000005852500000000000";

/** An issued currency code as the kit takes it: 3 characters other than XRP, or 40 hex characters. */
const isIssuedCode = (code: string): boolean =>
  (code !== "XRP" && CODE_3.test(code)) || (HEX_40.test(code) && code.toUpperCase() !== XRP_HEX);

/** True for `XRP` and for `CODE.issuer` with an issued code and a classic address. */
function isAsset(text: string): boolean {
  if (text === "XRP") return true;
  const [code = "", issuer = "", ...extra] = text.split(".");
  return extra.length === 0 && isIssuedCode(code) && isClassicAddress(issuer);
}

/** The XRP Ledger. */
export const xrpl: NetworkAdapter = {
  id: "xrpl",
  name: "XRP Ledger",
  routePrefix: "/v1/xrpl/",
  currencies: ["RLUSD"],
  assets: { RLUSD: `${RLUSD_CURRENCY_HEX}.${RLUSD_ISSUER.mainnet}` },
  assetName: (asset) => CURRENCY_NAMES.get(asset) ?? asset,
  isAddress: isClassicAddress,
  isSecretKey: isFamilySeed,
  formats: {
    "xrpl-address": isClassicAddress,
    hex64: (text) => HEX_64.test(text),
    hex48: (text) => HEX_48.test(text),
    "xrpl-asset": isAsset,
  },
  // The kit reads its own CRIPTON_* settings from the environment.
  tools: (options) => createCriptonXrplTools(undefined, options),
  // A kit with no configuration reads no environment: free tier, no wallet.
  quickstart: () => createXrplAgentKit().data.fee(),
};
