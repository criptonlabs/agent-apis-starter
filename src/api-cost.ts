import { adapterOfPath } from "./networks/index.ts";
import type { ApiCall, ApiCallCost } from "./networks/index.ts";
import { printableLine } from "./printable.ts";

/** Prepaid credits left: a decimal text per denomination. */
/** What a request's cost reads when the kit reported none. */
export const COST_NOT_KNOWN = "cost not known";

export type Balance = Readonly<Record<string, string>>;

const DECIMAL = /^\d+$|^\d+\.\d+$/;

/** A decimal text as a whole number: with 4 decimals, "1.5" is 15000. */
function scaled(decimal: string, decimals: number): bigint {
  const [whole = "", fraction = ""] = decimal.split(".");
  return BigInt(whole + fraction.padEnd(decimals, "0"));
}

/** The text without its trailing zeros, found with a loop: a regex here is slow on a long run. */
function withoutTrailingZeros(text: string): string {
  let end = text.length;
  while (end > 0 && text.charAt(end - 1) === "0") end--;
  return text.slice(0, end);
}

/** A whole number scaled by `decimals` places, as a decimal text in its shortest form. */
function decimalText(scaledValue: bigint, decimals: number): string {
  const sign = scaledValue < 0n ? "-" : "";
  const digits = String(scaledValue)
    .replace("-", "")
    .padStart(decimals + 1, "0");
  const whole = digits.slice(0, digits.length - decimals);
  const fraction = withoutTrailingZeros(digits.slice(digits.length - decimals));
  return sign + (fraction === "" ? whole : `${whole}.${fraction}`);
}

/** The most decimals that any of the texts has. */
function decimalsOf(texts: readonly string[]): number {
  return Math.max(...texts.map((text) => text.split(".")[1]?.length ?? 0));
}

/** The exact value of `a - b`, without trailing zeros; undefined unless both are decimals. */
function subtract(a: string, b: string): string | undefined {
  if (!DECIMAL.test(a) || !DECIMAL.test(b)) return undefined;
  const decimals = decimalsOf([a, b]);
  return decimalText(scaled(a, decimals) - scaled(b, decimals), decimals);
}

/** The exact sum of decimal texts, without trailing zeros; undefined unless all are decimals. */
function sum(texts: readonly string[]): string | undefined {
  if (!texts.every((text) => DECIMAL.test(text))) return undefined;
  const decimals = decimalsOf(texts);
  const total = texts.reduce((all, text) => all + scaled(text, decimals), 0n);
  return decimalText(total, decimals);
}

function isNegative(decimal: string | undefined): boolean {
  return decimal?.startsWith("-") ?? false;
}

/** The balances that the requests paid with credits reported. */
function reportedBalances(calls: readonly ApiCall[]): Balance[] {
  return calls.flatMap(({ cost }) => (cost.kind === "credits" ? [cost.remaining] : []));
}

/** The lowest balance of each denomination: requests can end in any order, so the last one may be old. */
function lowestBalance(balances: readonly Balance[]): Balance {
  const lowest: Record<string, string> = {};
  for (const [denomination, amount] of balances.flatMap((balance) => Object.entries(balance))) {
    const current = lowest[denomination] ?? amount;
    lowest[denomination] = isNegative(subtract(amount, current)) ? amount : current;
  }
  return lowest;
}

function hasUnknownCost(calls: readonly ApiCall[]): boolean {
  return calls.some(({ cost }) => cost.kind === "unknown");
}

function sameDenominations(a: Balance, b: Balance): boolean {
  return Object.keys(a).toSorted().join() === Object.keys(b).toSorted().join();
}

/** The credits spent where there are some; undefined when the balances cannot tell. */
function spentCredits(balances: readonly Balance[], before: Balance): Balance | undefined {
  if (!balances.every((balance) => sameDenominations(balance, before))) return undefined;
  const spent: Record<string, string> = {};
  for (const [denomination, left] of Object.entries(lowestBalance(balances))) {
    const difference = subtract(before[denomination] ?? "", left);
    if (difference === undefined || isNegative(difference)) return undefined;
    if (difference !== "0") spent[denomination] = difference;
  }
  return spent;
}

function amounts(balance: Balance): string {
  return Object.entries(balance)
    .map(([denomination, amount]) => `${denomination} ${amount}`)
    .join(", ");
}

/** What the credits paid and what is left, when a request was paid with credits; `spent` is null when it is not known. */
export function creditsOf(
  calls: readonly ApiCall[],
  before: Balance | undefined,
): { readonly spent: Balance | null; readonly left: Balance } | undefined {
  const balances = reportedBalances(calls);
  if (balances.length === 0) return undefined;
  const left = lowestBalance(balances);
  const uncertain = before === undefined || hasUnknownCost(calls);
  const spent = uncertain ? undefined : spentCredits(balances, before);
  if (spent === undefined) return { spent: null, left };
  return { spent: Object.keys(spent).length === 0 ? zeroed(left) : spent, left };
}

/** Each denomination of the balance at 0. */
function zeroed(balance: Balance): Balance {
  return Object.fromEntries(Object.keys(balance).map((denomination) => [denomination, "0"]));
}

/** The credits line, when a request was paid with credits. */
function creditsLines(calls: readonly ApiCall[], before: Balance | undefined): string[] {
  const credits = creditsOf(calls, before);
  if (credits === undefined) return [];
  const { spent, left } = credits;
  const changed = spent === null ? {} : spentOnly(spent);
  const spentText = spent === null ? "not known" : amounts(changed) || "0";
  return [`Prepaid credits spent: ${spentText}. Left: ${amounts(left)}.`];
}

/** The denominations whose credits were spent. */
function spentOnly(spent: Balance): Balance {
  return Object.fromEntries(Object.entries(spent).filter(([, amount]) => amount !== "0"));
}

function costText(cost: ApiCallCost, path: string): string {
  switch (cost.kind) {
    case "none":
      return "no charge";
    case "payment":
      return `paid ${cost.receipt.amount} ${adapterOfPath(path)?.assetName(cost.receipt.asset) ?? cost.receipt.asset} on ${cost.receipt.network}`;
    case "credits":
      return "prepaid credits";
    default:
      return COST_NOT_KNOWN;
  }
}

/** Each request as the cost block writes it: its path, whether it succeeded and its cost text. */
export function callCosts(
  calls: readonly ApiCall[],
): readonly { readonly path: string; readonly ok: boolean; readonly cost: string }[] {
  return calls.map(({ path, ok, cost }) => ({ path, ok, cost: costText(cost, path) }));
}

/** The amount paid in each currency, summed exactly, in the order the currencies were first paid. */
export function paidOf(calls: readonly ApiCall[]): readonly string[] {
  const amountsOf = new Map<string, string[]>();
  for (const { path, cost } of calls) {
    if (cost.kind !== "payment") continue;
    const { amount, asset } = cost.receipt;
    const name = adapterOfPath(path)?.assetName(asset) ?? asset;
    amountsOf.set(name, [...(amountsOf.get(name) ?? []), amount]);
  }
  return [...amountsOf].map(([name, texts]) => {
    const total = sum(texts);
    return total === undefined ? `${name} amount not known` : `${total} ${name}`;
  });
}

/** What the session budget has left: `limit - spent`, exactly. */
export function budgetLeft(limit: string, spent: string): string {
  return subtract(limit, spent) ?? "not known";
}

/** The API requests of a turn and their cost; `before` is the credit balance before the turn. */
export function costBlock(calls: readonly ApiCall[], before: Balance | undefined): string {
  if (calls.length === 0) return "API requests: none.";
  const lines = callCosts(calls).map(
    ({ path, ok, cost }) => `- ${path}: ${ok ? "" : "failed, "}${cost}`,
  );
  const all = [...lines, ...creditsLines(calls, before)];
  return ["API requests:", ...all.map(printableLine)].join("\n");
}

/** The credit balance after a turn; undefined when it is not known. */
export function balanceAfter(
  calls: readonly ApiCall[],
  before: Balance | undefined,
): Balance | undefined {
  if (hasUnknownCost(calls)) return undefined;
  const balances = reportedBalances(calls);
  return balances.length === 0 ? before : lowestBalance(balances);
}
