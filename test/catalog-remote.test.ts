import { readFileSync } from "node:fs";
import { mkdtemp, readFile, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
  LoadQuestionCatalogOptions,
  QuestionCatalog,
  QuestionCatalogResult,
} from "@criptonlabs/agent-apis-core/catalog";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { generateCatalogKey, signCatalog, type TestCatalogKey } from "./support/catalog-signer.ts";

type Mutable<T> = { -readonly [K in keyof T]: Mutable<T[K]> };
type ServedCatalog = Mutable<QuestionCatalog>;
type Transport = NonNullable<LoadQuestionCatalogOptions["transport"]>;
type Loader = (
  knownTools: readonly string[],
  apiUrl: string | undefined,
  stop?: AbortSignal,
) => Promise<QuestionCatalogResult>;

interface SentRequest {
  readonly url: string;
  readonly init: RequestInit;
}

const RAW = readFileSync(`${import.meta.dirname}/../src/catalog/questions.json`, "utf8");
const PROJECT = process.cwd();
const DEFAULT_URL = "https://api.criptonlabs.com/docs/questions.json";
const ETAG = '"catalog-2"';

// A window of exactly one year (the SDK's rule) far from the bundled dates; the clock sits inside.
const ISSUED_AT = "2030-01-01T00:00:00Z";
const EXPIRES_AT = "2031-01-01T00:00:00Z";
const CLOCK = { nowMs: (): number => Date.parse("2030-06-01T00:00:00Z") };

function catalogOf(version: number): ServedCatalog {
  const catalog: ServedCatalog = structuredClone(JSON.parse(RAW));
  catalog.issued_at = ISSUED_AT;
  catalog.expires_at = EXPIRES_AT;
  catalog.version = version;
  return catalog;
}

/** Both kits' tool names, as the catalog names them. */
const KNOWN_TOOLS: readonly string[] = [...new Set(catalogOf(2).types.map((type) => type.tool))];

let key: TestCatalogKey;
const ownFolders: string[] = [];

/** Every loader call uses the file cache, so each test runs in a new, empty folder. */
beforeEach(async () => {
  key = await generateCatalogKey();
  const folder = await realpath(await mkdtemp(join(tmpdir(), "catalog-remote-")));
  ownFolders.push(folder);
  if (folder.startsWith(PROJECT)) throw new Error("the test folder is inside the project");
  process.chdir(folder);
});

afterEach(async () => {
  vi.restoreAllMocks();
  process.chdir(PROJECT);
  for (const folder of ownFolders.splice(0)) await rm(folder, { recursive: true, force: true });
});

async function signedBody(version: number): Promise<string> {
  return signCatalog(key, JSON.stringify(catalogOf(version)));
}

async function servedAnswer(version = 2): Promise<Response> {
  return new Response(await signedBody(version), { status: 200, headers: { etag: ETAG } });
}

/** Answers each request with the next response and records what was sent. */
function fakeTransport(answers: readonly (() => Promise<Response>)[]): {
  readonly transport: Transport;
  readonly sent: SentRequest[];
} {
  const sent: SentRequest[] = [];
  const transport: Transport = async (url, init) => {
    const answer = answers[sent.length];
    sent.push({ url, init });
    if (answer === undefined) throw new Error("no answer left");
    return answer();
  };
  return { transport, sent };
}

/** The module under test is imported inside each test, so a missing module fails each test alike. */
async function loaderWith(transport: Transport): Promise<Loader> {
  const { servedCatalogLoader } = await import("../src/catalog/remote.ts");
  return servedCatalogLoader({ transport, pinnedKeys: [key.publicJwk], clock: CLOCK });
}

function headerOf(request: SentRequest | undefined, name: string): string | null {
  return new Headers(request?.init.headers).get(name);
}

describe("Loader options", () => {
  it.each([
    [
      "the given API URL",
      "https://api.example.test",
      "https://api.example.test/docs/questions.json",
    ],
    ["the default when the URL is undefined", undefined, DEFAULT_URL],
    ["the default when the URL is empty", "", DEFAULT_URL],
  ])("Loader options: requests /docs/questions.json below %s", async (_row, apiUrl, expected) => {
    const { transport, sent } = fakeTransport([() => servedAnswer()]);
    const result = await (await loaderWith(transport))(KNOWN_TOOLS, apiUrl);
    expect(sent.map((request) => request.url)).toEqual([expected]);
    expect(result.source).toBe("served");
  });

  it("Loader options: the request has a timeout of 3,000 ms", async () => {
    const timeout = vi.spyOn(AbortSignal, "timeout");
    const { transport } = fakeTransport([() => servedAnswer()]);
    await (
      await loaderWith(transport)
    )(KNOWN_TOOLS, undefined);
    expect(timeout).toHaveBeenCalledWith(3000);
  });

  it("Loader options: the lowest version is the bundled one, so version 1 is a rollback", async () => {
    const { transport } = fakeTransport([() => servedAnswer(1)]);
    const result = await (await loaderWith(transport))(KNOWN_TOOLS, undefined);
    expect(result).toEqual({ source: "fallback", reason: "rollback" });
  });

  it("Loader options: the lowest version is inclusive, so version 2 is served", async () => {
    const { transport } = fakeTransport([() => servedAnswer(2)]);
    const result = await (await loaderWith(transport))(KNOWN_TOOLS, undefined);
    expect(result.source).toBe("served");
  });

  it("Loader options: a served type whose tool is not known lands in skipped", async () => {
    const { transport } = fakeTransport([() => servedAnswer()]);
    const known = KNOWN_TOOLS.filter((tool) => tool !== "xrpl_fee");
    const result = await (await loaderWith(transport))(known, undefined);
    expect(result.source).toBe("served");
    if (result.source !== "served") return;
    expect(result.skipped).toEqual(["xrpl.fee"]);
    expect(result.catalog.types.map((type) => type.id)).not.toContain("xrpl.fee");
  });

  it("Loader options: a served answer writes the file cache", async () => {
    const body = await signedBody(2);
    const { transport } = fakeTransport([
      async () => new Response(body, { status: 200, headers: { etag: ETAG } }),
    ]);
    const result = await (await loaderWith(transport))(KNOWN_TOOLS, undefined);
    expect(result.source).toBe("served");
    const cached: unknown = JSON.parse(await readFile(".cache/question-catalog.json", "utf8"));
    expect(cached).toEqual({ etag: ETAG, jws: body });
  });

  it("Loader options: the next call sends If-None-Match and a 304 gives the cache", async () => {
    const { transport, sent } = fakeTransport([
      () => servedAnswer(),
      async () => new Response(null, { status: 304 }),
    ]);
    const load = await loaderWith(transport);
    await load(KNOWN_TOOLS, undefined);
    const result = await load(KNOWN_TOOLS, undefined);
    expect(headerOf(sent[0], "if-none-match")).toBeNull();
    expect(headerOf(sent[1], "if-none-match")).toBe(ETAG);
    expect(result).toMatchObject({ source: "cache", refreshFailure: null, skipped: [] });
  });
});

describe("Base URL that the loader refuses", () => {
  it.each([
    ["a query", "https://api.example.test/?a=1"],
    ["a user name", "https://user@api.example.test"],
  ])(
    "Base URL that the loader refuses: %s sends nothing and is fallback network",
    async (_row, apiUrl) => {
      const transport = vi.fn<Transport>();
      const result = await (await loaderWith(transport))(KNOWN_TOOLS, apiUrl);
      expect(transport).not.toHaveBeenCalled();
      expect(result).toEqual({ source: "fallback", reason: "network" });
    },
  );
});

describe("Other option refusals", () => {
  it("a refusal of another loader option is not taken as a refused base URL", async () => {
    const { servedCatalogLoader } = await import("../src/catalog/remote.ts");
    const load = servedCatalogLoader({
      transport: vi.fn<Transport>(),
      pinnedKeys: [],
      clock: CLOCK,
    });
    await expect(load(KNOWN_TOOLS, undefined)).rejects.toMatchObject({ field: "pinnedKeys" });
  });
});

describe("Refused status", () => {
  it("a 500 answer is fallback status", async () => {
    const { transport, sent } = fakeTransport([async () => new Response("no", { status: 500 })]);
    const result = await (await loaderWith(transport))(KNOWN_TOOLS, undefined);
    expect(sent).toHaveLength(1);
    expect(result).toEqual({ source: "fallback", reason: "status" });
  });
});

/** A transport like `fetch`: it never answers on its own and rejects once its signal aborts. */
function pendingTransport(): {
  readonly transport: Transport;
  readonly sent: SentRequest[];
  readonly arrived: Promise<void>;
} {
  const sent: SentRequest[] = [];
  let arrive = (): void => undefined;
  const arrived = new Promise<void>((resolve) => (arrive = resolve));
  const transport: Transport = (url, init) => {
    sent.push({ url, init });
    arrive();
    return new Promise<Response>((_resolve, reject) => {
      const abort = (): void => reject(new DOMException("aborted", "AbortError"));
      if (init.signal?.aborted === true) abort();
      init.signal?.addEventListener("abort", abort, { once: true });
    });
  };
  return { transport, sent, arrived };
}

/** A transport that answers a served catalog unless its signal is already aborted. */
function answeringTransport(): { readonly transport: Transport; readonly sent: SentRequest[] } {
  const sent: SentRequest[] = [];
  const transport: Transport = async (url, init) => {
    sent.push({ url, init });
    if (init.signal?.aborted === true) throw new DOMException("aborted", "AbortError");
    return servedAnswer();
  };
  return { transport, sent };
}

describe("Interrupt during the load", () => {
  it("Interrupt during the load: a stop aborted while the request is pending aborts the transport's signal", async () => {
    const { transport, sent, arrived } = pendingTransport();
    const stop = new AbortController();
    const pending = (await loaderWith(transport))(KNOWN_TOOLS, undefined, stop.signal);
    await arrived;
    stop.abort();
    await Promise.resolve();

    expect(sent).toHaveLength(1);
    expect(sent[0]?.init.signal?.aborted).toBe(true);
    expect((await pending).source).not.toBe("served");
  }, 10_000);

  it("Interrupt during the load: an already-aborted stop sends no request that completes", async () => {
    const { transport, sent } = answeringTransport();
    const result = await (await loaderWith(transport))(KNOWN_TOOLS, undefined, AbortSignal.abort());

    expect(sent.every((request) => request.init.signal?.aborted === true)).toBe(true);
    expect(result.source).not.toBe("served");
  });
});

describe("Timeout with a stop", () => {
  it("Loader options: with a stop, the loader's own timeout still reaches the request", async () => {
    const { transport, sent } = answeringTransport();
    vi.spyOn(AbortSignal, "timeout").mockReturnValue(AbortSignal.abort());
    const stop = new AbortController();
    try {
      await (
        await loaderWith(transport)
      )(KNOWN_TOOLS, undefined, stop.signal);
    } finally {
      vi.restoreAllMocks();
    }

    expect(stop.signal.aborted).toBe(false);
    expect(sent.length).toBeGreaterThan(0);
    expect(sent.every((request) => request.init.signal?.aborted === true)).toBe(true);
  });
});

describe("sourceOf", () => {
  const catalog: QuestionCatalog = catalogOf(2);
  const rows: readonly [string, QuestionCatalogResult | undefined, string][] = [
    ["served", { source: "served", catalog, skipped: [] }, "served"],
    ["cache", { source: "cache", catalog, skipped: [], refreshFailure: null }, "cache"],
    ["fallback", { source: "fallback", reason: "network" }, "bundled"],
    ["no result", undefined, "bundled"],
  ];

  it.each(rows)("sourceOf: %s gives its source", async (_row, result, expected) => {
    const { sourceOf } = await import("../src/catalog/remote.ts");
    expect(sourceOf(result)).toBe(expected);
  });
});
