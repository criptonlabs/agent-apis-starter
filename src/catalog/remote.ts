import {
  isCatalogOptionError,
  loadQuestionCatalog,
  type LoadQuestionCatalogOptions,
  type QuestionCatalogResult,
} from "../networks/catalog.ts";
import { fileCatalogCache } from "./cache-file.ts";
import { bundledCatalog } from "./load.ts";
import type { CatalogSource } from "./served.ts";

/** Loads the served question catalog for the given kit tools and API URL; `stop` aborts its request. */
export type CatalogLoader = (
  knownTools: readonly string[],
  apiUrl: string | undefined,
  stop?: AbortSignal,
) => Promise<QuestionCatalogResult>;

/** Test-only options passed through to the SDK loader. */
export type LoaderOverrides = Pick<
  LoadQuestionCatalogOptions,
  "transport" | "pinnedKeys" | "clock"
>;

/** The SDK loader's transport. */
type Transport = NonNullable<LoaderOverrides["transport"]>;

/** The global `fetch`, looked up at call time like the SDK's default transport. */
const callTimeFetch: Transport = (url, init) => fetch(url, init);

/** The transport whose every request is also aborted by `stop` (D2); the request's own signal still applies. */
function stoppable(transport: Transport, stop: AbortSignal): Transport {
  return (url, init) => {
    const own = init.signal ?? undefined;
    const signals = own === undefined ? [stop] : [own, stop];
    return transport(url, { ...init, signal: AbortSignal.any(signals) });
  };
}

/** The overrides with the transport wrapped by `stop` when one is given. */
function withStop(overrides: LoaderOverrides, stop: AbortSignal | undefined): LoaderOverrides {
  if (stop === undefined) return overrides;
  return { ...overrides, transport: stoppable(overrides.transport ?? callTimeFetch, stop) };
}

/** The most time that the catalog request may take. */
const TIMEOUT_MS = 3000;

/** Only the overrides that were given, so an absent one keeps the SDK default. */
function givenOverrides(overrides: LoaderOverrides): LoaderOverrides {
  return {
    ...(overrides.transport === undefined ? {} : { transport: overrides.transport }),
    ...(overrides.pinnedKeys === undefined ? {} : { pinnedKeys: overrides.pinnedKeys }),
    ...(overrides.clock === undefined ? {} : { clock: overrides.clock }),
  };
}

function optionsOf(
  knownTools: readonly string[],
  apiUrl: string | undefined,
  overrides: LoaderOverrides,
): LoadQuestionCatalogOptions {
  return {
    ...(apiUrl === undefined || apiUrl === "" ? {} : { baseUrl: apiUrl }),
    knownTools,
    minVersion: bundledCatalog().version,
    timeoutMs: TIMEOUT_MS,
    cache: fileCatalogCache(),
    ...givenOverrides(overrides),
  };
}

/** The real loader (D3): a base URL that the SDK refuses is a quiet fallback `network`. */
export function servedCatalogLoader(overrides: LoaderOverrides = {}): CatalogLoader {
  return async (knownTools, apiUrl, stop) => {
    try {
      return await loadQuestionCatalog(optionsOf(knownTools, apiUrl, withStop(overrides, stop)));
    } catch (error) {
      if (isCatalogOptionError(error)) return { source: "fallback", reason: "network" };
      throw error;
    }
  };
}

/** The run's catalog source; a fallback and no result are both the bundled catalog. */
export function sourceOf(result: QuestionCatalogResult | undefined): CatalogSource {
  if (result?.source === "served") return "served";
  if (result?.source === "cache") return "cache";
  return "bundled";
}

/** The reasons that mean the answer was not the API's own (D5); the others are quiet. */
const INTEGRITY_REASONS: ReadonlySet<string> = new Set([
  "envelope",
  "unknown-key",
  "signature",
  "schema",
  "rollback",
  "too-large",
]);

/** The reason why the API's catalog was not used: a fallback's, or a cached catalog's failed refresh. */
function refusalReason(result: QuestionCatalogResult): string | null {
  if (result.source === "fallback") return result.reason;
  return result.source === "cache" ? result.refreshFailure : null;
}

/** The number of served types dropped for tools the kits lack. */
const skippedCount = (result: QuestionCatalogResult): number =>
  result.source === "fallback" ? 0 : result.skipped.length;

/** The D5 lines for `err`, in order; empty when none applies. They carry no server text. */
export function catalogNotices(
  result: QuestionCatalogResult,
  terminal: boolean,
): readonly string[] {
  const reason = refusalReason(result);
  const refused =
    reason !== null && INTEGRITY_REASONS.has(reason)
      ? [`The question catalog from the API was refused (${reason}).`]
      : [];
  const skipped = skippedCount(result);
  const update =
    terminal && skipped > 0
      ? [
          `The API knows ${skipped} question type(s) that need newer kits; update the @criptonlabs kits to use them.`,
        ]
      : [];
  return [...refused, ...update];
}
