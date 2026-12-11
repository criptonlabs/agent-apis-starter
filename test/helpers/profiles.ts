/** The profiles in their order, each with its default mode and its one-line menu description. */
export const PROFILE_TABLE = [
  {
    id: "general",
    mode: "balanced",
    description: "Every question type on both networks.",
  },
  {
    id: "analyst",
    mode: "extended",
    description: "Accounts, tokens, transactions, AMM pools and network state.",
  },
  {
    id: "market",
    mode: "balanced",
    description: "XRP Ledger order books, DEX quotes, slippage, paths and arbitrage.",
  },
  {
    id: "payments",
    mode: "balanced",
    description: "Payment readiness, fees, unsigned payments and payment checks.",
  },
  {
    id: "stablecoins",
    mode: "balanced",
    description: "Stablecoin registry checks, pegs, liquidity stress, supply and FX basis.",
  },
  {
    id: "operations",
    mode: "minimal",
    description: "Network health and its history, the latest ledger or slot, and fees.",
  },
  {
    id: "verification",
    mode: "balanced",
    description: "Payment checks, address kinds, domain access, token hygiene and expiry.",
  },
] as const;

/** The menu line of each profile in `pnpm configure`, numbered from 1. */
export const PROFILE_MENU: readonly string[] = PROFILE_TABLE.map(
  ({ id, description }, index) => `${index + 1}) ${id}: ${description}`,
);

/** The profile question of `pnpm configure`, with the number that Enter keeps. */
export const profileQuestion = (current: number): string =>
  `Choose a profile, 1 to 7 [${current}]: `;

/** The menu lines of the language question in `pnpm configure`, in menu order. */
export const LANGUAGE_MENU: readonly string[] = [
  "1) From the system (LC_ALL, LANG)",
  "2) English",
  "3) Español",
];

/** The language question of `pnpm configure`, with the number that Enter keeps. */
export const languageQuestion = (current: number): string =>
  `Choose a language, 1 to 3 [${current}]: `;
