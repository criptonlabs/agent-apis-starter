import { kitErrorJson } from "./kit-error.ts";

const CREDITS_PAGE = "https://api.criptonlabs.com/credits";

const QUOTA_INVITATION = `The free daily quota is spent. To go on now with pnpm agent, pay per call (see "Pay per call" in README.md), or buy prepaid credits at ${CREDITS_PAGE} and set CRIPTON_TIER=pro and CRIPTON_CREDITS_TOKEN in .env. Or wait until 00:00 UTC.`;

const CREDITS_INVITATION = `Your prepaid credits have run out or expired. Buy more at ${CREDITS_PAGE} and put any new token in CRIPTON_CREDITS_TOKEN in .env, or pay per call (see "Pay per call" in README.md).`;

const SPENT_CREDITS_REASONS: readonly string[] = ["credits_insufficient", "credits_expired"];

export interface Refusal {
  readonly code: string;
  readonly details: unknown;
}

/** A property of any value, read by shape. */
function field(value: unknown, key: string): unknown {
  return typeof value === "object" && value !== null ? Reflect.get(value, key) : undefined;
}

/** The error's code and details: a tool error carries them in `json`, a kit client error in `toJSON()`. */
export function refusalOf(error: unknown): Refusal | undefined {
  const json = field(error, "json") ?? kitErrorJson(error);
  const code = field(json, "code");
  return typeof code === "string" ? { code, details: field(json, "details") } : undefined;
}

/** True when the details have the shape of a kit refusal: a `reasons` list, or a `quote` object. A payment error with the same code has neither. */
export function isKitRefusal({ details }: Refusal): boolean {
  const quote = field(details, "quote");
  return Array.isArray(field(details, "reasons")) || (typeof quote === "object" && quote !== null);
}

/** The daily quota's refusal carries the offer with a top-up URL; the per-minute one does not. */
function isQuotaRefusal({ code, details }: Refusal): boolean {
  return (
    code === "rate-limited" && typeof field(field(details, "prepaidOffer"), "topupUrl") === "string"
  );
}

function isSpentCredits({ details }: Refusal): boolean {
  const reason = field(details, "reason");
  return typeof reason === "string" && SPENT_CREDITS_REASONS.includes(reason);
}

/** A fixed line that tells how to go on after the daily quota or the prepaid credits ran out; nothing of the error is printed. */
export function payInvitation(error: unknown): string | undefined {
  const refusal = refusalOf(error);
  if (refusal === undefined) return undefined;
  if (isSpentCredits(refusal)) return CREDITS_INVITATION;
  return isQuotaRefusal(refusal) ? QUOTA_INVITATION : undefined;
}
