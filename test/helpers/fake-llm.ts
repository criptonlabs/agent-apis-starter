import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { text as readText } from "node:stream/consumers";
import { onTestFinished } from "vite-plus/test";

/** One answer of the fake LLM endpoint to one chat request. */
export type Reply = () => Response;

export interface ChatMessage {
  readonly role: string;
  readonly content: unknown;
}

export interface ChatTool {
  readonly type: string;
  readonly function: { readonly name: string; readonly parameters?: unknown };
}

/** The parts of an OpenAI Chat Completions request that the tests read. */
export interface ChatBody {
  readonly model?: unknown;
  readonly temperature?: unknown;
  readonly tool_choice?: unknown;
  readonly messages: readonly ChatMessage[];
  readonly tools?: readonly ChatTool[];
}

/** A request that the local fake LLM endpoint received. */
export interface LlmRequest {
  readonly authorization: readonly string[];
  /** The path, the other headers and the body. */
  readonly rest: string;
  readonly body: ChatBody;
}

/** The only tool that the model is offered. */
export const CHOOSE_TOOL = "choose_question_type";

export interface Choice {
  readonly type: string;
  readonly inputs?: Readonly<Record<string, string>>;
}

let callCount = 0;

function completion(message: object, finishReason: string): Response {
  return Response.json({
    id: "chatcmpl-test",
    object: "chat.completion",
    created: 1765100000,
    model: "test-model",
    choices: [
      { index: 0, message: { role: "assistant", ...message }, finish_reason: finishReason },
    ],
    usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
  });
}

function callPart({ type, inputs = {} }: Choice): object {
  callCount += 1;
  return {
    id: `call_${callCount}`,
    type: "function",
    function: { name: CHOOSE_TOOL, arguments: JSON.stringify({ type, inputs }) },
  };
}

/** The model calls `choose_question_type` once for each choice, with `text` beside the calls. */
export function choices(text: string | null, ...chosen: readonly Choice[]): Reply {
  return () => completion({ content: text, tool_calls: chosen.map(callPart) }, "tool_calls");
}

/** The model chooses one type with these inputs. */
export function chooses(type: string, inputs: Readonly<Record<string, string>> = {}): Reply {
  return choices(null, { type, inputs });
}

/** The model chooses no type. */
export const choosesNone: Reply = chooses("none");

/** The model answers with text only, and calls no tool. */
export function textOnly(content: string): Reply {
  return () => completion({ content }, "stop");
}

/** An HTTP error with a message, which the provider does not retry. */
export function badRequest(message: string): Reply {
  return () => Response.json({ error: { message } }, { status: 400 });
}

/** The endpoint does not answer: what `fetch` throws, with no cause, so the provider does not retry. */
export function llmUnreachable(): Response {
  throw new TypeError("fetch failed");
}

/** A local LLM endpoint that records each request and gives the answers in order, then `none`. */
export async function startLlm(
  ...answers: readonly Reply[]
): Promise<{ baseURL: string; received: readonly LlmRequest[] }> {
  const pending = [...answers];
  const received: LlmRequest[] = [];
  const server = createServer(async (request, response) => {
    const { authorization = [], ...headers } = request.headersDistinct;
    const body = await readText(request);
    received.push({
      authorization,
      rest: [decodeURIComponent(request.url ?? ""), JSON.stringify(headers), body].join("\n"),
      body: JSON.parse(body) as ChatBody,
    });
    const reply = (pending.shift() ?? choosesNone)();
    response.statusCode = reply.status;
    response.setHeader("content-type", "application/json").end(await reply.text());
  });
  onTestFinished(async () => {
    server.close();
    server.closeAllConnections();
    await once(server, "close");
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address() as AddressInfo;
  return { baseURL: `http://127.0.0.1:${port}/v1`, received };
}

/**
 * A local LLM endpoint that calls `onRequest` for its one request and never answers it. `aborted`
 * resolves when the client drops the connection; `close` ends the server and every connection.
 */
export async function startHangingLlm(onRequest: () => void): Promise<{
  readonly baseURL: string;
  readonly aborted: () => boolean;
  readonly close: () => Promise<void>;
}> {
  let dropped = false;
  const server = createServer((request, response) => {
    response.on("close", () => {
      dropped = !response.writableEnded;
    });
    request.resume();
    onRequest();
  });
  const close = async (): Promise<void> => {
    if (!server.listening) return;
    server.close();
    server.closeAllConnections();
    await once(server, "close");
  };
  onTestFinished(close);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address() as AddressInfo;
  return { baseURL: `http://127.0.0.1:${port}/v1`, aborted: () => dropped, close };
}
