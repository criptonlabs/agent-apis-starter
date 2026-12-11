function leadingZeros(text: string, zeroCharacter: string): number {
  const first = text.split("").findIndex((character) => character !== zeroCharacter);
  return first === -1 ? text.length : first;
}

/**
 * The bytes of a base58 text over the given alphabet; undefined for a character outside it or
 * when the bytes would be more than `maxBytes`, which stops long texts early.
 */
export function decodeBase58(
  text: string,
  alphabet: string,
  maxBytes: number,
): Uint8Array | undefined {
  const values: ReadonlyMap<string, number> = new Map(
    alphabet.split("").map((character, index) => [character, index]),
  );
  const zeros = leadingZeros(text, alphabet.charAt(0));
  if (zeros > maxBytes) return undefined;
  const littleEndian: number[] = [];
  for (const character of text.split("")) {
    const value = values.get(character);
    if (value === undefined) return undefined;
    let carry = value;
    for (let i = 0; i < littleEndian.length; i++) {
      carry += (littleEndian[i] ?? 0) * 58;
      littleEndian[i] = carry % 256;
      carry = Math.floor(carry / 256);
    }
    for (; carry > 0; carry = Math.floor(carry / 256)) littleEndian.push(carry % 256);
    if (zeros + littleEndian.length > maxBytes) return undefined;
  }
  return Uint8Array.from([...new Array<number>(zeros).fill(0), ...littleEndian.toReversed()]);
}
