import { generateKeyPairSync, randomBytes } from "node:crypto";
import { PAY_ASSET_MINTS } from "@criptonlabs/agent-apis-solana";
import { RLUSD_CURRENCY_HEX, RLUSD_ISSUER } from "@criptonlabs/agent-apis-xrpl";
import { Wallet } from "xrpl";
import { seen } from "./agent-run.ts";
import type { Answer, Routes } from "./agent-run.ts";
import { toBase58 } from "./base58.ts";

// Offers in the API's x402 v2 shapes, with the official assets, made-up amounts and receivers
// generated in memory for each test; nothing here is written, logged or funded.

export const XRPL_MAINNET = "xrpl:0";
export const SOLANA_MAINNET = "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp";

function toHeader(value: object): string {
  return Buffer.from(JSON.stringify(value)).toString("base64");
}

/** A throwaway Solana public key in base58. */
function solanaPublicKey(): string {
  const jwk = generateKeyPairSync("ed25519").publicKey.export({ format: "jwk" });
  return toBase58(Buffer.from(jwk.x ?? "", "base64url"));
}

/** The answer to a signed payment that settled on `network`: the data and its receipt. */
export function settled(data: object, network = XRPL_MAINNET): Answer {
  const receipt = { success: true, transaction: randomBytes(32).toString("hex"), network };
  return () => Response.json(data, { headers: { "payment-response": toHeader(receipt) } });
}

/** A paid route: the 402 with `offer`, then the answer of `paid` to a signed payment. */
function paidRoute(url: string, offer: object, paid: Answer): Routes {
  const { pathname } = new URL(url);
  const required = { x402Version: 2, resource: { url }, accepts: [offer] };
  const problem = {
    type: "https://api.criptonlabs.com/errors/payment-required.md",
    title: "Payment Required",
    status: 402,
    detail: "A valid payment is required.",
    instance: pathname,
  };
  const offered = (): Response =>
    Response.json(problem, {
      status: 402,
      headers: {
        "content-type": "application/problem+json",
        "payment-required": toHeader(required),
      },
    });
  return {
    [url]: (request) => (request.headers.has("payment-signature") ? paid(request) : offered()),
  };
}

/** A route paid in RLUSD on the XRPL mainnet, `amount` a decimal. */
export function xrplPaidRoute(url: string, paid: Answer, amount: string): Routes {
  const offer = {
    scheme: "exact",
    network: XRPL_MAINNET,
    asset: RLUSD_CURRENCY_HEX,
    amount,
    payTo: Wallet.generate().classicAddress,
    maxTimeoutSeconds: 60,
    extra: {
      issuer: RLUSD_ISSUER.mainnet,
      areFeesSponsored: false,
      sourceTag: 1,
      invoiceId: `x402:${new URL(url).pathname}`,
    },
  };
  return paidRoute(url, offer, paid);
}

/** A route paid in USDC on the Solana mainnet, `atomicAmount` in the mint's base units. */
export function solanaPaidRoute(url: string, paid: Answer, atomicAmount: string): Routes {
  const offer = {
    scheme: "exact",
    network: SOLANA_MAINNET,
    asset: PAY_ASSET_MINTS.USDC.mainnet,
    amount: atomicAmount,
    payTo: solanaPublicKey(),
    maxTimeoutSeconds: 60,
    extra: { feePayer: solanaPublicKey() },
  };
  return paidRoute(url, offer, paid);
}

/** The requests sent with a signed payment, to any route or to one path. */
export function signedRequests(path?: string): Request[] {
  return seen.requests.filter(
    ({ url, headers }) =>
      headers.has("payment-signature") && (path === undefined || new URL(url).pathname === path),
  );
}
