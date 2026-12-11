import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import type { LanguageModel } from "ai";
import type { LlmSettings } from "./llm-settings.ts";

/** The chat model of an OpenAI-compatible endpoint; the key is sent only when there is one. */
export function createModel(settings: LlmSettings): LanguageModel {
  const llm = createOpenAICompatible({
    name: "llm",
    baseURL: settings.baseURL,
    ...(settings.apiKey ? { apiKey: settings.apiKey } : {}),
  });
  return llm(settings.model);
}
