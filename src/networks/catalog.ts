/** The SDK's signed question catalog, kept with the other SDK imports under `src/networks/`. */
import { CriptonValidationError } from "@criptonlabs/agent-apis-core";

export type {
  CatalogCache,
  CatalogCacheEntry,
  LoadQuestionCatalogOptions,
  PinnedCatalogKey,
  QuestionCatalog,
  QuestionCatalogResult,
} from "@criptonlabs/agent-apis-core/catalog";
export { loadQuestionCatalog } from "@criptonlabs/agent-apis-core/catalog";

/** True for the loader's refusal of its `baseUrl` option. */
export function isCatalogOptionError(error: unknown): boolean {
  return error instanceof CriptonValidationError && error.field === "baseUrl";
}
