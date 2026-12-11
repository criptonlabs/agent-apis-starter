import { randomBytes } from "node:crypto";

const ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

/** The base58 text of bytes over the Bitcoin alphabet, which Solana uses. */
export function toBase58(bytes: Uint8Array): string {
  const digits: number[] = [];
  for (const byte of bytes) {
    let carry = byte;
    for (let i = 0; i < digits.length; i++) {
      carry += (digits[i] ?? 0) * 256;
      digits[i] = carry % 58;
      carry = Math.floor(carry / 58);
    }
    for (; carry > 0; carry = Math.floor(carry / 58)) digits.push(carry % 58);
  }
  const first = bytes.findIndex((byte) => byte !== 0);
  const zeros = first === -1 ? bytes.length : first;
  const body = digits.toReversed().map((digit) => ALPHABET.charAt(digit));
  return "1".repeat(zeros) + body.join("");
}

/** The base58 text of a throwaway value of `length` random bytes, never starting with a zero byte. */
export function randomBase58(length: number): string {
  const bytes = randomBytes(length);
  bytes[0] = 1 + ((bytes[0] ?? 0) % 255);
  return toBase58(bytes);
}
