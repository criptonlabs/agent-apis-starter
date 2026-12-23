import { setTimeout as delay } from "node:timers/promises";
import { Wallet } from "xrpl";
import { describe, expect, it, onTestFinished, vi } from "vite-plus/test";
import { messagesFor } from "../src/dialogue/messages.ts";
import type { InputKind } from "../src/catalog/types.ts";
import { NO_LLM_LINE } from "../src/llm-settings.ts";
import { solana } from "../src/networks/solana.ts";
import { xrpl } from "../src/networks/xrpl.ts";
import { modelInstructions } from "../src/resolve/model.ts";
import { NO_CANDIDATE } from "../src/resolve/options.ts";
import {
  ALL_TYPES,
  API,
  apiPaths,
  apiRequests,
  CHAT_STARTED,
  CHAT_STARTED_ES,
  chatRequests,
  answerOf,
  DEFAULT_MODEL,
  DISCLAIMER,
  FAKE_KEY,
  fakeCreditToken,
  installFetch,
  json,
  llmRoute,
  missingLine,
  onCredits,
  OPENROUTER_CHAT,
  OPTION_PROMPT,
  optionLine,
  planOf,
  recorded,
  quietTerminal,
  run,
  runInTerminal,
  runWith,
  seen,
  sentBodies,
  SOLANA_API,
  SUMMARY_URL,
  turnOut,
  TYPE_HINT,
  typeOf,
  useAgentTests,
  XRPL_API,
} from "./helpers/agent-run.ts";
import type { Answer, Json, Routes } from "./helpers/agent-run.ts";
import { randomBase58 } from "./helpers/base58.ts";
import { withBadChecksum } from "./helpers/checked.ts";
import { startNode } from "./helpers/fake-node.ts";
import {
  settled,
  signedRequests,
  SOLANA_MAINNET,
  solanaPaidRoute,
  xrplPaidRoute,
} from "./helpers/paid-api.ts";
import { indexCost, indexRequests, indexRoute, REQUIREMENTS_PATH } from "./helpers/price-index.ts";
import { fixtureAddress } from "./helpers/fixture-file.ts";
import { modeLines } from "./helpers/modes.ts";
import { solanaSecretKey, solanaSignature, xrplSeed } from "./helpers/secrets.ts";
import {
  badRequest,
  chooses,
  choosesNone,
  CHOOSE_TOOL,
  llmUnreachable,
} from "./helpers/fake-llm.ts";

useAgentTests();

const INVALID_KEY =
  "LLM_API_KEY is not valid: it must not contain spaces, line breaks or non-ASCII characters.";
const OLLAMA_CLOUD_CHAT = "https://ollama.com/v1/chat/completions";
const OLLAMA_LOCAL_CHAT = "http://localhost:11434/v1/chat/completions";

/** The rules find no keyword in it; only the model can choose its type. */
const QUESTION = "What can you check for me?";
/** Two types match it equally: `xrpl.network_health` and `solana.network_health`. */
const TIE = "How is the network health?";
const TIE_OPTIONS = [optionLine(1, "xrpl.network_health"), optionLine(2, "solana.network_health")];

const FEE_ROUTE: Routes = { [`${XRPL_API}/fee`]: json(recorded("xrpl", "fee")) };
const FEE_FREE = "- /v1/xrpl/fee: no charge";
const FEE_TURN = turnOut(answerOf("xrpl.fee"), FEE_FREE);

// The payment of the recorded readiness response.
const PAYMENT = {
  source: "rfPKZx9RZZE5HwQPBAw3RbrBoPA3xpCgAW",
  destination: "rL16q76pfGNboFUrUCpggfvubZG662n6Z3",
  asset: "XRP",
  amount: "500",
};
const PREPARE_QUESTION = `prepare unsigned ${PAYMENT.amount} XRP from ${PAYMENT.source} to ${PAYMENT.destination}`;
const PREPARE_ROUTES: Routes = {
  [`${XRPL_API}/payment-readiness`]: json(
    recorded("xrpl", "prepare_payment").readiness as Readonly<Record<string, unknown>>,
  ),
  ...FEE_ROUTE,
};

const FEE_DATA = recorded("xrpl", "fee");
const READINESS_DATA = recorded("xrpl", "prepare_payment").readiness as Json;
const PRO_FEE = `${API}/v1/pro/xrpl/fee`;
const PRO_READINESS = `${API}/v1/pro/xrpl/payment-readiness`;

/** An LLM key and an OpenRouter route whose model answers in turn. */
function modelAnswers(...answers: readonly (() => Response)[]): Routes {
  process.env["LLM_API_KEY"] = FAKE_KEY;
  return llmRoute(OPENROUTER_CHAT, ...answers);
}

async function sentChats(): Promise<{ url: string; model: unknown; authorization: unknown }[]> {
  return Promise.all(
    chatRequests().map(async (request) => {
      const body = (await request.clone().json()) as { model?: unknown };
      return {
        url: request.url,
        model: body.model,
        authorization: request.headers.get("authorization"),
      };
    }),
  );
}

// Payments from a throwaway wallet generated in memory for one test; never written, logged or funded.
// The node is a local one, or a closed local port.
function enablePayments(wsUrl = "ws://127.0.0.1:1"): Wallet {
  const wallet = Wallet.generate();
  Object.assign(process.env, {
    CRIPTON_TIER: "pro",
    CRIPTON_MAX_PER_CALL: "0.08",
    CRIPTON_SESSION_BUDGET: "0.50",
    CRIPTON_XRPL_PAYER_SEED: wallet.seed,
    CRIPTON_XRPL_WS_URL: wsUrl,
  });
  return wallet;
}

// The credit summary of a wallet with the given made-up units per denomination.
function summaryRoute(units: Readonly<Record<string, string>> = { EUR: "5" }): Routes {
  const pockets = Object.entries(units).map(([denomination, remaining]) => ({
    denomination,
    remaining,
    oldest_lot_expires_at: null,
  }));
  const summary = {
    pockets,
    lots: [],
    usage: [],
    usage_truncated: false,
    usage_complete_from: "2026-09-08",
    meta: { as_of: "2026-10-06T12:00:03.000Z", age_seconds: 0, cache: "miss", stale: false },
  };
  return { [SUMMARY_URL]: json(summary) };
}

describe("Agent start-up", () => {
  it("Defaults target OpenRouter", async () => {
    installFetch(modelAnswers(choosesNone));
    const { out, err } = await run([QUESTION]);

    expect(await sentChats()).toEqual([
      { url: OPENROUTER_CHAT, model: DEFAULT_MODEL, authorization: `Bearer ${FAKE_KEY}` },
    ]);
    expect(out).not.toContain(FAKE_KEY);
    expect(err).not.toContain(FAKE_KEY);
  });

  it("No key with the default endpoint", async () => {
    installFetch(FEE_ROUTE);
    const { code, out } = await run(["xrpl fee now"]);

    expect(seen.err).toEqual([...planOf("xrpl.fee", "rules"), "xrpl_fee: ok"]);
    expect(out).toBe(FEE_TURN);
    expect(chatRequests()).toEqual([]);
    expect(code).toBe(0);
  });

  it("Refused start has no disclaimer", async () => {
    process.env["LLM_API_KEY"] = `${FAKE_KEY} 2`;
    const { code, out } = await run([QUESTION]);

    expect(code).toBe(1);
    expect(out).toBe("");
    expect(seen.out).toEqual([]);
  });

  it("No key with a remote endpoint", async () => {
    process.env.LLM_BASE_URL = "https://ollama.com/v1";
    process.env.LLM_MODEL = "gpt-oss:120b";
    const { code, out } = await run([TIE]);

    expect(seen.err).toEqual([NO_LLM_LINE, ...TIE_OPTIONS, TYPE_HINT]);
    expect(out).toBe(turnOut([]));
    expect(seen.requests).toEqual([]);
    expect(code).toBe(2);
  });

  it("Local Ollama without a key", async () => {
    process.env.LLM_BASE_URL = "http://localhost:11434/v1";
    process.env.LLM_MODEL = "gemma4";
    installFetch(llmRoute(OLLAMA_LOCAL_CHAT, choosesNone));
    const { code } = await run([QUESTION]);

    expect(await sentChats()).toEqual([
      { url: OLLAMA_LOCAL_CHAT, model: "gemma4", authorization: null },
    ]);
    expect(seen.err).toEqual([NO_CANDIDATE]);
    expect(code).toBe(2);
  });

  it("Hosted endpoint with a key", async () => {
    process.env.LLM_BASE_URL = "https://ollama.com/v1";
    process.env["LLM_API_KEY"] = FAKE_KEY;
    process.env.LLM_MODEL = "gpt-oss:120b";
    installFetch(llmRoute(OLLAMA_CLOUD_CHAT, choosesNone));
    const { out, err } = await run([QUESTION]);

    expect(await sentChats()).toEqual([
      { url: OLLAMA_CLOUD_CHAT, model: "gpt-oss:120b", authorization: `Bearer ${FAKE_KEY}` },
    ]);
    expect(out).not.toContain(FAKE_KEY);
    expect(err).not.toContain(FAKE_KEY);
  });

  it("Empty LLM variables count as unset", async () => {
    Object.assign(process.env, { LLM_API_KEY: "", LLM_BASE_URL: "", LLM_MODEL: "" });
    const { code, out } = await run([QUESTION]);

    expect(seen.err).toEqual([NO_LLM_LINE, NO_CANDIDATE]);
    expect(out).toBe(turnOut([]));
    expect(seen.requests).toEqual([]);
    expect(code).toBe(2);
  });

  it("Key that cannot be sent", async () => {
    const codes: number[] = [];
    for (const key of [`${FAKE_KEY} 2`, `${FAKE_KEY}\n2`, `${FAKE_KEY}é`]) {
      process.env["LLM_API_KEY"] = key;
      codes.push((await run([QUESTION])).code);
    }

    // The same line for every key: its value is never printed.
    expect(seen.err).toEqual([INVALID_KEY, INVALID_KEY, INVALID_KEY]);
    expect(seen.out).toEqual([]);
    expect(codes).toEqual([1, 1, 1]);
    expect(seen.requests).toHaveLength(0);
  });

  it("Invalid AGENT_HISTORY_TURNS", async () => {
    process.env["LLM_API_KEY"] = FAKE_KEY;
    process.env.AGENT_HISTORY_TURNS = "0";
    const { code, err } = await run([QUESTION]);

    expect(code).toBe(1);
    expect(err).toContain("AGENT_HISTORY_TURNS");
    expect(seen.requests).toHaveLength(0);
  });

  it("LLM endpoint unreachable", async () => {
    process.env.LLM_BASE_URL = "https://llm.example.com/v1";
    process.env["LLM_API_KEY"] = FAKE_KEY;
    const chatUrl = "https://llm.example.com/v1/chat/completions";
    installFetch(llmRoute(chatUrl, llmUnreachable));
    const { code, out, err } = await run([QUESTION]);

    // One line, and no options.
    expect(seen.err).toHaveLength(1);
    expect(err).toContain("LLM_BASE_URL=https://llm.example.com/v1");
    expect(err).toContain(`LLM_MODEL=${DEFAULT_MODEL}`);
    expect(out).toBe(turnOut([]));
    expect(`${out}\n${err}`).not.toContain(FAKE_KEY);
    // The chat request is the only one: nothing went to the Criptonlabs API.
    expect(seen.requests.map((request) => request.url)).toEqual([chatUrl]);
    expect(code).toBe(1);
  });

  it("LLM_BASE_URL that does not parse", async () => {
    process.env.LLM_BASE_URL = "llm.example.com/v1";
    process.env["LLM_API_KEY"] = FAKE_KEY;
    const { code, out } = await run([QUESTION]);

    expect(seen.err).toEqual([
      `LLM request failed (LLM_BASE_URL=not a valid URL, LLM_MODEL=${DEFAULT_MODEL}): TypeError: Invalid URL`,
    ]);
    expect(out).toBe(turnOut([]));
    expect(code).toBe(1);
  });
});

describe("Agent run", () => {
  it("Answers a question once and reads no input", async () => {
    installFetch(modelAnswers(choosesNone));
    const { code, out } = await run([QUESTION], ["Another question"]);

    expect(seen.err).toEqual([NO_CANDIDATE]);
    expect(out).toBe(turnOut([]));
    expect(chatRequests()).toHaveLength(1);
    expect(code).toBe(2);
  });

  it("Sends the instructions as the system message", async () => {
    installFetch(modelAnswers(choosesNone));
    await run([QUESTION]);
    const [body] = await sentBodies();

    expect(body?.messages).toEqual([
      { role: "system", content: modelInstructions(ALL_TYPES) },
      { role: "user", content: QUESTION },
    ]);
  });

  it("No submission or top-up tool reaches the model", async () => {
    Object.assign(process.env, {
      CRIPTON_TIER: "pro",
      CRIPTON_MAX_PER_CALL: "0.01",
      CRIPTON_SESSION_BUDGET: "0.05",
      // Throwaway keys generated in memory for this test only; never written, logged or funded.
      CRIPTON_XRPL_PAYER_SEED: Wallet.generate().seed,
      CRIPTON_XRPL_WS_URL: "ws://127.0.0.1:1",
      CRIPTON_XRPL_SEND_MAX: "XRP=1",
      CRIPTON_XRPL_SEND_BUDGET: "XRP=2",
      CRIPTON_SOLANA_PAYER_KEY: randomBase58(64),
      CRIPTON_SOLANA_SEND_MAX: "SOL=1",
      CRIPTON_SOLANA_SEND_BUDGET: "SOL=2",
      CRIPTON_TOPUP_MAX: "1",
      CRIPTON_TOPUP_BUDGET: "2",
    });
    installFetch(modelAnswers(choosesNone));
    await run([QUESTION]);
    const [body] = await sentBodies();
    const offered = [
      ...Object.keys(xrpl.tools({ onApiCall: () => undefined })),
      ...Object.keys(solana.tools({ onApiCall: () => undefined })),
    ];
    const sent = JSON.stringify(body);

    // The guard means something only when the kits do offer these tools.
    expect(offered).toContain("xrpl_submit_payment");
    expect(offered).toContain("solana_submit_transfer");
    expect((body?.tools ?? []).map((tool) => tool.function.name)).toEqual([CHOOSE_TOOL]);
    for (const name of offered.filter((tool) => /submit|topup/.test(tool))) {
      expect(sent).not.toContain(name);
    }
  });

  it("Plan precedes the requests", async () => {
    installFetch(PREPARE_ROUTES);
    const { code } = await run([PREPARE_QUESTION]);
    const plan = planOf("xrpl.prepare_payment", "rules", PAYMENT);

    // One `err` call per line, and every line of the plan before the first request.
    expect(plan).toHaveLength(8);
    expect(seen.err).toEqual([...plan, "xrpl_prepare_payment: ok"]);
    expect(seen.errAtRequest).toEqual([plan.length, plan.length]);
    expect(apiPaths()).toEqual(["/v1/xrpl/payment-readiness", "/v1/xrpl/fee"]);
    expect(code).toBe(0);
  });

  it("Plan precedes the requests: a plan of one route", async () => {
    installFetch(FEE_ROUTE);
    await run(["xrpl fee now"]);

    expect(seen.err).toEqual([...planOf("xrpl.fee", "rules"), "xrpl_fee: ok"]);
    expect(seen.errAtRequest).toEqual([6]);
  });

  it("Plan precedes the requests: on the pro tier only the price index read comes first", async () => {
    process.env.CRIPTON_TIER = "pro";
    installFetch({
      ...indexRoute(),
      [PRO_READINESS]: json(READINESS_DATA),
      [PRO_FEE]: json(FEE_DATA),
    });
    const { code } = await run([PREPARE_QUESTION]);
    const plan = planOf("xrpl.prepare_payment", "rules", PAYMENT, indexCost);

    expect(seen.err).toEqual([...plan, "xrpl_prepare_payment: ok"]);
    expect(apiPaths()).toEqual([
      REQUIREMENTS_PATH,
      "/v1/pro/xrpl/payment-readiness",
      "/v1/pro/xrpl/fee",
    ]);
    expect(seen.errAtRequest).toEqual([0, plan.length, plan.length]);
    expect(code).toBe(0);
  });

  it("[5.2a] Questions on both networks in one chat", async () => {
    const xrplAddress = "rnCTVAkZhHvvDFC6UQwHyih9Zy4ikDGBaA";
    const solanaAddress = fixtureAddress("<address-2>");
    installFetch({
      [`${XRPL_API}/address/${xrplAddress}/kind`]: json(recorded("xrpl", "address_kind")),
      [`${SOLANA_API}/address/${solanaAddress}/kind`]: json(recorded("solana", "address_kind")),
    });
    const questions = [
      `What kind of address is ${xrplAddress}?`,
      `What kind of address is ${solanaAddress}?`,
    ];
    const { code, out } = await run([], questions);

    expect(seen.err).toEqual([
      CHAT_STARTED,
      ...planOf("xrpl.address_kind", "rules", { address: xrplAddress }),
      "xrpl_address_kind: ok",
      ...planOf("solana.address_kind", "rules", { address: solanaAddress }),
      "solana_address_kind: ok",
    ]);
    expect(apiPaths()).toEqual([
      `/v1/xrpl/address/${xrplAddress}/kind`,
      `/v1/solana/address/${solanaAddress}/kind`,
    ]);
    expect(out).toBe(
      [
        turnOut(answerOf("xrpl.address_kind"), `- /v1/xrpl/address/${xrplAddress}/kind: no charge`),
        turnOut(
          answerOf("solana.address_kind"),
          `- /v1/solana/address/${solanaAddress}/kind: no charge`,
        ),
      ].join("\n"),
    );
    expect(code).toBe(0);
  });

  it("Prints a prepared transaction only in its own turn", async () => {
    installFetch(PREPARE_ROUTES);
    const { code, out } = await run([], [PREPARE_QUESTION, "xrpl fee now"]);
    // What the kit tool returns for the same payment, asked again over the same answers.
    const returned = (await xrpl
      .tools({ onApiCall: () => undefined })
      .xrpl_prepare_payment?.execute(PAYMENT)) as {
      readonly transaction: unknown;
    };
    const prepared = turnOut(
      [
        typeOf("xrpl.prepare_payment").conclude([returned]),
        "Unsigned transaction (xrpl_prepare_payment):",
        JSON.stringify(returned.transaction, null, 2),
        ...modeLines("balanced", typeOf("xrpl.prepare_payment"), [returned]),
      ],
      "- /v1/xrpl/payment-readiness: no charge",
      FEE_FREE,
    );

    expect(out).toBe([prepared, FEE_TURN].join("\n"));
    expect(out.split("Unsigned transaction (")).toHaveLength(2);
    expect(code).toBe(0);
  });
});

describe("Printed text", () => {
  it("Error output stays on one line", async () => {
    installFetch(modelAnswers(badRequest("Bad\r\nrequest")));
    const { code } = await run([QUESTION]);

    expect(seen.err).toEqual([
      `LLM request failed (LLM_BASE_URL=https://openrouter.ai/api/v1, LLM_MODEL=${DEFAULT_MODEL}, HTTP 400): AI_APICallError: Bad request`,
    ]);
    expect(code).toBe(1);
  });

  it("LLM answer that cannot be read", async () => {
    const unreadable = "UNREADABLE-TEXT of the endpoint";
    installFetch(modelAnswers(() => Response.json({ choices: unreadable })));
    const { code, out, err } = await run([QUESTION]);

    expect(seen.err).toHaveLength(1);
    expect(seen.err[0]).toMatch(/^LLM request failed \(.*\): AI_APICallError$/);
    expect(out).not.toContain(unreadable);
    expect(err).not.toContain(unreadable);
    expect(code).toBe(1);
  });
});

describe("Agent chat", () => {
  it("[5.2a] Starts without a question and ends with the input", async () => {
    const { code, out, err } = await run([]);

    expect(err).toBe(CHAT_STARTED);
    expect(out).toBe("");
    expect(code).toBe(0);
    expect(seen.requests).toHaveLength(0);
  });

  it("[5.2a] Spanish chat keeps the plan in English: the first err line is the Spanish chat line", async () => {
    Object.assign(process.env, { AGENT_LANGUAGE: "es", NO_COLOR: "1" });
    installFetch({ [`${XRPL_API}/fee`]: json(recorded("xrpl", "fee")) });
    const { code } = await runWith([], ["xrpl fee now"], {
      interactive: true,
      terminal: quietTerminal(),
    });

    expect(seen.err[0]).toBe(CHAT_STARTED_ES);
    expect(seen.err[0]).toContain("/help");
    expect(seen.err[0]).toContain("/exit");
    expect(code).toBe(0);
  });

  it("[5.2a] A piped chat under AGENT_LANGUAGE=es starts with the English chat line", async () => {
    process.env.AGENT_LANGUAGE = "es";
    const { code, err } = await run([]);

    expect(err).toBe(CHAT_STARTED);
    expect(code).toBe(0);
  });

  it("[5.2a] Starts with a blank question", async () => {
    installFetch(modelAnswers(choosesNone));
    const { code, out } = await run(["  "], [QUESTION]);

    expect(seen.err).toEqual([CHAT_STARTED, NO_CANDIDATE]);
    expect(out).toBe(turnOut([]));
    expect(code).toBe(0);
  });

  it("[5.2a] Answers each line and skips the blank ones", async () => {
    installFetch(modelAnswers(choosesNone, choosesNone));
    const { code, out } = await run([], ["", "Question 1", "   ", "Question 2", ""]);

    expect(out).toBe([turnOut([]), turnOut([])].join("\n"));
    expect(seen.err).toEqual([CHAT_STARTED, NO_CANDIDATE, NO_CANDIDATE]);
    expect(chatRequests()).toHaveLength(2);
    expect(code).toBe(0);
  });

  it("Drops a turn whose LLM call fails and goes on", async () => {
    installFetch({
      ...FEE_ROUTE,
      ...modelAnswers(chooses("xrpl.fee"), llmUnreachable, choosesNone),
    });
    const { code, out, err } = await run([], ["Question 1", "Question 2", "Question 3"]);
    const bodies = await sentBodies();

    expect(out).toBe([FEE_TURN, turnOut([]), turnOut([])].join("\n"));
    expect(err).toContain("LLM request failed (LLM_BASE_URL=https://openrouter.ai/api/v1");
    expect(bodies.at(-1)?.messages).toEqual([
      { role: "system", content: modelInstructions(ALL_TYPES) },
      { role: "user", content: "Question 1" },
      { role: "assistant", content: "Chosen type: xrpl.fee" },
      { role: "user", content: "Question 3" },
    ]);
    expect(code).toBe(0);
  });

  it.each([
    { name: "the last 5 turns by default", env: {}, firstTurns: [1, 1, 1, 1, 1, 1, 2] },
    {
      name: "the last 2 turns (AGENT_HISTORY_TURNS=2)",
      env: { AGENT_HISTORY_TURNS: "2" },
      firstTurns: [1, 1, 1, 2],
    },
    {
      name: "the last turn (AGENT_HISTORY_TURNS=1)",
      env: { AGENT_HISTORY_TURNS: "1" },
      firstTurns: [1, 1, 2],
    },
  ])("Sends each question after $name", async ({ env, firstTurns }) => {
    Object.assign(process.env, env);
    installFetch({ ...FEE_ROUTE, ...modelAnswers(...firstTurns.map(() => chooses("xrpl.fee"))) });
    await run(
      [],
      firstTurns.map((_, index) => `Question ${index + 1}`),
    );
    const sent = (await sentBodies()).map(({ messages }) => messages.map(({ content }) => content));

    // Each request: the instructions, the turns from `first` on with their chosen types, and the new question.
    const expected = firstTurns.map((first, index) => {
      const earlier = Array.from({ length: index + 1 - first }, (_, turn) => [
        `Question ${first + turn}`,
        "Chosen type: xrpl.fee",
      ]).flat();
      return [modelInstructions(ALL_TYPES), ...earlier, `Question ${index + 1}`];
    });
    expect(sent).toEqual(expected);
  });

  it("[5.2a] reads every answer from the chat's one line reader", async () => {
    installFetch({
      ...modelAnswers(choosesNone),
      ...FEE_ROUTE,
      [`${SOLANA_API}/health`]: json(recorded("solana", "network_health")),
    });
    const { code, out } = await runInTerminal([], [TIE, "2", "xrpl fee now"], [OPTION_PROMPT]);

    expect(seen.err.filter((line) => line !== CHAT_STARTED)).toEqual([
      ...TIE_OPTIONS,
      OPTION_PROMPT,
      ...planOf("solana.network_health", "you"),
      "solana_network_health: ok",
      ...planOf("xrpl.fee", "rules"),
      "xrpl_fee: ok",
    ]);
    expect(apiPaths()).toEqual(["/v1/solana/health", "/v1/xrpl/fee"]);
    expect(out.split(DISCLAIMER)).toHaveLength(3);
    expect(chatRequests()).toHaveLength(1);
    expect(code).toBe(0);
  });
});

describe("Payments and credits", () => {
  it("Session budget missing", async () => {
    enablePayments();
    delete process.env.CRIPTON_SESSION_BUDGET;
    const { code, err } = await run([QUESTION]);

    expect(code).toBe(1);
    expect(err).toMatch(/^invalid-input: .*\(field CRIPTON_SESSION_BUDGET\)$/);
    expect(seen.requests).toHaveLength(0);
  });

  it("Invalid Solana payer key refuses the start and names its field", async () => {
    const badKey = "not-a-solana-secret-key";
    Object.assign(process.env, {
      CRIPTON_TIER: "pro",
      CRIPTON_MAX_PER_CALL: "0.08",
      CRIPTON_SESSION_BUDGET: "0.50",
      CRIPTON_SOLANA_PAYER_KEY: badKey,
    });
    const { code, out, err } = await run([QUESTION]);

    expect(code).toBe(1);
    expect(err).toMatch(/^invalid-input: .*\(field CRIPTON_SOLANA_PAYER_KEY\)$/);
    expect(out).toBe("");
    expect(`${out}\n${err}`).not.toContain(badKey);
    expect(seen.requests).toHaveLength(0);
  });

  it("Credit token without the pro tier", async () => {
    const creditToken = fakeCreditToken();
    process.env.CRIPTON_CREDITS_TOKEN = creditToken;
    const { code, out, err } = await run([QUESTION]);

    expect(code).toBe(1);
    expect(err).toMatch(/^invalid-input: .*\(field CRIPTON_TIER\)$/);
    expect(`${out}\n${err}`).not.toContain(creditToken);
    expect(seen.requests).toHaveLength(0);
  });

  describe("Routes and cost of each turn", () => {
    it("Turn without requests", async () => {
      installFetch(modelAnswers(choosesNone));
      const { code, out } = await run([TIE]);

      expect(out).toBe(["API requests: none.", DISCLAIMER].join("\n"));
      expect(seen.err).toEqual([...TIE_OPTIONS, TYPE_HINT]);
      expect(code).toBe(2);
    });

    it("No credit summary is read without a token", async () => {
      enablePayments();
      installFetch({ ...summaryRoute(), ...modelAnswers(choosesNone) });
      const { out } = await run([QUESTION]);

      expect(apiRequests()).toEqual([]);
      expect(out).toBe(turnOut([]));
      expect(seen.err).toEqual([NO_CANDIDATE]);
    });

    it("No credit summary is read when the start is refused", async () => {
      Object.assign(process.env, {
        CRIPTON_TIER: "pro",
        CRIPTON_CREDITS_TOKEN: fakeCreditToken(),
        LLM_API_KEY: `${FAKE_KEY} 2`,
      });
      installFetch(summaryRoute());
      const { code } = await run([QUESTION]);

      expect(code).toBe(1);
      expect(seen.requests).toEqual([]);
    });

    it.each([
      { name: "--list", argv: ["--list"], code: 0, paths: [] },
      { name: "an unknown --type", argv: ["--type", "xrpl.unknown"], code: 1, paths: [] },
      {
        name: "a question that ends with options",
        argv: [TIE],
        code: 2,
        paths: [REQUIREMENTS_PATH],
      },
      { name: "a missing input", argv: ["account summary please"], code: 2, paths: [] },
    ])("No credit read without a plan: $name", async ({ argv, code, paths }) => {
      Object.assign(process.env, { CRIPTON_TIER: "pro", CRIPTON_CREDITS_TOKEN: fakeCreditToken() });
      installFetch({
        ...indexRoute(),
        ...summaryRoute(),
        [`${API}/v1/pro/xrpl/fee`]: json(recorded("xrpl", "fee")),
      });
      const result = await run(argv);

      // Only the price index read, sent with no credential, when an option line needs a cost.
      expect(seen.requests.map(({ url }) => new URL(url).pathname)).toEqual(paths);
      for (const { headers } of seen.requests) {
        expect(headers.has("authorization")).toBe(false);
        expect(headers.has("payment-signature")).toBe(false);
      }
      expect(result.code).toBe(code);
    });

    it("reads the credit summary once, just before the first plan runs", async () => {
      Object.assign(process.env, { CRIPTON_TIER: "pro", CRIPTON_CREDITS_TOKEN: fakeCreditToken() });
      installFetch({
        ...indexRoute(),
        ...summaryRoute(),
        [`${API}/v1/pro/xrpl/fee`]: json(recorded("xrpl", "fee")),
      });
      const { code } = await run(["xrpl fee now"]);

      expect(apiPaths()).toEqual([
        REQUIREMENTS_PATH,
        "/v1/pro/credits/summary",
        "/v1/pro/xrpl/fee",
      ]);
      expect(code).toBe(0);
    });
  });
});

const LONG_LINE = "Question refused: it has more than 2,000 characters.";

const secretLine = (kind: string): string =>
  `Question refused: it holds what looks like ${kind}. Never paste a secret into a question.`;

/** Every run of 8 characters of a value, so a test can tell that nothing of it was printed or sent. */
function runsOf(value: string): string[] {
  return Array.from({ length: Math.max(value.length - 7, 0) }, (_, start) =>
    value.slice(start, start + 8),
  );
}

/** The bodies and URLs of every request sent, as text. */
async function sentText(): Promise<string> {
  const parts = await Promise.all(
    seen.requests.map(async (request) => `${request.url}\n${await request.clone().text()}`),
  );
  return parts.join("\n");
}

// Throwaway secrets generated in memory for each test; never written, logged or funded.
const SECRET_CASES = [
  {
    name: "an XRPL secp256k1 family seed",
    value: () => xrplSeed("secp256k1"),
    kind: "an XRPL family seed",
  },
  {
    name: "an XRPL ed25519 family seed",
    value: () => xrplSeed("ed25519"),
    kind: "an XRPL family seed",
  },
  {
    name: "a Solana secret key in base58",
    value: () => solanaSecretKey().base58,
    kind: "a Solana secret key",
  },
  {
    name: "a Solana secret key as a JSON array",
    value: () => solanaSecretKey().jsonArray,
    kind: "a JSON key array",
  },
  { name: "a credit token", value: fakeCreditToken, kind: "a credit token" },
  { name: "the configured LLM key", value: () => FAKE_KEY, kind: "the LLM key" },
];

describe("Question holding a secret", () => {
  it.each(SECRET_CASES)(
    "Question holding a secret: $name on the command line",
    async ({ value, kind }) => {
      const secret = value();
      installFetch({ ...FEE_ROUTE, ...modelAnswers(chooses("xrpl.fee")) });
      const { code, out, err } = await run([`What is the xrpl fee? ${secret}`]);

      expect(seen.err).toEqual([secretLine(kind)]);
      expect(runsOf(secret).filter((run) => `${out}\n${err}`.includes(run))).toEqual([]);
      expect(seen.requests).toEqual([]);
      expect(code).toBe(1);
    },
  );

  it.each(SECRET_CASES)(
    "Question holding a secret: $name in a chat stays out of the history",
    async ({ value, kind }) => {
      const secret = value();
      installFetch({ ...FEE_ROUTE, ...modelAnswers(chooses("xrpl.fee")) });
      const { code, out, err } = await run([], [`Check this: ${secret}`, QUESTION]);
      const bodies = await sentBodies();
      const sent = await sentText();

      expect(seen.err).toContain(secretLine(kind));
      expect(runsOf(secret).filter((run) => `${out}\n${err}`.includes(run))).toEqual([]);
      // URLs and bodies only: the LLM key goes in the authorization header, as it should.
      expect(runsOf(secret).filter((run) => sent.includes(run))).toEqual([]);
      expect(bodies.map(({ messages }) => messages.map(({ content }) => content))).toEqual([
        [modelInstructions(ALL_TYPES), QUESTION],
      ]);
      expect(apiPaths()).toEqual(["/v1/xrpl/fee"]);
      expect(out.endsWith(FEE_TURN)).toBe(true);
      expect(code).toBe(0);
    },
  );
});

describe("Signature is not a secret key", () => {
  it("fills the signature input of a payment verification", async () => {
    const signature = solanaSignature();
    const recipient = randomBase58(32);
    const { code } = await run([`Verify that ${signature} delivered 5 USDC to ${recipient}`]);
    const plan = planOf("solana.payment_verify", "rules", {
      signature,
      recipient,
      mint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
      amount: "5",
    });

    expect(seen.err.slice(0, plan.length)).toEqual(plan);
    expect(seen.err).not.toContain(secretLine("a Solana secret key"));
    expect(apiPaths()).toEqual(["/v1/solana/payment/verify"]);
    expect(code).toBe(1);
  });
});

describe("Long question", () => {
  it("Long question: 2,001 characters are refused with one line and no request", async () => {
    installFetch({ ...FEE_ROUTE, ...modelAnswers(chooses("xrpl.fee")) });
    const { code } = await run(["What is the xrpl fee? ".padEnd(2001, "x")]);

    expect(seen.err).toEqual([LONG_LINE]);
    expect(seen.requests).toEqual([]);
    expect(code).toBe(1);
  });

  it("Long question: 2,000 characters that the rules resolve are answered", async () => {
    installFetch(FEE_ROUTE);
    const { code, out } = await run(["What is the xrpl fee? ".padEnd(2000, "x")]);

    expect(out).toBe(FEE_TURN);
    expect(apiPaths()).toEqual(["/v1/xrpl/fee"]);
    expect(code).toBe(0);
  });

  it("Long question: 1,000,000 characters are refused within the default timeout", async () => {
    const { code } = await run(["a".repeat(1_000_000)]);

    expect(seen.err).toEqual([LONG_LINE]);
    expect(seen.requests).toEqual([]);
    expect(code).toBe(1);
  });

  it("Long question: the chat goes on after it", async () => {
    installFetch(FEE_ROUTE);
    const { code, out } = await run([], ["x".repeat(2001), "xrpl fee now"]);

    expect(seen.err).toContain(LONG_LINE);
    expect(out.endsWith(FEE_TURN)).toBe(true);
    expect(apiPaths()).toEqual(["/v1/xrpl/fee"]);
    expect(code).toBe(0);
  });
});

describe("Start-up refusals send nothing", () => {
  const API_HOST_LINE = "LLM_BASE_URL is refused: it points to the Criptonlabs API host.";
  const PLAIN_HTTP_LINE =
    "LLM_BASE_URL is refused: plain http is only for a loopback host (localhost, 127.0.0.1 or [::1]).";

  it.each([
    {
      name: "the API host",
      env: { LLM_BASE_URL: "https://api.criptonlabs.com/v1" },
      line: API_HOST_LINE,
    },
    {
      name: "the host of CRIPTON_API_URL in upper case",
      env: {
        CRIPTON_API_URL: "https://api.example.test",
        LLM_BASE_URL: "https://API.EXAMPLE.TEST/v1",
      },
      line: API_HOST_LINE,
    },
    {
      name: "the API host while CRIPTON_API_URL is another host",
      env: {
        CRIPTON_API_URL: "https://api.example.test",
        LLM_BASE_URL: "https://api.criptonlabs.com/v1",
      },
      line: API_HOST_LINE,
    },
    {
      name: "plain http on a remote host",
      env: { LLM_BASE_URL: "http://llm.example.com/v1" },
      line: PLAIN_HTTP_LINE,
    },
  ])("LLM base URL on $name: refused before any request", async ({ env, line }) => {
    Object.assign(process.env, { LLM_API_KEY: FAKE_KEY, ...env });
    const { code, out, err } = await run([QUESTION]);

    expect(seen.err).toEqual([line]);
    expect(err).not.toContain(env.LLM_BASE_URL);
    expect(out).toBe("");
    expect(seen.requests).toEqual([]);
    expect(code).toBe(1);
  });

  it("LLM base URL on another port of the CRIPTON_API_URL host starts", async () => {
    const api = "http://localhost:3000";
    Object.assign(process.env, {
      LLM_API_KEY: FAKE_KEY,
      LLM_BASE_URL: "http://localhost:11434/v1",
      CRIPTON_API_URL: api,
    });
    installFetch({
      [`${api}/v1/xrpl/fee`]: json(recorded("xrpl", "fee")),
      ...llmRoute(OLLAMA_LOCAL_CHAT, chooses("xrpl.fee")),
    });
    const { code } = await run([QUESTION]);

    expect(seen.requests.map(({ url }) => url)).toEqual([OLLAMA_LOCAL_CHAT, `${api}/v1/xrpl/fee`]);
    expect(code).toBe(0);
  });

  it("LLM base URL on the CRIPTON_API_URL host and port is refused", async () => {
    Object.assign(process.env, {
      LLM_API_KEY: FAKE_KEY,
      LLM_BASE_URL: "http://localhost:3000/v1",
      CRIPTON_API_URL: "http://localhost:3000",
    });
    const { code, out } = await run([QUESTION]);

    expect(seen.err).toEqual(["LLM_BASE_URL is refused: it points to the Criptonlabs API host."]);
    expect(out).toBe("");
    expect(seen.requests).toEqual([]);
    expect(code).toBe(1);
  });

  it("Plain http LLM on a loopback host starts", async () => {
    Object.assign(process.env, {
      LLM_API_KEY: FAKE_KEY,
      LLM_BASE_URL: "http://localhost:11434/v1",
    });
    installFetch({ ...FEE_ROUTE, ...llmRoute(OLLAMA_LOCAL_CHAT, chooses("xrpl.fee")) });
    const { code } = await run([QUESTION]);

    expect(seen.requests.map(({ url }) => url)).toEqual([OLLAMA_LOCAL_CHAT, `${XRPL_API}/fee`]);
    expect(code).toBe(0);
  });

  it.each([
    {
      name: "--type",
      argv: ["--type", "xrpl.fee", "--type", "solana.network_health"],
      names: ["--type"],
    },
    {
      name: "--profile",
      argv: ["--profile", "market", "--profile", "operations", "xrpl fee now"],
      names: ["--profile"],
    },
    {
      name: "the same --input name",
      argv: [
        "--type",
        "xrpl.account_lines",
        "--input",
        `address=${PAYMENT.source}`,
        "--input",
        `address=${PAYMENT.destination}`,
      ],
      names: ["--input", "address"],
    },
  ])("Repeated flag: $name refuses the start", async ({ argv, names }) => {
    installFetch(FEE_ROUTE);
    const { code, out, err } = await run(argv);

    expect(seen.err).toHaveLength(1);
    for (const name of names) expect(err).toContain(name);
    expect(out).toBe("");
    expect(seen.requests).toEqual([]);
    expect(code).toBe(1);
  });
});

describe("Word input that is too long", () => {
  const LINES_PATH = `/v1/xrpl/account/${PAYMENT.source}/lines`;
  const LINES_ROUTE: Routes = { [`${API}${LINES_PATH}`]: json(recorded("xrpl", "account_lines")) };
  const linesWith = (marker: string): string[] => [
    "--type",
    "xrpl.account_lines",
    "--input",
    `address=${PAYMENT.source}`,
    "--input",
    `marker=${marker}`,
  ];
  const REFUSED = `Invalid value for the input marker of xrpl.account_lines: ${messagesFor("en").formatLine("word")}`;

  it.each([
    { name: "129 characters", marker: "m".repeat(129) },
    { name: "a zero-width space", marker: "page\u200b2" },
    { name: "a control character", marker: "page\u00072" },
  ])("Word input that is too long: refuses $name before any request", async ({ marker }) => {
    installFetch(LINES_ROUTE);
    const { code } = await run(linesWith(marker));

    expect(seen.err).toEqual([REFUSED]);
    expect(seen.requests).toEqual([]);
    expect(code).toBe(1);
  });

  it("Word input that is too long: accepts 128 characters", async () => {
    installFetch(LINES_ROUTE);
    const marker = "m".repeat(128);
    const { code } = await run(linesWith(marker));

    expect(seen.err).toContain(`Inputs: address=${PAYMENT.source}, marker=${marker}`);
    expect(apiPaths()).toEqual([LINES_PATH]);
    expect(code).toBe(0);
  });
});

describe("Invisible characters in a conclusion", () => {
  it("Invisible characters are escaped: in a conclusion", async () => {
    const characters = [
      "\u200b",
      "\u2060",
      "\ufeff",
      "\u00ad",
      "\u180e",
      "\u2028",
      "\u2029",
      "\u{e0041}",
    ];
    const invisible = characters.join("");
    const fee = recorded("xrpl", "fee");
    const congestion = fee.congestion as Readonly<Record<string, unknown>>;
    installFetch({
      [`${XRPL_API}/fee`]: json({ ...fee, congestion: { ...congestion, band: `low${invisible}` } }),
    });
    const { code, out } = await run(["xrpl fee now"]);

    expect(out).toContain(
      "Congestion: low\\u200b\\u2060\\ufeff\\u00ad\\u180e\\u2028\\u2029\\udb40\\udc41.",
    );
    for (const character of characters) expect(out).not.toContain(character);
    expect(code).toBe(0);
  });
});

describe("What the question says and the plan does not hold is never dropped in silence", () => {
  const account = Wallet.generate().classicAddress;
  const other = Wallet.generate().classicAddress;

  it.each([
    { text: "5 XRP", tag: "with 7 as tag", missing: ["destinationTag"] },
    { text: "1.000 XRP", tag: "", missing: ["amount"] },
    { text: "5 USD", tag: "", missing: ["asset"] },
  ])("asks for $missing before any request in `$text $tag`", async ({ text, tag, missing }) => {
    const { code } = await run([
      `is a payment of ${text} from ${account} to ${other} ${tag} ready`,
    ]);

    expect(seen.err).toContain(missingLine("xrpl.payment_readiness", missing));
    expect(seen.requests).toEqual([]);
    expect(code).toBe(2);
  });

  it("names the parts not used and the test network, and still answers", async () => {
    installFetch({ [`${XRPL_API}/fee`]: json(recorded("xrpl", "fee")) });
    const { code } = await run(["xrpl fee for 3 payments on testnet"]);

    expect(seen.err).toContain("Not used from your question: 3.");
    expect(seen.err.some((line) => line.startsWith("Your question names a test network"))).toBe(
      true,
    );
    expect(code).toBe(0);
  });

  it("says nothing when the plan holds it all", async () => {
    installFetch({ [`${XRPL_API}/fee`]: json(recorded("xrpl", "fee")) });
    await run(["xrpl fee now"]);

    expect(seen.err.some((line) => line.includes("Not used"))).toBe(false);
  });
});

describe("Number next to lamports is no amount", () => {
  it.each(["5000 lamports", "lamports 5000"])(
    "Number next to lamports is no amount: %s",
    async (words) => {
      const signature = randomBase58(64);
      const recipient = randomBase58(32);
      const { code } = await run([
        `Verify that ${signature} delivered ${words} SOL to ${recipient}`,
      ]);

      expect(seen.err).toContain(missingLine("solana.payment_verify", ["amount"]));
      expect(seen.requests).toEqual([]);
      expect(code).toBe(2);
    },
  );
});

const SERVER_TEXT = "SERVER-TEXT";
const ON_CREDITS = "- /v1/pro/xrpl/fee: prepaid credits";
const READINESS_ON_CREDITS = "- /v1/pro/xrpl/payment-readiness: prepaid credits";
const FEE_ANSWER = answerOf("xrpl.fee");
const INVALID_BUDGET =
  "CRIPTON_SESSION_BUDGET must be a positive decimal amount (for example 0.50).";

/** Prepaid credits from a fake token made for one test; returns the token. */
function enableCredits(): string {
  const token = fakeCreditToken();
  Object.assign(process.env, { CRIPTON_TIER: "pro", CRIPTON_CREDITS_TOKEN: token });
  return token;
}

/** An API error whose text must not be printed. */
function failure(status: number, text = SERVER_TEXT): Answer {
  const problem = {
    type: "https://api.criptonlabs.com/errors/test-error.md",
    title: text,
    status,
    detail: text,
    instance: "/v1/test",
  };
  return () =>
    Response.json(problem, { status, headers: { "content-type": "application/problem+json" } });
}

function unreachable(): Response {
  throw new TypeError(`fetch failed: ${SERVER_TEXT}`);
}

/** A 429 `rate-limited` problem with no offer. */
function rateLimited(): Response {
  return Response.json(
    {
      type: "https://api.criptonlabs.com/errors/rate-limited.md",
      title: "Too Many Requests",
      status: 429,
      detail: "Daily free quota exhausted for this IP. Retry after the indicated delay.",
      retry_after_seconds: 3600,
      instance: "/v1/pro/credits/summary",
    },
    {
      status: 429,
      headers: { "content-type": "application/problem+json", "retry-after": "3600" },
    },
  );
}

/** The answers of one route, one per request, in order. */
function inOrder(...answers: readonly Answer[]): Answer {
  const pending = [...answers];
  return (request) => {
    const reply = pending.shift();
    if (reply === undefined) throw new Error("Unexpected request");
    return reply(request);
  };
}

function summaryRequests(): Request[] {
  return seen.requests.filter(({ url }) => url === SUMMARY_URL);
}

/** The routes and cost block of the last turn and the disclaimer after it. */
function lastBlock(out: string): string {
  return out.slice(out.lastIndexOf("API requests:"));
}

/** A member of a value that may be an object; undefined for anything else. */
function memberOf(value: unknown, name: string): unknown {
  return typeof value === "object" && value !== null ? (value as Json)[name] : undefined;
}

/** The names of the secrets that a text holds, in any letter case. */
function secretsIn(text: string, secrets: Readonly<Record<string, readonly string[]>>): string[] {
  const searched = text.toLowerCase();
  return Object.keys(secrets).filter((name) =>
    secrets[name]?.some((form) => searched.includes(form.toLowerCase())),
  );
}

describe("Cost of each planned route in a run", () => {
  it("[5.2a] Price index read once", async () => {
    enablePayments();
    enableCredits();
    // A throwaway key generated in memory; never written, logged or funded.
    Object.assign(process.env, { CRIPTON_SOLANA_PAYER_KEY: solanaSecretKey().base58 });
    installFetch({
      ...indexRoute(),
      ...summaryRoute(),
      [PRO_READINESS]: onCredits(READINESS_DATA, "EUR=4.9"),
      [PRO_FEE]: onCredits(FEE_DATA, "EUR=4.8"),
    });
    const { code, out } = await run([], [PREPARE_QUESTION, "xrpl fee now"]);
    const [index, ...again] = indexRequests(seen.requests);

    expect(seen.err).toEqual([
      CHAT_STARTED,
      ...planOf("xrpl.prepare_payment", "rules", PAYMENT, indexCost),
      "xrpl_prepare_payment: ok",
      ...planOf("xrpl.fee", "rules", {}, indexCost),
      "xrpl_fee: ok",
    ]);
    expect(again).toEqual([]);
    expect(index?.headers.has("authorization")).toBe(false);
    expect(index?.headers.has("payment-signature")).toBe(false);
    expect(apiPaths()).toEqual([
      REQUIREMENTS_PATH,
      "/v1/pro/credits/summary",
      "/v1/pro/xrpl/payment-readiness",
      "/v1/pro/xrpl/fee",
      "/v1/pro/xrpl/fee",
    ]);
    expect(out.split(DISCLAIMER)).toHaveLength(3);
    expect(out).not.toContain("requirements");
    expect(code).toBe(0);
  });

  it("Price index from the configured API URL", async () => {
    const origin = "https://api.example.test";
    Object.assign(process.env, { CRIPTON_TIER: "pro", CRIPTON_API_URL: origin });
    installFetch({ ...indexRoute(origin), [`${origin}/v1/pro/xrpl/fee`]: json(FEE_DATA) });
    const { code } = await run(["xrpl fee now"]);

    expect(seen.requests.map(({ url }) => url)).toEqual([
      `${origin}${REQUIREMENTS_PATH}`,
      `${origin}/v1/pro/xrpl/fee`,
    ]);
    expect(apiRequests()).toEqual([]);
    expect(seen.err).toEqual([...planOf("xrpl.fee", "rules", {}, indexCost), "xrpl_fee: ok"]);
    expect(code).toBe(0);
  });
});

describe("One session budget for both networks", () => {
  /** Spies on both adapters' tool builders; each still builds the kit's tools. */
  function spyOnTools() {
    const spies = { xrpl: vi.spyOn(xrpl, "tools"), solana: vi.spyOn(solana, "tools") };
    onTestFinished(() => {
      spies.xrpl.mockRestore();
      spies.solana.mockRestore();
    });
    return spies;
  }

  it("Both tool sets get the same budget", async () => {
    const spies = spyOnTools();
    process.env.CRIPTON_SESSION_BUDGET = "0.50";
    installFetch(FEE_ROUTE);
    const { code, out } = await run(["xrpl fee now"]);
    const [xrplOptions, solanaOptions] = [spies.xrpl, spies.solana].map(
      (spy) => spy.mock.calls[0]?.[0],
    );
    const budget = memberOf(xrplOptions, "sessionBudget");

    expect(spies.xrpl).toHaveBeenCalledTimes(1);
    expect(spies.solana).toHaveBeenCalledTimes(1);
    expect(budget).toBeDefined();
    expect(memberOf(solanaOptions, "sessionBudget")).toBe(budget);
    expect(memberOf(budget, "limit")).toBe("0.50");
    expect(memberOf(xrplOptions, "onApiCall")).toEqual(expect.any(Function));
    expect(memberOf(solanaOptions, "onApiCall")).toBe(memberOf(xrplOptions, "onApiCall"));
    expect(out).toBe(FEE_TURN);
    expect(code).toBe(0);
  });

  it("Both tool sets get the same budget: none for an empty value", async () => {
    const spies = spyOnTools();
    process.env.CRIPTON_SESSION_BUDGET = "";
    installFetch(FEE_ROUTE);
    const { code, out } = await run(["xrpl fee now"]);
    const options = [spies.xrpl, spies.solana].map((spy) => spy.mock.calls[0]?.[0]);

    expect(options.map((value) => memberOf(value, "onApiCall"))).toEqual([
      expect.any(Function),
      expect.any(Function),
    ]);
    expect(options.map((value) => memberOf(value, "sessionBudget"))).toEqual([
      undefined,
      undefined,
    ]);
    expect(out).toBe(FEE_TURN);
    expect(code).toBe(0);
  });

  it("Session budget that is not valid", async () => {
    process.env.CRIPTON_SESSION_BUDGET = "abc";
    installFetch(FEE_ROUTE);
    const { code, out } = await run(["xrpl fee now"]);

    expect(seen.err).toEqual([INVALID_BUDGET]);
    expect(out).toBe("");
    expect(seen.requests).toEqual([]);
    expect(code).toBe(1);
  });

  it("Joint budget across networks", async () => {
    const node = await startNode();
    enablePayments(node.url);
    Object.assign(process.env, {
      CRIPTON_MAX_PER_CALL: "0.05",
      CRIPTON_SESSION_BUDGET: "0.02",
      // A throwaway key generated in memory, and a closed local port for its node.
      CRIPTON_SOLANA_PAYER_KEY: solanaSecretKey().base58,
      CRIPTON_SOLANA_RPC_URL: "http://127.0.0.1:1",
    });
    const solanaHealth = recorded("solana", "network_health");
    installFetch({
      ...indexRoute(),
      ...xrplPaidRoute(PRO_FEE, settled(FEE_DATA), "0.012"),
      ...solanaPaidRoute(
        `${API}/v1/pro/solana/health`,
        settled(solanaHealth, SOLANA_MAINNET),
        "12000",
      ),
    });
    const { code } = await run([], ["xrpl fee now", "Is Solana healthy?"]);

    expect(seen.err).toContain("xrpl_fee: ok (paid 0.012 RLUSD on xrpl:0)");
    expect(seen.err.at(-1)).toBe("solana_network_health: payment-budget-exhausted");
    expect(signedRequests("/v1/pro/xrpl/fee")).toHaveLength(1);
    expect(signedRequests("/v1/pro/solana/health")).toEqual([]);
    expect(code).toBe(0);
  });
});

describe("No advice in any turn", () => {
  it("Disclaimer ends every turn", async () => {
    installFetch({
      ...FEE_ROUTE,
      [`${XRPL_API}/network/health`]: failure(500),
      ...modelAnswers(choosesNone, llmUnreachable),
    });
    const lines = ["xrpl fee now", TIE, "Is the XRP Ledger healthy?", QUESTION, "x".repeat(2001)];
    const { code, out } = await run([], lines);

    expect(out).toBe(
      [
        FEE_TURN,
        turnOut([]),
        turnOut([], "- /v1/xrpl/network/health: failed, no charge"),
        turnOut([]),
        turnOut([]),
      ].join("\n"),
    );
    expect(seen.out.filter((text) => text === DISCLAIMER)).toHaveLength(lines.length);
    expect(seen.out.slice(-2)).toEqual(["API requests: none.", DISCLAIMER]);
    expect(code).toBe(0);
  });
});

describe("Routes and cost of each turn of a plan", () => {
  it("Routes of a free turn", async () => {
    installFetch(PREPARE_ROUTES);
    const { code, out } = await run([PREPARE_QUESTION]);

    expect(summaryRequests()).toEqual([]);
    expect(lastBlock(out)).toBe(
      ["API requests:", "- /v1/xrpl/payment-readiness: no charge", FEE_FREE, DISCLAIMER].join("\n"),
    );
    expect(out).not.toContain("Prepaid credits");
    expect(code).toBe(0);
  });

  it("Cost of a paid turn", async () => {
    const node = await startNode();
    enablePayments(node.url);
    installFetch({
      ...indexRoute(),
      ...xrplPaidRoute(PRO_READINESS, settled(READINESS_DATA), "0.0613"),
      ...xrplPaidRoute(PRO_FEE, settled(FEE_DATA), "0.0727"),
    });
    const { code, out } = await run([PREPARE_QUESTION]);

    expect(signedRequests()).toHaveLength(2);
    expect(lastBlock(out)).toBe(
      [
        "API requests:",
        "- /v1/pro/xrpl/payment-readiness: paid 0.0613 RLUSD on xrpl:0",
        "- /v1/pro/xrpl/fee: paid 0.0727 RLUSD on xrpl:0",
        DISCLAIMER,
      ].join("\n"),
    );
    expect(code).toBe(0);
  });

  it("Credits spent and left", async () => {
    const token = enableCredits();
    installFetch({
      ...indexRoute(),
      ...summaryRoute({ EUR: "0.3", USD: "5" }),
      [PRO_READINESS]: onCredits(READINESS_DATA, "EUR=0.25;USD=5"),
      [PRO_FEE]: onCredits(FEE_DATA, "EUR=0.1;USD=5"),
    });
    const { code, out } = await run([PREPARE_QUESTION]);

    expect(lastBlock(out)).toBe(
      [
        "API requests:",
        READINESS_ON_CREDITS,
        ON_CREDITS,
        "Prepaid credits spent: EUR 0.2. Left: EUR 0.1, USD 5.",
        DISCLAIMER,
      ].join("\n"),
    );
    expect(summaryRequests().map(({ headers }) => headers.get("authorization"))).toEqual([
      `Bearer ${token}`,
    ]);
    expect(code).toBe(0);
  });

  it("Credits spent are not known", async () => {
    enableCredits();
    installFetch({
      ...indexRoute(),
      [SUMMARY_URL]: rateLimited,
      [PRO_FEE]: onCredits(FEE_DATA, "EUR=1.5;USD=0"),
    });
    const { code, out } = await run(["xrpl fee now"]);

    expect(summaryRequests()).toHaveLength(1);
    expect(out).toBe(
      turnOut(FEE_ANSWER, ON_CREDITS, "Prepaid credits spent: not known. Left: EUR 1.5, USD 0."),
    );
    expect(code).toBe(0);
  });

  it("Credits spent beside a cost not known", async () => {
    enableCredits();
    installFetch({
      ...indexRoute(),
      ...summaryRoute({ EUR: "0.3" }),
      [PRO_READINESS]: onCredits(READINESS_DATA, "EUR=0.2"),
      // An answer that does not say what is left.
      [PRO_FEE]: json(FEE_DATA),
    });
    const { code, out } = await run([PREPARE_QUESTION]);

    expect(lastBlock(out)).toBe(
      [
        "API requests:",
        READINESS_ON_CREDITS,
        "- /v1/pro/xrpl/fee: cost not known",
        "Prepaid credits spent: not known. Left: EUR 0.2.",
        DISCLAIMER,
      ].join("\n"),
    );
    expect(code).toBe(0);
  });

  it.each([
    { name: "gets no answer", summary: unreachable },
    { name: "is refused", summary: failure(402) },
    { name: "fails in the API", summary: failure(500) },
    { name: "cannot be read", summary: json({ pockets: SERVER_TEXT }) },
    {
      name: "has an amount that is not a decimal",
      summary: summaryRoute({ EUR: SERVER_TEXT })[SUMMARY_URL] ?? unreachable,
    },
  ])("Goes on when the credit summary $name", async ({ summary }) => {
    const token = enableCredits();
    installFetch({
      ...indexRoute(),
      [SUMMARY_URL]: summary,
      [PRO_FEE]: onCredits(FEE_DATA, "EUR=1.5"),
    });
    const { code, out, err } = await run(["xrpl fee now"]);

    expect(summaryRequests()).toHaveLength(1);
    expect(out).toBe(
      turnOut(FEE_ANSWER, ON_CREDITS, "Prepaid credits spent: not known. Left: EUR 1.5."),
    );
    expect(seen.err.at(-1)).toBe("xrpl_fee: ok");
    expect(secretsIn(`${out}\n${err}`, { token: [token], text: [SERVER_TEXT] })).toEqual([]);
    expect(code).toBe(0);
  });

  it("Failed request in the list", async () => {
    installFetch({ [`${XRPL_API}/fee`]: failure(500) });
    const { code, out, err } = await run(["xrpl fee now"]);

    expect(apiPaths()).toEqual(["/v1/xrpl/fee"]);
    expect(out).toBe(turnOut([], "- /v1/xrpl/fee: failed, no charge"));
    expect(`${out}\n${err}`).not.toContain(SERVER_TEXT);
    expect(code).toBe(1);
  });

  it("Request refused by the caps is listed with no charge", async () => {
    enablePayments();
    process.env.CRIPTON_MAX_PER_CALL = "0.06";
    installFetch({ ...indexRoute(), ...xrplPaidRoute(PRO_FEE, settled(FEE_DATA), "0.0727") });
    const { code, out } = await run(["xrpl fee now"]);

    expect(seen.err.at(-1)).toBe("xrpl_fee: payment-over-cap");
    expect(signedRequests()).toEqual([]);
    expect(out).toBe(turnOut([], "- /v1/pro/xrpl/fee: failed, no charge"));
    expect(code).toBe(1);
  });

  it("Cost that is not known", async () => {
    const node = await startNode();
    enablePayments(node.url);
    installFetch({ ...indexRoute(), ...xrplPaidRoute(PRO_FEE, unreachable, "0.0727") });
    const { code, out } = await run(["xrpl fee now"]);

    expect(signedRequests()).toHaveLength(1);
    expect(seen.err.at(-1)).toBe("xrpl_fee: payment-outcome-unknown");
    expect(out).toBe(turnOut([], "- /v1/pro/xrpl/fee: failed, cost not known"));
    expect(out).not.toContain("no charge");
    expect(code).toBe(1);
  });

  it("Cost of an answer without a receipt is not known", async () => {
    const node = await startNode();
    enablePayments(node.url);
    installFetch({ ...indexRoute(), ...xrplPaidRoute(PRO_FEE, json(FEE_DATA), "0.0727") });
    const { code, out } = await run(["xrpl fee now"]);

    expect(signedRequests()).toHaveLength(1);
    expect(out).toBe(turnOut(FEE_ANSWER, "- /v1/pro/xrpl/fee: cost not known"));
    expect(code).toBe(0);
  });

  it("Requests are listed in the order in which they ended", async () => {
    installFetch({
      // The first request of the plan ends late; it still ends before the next one starts.
      [`${XRPL_API}/payment-readiness`]: () => delay(50).then(() => Response.json(READINESS_DATA)),
      ...FEE_ROUTE,
    });
    const { out } = await run([PREPARE_QUESTION]);

    expect(lastBlock(out)).toBe(
      ["API requests:", "- /v1/xrpl/payment-readiness: no charge", FEE_FREE, DISCLAIMER].join("\n"),
    );
  });

  it("Requests of a turn stay out of the next one, also after an LLM failure", async () => {
    const address = "rnCTVAkZhHvvDFC6UQwHyih9Zy4ikDGBaA";
    installFetch({
      ...FEE_ROUTE,
      [`${XRPL_API}/address/${address}/kind`]: json(recorded("xrpl", "address_kind")),
      ...modelAnswers(llmUnreachable, choosesNone),
    });
    const lines = ["xrpl fee now", QUESTION, `What kind of address is ${address}?`, QUESTION];
    const { out } = await run([], lines);

    expect(out).toBe(
      [
        FEE_TURN,
        turnOut([]),
        turnOut(answerOf("xrpl.address_kind"), `- /v1/xrpl/address/${address}/kind: no charge`),
        turnOut([]),
      ].join("\n"),
    );
  });

  it("Balance read once", async () => {
    enableCredits();
    installFetch({
      ...indexRoute(),
      ...summaryRoute({ EUR: "5" }),
      [PRO_FEE]: inOrder(onCredits(FEE_DATA, "EUR=4.75"), onCredits(FEE_DATA, "EUR=4.25")),
    });
    const { out } = await run([], ["xrpl fee now", "xrpl fee now"]);

    expect(out).toBe(
      [
        turnOut(FEE_ANSWER, ON_CREDITS, "Prepaid credits spent: EUR 0.25. Left: EUR 4.75."),
        turnOut(FEE_ANSWER, ON_CREDITS, "Prepaid credits spent: EUR 0.5. Left: EUR 4.25."),
      ].join("\n"),
    );
    // Read once, before the first plan's first step.
    expect(apiPaths()).toEqual([
      REQUIREMENTS_PATH,
      "/v1/pro/credits/summary",
      "/v1/pro/xrpl/fee",
      "/v1/pro/xrpl/fee",
    ]);
  });

  it("Failed balance read is not repeated", async () => {
    enableCredits();
    installFetch({
      ...indexRoute(),
      [SUMMARY_URL]: rateLimited,
      [PRO_FEE]: inOrder(onCredits(FEE_DATA, "EUR=4.75"), onCredits(FEE_DATA, "EUR=4.25")),
    });
    const { out } = await run([], ["xrpl fee now", "xrpl fee now"]);

    expect(out).toBe(
      [
        turnOut(FEE_ANSWER, ON_CREDITS, "Prepaid credits spent: not known. Left: EUR 4.75."),
        turnOut(FEE_ANSWER, ON_CREDITS, "Prepaid credits spent: EUR 0.5. Left: EUR 4.25."),
      ].join("\n"),
    );
    expect(summaryRequests()).toHaveLength(1);
  });

  it("Credits are not known in the turn after an unknown cost", async () => {
    enableCredits();
    installFetch({
      ...indexRoute(),
      ...summaryRoute({ EUR: "5" }),
      [PRO_FEE]: inOrder(
        onCredits(FEE_DATA, "EUR=4.5"),
        // An answer that does not say what is left.
        json(FEE_DATA),
        onCredits(FEE_DATA, "EUR=4"),
        onCredits(FEE_DATA, "EUR=3.75"),
      ),
    });
    const { out } = await run(
      [],
      Array.from({ length: 4 }, () => "xrpl fee now"),
    );

    expect(out).toBe(
      [
        turnOut(FEE_ANSWER, ON_CREDITS, "Prepaid credits spent: EUR 0.5. Left: EUR 4.5."),
        turnOut(FEE_ANSWER, "- /v1/pro/xrpl/fee: cost not known"),
        turnOut(FEE_ANSWER, ON_CREDITS, "Prepaid credits spent: not known. Left: EUR 4."),
        turnOut(FEE_ANSWER, ON_CREDITS, "Prepaid credits spent: EUR 0.25. Left: EUR 3.75."),
      ].join("\n"),
    );
    expect(summaryRequests()).toHaveLength(1);
  });

  it("No secret, query or text of the API is printed", async () => {
    const payer = enablePayments();
    const token = enableCredits();
    process.env["LLM_API_KEY"] = FAKE_KEY;
    const seed = payer.seed ?? "";
    installFetch({
      ...indexRoute(),
      [SUMMARY_URL]: failure(429),
      [PRO_READINESS]: failure(500, `${SERVER_TEXT} ${token} ${seed} ${FAKE_KEY}`),
      // A balance that cannot be read.
      [PRO_FEE]: onCredits(FEE_DATA, SERVER_TEXT),
    });
    const readiness = `Is it ready to pay 500 XRP from ${PAYMENT.source} to ${PAYMENT.destination}?`;
    const { out, err } = await run([], [readiness, "xrpl fee now"]);
    const sent = apiRequests().map(({ url, headers }) => [
      new URL(url).pathname,
      headers.get("authorization"),
    ]);
    const query = new URL(
      apiRequests().find(({ url }) => url.startsWith(PRO_READINESS))?.url ?? API,
    ).search.slice(1);
    const hidden = {
      payer: [seed, payer.privateKey.slice(2)],
      creditToken: [token, "clc_"],
      llmKey: [FAKE_KEY],
      query: [query],
      serverText: [SERVER_TEXT],
    };

    // What must not be printed was really sent or received.
    expect(query).toContain(PAYMENT.source);
    expect(sent).toEqual([
      [REQUIREMENTS_PATH, null],
      ["/v1/pro/credits/summary", `Bearer ${token}`],
      ["/v1/pro/xrpl/payment-readiness", `Bearer ${token}`],
      ["/v1/pro/xrpl/fee", `Bearer ${token}`],
    ]);
    expect(out).toBe(
      [
        turnOut([], "- /v1/pro/xrpl/payment-readiness: failed, cost not known"),
        turnOut(FEE_ANSWER, "- /v1/pro/xrpl/fee: cost not known"),
      ].join("\n"),
    );
    expect(secretsIn(`${out}\n${err}`, hidden)).toEqual([]);
  });
});

describe("Input value refused with its format", () => {
  const SUMMARY_ID = "xrpl.account_summary";
  const lineFor = (name: string, id: string, kind: InputKind): string =>
    `Invalid value for the input ${name} of ${id}: ${messagesFor("en").formatLine(kind)}`;
  const summaryWith = (address: string): string[] => [
    "--type",
    SUMMARY_ID,
    "--input",
    `address=${address}`,
  ];
  const BAD_SUM = withBadChecksum(Wallet.generate().classicAddress);

  it.each([
    { name: "a value of the wrong shape", language: "en", address: "nope" },
    { name: "a value of the wrong shape, in Spanish", language: "es", address: "nope" },
    { name: "a well-shaped address with a bad checksum", language: "en", address: BAD_SUM },
    { name: "the same, in Spanish", language: "es", address: BAD_SUM },
  ])("refuses $name with the English format line and no value", async ({ language, address }) => {
    process.env.AGENT_LANGUAGE = language;
    installFetch({});
    const { code, out } = await run(summaryWith(address));

    expect(seen.err).toEqual([lineFor("address", SUMMARY_ID, "xrpl-address")]);
    expect(seen.err.join("\n")).not.toContain(address);
    expect(seen.err.join("\n")).toContain("rHb9CJAWyB4rj91VRWn96DkukG4bwdtyTh");
    expect(out).toBe("");
    expect(seen.requests).toEqual([]);
    expect(code).toBe(1);
  });

  it.each(["en", "es"])(
    "gives the secret line, not the format line, to a seed given as the address, under %s",
    async (language) => {
      process.env.AGENT_LANGUAGE = language;
      const seed = xrplSeed("secp256k1");
      const { code, out } = await run(summaryWith(seed));

      expect(seen.err).toEqual([
        "--input address holds what looks like an XRPL family seed. Never paste a secret into an input.",
      ]);
      expect(seen.err.join("\n")).not.toContain("Invalid value");
      expect(seen.err.join("\n")).not.toContain(seed);
      expect(out).toBe("");
      expect(seen.requests).toEqual([]);
      expect(code).toBe(1);
    },
  );

  it("refuses a word input with the format of a word and no example, never the value", async () => {
    const marker = "has a space";
    const { code } = await run([
      "--type",
      "xrpl.account_lines",
      "--input",
      `address=${PAYMENT.source}`,
      "--input",
      `marker=${marker}`,
    ]);

    expect(seen.err).toEqual([lineFor("marker", "xrpl.account_lines", "word")]);
    expect(seen.err.join("\n")).not.toContain(marker);
    expect(seen.err.join("\n")).not.toContain("Example:");
    expect(seen.requests).toEqual([]);
    expect(code).toBe(1);
  });
});

describe("Asset code that the kit refuses", () => {
  /** The asset input of `xrpl.token`, as the catalog names it. */
  const assetInput = (): string => {
    const [input] = typeOf("xrpl.token").inputs;
    expect(input?.kind).toBe("xrpl-asset");
    return input?.name ?? "";
  };

  it.each([
    { name: "a code that is not a currency code", code: "€€€" },
    { name: "the code XRP", code: "XRP" },
    { name: "the 40-hex form of XRP", code: "0000000000000000000000005852500000000000" },
  ])("Asset code that the kit refuses: $name, before any request", async ({ code }) => {
    const name = assetInput();
    const issuer = Wallet.generate().classicAddress;
    const { code: exit, out } = await run([
      "--type",
      "xrpl.token",
      "--input",
      `${name}=${code}.${issuer}`,
    ]);

    expect(seen.err).toEqual([
      `Invalid value for the input ${name} of xrpl.token: ${messagesFor("en").formatLine("xrpl-asset")}`,
    ]);
    expect(out).toBe("");
    expect(seen.requests).toEqual([]);
    expect(exit).toBe(1);
  });

  it("Asset code that the kit refuses: USD with an issuer is accepted", async () => {
    const name = assetInput();
    const asset = `USD.${Wallet.generate().classicAddress}`;
    installFetch({ [`${XRPL_API}/token/${asset}`]: json(recorded("xrpl", "token")) });
    const { code } = await run(["--type", "xrpl.token", "--input", `${name}=${asset}`]);

    expect(apiPaths()).toEqual([`/v1/xrpl/token/${asset}`]);
    expect(code).toBe(0);
  });
});
