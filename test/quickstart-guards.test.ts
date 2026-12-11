import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { runQuickstart } from "../src/quickstart.ts";
import { recorded } from "./helpers/agent-run.ts";

// Before any import: no request of this file can leave the machine, even one sent on import.
vi.hoisted(() => {
  globalThis.fetch = async () => {
    throw new TypeError("offline");
  };
});

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const XRPL_FEE = "https://api.criptonlabs.com/v1/xrpl/fee";
const SOLANA_HEALTH = "https://api.criptonlabs.com/v1/solana/health";

const realFetch = globalThis.fetch;

function installFetch(answers: Readonly<Record<string, () => Response>>): void {
  globalThis.fetch = async (input: string | URL | Request, init?: RequestInit) => {
    const request = new Request(input, init);
    const answer = answers[request.url];
    if (answer === undefined) throw new Error(`Unexpected request to ${request.url}`);
    return answer();
  };
}

function unreachable(): Response {
  throw new TypeError("fetch failed");
}

let savedEnv: NodeJS.ProcessEnv;
beforeEach(() => {
  savedEnv = { ...process.env };
  for (const name of Object.keys(process.env)) {
    if (/^(CRIPTON|LLM|AGENT)_/.test(name)) delete process.env[name];
  }
});
afterEach(() => {
  process.env = savedEnv;
  globalThis.fetch = realFetch;
});

async function quickstart(): Promise<{ code: number; out: string[]; err: string[] }> {
  const out: string[] = [];
  const err: string[] = [];
  const code = await runQuickstart({ out: (t) => void out.push(t), err: (t) => void err.push(t) });
  return { code, out, err };
}

describe("Quickstart output", () => {
  it("prints the answers as JSON indented by two spaces", async () => {
    const fee = recorded("xrpl", "fee");
    const health = recorded("solana", "network_health");
    installFetch({
      [XRPL_FEE]: () => Response.json(fee),
      [SOLANA_HEALTH]: () => Response.json(health),
    });
    const { code, out } = await quickstart();

    expect(out).toEqual([JSON.stringify({ xrpl: fee, solana: health }, null, 2)]);
    expect(code).toBe(0);
  });

  it("prints one exact line per failed network and exits 1", async () => {
    const health = recorded("solana", "network_health");
    installFetch({ [XRPL_FEE]: unreachable, [SOLANA_HEALTH]: () => Response.json(health) });
    const { code, err } = await quickstart();

    expect(err).toEqual(["XRP Ledger: network-error: Network request failed"]);
    expect(code).toBe(1);
  });
});

const OFFLINE = "globalThis.fetch = async () => { throw new TypeError('offline'); };";

/** Runs node with every request answered by a fetch that fails, so nothing leaves the machine. */
function offlineNode(args: readonly string[]) {
  return spawnSync(
    process.execPath,
    ["--import", `data:text/javascript,${encodeURIComponent(OFFLINE)}`, ...args],
    {
      cwd: ROOT,
      env: { PATH: process.env.PATH ?? "" },
      input: "",
      encoding: "utf8",
      timeout: 60_000,
    },
  );
}

describe("The quickstart program", () => {
  it("runs when started", () => {
    const { status, stdout, stderr } = offlineNode(["src/quickstart.ts"]);

    expect(stdout).toBe("");
    expect(stderr.trim().split("\n")).toEqual([
      "XRP Ledger: network-error: Network request failed",
      "Solana: network-error: Network request failed",
    ]);
    expect(status).toBe(1);
  });

  it("runs nothing when imported", () => {
    const { status, stdout, stderr } = offlineNode([
      "--input-type=module",
      "-e",
      "await import('./src/quickstart.ts');",
    ]);

    expect(stdout).toBe("");
    expect(stderr).toBe("");
    expect(status).toBe(0);
  });
});
