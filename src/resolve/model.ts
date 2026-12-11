import { generateText, jsonSchema, ToolChoiceViolationError } from "ai";
import type { ModelMessage, ToolSet } from "ai";
import type { QuestionInputs, QuestionType } from "../catalog/types.ts";
import { createModel } from "../llm-model.ts";
import { llmFailureLine } from "../llm-settings.ts";
import type { LlmSettings } from "../llm-settings.ts";
import type { NetworkAdapter } from "../networks/types.ts";
import { checkedInput, contradictsMarks, wholeValue, withIssuer } from "./inputs.ts";
import { missingInputs } from "./options.ts";

const TOOL_NAME = "choose_question_type";

/** What the model answers when no type fits. */
const NO_TYPE = "none";

/** An earlier turn of the chat that got a type. */
export interface HistoryTurn {
  readonly question: string;
  readonly typeId: string;
}

export type ModelChoice =
  | {
      readonly kind: "chosen";
      readonly type: QuestionType;
      readonly inputs: QuestionInputs;
      readonly missing: readonly string[];
    }
  | { readonly kind: "options"; readonly type?: QuestionType }
  | { readonly kind: "failed"; readonly line: string };

interface ChoiceCall {
  readonly toolName: string;
  readonly input: unknown;
}

export function modelInstructions(types: readonly QuestionType[]): string {
  const names = (type: QuestionType): string =>
    type.inputs.map(({ name }) => name).join(", ") || "none";
  return [
    "You choose one question type for the user's question, and the inputs of that type that appear in the question.",
    `Call ${TOOL_NAME} once. Choose ${NO_TYPE} when no type fits.`,
    "Give no advice and no opinion, and calculate nothing.",
    "Question types:",
    ...types.map((type) => `${type.id}: ${type.title}; inputs: ${names(type)}`),
  ].join("\n");
}

/** The value of one input when the type has it, the question holds it whole and its kind accepts it. */
function checkedValue(
  type: QuestionType,
  name: string,
  value: unknown,
  question: string,
  adapters: readonly NetworkAdapter[],
): string | undefined {
  const inputSpec = type.inputs.find((input) => input.name === name);
  if (inputSpec === undefined || typeof value !== "string") return undefined;
  const whole = wholeValue(question, value, adapters);
  if (whole === undefined) return undefined;
  const checked = checkedInput(inputSpec, whole, adapters);
  return checked.ok ? checked.value : undefined;
}

function checkedInputs(
  type: QuestionType,
  raw: Readonly<Record<string, unknown>>,
  question: string,
  adapters: readonly NetworkAdapter[],
): QuestionInputs | undefined {
  const inputs: Record<string, string> = {};
  const given: Record<string, string> = {};
  for (const [name, value] of Object.entries(raw)) {
    const checked = checkedValue(type, name, value, question, adapters);
    if (checked === undefined) return undefined;
    inputs[name] = checked;
    given[name] = String(value);
  }
  return withIssuer(type, given, inputs, adapters);
}

/** A property of the call's input, read by shape: the model can send any value. */
function inputField(input: unknown, key: string): unknown {
  return typeof input === "object" && input !== null ? Reflect.get(input, key) : undefined;
}

/** The raw inputs of a call: an object, or nothing. */
function rawInputs(input: unknown): Readonly<Record<string, unknown>> {
  const inputs = inputField(input, "inputs");
  return typeof inputs === "object" && inputs !== null
    ? Object.fromEntries(Object.entries(inputs))
    : {};
}

/** The choice of a reply: it counts only with exactly one call to the tool, naming a listed type. */
function choiceOf(
  calls: readonly ChoiceCall[],
  question: string,
  types: readonly QuestionType[],
  adapters: readonly NetworkAdapter[],
): ModelChoice {
  const [call] = calls;
  if (calls.length !== 1 || call?.toolName !== TOOL_NAME) return { kind: "options" };
  const type = types.find(({ id }) => id === inputField(call.input, "type"));
  if (type === undefined) return { kind: "options" };
  // A prepare type is only offered: the developer chooses it, the model never runs it.
  if (type.plan.some((step) => step.prepares === true)) return { kind: "options", type };
  const inputs = checkedInputs(type, rawInputs(call.input), question, adapters);
  if (inputs === undefined || contradictsMarks(inputs, question, adapters)) {
    return { kind: "options", type };
  }
  return { kind: "chosen", type, inputs, missing: missingInputs(type, inputs) };
}

function messagesOf(history: readonly HistoryTurn[], question: string): ModelMessage[] {
  return [
    ...history.flatMap((turn): ModelMessage[] => [
      { role: "user", content: turn.question },
      { role: "assistant", content: `Chosen type: ${turn.typeId}` },
    ]),
    { role: "user", content: question },
  ];
}

/** The one tool of the request: it has no `execute`, so the model only names a type. */
function chooseTool(types: readonly QuestionType[]): ToolSet {
  return {
    choose_question_type: {
      description: "Choose the question type of the user's question and its inputs.",
      inputSchema: jsonSchema({
        type: "object",
        properties: {
          type: { type: "string", enum: [...types.map(({ id }) => id), NO_TYPE] },
          inputs: { type: "object", additionalProperties: { type: "string" } },
        },
        required: ["type", "inputs"],
        additionalProperties: false,
      }),
    },
  };
}

/**
 * Asks the model for the type of the question: one request with temperature 0, no kit tool and
 * no API data. The model's text is never used. A `stop` aborts the request, retries included.
 */
export async function chooseByModel(
  question: string,
  types: readonly QuestionType[],
  history: readonly HistoryTurn[],
  settings: LlmSettings,
  adapters: readonly NetworkAdapter[],
  stop?: AbortSignal,
): Promise<ModelChoice> {
  try {
    const result = await generateText({
      model: createModel(settings),
      instructions: modelInstructions(types),
      messages: messagesOf(history, question),
      tools: chooseTool(types),
      toolChoice: "required",
      temperature: 0,
      ...(stop === undefined ? {} : { abortSignal: stop }),
    });
    return choiceOf(result.toolCalls, question, types, adapters);
  } catch (error) {
    // A reply with text only, under a required tool choice, is a model that did not choose.
    if (ToolChoiceViolationError.isInstance(error)) return { kind: "options" };
    return { kind: "failed", line: llmFailureLine(settings, error) };
  }
}
