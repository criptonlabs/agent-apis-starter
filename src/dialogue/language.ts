import { NETWORKS } from "../networks/index.ts";
import { shortened } from "../printable.ts";
import { secretNamed } from "../resolve/question-check.ts";

/** The languages of the interface. */
export type Language = "en" | "es";

const LANGUAGES: readonly Language[] = ["en", "es"];

/** The language of the system's locale: Spanish when `LC_ALL`, else `LANG`, starts with `es`; else English. */
export function languageOfLocale(env: Readonly<Record<string, string | undefined>>): Language {
  const locale = [env.LC_ALL, env.LANG].find((value) => value !== undefined && value !== "");
  return locale?.toLowerCase().startsWith("es") === true ? "es" : "en";
}

/**
 * The language of `AGENT_LANGUAGE`: unset or empty follows the locale; any other value must be `en` or
 * `es`, exactly. A value that looks like a secret is named, never echoed.
 */
export function readLanguage(
  env: Readonly<Record<string, string | undefined>>,
  llmKey: string | undefined,
):
  | { readonly ok: true; readonly language: Language }
  | { readonly ok: false; readonly message: string } {
  const value = env.AGENT_LANGUAGE;
  if (value === undefined || value === "") return { ok: true, language: languageOfLocale(env) };
  const language = LANGUAGES.find((known) => known === value);
  if (language !== undefined) return { ok: true, language };
  const message =
    secretNamed("AGENT_LANGUAGE", value, NETWORKS, llmKey) ??
    `Unknown AGENT_LANGUAGE: ${shortened(value)}`;
  return { ok: false, message };
}
