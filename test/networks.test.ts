import { createHash, randomBytes } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { PAY_ASSET_MINTS } from "@criptonlabs/agent-apis-solana";
import { RLUSD_CURRENCY_HEX, RLUSD_ISSUER } from "@criptonlabs/agent-apis-xrpl";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";
import { Wallet } from "xrpl";
import { NETWORKS, adapterOfPath, adapterOfTool, sharedBudget } from "../src/networks/index.ts";
import { solana } from "../src/networks/solana.ts";
import { xrpl } from "../src/networks/xrpl.ts";
import { solanaSecretKey, solanaSignature } from "./helpers/secrets.ts";

const BITCOIN_ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const XRPL_ALPHABET = "rpshnaf39wBUDNEGHJKLM4PQRST7VWXYZ2bcdeCg65jkm8oFqi1tuvAxyz";

const realFetch = globalThis.fetch;
let savedEnv: NodeJS.ProcessEnv;

beforeEach(() => {
  savedEnv = { ...process.env };
});

afterEach(() => {
  process.env = savedEnv;
  globalThis.fetch = realFetch;
});

/** Encodes bytes in base58 over the given alphabet; each leading zero byte is the first character. */
function base58(bytes: Uint8Array, alphabet: string): string {
  const digits: number[] = [];
  for (const byte of bytes) {
    let carry = byte;
    for (let i = 0; i < digits.length; i++) {
      carry += (digits[i] ?? 0) * 256;
      digits[i] = carry % 58;
      carry = Math.floor(carry / 58);
    }
    while (carry > 0) {
      digits.push(carry % 58);
      carry = Math.floor(carry / 58);
    }
  }
  const zeros = bytes.findIndex((byte) => byte !== 0);
  const lead = zeros === -1 ? bytes.length : zeros;
  const text = digits.toReversed().map((digit) => alphabet.charAt(digit));
  return alphabet.charAt(0).repeat(lead) + text.join("");
}

const solanaText = (length: number): string => base58(randomBytes(length), BITCOIN_ALPHABET);

/** A throwaway XRPL classic address generated in memory. */
const xrplAddress = (): string => Wallet.generate().classicAddress;

/** A text of the XRPL alphabet in the shape of an address whose checksum is wrong. */
function failedChecksum(address: string): string {
  const last = address.charAt(address.length - 1);
  const other = last === "r" ? "p" : "r";
  return address.slice(0, -1) + other;
}

/** An XRPL classic address built from raw parts, to give it a payload of any length. */
function xrplFromPayload(payload: Uint8Array): string {
  const body = Buffer.concat([Buffer.from([0]), payload]);
  const hash = createHash("sha256").update(createHash("sha256").update(body).digest()).digest();
  return base58(Buffer.concat([body, hash.subarray(0, 4)]), XRPL_ALPHABET);
}

const hex = (length: number): string => randomBytes(length / 2).toString("hex");

describe("Network adapters", () => {
  it("describe the XRP Ledger and Solana, in that order", () => {
    expect(NETWORKS).toEqual([xrpl, solana]);
    expect(NETWORKS.map((adapter) => adapter.id)).toEqual(["xrpl", "solana"]);
    expect([xrpl.name, xrpl.routePrefix, xrpl.currencies]).toEqual([
      "XRP Ledger",
      "/v1/xrpl/",
      ["RLUSD"],
    ]);
    expect([solana.name, solana.routePrefix, solana.currencies]).toEqual([
      "Solana",
      "/v1/solana/",
      ["USDC", "EURC"],
    ]);
  });

  it("check the input formats of their network", () => {
    expect(Object.keys(xrpl.formats).toSorted()).toEqual([
      "hex48",
      "hex64",
      "xrpl-address",
      "xrpl-asset",
    ]);
    expect(Object.keys(solana.formats).toSorted()).toEqual([
      "base58-signature",
      "solana-address",
      "solana-mint",
    ]);
  });
});

describe("Asset names", () => {
  it("map RLUSD to the XRPL kit's mainnet CODE.issuer id", () => {
    expect(xrpl.assets).toEqual({ RLUSD: `${RLUSD_CURRENCY_HEX}.${RLUSD_ISSUER.mainnet}` });
  });

  it("map USDC and EURC to the Solana kit's mainnet mints", () => {
    expect(solana.assets).toEqual({
      USDC: PAY_ASSET_MINTS.USDC.mainnet,
      EURC: PAY_ASSET_MINTS.EURC.mainnet,
    });
  });

  it("give ids that pass their network's asset checks", () => {
    for (const id of Object.values(xrpl.assets)) {
      expect(xrpl.formats["xrpl-asset"]?.(id)).toBe(true);
    }
    for (const id of Object.values(solana.assets)) {
      expect(solana.formats["solana-mint"]?.(id)).toBe(true);
    }
  });
});

describe("XRPL asset rule", () => {
  const check = (text: string): boolean | undefined => xrpl.formats["xrpl-asset"]?.(text);

  it("accepts XRP and CODE.issuer with a 3-character or a 40-hex code", () => {
    const issuer = xrplAddress();
    const good = ["XRP", `USD.${issuer}`, `EUR.${issuer}`, `${RLUSD_CURRENCY_HEX}.${issuer}`];

    expect(good.map(check)).toEqual(good.map(() => true));
  });

  it("refuses XRP with an issuer, a code of another length and an issuer that is no address", () => {
    const issuer = xrplAddress();
    const bad = [
      `XRP.${issuer}`,
      `US.${issuer}`,
      `USDT.${issuer}`,
      `${RLUSD_CURRENCY_HEX.slice(1)}.${issuer}`,
      `${RLUSD_CURRENCY_HEX}0.${issuer}`,
      `USD.${failedChecksum(issuer)}`,
      `USD.${solanaText(32)}`,
      `USD.${issuer}.${issuer}`,
      `USD ${issuer}`,
      `.${issuer}`,
      "USD.",
      "USD",
      issuer,
      " XRP",
      "XRP ",
      "",
    ];

    expect(bad.map(check)).toEqual(bad.map(() => false));
  });
});

describe("XRPL asset rule of the kit", () => {
  const check = (text: string): boolean | undefined => xrpl.formats["xrpl-asset"]?.(text);

  it("accepts the kit's 3-character codes, in any letter case, and any 40-hex code", () => {
    const issuer = xrplAddress();
    const good = [
      `usd.${issuer}`,
      `a1?.${issuer}`,
      `$#|.${issuer}`,
      `{}[.${issuer}`,
      `%2F.${issuer}`,
      `${RLUSD_CURRENCY_HEX.toLowerCase()}.${issuer}`,
    ];

    expect(good.map(check)).toEqual(good.map(() => true));
  });

  it("refuses a code outside the kit's characters and the 40-hex form of XRP", () => {
    const issuer = xrplAddress();
    const xrpHex = "0000000000000000000000005852500000000000";
    const bad = [
      `\u20ac\u20ac\u20ac.${issuer}`,
      `\u00e91?.${issuer}`,
      `U-D.${issuer}`,
      `U_D.${issuer}`,
      `U/D.${issuer}`,
      `U,D.${issuer}`,
      `\u001b[A.${issuer}`,
      `XRP.${issuer}`,
      `${xrpHex}.${issuer}`,
      `${xrpHex.toLowerCase()}.${issuer}`,
    ];

    expect(bad.map(check)).toEqual(bad.map(() => false));
  });
});

describe("Solana secret key", () => {
  const isSecretKey = (text: string): boolean | undefined => solana.isSecretKey?.(text);

  it("is told from a signature: its last 32 bytes are the public key of its first 32", () => {
    const key = solanaSecretKey();

    expect(isSecretKey(key.base58)).toBe(true);
    expect(solana.formats["base58-signature"]?.(key.base58)).toBe(false);
  });

  it("is not a real 64-byte signature, random 64 bytes or a 32-byte address", () => {
    const signature = solanaSignature();
    const others = [signature, solanaText(64), solanaText(32), xrplAddress(), ""];

    expect(others.map(isSecretKey)).toEqual(others.map(() => false));
    expect(solana.formats["base58-signature"]?.(signature)).toBe(true);
  });
});

describe("Solana mint rule", () => {
  const check = (text: string): boolean | undefined => solana.formats["solana-mint"]?.(text);

  it("accepts a base58 text of 32 bytes", () => {
    const good = [solanaText(32), PAY_ASSET_MINTS.USDC.mainnet, PAY_ASSET_MINTS.EURC.mainnet];

    expect(good.map(check)).toEqual(good.map(() => true));
  });

  it("refuses a text of another length, an XRPL address and padding", () => {
    const mint = solanaText(32);
    const bad = [
      solanaText(31),
      solanaText(33),
      solanaText(64),
      xrplAddress(),
      ` ${mint}`,
      `${mint} `,
      "",
    ];

    expect(bad.map(check)).toEqual(bad.map(() => false));
  });
});

describe("Currency names", () => {
  it.each([
    { adapter: xrpl, asset: "524C555344000000000000000000000000000000", name: "RLUSD" },
    { adapter: solana, asset: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", name: "USDC" },
    { adapter: solana, asset: "4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU", name: "USDC" },
    { adapter: solana, asset: "HzwqbKZw8HxMN6bF2yFZNrht3c2iXXzpKcFu7uBEDKtr", name: "EURC" },
  ])("name $name from its asset on $adapter.name", ({ adapter, asset, name }) => {
    expect(adapter.assetName(asset)).toBe(name);
  });

  it("name the same asset as nothing on the other network", () => {
    expect(xrpl.assetName("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v")).toBe(
      "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
    );
    expect(solana.assetName("524C555344000000000000000000000000000000")).toBe(
      "524C555344000000000000000000000000000000",
    );
  });

  it.each([
    { adapter: xrpl, assets: ["524C555344000000000000000000000000000000"] },
    {
      adapter: solana,
      assets: [
        "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
        "4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU",
        "HzwqbKZw8HxMN6bF2yFZNrht3c2iXXzpKcFu7uBEDKtr",
      ],
    },
  ])("leave any other asset of $adapter.name as it is", ({ adapter, assets }) => {
    const others = [
      "TESTASSET",
      "",
      ...adapter.currencies,
      ...assets.flatMap((asset) => [asset.toLowerCase(), ` ${asset}`, `${asset} `, asset.slice(1)]),
      "OTHER\u001bASSET",
      // Names that every object has.
      "constructor",
      "__proto__",
      "toString",
      "hasOwnProperty",
    ];

    expect(others.map((asset) => adapter.assetName(asset))).toEqual(others);
  });
});

describe("XRPL address rules", () => {
  it("accept a classic address", () => {
    const address = xrplAddress();

    expect(xrpl.isAddress(address)).toBe(true);
    expect(xrpl.formats["xrpl-address"]?.(address)).toBe(true);
  });

  it("refuse an address whose checksum fails", () => {
    const address = failedChecksum(xrplAddress());

    expect(xrpl.isAddress(address)).toBe(false);
    expect(xrpl.formats["xrpl-address"]?.(address)).toBe(false);
  });

  it.each(["0", "O", "I", "l"])("refuse a character outside the alphabet: %s", (character) => {
    const address = xrplAddress();
    const changed = address.slice(0, 10) + character + address.slice(11);

    expect(xrpl.isAddress(changed)).toBe(false);
  });

  it("refuse a text that is too short, empty or padded", () => {
    const address = xrplAddress();

    expect(xrpl.isAddress(address.slice(0, 20))).toBe(false);
    expect(xrpl.isAddress("")).toBe(false);
    expect(xrpl.isAddress(` ${address}`)).toBe(false);
    expect(xrpl.isAddress(`${address} `)).toBe(false);
  });

  it("refuse a payload that is not 20 bytes, even with a right checksum", () => {
    expect(xrpl.isAddress(xrplFromPayload(randomBytes(20)))).toBe(true);
    expect(xrpl.isAddress(xrplFromPayload(randomBytes(19)))).toBe(false);
    expect(xrpl.isAddress(xrplFromPayload(randomBytes(21)))).toBe(false);
  });

  it("refuse a Solana address", () => {
    expect(xrpl.isAddress(solanaText(32))).toBe(false);
  });
});

describe("Solana address and signature rules", () => {
  it("accept an address of 32 bytes", () => {
    const address = solanaText(32);

    expect(solana.isAddress(address)).toBe(true);
    expect(solana.formats["solana-address"]?.(address)).toBe(true);
  });

  it.each([31, 33])("refuse an address of %i bytes", (length) => {
    const address = solanaText(length);

    expect(solana.isAddress(address)).toBe(false);
    expect(solana.formats["solana-address"]?.(address)).toBe(false);
  });

  it("refuse an empty text and a text outside the alphabet", () => {
    const address = solanaText(32);

    expect(solana.isAddress("")).toBe(false);
    expect(solana.isAddress(`0${address.slice(1)}`)).toBe(false);
    expect(solana.isAddress(`${address.slice(1)}l`)).toBe(false);
    expect(solana.isAddress(` ${address}`)).toBe(false);
  });

  it("accept a signature of 64 bytes", () => {
    expect(solana.formats["base58-signature"]?.(solanaText(64))).toBe(true);
  });

  it.each([63, 65, 32])("refuse a signature of %i bytes", (length) => {
    expect(solana.formats["base58-signature"]?.(solanaText(length))).toBe(false);
  });

  it("refuse an XRPL address", () => {
    expect(solana.isAddress(xrplAddress())).toBe(false);
  });
});

describe("Base58 edge cases", () => {
  const ones = (count: number): string => "1".repeat(count);
  const withLeadingZeros = (zeros: number, total: number): string => {
    const tail = randomBytes(total - zeros);
    tail[0] = (tail[0] ?? 1) | 1;
    return base58(Buffer.concat([Buffer.alloc(zeros), tail]), BITCOIN_ALPHABET);
  };

  it("count each leading one as a zero byte in a Solana address", () => {
    expect(solana.isAddress(ones(32))).toBe(true);
    expect(solana.isAddress(ones(31))).toBe(false);
    expect(solana.isAddress(ones(33))).toBe(false);
    const two = withLeadingZeros(2, 32);
    expect(two.startsWith("11")).toBe(true);
    expect(solana.isAddress(two)).toBe(true);
    expect(solana.isAddress(withLeadingZeros(3, 33))).toBe(false);
  });

  it.each(["rrrrrrrrrrrrrrrrrrrrrhoLvTp", "rrrrrrrrrrrrrrrrrrrrBZbvji"])(
    "accept the XRPL address %s",
    (address) => {
      expect(xrpl.isAddress(address)).toBe(true);
    },
  );

  it("refuse a very long base58 text without delay", () => {
    const xrplText = "r".repeat(100_000);
    const solanaLong = "2".repeat(100_000);
    const checks = [
      () => xrpl.isAddress(xrplText),
      () => solana.isAddress(solanaLong),
      () => solana.formats["base58-signature"]?.(solanaLong),
    ];
    for (const check of checks) {
      const started = performance.now();
      expect(check()).toBe(false);
      // One second: a slow or busy runner passes, a quadratic pass does not.
      expect(performance.now() - started).toBeLessThan(1_000);
    }
  });
});

describe("Hexadecimal formats", () => {
  const hex64 = xrpl.formats["hex64"];
  const hex48 = xrpl.formats["hex48"];

  it("accept 64 hex characters, in lower and upper case", () => {
    const text = hex(64);

    expect(hex64?.(text)).toBe(true);
    expect(hex64?.(text.toUpperCase())).toBe(true);
    expect(hex48?.(text)).toBe(false);
  });

  it("accept 48 hex characters, in lower and upper case", () => {
    const text = hex(48);

    expect(hex48?.(text)).toBe(true);
    expect(hex48?.(text.toUpperCase())).toBe(true);
    expect(hex64?.(text)).toBe(false);
  });

  it.each([
    { name: "63", text: hex(64).slice(1), check: hex64 },
    { name: "65", text: `${hex(64)}a`, check: hex64 },
    { name: "47", text: hex(48).slice(1), check: hex48 },
    { name: "49", text: `${hex(48)}a`, check: hex48 },
  ])("refuse a text of $name characters", ({ text, check }) => {
    expect(check?.(text)).toBe(false);
  });

  it("refuse a non-hex character, a prefix and padding", () => {
    for (const [check, length] of [
      [hex64, 64],
      [hex48, 48],
    ] as const) {
      const text = hex(length);

      expect(check?.(`g${text.slice(1)}`)).toBe(false);
      expect(check?.(`0x${text.slice(2)}`)).toBe(false);
      expect(check?.(` ${text.slice(1)}`)).toBe(false);
      expect(check?.(`${text}\n`)).toBe(false);
      expect(check?.("")).toBe(false);
    }
  });
});

describe("Address format decides the network", () => {
  it("tells an XRPL address, a Solana address and a text of neither", () => {
    const fromXrpl = xrplAddress();
    const fromSolana = solanaText(32);
    const neither = failedChecksum(xrplAddress());

    expect([xrpl.isAddress(fromXrpl), solana.isAddress(fromXrpl)]).toEqual([true, false]);
    expect([xrpl.isAddress(fromSolana), solana.isAddress(fromSolana)]).toEqual([false, true]);
    expect([xrpl.isAddress(neither), solana.isAddress(neither)]).toEqual([false, false]);
  });
});

/** The module specifiers of the static and dynamic imports and re-exports of a source text. */
function specifiers(source: string): string[] {
  const patterns = [
    /(?:^|\n)\s*(?:import|export)\b[^;'"]*?\bfrom\s*["']([^"']+)["']/g,
    /(?:^|\n)\s*import\s*["']([^"']+)["']/g,
    /\bimport\s*\(\s*["']([^"']+)["']\s*\)/g,
  ];
  return patterns.flatMap((pattern) =>
    [...source.matchAll(pattern)].map((match) => match[1] ?? ""),
  );
}

const KIT_SCOPE = "@criptonlabs/";
const ALLOWED_KIT_ENTRIES = [
  "@criptonlabs/agent-apis-xrpl",
  "@criptonlabs/agent-apis-xrpl/ai-sdk",
  "@criptonlabs/agent-apis-solana",
  "@criptonlabs/agent-apis-solana/ai-sdk",
  "@criptonlabs/agent-apis-core",
  "@criptonlabs/agent-apis-core/catalog",
];

/** Every kit specifier of every source file, with the file that has it. */
function kitImports(): { file: string; specifier: string }[] {
  const root = new URL("../src/", import.meta.url);
  const files = readdirSync(root, { recursive: true, encoding: "utf8" }).filter((name) =>
    name.endsWith(".ts"),
  );
  return files.flatMap((file) =>
    specifiers(readFileSync(new URL(file, root), "utf8"))
      .filter((specifier) => specifier.startsWith(KIT_SCOPE))
      .map((specifier) => ({ file: file.replaceAll("\\", "/"), specifier })),
  );
}

describe("Only the adapters import a kit", () => {
  it("keeps every kit import under src/networks/", () => {
    const outside = kitImports().filter(({ file }) => !file.startsWith("networks/"));

    expect(outside).toEqual([]);
  });

  it("imports only the main and ai-sdk entries of the two kits", () => {
    const inside = kitImports().filter(({ file }) => file.startsWith("networks/"));
    const others = inside.filter(({ specifier }) => !ALLOWED_KIT_ENTRIES.includes(specifier));

    expect(inside.length).toBeGreaterThan(0);
    expect(others).toEqual([]);
  });

  it("reads import forms of every kind", () => {
    const source = [
      'import { a } from "@criptonlabs/agent-apis-xrpl";',
      'import type { B } from "@criptonlabs/agent-apis-solana/ai-sdk";',
      "export {",
      "  c,",
      '} from "@criptonlabs/agent-apis-core";',
      'import "@criptonlabs/side-effect";',
      'const d = await import("@criptonlabs/dynamic");',
    ].join("\n");

    expect(specifiers(source).toSorted()).toEqual([
      "@criptonlabs/agent-apis-core",
      "@criptonlabs/agent-apis-solana/ai-sdk",
      "@criptonlabs/agent-apis-xrpl",
      "@criptonlabs/dynamic",
      "@criptonlabs/side-effect",
    ]);
  });
});

describe("adapterOfPath", () => {
  it.each([
    { path: "/v1/xrpl/fee", adapter: xrpl },
    { path: "/v1/pro/xrpl/account/rXXX/summary", adapter: xrpl },
    { path: "/v1/solana/health", adapter: solana },
    { path: "/v1/pro/solana/transfer-readiness", adapter: solana },
  ])("finds the network of $path", ({ path, adapter }) => {
    expect(adapterOfPath(path)).toBe(adapter);
  });

  it.each([
    "/v1/pro/credits/summary",
    "/v1/pro/credits/token",
    "/v1/xrplx/fee",
    "/v1/solanax/health",
    "/v1/xrpl",
    "/xrpl/fee",
    "v1/xrpl/fee",
    "/v2/xrpl/fee",
    "/v1/pro/xrplx/fee",
    "",
  ])("finds no network for %j", (path) => {
    expect(adapterOfPath(path)).toBeUndefined();
  });
});

describe("adapterOfTool", () => {
  it.each([
    { tool: "xrpl_fee", adapter: xrpl },
    { tool: "xrpl_prepare_payment", adapter: xrpl },
    { tool: "solana_token", adapter: solana },
    { tool: "solana_prepare_transfer", adapter: solana },
  ])("finds the network of $tool", ({ tool, adapter }) => {
    expect(adapterOfTool(tool)).toBe(adapter);
  });

  it.each(["credits_status", "unknown", "xrplfee", "xrpl", "solana", "Xrpl_fee", "", "_xrpl_fee"])(
    "finds no network for %j",
    (tool) => {
      expect(adapterOfTool(tool)).toBeUndefined();
    },
  );
});

describe("Adapter tools", () => {
  it.each([
    { adapter: xrpl, tool: "xrpl_fee" },
    { adapter: solana, tool: "solana_token" },
  ])("give the kit map of $adapter.name without sending a request", ({ adapter, tool }) => {
    for (const name of Object.keys(process.env)) {
      if (name.startsWith("CRIPTON_")) delete process.env[name];
    }
    const requests: string[] = [];
    globalThis.fetch = async (input: string | URL | Request): Promise<Response> => {
      requests.push(input instanceof Request ? input.url : String(input));
      throw new Error("No request is expected");
    };

    const tools = adapter.tools({ onApiCall: () => undefined });
    const names = Object.keys(tools);

    expect(names).toContain(tool);
    expect(names.every((name) => name.startsWith(`${adapter.id}_`))).toBe(true);
    expect(requests).toEqual([]);
  });
});

describe("Joint session budget", () => {
  const INVALID_BUDGET =
    "CRIPTON_SESSION_BUDGET must be a positive decimal amount (for example 0.50).";

  it.each([
    { name: "unset", value: undefined },
    { name: "empty", value: "" },
  ])("gives no budget when CRIPTON_SESSION_BUDGET is $name", ({ value }) => {
    const result = sharedBudget(value);

    expect(result).toEqual({ ok: true });
    expect(result.ok && result.budget).toBeFalsy();
  });

  it("gives one budget whose limit is a decimal value", () => {
    const result = sharedBudget("0.50");

    expect(result.ok).toBe(true);
    expect(result.ok ? result.budget?.limit : undefined).toBe("0.50");
    expect(result.ok ? result.budget?.spent() : undefined).toBe("0");
  });

  it("gives a new budget on each call", () => {
    const first = sharedBudget("0.50");
    const second = sharedBudget("0.50");

    expect(first.ok && second.ok && first.budget !== second.budget).toBe(true);
  });

  it.each(["abc", "-1", "0", "1e3", " 0.5", "0,5"])(
    "refuses %j with one line that names CRIPTON_SESSION_BUDGET",
    (value) => {
      expect(sharedBudget(value)).toEqual({ ok: false, message: INVALID_BUDGET });
    },
  );
});
