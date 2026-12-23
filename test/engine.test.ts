import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { parseEnv } from "node:util";
import { decode, Wallet } from "xrpl";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";
import { SOLANA_TYPES } from "../src/catalog/solana.ts";
import type { PlanStep, QuestionInputs, QuestionType } from "../src/catalog/types.ts";
import { XRPL_TYPES } from "../src/catalog/xrpl.ts";
import { exitCodeOf, outcomeText, runPlan } from "../src/engine/run.ts";
import type { PlanObserver, PlanOutcome } from "../src/engine/run.ts";
import type { AiSdkTool, NetworkId } from "../src/networks/index.ts";
import { solana } from "../src/networks/solana.ts";
import { xrpl } from "../src/networks/xrpl.ts";
import { randomBase58 } from "./helpers/base58.ts";
import { startNode } from "./helpers/fake-node.ts";
import { fixtureAddress, readFixture } from "./helpers/fixture-file.ts";

type Json = Readonly<Record<string, unknown>>;
type ToolMap = Readonly<Record<string, AiSdkTool>>;
type ToolMaps = Readonly<Record<NetworkId, ToolMap>>;
type Answer = (request: Request) => Response | Promise<Response>;
type Routes = Readonly<Record<string, Answer>>;

const API = "https://api.criptonlabs.com";
const XRPL_API = `${API}/v1/xrpl`;
const PRO_XRPL_API = `${API}/v1/pro/xrpl`;
const SOLANA_API = `${API}/v1/solana`;

const QUOTA_INVITATION =
  'The free daily quota is spent. To go on now with pnpm agent, pay per call (see "Pay per call" in README.md), or buy prepaid credits at https://api.criptonlabs.com/credits and set CRIPTON_TIER=pro and CRIPTON_CREDITS_TOKEN in .env. Or wait until 00:00 UTC.';
const CREDITS_INVITATION =
  'Your prepaid credits have run out or expired. Buy more at https://api.criptonlabs.com/credits and put any new token in CRIPTON_CREDITS_TOKEN in .env, or pay per call (see "Pay per call" in README.md).';

/** The first step of a recorded response file. */
function recorded(network: NetworkId, name: string): Json {
  const url = new URL(`fixtures/responses/${network}/${name}.json`, import.meta.url);
  const { steps } = readFixture(url) as { readonly steps: readonly Json[] };
  const [first] = steps;
  if (first === undefined) throw new Error(`No recorded step in ${network}/${name}`);
  return first;
}

function asJson(value: unknown): Json {
  if (typeof value !== "object" || value === null) throw new Error("Not a JSON object");
  return value as Json;
}

const FEE = recorded("xrpl", "fee");
const KIND = recorded("xrpl", "address_kind");
const LINES = recorded("xrpl", "account_lines");
const XRPL_READINESS = asJson(recorded("xrpl", "prepare_payment").readiness);
const SOLANA_READINESS = asJson(recorded("solana", "prepare_transfer").readiness);

// The addresses that the recorded responses hold.
const KIND_ADDRESS = "rnCTVAkZhHvvDFC6UQwHyih9Zy4ikDGBaA";
const LINES_ADDRESS = "rLxecPZuwvzJUHjnkRLKhmV8wd2LCZJKoy";
const XRPL_PAYMENT = {
  source: "rfPKZx9RZZE5HwQPBAw3RbrBoPA3xpCgAW",
  destination: "rL16q76pfGNboFUrUCpggfvubZG662n6Z3",
  asset: "XRP",
  amount: "500",
};
const SOLANA_TRANSFER = {
  source: "BbYx6VpT57DQhejQkZ1gjBKvJvtWyuWRcs3nZETbfjKz",
  destination: fixtureAddress("<address>"),
  mint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
  amount: "5",
};

const FEE_CONCLUSION =
  "XRPL fee now: economy 11 drops, standard 14 drops, priority 29 drops. Congestion: low. Queue full: no.";
const REASONS = ["insufficient_xrp_balance", "destination_not_found"];
const NOT_READY =
  "Payment not prepared: not ready. Reasons: insufficient_xrp_balance, destination_not_found. Warnings: none. Checks failed: none.";

const realFetch = globalThis.fetch;
let savedEnv: NodeJS.ProcessEnv;
let requests: Request[];
let errLines: string[];

function clearConfiguration(): void {
  for (const name of Object.keys(process.env)) {
    if (/^(CRIPTON|LLM|AGENT)_/.test(name)) delete process.env[name];
  }
}

// Records every request, then answers it by its URL without the query. Any other URL throws.
function installFetch(routes: Routes): void {
  globalThis.fetch = async (
    input: string | URL | Request,
    init?: RequestInit,
  ): Promise<Response> => {
    const request = new Request(input, init);
    requests.push(request);
    const { origin, pathname } = new URL(request.url);
    const answer = routes[`${origin}${pathname}`];
    if (answer === undefined) throw new Error(`Unexpected request to ${request.url}`);
    return answer(request);
  };
}

const paths = (): string[] => requests.map(({ url }) => new URL(url).pathname);

const json =
  (body: Json): Answer =>
  () =>
    Response.json(body);

const FEE_ROUTE: Routes = { [`${XRPL_API}/fee`]: json(FEE) };
const KIND_ROUTE: Routes = { [`${XRPL_API}/address/${KIND_ADDRESS}/kind`]: json(KIND) };

function unreachable(): Response {
  throw new TypeError("fetch failed");
}

function problem429(extensions: object | undefined): Response {
  return Response.json(
    {
      type: "https://api.criptonlabs.com/errors/rate-limited.md",
      title: "Too Many Requests",
      status: 429,
      detail: "Daily free quota exhausted for this IP. Retry after the indicated delay.",
      retry_after_seconds: 3600,
      instance: "/v1/xrpl/fee",
      ...(extensions === undefined ? {} : { extensions }),
    },
    { status: 429, headers: { "content-type": "application/problem+json", "retry-after": "3600" } },
  );
}

// A 429 `rate-limited` problem with no offer.
const rateLimited = (): Response => problem429(undefined);

const OFFER_KEY = "com.criptonlabs/prepaid-credits";
const OFFER_PAGE = "https://example.test/buy";

// The daily quota refusal: the full offer, with a top-up URL that is not the fixed page. The amounts are made up.
function dailyQuota(): Response {
  return problem429({
    [OFFER_KEY]: {
      info: {
        bundle_version: "test-table",
        topup_url: `${OFFER_PAGE}/{id}`,
        assets: { USD: [{ asset: "TESTASSET", network: "xrpl:0" }] },
        bundles: [
          { id: "test-small", amount: "2.50", credited_units: "2.50", approx_calls: 40 },
          { id: "test-large", amount: "9.00", credited_units: "10.00", approx_calls: 160 },
        ],
        client_setup: { guide: `${OFFER_PAGE}/guide` },
      },
      schema: { type: "object" },
    },
  });
}

// The per-minute refusal: only the hint, with no top-up URL.
function minuteHint(): Response {
  return problem429({
    [OFFER_KEY]: {
      info: {
        bundle_version: "test-table",
        bundles: [{ id: "test-small", amount: "2.50", credited_units: "2.50", activation: "now" }],
        requirements_url: `${OFFER_PAGE}/requirements`,
        guide: `${OFFER_PAGE}/guide`,
      },
      schema: { type: "object" },
    },
  });
}

function toHeader(value: object): string {
  return Buffer.from(JSON.stringify(value)).toString("base64");
}

// RLUSD, as the ledger writes its currency code, and its issuer.
const RLUSD = "524C555344000000000000000000000000000000";
const RLUSD_ISSUER = "rMxCKbEDwqr76QuheSUMdEGf4B9xJ8m5De";

// A 402 that refuses the credit token for `reason`, with the route's payment option. The amount is made up.
function creditsRefusal(reason: string): Answer {
  const offer = {
    scheme: "exact",
    network: "xrpl:0",
    asset: RLUSD,
    amount: "0.0123",
    payTo: Wallet.generate().classicAddress,
    maxTimeoutSeconds: 60,
    extra: { issuer: RLUSD_ISSUER, areFeesSponsored: false, sourceTag: 1 },
  };
  const required = { x402Version: 2, resource: { url: `${PRO_XRPL_API}/fee` }, accepts: [offer] };
  return () =>
    Response.json(
      {
        type: "https://api.criptonlabs.com/errors/payment-required.md",
        title: "Payment Required",
        status: 402,
        detail: "A valid payment is required.",
        instance: "/v1/pro/xrpl/fee",
        error: reason,
      },
      {
        status: 402,
        headers: {
          "content-type": "application/problem+json",
          "payment-required": toHeader(required),
        },
      },
    );
}

// The answers of one route, one per request, in order.
function inOrder(...answers: readonly Answer[]): Answer {
  const pending = [...answers];
  return (request) => {
    const reply = pending.shift();
    if (reply === undefined) throw new Error("Unexpected request");
    return reply(request);
  };
}

// A fake credit token in the API's format.
function fakeCreditToken(): string {
  const parts = Array.from({ length: 3 }, () => randomBytes(16).toString("base64url"));
  return ["clc_test", ...parts].join(".");
}

function typeOf(id: string): QuestionType {
  const type = [...XRPL_TYPES, ...SOLANA_TYPES].find((candidate) => candidate.id === id);
  if (type === undefined) throw new Error(`No question type ${id}`);
  return type;
}

function firstStep(id: string): PlanStep {
  const [step] = typeOf(id).plan;
  if (step === undefined) throw new Error(`No plan step in ${id}`);
  return step;
}

// Both kits' tool maps, built from the environment as the agent builds them.
function kitTools(): ToolMaps {
  return {
    xrpl: xrpl.tools({ onApiCall: () => undefined }),
    solana: solana.tools({ onApiCall: () => undefined }),
  };
}

async function run(
  type: QuestionType,
  inputs: QuestionInputs = {},
  tools: ToolMaps = kitTools(),
): Promise<PlanOutcome> {
  return runPlan(type, inputs, tools, (line: string) => void errLines.push(line));
}

interface Executed {
  readonly tool: string;
  readonly input: unknown;
}

// The same tools, each recording its name and input before it runs.
function spied(tools: ToolMap, log: Executed[]): ToolMap {
  const wrap = (tool: string, kitTool: AiSdkTool): AiSdkTool => ({
    ...kitTool,
    execute: async (input: unknown) => {
      log.push({ tool, input });
      return kitTool.execute(input);
    },
  });
  return Object.fromEntries(Object.entries(tools).map(([name, tool]) => [name, wrap(name, tool)]));
}

/** Both kits' tools, with one tool marked as needing approval; its runs are logged. */
function withApproval(name: string, log: Executed[]): ToolMaps {
  const maps = kitTools();
  const base = maps.xrpl[name];
  if (base === undefined) throw new Error(`No kit tool ${name}`);
  const marked: AiSdkTool = {
    ...base,
    needsApproval: true,
    execute: async (input: unknown) => {
      log.push({ tool: name, input });
      return base.execute(input);
    },
  };
  return { ...maps, xrpl: { ...maps.xrpl, [name]: marked } };
}

// A step that records the inputs it is given.
function recordingInputs(step: PlanStep, seen: QuestionInputs[]): PlanStep {
  return {
    ...step,
    input: (inputs) => {
      seen.push(inputs);
      return step.input(inputs);
    },
  };
}

// Steps of a test plan: each takes only the inputs that its tool needs.
const FEE_STEP: PlanStep = { tool: "xrpl_fee", routes: ["/v1/xrpl/fee"], input: () => ({}) };
const KIND_STEP: PlanStep = {
  tool: "xrpl_address_kind",
  routes: ["/v1/xrpl/address/{address}/kind"],
  input: (inputs) => ({ address: inputs.address }),
};
const PREPARE_STEP: PlanStep = firstStep("xrpl.prepare_payment");

const TWO_STEPS_CONCLUSION = "Two steps answered.";

// A type of the given plan; its conclusion records the results that it is given.
function planned(
  plan: readonly PlanStep[],
  concluded: (readonly unknown[])[] = [],
  refusals?: QuestionType["refusals"],
): QuestionType {
  return {
    ...typeOf("xrpl.fee"),
    id: "xrpl.test_plan",
    plan,
    conclude: (results) => {
      concluded.push(results);
      return TWO_STEPS_CONCLUSION;
    },
    ...(refusals === undefined ? {} : { refusals }),
  };
}

beforeEach(() => {
  savedEnv = { ...process.env };
  requests = [];
  errLines = [];
  clearConfiguration();
  installFetch({});
});

afterEach(() => {
  process.env = savedEnv;
  globalThis.fetch = realFetch;
});

describe("Plan runner", () => {
  it("Plan step runs a kit tool", async () => {
    installFetch(FEE_ROUTE);
    const outcome = await run(typeOf("xrpl.fee"));

    expect(outcome).toEqual({ kind: "answered", conclusion: FEE_CONCLUSION, results: [FEE] });
    expect(paths()).toEqual(["/v1/xrpl/fee"]);
    expect(errLines).toEqual(["xrpl_fee: ok"]);
    expect(outcomeText(outcome)).toBe(FEE_CONCLUSION);
  });

  it("Failing step ends the plan", async () => {
    installFetch({ [`${XRPL_API}/fee`]: rateLimited });
    const outcome = await run(typeOf("xrpl.fee"));

    expect(outcome).toEqual({ kind: "failed", code: "rate-limited" });
    expect(errLines).toEqual(["xrpl_fee: rate-limited"]);
    expect(outcomeText(outcome)).toBe("");
    expect(paths()).toEqual(["/v1/xrpl/fee"]);
  });

  it("A failed step stops the steps after it", async () => {
    const log: Executed[] = [];
    const concluded: (readonly unknown[])[] = [];
    installFetch({ [`${XRPL_API}/fee`]: rateLimited, ...KIND_ROUTE });
    const { xrpl: xrplTools, solana: solanaTools } = kitTools();
    const tools = { xrpl: spied(xrplTools, log), solana: solanaTools };
    const outcome = await run(
      planned([FEE_STEP, KIND_STEP], concluded),
      { address: KIND_ADDRESS },
      tools,
    );

    expect(outcome).toEqual({ kind: "failed", code: "rate-limited" });
    expect(log.map(({ tool }) => tool)).toEqual(["xrpl_fee"]);
    expect(paths()).toEqual(["/v1/xrpl/fee"]);
    expect(errLines).toEqual(["xrpl_fee: rate-limited"]);
    expect(concluded).toEqual([]);
  });

  it("Steps run in plan order, each once, with the question's inputs only", async () => {
    const log: Executed[] = [];
    const seen: QuestionInputs[] = [];
    const concluded: (readonly unknown[])[] = [];
    const inputs = { address: KIND_ADDRESS };
    const plan = [recordingInputs(FEE_STEP, seen), recordingInputs(KIND_STEP, seen)];
    installFetch({ ...FEE_ROUTE, ...KIND_ROUTE });
    const { xrpl: xrplTools, solana: solanaTools } = kitTools();
    const tools = { xrpl: spied(xrplTools, log), solana: solanaTools };
    const outcome = await run(planned(plan, concluded), inputs, tools);

    // Each step's input comes from the question, never from an earlier step's result.
    expect(seen).toEqual([inputs, inputs]);
    expect(log).toEqual([
      { tool: "xrpl_fee", input: {} },
      { tool: "xrpl_address_kind", input: { address: KIND_ADDRESS } },
    ]);
    expect(requests.map(({ url }) => url)).toEqual([
      `${XRPL_API}/fee`,
      `${XRPL_API}/address/${KIND_ADDRESS}/kind`,
    ]);
    expect(concluded).toEqual([[FEE, KIND]]);
    expect(outcome).toEqual({
      kind: "answered",
      conclusion: TWO_STEPS_CONCLUSION,
      results: [FEE, KIND],
    });
    expect(errLines).toEqual(["xrpl_fee: ok", "xrpl_address_kind: ok"]);
  });

  it("Traces each step before the next step's request", async () => {
    let traced: string[] = [];
    installFetch({
      ...FEE_ROUTE,
      [`${XRPL_API}/address/${KIND_ADDRESS}/kind`]: () => {
        traced = [...errLines];
        return Response.json(KIND);
      },
    });
    await run(planned([FEE_STEP, KIND_STEP]), { address: KIND_ADDRESS });

    expect(traced).toEqual(["xrpl_fee: ok"]);
    expect(errLines).toEqual(["xrpl_fee: ok", "xrpl_address_kind: ok"]);
  });

  it("Takes a step's input conversions to the request", async () => {
    const log: Executed[] = [];
    installFetch({ [`${XRPL_API}/account/${LINES_ADDRESS}/lines`]: json(LINES) });
    const { xrpl: xrplTools, solana: solanaTools } = kitTools();
    const tools = { xrpl: spied(xrplTools, log), solana: solanaTools };
    const outcome = await run(
      typeOf("xrpl.account_lines"),
      { address: LINES_ADDRESS, limit: "25" },
      tools,
    );

    expect(log).toEqual([
      { tool: "xrpl_account_lines", input: { address: LINES_ADDRESS, limit: 25 } },
    ]);
    expect(requests.map(({ url }) => url)).toEqual([
      `${XRPL_API}/account/${LINES_ADDRESS}/lines?limit=25`,
    ]);
    expect(outcome.kind).toBe("answered");
    expect(errLines).toEqual(["xrpl_account_lines: ok"]);
  });
});

describe("Prepared transactions", () => {
  const CASES = [
    {
      id: "xrpl.prepare_payment",
      network: "xrpl",
      tool: "xrpl_prepare_payment",
      inputs: XRPL_PAYMENT,
      routes: { [`${XRPL_API}/payment-readiness`]: json(XRPL_READINESS), ...FEE_ROUTE },
      conclusion:
        "Unsigned XRPL payment prepared. Readiness: ready. Fee: standard tier, 14 drops. Congestion: low.",
    },
    {
      id: "solana.prepare_transfer",
      network: "solana",
      tool: "solana_prepare_transfer",
      inputs: SOLANA_TRANSFER,
      routes: { [`${SOLANA_API}/transfer-readiness`]: json(SOLANA_READINESS) },
      conclusion:
        "Unsigned Solana transfer prepared. Readiness: ready. Token account creation required: yes. Creation cost: 2039280 lamports.",
    },
  ] as const;

  it.each(CASES)(
    "Prepared transaction is printed verbatim ($id)",
    async ({ id, network, tool, inputs, routes, conclusion }) => {
      installFetch(routes);
      const outcome = await run(typeOf(id), inputs);
      // What the kit tool returns for the same input, asked again over the same answers.
      const returned = asJson(await kitTools()[network][tool]?.execute(inputs));
      const transaction = asJson(returned.transaction);
      const text = outcomeText(outcome);

      expect(outcome).toEqual({
        kind: "answered",
        conclusion,
        results: [returned],
        transaction: { tool, value: transaction },
      });
      expect(text).toBe(
        [conclusion, `Unsigned transaction (${tool}):`, JSON.stringify(transaction, null, 2)].join(
          "\n",
        ),
      );
      expect(text.split("Unsigned transaction (")).toHaveLength(2);
      expect(errLines).toEqual([`${tool}: ok`]);
    },
  );

  it("Plan precedes the requests: a step's requests follow the plan, each once", async () => {
    installFetch(CASES[0].routes);
    await run(typeOf("xrpl.prepare_payment"), XRPL_PAYMENT);

    expect(paths()).toEqual(["/v1/xrpl/payment-readiness", "/v1/xrpl/fee"]);
    expect(errLines).toEqual(["xrpl_prepare_payment: ok"]);
  });

  it.each([
    { id: "solana.prepare_transfer", own: "solana", other: "xrpl", inputs: SOLANA_TRANSFER },
    { id: "xrpl.fee", own: "xrpl", other: "solana", inputs: {} },
  ] as const)("$id runs through the $own tools only", async ({ id, own, other, inputs }) => {
    const ownLog: Executed[] = [];
    const otherLog: Executed[] = [];
    installFetch({ ...CASES[1].routes, ...FEE_ROUTE });
    const maps = kitTools();
    const tools: Record<NetworkId, ToolMap> = { ...maps };
    tools[own] = spied(maps[own], ownLog);
    tools[other] = spied(maps[other], otherLog);
    const outcome = await run(typeOf(id), inputs, tools);

    expect(outcome.kind).toBe("answered");
    expect(ownLog.map(({ tool }) => tool)).toEqual([firstStep(id).tool]);
    expect(otherLog).toEqual([]);
    expect(paths().every((path) => path.startsWith(`/v1/${own}/`))).toBe(true);
  });
});

describe("Prepare steps are told by their mark", () => {
  const TRANSACTION = { TransactionType: "Test", Note: "made up" };
  const MARK = { prepares: true } as const;

  /** A copy of `step` that the catalog marks as a prepare step. */
  const marked = (step: PlanStep): PlanStep => ({ ...step, ...MARK });

  /** Both kits' tools, with one kit tool answering a made-up transaction. */
  function toolsAnswering(name: string, key: string = name): ToolMaps {
    const maps = kitTools();
    const base = maps.xrpl[name];
    if (base === undefined) throw new Error(`No kit tool ${name}`);
    const stub: AiSdkTool = { ...base, execute: async () => ({ transaction: TRANSACTION }) };
    return { ...maps, xrpl: { ...maps.xrpl, [key]: stub } };
  }

  it("Prints the transaction of a marked step whose tool name has no prepare in it", async () => {
    const outcome = await run(planned([marked(FEE_STEP)]), {}, toolsAnswering("xrpl_fee"));

    expect(outcome).toEqual({
      kind: "answered",
      conclusion: TWO_STEPS_CONCLUSION,
      results: [{ transaction: TRANSACTION }],
      transaction: { tool: "xrpl_fee", value: TRANSACTION },
    });
    expect(outcomeText(outcome)).toBe(
      [
        TWO_STEPS_CONCLUSION,
        "Unsigned transaction (xrpl_fee):",
        JSON.stringify(TRANSACTION, null, 2),
      ].join("\n"),
    );
  });

  it("Prints no transaction for an unmarked step whose tool name has prepare in it", async () => {
    const step: PlanStep = { ...FEE_STEP, tool: "xrpl_prepare_stub" };
    const outcome = await run(planned([step]), {}, toolsAnswering("xrpl_fee", "xrpl_prepare_stub"));

    expect(outcome).toEqual({
      kind: "answered",
      conclusion: TWO_STEPS_CONCLUSION,
      results: [{ transaction: TRANSACTION }],
    });
    expect(outcomeText(outcome)).toBe(TWO_STEPS_CONCLUSION);
  });
});

describe("Tool that needs approval", () => {
  it("Tool that needs approval: never runs, no request, and the plan fails", async () => {
    const log: Executed[] = [];
    installFetch(FEE_ROUTE);
    const outcome = await run(planned([FEE_STEP]), {}, withApproval("xrpl_fee", log));

    expect(outcome).toEqual({ kind: "failed", code: "needs-approval" });
    expect(log).toEqual([]);
    expect(requests).toEqual([]);
    expect(errLines).toEqual(["xrpl_fee: needs-approval"]);
    expect(exitCodeOf(outcome)).toBe(1);
  });

  it("refuses the plan before any step, even one that comes first", async () => {
    const log: Executed[] = [];
    const concluded: (readonly unknown[])[] = [];
    installFetch({ ...FEE_ROUTE, ...KIND_ROUTE });
    const tools = withApproval("xrpl_address_kind", log);
    const outcome = await run(
      planned([FEE_STEP, KIND_STEP], concluded),
      { address: KIND_ADDRESS },
      tools,
    );

    expect(outcome).toEqual({ kind: "failed", code: "needs-approval" });
    expect(log).toEqual([]);
    expect(requests).toEqual([]);
    expect(concluded).toEqual([]);
    expect(errLines).toEqual(["xrpl_address_kind: needs-approval"]);
  });
});

/** What a run told its observer and its `err`, in order, beside the requests it sent. */
interface Observed {
  readonly events: string[];
  readonly steps: PlanStep[];
}

/** An observer that records each call in `seen`; `stop` answers `stopRequested`. */
function recorder(seen: Observed, stop: () => boolean): PlanObserver {
  return {
    started: (step) => {
      seen.events.push(`started ${step.tool}`);
      seen.steps.push(step);
    },
    ended: (step, ok) => {
      seen.events.push(`ended ${step.tool} ${ok ? "ok" : "failed"}`);
      seen.steps.push(step);
    },
    stopRequested: stop,
  };
}

/** Runs the plan with an observer; each trace line and request also goes to `seen.events`. */
async function observed(
  type: QuestionType,
  seen: Observed,
  options: { inputs?: QuestionInputs; tools?: ToolMaps; stop?: () => boolean } = {},
): Promise<PlanOutcome> {
  const err = (line: string): void => {
    errLines.push(line);
    seen.events.push(`err ${line}`);
  };
  const observer = recorder(seen, options.stop ?? (() => false));
  return runPlan(type, options.inputs ?? {}, options.tools ?? kitTools(), err, observer);
}

/** An answer that records its request in `seen.events` before it answers. */
function noted(seen: Observed, answer: Answer): Answer {
  return (request) => {
    seen.events.push(`request ${new URL(request.url).pathname}`);
    return answer(request);
  };
}

const newObserved = (): Observed => ({ events: [], steps: [] });

describe("Step observer", () => {
  it("Step observer: started before the request, ended after the trace line", async () => {
    const seen = newObserved();
    const type = typeOf("xrpl.fee");
    installFetch({ [`${XRPL_API}/fee`]: noted(seen, json(FEE)) });
    const outcome = await observed(type, seen);

    expect(seen.events).toEqual([
      "started xrpl_fee",
      "request /v1/xrpl/fee",
      "err xrpl_fee: ok",
      "ended xrpl_fee ok",
    ]);
    expect(seen.steps).toEqual([type.plan[0], type.plan[0]]);
    expect(seen.steps.every((step) => step === type.plan[0])).toBe(true);
    expect(outcome.kind).toBe("answered");
  });

  it("Step observer: a failed step ends as failed", async () => {
    const seen = newObserved();
    installFetch({ [`${XRPL_API}/fee`]: noted(seen, rateLimited) });
    const outcome = await observed(typeOf("xrpl.fee"), seen);

    expect(seen.events).toEqual([
      "started xrpl_fee",
      "request /v1/xrpl/fee",
      "err xrpl_fee: rate-limited",
      "ended xrpl_fee failed",
    ]);
    expect(outcome).toEqual({ kind: "failed", code: "rate-limited" });
  });

  it("Step observer: a plan that needs approval ends its held step, never starts it", async () => {
    const seen = newObserved();
    const log: Executed[] = [];
    installFetch({ ...FEE_ROUTE, ...KIND_ROUTE });
    const tools = withApproval("xrpl_address_kind", log);
    const outcome = await observed(planned([FEE_STEP, KIND_STEP]), seen, {
      inputs: { address: KIND_ADDRESS },
      tools,
    });

    expect(seen.events).toEqual([
      "err xrpl_address_kind: needs-approval",
      "ended xrpl_address_kind failed",
    ]);
    expect(seen.steps).toEqual([KIND_STEP]);
    expect(requests).toEqual([]);
    expect(log).toEqual([]);
    expect(outcome).toEqual({ kind: "failed", code: "needs-approval" });
  });
});

describe("Stop", () => {
  it("Stop before a step: the request in flight completes, the next step never starts", async () => {
    const seen = newObserved();
    const concluded: (readonly unknown[])[] = [];
    let stop = false;
    installFetch({
      [`${XRPL_API}/fee`]: noted(seen, () => {
        stop = true;
        return Response.json(FEE);
      }),
      [`${XRPL_API}/address/${KIND_ADDRESS}/kind`]: noted(seen, json(KIND)),
    });
    const outcome = await observed(planned([FEE_STEP, KIND_STEP], concluded), seen, {
      inputs: { address: KIND_ADDRESS },
      stop: () => stop,
    });

    expect(paths()).toEqual(["/v1/xrpl/fee"]);
    expect(errLines).toEqual(["xrpl_fee: ok", "xrpl_address_kind: interrupted"]);
    expect(seen.events).toEqual([
      "started xrpl_fee",
      "request /v1/xrpl/fee",
      "err xrpl_fee: ok",
      "ended xrpl_fee ok",
      "err xrpl_address_kind: interrupted",
      "ended xrpl_address_kind failed",
    ]);
    expect(concluded).toEqual([]);
    expect(outcome).toEqual({ kind: "failed", code: "interrupted" });
    expect(exitCodeOf(outcome)).toBe(1);
  });

  it("Stop asked before the plan: no request and the first step is interrupted", async () => {
    const seen = newObserved();
    installFetch(FEE_ROUTE);
    const outcome = await observed(typeOf("xrpl.fee"), seen, { stop: () => true });

    expect(requests).toEqual([]);
    expect(errLines).toEqual(["xrpl_fee: interrupted"]);
    expect(seen.events).toEqual(["err xrpl_fee: interrupted", "ended xrpl_fee failed"]);
    expect(outcome).toEqual({ kind: "failed", code: "interrupted" });
    expect(exitCodeOf(outcome)).toBe(1);
  });
});

describe("Refusals", () => {
  const NOT_READY_ROUTE: Routes = {
    [`${XRPL_API}/payment-readiness`]: json({
      ...XRPL_READINESS,
      verdict: "not_ready",
      reasons: REASONS,
      warnings: [],
      checks_failed: [],
    }),
    ...FEE_ROUTE,
    ...KIND_ROUTE,
  };

  it("Refusal answers the question", async () => {
    installFetch(NOT_READY_ROUTE);
    const outcome = await run(typeOf("xrpl.prepare_payment"), XRPL_PAYMENT);

    expect(outcome).toEqual({ kind: "refused", conclusion: NOT_READY, code: "payment-not-ready" });
    expect(outcomeText(outcome)).toBe(NOT_READY);
    expect(exitCodeOf(outcome)).toBe(0);
    expect(errLines).toEqual(["xrpl_prepare_payment: payment-not-ready"]);
    // The payment that is not ready asks for no fee.
    expect(paths()).toEqual(["/v1/xrpl/payment-readiness"]);
  });

  it("A refusal stops the steps after it", async () => {
    const concluded: (readonly unknown[])[] = [];
    const refusals = typeOf("xrpl.prepare_payment").refusals;
    installFetch(NOT_READY_ROUTE);
    // The kit refuses a field that is not its own: the first step takes the payment alone.
    const prepare: PlanStep = { ...PREPARE_STEP, input: () => XRPL_PAYMENT };
    const outcome = await run(planned([prepare, KIND_STEP], concluded, refusals), {
      address: KIND_ADDRESS,
    });

    expect(outcome).toEqual({ kind: "refused", conclusion: NOT_READY, code: "payment-not-ready" });
    expect(paths()).toEqual(["/v1/xrpl/payment-readiness"]);
    expect(errLines).toEqual(["xrpl_prepare_payment: payment-not-ready"]);
    expect(concluded).toEqual([]);
  });

  it("A refusal that the type has no template for fails the plan", async () => {
    installFetch(NOT_READY_ROUTE);
    const outcome = await run(planned([PREPARE_STEP]), XRPL_PAYMENT);

    expect(outcome).toEqual({ kind: "failed", code: "payment-not-ready" });
    expect(outcomeText(outcome)).toBe("");
    expect(exitCodeOf(outcome)).toBe(1);
    expect(errLines).toEqual(["xrpl_prepare_payment: payment-not-ready"]);
  });
});

describe("Input conversions", () => {
  const ISSUER_ASSET = `USD.${KIND_ADDRESS}`;
  const SIGNATURE = randomBase58(64);
  const BLOCKHASH = randomBase58(32);
  const HEX_64 = "A".repeat(64);
  const HEX_64_OTHER = "B".repeat(64);

  const REFUSED = [
    { name: "an exponent as an integer", id: "xrpl.account_lines", input: { limit: "1e3" } },
    { name: "an empty integer", id: "xrpl.account_lines", input: { limit: "" } },
    { name: "a blank integer", id: "xrpl.account_lines", input: { limit: " " } },
    { name: "a hexadecimal integer", id: "xrpl.account_lines", input: { limit: "0x1F" } },
    { name: "a negative integer", id: "xrpl.account_lines", input: { limit: "-1" } },
    { name: "a decimal integer", id: "xrpl.account_lines", input: { limit: "1.5" } },
    { name: "a word as an integer", id: "xrpl.account_lines", input: { limit: "abc" } },
    { name: "an unsafe integer", id: "xrpl.account_lines", input: { limit: "9007199254740993" } },
    {
      name: "an integer in capitals as a boolean",
      id: "xrpl.arbitrage",
      input: { includeTriangles: "TRUE" },
    },
    { name: "a yes as a boolean", id: "xrpl.arbitrage", input: { includeTriangles: "yes" } },
    { name: "an empty boolean", id: "xrpl.arbitrage", input: { includeTriangles: "" } },
    {
      name: "an exponent as a maximum fee",
      id: "xrpl.prepare_payment",
      input: { maxFeeDrops: "1e3" },
    },
    { name: "an empty maximum fee", id: "xrpl.prepare_payment", input: { maxFeeDrops: "" } },
    { name: "a negative maximum fee", id: "xrpl.prepare_payment", input: { maxFeeDrops: "-1" } },
    { name: "an empty list", id: "xrpl.payment_readiness", input: { credentials: "" } },
    {
      name: "a list with an empty item in the middle",
      id: "xrpl.payment_readiness",
      input: { credentials: `${HEX_64},,${HEX_64_OTHER}` },
    },
    {
      name: "a list with an empty last item",
      id: "xrpl.payment_readiness",
      input: { credentials: `${HEX_64}, ` },
    },
    {
      name: "a blockhash that is too short",
      id: "solana.transaction_expiry",
      input: { blockhash: "abc" },
    },
    {
      name: "a blockhash of 31 bytes",
      id: "solana.transaction_expiry",
      input: { blockhash: randomBase58(31) },
    },
    {
      name: "a blockhash of 33 bytes",
      id: "solana.transaction_expiry",
      input: { blockhash: randomBase58(33) },
    },
  ] as const;

  /** The question's inputs for a type, with the refused value in place of the valid one. */
  function inputsFor(id: string, patch: QuestionInputs): QuestionInputs {
    const common: Readonly<Record<string, QuestionInputs>> = {
      "xrpl.account_lines": { address: LINES_ADDRESS },
      "xrpl.arbitrage": { base: "XRP", quote: ISSUER_ASSET },
      "xrpl.prepare_payment": XRPL_PAYMENT,
      "xrpl.payment_readiness": {
        source: XRPL_PAYMENT.source,
        destination: XRPL_PAYMENT.destination,
      },
      "solana.transaction_expiry": { signature: SIGNATURE, blockhash: BLOCKHASH },
    };
    return { ...common[id], ...patch };
  }

  it.each(REFUSED)("Refuses $name before any request", async ({ id, input }) => {
    const outcome = await run(typeOf(id), inputsFor(id, input));

    expect(outcome).toEqual({ kind: "failed", code: "invalid-input" });
    expect(errLines).toEqual([`${firstStep(id).tool}: invalid-input`]);
    expect(outcomeText(outcome)).toBe("");
    expect(exitCodeOf(outcome)).toBe(1);
    expect(requests).toEqual([]);
  });

  it("Sends a valid maximum fee on as a digit string", () => {
    const input = firstStep("xrpl.prepare_payment").input({
      ...XRPL_PAYMENT,
      maxFeeDrops: "10000",
    });

    expect(input).toEqual({ ...XRPL_PAYMENT, maxFeeDrops: "10000" });
  });

  it("Takes a boolean, a list and a blockhash that are valid to the tool", async () => {
    const log: Executed[] = [];
    const { xrpl: xrplTools, solana: solanaTools } = kitTools();
    const tools = { xrpl: spied(xrplTools, log), solana: spied(solanaTools, log) };
    installFetch({
      [`${XRPL_API}/metrics/arbitrage`]: json(recorded("xrpl", "arbitrage")),
      [`${XRPL_API}/payment-readiness`]: json(recorded("xrpl", "payment_readiness")),
    });
    const triangles = { base: "XRP", quote: ISSUER_ASSET };
    await run(typeOf("xrpl.arbitrage"), { ...triangles, includeTriangles: "false" }, tools);
    await run(typeOf("xrpl.arbitrage"), { ...triangles, includeTriangles: "true" }, tools);
    const credentials = `${HEX_64}, ${HEX_64_OTHER}`;
    await run(
      typeOf("xrpl.payment_readiness"),
      inputsFor("xrpl.payment_readiness", { credentials }),
      tools,
    );
    const expiry = typeOf("solana.transaction_expiry");
    const hash = inputsFor("solana.transaction_expiry", {});

    expect(expiry.plan.map((step) => step.input(hash))).toEqual([
      { signature: SIGNATURE, blockhash: BLOCKHASH },
    ]);
    expect(log.map(({ input }) => input)).toEqual([
      { ...triangles, includeTriangles: false },
      { ...triangles, includeTriangles: true },
      {
        source: XRPL_PAYMENT.source,
        destination: XRPL_PAYMENT.destination,
        credentials: [HEX_64, HEX_64_OTHER],
      },
    ]);
    expect(errLines).toEqual([
      "xrpl_metrics_arbitrage: ok",
      "xrpl_metrics_arbitrage: ok",
      "xrpl_payment_readiness: ok",
    ]);
  });
});

describe("Exit code of a question", () => {
  it("Answered question exits with 0", async () => {
    installFetch(FEE_ROUTE);
    const outcome = await run(typeOf("xrpl.fee"));

    expect(outcome.kind).toBe("answered");
    expect(exitCodeOf(outcome)).toBe(0);
  });

  it("Failed plan exits with 1", async () => {
    installFetch({ [`${XRPL_API}/fee`]: unreachable });
    const outcome = await run(typeOf("xrpl.fee"));

    expect(outcome).toEqual({ kind: "failed", code: "network-error" });
    expect(outcomeText(outcome)).toBe("");
    expect(errLines).toEqual(["xrpl_fee: network-error"]);
    expect(exitCodeOf(outcome)).toBe(1);
  });
});

describe("Paid steps", () => {
  // A made-up price, under the per-call cap below.
  const PRICE = "0.0731";

  interface SignedPayment {
    readonly payload: { readonly signedTxBlob: string };
  }

  // Payments from a throwaway wallet generated in memory for one test; never written, logged or funded.
  function enablePayments(wsUrl: string): void {
    Object.assign(process.env, {
      CRIPTON_TIER: "pro",
      CRIPTON_MAX_PER_CALL: "0.08",
      CRIPTON_SESSION_BUDGET: "0.50",
      CRIPTON_XRPL_PAYER_SEED: Wallet.generate().seed,
      CRIPTON_XRPL_WS_URL: wsUrl,
    });
  }

  // The answer to a signed payment that settled: the data and its receipt.
  function settled(data: Json): Answer {
    const receipt = {
      success: true,
      transaction: randomBytes(32).toString("hex").toUpperCase(),
      network: "xrpl:0",
    };
    return () => Response.json(data, { headers: { "payment-response": toHeader(receipt) } });
  }

  // A paid route: an offer to pay `payTo` on mainnet, then the answer of `paid` to a signed payment.
  function paidRoute(url: string, paid: Answer, payTo: string): Routes {
    const { pathname } = new URL(url);
    const offer = {
      scheme: "exact",
      network: "xrpl:0",
      asset: RLUSD,
      amount: PRICE,
      payTo,
      maxTimeoutSeconds: 60,
      extra: {
        issuer: RLUSD_ISSUER,
        areFeesSponsored: false,
        sourceTag: 1,
        invoiceId: `x402:${pathname}`,
      },
    };
    const required = { x402Version: 2, resource: { url }, accepts: [offer] };
    const problem = {
      type: "https://api.criptonlabs.com/errors/payment-required.md",
      title: "Payment Required",
      status: 402,
      detail: "A valid payment is required.",
      instance: pathname,
    };
    const offered = (): Response =>
      Response.json(problem, {
        status: 402,
        headers: {
          "content-type": "application/problem+json",
          "payment-required": toHeader(required),
        },
      });
    return {
      [url]: (request) => (request.headers.has("payment-signature") ? paid(request) : offered()),
    };
  }

  function signedPayments(): SignedPayment[] {
    return requests
      .map(({ headers }) => headers.get("payment-signature"))
      .filter((header) => header !== null)
      .map((header) => JSON.parse(Buffer.from(header, "base64").toString()) as SignedPayment);
  }

  it("Trace line of a paid step names its payment", async () => {
    const node = await startNode();
    const seller = Wallet.generate().classicAddress;
    enablePayments(node.url);
    // Enough for one call, not for two.
    process.env.CRIPTON_SESSION_BUDGET = "0.10";
    installFetch(paidRoute(`${PRO_XRPL_API}/fee`, settled(FEE), seller));
    const tools = kitTools();
    const paid = await run(typeOf("xrpl.fee"), {}, tools);
    const refused = await run(typeOf("xrpl.fee"), {}, tools);
    const payments = signedPayments().map(({ payload }) => decode(payload.signedTxBlob));

    expect(errLines).toEqual([
      `xrpl_fee: ok (paid ${PRICE} RLUSD on xrpl:0)`,
      "xrpl_fee: payment-budget-exhausted",
    ]);
    expect(paid).toMatchObject({ kind: "answered", conclusion: FEE_CONCLUSION });
    expect(paid.kind === "answered" ? paid.results : []).toEqual([expect.objectContaining(FEE)]);
    expect(refused).toEqual({ kind: "failed", code: "payment-budget-exhausted" });
    // One payment was signed: the price, to the seller.
    expect(payments).toEqual([
      expect.objectContaining({
        TransactionType: "Payment",
        Destination: seller,
        Amount: { currency: RLUSD, issuer: RLUSD_ISSUER, value: PRICE },
      }),
    ]);
    expect(node.commands.filter((command) => command === "account_info")).toHaveLength(1);
  });

  it.each([
    { name: "a price above the per-call cap", env: { CRIPTON_MAX_PER_CALL: "0.06" } },
    { name: "a test-network payer", env: { CRIPTON_XRPL_NETWORK: "testnet" } },
  ])("Trace line of a step refused before paying, for $name", async ({ env }) => {
    const node = await startNode();
    enablePayments(node.url);
    Object.assign(process.env, env);
    installFetch(paidRoute(`${PRO_XRPL_API}/fee`, settled(FEE), Wallet.generate().classicAddress));
    const outcome = await run(typeOf("xrpl.fee"));
    const code = "CRIPTON_MAX_PER_CALL" in env ? "payment-over-cap" : "no-supported-payment-option";

    expect(outcome).toEqual({ kind: "failed", code });
    expect(errLines).toEqual([`xrpl_fee: ${code}`]);
    expect(signedPayments()).toEqual([]);
    expect(node.commands).toEqual([]);
  });

  it("Payment error with a refusal's code fails the plan", async () => {
    // The node reports a load so high that the fee of the payment is over the payer's fee cap.
    const node = await startNode({
      server_info: {
        info: {
          build_version: "3.2.0",
          load_factor: 5000,
          network_id: 0,
          validated_ledger: { base_fee_xrp: 0.00001, seq: 100234566 },
        },
      },
    });
    enablePayments(node.url);
    const seller = Wallet.generate().classicAddress;
    installFetch(paidRoute(`${PRO_XRPL_API}/payment-readiness`, settled(XRPL_READINESS), seller));
    const outcome = await run(typeOf("xrpl.prepare_payment"), XRPL_PAYMENT);

    // The payer's error has the code of a refusal of the type, but it is not a refusal of the kit.
    expect(outcome).toEqual({ kind: "failed", code: "fee-over-cap" });
    expect(outcomeText(outcome)).toBe("");
    expect(exitCodeOf(outcome)).toBe(1);
    expect(errLines).toEqual(["xrpl_prepare_payment: fee-over-cap"]);
    expect(signedPayments()).toEqual([]);
  });

  it("Credit token goes to the API and is never printed", async () => {
    const creditToken = fakeCreditToken();
    Object.assign(process.env, { CRIPTON_TIER: "pro", CRIPTON_CREDITS_TOKEN: creditToken });
    installFetch({ [`${PRO_XRPL_API}/fee`]: json(FEE) });
    const outcome = await run(typeOf("xrpl.fee"));

    expect(requests.map(({ headers }) => headers.get("authorization"))).toEqual([
      `Bearer ${creditToken}`,
    ]);
    expect(outcome).toMatchObject({ kind: "answered", conclusion: FEE_CONCLUSION });
    expect(errLines).toEqual(["xrpl_fee: ok"]);
    expect(`${outcomeText(outcome)}\n${errLines.join("\n")}`).not.toContain(creditToken);
  });
});

describe("Invitation to pay", () => {
  function enableCredits(): void {
    Object.assign(process.env, { CRIPTON_TIER: "pro", CRIPTON_CREDITS_TOKEN: fakeCreditToken() });
  }

  it("Daily quota spent", async () => {
    installFetch({ [`${XRPL_API}/fee`]: dailyQuota });
    const outcome = await run(typeOf("xrpl.fee"));

    expect(outcome).toEqual({ kind: "failed", code: "rate-limited", invitation: QUOTA_INVITATION });
    expect(errLines).toEqual(["xrpl_fee: rate-limited"]);
    // The invitation is the agent's to print on `out`; nothing of the offer is printed.
    expect(outcomeText(outcome)).toBe("");
    expect(errLines.join("\n")).not.toContain("example.test");
  });

  it("Prepaid credits run out", async () => {
    enableCredits();
    installFetch({
      [`${PRO_XRPL_API}/fee`]: inOrder(
        creditsRefusal("credits_insufficient"),
        creditsRefusal("credits_expired"),
      ),
    });
    const tools = kitTools();
    const insufficient = await run(typeOf("xrpl.fee"), {}, tools);
    const expired = await run(typeOf("xrpl.fee"), {}, tools);

    const refused = { kind: "failed", code: "payment-disabled", invitation: CREDITS_INVITATION };
    expect([insufficient, expired]).toEqual([refused, refused]);
    expect(CREDITS_INVITATION).not.toContain("00:00 UTC");
    expect(errLines).toEqual(["xrpl_fee: payment-disabled", "xrpl_fee: payment-disabled"]);
  });

  it.each([
    { name: "a 429 whose offer has no top-up URL", answer: minuteHint, code: "rate-limited" },
    { name: "a 429 with no offer", answer: rateLimited, code: "rate-limited" },
    { name: "a network error", answer: unreachable, code: "network-error" },
  ])("Other refusals invite to nothing: $name", async ({ answer, code }) => {
    installFetch({ [`${XRPL_API}/fee`]: answer });
    const outcome = await run(typeOf("xrpl.fee"));

    expect(outcome).toEqual({ kind: "failed", code });
    expect(outcome.kind === "failed" ? outcome.invitation : "").toBeUndefined();
  });

  it.each(["credits_invalid", "credits_pending"])(
    "Other refusals invite to nothing: a 402 with %s",
    async (reason) => {
      enableCredits();
      installFetch({ [`${PRO_XRPL_API}/fee`]: creditsRefusal(reason) });
      const outcome = await run(typeOf("xrpl.fee"));

      expect(outcome).toEqual({ kind: "failed", code: "payment-disabled" });
      expect(outcome.kind === "failed" ? outcome.invitation : "").toBeUndefined();
    },
  );
});

describe("Printed outcome", () => {
  it("Result with escape sequences", async () => {
    // Clears the screen, writes to the clipboard and reverses the text after it.
    const bidi = String.fromCodePoint(0x202e, 0x2066);
    const hostile = `\u001b[2J\u001b]52;c;aGk=\u0007One\ttwo\r\nthree ${bidi}`;
    const congestion = asJson(FEE.congestion);
    installFetch({
      [`${XRPL_API}/fee`]: json({ ...FEE, congestion: { ...congestion, band: hostile } }),
    });
    const text = outcomeText(await run(typeOf("xrpl.fee")));

    expect(text).toBe(
      "XRPL fee now: economy 11 drops, standard 14 drops, priority 29 drops. Congestion: \\u001b[2J\\u001b]52;c;aGk=\\u0007One\ttwo three \\u202e\\u2066. Queue full: no.",
    );
    expect(text.replaceAll(/[\n\t]/g, "")).not.toMatch(/[\p{Cc}\p{Bidi_Control}]/u);
  });

  it("Prepared transaction with escapes stays one valid JSON document", () => {
    const value = { memo: "one\u009btwo\u202ethree\nfour" };
    const text = outcomeText({
      kind: "answered",
      conclusion: "Prepared.",
      results: [],
      transaction: { tool: "xrpl_prepare_payment", value },
    });

    expect(text).toContain("one\\u009btwo\\u202ethree");
    expect(JSON.parse(text.slice(text.indexOf("{")))).toEqual(value);
  });
});

describe("Free tier by default", () => {
  it("Copied example environment stays free", async () => {
    const example = readFileSync(new URL("../.env.example", import.meta.url), "utf8");
    Object.assign(process.env, parseEnv(example));
    installFetch(FEE_ROUTE);
    const outcome = await run(typeOf("xrpl.fee"));

    expect(requests.map(({ url }) => url)).toEqual([`${XRPL_API}/fee`]);
    for (const { headers } of requests) {
      expect(headers.has("payment-signature")).toBe(false);
      expect(headers.has("authorization")).toBe(false);
    }
    expect(outcome.kind).toBe("answered");
    expect(errLines).toEqual(["xrpl_fee: ok"]);
  });
});
