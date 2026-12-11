import { createPrivateKey, createPublicKey } from "node:crypto";
import { PAY_ASSET_MINTS, createSolanaAgentKit } from "@criptonlabs/agent-apis-solana";
import { createCriptonSolanaTools } from "@criptonlabs/agent-apis-solana/ai-sdk";
import { decodeBase58 } from "./base58.ts";
import type { NetworkAdapter } from "./types.ts";

const ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const ADDRESS_BYTES = 32;
const SIGNATURE_BYTES = 64;

/** The names of the currencies that payments use, by the mint that a receipt gives. */
const CURRENCY_NAMES: ReadonlyMap<string, string> = new Map(
  Object.entries(PAY_ASSET_MINTS).flatMap(([asset, mints]) =>
    Object.values(mints).map((mint): [string, string] => [mint, asset]),
  ),
);

const hasBytes = (length: number) => (text: string) =>
  decodeBase58(text, ALPHABET, length)?.length === length;

const isAddress = hasBytes(ADDRESS_BYTES);

/** The PKCS #8 header of an Ed25519 private key, before its 32-byte seed. */
const ED25519_PKCS8 = Buffer.from("302e020100300506032b657004220420", "hex");

/** The Ed25519 public key of a 32-byte seed. */
function publicKeyOf(seed: Uint8Array): Buffer {
  const key = createPrivateKey({
    key: Buffer.concat([ED25519_PKCS8, seed]),
    format: "der",
    type: "pkcs8",
  });
  return Buffer.from(createPublicKey(key).export({ format: "jwk" }).x ?? "", "base64url");
}

/** A 64-byte secret key: a seed followed by its public key, unlike a signature. */
function isSecretKey(text: string): boolean {
  const bytes = decodeBase58(text, ALPHABET, SIGNATURE_BYTES);
  if (bytes?.length !== SIGNATURE_BYTES) return false;
  return publicKeyOf(bytes.subarray(0, 32)).equals(bytes.subarray(32));
}

/** Solana. */
export const solana: NetworkAdapter = {
  id: "solana",
  name: "Solana",
  routePrefix: "/v1/solana/",
  currencies: ["USDC", "EURC"],
  assets: { USDC: PAY_ASSET_MINTS.USDC.mainnet, EURC: PAY_ASSET_MINTS.EURC.mainnet },
  assetName: (asset) => CURRENCY_NAMES.get(asset) ?? asset,
  isAddress,
  isSecretKey,
  formats: {
    "solana-address": isAddress,
    "solana-mint": isAddress,
    "base58-signature": (text) => hasBytes(SIGNATURE_BYTES)(text) && !isSecretKey(text),
  },
  // The kit reads its own CRIPTON_* settings from the environment.
  tools: (options) => createCriptonSolanaTools(undefined, options),
  // A kit with no configuration reads no environment: free tier, no wallet.
  quickstart: () => createSolanaAgentKit().data.health(),
};
