import type { ResponseMode } from "../engine/modes.ts";
import { NETWORKS } from "../networks/index.ts";
import { shortened } from "../printable.ts";
import { secretNamed } from "../resolve/question-check.ts";
import type { ProfileId, QuestionType } from "./types.ts";

/** The profiles, in the order that the set-up menu lists them. */
export const PROFILES: readonly ProfileId[] = [
  "general",
  "analyst",
  "market",
  "payments",
  "stablecoins",
  "operations",
  "verification",
];

/** What each profile shows after the conclusion, unless `--mode` says otherwise. */
export const DEFAULT_MODES: Readonly<Record<ProfileId, ResponseMode>> = {
  general: "balanced",
  analyst: "extended",
  market: "balanced",
  payments: "balanced",
  stablecoins: "balanced",
  operations: "minimal",
  verification: "balanced",
};

/** One line for each profile, shown by `pnpm configure`. */
export const PROFILE_DESCRIPTIONS: Readonly<Record<ProfileId, string>> = {
  general: "Every question type on both networks.",
  analyst: "Accounts, tokens, transactions, AMM pools and network state.",
  market: "XRP Ledger order books, DEX quotes, slippage, paths and arbitrage.",
  payments: "Payment readiness, fees, unsigned payments and payment checks.",
  stablecoins: "Stablecoin registry checks, pegs, liquidity stress, supply and FX basis.",
  operations: "Network health and its history, the latest ledger or slot, and fees.",
  verification: "Payment checks, address kinds, domain access, token hygiene and expiry.",
};

/** The profile with this id, if there is one. */
export function profileOf(id: string | undefined): ProfileId | undefined {
  return PROFILES.find((profile) => profile === id);
}

/** The types that list the profile, in catalog order. */
export function profileTypes(
  profile: ProfileId,
  types: readonly QuestionType[],
): readonly QuestionType[] {
  return types.filter(({ profiles }) => profiles.includes(profile));
}

/** The profile of `AGENT_PROFILE`: unset or empty is `general`; any other value must be a profile. */
export function readProfile(
  env: Readonly<Record<string, string | undefined>>,
  llmKey?: string,
):
  | { readonly ok: true; readonly profile: ProfileId }
  | { readonly ok: false; readonly message: string } {
  const value = env.AGENT_PROFILE;
  if (value === undefined || value === "") return { ok: true, profile: "general" };
  const profile = profileOf(value);
  if (profile === undefined) {
    const message =
      secretNamed("AGENT_PROFILE", value, NETWORKS, llmKey) ??
      `Unknown AGENT_PROFILE: ${shortened(value)}`;
    return { ok: false, message };
  }
  return { ok: true, profile };
}
