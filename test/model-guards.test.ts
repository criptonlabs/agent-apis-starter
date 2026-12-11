import { describe, expect, it } from "vite-plus/test";
import type { LlmSettings } from "../src/llm-settings.ts";
import { NETWORKS } from "../src/networks/index.ts";
import { chooseByModel, modelInstructions } from "../src/resolve/model.ts";
import { typeOf } from "./helpers/agent-run.ts";
import { CHOOSE_TOOL, startLlm } from "./helpers/fake-llm.ts";
import type { Reply } from "./helpers/fake-llm.ts";

const QUESTION = "What can you check for me?";
const TYPES = [typeOf("xrpl.fee"), typeOf("xrpl.peg")];

const settingsOf = (baseURL: string): LlmSettings => ({
  baseURL,
  apiKey: undefined,
  model: "test-model",
});

/** The model calls the tool once with these raw arguments, any JSON text. */
function callsWith(argumentsText: string): Reply {
  return () =>
    Response.json({
      id: "chatcmpl-test",
      object: "chat.completion",
      created: 1765100000,
      model: "test-model",
      choices: [
        {
          index: 0,
          message: {
            role: "assistant",
            content: null,
            tool_calls: [
              {
                id: "call_raw",
                type: "function",
                function: { name: CHOOSE_TOOL, arguments: argumentsText },
              },
            ],
          },
          finish_reason: "tool_calls",
        },
      ],
      usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
    });
}

async function choiceFor(argumentsText: string) {
  const { baseURL, received } = await startLlm(callsWith(argumentsText));
  const choice = await chooseByModel(QUESTION, TYPES, [], settingsOf(baseURL), NETWORKS);
  return { choice, received };
}

describe("Model instructions", () => {
  it("are the fixed lines, then one line per type", () => {
    expect(modelInstructions(TYPES).split("\n")).toEqual([
      "You choose one question type for the user's question, and the inputs of that type that appear in the question.",
      "Call choose_question_type once. Choose none when no type fits.",
      "Give no advice and no opinion, and calculate nothing.",
      "Question types:",
      `xrpl.fee: ${typeOf("xrpl.fee").title}; inputs: none`,
      `xrpl.peg: ${typeOf("xrpl.peg").title}; inputs: asset, against`,
    ]);
  });
});

describe("The tool's input schema", () => {
  it("allows only a listed type and string inputs, both required", async () => {
    const { received } = await choiceFor(JSON.stringify({ type: "none", inputs: {} }));
    const [tool] = received[0]?.body.tools ?? [];

    expect(tool?.function.parameters).toEqual({
      type: "object",
      properties: {
        type: { type: "string", enum: ["xrpl.fee", "xrpl.peg", "none"] },
        inputs: { type: "object", additionalProperties: { type: "string" } },
      },
      required: ["type", "inputs"],
      additionalProperties: false,
    });
  });
});

describe("Model arguments of any shape", () => {
  it.each([
    { name: "a text", text: JSON.stringify("xrpl.fee") },
    { name: "a number", text: "7" },
    { name: "null", text: "null" },
  ])("$name as the arguments gives the options", async ({ text }) => {
    const { choice } = await choiceFor(text);

    expect(choice).toEqual({ kind: "options" });
  });

  it.each([
    { name: "a text", inputs: "abc" },
    { name: "null", inputs: null },
    { name: "a number", inputs: 5 },
  ])("$name as the inputs is no input", async ({ inputs }) => {
    const { choice } = await choiceFor(JSON.stringify({ type: "xrpl.fee", inputs }));

    expect(choice).toEqual({ kind: "chosen", type: typeOf("xrpl.fee"), inputs: {}, missing: [] });
  });
});
