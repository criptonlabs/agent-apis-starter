import { RLUSD_CURRENCY_HEX, RLUSD_ISSUER } from "@criptonlabs/agent-apis-xrpl";
import { Wallet } from "xrpl";
import { describe, expect, it } from "vite-plus/test";
import type { LlmSettings } from "../src/llm-settings.ts";
import { NETWORKS } from "../src/networks/index.ts";
import { solana } from "../src/networks/solana.ts";
import { xrpl } from "../src/networks/xrpl.ts";
import { chooseByModel, modelInstructions } from "../src/resolve/model.ts";
import { NO_CANDIDATE } from "../src/resolve/options.ts";
import {
  ALL_TYPES,
  API,
  apiPaths,
  apiRequests,
  CHAT_STARTED,
  answerOf,
  conclusionOf,
  DEFAULT_MODEL,
  DISCLAIMER,
  FAKE_KEY,
  fakeCreditToken,
  installFetch,
  json,
  OPTION_PROMPT,
  isOptionalPrompt,
  optionLine,
  planOf,
  promptOf,
  recorded,
  run,
  runInTerminal,
  seen,
  SUMMARY_URL,
  turnOut,
  TYPE_HINT,
  typeOf,
  useAgentTests,
  XRPL_API,
} from "./helpers/agent-run.ts";
import { randomBase58 } from "./helpers/base58.ts";
import { withBadChecksum } from "./helpers/checked.ts";
import {
  badRequest,
  choices,
  chooses,
  choosesNone,
  CHOOSE_TOOL,
  startLlm,
  textOnly,
} from "./helpers/fake-llm.ts";
import type { ChatBody, LlmRequest } from "./helpers/fake-llm.ts";

useAgentTests();

// Throwaway addresses generated in memory.
const ADDRESS = Wallet.generate().classicAddress;
const OTHER = Wallet.generate().classicAddress;
const ISSUER = Wallet.generate().classicAddress;
const BAD_SUM = withBadChecksum(Wallet.generate().classicAddress);
// The kit's id for RLUSD, from the kit's exports.
const RLUSD = `${RLUSD_CURRENCY_HEX}.${RLUSD_ISSUER.mainnet}`;

/** The rules find no keyword in these; only the model can choose their type. */
const NO_MATCH = "What can you check for me?";
const RLUSD_QUESTION = "Is RLUSD holding up?";
const PAIR_QUESTION = "Is RLUSD holding up against XRP?";
/** Two types match it equally: `xrpl.network_health` and `solana.network_health`. */
const TIE = "How is the network health?";
const TIE_OPTIONS = [optionLine(1, "xrpl.network_health"), optionLine(2, "solana.network_health")];
const MODEL_TEXT = "MODEL-TEXT: buy now, it will double";

const OPERATIONS = ALL_TYPES.filter(({ profiles }) => profiles.includes("operations"));
const PEG_PATH = "/v1/xrpl/metrics/peg";
const PEG_ROUTE = { [`${API}${PEG_PATH}`]: json(recorded("xrpl", "peg")) };
const FEE = recorded("xrpl", "fee");
const FEE_ROUTE = { [`${XRPL_API}/fee`]: json(FEE) };

function settingsOf(baseURL: string): LlmSettings {
  return { baseURL, apiKey: FAKE_KEY, model: "test-model" };
}

/** The role and text of each message of a request. */
function messagesOf(body: ChatBody | undefined): { role: string; content: unknown }[] {
  return (body?.messages ?? []).map(({ role, content }) => ({ role, content }));
}

function toolNames(body: ChatBody | undefined): string[] {
  return (body?.tools ?? []).map((tool) => tool.function.name);
}

/** The type ids that the tool's input schema lists. */
function listedTypes(body: ChatBody | undefined): string[] {
  const [tool] = body?.tools ?? [];
  const parameters = tool?.function.parameters as
    | { properties?: { type?: { enum?: string[] } } }
    | undefined;
  return parameters?.properties?.type?.enum ?? [];
}

/** The local LLM endpoint as the agent's, with a key. */
async function useLocalLlm(
  ...answers: readonly (() => Response)[]
): Promise<readonly LlmRequest[]> {
  const { baseURL, received } = await startLlm(...answers);
  Object.assign(process.env, { LLM_BASE_URL: baseURL, LLM_API_KEY: FAKE_KEY });
  return received;
}

describe("Model instructions", () => {
  it("Instructions forbid advice and calculation", () => {
    const instructions = modelInstructions(ALL_TYPES);

    expect(instructions).toMatch(/^You choose one question type/);
    expect(instructions).toContain("Give no advice and no opinion, and calculate nothing.");
  });

  it("list each type with its title and the names of its inputs", () => {
    const lines = modelInstructions(ALL_TYPES).split("\n");

    expect(lines).toContain("xrpl.fee: XRPL fee tiers and congestion; inputs: none");
    expect(lines).toContain(
      "xrpl.account_lines: XRPL trust lines of an account; inputs: address, peer, limit, marker",
    );
    for (const type of ALL_TYPES) {
      const names = type.inputs.map(({ name }) => name).join(", ") || "none";
      expect(lines).toContain(`${type.id}: ${type.title}; inputs: ${names}`);
    }
  });

  it("list only the types they are given", () => {
    const instructions = modelInstructions(OPERATIONS);

    expect(instructions).toContain("xrpl.network_health: ");
    expect(instructions).not.toContain("xrpl.orderbook");
  });
});

describe("Model choice", () => {
  it("Model picks a listed type", async () => {
    const { baseURL, received } = await startLlm(chooses("xrpl.peg", { asset: "RLUSD" }));
    const choice = await chooseByModel(
      RLUSD_QUESTION,
      ALL_TYPES,
      [],
      settingsOf(baseURL),
      NETWORKS,
    );
    const [request] = received;

    // The asset name becomes the kit's id.
    expect(choice).toEqual({
      kind: "chosen",
      type: typeOf("xrpl.peg"),
      inputs: { asset: RLUSD },
      missing: [],
    });
    expect(request?.body.temperature).toBe(0);
    expect(request?.body.tool_choice).toBe("required");
    expect(toolNames(request?.body)).toEqual([CHOOSE_TOOL]);
    expect(listedTypes(request?.body).toSorted()).toEqual(
      [...ALL_TYPES.map(({ id }) => id), "none"].toSorted(),
    );
    expect(messagesOf(request?.body)).toEqual([
      { role: "system", content: modelInstructions(ALL_TYPES) },
      { role: "user", content: RLUSD_QUESTION },
    ]);
  });

  it("finds an asset name of the choice in the question whatever its letter case", async () => {
    const { baseURL } = await startLlm(chooses("xrpl.peg", { asset: "RLUSD" }));
    const choice = await chooseByModel(
      "is rlusd holding up?",
      ALL_TYPES,
      [],
      settingsOf(baseURL),
      NETWORKS,
    );

    expect(choice).toEqual({
      kind: "chosen",
      type: typeOf("xrpl.peg"),
      inputs: { asset: RLUSD },
      missing: [],
    });
  });

  it("sends a required input that the choice lacks to the missing inputs", async () => {
    const { baseURL } = await startLlm(chooses("xrpl.peg"));
    const choice = await chooseByModel(NO_MATCH, ALL_TYPES, [], settingsOf(baseURL), NETWORKS);

    expect(choice).toEqual({
      kind: "chosen",
      type: typeOf("xrpl.peg"),
      inputs: {},
      missing: ["asset"],
    });
  });

  it.each([
    {
      name: "a value that is not in the question",
      question: "Is the dollar stablecoin holding up?",
      reply: chooses("xrpl.peg", { asset: "RLUSD" }),
      id: "xrpl.peg",
    },
    {
      name: "an input name that the type does not have",
      question: `Tell me about ${ADDRESS}`,
      reply: chooses("xrpl.fee", { address: ADDRESS }),
      id: "xrpl.fee",
    },
    {
      name: "a well-shaped address with a bad checksum",
      question: `Tell me about ${BAD_SUM}`,
      reply: chooses("xrpl.account_summary", { address: BAD_SUM }),
      id: "xrpl.account_summary",
    },
    {
      name: "a value that fails its check",
      question: "Tell me about rNotAnAddress",
      reply: chooses("xrpl.account_summary", { address: "rNotAnAddress" }),
      id: "xrpl.account_summary",
    },
  ])(
    "Model input that is not in the question: $name gives the model's type as the option",
    async ({ question, reply, id }) => {
      const { baseURL } = await startLlm(reply);
      const choice = await chooseByModel(question, ALL_TYPES, [], settingsOf(baseURL), NETWORKS);

      expect(choice).toEqual({ kind: "options", type: typeOf(id) });
    },
  );

  it("Model input that is not in the question: an amount found only in an earlier question", async () => {
    const history = [{ question: "What is the xrpl fee for sending 250 XRP?", typeId: "xrpl.fee" }];
    const inputs = { base: "RLUSD", quote: "XRP", amount: "250" };
    const { baseURL } = await startLlm(
      chooses("xrpl.slippage", inputs),
      chooses("xrpl.slippage", inputs),
    );
    const settings = settingsOf(baseURL);

    expect(await chooseByModel(PAIR_QUESTION, ALL_TYPES, history, settings, NETWORKS)).toEqual({
      kind: "options",
      type: typeOf("xrpl.slippage"),
    });
    // The same choice counts once the amount is in the question itself.
    expect(
      await chooseByModel(
        "Is 250 RLUSD holding up against XRP?",
        ALL_TYPES,
        history,
        settings,
        NETWORKS,
      ),
    ).toEqual({
      kind: "chosen",
      type: typeOf("xrpl.slippage"),
      inputs: { base: RLUSD, quote: "XRP", amount: "250" },
      missing: [],
    });
  });

  it.each([
    { name: "none", reply: choosesNone, types: ALL_TYPES },
    { name: "a type off the list", reply: chooses("xrpl.orderbook"), types: OPERATIONS },
    { name: "text only", reply: textOnly(MODEL_TEXT), types: ALL_TYPES },
  ])("Model names no listed type: $name gives the options alone", async ({ reply, types }) => {
    const { baseURL, received } = await startLlm(reply);
    const choice = await chooseByModel(TIE, types, [], settingsOf(baseURL), NETWORKS);

    expect(choice).toEqual({ kind: "options" });
    expect("type" in choice ? choice.type : undefined).toBeUndefined();
    expect(listedTypes(received[0]?.body).toSorted()).toEqual(
      [...types.map(({ id }) => id), "none"].toSorted(),
    );
  });

  it("Model names no listed type: two calls give the options", async () => {
    const reply = choices(null, { type: "xrpl.fee" }, { type: "xrpl.latest_ledger" });
    const { baseURL } = await startLlm(reply);
    const choice = await chooseByModel(NO_MATCH, ALL_TYPES, [], settingsOf(baseURL), NETWORKS);

    expect(choice.kind).toBe("options");
  });

  it("LLM failure ends the turn: the failure line", async () => {
    const { baseURL } = await startLlm(badRequest("Bad request"));
    const settings = settingsOf(baseURL);
    const choice = await chooseByModel(NO_MATCH, ALL_TYPES, [], settings, NETWORKS);

    expect(choice).toEqual({
      kind: "failed",
      line: `LLM request failed (LLM_BASE_URL=${baseURL}, LLM_MODEL=test-model, HTTP 400): AI_APICallError: Bad request`,
    });
  });

  it("Earlier questions sent to the model: each question and its chosen type, before the question", async () => {
    const history = [
      { question: "xrpl fee now", typeId: "xrpl.fee" },
      { question: `What kind of address is ${ADDRESS}?`, typeId: "xrpl.address_kind" },
    ];
    const { baseURL, received } = await startLlm(choosesNone);
    await chooseByModel(NO_MATCH, ALL_TYPES, history, settingsOf(baseURL), NETWORKS);

    expect(messagesOf(received[0]?.body)).toEqual([
      { role: "system", content: modelInstructions(ALL_TYPES) },
      { role: "user", content: "xrpl fee now" },
      { role: "assistant", content: "Chosen type: xrpl.fee" },
      { role: "user", content: `What kind of address is ${ADDRESS}?` },
      { role: "assistant", content: "Chosen type: xrpl.address_kind" },
      { role: "user", content: NO_MATCH },
    ]);
  });
});

describe("Model inputs must be whole values", () => {
  it.each([
    {
      name: "10 for the 100 of a question",
      question: "Is 100 RLUSD holding up against XRP?",
      id: "xrpl.slippage",
      inputs: { base: "RLUSD", quote: "XRP", amount: "10" },
    },
    {
      name: "5 for the 10.5 of a question",
      question: "Is 10.5 RLUSD holding up against XRP?",
      id: "xrpl.slippage",
      inputs: { base: "RLUSD", quote: "XRP", amount: "5" },
    },
    {
      name: "402 for the digits of x402",
      question: "Can I pay with x402?",
      id: "xrpl.x402_preflight",
      inputs: { amount: "402" },
    },
    {
      name: "a limit inside a longer number",
      question: `Which trust lines does ${ADDRESS} have, up to 250?`,
      id: "xrpl.account_lines",
      inputs: { address: ADDRESS, limit: "25" },
    },
    {
      name: "the CODE.issuer text of RLUSD for a currency code",
      question: `Would 0.5 ${RLUSD_CURRENCY_HEX}.${ISSUER} work?`,
      id: "xrpl.x402_preflight",
      inputs: { asset: `${RLUSD_CURRENCY_HEX}.${ISSUER}`, amount: "0.5" },
    },
  ])(
    "Model amount must be a whole value: $name gives the model's type as the option",
    async (entry) => {
      const { baseURL } = await startLlm(chooses(entry.id, entry.inputs));
      const choice = await chooseByModel(
        entry.question,
        ALL_TYPES,
        [],
        settingsOf(baseURL),
        NETWORKS,
      );

      expect(choice).toEqual({ kind: "options", type: typeOf(entry.id) });
    },
  );

  it("Model amount must be a whole value: the options in a run, and no request with the amount", async () => {
    await useLocalLlm(chooses("xrpl.slippage", { base: "RLUSD", quote: "XRP", amount: "10" }));
    const { code, out } = await run(["Is 100 RLUSD holding up against XRP?"]);

    expect(seen.err).toEqual([optionLine(1, "xrpl.slippage"), TYPE_HINT]);
    expect(out).toBe(turnOut([]));
    expect(apiRequests()).toEqual([]);
    expect(code).toBe(2);
  });

  it.each([
    { name: "a whole amount", question: "Is 100 RLUSD holding up against XRP?", amount: "100" },
    { name: "a decimal amount", question: "Is 10.5 RLUSD holding up against XRP?", amount: "10.5" },
    {
      name: "an amount after a comma",
      question: "Is RLUSD holding up, 100 against XRP?",
      amount: "100",
    },
  ])("Model amount must be a whole value: $name is kept", async ({ question, amount }) => {
    const { baseURL } = await startLlm(
      chooses("xrpl.slippage", { base: "RLUSD", quote: "XRP", amount }),
    );
    const choice = await chooseByModel(question, ALL_TYPES, [], settingsOf(baseURL), NETWORKS);

    expect(choice).toEqual({
      kind: "chosen",
      type: typeOf("xrpl.slippage"),
      inputs: { base: RLUSD, quote: "XRP", amount },
      missing: [],
    });
  });

  it.each([
    {
      name: "xrp in the question and XRP from the model",
      question: "Is 5 RLUSD holding up against xrp?",
      quote: "XRP",
    },
    {
      name: "xrp in the question and xrp from the model",
      question: "Is 5 RLUSD holding up against xrp?",
      quote: "xrp",
    },
    {
      name: "XRP in the question and xrp from the model",
      question: "Is 5 RLUSD holding up against XRP?",
      quote: "xrp",
    },
  ])("Model value found in any case: $name gives XRP", async ({ question, quote }) => {
    const { baseURL } = await startLlm(
      chooses("xrpl.slippage", { base: "RLUSD", quote, amount: "5" }),
    );
    const choice = await chooseByModel(question, ALL_TYPES, [], settingsOf(baseURL), NETWORKS);

    expect(choice).toEqual({
      kind: "chosen",
      type: typeOf("xrpl.slippage"),
      inputs: { base: RLUSD, quote: "XRP", amount: "5" },
      missing: [],
    });
  });

  it.each(["XRP/RLUSD", "xrp-rlusd", "XRP-RLUSD"])(
    "Model value that is a part of a pair: %s",
    async (pair) => {
      const { baseURL } = await startLlm(
        chooses("xrpl.slippage", { base: "XRP", quote: "RLUSD", amount: "5" }),
      );
      const question = `How would 5 of ${pair} move?`;
      const choice = await chooseByModel(question, ALL_TYPES, [], settingsOf(baseURL), NETWORKS);

      expect(choice).toEqual({
        kind: "chosen",
        type: typeOf("xrpl.slippage"),
        inputs: { base: "XRP", quote: RLUSD, amount: "5" },
        missing: [],
      });
    },
  );

  it("Model value that is a piece of a longer word is no value", async () => {
    const { baseURL } = await startLlm(chooses("xrpl.token", { asset: "XRP" }));
    const choice = await chooseByModel(
      "What about XRPish things?",
      ALL_TYPES,
      [],
      settingsOf(baseURL),
      NETWORKS,
    );

    expect(choice).toEqual({ kind: "options", type: typeOf("xrpl.token") });
  });
});

describe("Model currency of a forced preflight", () => {
  const question = `Would 0.5 RLUSD from ${ADDRESS} to ${OTHER} work?`;
  const base = { amount: "0.5", payer: ADDRESS, payTo: OTHER };

  it("Currency code of a forced preflight: a model RLUSD fills the code and the issuer", async () => {
    const { baseURL } = await startLlm(chooses("xrpl.x402_preflight", { ...base, asset: "RLUSD" }));
    const choice = await chooseByModel(question, ALL_TYPES, [], settingsOf(baseURL), NETWORKS);

    expect(choice).toEqual({
      kind: "chosen",
      type: typeOf("xrpl.x402_preflight"),
      inputs: { ...base, asset: RLUSD_CURRENCY_HEX, issuer: RLUSD_ISSUER.mainnet },
      missing: [],
    });
  });

  it("fills the issuer whatever the letter case of the name", async () => {
    const { baseURL } = await startLlm(chooses("xrpl.x402_preflight", { ...base, asset: "rlusd" }));
    const choice = await chooseByModel(
      question.replace("RLUSD", "rlusd"),
      ALL_TYPES,
      [],
      settingsOf(baseURL),
      NETWORKS,
    );

    expect(choice).toMatchObject({
      kind: "chosen",
      inputs: { asset: RLUSD_CURRENCY_HEX, issuer: RLUSD_ISSUER.mainnet },
    });
  });

  it("keeps an issuer that the model gives", async () => {
    const { baseURL } = await startLlm(
      chooses("xrpl.x402_preflight", { ...base, asset: "RLUSD", issuer: ISSUER }),
    );
    const choice = await chooseByModel(
      `${question} Issuer ${ISSUER}.`,
      ALL_TYPES,
      [],
      settingsOf(baseURL),
      NETWORKS,
    );

    expect(choice).toMatchObject({
      kind: "chosen",
      inputs: { asset: RLUSD_CURRENCY_HEX, issuer: ISSUER },
    });
  });

  it("leaves the issuer empty for XRP", async () => {
    const { baseURL } = await startLlm(chooses("xrpl.x402_preflight", { ...base, asset: "XRP" }));
    const choice = await chooseByModel(
      question.replace("RLUSD", "XRP"),
      ALL_TYPES,
      [],
      settingsOf(baseURL),
      NETWORKS,
    );

    expect(choice).toEqual({
      kind: "chosen",
      type: typeOf("xrpl.x402_preflight"),
      inputs: { ...base, asset: "XRP" },
      missing: [],
    });
  });
});

describe("Resolution by the model in a run", () => {
  it("Model picks a listed type: the plan says `model`", async () => {
    const received = await useLocalLlm(chooses("xrpl.peg", { asset: "RLUSD" }));
    installFetch(PEG_ROUTE);
    const { code, out } = await run([RLUSD_QUESTION]);

    expect(seen.err).toEqual([
      ...planOf("xrpl.peg", "model", { asset: RLUSD }),
      "xrpl_metrics_peg: ok",
    ]);
    expect(out).toBe(turnOut(answerOf("xrpl.peg"), `- ${PEG_PATH}: no charge`));
    expect(received).toHaveLength(1);
    expect(received[0]?.body.temperature).toBe(0);
    expect(toolNames(received[0]?.body)).toEqual([CHOOSE_TOOL]);
    expect(code).toBe(0);
  });

  it("Model input that is not in the question: the options instead, and no request with it", async () => {
    await useLocalLlm(chooses("xrpl.slippage", { base: "RLUSD", quote: "XRP", amount: "250" }));
    const { code, out } = await run([PAIR_QUESTION]);

    expect(seen.err).toEqual([optionLine(1, "xrpl.slippage"), TYPE_HINT]);
    expect(out).toBe(turnOut([]));
    expect(apiRequests()).toEqual([]);
    expect(code).toBe(2);
  });

  it("Model input that is not in the question: an amount of an earlier question in a chat", async () => {
    const received = await useLocalLlm(
      chooses("xrpl.slippage", { base: "RLUSD", quote: "XRP", amount: "250" }),
    );
    installFetch(FEE_ROUTE);
    const { code } = await run([], ["What is the xrpl fee for sending 250 XRP?", PAIR_QUESTION]);

    expect(seen.err.slice(-2)).toEqual([optionLine(1, "xrpl.slippage"), TYPE_HINT]);
    expect(apiPaths()).toEqual(["/v1/xrpl/fee"]);
    expect(apiRequests().filter(({ url }) => url.includes("250"))).toEqual([]);
    expect(received).toHaveLength(1);
    expect(code).toBe(0);
  });

  it.each([
    { name: "none", argv: [TIE], reply: choosesNone },
    {
      name: "a type outside the operations profile",
      argv: ["--profile", "operations", TIE],
      reply: chooses("xrpl.orderbook"),
    },
    { name: "text only", argv: [TIE], reply: textOnly(MODEL_TEXT) },
    {
      name: "two calls",
      argv: [TIE],
      reply: choices(
        MODEL_TEXT,
        { type: "xrpl.network_health" },
        { type: "solana.network_health" },
      ),
    },
  ])("Model names no listed type: $name shows the tied types", async ({ argv, reply }) => {
    await useLocalLlm(reply);
    const { code, out, err } = await run(argv);

    expect(seen.err).toEqual([...TIE_OPTIONS, TYPE_HINT]);
    expect(out).toBe(turnOut([]));
    expect(`${out}\n${err}`).not.toContain("MODEL-TEXT");
    expect(apiRequests()).toEqual([]);
    expect(code).toBe(2);
  });

  it("Model is offered no kit tool", async () => {
    const received = await useLocalLlm(choosesNone);
    await run([NO_MATCH]);
    const kitTools = [
      ...Object.keys(xrpl.tools({ onApiCall: () => undefined })),
      ...Object.keys(solana.tools({ onApiCall: () => undefined })),
    ];

    expect(kitTools.length).toBeGreaterThan(40);
    expect(toolNames(received[0]?.body)).toEqual([CHOOSE_TOOL]);
    for (const name of kitTools) expect(received[0]?.rest).not.toContain(name);
  });

  it("Instructions forbid advice and calculation: they are the system message", async () => {
    const received = await useLocalLlm(choosesNone);
    await run([NO_MATCH]);
    const [system] = received[0]?.body.messages ?? [];

    expect(system).toEqual({ role: "system", content: modelInstructions(ALL_TYPES) });
    expect(String(system?.content)).toMatch(/^You choose one question type/);
  });

  it("lists only the profile's types to the model", async () => {
    const received = await useLocalLlm(choosesNone);
    await run(["--profile", "operations", NO_MATCH]);

    expect(listedTypes(received[0]?.body).toSorted()).toEqual(
      [...OPERATIONS.map(({ id }) => id), "none"].toSorted(),
    );
    expect(received[0]?.body.messages[0]?.content).toBe(modelInstructions(OPERATIONS));
  });

  it("Model text is never printed", async () => {
    await useLocalLlm(choices(MODEL_TEXT, { type: "xrpl.fee" }));
    installFetch(FEE_ROUTE);
    const { code, out, err } = await run([NO_MATCH]);

    expect(seen.err).toEqual([...planOf("xrpl.fee", "model"), "xrpl_fee: ok"]);
    expect(out).toBe(turnOut(answerOf("xrpl.fee"), "- /v1/xrpl/fee: no charge"));
    expect(`${out}\n${err}`).not.toContain("MODEL-TEXT");
    expect(code).toBe(0);
  });

  it("[5.2a] LLM failure ends the turn", async () => {
    const received = await useLocalLlm(
      badRequest("Bad request"),
      chooses("xrpl.peg", { asset: "RLUSD" }),
    );
    installFetch(PEG_ROUTE);
    const { code, out } = await run([], [NO_MATCH, RLUSD_QUESTION]);
    const baseURL = process.env.LLM_BASE_URL ?? "";

    expect(seen.err).toEqual([
      CHAT_STARTED,
      `LLM request failed (LLM_BASE_URL=${baseURL}, LLM_MODEL=${DEFAULT_MODEL}, HTTP 400): AI_APICallError: Bad request`,
      ...planOf("xrpl.peg", "model", { asset: RLUSD }),
      "xrpl_metrics_peg: ok",
    ]);
    expect(out).toBe(
      [turnOut([]), turnOut(answerOf("xrpl.peg"), `- ${PEG_PATH}: no charge`)].join("\n"),
    );
    // The second request holds no message of the failed turn.
    expect(messagesOf(received[1]?.body)).toEqual([
      { role: "system", content: modelInstructions(ALL_TYPES) },
      { role: "user", content: RLUSD_QUESTION },
    ]);
    expect(code).toBe(0);
  });

  it("LLM failure ends the turn: a question on the command line exits with 1", async () => {
    await useLocalLlm(badRequest("Bad request"));
    const { code, out } = await run([TIE]);

    expect(seen.err).toHaveLength(1);
    expect(seen.err[0]).toMatch(/^LLM request failed \(LLM_BASE_URL=http:\/\/127\.0\.0\.1:/);
    expect(out).toBe(turnOut([]));
    expect(out.endsWith(DISCLAIMER)).toBe(true);
    expect(apiRequests()).toEqual([]);
    expect(code).toBe(1);
  });

  it("Earlier questions sent to the model", async () => {
    const received = await useLocalLlm(choosesNone, choosesNone);
    installFetch(FEE_ROUTE);
    // The first is resolved by the rules, the second ends with options, the third reaches the model.
    const { code } = await run([], ["xrpl fee now", TIE, NO_MATCH]);

    expect(received).toHaveLength(2);
    expect(messagesOf(received[1]?.body)).toEqual([
      { role: "system", content: modelInstructions(ALL_TYPES) },
      { role: "user", content: "xrpl fee now" },
      { role: "assistant", content: "Chosen type: xrpl.fee" },
      { role: "user", content: NO_MATCH },
    ]);
    expect(seen.err.at(-1)).toBe(NO_CANDIDATE);
    expect(code).toBe(0);
  });
});

describe("What the model sees", () => {
  // The names of the secrets that a text holds, in any form and letter case.
  function secretsIn(text: string, secrets: Readonly<Record<string, readonly string[]>>): string[] {
    const searched = text.toLowerCase();
    return Object.keys(secrets).filter((name) =>
      secrets[name]?.some((form) => searched.includes(form.toLowerCase())),
    );
  }

  it("No secret reaches the model", async () => {
    // Throwaway keys generated in memory for this test only; never written, logged or funded.
    const wallet = Wallet.generate();
    const solanaKey = randomBase58(64);
    const creditToken = fakeCreditToken();
    const secrets = {
      xrplPayer: [wallet.seed ?? "", wallet.privateKey.slice(2)],
      solanaPayer: [solanaKey],
      creditToken: [creditToken],
      llmKey: [FAKE_KEY],
    };
    const received = await useLocalLlm(chooses("xrpl.fee"), chooses("xrpl.fee"));
    Object.assign(process.env, {
      CRIPTON_TIER: "pro",
      CRIPTON_MAX_PER_CALL: "0.08",
      CRIPTON_SESSION_BUDGET: "0.50",
      CRIPTON_CREDITS_TOKEN: creditToken,
      CRIPTON_XRPL_PAYER_SEED: wallet.seed,
      CRIPTON_XRPL_WS_URL: "ws://127.0.0.1:1",
      CRIPTON_SOLANA_PAYER_KEY: solanaKey,
    });
    const summary = {
      pockets: [{ denomination: "EUR", remaining: "5", oldest_lot_expires_at: null }],
      lots: [],
      usage: [],
      usage_truncated: false,
      usage_complete_from: "2026-09-08",
      meta: { as_of: "2026-10-06T12:00:03.000Z", age_seconds: 0, cache: "miss", stale: false },
    };
    installFetch({ [SUMMARY_URL]: json(summary), [`${API}/v1/pro/xrpl/fee`]: json(FEE) });
    const { code, out, err } = await run([], [NO_MATCH, "And now?"]);
    const feeRequests = apiRequests().filter(({ url }) => url.endsWith("/fee"));

    expect(received.map(({ rest }) => secretsIn(rest, secrets))).toEqual([[], []]);
    expect(received.map(({ authorization }) => authorization)).toEqual([
      [`Bearer ${FAKE_KEY}`],
      [`Bearer ${FAKE_KEY}`],
    ]);
    expect(secretsIn(`${out}\n${err}`, secrets)).toEqual([]);
    // The second request holds the first question and its type, and nothing of the first plan's response.
    for (const text of [
      conclusionOf("xrpl.fee"),
      "economy_drops",
      "queue_full",
      "2026-12-10T10:15:30",
    ]) {
      expect(received[1]?.rest).not.toContain(text);
    }
    expect(messagesOf(received[1]?.body).slice(1)).toEqual([
      { role: "user", content: NO_MATCH },
      { role: "assistant", content: "Chosen type: xrpl.fee" },
      { role: "user", content: "And now?" },
    ]);
    // The plans were real: their requests carried the credit token.
    expect(feeRequests.map(({ headers }) => headers.get("authorization"))).toEqual([
      `Bearer ${creditToken}`,
      `Bearer ${creditToken}`,
    ]);
    expect(code).toBe(0);
  });
});

describe("Model swaps the source and the destination", () => {
  /** The rules leave this question a tie of `xrpl.fee` and `xrpl.prepare_payment`. */
  const draft = (tail = ""): string => `Draft 5 XRP from ${ADDRESS} to ${OTHER}, fee 7${tail}`;
  const DRAFT_OPTIONS = [optionLine(1, "xrpl.fee"), optionLine(2, "xrpl.prepare_payment")];
  const PAYMENT = { source: ADDRESS, destination: OTHER, asset: "XRP", amount: "5" };

  it.each([
    {
      name: "a source and a destination swapped",
      question: draft(),
      inputs: { ...PAYMENT, source: OTHER, destination: ADDRESS },
    },
    {
      name: "a source given as the destination",
      question: draft(),
      inputs: { ...PAYMENT, destination: ADDRESS },
    },
    {
      name: "a destination tag other than the marked one",
      question: draft(", tag 42"),
      inputs: { ...PAYMENT, destinationTag: "7" },
    },
  ])("gives the options for $name", async ({ question, inputs }) => {
    const { baseURL } = await startLlm(chooses("xrpl.payment_readiness", inputs));
    const choice = await chooseByModel(question, ALL_TYPES, [], settingsOf(baseURL), NETWORKS);

    expect(choice).toEqual({ kind: "options", type: typeOf("xrpl.payment_readiness") });
  });

  it("keeps a choice whose roles follow the marks", async () => {
    const inputs = { ...PAYMENT, destinationTag: "42" };
    const { baseURL } = await startLlm(chooses("xrpl.payment_readiness", inputs));
    const choice = await chooseByModel(
      draft(", tag 42"),
      ALL_TYPES,
      [],
      settingsOf(baseURL),
      NETWORKS,
    );

    expect(choice).toMatchObject({ kind: "chosen", inputs });
  });

  it.each([
    {
      name: "swapped roles",
      question: draft(),
      inputs: { ...PAYMENT, source: OTHER, destination: ADDRESS },
    },
    {
      name: "another tag",
      question: draft(", tag 42"),
      inputs: { ...PAYMENT, destinationTag: "7" },
    },
  ])(
    "Model swaps the source and the destination: $name in a run shows the options",
    async ({ question, inputs }) => {
      await useLocalLlm(chooses("xrpl.payment_readiness", inputs));
      const { code, out } = await run([question]);

      expect(seen.err).toEqual([...DRAFT_OPTIONS, TYPE_HINT]);
      expect(out).toBe(turnOut([]));
      expect(apiRequests()).toEqual([]);
      expect(code).toBe(2);
    },
  );
});

describe("Prepared payment chosen by the model is not run", () => {
  // The payment of the recorded readiness response.
  const PAYMENT = {
    source: "rfPKZx9RZZE5HwQPBAw3RbrBoPA3xpCgAW",
    destination: "rL16q76pfGNboFUrUCpggfvubZG662n6Z3",
    asset: "XRP",
    amount: "500",
  };
  /** The rules find no type in this question. */
  const MOVE = `Move ${PAYMENT.amount} XRP from ${PAYMENT.source} to ${PAYMENT.destination} please`;
  const SOURCE = randomBase58(32);
  const DESTINATION = randomBase58(32);
  const MOVE_USDC = `Move 5 USDC from ${SOURCE} to ${DESTINATION} please`;
  const TRANSFER = { source: SOURCE, destination: DESTINATION, mint: "USDC", amount: "5" };
  /** The optional inputs of `xrpl.prepare_payment`, in the type's order; the question gives none. */
  const PREPARE_OPTIONAL = [
    "destinationTag",
    "sourceAsset",
    "sendMaxTolerancePct",
    "feeTier",
    "maxFeeDrops",
  ];
  const PREPARE_ROUTES = {
    [`${XRPL_API}/payment-readiness`]: json(
      recorded("xrpl", "prepare_payment").readiness as Readonly<Record<string, unknown>>,
    ),
    ...FEE_ROUTE,
  };

  it.each([
    { id: "xrpl.prepare_payment", question: MOVE, inputs: PAYMENT },
    { id: "solana.prepare_transfer", question: MOVE_USDC, inputs: TRANSFER },
  ])("offers $id as an option, never as a choice", async ({ id, question, inputs }) => {
    const { baseURL } = await startLlm(chooses(id, inputs));
    const choice = await chooseByModel(question, ALL_TYPES, [], settingsOf(baseURL), NETWORKS);

    expect(choice).toEqual({ kind: "options", type: typeOf(id) });
  });

  it.each([
    { id: "xrpl.prepare_payment", question: MOVE, inputs: PAYMENT },
    { id: "solana.prepare_transfer", question: MOVE_USDC, inputs: TRANSFER },
  ])(
    "Prepared payment chosen by the model is not run: $id without a terminal",
    async ({ id, question, inputs }) => {
      await useLocalLlm(chooses(id, inputs));
      const { code, out } = await run([question]);

      expect(seen.err).toEqual([optionLine(1, id), TYPE_HINT]);
      expect(out).toBe(turnOut([]));
      expect(apiRequests()).toEqual([]);
      expect(code).toBe(2);
    },
  );

  it("[5.2b] Prepared payment chosen by the model is not run: in a terminal it runs once chosen by you, after its five optional prompts", async () => {
    await useLocalLlm(chooses("xrpl.prepare_payment", PAYMENT));
    installFetch(PREPARE_ROUTES);
    // Each optional input that the question did not give is asked, in the type's order; Enter skips it.
    const optional = PREPARE_OPTIONAL.map((name) => promptOf("xrpl.prepare_payment", name));
    const script = ["1", ...optional.map(() => "")];
    const { code } = await runInTerminal([MOVE], script, [OPTION_PROMPT, ...optional]);

    expect(optional.every(isOptionalPrompt)).toBe(true);
    expect(seen.err).toEqual([
      optionLine(1, "xrpl.prepare_payment"),
      OPTION_PROMPT,
      ...optional,
      ...planOf("xrpl.prepare_payment", "you", PAYMENT),
      "xrpl_prepare_payment: ok",
    ]);
    expect(apiPaths()).toEqual(["/v1/xrpl/payment-readiness", "/v1/xrpl/fee"]);
    expect(code).toBe(0);
  });

  it("sends nothing when the developer ends the input at the option", async () => {
    await useLocalLlm(chooses("xrpl.prepare_payment", PAYMENT));
    const { code } = await runInTerminal([MOVE], [], [OPTION_PROMPT]);

    expect(seen.err).toEqual([optionLine(1, "xrpl.prepare_payment"), OPTION_PROMPT]);
    expect(apiRequests()).toEqual([]);
    expect(code).toBe(2);
  });
});
