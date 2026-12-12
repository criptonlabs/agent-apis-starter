import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { createServer } from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { Wallet } from "xrpl";
import { describe, expect, it, onTestFinished } from "vite-plus/test";
import { USAGE } from "../src/cli-args.ts";
import { json, recorded } from "./helpers/agent-run.ts";
import type { Routes } from "./helpers/agent-run.ts";
import { startNode } from "./helpers/fake-node.ts";
import { settled, xrplPaidRoute } from "./helpers/paid-api.ts";
import { indexRoute } from "./helpers/price-index.ts";
import { generateCatalogKey, signCatalog } from "./support/catalog-signer.ts";

const ROOT = fileURLToPath(new URL("..", import.meta.url));

/** Runs a program of the starter as `node <file>` would, with no configuration and no input. */
function runProgram(file: string, args: readonly string[]) {
  return spawnSync(process.execPath, [file, ...args], {
    cwd: ROOT,
    env: { PATH: process.env.PATH ?? "" },
    input: "",
    encoding: "utf8",
    timeout: 30_000,
  });
}

describe("The agent program reads every command-line argument", () => {
  it("takes the last flag too: --help wins over --list", () => {
    const { status, stdout, stderr } = runProgram("src/agent.ts", ["--list", "--help"]);

    expect(stdout).toBe(`${USAGE}\n`);
    expect(stderr).toBe("");
    expect(status).toBe(0);
  });
});

describe("Importing the set-up command", () => {
  it("Importing the set-up command: touches no process.stdin", () => {
    const configure = pathToFileURL(
      fileURLToPath(new URL("../src/configure.ts", import.meta.url)),
    ).href;
    const script = [
      'Object.defineProperty(process, "stdin", { get() { throw new Error("stdin read"); } });',
      `await import(${JSON.stringify(configure)});`,
      'console.log("imported");',
    ].join("\n");
    const { status, stdout, stderr } = spawnSync(
      process.execPath,
      ["--input-type=module", "-e", script],
      { cwd: ROOT, env: { PATH: process.env.PATH ?? "" }, encoding: "utf8", timeout: 30_000 },
    );

    expect({ status, stdout, stderr: stderr.includes("stdin read") }).toEqual({
      status: 0,
      stdout: "imported\n",
      stderr: false,
    });
  });
});

describe("Importing the agent", () => {
  it("Importing the agent: touches no process.stdin", () => {
    const agent = pathToFileURL(fileURLToPath(new URL("../src/agent.ts", import.meta.url))).href;
    const script = [
      'Object.defineProperty(process, "stdin", { get() { throw new Error("stdin read"); } });',
      `await import(${JSON.stringify(agent)});`,
      'console.log("imported");',
    ].join("\n");
    const { status, stdout, stderr } = spawnSync(
      process.execPath,
      ["--input-type=module", "-e", script],
      { cwd: ROOT, env: { PATH: process.env.PATH ?? "" }, encoding: "utf8", timeout: 30_000 },
    );

    expect(stderr).toBe("");
    expect(stdout).toBe("imported\n");
    expect(status).toBe(0);
  });
});

/** The request that a local server got, as a fetch `Request` on its own origin. */
function requestOf(origin: string, incoming: IncomingMessage): Request {
  const headers = new Headers();
  for (const [name, value] of Object.entries(incoming.headers)) {
    if (typeof value === "string") headers.set(name, value);
  }
  return new Request(`${origin}${incoming.url ?? "/"}`, {
    method: incoming.method ?? "GET",
    headers,
  });
}

async function answer(
  routes: Routes,
  origin: string,
  incoming: IncomingMessage,
  out: ServerResponse,
) {
  const request = requestOf(origin, incoming);
  const { pathname } = new URL(request.url);
  const route = routes[`${origin}${pathname}`];
  const response = route === undefined ? new Response("", { status: 404 }) : await route(request);
  out.writeHead(response.status, Object.fromEntries(response.headers));
  out.end(Buffer.from(await response.arrayBuffer()));
}

/** A local API on 127.0.0.1 that answers `routes(origin)`, closed when the test ends. */
async function startApi(routes: (origin: string) => Routes): Promise<string> {
  let table: Routes = {};
  let origin = "";
  const server = createServer((incoming, out) => void answer(table, origin, incoming, out));
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  table = routes(origin);
  onTestFinished(() => {
    server.closeAllConnections();
    server.close();
  });
  return origin;
}

describe("A second Ctrl+C during a paid step", () => {
  it("A second Ctrl+C during a paid step: the request completes, its cost is printed, and one payment is signed", async () => {
    const node = await startNode();
    const signed: string[] = [];
    let child: ReturnType<typeof spawn> | undefined;
    const paid = settled(recorded("xrpl", "fee"));
    const api = await startApi((origin) => ({
      ...indexRoute(origin),
      ...xrplPaidRoute(
        `${origin}/v1/pro/xrpl/fee`,
        async (request) => {
          signed.push(request.url);
          // Ctrl+C twice while the signed request is in flight.
          child?.kill("SIGINT");
          await delay(100);
          child?.kill("SIGINT");
          await delay(300);
          return paid(request);
        },
        "0.0727",
      ),
    }));
    // A throwaway wallet generated in memory for this test; never written, logged or funded.
    const env = {
      PATH: process.env.PATH ?? "",
      CRIPTON_API_URL: api,
      CRIPTON_TIER: "pro",
      CRIPTON_MAX_PER_CALL: "0.08",
      CRIPTON_SESSION_BUDGET: "0.50",
      CRIPTON_XRPL_PAYER_SEED: Wallet.generate().seed ?? "",
      CRIPTON_XRPL_WS_URL: node.url,
    };
    child = spawn(process.execPath, ["src/agent.ts", "xrpl fee now"], { cwd: ROOT, env });
    let output = "";
    child.stdout?.on("data", (data: Buffer) => void (output += data.toString()));
    child.stderr?.on("data", (data: Buffer) => void (output += data.toString()));
    const [code, signal] = (await once(child, "exit")) as [number | null, string | null];

    expect(signal).toBeNull();
    expect(code).toBe(0);
    expect(signed).toHaveLength(1);
    expect(output).toContain("paid 0.0727 RLUSD");
  }, 30_000);
});

/** The bundled catalog with far-future dates, signed by a key made now, which no kit pins. */
async function unpinnedCatalogBody(): Promise<string> {
  const raw = readFileSync(
    fileURLToPath(new URL("../src/catalog/questions.json", import.meta.url)),
    "utf8",
  );
  const catalog = {
    ...(JSON.parse(raw) as object),
    issued_at: "2030-01-01T00:00:00Z",
    expires_at: "2031-01-01T00:00:00Z",
  };
  return signCatalog(await generateCatalogKey(), JSON.stringify(catalog));
}

describe("The agent program reads the served catalog", () => {
  it("The agent program reads the served catalog: a catalog signed by a key that is not pinned gives the refused line on err, and the answer as without it", async () => {
    const body = await unpinnedCatalogBody();
    const catalogPaths: string[] = [];
    const api = await startApi((origin) => ({
      [`${origin}/docs/questions.json`]: (request) => {
        catalogPaths.push(new URL(request.url).pathname);
        return new Response(body, { status: 200 });
      },
      [`${origin}/v1/xrpl/fee`]: json(recorded("xrpl", "fee")),
    }));
    // A new, empty working folder: no `.env` and no cache file of the project are read.
    const folder = await realpath(await mkdtemp(join(tmpdir(), "entry-catalog-")));
    onTestFinished(() => rm(folder, { recursive: true, force: true }));
    const env = { PATH: process.env.PATH ?? "", CRIPTON_API_URL: api };
    const child = spawn(process.execPath, [join(ROOT, "src/agent.ts"), "xrpl fee now"], {
      cwd: folder,
      env,
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (data: Buffer) => void (stdout += data.toString()));
    child.stderr.on("data", (data: Buffer) => void (stderr += data.toString()));
    const [code] = (await once(child, "exit")) as [number | null, string | null];

    expect(catalogPaths).toEqual(["/docs/questions.json"]);
    expect(stderr.split("\n")).toContain(
      "The question catalog from the API was refused (unknown-key).",
    );
    expect(stdout).toContain("API requests:");
    expect(code).toBe(0);
  }, 30_000);
});

/** The catalog route of a local API that never answers; `arrived` settles when its GET is seen. */
function hangingCatalog(): {
  readonly routes: (origin: string) => Routes;
  readonly arrived: Promise<void>;
} {
  let arrive = (): void => undefined;
  const arrived = new Promise<void>((resolve) => (arrive = resolve));
  const routes = (origin: string): Routes => ({
    [`${origin}/docs/questions.json`]: () => {
      arrive();
      return new Promise<Response>(() => undefined);
    },
  });
  return { routes, arrived };
}

describe("Interrupt during the load", () => {
  it("Interrupt during the load: the agent process exits 2 within 1,000 ms of SIGINT while the catalog request is unanswered", async () => {
    const { routes, arrived } = hangingCatalog();
    const api = await startApi(routes);
    const folder = await realpath(await mkdtemp(join(tmpdir(), "entry-sigint-")));
    onTestFinished(() => rm(folder, { recursive: true, force: true }));
    const env = { PATH: process.env.PATH ?? "", CRIPTON_API_URL: api };
    const child = spawn(process.execPath, [join(ROOT, "src/agent.ts"), "xrpl fee now"], {
      cwd: folder,
      env,
    });
    onTestFinished(() => void child.kill("SIGKILL"));
    const exited = once(child, "exit") as Promise<[number | null, string | null]>;
    await arrived;
    await delay(100);
    const sentAt = Date.now();
    child.kill("SIGINT");
    const [code] = await exited;
    const elapsed = Date.now() - sentAt;

    expect(code).toBe(2);
    expect(elapsed).toBeLessThan(1000);
  }, 30_000);
});
