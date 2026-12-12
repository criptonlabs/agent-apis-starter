/**
 * Test-only ES256 signer for question catalog JWS bodies, trimmed from the SDK's
 * `packages/core/tests/support/catalog-signer.ts`.
 *
 * Keys are generated with WebCrypto at run time and live in memory only; no private key is ever
 * written to a file. The signature covers the exact `protected` and `payload` text served
 * (RFC 7515 5.1), and the `kid` is the RFC 7638 thumbprint of the public key.
 */

/** A pinned key as the SDK takes it (`pinned-keys.ts`): `kty`, `crv`, `x` and `y` only. */
export interface PublicCatalogJwk {
  readonly kty: "EC";
  readonly crv: "P-256";
  readonly x: string;
  readonly y: string;
}

export interface TestCatalogKey {
  readonly privateKey: CryptoKey;
  readonly publicJwk: PublicCatalogJwk;
  readonly kid: string;
}

const encoder = new TextEncoder();

function base64url(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("base64url");
}

function base64urlText(text: string): string {
  return base64url(encoder.encode(text));
}

/** RFC 7638 3.2 thumbprint: SHA-256 of the required members in lexicographic order, base64url. */
async function thumbprint(jwk: { readonly x: string; readonly y: string }): Promise<string> {
  const members = `{"crv":"P-256","kty":"EC","x":"${jwk.x}","y":"${jwk.y}"}`;
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(members));
  return base64url(new Uint8Array(digest));
}

export async function generateCatalogKey(): Promise<TestCatalogKey> {
  const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
    "sign",
    "verify",
  ]);
  const exported = await crypto.subtle.exportKey("jwk", pair.publicKey);
  const publicJwk: PublicCatalogJwk = {
    kty: "EC",
    crv: "P-256",
    x: String(exported.x),
    y: String(exported.y),
  };
  return { privateKey: pair.privateKey, publicJwk, kid: await thumbprint(publicJwk) };
}

/** The compact protected header the API signer emits: `alg`, `typ`, `kid`, in that order. */
function compactHeader(kid: string): string {
  return JSON.stringify({ alg: "ES256", typ: "question-catalog+jws", kid });
}

/** The flattened JSON serialization of `payloadText`, signed with a raw `r || s` signature. */
export async function signCatalog(key: TestCatalogKey, payloadText: string): Promise<string> {
  const protectedSegment = base64urlText(compactHeader(key.kid));
  const payloadSegment = base64urlText(payloadText);
  const input = encoder.encode(`${protectedSegment}.${payloadSegment}`);
  const signature = await crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" },
    key.privateKey,
    input,
  );
  return JSON.stringify({
    protected: protectedSegment,
    payload: payloadSegment,
    signature: base64url(new Uint8Array(signature)),
  });
}
