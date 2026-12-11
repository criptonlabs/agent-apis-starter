import { generateKeyPairSync, randomBytes, sign } from "node:crypto";
import { ECDSA, Wallet } from "xrpl";
import { toBase58 } from "./base58.ts";

// Every value here is generated in memory at run time, never written, logged or funded.

/** The 32-byte seed and the 32-byte public key of a throwaway ed25519 key pair. */
function ed25519Pair(): { seed: Buffer; publicKey: Buffer; sign: (data: Buffer) => Buffer } {
  const { privateKey } = generateKeyPairSync("ed25519");
  const jwk = privateKey.export({ format: "jwk" });
  return {
    seed: Buffer.from(jwk.d ?? "", "base64url"),
    publicKey: Buffer.from(jwk.x ?? "", "base64url"),
    sign: (data) => sign(null, data, privateKey),
  };
}

/** A Solana secret key: the 64 bytes of seed and public key, in base58 and as a JSON array. */
export function solanaSecretKey(): { base58: string; jsonArray: string } {
  const { seed, publicKey } = ed25519Pair();
  const bytes = Buffer.concat([seed, publicKey]);
  return { base58: toBase58(bytes), jsonArray: JSON.stringify([...bytes]) };
}

/** A real 64-byte ed25519 signature in base58, as a Solana transaction signature is shown. */
export function solanaSignature(): string {
  return toBase58(ed25519Pair().sign(randomBytes(32)));
}

/** The family seed of a throwaway XRPL wallet of the given algorithm. */
export function xrplSeed(algorithm: "secp256k1" | "ed25519"): string {
  const { seed } = Wallet.generate(algorithm === "ed25519" ? ECDSA.ed25519 : ECDSA.secp256k1);
  return seed ?? "";
}

/** An LLM key in the shape of an OpenRouter key, made of random bytes. */
export function fakeOpenRouterKey(): string {
  return ["sk", "or", "v1", randomBytes(32).toString("hex")].join("-");
}
