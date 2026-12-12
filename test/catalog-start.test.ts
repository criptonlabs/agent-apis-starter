import { readFileSync } from "node:fs";
import { mkdtemp, readFile, realpath, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vite-plus/test";
import type { CatalogLoader } from "../src/catalog/remote.ts";
import { servedCatalogLoader } from "../src/catalog/remote.ts";
import type {
  LoadQuestionCatalogOptions,
  QuestionCatalog,
  QuestionCatalogResult,
} from "../src/networks/catalog.ts";
import { solana } from "../src/networks/solana.ts";
import { xrpl } from "../src/networks/xrpl.ts";
import {
  API,
  apiPaths,
  clearSeen,
  conclusionOf,
  fakeInterrupts,
  installFetch,
  json,
  planOf,
  quietTerminal,
  recorded,
  run,
  runWith,
  seen,
  useAgentTests,
  XRPL_API,
} from "./helpers/agent-run.ts";
import type { RunResult, Routes } from "./helpers/agent-run.ts";
import { xrplSeed } from "./helpers/secrets.ts";
import { generateCatalogKey, signCatalog } from "./support/catalog-signer.ts";

useAgentTests();

type Mutable<T> = { -readonly [K in keyof T]: Mutable<T[K]> };
type ServedCatalog = Mutable<QuestionCatalog>;
type Reason = Extract<QuestionCatalogResult, { source: "fallback" }>["reason"];
type Transport = NonNullable<LoadQuestionCatalogOptions["transport"]>;

const RAW = readFileSync(`${import.meta.dirname}/../src/catalog/questions.json`, "utf8");
const PROJECT = process.cwd();

// A window of exactly one year far from the bundled dates; the real loader's clock sits inside.
const ISSUED_AT = "2030-01-01T00:00:00Z";
const EXPIRES_AT = "2031-01-01T00:00:00Z";
const CLOCK = { nowMs: (): number => Date.parse("2030-06-01T00:00:00Z") };

const FEE_QUESTION = "xrpl fee now";
const FEE_ROUTE: Routes = { [`${XRPL_API}/fee`]: json(recorded("xrpl", "fee")) };

const NEW_FEE_TITLE = "Ledger fee levels right now";
const NEW_FEE_TITLE_ES = "Niveles de comisión del ledger ahora";
const NEW_FEE_EXAMPLE = "How much does one ledger transaction cost today?";
const NEW_FEE_KEYWORD = "quokka";
const NEW_TOPIC_TITLE = "Ledger pulse";
const NEW_ORDERBOOK_TITLE = "Order book depth, served";

const REFUSED_PREFIX = "The question catalog from the API was refused (";
const refusedLine = (reason: Reason): string => `${REFUSED_PREFIX}${reason}).`;
const KIT_LINE =
  "The API knows 2 question type(s) that need newer kits; update the @criptonlabs kits to use them.";

const SHOWN: readonly Reason[] = [
  "envelope",
  "unknown-key",
  "signature",
  "schema",
  "rollback",
  "too-large",
];
const QUIET: readonly Reason[] = ["network", "status", "expired"];
const ALL_REASONS: readonly Reason[] = [...QUIET.slice(0, 1), ...SHOWN, ...QUIET.slice(1)];

/** Both kits' tool names, as `runAgent` builds the kits. */
const KIT_TOOLS: readonly string[] = [
  ...Object.keys(xrpl.tools({ onApiCall: () => undefined })),
  ...Object.keys(solana.tools({ onApiCall: () => undefined })),
].sort();

/** The bundled catalog as the API would serve it: the same texts, far-future dates. */
function servedCatalog(): ServedCatalog {
  const catalog: ServedCatalog = structuredClone(JSON.parse(RAW));
  catalog.issued_at = ISSUED_AT;
  catalog.expires_at = EXPIRES_AT;
  return catalog;
}

function typeIn(catalog: ServedCatalog, id: string): ServedCatalog["types"][number] {
  const type = catalog.types.find((candidate) => candidate.id === id);
  if (type === undefined) throw new Error(`No served type ${id}`);
  return type;
}

/** The spec's "Served texts replace": new `xrpl.fee` texts and a new `network` topic title. */
function feeEdited(): ServedCatalog {
  const catalog = servedCatalog();
  const fee = typeIn(catalog, "xrpl.fee");
  fee.title = { en: NEW_FEE_TITLE, es: NEW_FEE_TITLE_ES };
  fee.examples.en.unshift(NEW_FEE_EXAMPLE);
  fee.examples.es.unshift("¿Cuánto cuesta hoy una transacción del ledger?");
  fee.keywords.en.push(NEW_FEE_KEYWORD);
  fee.keywords.es.push(NEW_FEE_KEYWORD);
  const topic = catalog.topics.find(({ id }) => id === "network");
  if (topic !== undefined) topic.title = { en: NEW_TOPIC_TITLE, es: "Pulso del ledger" };
  return catalog;
}

/** An unknown type and topic, no `solana.network_health`, no `verification`, a new orderbook title. */
function unknownAndMissing(): ServedCatalog {
  const catalog = servedCatalog();
  const stranger = structuredClone(typeIn(catalog, "xrpl.fee"));
  stranger.id = "xrpl.mystery_probe";
  stranger.topic = "mystery";
  stranger.title = { en: "Mystery probe", es: "Sonda misteriosa" };
  stranger.keywords = { en: ["wombat"], es: ["wombat"] };
  typeIn(catalog, "xrpl.orderbook").title.en = NEW_ORDERBOOK_TITLE;
  catalog.types = [...catalog.types.filter(({ id }) => id !== "solana.network_health"), stranger];
  catalog.topics = [
    ...catalog.topics.filter(({ id }) => id !== "verification"),
    { id: "mystery", title: { en: "Mystery", es: "Misterio" } },
  ];
  return catalog;
}

const served = (
  catalog: QuestionCatalog,
  skipped: readonly string[] = [],
): QuestionCatalogResult => ({
  source: "served",
  catalog,
  skipped,
});
const cached = (refreshFailure: Reason | null): QuestionCatalogResult => ({
  source: "cache",
  catalog: servedCatalog(),
  skipped: [],
  refreshFailure,
});
const fallback = (reason: Reason): QuestionCatalogResult => ({ source: "fallback", reason });

/** What the run gave the loader, and what it had sent and printed when it called it. */
interface LoaderCall {
  readonly knownTools: readonly string[];
  readonly apiUrl: string | undefined;
  readonly requestsBefore: number;
  readonly errBefore: readonly string[];
  /** The third argument, the run's stop when the run passes it. */
  readonly stop: unknown;
}

interface FakeLoader {
  readonly load: CatalogLoader;
  readonly calls: LoaderCall[];
}

/** The fake `loadCatalog` (Test Double Boundary): records each call, then gives `answer()`. */
function fakeLoader(answer: () => Promise<QuestionCatalogResult>): FakeLoader {
  const calls: LoaderCall[] = [];
  const load: CatalogLoader = (knownTools, apiUrl, ...rest: readonly unknown[]) => {
    calls.push({
      knownTools: [...knownTools],
      apiUrl,
      requestsBefore: seen.requests.length,
      errBefore: [...seen.err],
      stop: rest[0],
    });
    return answer();
  };
  return { load, calls };
}

const returning = (result: QuestionCatalogResult): FakeLoader => fakeLoader(async () => result);

/** `err` without the integrity line, which is the only line a load may add. */
const withoutNotice = (err: string): string =>
  err
    .split("\n")
    .filter((line) => !line.startsWith(REFUSED_PREFIX))
    .join("\n");

type Runner = (loadCatalog: CatalogLoader | undefined) => Promise<RunResult>;

/** The run with the loader, then the same run without one, each read alone. */
async function againstBundled(
  runner: Runner,
  loadCatalog: CatalogLoader,
): Promise<{
  readonly loaded: RunResult;
  readonly bundled: RunResult;
  readonly loadedRequests: readonly Request[];
}> {
  const loaded = await runner(loadCatalog);
  const loadedRequests = [...seen.requests];
  clearSeen();
  const bundled = await runner(undefined);
  return { loaded, bundled, loadedRequests };
}

const optionsOf = (loadCatalog: CatalogLoader | undefined) =>
  loadCatalog === undefined ? {} : { loadCatalog };

const questionRun: Runner = (loadCatalog) => run([FEE_QUESTION], [], optionsOf(loadCatalog));
const topicsRun: Runner = (loadCatalog) => run([], ["/topics"], optionsOf(loadCatalog));

/** A plain run whose `out` is a terminal (no color, Spanish texts allowed). */
const terminalRun = (argv: readonly string[], loadCatalog: CatalogLoader): Promise<RunResult> => {
  process.env.NO_COLOR = "1";
  return runWith(argv, [], { interactive: true, terminal: quietTerminal(), loadCatalog });
};

const catalogLines = (err: string): string[] =>
  err.split("\n").filter((line) => /question catalog|The API knows/.test(line));

describe("One catalog read per run", () => {
  /** What the loader got and when: the kits' tools, the URL, nothing sent and no plan printed yet. */
  const callSummary = (call: LoaderCall) => ({
    knownTools: [...call.knownTools].sort(),
    apiUrl: call.apiUrl,
    requestsBefore: call.requestsBefore,
    planPrinted: call.errBefore.some((line) => line.startsWith("Plan:")),
  });

  it.each([
    ["CRIPTON_API_URL not set", undefined, undefined, XRPL_API],
    ["CRIPTON_API_URL empty", "", undefined, XRPL_API],
    [
      "CRIPTON_API_URL set",
      "https://api.example.test",
      "https://api.example.test",
      "https://api.example.test/v1/xrpl",
    ],
  ])(
    "One catalog read per run: a rules question, %s",
    async (_row, configured: string | undefined, expected: string | undefined, base: string) => {
      if (configured !== undefined) process.env.CRIPTON_API_URL = configured;
      installFetch({ [`${base}/fee`]: json(recorded("xrpl", "fee")) });
      const loader = returning(fallback("network"));
      const { code } = await run([FEE_QUESTION], [], { loadCatalog: loader.load });

      expect(loader.calls.map(callSummary)).toEqual([
        { knownTools: KIT_TOOLS, apiUrl: expected, requestsBefore: 0, planPrinted: false },
      ]);
      expect(code).toBe(0);
    },
  );

  it("One catalog read per run: a chat of two questions over piped input reads it once, before the first plan", async () => {
    installFetch(FEE_ROUTE);
    const loader = returning(fallback("network"));
    const { code } = await run([], [FEE_QUESTION, FEE_QUESTION], { loadCatalog: loader.load });

    expect(loader.calls).toHaveLength(1);
    expect(loader.calls[0]?.requestsBefore).toBe(0);
    expect(loader.calls[0]?.errBefore.some((line) => line.startsWith("Plan:"))).toBe(false);
    expect(apiPaths()).toEqual(["/v1/xrpl/fee", "/v1/xrpl/fee"]);
    expect(code).toBe(0);
  });
});

describe("Listing and refusals read no catalog", () => {
  it.each([
    ["--list", ["--list"], undefined],
    ["--help", ["--help"], undefined],
    ["an unknown flag", ["--nope", FEE_QUESTION], undefined],
    ["an invalid CRIPTON_SESSION_BUDGET", [FEE_QUESTION], "not-a-number"],
  ])(
    "Listing and refusals read no catalog: %s",
    async (_row, argv: readonly string[], budget: string | undefined) => {
      if (budget !== undefined) process.env.CRIPTON_SESSION_BUDGET = budget;
      const loader = returning(served(feeEdited()));
      const runner: Runner = (loadCatalog) => run(argv, [], optionsOf(loadCatalog));
      const { loaded, bundled, loadedRequests } = await againstBundled(runner, loader.load);

      expect(loader.calls).toEqual([]);
      expect(loadedRequests).toEqual([]);
      expect(loaded).toEqual(bundled);
    },
  );

  it("Listing and refusals read no catalog: a question refused for a throwaway seed reads the catalog once, and the request carries nothing of it", async () => {
    const seed = xrplSeed("ed25519");
    const loader = returning(fallback("network"));
    const runner: Runner = (loadCatalog) =>
      run([`What is the xrpl fee? ${seed}`], [], optionsOf(loadCatalog));
    const { loaded, bundled } = await againstBundled(runner, loader.load);

    expect(loader.calls).toHaveLength(1);
    const sent = loader.calls.map(({ knownTools, apiUrl }) => ({ knownTools, apiUrl }));
    expect(JSON.stringify(sent)).not.toContain(seed);
    expect(loaded).toEqual(bundled);
    expect(loaded.code).toBe(1);
  });
});

describe("Interrupt during the load", () => {
  it("Interrupt during the load: a load that never settles and an interrupt end the run with exit 2, no plan and no API request", async () => {
    installFetch(FEE_ROUTE);
    const interrupts = fakeInterrupts();
    const loader = fakeLoader(() => {
      setTimeout(() => interrupts.fire(), 10);
      return new Promise<never>(() => undefined);
    });
    const { code, err } = await runWith([FEE_QUESTION], [], {
      interactive: false,
      interrupts,
      loadCatalog: loader.load,
    });

    expect(loader.calls).toHaveLength(1);
    expect(interrupts.heard).toBeGreaterThan(0);
    expect(err).not.toContain("Plan:");
    expect(seen.requests).toEqual([]);
    expect(code).toBe(2);
  }, 10_000);

  it("Interrupt during the load: a run whose stop is already aborted calls no loader and exits 2", async () => {
    installFetch(FEE_ROUTE);
    const loader = returning(fallback("network"));
    const { code } = await runWith([FEE_QUESTION], [], {
      interactive: false,
      stop: AbortSignal.abort(),
      loadCatalog: loader.load,
    });

    expect(loader.calls).toHaveLength(0);
    expect(seen.requests).toEqual([]);
    expect(code).toBe(2);
  });

  it("Interrupt during the load: the loader gets the run's stop, which an interrupt during the pending load aborts", async () => {
    installFetch(FEE_ROUTE);
    const interrupts = fakeInterrupts();
    const loader = fakeLoader(() => {
      setTimeout(() => interrupts.fire(), 10);
      return new Promise<never>(() => undefined);
    });
    const { code } = await runWith([FEE_QUESTION], [], {
      interactive: false,
      interrupts,
      loadCatalog: loader.load,
    });
    const stop = loader.calls[0]?.stop;

    expect(stop).toBeInstanceOf(AbortSignal);
    expect(stop instanceof AbortSignal && stop.aborted).toBe(true);
    expect(code).toBe(2);
  }, 10_000);
});

describe("Served texts replace the bundled texts", () => {
  it("Served texts replace the bundled texts: /topics shows the new topic and xrpl.fee texts, and the new keyword resolves to xrpl.fee with the same plan, routes and conclusion", async () => {
    installFetch(FEE_ROUTE);
    const loader = returning(served(feeEdited()));
    const { code, out } = await run([], ["/topics", NEW_FEE_KEYWORD], {
      loadCatalog: loader.load,
    });

    expect(seen.err.some((line) => new RegExp(`^${NEW_TOPIC_TITLE} \\(\\d+\\)$`).test(line))).toBe(
      true,
    );
    expect(seen.err.some((line) => /^Network \(\d+\)$/.test(line))).toBe(false);
    expect(seen.err.some((line) => new RegExp(`^  xrpl\\.fee +${NEW_FEE_TITLE}$`).test(line))).toBe(
      true,
    );
    expect(seen.err.some((line) => line.trim() === `Example: ${NEW_FEE_EXAMPLE}`)).toBe(true);
    expect(seen.err).toContain(`Plan: xrpl.fee (${NEW_FEE_TITLE})`);
    expect(seen.err).toEqual(expect.arrayContaining(planOf("xrpl.fee", "rules").slice(1)));
    expect(out).toContain(conclusionOf("xrpl.fee"));
    expect(apiPaths()).toEqual(["/v1/xrpl/fee"]);
    expect(code).toBe(0);
  });
});

describe("Unknown and missing served types", () => {
  it("Unknown and missing served types: /topics keeps the bundled ids and order, never lists the unknown type, keeps the missing type's and topic's texts, and the unknown keyword chooses nothing", async () => {
    const loader = returning(served(unknownAndMissing()));
    const runner: Runner = (loadCatalog) => run([], ["/topics", "wombat"], optionsOf(loadCatalog));
    const { loaded, bundled, loadedRequests } = await againstBundled(runner, loader.load);
    const bundledTitle = (JSON.parse(RAW) as ServedCatalog).types.find(
      ({ id }) => id === "xrpl.orderbook",
    )?.title.en;

    expect(loaded.err).toContain(NEW_ORDERBOOK_TITLE);
    expect(loaded.err).not.toContain("xrpl.mystery_probe");
    expect(loaded.err).not.toContain("Mystery");
    expect(loaded.err.replace(NEW_ORDERBOOK_TITLE, bundledTitle ?? "")).toBe(bundled.err);
    expect(loaded.out).toBe(bundled.out);
    expect(loadedRequests).toEqual([]);
    expect(loaded.code).toBe(bundled.code);
  });
});

describe("Fallback keeps the bundled catalog", () => {
  const rows = ALL_REASONS.flatMap((reason) => [
    [reason, "a rules question", questionRun] as const,
    [reason, "/topics in a chat", topicsRun] as const,
  ]);

  it.each(rows)("Fallback keeps the bundled catalog: %s, %s", async (reason, _row, runner) => {
    installFetch(FEE_ROUTE);
    const loader = returning(fallback(reason));
    const { loaded, bundled } = await againstBundled(runner, loader.load);

    expect(loader.calls).toHaveLength(1);
    expect(loaded.out).toBe(bundled.out);
    expect(withoutNotice(loaded.err)).toBe(bundled.err);
    expect(loaded.code).toBe(bundled.code);
  });
});

type View = "plain" | "terminal" | "json";

const VIEW_RUNS: Readonly<Record<View, (loadCatalog: CatalogLoader) => Promise<RunResult>>> = {
  plain: (loadCatalog) => run([FEE_QUESTION], [], { loadCatalog }),
  terminal: (loadCatalog) => {
    process.env.AGENT_LANGUAGE = "es";
    return terminalRun([FEE_QUESTION], loadCatalog);
  },
  json: (loadCatalog) => run(["--json", FEE_QUESTION], [], { loadCatalog }),
};

describe("Integrity refusal is shown", () => {
  const kinds = ["fallback", "cache"] as const;
  const views: readonly View[] = ["plain", "terminal", "json"];
  const rows = SHOWN.flatMap((reason) =>
    kinds.flatMap((kind) => views.map((view) => [reason, kind, view] as const)),
  );

  it.each(rows)(
    "Integrity refusal is shown: %s as a %s, in the %s view",
    async (reason, kind, view) => {
      installFetch(FEE_ROUTE);
      const result = kind === "fallback" ? fallback(reason) : cached(reason);
      const { code } = await VIEW_RUNS[view](returning(result).load);

      expect(seen.err[0]).toBe(refusedLine(reason));
      expect(seen.err.filter((line) => line === refusedLine(reason))).toHaveLength(1);
      expect(catalogLines(seen.err.join("\n"))).toEqual([refusedLine(reason)]);
      expect(code).toBe(0);
    },
  );
});

describe("Network reasons are quiet", () => {
  const rows = QUIET.flatMap((reason) => [
    [reason, "a fallback", fallback(reason)] as const,
    [reason, "a cached catalog's failed refresh", cached(reason)] as const,
  ]);

  it.each(rows)("Network reasons are quiet: %s as %s", async (_reason, _row, result) => {
    installFetch(FEE_ROUTE);
    const loader = returning(result);
    const { code, err } = await run([FEE_QUESTION], [], { loadCatalog: loader.load });

    expect(loader.calls).toHaveLength(1);
    expect(catalogLines(err)).toEqual([]);
    expect(code).toBe(0);
  });
});

describe("Skipped types suggest a kit update", () => {
  const skipped = ["xrpl.future_probe", "solana.future_probe"];

  it("Skipped types suggest a kit update: in a terminal, one line with the count and neither id", async () => {
    installFetch(FEE_ROUTE);
    const loader = returning(served(servedCatalog(), skipped));
    const { code, err } = await terminalRun([FEE_QUESTION], loader.load);

    expect(loader.calls).toHaveLength(1);
    expect(seen.err.filter((line) => line === KIT_LINE)).toHaveLength(1);
    for (const id of skipped) expect(err).not.toContain(id);
    expect(code).toBe(0);
  });

  it("Skipped types suggest a kit update: with piped output, no such line", async () => {
    installFetch(FEE_ROUTE);
    const loader = returning(served(servedCatalog(), skipped));
    const { code, err } = await run([FEE_QUESTION], [], { loadCatalog: loader.load });

    expect(loader.calls).toHaveLength(1);
    expect(err).not.toContain("The API knows");
    expect(code).toBe(0);
  });
});

// The real loader through `runAgent`: every run is in a new, empty working folder, because the
// loader uses the file cache below the working directory.

const ownFolders: string[] = [];

afterEach(async () => {
  process.chdir(PROJECT);
  for (const folder of ownFolders.splice(0)) await rm(folder, { recursive: true, force: true });
});

async function newFolder(): Promise<string> {
  const folder = await realpath(await mkdtemp(join(tmpdir(), "catalog-start-")));
  ownFolders.push(folder);
  if (folder.startsWith(PROJECT)) throw new Error("the test folder is inside the project");
  return folder;
}

/** Runs `runner` with `folder` as the working directory, then goes back to the project. */
async function runIn(folder: string, runner: () => Promise<RunResult>): Promise<RunResult> {
  process.chdir(folder);
  try {
    return await runner();
  } finally {
    process.chdir(PROJECT);
  }
}

/** A transport that answers every request with `body` and an entity tag. */
function servingTransport(body: string): Transport {
  return async () => new Response(body, { status: 200, headers: { etag: '"catalog-2"' } });
}

describe("Failed cache write", () => {
  it("Failed cache write: with .cache a regular file, the run uses the served texts, and its output and exit code are as with a working cache", async () => {
    const key = await generateCatalogKey();
    const body = await signCatalog(key, JSON.stringify(feeEdited()));
    const loader = (): CatalogLoader =>
      servedCatalogLoader({
        transport: servingTransport(body),
        pinnedKeys: [key.publicJwk],
        clock: CLOCK,
      });
    installFetch(FEE_ROUTE);
    const broken = await newFolder();
    await writeFile(join(broken, ".cache"), "a file, not a folder\n");
    const working = await newFolder();

    const failed = await runIn(broken, () => run([FEE_QUESTION], [], { loadCatalog: loader() }));
    clearSeen();
    const kept = await runIn(working, () => run([FEE_QUESTION], [], { loadCatalog: loader() }));

    expect(failed.err).toContain(`Plan: xrpl.fee (${NEW_FEE_TITLE})`);
    expect(failed).toEqual(kept);
    expect(await readFile(join(broken, ".cache"), "utf8")).toBe("a file, not a folder\n");
    expect((await stat(join(working, ".cache", "question-catalog.json"))).isFile()).toBe(true);
  });
});

describe("Base URL that the loader refuses", () => {
  // The kit appends the route to the whole URL: with a query, the fee request reaches the API's
  // root path, which answers here. A URL with a user name cannot be fetched at all (fetch refuses
  // credentials in a URL), so that run ends as the run without a catalog load does.
  const ROOT_FEE: Routes = { [`${API}/`]: json(recorded("xrpl", "fee")) };

  /** Runs the question with the real loader and without a load; checks that nothing was asked. */
  async function refusedBaseRun(apiUrl: string): Promise<RunResult> {
    process.env.CRIPTON_API_URL = apiUrl;
    installFetch({ ...FEE_ROUTE, ...ROOT_FEE });
    const folder = await newFolder();
    const runner: Runner = (loadCatalog) => runIn(folder, () => questionRun(loadCatalog));
    const { loaded, bundled, loadedRequests } = await againstBundled(runner, servedCatalogLoader());

    expect(loadedRequests.some(({ url }) => url.includes("/docs/questions.json"))).toBe(false);
    expect(catalogLines(loaded.err)).toEqual([]);
    expect(loaded).toEqual(bundled);
    return loaded;
  }

  it("Base URL that the loader refuses: an https URL with a query", async () => {
    const loaded = await refusedBaseRun("https://api.criptonlabs.com/?probe=1");

    expect(loaded.code).toBe(0);
  });

  it("Base URL that the loader refuses: an https URL with a user name", async () => {
    const loaded = await refusedBaseRun("https://reader@api.criptonlabs.com");

    expect(loaded.err).not.toContain(REFUSED_PREFIX);
  });
});
