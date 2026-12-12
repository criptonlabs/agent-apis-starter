import { spawnSync } from "node:child_process";
import { randomBytes, randomInt } from "node:crypto";
import { readFileSync, readdirSync, existsSync, realpathSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { parseEnv, stripVTControlCharacters } from "node:util";
import { describe, expect, it } from "vite-plus/test";
import { ECDSA, Wallet } from "xrpl";
import { parse, parseAllDocuments } from "yaml";
import { terminalSvg } from "../scripts/terminal-svg.ts";
import { DISCLAIMER } from "../src/agent-tools.ts";
import { USAGE } from "../src/cli-args.ts";
import { bundledCatalog } from "../src/catalog/load.ts";
import { SOLANA_TYPES } from "../src/catalog/solana.ts";
import { XRPL_TYPES } from "../src/catalog/xrpl.ts";
import { COMMAND_NAMES } from "../src/dialogue/lines.ts";
import { disclaimerLines, widthOf } from "../src/ui/render.ts";
import { printJsonTurn } from "../src/ui/json.ts";

const root = new URL("../", import.meta.url);
const readText = (name: string): string => readFileSync(new URL(name, root), "utf8");

const KIT_PREFIX = "@criptonlabs/agent-apis-";
const FORBIDDEN_PREFIXES = ["workspace:", "file:", "link:", "git", "github:"];
const CARET_SEMVER = /^\^\d+\.\d+\.\d+$/;

// The Orbi artwork that NOTICE excludes from the license grant.
const ORBI_ARTWORK = [
  "src/ui/orbi.ts",
  ".github/assets/orbi.svg",
  ".github/assets/banner.svg",
  ".github/assets/terminal.svg",
];

const KITS = ["xrpl", "solana"] as const;
const kitPackage = (kit: string): string => `${KIT_PREFIX}${kit}`;

type Manifest = {
  license?: string;
  dependencies?: Record<string, string>;
};

const readManifest = (): Manifest => JSON.parse(readText("package.json")) as Manifest;

// The kit dependencies of a manifest as [name, specifier], one per kit and in KITS order.
const kitEntries = (manifest: Manifest): [string, string][] =>
  KITS.map((kit) => [kitPackage(kit), manifest.dependencies?.[kitPackage(kit)] ?? ""]);

const kitReadmeText = (kit: string): string =>
  readText(`node_modules/${kitPackage(kit)}/README.md`);

type LockImporter = { dependencies?: Record<string, { specifier: string; version: string }> };
type Lockfile = {
  importers?: Record<string, LockImporter>;
  packages?: Record<string, { resolution?: Record<string, unknown> }>;
};

// The lockfile has the package manager's own document first and the project's last.
const readLockfile = (): Lockfile =>
  parseAllDocuments(readText("pnpm-lock.yaml")).at(-1)?.toJS() as Lockfile;

// The version a lockfile records for a root dependency, without the peer suffix.
const lockedVersion = (lock: Lockfile, name: string): string | undefined =>
  lock.importers?.["."]?.dependencies?.[name]?.version.replace(/\(.*$/, "");

type Triple = [number, number, number];

const numbers = (version: string): Triple => version.split(".").map(Number) as Triple;

// Order of two [major, minor, patch] triples: negative, zero or positive.
const compare = (left: Triple, right: Triple): number => {
  const index = left.findIndex((part, position) => part !== right[position]);
  return index === -1 ? 0 : (left[index] as number) - (right[index] as number);
};

// True when `version` satisfies `^major.minor.patch` (the caret rule for 0.x pins the minor).
const satisfiesCaret = (range: string, version: string): boolean => {
  const base = numbers(range.slice(1));
  const upper: Triple = base[0] === 0 ? [0, base[1] + 1, 0] : [base[0] + 1, 0, 0];
  const actual = numbers(version);
  return compare(actual, base) >= 0 && compare(actual, upper) < 0;
};

type McpServer = { command: string; args: string[]; env?: Record<string, string> };
type McpConfig = { mcpServers: Record<string, McpServer> };

const JSON_FENCE = /```json\n([\s\S]*?)\n```/g;

// Every fenced json block of a Markdown text, parsed.
const jsonBlocks = (markdown: string): unknown[] =>
  Array.from(markdown.matchAll(JSON_FENCE), (match) => JSON.parse(match[1] as string) as unknown);

const hasMcpServers = (block: unknown): block is McpConfig =>
  typeof block === "object" && block !== null && "mcpServers" in block;

// The one json block with `mcpServers` of a Markdown text.
const mcpConfigOf = (markdown: string): McpConfig => {
  const found = jsonBlocks(markdown).filter(hasMcpServers);
  expect(found).toHaveLength(1);
  return found[0] as McpConfig;
};

const TRADEMARKS_URL = "https://github.com/criptonlabs/agent-apis-sdk/blob/main/TRADEMARKS.md";

// The name of a license other than Apache-2.0, as a word; built in parts so this file does not hold it.
const OTHER_LICENSE = new RegExp(["\\bM", "IT\\b"].join(""), "u");

// Folders that are not part of the template, and files that are not text or are generated.
const UNSHIPPED_FOLDERS: ReadonlySet<string> = new Set([
  "node_modules",
  ".git",
  "coverage",
  "dist",
  ".vite",
]);
const isUnshippedFile = (name: string): boolean =>
  (name.startsWith(".env") && name !== ".env.example") ||
  name === "pnpm-lock.yaml" ||
  name.endsWith(".png") ||
  name.endsWith(".tsbuildinfo");

// The files under `folder` that the template ships, skipping the folders it does not.
const shippedIn = (folder: string): string[] =>
  readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const path = join(folder, entry.name);
    if (entry.isDirectory()) return UNSHIPPED_FOLDERS.has(entry.name) ? [] : shippedIn(path);
    return entry.isFile() && !isUnshippedFile(entry.name) ? [path] : [];
  });

// Every file the template ships, relative to the root; a `.env` file other than the example is never opened.
const shippedFiles = (): string[] => {
  const base = fileURLToPath(root);
  return shippedIn(base).map((path) => relative(base, path).split(sep).join("/"));
};

// The text of a `## <heading>` section, up to the next level-2 heading.
const sectionText = (markdown: string, heading: string): string => {
  const section = markdown.split(/^## /m).find((part) => part.startsWith(`${heading}\n`));
  expect(section).toBeDefined();
  return section as string;
};

const failureOf = ([name, specifier]: [string, string]): string[] => {
  if (specifier === "") return [`${name} is missing from the dependencies`];
  const bad = FORBIDDEN_PREFIXES.find((prefix) => specifier.startsWith(prefix));
  return bad === undefined ? [] : [`${name} uses the non-registry specifier "${specifier}"`];
};

// Returns the failures of the kit dependency specifiers, each naming the kit dependency.
const verifyKitSpecifier = (manifest: Manifest): string[] =>
  kitEntries(manifest).flatMap(failureOf);

// The manifest as committed, with one kit dependency set to `specifier`.
const withKitSpecifier = (name: string, specifier: string): Manifest => {
  const current = readManifest();
  return { dependencies: { ...current.dependencies, [name]: specifier } };
};

// True when the .npmrc, if there is one, sets no registry other than the default.
const usesDefaultRegistry = (): boolean => {
  if (!existsSync(new URL(".npmrc", root))) return true;
  const registries = readText(".npmrc")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => /registry\s*=/.test(line));
  return registries.every((line) => /=\s*https:\/\/registry\.npmjs\.org\/?$/.test(line));
};

const NON_REGISTRY_SPECIFIERS = [
  "workspace:*",
  "file:../kit",
  "link:../kit",
  "git+https://github.com/example/kit.git",
  "github:example/kit",
];

type Overrides = { overrides?: Record<string, string> };

// Every dependency override of the manifest and of the workspace file, as [name, specifier].
const overridesOf = (): [string, string][] => {
  const manifest = JSON.parse(readText("package.json")) as Overrides & { pnpm?: Overrides };
  const workspace = parse(readText("pnpm-workspace.yaml")) as Overrides;
  return [manifest.overrides, manifest.pnpm?.overrides, workspace.overrides].flatMap((found) =>
    Object.entries(found ?? {}),
  );
};

const REGISTRY_VERSION = /^\d+\.\d+\.\d+(?:\(|$)/;

// Each kit whose lockfile entry differs from the manifest's specifier or is not a registry version.
const lockFailures = (): string[] => {
  const lock = readLockfile();
  return kitEntries(readManifest()).flatMap(([name, specifier]) => {
    const locked = lock.importers?.["."]?.dependencies?.[name];
    const same = locked?.specifier === specifier;
    return same && REGISTRY_VERSION.test(locked.version) ? [] : [`${name} is not locked as given`];
  });
};

// Each override that sends a dependency to a non-registry specifier.
const overrideFailures = (): string[] =>
  overridesOf()
    .filter(([, specifier]) => FORBIDDEN_PREFIXES.some((prefix) => specifier.startsWith(prefix)))
    .map(([name, specifier]) => `${name} is overridden with "${specifier}"`);

// The payer variable that each kit's purchase command reads.
const PAYER_VARIABLES: Readonly<Record<(typeof KITS)[number], string>> = {
  xrpl: "CRIPTON_XRPL_PAYER_SEED",
  solana: "CRIPTON_SOLANA_PAYER_KEY",
};

describe("starter repository", () => {
  it("Fresh install resolves the published kit", () => {
    const manifest = readManifest();
    const lock = readLockfile();

    expect(usesDefaultRegistry()).toBe(true);
    for (const [name, specifier] of kitEntries(manifest)) {
      const installed = (
        JSON.parse(readText(`node_modules/${name}/package.json`)) as { version: string }
      ).version;
      const locked = lockedVersion(lock, name);
      const resolution = lock.packages?.[`${name}@${locked}`]?.resolution ?? {};

      expect({ name, satisfies: satisfiesCaret(specifier, installed) }).toEqual({
        name,
        satisfies: true,
      });
      expect({ name, installed }).toEqual({ name, installed: locked });
      expect(Object.keys(resolution)).toContain("integrity");
      for (const key of ["tarball", "directory", "type", "repo", "commit"]) {
        expect(Object.keys(resolution)).not.toContain(key);
      }
    }
  });

  it("Non-registry specifier fails verification", () => {
    for (const [name] of kitEntries(readManifest())) {
      for (const specifier of NON_REGISTRY_SPECIFIERS) {
        const failures = verifyKitSpecifier(withKitSpecifier(name, specifier));
        expect(failures).toHaveLength(1);
        expect(failures[0]).toContain(name);
      }
    }
    // The repository itself: the manifest, the lockfile and the overrides.
    expect(verifyKitSpecifier(readManifest())).toEqual([]);
    expect(lockFailures()).toEqual([]);
    expect(overrideFailures()).toEqual([]);
  });

  it("Kit specifier is a caret range with a committed lockfile", () => {
    for (const [name, specifier] of kitEntries(readManifest())) {
      expect({ name, specifier }).toEqual({ name, specifier: expect.stringMatching(CARET_SEMVER) });
    }
    expect(existsSync(new URL("pnpm-lock.yaml", root))).toBe(true);
    const ignoreLines = readText(".gitignore")
      .split("\n")
      .map((line) => line.trim().replace(/^\//, ""))
      .filter((line) => line !== "" && !line.startsWith("#"));
    expect(ignoreLines).not.toContain("pnpm-lock.yaml");
    expect(ignoreLines).not.toContain("*.yaml");
    expect(ignoreLines).not.toContain("*-lock.yaml");
  });

  it("Supply-chain policy is explicit", () => {
    const policy = parse(readText("pnpm-workspace.yaml")) as Record<string, unknown>;
    expect(policy["minimumReleaseAge"]).toBe(1440);
    expect(policy["minimumReleaseAgeExclude"]).toEqual(["@criptonlabs/*"]);
    expect(policy["blockExoticSubdeps"]).toBe(true);
    expect(policy["strictDepBuilds"]).toBe(true);
    expect(policy["allowBuilds"]).toEqual({});
    expect(policy["permissions"]).toEqual({ ai: { skills: false } });
  });

  it("License file and metadata are Apache-2.0 with a NOTICE", () => {
    // The SDK's own LICENSE, as each installed kit carries it.
    const license = readFileSync(new URL("LICENSE", root));
    for (const kit of KITS) {
      const kitLicense = readFileSync(new URL(`node_modules/${kitPackage(kit)}/LICENSE`, root));
      expect(license.equals(kitLicense)).toBe(true);
    }
    expect(readManifest().license).toBe("Apache-2.0");
    expect(existsSync(new URL("NOTICE", root))).toBe(true);

    const notice = readText("NOTICE");
    const prose = notice.replace(/\s+/g, " ");
    expect(notice.split("\n")[0]).toMatch(/starter/i);
    expect(notice.split("\n")).toContain("Copyright 2026 Criptonlabs");
    expect(prose).toMatch(/licensed under the Apache License,? (?:Version )?2\.0/);
    expect(prose).toContain("The following are not licensed under the Apache License:");
    expect(prose).toContain('the names "Criptonlabs", "Criptonlabs Agent APIs" and "Orbi"');
    expect(prose).toContain("the Criptonlabs logos and the Orbi character");
    expect(prose).toContain("All rights reserved.");
    expect(notice).toContain(TRADEMARKS_URL);
    expect(prose).toContain('"Orbi"');
    for (const artwork of ORBI_ARTWORK) expect(notice).toContain(artwork);
  });

  it("No shipped file names another license", () => {
    expect(shippedFiles()).toContain("NOTICE");
    expect(shippedFiles().filter((file) => OTHER_LICENSE.test(readText(file)))).toEqual([]);
  });
});

describe("set-up command", () => {
  it("The configure script runs the command with no .env flag", () => {
    const manifest = JSON.parse(readText("package.json")) as { scripts?: Record<string, string> };

    expect(manifest.scripts?.["configure"]).toBe("node src/configure.ts");
  });

  it("The quickstart script runs the command with no .env flag", () => {
    const manifest = JSON.parse(readText("package.json")) as { scripts?: Record<string, string> };

    expect(manifest.scripts?.["quickstart"]).toBe("node src/quickstart.ts");
  });
});

// The variables that turn on a payment or a credit spend.
const PAYMENT_VARIABLES = [
  "CRIPTON_TIER",
  "CRIPTON_XRPL_PAYER_SEED",
  "CRIPTON_SOLANA_PAYER_KEY",
  "CRIPTON_MAX_PER_CALL",
  "CRIPTON_SESSION_BUDGET",
  "CRIPTON_CREDITS_TOKEN",
] as const;

const expectAll = (section: string, phrases: readonly string[]): void => {
  for (const phrase of phrases) expect(section).toContain(phrase);
};

describe("example environment", () => {
  const exampleLines = (): string[] => readText(".env.example").split("\n");
  const activeEntries = (): Record<string, string | undefined> =>
    parseEnv(readText(".env.example"));
  const commentedLines = (): string[] =>
    exampleLines()
      .filter((line) => line.startsWith("#"))
      .map((line) => line.replace(/^#\s?/, "").trim());

  it("Example environment enables no payment", () => {
    const active = activeEntries();
    const payment = Object.entries(active).filter(([name]) => name.startsWith("CRIPTON_"));

    expect(payment).toEqual([]);
    for (const name of PAYMENT_VARIABLES) expect({ name, value: active[name] }).toEqual({ name });
    // The LLM block stays active and empty: a copy needs only the key.
    expect(active["LLM_API_KEY"]).toBe("");
  });

  it("Example environment presets low caps, commented", () => {
    const commented = commentedLines();
    const active = Object.keys(activeEntries());

    expect(commented).toContain("CRIPTON_MAX_PER_CALL=0.08");
    expect(commented).toContain("CRIPTON_SESSION_BUDGET=0.50");
    expect(active).not.toContain("CRIPTON_MAX_PER_CALL");
    expect(active).not.toContain("CRIPTON_SESSION_BUDGET");
  });

  it("README and example file explain the joint budget", () => {
    const example = commentedLines().join(" ");
    const readme = sectionText(readText("README.md"), "Pay per call").replace(/\s+/g, " ");

    expectAll(readme, [
      "`CRIPTON_SESSION_BUDGET` is one budget for both networks",
      "in nominal units (1 RLUSD = 1 USDC = 1 EURC)",
      "`CRIPTON_MAX_PER_CALL` caps each call",
    ]);
    expectAll(example, [
      "The session budget is required: one budget for both networks, in nominal units",
      "(1 RLUSD = 1 USDC = 1 EURC)",
      "The per-call cap applies to each call",
    ]);
  });

  it("Environment file is ignored", () => {
    const rules = readText(".gitignore")
      .split("\n")
      .map((line) => line.trim());

    expect(rules).toContain(".env");
    expect(rules).toContain(".env.*");
    // The last matching rule wins, so the exception must come after the pattern.
    expect(rules.indexOf("!.env.example")).toBeGreaterThan(rules.indexOf(".env.*"));
    expect(rules.indexOf(".env.*")).toBeGreaterThan(rules.indexOf(".env"));
  });
});

const MCP_SERVER = "@modelcontextprotocol/server";
const EXACT_SEMVER = /^\d+\.\d+\.\d+$/;

type KitManifest = { bin?: Record<string, string>; peerDependencies?: Record<string, string> };

const kitManifest = (kit: string): KitManifest =>
  JSON.parse(readText(`node_modules/${kitPackage(kit)}/package.json`)) as KitManifest;

// The one binary that the installed kit declares.
const kitBin = (kit: string): string => {
  const names = Object.keys(kitManifest(kit).bin ?? {});
  expect(names).toHaveLength(1);
  return names[0] as string;
};

describe("MCP configuration", () => {
  const PROJECT_FILES = [".cursor/mcp.json", ".mcp.json"];
  const readmeConfig = (): McpConfig => mcpConfigOf(readText("README.md"));

  it("MCP entries run the installed kit", () => {
    const servers = readmeConfig().mcpServers;

    expect(Object.keys(servers).toSorted()).toEqual([...KITS].toSorted());
    for (const kit of KITS) {
      const own = mcpConfigOf(kitReadmeText(kit)).mcpServers;
      expect({ kit, key: Object.keys(own) }).toEqual({ kit, key: [kit] });
      expect({ kit, env: servers[kit]?.env }).toEqual({ kit, env: own[kit]?.env });
      expect({ kit, command: servers[kit]?.command, args: servers[kit]?.args }).toEqual({
        kit,
        command: "pnpm",
        args: ["exec", kitBin(kit), "mcp"],
      });
    }
    expect(Object.values(servers).filter(({ command }) => command === "npx")).toEqual([]);
  });

  it("Claude Desktop gets the clone's directory before the installed kit's args", () => {
    const section = sectionText(readText("README.md"), "MCP clients");
    const desktop =
      section.split("\n").find((line) => line.startsWith("**Claude Desktop.**")) ?? "";
    const tomlArgs = Array.from(
      section.matchAll(/^args = (\[.*\])$/gm),
      (match) => JSON.parse(match[1] as string) as unknown,
    );

    expect(desktop.indexOf('"--dir", "<absolute path of the clone>"')).toBeGreaterThan(-1);
    expect(desktop.indexOf('"--dir"')).toBeLessThan(desktop.indexOf('"exec"'));
    expect(tomlArgs).toEqual(
      KITS.map((kit) => ["--dir", "<absolute path of the clone>", "exec", kitBin(kit), "mcp"]),
    );
    expect(section).not.toContain("npx -y -p");
  });

  it("Project MCP files match the README snippet", () => {
    const servers = readmeConfig().mcpServers;

    for (const file of PROJECT_FILES) {
      const config = JSON.parse(readText(file)) as McpConfig;
      expect({ file, servers: Object.keys(config.mcpServers).toSorted() }).toEqual({
        file,
        servers: [...KITS].toSorted(),
      });
      for (const kit of KITS) {
        expect({ file, kit, server: config.mcpServers[kit] }).toEqual({
          file,
          kit,
          server: servers[kit],
        });
        expect({ file, kit, env: config.mcpServers[kit]?.env }).toEqual({
          file,
          kit,
          env: { CRIPTON_TIER: "free" },
        });
      }
    }
  });

  it("MCP server package is a locked dependency", () => {
    const specifier = readManifest().dependencies?.[MCP_SERVER] ?? "";
    const locked = lockedVersion(readLockfile(), MCP_SERVER);
    // Where each kit's MCP server loads it from: the kits' core, as installed.
    for (const kit of KITS) {
      const kitDir = realpathSync(new URL(`node_modules/${kitPackage(kit)}`, root));
      const core = realpathSync(join(kitDir, "..", "agent-apis-core"));
      const { status, stderr } = spawnSync(
        process.execPath,
        ["--input-type=module", "-e", `await import(${JSON.stringify(MCP_SERVER)});`],
        { cwd: core, encoding: "utf8", env: { PATH: process.env.PATH ?? "" } },
      );
      expect({ kit, status, stderr }).toEqual({ kit, status: 0, stderr: "" });
    }

    expect(specifier).toMatch(EXACT_SEMVER);
    expect(locked).toBe(specifier);
    for (const kit of KITS) {
      const range = kitManifest(kit).peerDependencies?.[MCP_SERVER] ?? "";
      expect({ kit, range }).toEqual({ kit, range: expect.stringMatching(CARET_SEMVER) });
      expect({ kit, satisfied: satisfiesCaret(range, specifier) }).toEqual({
        kit,
        satisfied: true,
      });
    }
  });

  it("Paid MCP configuration keeps secrets out of committed files", () => {
    const section = sectionText(readText("README.md"), "MCP clients");

    for (const name of [
      "CRIPTON_TIER=pro",
      "CRIPTON_MAX_PER_CALL",
      "CRIPTON_SESSION_BUDGET",
      "CRIPTON_CREDITS_TOKEN",
    ]) {
      expect(section).toContain(name);
    }
    expect(section).toMatch(/CRIPTON_[A-Z]+_PAYER_(?:SEED|KEY)/);
    expect(section).toContain("secret store");
    expect(section).toContain("never in a committed file");

    // Paid settings only at user level: every project file is named as a place not to use.
    const paid = sectionText(readText("README.md"), "MCP clients")
      .split("### Paid mode")[1]
      ?.replace(/\s+/g, " ");
    expect(paid).toContain("only in the client's user-level configuration, outside any repository");
    const never = paid?.slice(paid.indexOf("never in a project file")) ?? "";
    for (const file of PROJECT_MCP_FILES)
      expect({ file, named: never.includes(`\`${file}\``) }).toEqual({ file, named: true });

    // The project folders of those clients are ignored, and no committed file holds a paid setting.
    const ignored = readText(".gitignore")
      .split("\n")
      .map((line) => line.trim());
    expect(ignored).toEqual(expect.arrayContaining([".codex/", ".gemini/"]));
    expect(
      paidSettingsIn(PROJECT_MCP_FILES.filter((file) => existsSync(new URL(file, root)))),
    ).toEqual([]);
  });

  it("Paid MCP configuration keeps secrets out of committed files: the secret is read in its own block", () => {
    for (const kit of KITS) {
      const payer = PAYER_VARIABLES[kit];
      const blocks = codeBlocks(sectionText(readText("README.md"), "Prepaid credits"));
      const read = blocks.findIndex((block) => block.includes(`read -rs ${payer}`));
      const topup = blocks.findIndex((block) => block.includes(`${kitBin(kit)} topup`));

      expect({ kit, read: read > -1, before: read < topup }).toEqual({
        kit,
        read: true,
        before: true,
      });
      expect({ kit, alone: blocks[read]?.includes("topup") }).toEqual({ kit, alone: false });
    }
  });
});

// The project MCP files of the clients the README names; a repository commits these.
const PROJECT_MCP_FILES = [
  ".mcp.json",
  ".cursor/mcp.json",
  ".codex/config.toml",
  ".gemini/settings.json",
  ".vscode/mcp.json",
];

// A paid setting as a JSON or TOML key: a payer, the credit token, or a tier other than free.
const PAID_SETTING =
  /["']?(?:CRIPTON_[A-Z]+_PAYER_[A-Z]+|CRIPTON_CREDITS_TOKEN|CRIPTON_MAX_PER_CALL|CRIPTON_SESSION_BUDGET)["']?\s*[:=]|["']?CRIPTON_TIER["']?\s*[:=]\s*["'](?!free["'])/;

// Each file that holds a paid setting.
const paidSettingsIn = (files: readonly string[]): string[] =>
  files.filter((file) => PAID_SETTING.test(readText(file)));

// The bodies of the fenced code blocks of a Markdown text, in order.
const codeBlocks = (markdown: string): string[] =>
  Array.from(markdown.matchAll(/^```\w*\n([\s\S]*?)^```$/gm), (match) => match[1] as string);

type ReadmeManifest = Manifest & { author?: unknown; devDependencies?: Record<string, string> };

const readmeText = (): string => readText("README.md");
const installedKitReadme = (): string => kitReadmeText("xrpl");

// The kit Disclaimer, with the starter named where the kit is.
const adaptDisclaimer = (text: string): string =>
  text.replace(/\b([Tt])his kit\b/g, "$1his starter").replace(/\bthe kit\b/g, "the starter");

// One row of the README's question type table: id, network, topic, title, routes and profiles.
type CatalogRow = {
  id: string;
  network: string;
  topic: string;
  title: string;
  routes: string[];
  profiles: string[];
};

const TABLE_ROW = /^\| `([^`]+)` +\|/;

const rowOf = (line: string): CatalogRow => {
  const cells = line.split("|").map((cell) => cell.trim());
  return {
    id: (cells[1] ?? "").replaceAll("`", ""),
    network: cells[2] ?? "",
    topic: cells[3] ?? "",
    title: cells[4] ?? "",
    routes: Array.from((cells[5] ?? "").matchAll(/`([^`]+)`/g), (match) => match[1] as string),
    profiles: (cells[6] ?? "").split(", "),
  };
};

const readmeCatalog = (): CatalogRow[] =>
  sectionText(readmeText(), "Question types")
    .split("\n")
    .filter((line) => TABLE_ROW.test(line))
    .map(rowOf);

// The English topic title of each topic id.
const topicTitles = (): Map<string, string> =>
  new Map(bundledCatalog().topics.map((topic) => [topic.id, topic.title.en]));

const catalogRows = (): CatalogRow[] =>
  [...XRPL_TYPES, ...SOLANA_TYPES].map((type) => ({
    id: type.id,
    network: type.network,
    topic: topicTitles().get(type.topic) ?? "",
    title: type.title,
    routes: type.plan.flatMap((step) => step.routes),
    profiles: [...type.profiles],
  }));

// The terminal width the image is drawn at.
const SVG_COLUMNS = 80;

const unescapedXml = (text: string): string =>
  text.replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&amp;", "&");

// The text of each row of an SVG terminal image, top to bottom: its text runs by height, spaces collapsed.
const svgRows = (svg: string): string[] => {
  const rows = new Map<number, string[]>();
  for (const match of svg.matchAll(/<text x="[\d.]+" y="([\d.]+)"[^>]*>([^<]*)<\/text>/g)) {
    const y = Number(match[1]);
    rows.set(y, [...(rows.get(y) ?? []), unescapedXml(match[2] as string)]);
  }
  return [...rows.entries()]
    .toSorted(([top], [bottom]) => top - bottom)
    .map(([, texts]) => texts.join(" ").replace(/\s+/g, " ").trim());
};

describe("README", () => {
  it("README catalog table equals the catalog", () => {
    const section = sectionText(readmeText(), "Question types");

    expect(readmeCatalog()).toEqual(catalogRows());
    expect(section).toContain(
      `${XRPL_TYPES.length} XRPL types and ${SOLANA_TYPES.length} Solana types`,
    );
  });

  it("Question types table has the Topic column right after Network", () => {
    const header = sectionText(readmeText(), "Question types")
      .split("\n")
      .find((line) => line.startsWith("| Type"));
    const cells = (header ?? "").split("|").map((cell) => cell.trim());

    expect(cells[2]).toBe("Network");
    expect(cells[3]).toBe("Topic");
  });

  it("Chat documents the five English commands and no Spanish alias", () => {
    const readme = readmeText();
    const chat = sectionText(readme.replaceAll("\n### ", "\n## "), "Chat");

    expectAll(chat, ["`/help`", "`/topics`", "`/cancel`", "`/back`", "`/exit`"]);
    for (const alias of [
      "/ayuda",
      "/temas",
      "/cancelar",
      "/atras",
      "/atrás",
      "/volver",
      "/salir",
    ]) {
      expect(readme).not.toContain(alias);
    }
  });

  it("Settings names AGENT_LANGUAGE in the table and in the prose", () => {
    const section = sectionText(readmeText(), "Settings");
    const [table = "", ...prose] = section.split(/\n\n(?=An empty value)/);

    expect(table).toContain("| `AGENT_LANGUAGE`");
    expect(prose.join("\n\n")).toContain("`AGENT_LANGUAGE`");
    expect(prose.join("\n\n")).toContain("`AGENT_LANGUAGE` must be exactly `en` or `es`");
  });

  it("README quotes the English dialogue texts", () => {
    const { en } = JSON.parse(readText("src/dialogue/messages.json")) as {
      en: Record<string, string>;
    };
    const readme = readmeText().replace(/\s+/g, " ");
    const commands = Object.values(COMMAND_NAMES).join(", ");
    const texts = [
      "chatStarted",
      "readyHint",
      "nextHint",
      "noCandidate",
      "noCandidateChat",
      "noCandidateCommandLine",
      "attemptsUsed",
      "cancelled",
      "nothingToCancel",
      "nothingToGoBack",
    ].map((key) => en[key] as string);
    texts.push((en["unknownCommand"] as string).replace("{commands}", commands));

    for (const text of texts) {
      expect(text).not.toBe("");
      expect(readme).toContain(text);
    }
  });

  it("README shows the configure language menu and prompt", () => {
    // `src/configure.ts` exports neither the menu nor the question, so the strings are literal.
    const readme = readmeText();

    expectAll(readme, [
      "`Choose a language, 1 to 3 [1]: `",
      "`1) From the system (LC_ALL, LANG)`",
      "`2) English`",
      "`3) Español`",
    ]);
  });

  it("JSON output lists the members of the document in order and the sample parses", () => {
    const section = sectionText(readmeText().replaceAll("\n### ", "\n## "), "JSON output");
    const lines: string[] = [];
    const context = {
      mode: "balanced",
      calls: [],
      credits: undefined,
      catalog: "bundled",
    } as const;
    printJsonTurn((text) => lines.push(text), {}, context);
    const keys = Object.keys(JSON.parse(lines[0] as string) as object);
    const listed = (section.match(/in this order[^:]*: (.*?)\. `suggestions` holds/s)?.[1] ?? "")
      .replace(/ and /, ", ")
      .split(", ")
      .map((member) => member.replaceAll("`", ""));
    const [sample] = codeBlocks(section).filter((block) => block.startsWith("{"));
    const document = JSON.parse(sample as string) as Record<string, unknown>;

    expect(listed).toEqual(keys);
    expect(Object.keys(document)).toEqual(keys);
    expect(Object.keys(document).at(-1)).toBe("catalog");
    expect(document["suggestions"]).toBeNull();
    expect(document["catalog"]).toBe("bundled");
  });

  it("Flags help block equals USAGE", () => {
    const flags = sectionText(readmeText().replaceAll("\n### ", "\n## "), "Flags");
    const [block] = codeBlocks(flags);

    expect(block?.trim()).toBe(USAGE);
    expect(USAGE).toContain("--routes");
  });

  it("JSON output names suggestions", () => {
    const section = sectionText(readmeText().replaceAll("\n### ", "\n## "), "JSON output");

    expect(section).toContain("`suggestions`");
  });

  it("Exit codes name the new cases", () => {
    const section = sectionText(readmeText().replaceAll("\n### ", "\n## "), "Exit codes");
    const rows = section.split("\n").filter((line) => /^\| [012] /.test(line));

    expect(rows).toHaveLength(3);
    expectAll(rows[0] as string, ["a greeting", "`/help`", "`/topics`", "`/exit`", "`/cancel`"]);
    expectAll(rows[1] as string, ["`--routes` without `--list`", "`AGENT_LANGUAGE`"]);
    expectAll(rows[2] as string, [
      "a cancelled turn",
      "the limit of three invalid values",
      "an unknown command",
    ]);
  });

  it.each(KITS)("Snippet matches the kit README: %s", (kit) => {
    const own = mcpConfigOf(kitReadmeText(kit)).mcpServers[kit];
    const server = mcpConfigOf(readmeText()).mcpServers[kit];

    expect(own).toBeDefined();
    expect(server?.env).toEqual(own?.env);
    // The same binary and subcommand, run from the clone's install instead of fetched.
    expect(server?.args.slice(-2)).toEqual(own?.args.slice(-2));
  });

  it("Terminal image parser ends on an escape with no m", () => {
    // `terminalSvg` reads only fixed data, so a child process swaps the catalog it imports for one
    // whose fee answer holds an ESC with no `m`, and the parser must still end.
    const answer = `fee ${String.fromCodePoint(0x1b)}[31 low`;
    const catalog = new URL("src/catalog/xrpl.ts", root).href;
    const stub = `data:text/javascript,${encodeURIComponent(
      [
        `import { XRPL_TYPES as found } from ${JSON.stringify(catalog)};`,
        "export const XRPL_TYPES = found.map((type) =>",
        `  type.id === "xrpl.fee" ? { ...type, conclude: () => ${JSON.stringify(answer)} } : type);`,
      ].join("\n"),
    )}`;
    const program = [
      'import { registerHooks } from "node:module";',
      "registerHooks({",
      "  resolve(specifier, context, next) {",
      `    const swap = specifier === "../src/catalog/xrpl.ts" && context.parentURL?.endsWith("/scripts/terminal-svg.ts");`,
      `    return swap ? { url: ${JSON.stringify(stub)}, shortCircuit: true } : next(specifier, context);`,
      "  },",
      "});",
      `const { terminalSvg } = await import(${JSON.stringify(new URL("scripts/terminal-svg.ts", root).href)});`,
      'process.stdout.write(terminalSvg().includes("fee") ? "ended" : "no image");',
    ].join("\n");
    const { status, stdout, signal } = spawnSync(
      process.execPath,
      ["--input-type=module", "-e", program],
      { encoding: "utf8", timeout: 10_000, env: { PATH: process.env.PATH ?? "" } },
    );

    expect({ status, signal, stdout }).toEqual({ status: 0, signal: null, stdout: "ended" });
  });

  it("Terminal image title names the disclaimer", () => {
    const title = /<title>([^<]*)<\/title>/u.exec(terminalSvg())?.[1] ?? "";

    expect(title).toMatch(/\bdisclaimer\b/u);
  });

  it("Terminal image has its package script", () => {
    const manifest = JSON.parse(readText("package.json")) as { scripts?: Record<string, string> };

    expect(manifest.scripts?.["terminal-image"]).toBe("node scripts/terminal-svg.ts");
  });

  it("Terminal image ends with the disclaimer the view prints", () => {
    const rows = svgRows(terminalSvg());
    const disclaimer = disclaimerLines("basic", widthOf(SVG_COLUMNS), DISCLAIMER).map((line) =>
      stripVTControlCharacters(line).trim(),
    );
    const repeat = rows.findIndex((row) => row.startsWith("Repeat"));

    expect(repeat).toBeGreaterThan(-1);
    expect(rows.slice(-disclaimer.length)).toEqual(disclaimer);
    expect(rows.length - disclaimer.length).toBeGreaterThan(repeat);
  });

  it("Terminal image matches the renderers", () => {
    const committed = readFileSync(new URL(".github/assets/terminal.svg", root));
    expect(Buffer.from(terminalSvg(), "utf8").equals(committed)).toBe(true);
  });

  it("README explains what the model sees", () => {
    const section = sectionText(readmeText(), "What the model sees").replace(/\s+/g, " ");
    expectAll(section, [
      "The model receives the system prompt, with the list of question types",
      "the chat's earlier questions with their chosen types",
      "the one choice tool, `choose_question_type`",
      "It never receives API data",
      "Never paste a secret into the chat",
      "A remote LLM provider sees those requests",
      "With local Ollama, everything stays on your machine",
      "Per-call payments stay within `CRIPTON_MAX_PER_CALL` and `CRIPTON_SESSION_BUDGET`",
      "A credit token (or, on Solana, SIWX spending)",
      "the agent's plans can spend the whole credit balance",
      "Use a dedicated wallet with a low balance",
      "No plan submits a transaction or buys credits",
    ]);
  });

  it("README says what the agent will not do", () => {
    const section = sectionText(readmeText(), "What the agent will not do").replace(/\s+/g, " ");
    expectAll(section, [
      "It gives no investment, financial, legal or tax advice",
      "It never prints the model's text",
      "The model only chooses a question type, and inputs that appear in the question",
      "Each conclusion is a fixed template over the fields of the API's responses",
      "The plan shows those inputs before any request",
      "check every amount and address",
      "An MCP client runs its own model. This starter cannot enforce",
    ]);
  });

  it("Credits section documents the terminal purchase", () => {
    const section = sectionText(readmeText(), "Prepaid credits").replace(/\s+/g, " ");
    const page = section.indexOf("https://api.criptonlabs.com/credits");
    expect(page).toBeGreaterThan(-1);
    for (const kit of KITS) {
      const payer = PAYER_VARIABLES[kit];
      const read = section.indexOf(`read -rs ${payer} && export ${payer}`);
      const command = section.indexOf(
        `CRIPTON_CLI_ALLOW_SPEND=1 pnpm exec ${kitBin(kit)} topup <bundle> --max <amount>`,
      );
      // The page first, then the payer secret read into the shell, then the command.
      expect({ kit, page, read, command }).toEqual({
        kit,
        page,
        read: expect.toSatisfy((at: number) => at > page),
        command: expect.toSatisfy((at: number) => at > read && read > -1),
      });
    }
    expect(section).not.toContain("npx -y");
    expectAll(section, [
      "CRIPTON_TIER=pro",
      "in a terminal, outside the agent, from this clone",
      "never typed on a command line",
      "Store it in `CRIPTON_CREDITS_TOKEN` at once",
      "never a command-line argument",
      "A lost XRPL credit token cannot be recovered",
      "`--max` is the cap of this purchase",
      "(https://github.com/criptonlabs/agent-apis-sdk/tree/main/packages/solana#prepaid-credits)",
      "Sign-In-With-X (SIWX)",
      "`rotate-token`",
    ]);
  });

  it("No framework dependency beyond the AI SDK", () => {
    const manifest = JSON.parse(readText("package.json")) as ReadmeManifest;
    const names = [
      ...Object.keys(manifest.dependencies ?? {}),
      ...Object.keys(manifest.devDependencies ?? {}),
    ];
    const section = sectionText(readmeText(), "Frameworks");

    expect(names).toContain("ai");
    expect(names).not.toContain("@mastra/core");
    expect(names).not.toContain("@elizaos/core");
    for (const kit of KITS) {
      expect(section).toContain(
        `https://github.com/criptonlabs/agent-apis-sdk/tree/main/packages/${kit}#frameworks`,
      );
    }
  });

  it("README links trademarks and carries the disclaimer", () => {
    const readme = readmeText();
    const license = sectionText(readme, "License");
    const disclaimer = sectionText(readme, "Disclaimer");
    const kitDisclaimer = sectionText(installedKitReadme(), "Disclaimer");

    expect(license).toContain("Apache-2.0");
    expect(license).toContain("](LICENSE)");
    expect(license).toContain("](NOTICE)");
    expect(readme).not.toMatch(OTHER_LICENSE);
    expect(license).toContain(TRADEMARKS_URL);
    expect(license).toContain(
      "Names, logos and the Orbi character are not licensed under Apache 2.0",
    );
    expect(disclaimer).toContain("https://api.criptonlabs.com/terms");
    expect(disclaimer.trim()).toBe(adaptDisclaimer(kitDisclaimer).trim());
  });

  it("Metadata names Criptonlabs only", () => {
    const manifest = JSON.parse(readText("package.json")) as ReadmeManifest;
    const holders = readText("NOTICE")
      .split("\n")
      .filter((line) => line.startsWith("Copyright"));

    expect(manifest.author).toBe("Criptonlabs");
    expect(readText("package.json")).not.toMatch(/"(?:email|contributors|maintainers)"/);
    expect(holders).toEqual(["Copyright 2026 Criptonlabs"]);
  });
});

type Step = {
  uses?: string;
  run?: string;
  with?: Record<string, unknown>;
  env?: Record<string, string>;
};
type Job = {
  steps?: Step[];
  strategy?: { matrix?: { node?: unknown } };
  if?: string;
  needs?: string | string[];
  permissions?: Record<string, string>;
  concurrency?: { group?: string; "cancel-in-progress"?: boolean };
};
type Workflow = {
  on?: Record<string, unknown>;
  permissions?: Record<string, string>;
  jobs?: Record<string, Job>;
};
type Update = {
  "package-ecosystem"?: string;
  directory?: string;
  schedule?: { interval?: string };
  ignore?: { "dependency-name"?: string; "update-types"?: string[] }[];
};

const NODE_FLOOR = /^>=(\d+\.\d+\.\d+)$/;
const PINNED_USE = /^[\w.-]+\/[\w./-]+@[0-9a-f]{40}$/;
const MATRIX_NODE = "${{ matrix.node }}";
const PINNED_SHA256 = /(?:^|[^0-9a-f])[0-9a-f]{64}(?:[^0-9a-f]|$)/m;
const GATE_COMMANDS = [
  "pnpm install --frozen-lockfile",
  "pnpm typecheck",
  "pnpm lint",
  "pnpm test",
] as const;

const nodeFloor = (): string => {
  const manifest = JSON.parse(readText("package.json")) as { engines?: { node?: string } };
  const match = NODE_FLOOR.exec(manifest.engines?.node ?? "");
  expect(match).not.toBeNull();
  return (match as RegExpExecArray)[1] as string;
};

const readWorkflow = (): Workflow => parse(readText(".github/workflows/ci.yml")) as Workflow;
const workflowJobs = (flow: Workflow): Job[] => Object.values(flow.jobs ?? {});
const stepsOf = (jobs: Job[]): Step[] => jobs.flatMap((job) => job.steps ?? []);
const matrixJobs = (flow: Workflow): Job[] =>
  workflowJobs(flow).filter((job) => job.strategy?.matrix?.node !== undefined);
const runLines = (steps: Step[]): string[] =>
  steps.flatMap((step) => (step.run ?? "").split("\n").map((line) => line.trim()));
const nodeVersionsOf = (job: Job): unknown[] =>
  (job.steps ?? [])
    .filter((step) => step.uses?.startsWith("actions/setup-node@") === true)
    .map((step) => step.with?.["node-version"]);

describe("continuous integration", () => {
  it("CI runs the gate on the Node matrix", () => {
    const flow = readWorkflow();
    const steps = stepsOf(workflowJobs(flow));
    const lines = runLines(steps);
    const matrix = matrixJobs(flow);
    const references = steps.flatMap((step) => (step.uses === undefined ? [] : [step.uses]));

    expect(Object.keys(flow.on ?? {})).toEqual(expect.arrayContaining(["push", "pull_request"]));
    expect(matrix).not.toHaveLength(0);
    for (const job of matrix) {
      expect(job.strategy?.matrix?.node).toEqual([nodeFloor(), "26"]);
      expect(nodeVersionsOf(job)).toEqual([MATRIX_NODE]);
    }
    for (const command of GATE_COMMANDS) expect(lines).toContain(command);
    expect(lines.some((line) => line.startsWith("gitleaks git"))).toBe(true);
    // The gitleaks archive is checked against a sha256 written in the workflow itself.
    expect(readText(".github/workflows/ci.yml")).toMatch(PINNED_SHA256);
    expect(lines.filter((line) => /sha256sum|shasum -a 256/.test(line))).not.toHaveLength(0);
    expect(lines.filter((line) => line.includes("checksums"))).toEqual([]);
    expect(references).not.toHaveLength(0);
    for (const reference of references) expect(reference).toMatch(PINNED_USE);
  });
});

describe("dependency updates", () => {
  it("Dependabot covers npm and GitHub Actions weekly", () => {
    const config = parse(readText(".github/dependabot.yml")) as { updates?: Update[] };
    const updates = config.updates ?? [];

    for (const ecosystem of ["npm", "github-actions"]) {
      const entries = updates.filter((update) => update["package-ecosystem"] === ecosystem);
      expect(entries).toHaveLength(1);
      expect({ ecosystem, directory: entries[0]?.directory }).toEqual({
        ecosystem,
        directory: "/",
      });
      expect({ ecosystem, interval: entries[0]?.schedule?.interval }).toEqual({
        ecosystem,
        interval: "weekly",
      });
    }
  });

  it("keeps xrpl on the major that the XRPL kit uses", () => {
    const config = parse(readText(".github/dependabot.yml")) as { updates?: Update[] };
    const npm = (config.updates ?? []).find((update) => update["package-ecosystem"] === "npm");

    expect(npm?.ignore).toEqual([
      { "dependency-name": "xrpl", "update-types": ["version-update:semver-major"] },
    ]);
  });
});

type SecretCase = { name: string; ruleId: string; value: string };
type Rule = { id: string; regex: RegExp };

const BASE58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const ID_LINE = /^id = "([^"]+)"$/m;
const REGEX_LINE = /^regex = '''(.*)'''$/m;
const EXTENDS_DEFAULTS = /^\[extend\]\s*$[^[]*?^useDefault = true$/m;
const SHARED_RULES = ["criptonlabs-prepaid-token"];

const RULE_IDS = [
  ...SHARED_RULES,
  "xrpl-family-seed-secp256k1",
  "xrpl-family-seed-ed25519",
  "cripton-seed-or-secret-assignment",
  "solana-keypair-base58",
  "solana-keypair-json-array",
  "cripton-key-assignment",
  "openrouter-api-key",
  "llm-api-key-assignment",
];

// A 64-byte keypair; the first byte is never zero, so the base58 form has 87 or 88 characters.
const keypairBytes = (): Uint8Array => {
  const bytes = randomBytes(64);
  bytes[0] = randomInt(1, 256);
  return bytes;
};

const toBase58 = (bytes: Uint8Array): string => {
  let value = BigInt(`0x${Buffer.from(bytes).toString("hex")}`);
  let text = "";
  while (value > 0n) {
    text = BASE58.charAt(Number(value % 58n)) + text;
    value /= 58n;
  }
  return text;
};
const randomPart = (bytes: number): string => randomBytes(bytes).toString("base64url");
const creditToken = (): string =>
  [`clc_${randomPart(6)}`, randomPart(9), randomPart(18), randomPart(24)].join(".");

const payerKeyCases = (): SecretCase[] => [
  {
    name: "family seed, secp256k1",
    ruleId: "xrpl-family-seed-secp256k1",
    value: Wallet.generate(ECDSA.secp256k1).seed as string,
  },
  {
    name: "family seed, ed25519",
    ruleId: "xrpl-family-seed-ed25519",
    value: Wallet.generate(ECDSA.ed25519).seed as string,
  },
  {
    name: "keypair, base58",
    ruleId: "solana-keypair-base58",
    value: toBase58(keypairBytes()),
  },
  {
    name: "keypair, JSON array",
    ruleId: "solana-keypair-json-array",
    value: JSON.stringify([...keypairBytes()]),
  },
];

const assignmentCases = (): SecretCase[] => [
  {
    name: "seed assignment",
    ruleId: "cripton-seed-or-secret-assignment",
    value: ["CRIPTON_XRPL_PAYER_SEED", randomPart(21)].join("="),
  },
  {
    name: "secret assignment",
    ruleId: "cripton-seed-or-secret-assignment",
    value: ["CRIPTON_SOME_SECRET", randomPart(21)].join("="),
  },
  {
    name: "key assignment",
    ruleId: "cripton-key-assignment",
    value: ["CRIPTON_SOLANA_PAYER_KEY", randomPart(21)].join("="),
  },
];

const toRule = (block: string): Rule => {
  const id = ID_LINE.exec(block)?.[1];
  const source = REGEX_LINE.exec(block)?.[1];
  if (id === undefined || source === undefined) throw new Error("A rule has no id or regex");
  const caseless = source.startsWith("(?i)");
  return { id, regex: new RegExp(caseless ? source.slice(4) : source, caseless ? "i" : "") };
};

const secretRules = (toml: string): Rule[] =>
  toml
    .split(/^\[\[rules\]\]$/m)
    .slice(1)
    .map(toRule);

const secretCases = (): SecretCase[] => [
  ...payerKeyCases(),
  ...assignmentCases(),
  { name: "credit token", ruleId: "criptonlabs-prepaid-token", value: creditToken() },
];

describe("secret rules", () => {
  it("Secret rules catch a payer key and a credit token", () => {
    const toml = readText(".gitleaks.toml");
    const rules = secretRules(toml);
    // Only the case name is compared, so a failure never prints a generated value.
    const outcomes = secretCases().map(({ name, ruleId, value }) => ({
      name,
      caught: rules.some((rule) => rule.id === ruleId && rule.regex.test(value)),
    }));

    expect(EXTENDS_DEFAULTS.test(toml)).toBe(true);
    expect(rules.map((rule) => rule.id).toSorted()).toEqual(RULE_IDS.toSorted());
    expect(outcomes.filter((outcome) => !outcome.caught)).toEqual([]);
  });
});

type Finding = { RuleID?: string; StartLine?: number };

const GITLEAKS_FLAGS = [
  "stdin",
  "--config",
  ".gitleaks.toml",
  "--no-banner",
  "--redact",
  "--log-level",
  "error",
  "--report-format",
  "json",
  "--report-path",
  "-",
];

// One gitleaks run per test: a slow CI runner made one run per case pass the default test timeout.
const GITLEAKS_RUN_MS = 20_000;
const GITLEAKS_TEST_MS = 30_000;

const hasGitleaks = (): boolean => spawnSync("gitleaks", ["version"]).status === 0;

// The findings that `gitleaks stdin` reports for a text piped to it, with the starter's rules.
const findingsOf = (text: string): Finding[] => {
  const result = spawnSync("gitleaks", GITLEAKS_FLAGS, {
    cwd: root,
    input: `${text}\n`,
    encoding: "utf8",
    timeout: GITLEAKS_RUN_MS,
  });
  if (result.error !== undefined) throw result.error;
  return JSON.parse(result.stdout || "[]") as Finding[];
};

// The rule ids reported for a text, sorted.
const reportedRules = (text: string): string[] =>
  findingsOf(text)
    .map((finding) => finding.RuleID ?? "")
    .toSorted();

// The rule ids reported for each line, from one run over all the lines (gitleaks counts lines from 1).
const rulesByLine = (lines: readonly string[]): string[][] => {
  const byLine = lines.map((): string[] => []);
  for (const finding of findingsOf(lines.join("\n"))) {
    // A finding with no line in the input fails the test rather than disappear.
    const line = byLine[(finding.StartLine ?? 0) - 1];
    if (line === undefined) throw new Error("A gitleaks finding has no line in the input");
    line.push(finding.RuleID ?? "");
  }
  return byLine;
};

// An OpenRouter-shaped key and an LLM key value, made of random bytes.
const openRouterKey = (): string => ["sk", "or", "v1", randomBytes(32).toString("hex")].join("-");

// The assignment is built at run time, so no line of this file is an LLM key assignment itself.
const llmAssignment = (value: string): string => [["LLM", "API", "KEY"].join("_"), value].join("=");

// Fixed made-up values, each of a shape the rule must catch: all lowercase, only 8 characters, with digits.
const KEY_SHAPES = [
  { name: "all lowercase", value: ["madeup", "keyvalue", "lowercase"].join("") },
  { name: "short", value: ["ab", "cd", "ef", "gh"].join("") },
  { name: "with digits", value: ["ab12", "cd34", "ef56", "gh78"].join("-") },
];

describe("LLM key rules", () => {
  it(
    "Secret rules catch an LLM key",
    (ctx) => {
      if (!hasGitleaks()) ctx.skip("gitleaks is not on PATH");
      const key = openRouterKey();
      // Only the case name is compared, so a failure never prints a generated value.
      const cases = [
        {
          name: "key under a neutral name",
          rule: "openrouter-api-key",
          text: `const value = "${key}";`,
        },
        {
          name: "key inside a URL",
          rule: "openrouter-api-key",
          text: `https://example.test/v1?k=${key}`,
        },
        {
          name: "LLM_API_KEY assignment of a random value",
          rule: "llm-api-key-assignment",
          text: llmAssignment(randomPart(24)),
        },
        ...KEY_SHAPES.map(({ name, value }) => ({
          name: `LLM_API_KEY assignment, value ${name}`,
          rule: "llm-api-key-assignment",
          text: llmAssignment(value),
        })),
      ];
      const rules = rulesByLine(cases.map(({ text }) => text));
      const caught = cases.map(({ name, rule }, index) => ({
        name,
        caught: rules[index]?.includes(rule) === true,
      }));

      expect(caught.filter((outcome) => !outcome.caught)).toEqual([]);
    },
    GITLEAKS_TEST_MS,
  );

  it(
    "leaves the empty example value and a placeholder alone",
    (ctx) => {
      if (!hasGitleaks()) ctx.skip("gitleaks is not on PATH");

      const placeholders = ["", "<your key>", "$LLM_SECRET"].map(llmAssignment);

      expect(rulesByLine(placeholders)).toEqual([[], [], []]);
      expect(reportedRules(readText(".env.example"))).toEqual([]);
    },
    GITLEAKS_TEST_MS,
  );

  it("catch an LLM key with the rules read from the file", () => {
    const rules = secretRules(readText(".gitleaks.toml"));
    const key = openRouterKey();
    const matches = (id: string, text: string): boolean =>
      rules.some((rule) => rule.id === id && rule.regex.test(text));

    expect(matches("openrouter-api-key", `https://example.test/v1?k=${key}`)).toBe(true);
    expect(matches("llm-api-key-assignment", llmAssignment(randomPart(24)))).toBe(true);
    for (const { value } of KEY_SHAPES) {
      expect(matches("llm-api-key-assignment", llmAssignment(value))).toBe(true);
    }
    expect(matches("llm-api-key-assignment", llmAssignment(""))).toBe(false);
    expect(matches("llm-api-key-assignment", llmAssignment("<your key>"))).toBe(false);
    expect(matches("llm-api-key-assignment", llmAssignment("$LLM_SECRET"))).toBe(false);
  });
});

const STARTER_REPOSITORY = "criptonlabs/agent-apis-starter";
// The action pinned to a full commit, with its release tag in a comment.
const PINNED_CHANGESETS_ACTION = /^\s+uses: changesets\/action@[0-9a-f]{40} # v\d+\.\d+\.\d+$/m;

const RELEASE_IF =
  "${{ !cancelled() && (needs.verify.result == 'success' || needs.verify.result == 'skipped') && needs.secrets.result == 'success' && github.repository == 'criptonlabs/agent-apis-starter' && github.event_name == 'push' && github.ref == 'refs/heads/main' }}";
const VERIFY_IF =
  "${{ !((github.event_name == 'pull_request' && github.head_ref == 'changeset-release/main' && github.base_ref == 'main' && github.event.pull_request.head.repo.full_name == github.repository) || (github.event_name == 'push' && github.ref == 'refs/heads/main' && startsWith(github.event.head_commit.message, 'chore: version packages') && github.event.head_commit.author.email == '41898282+github-actions[bot]@users.noreply.github.com')) }}";

type ChangesetConfig = {
  $schema?: string;
  changelog?: unknown;
  commit?: unknown;
  baseBranch?: unknown;
  privatePackages?: unknown;
};

type VersionedManifest = Manifest & {
  name?: string;
  version?: string;
  private?: boolean;
  scripts?: Record<string, string>;
  devDependencies?: Record<string, string>;
};

// The packages and bump types that a changeset's front matter lists.
const changesetBumps = (text: string): Record<string, string> => {
  const front = /^---\n([\s\S]*?)\n---/.exec(text)?.[1] ?? "";
  return (parse(front) as Record<string, string> | null) ?? {};
};

// The changeset files: the Markdown files of `.changeset/`, its README aside.
const changesetFiles = (): string[] =>
  existsSync(new URL(".changeset/", root))
    ? readdirSync(new URL(".changeset/", root)).filter(
        (name) => name.endsWith(".md") && name !== "README.md",
      )
    : [];

const SEMVER_CORE = /^\d+\.\d+\.\d+$/;
const SEMVER_LABEL = /^[0-9A-Za-z.-]+$/;

// Whether a version is semver: three numbers, then an optional pre-release and build label.
const isSemver = (version: string | undefined): boolean => {
  const [release = "", build] = (version ?? "").split("+", 2);
  const at = release.indexOf("-");
  const core = at === -1 ? release : release.slice(0, at);
  const labels = [at === -1 ? undefined : release.slice(at + 1), build];
  return (
    SEMVER_CORE.test(core) &&
    labels.every((label) => label === undefined || SEMVER_LABEL.test(label))
  );
};

const BUMPS: ReadonlySet<string> = new Set(["patch", "minor", "major"]);

describe("versioning", () => {
  it("Versioning is configured for the first release: package.json", () => {
    const manifest = JSON.parse(readText("package.json")) as VersionedManifest;

    expect({ version: manifest.version, semver: isSemver(manifest.version) }).toEqual({
      version: manifest.version,
      semver: true,
    });
    expect(manifest.private).toBe(true);
    expect(manifest.scripts?.["version-packages"]).toBe(
      "changeset version && vp fmt CHANGELOG.md package.json",
    );
    expect(manifest.scripts?.["orbi-image"]).toBe("node scripts/orbi-svg.ts");
    expect(manifest.devDependencies?.["@changesets/cli"]).toMatch(EXACT_SEMVER);
  });

  it("Versioning is configured for the first release: .changeset/config.json", () => {
    expect(existsSync(new URL(".changeset/config.json", root))).toBe(true);
    const config = JSON.parse(readText(".changeset/config.json")) as ChangesetConfig;

    expect(config.$schema).toBe("https://unpkg.com/@changesets/config@4.1.0/schema.json");
    expect(config.changelog).toBe("@changesets/cli/changelog");
    expect(config.commit).toBe(false);
    expect(config.baseBranch).toBe("main");
    expect(config.privatePackages).toEqual({ version: true, tag: true });
  });

  it("Versioning is configured for the first release: every changeset names the package", () => {
    const name = (JSON.parse(readText("package.json")) as VersionedManifest).name ?? "";
    const wrong = changesetFiles().filter((file) => {
      const bumps = changesetBumps(readText(`.changeset/${file}`));
      return Object.keys(bumps).join() !== name || !BUMPS.has(bumps[name] ?? "");
    });

    expect(name).toBe("agent-apis-starter");
    expect(wrong).toEqual([]);
  });

  it("Versioning is configured for the first release: a changeset waits while the version is 0.0.0", () => {
    const { version } = JSON.parse(readText("package.json")) as VersionedManifest;

    const waiting = version !== "0.0.0" || changesetFiles().length > 0;

    expect({ version, semver: isSemver(version), waiting }).toEqual({
      version,
      semver: true,
      waiting: true,
    });
  });
});

const releaseJob = (): Job => readWorkflow().jobs?.["release"] ?? {};
const releaseSteps = (): Step[] => releaseJob().steps ?? [];

describe("release job", () => {
  it("Release job runs only in the starter repository: its condition", () => {
    const job = releaseJob();

    expect(job.needs).toEqual(["verify", "secrets"]);
    expect(job.if).toBe(RELEASE_IF);
    expect(RELEASE_IF).toContain(`github.repository == '${STARTER_REPOSITORY}'`);
    expect(job.concurrency).toEqual({ group: "release", "cancel-in-progress": false });
  });

  it("Release job runs only in the starter repository: the pinned action and its inputs", () => {
    const action = releaseSteps().find((step) => step.uses?.startsWith("changesets/action@"));

    expect(action?.uses).toMatch(/^changesets\/action@[0-9a-f]{40}$/);
    expect(readText(".github/workflows/ci.yml")).toMatch(PINNED_CHANGESETS_ACTION);
    expect(action?.with).toEqual({
      "version-script": "pnpm version-packages",
      "publish-script": "pnpm changeset git-tag",
      "commit-message": "chore: version packages",
      "pr-title": "chore: version packages",
      "create-github-releases": true,
    });
  });

  it("Release job runs only in the starter repository: write permissions on that job only", () => {
    const flow = readWorkflow();
    const writers = Object.entries(flow.jobs ?? {})
      .filter(([, job]) => Object.values(job.permissions ?? {}).includes("write"))
      .map(([name]) => name);

    expect(flow.permissions).toEqual({ contents: "read" });
    expect(releaseJob().permissions).toEqual({ contents: "write", "pull-requests": "write" });
    expect(writers).toEqual(["release"]);
  });

  it("Release job runs only in the starter repository: its checkout keeps no credentials", () => {
    const checkout = releaseSteps().find((step) => step.uses?.startsWith("actions/checkout@"));

    expect(checkout?.with).toEqual({ "fetch-depth": 0, "persist-credentials": false });
  });

  it("Release job runs only in the starter repository: verify skips the version pull request and its merge", () => {
    expect(readWorkflow().jobs?.["verify"]?.if).toBe(VERIFY_IF);
  });
});

const ciOkJob = (): Job => readWorkflow().jobs?.["ci-ok"] ?? {};

// Runs the gate step of `ci-ok` with the given job results, as the runner would: `sh -e`.
const ciOkExit = (results: string): number | null => {
  const [step] = ciOkJob().steps ?? [];
  return spawnSync("sh", ["-e", "-c", step?.run ?? "exit 3"], {
    env: { PATH: process.env.PATH ?? "", RESULTS: results },
    encoding: "utf8",
  }).status;
};

describe("merge gate", () => {
  it("ci-ok waits for every job and runs even when one failed or was cancelled", () => {
    const job = ciOkJob();

    expect(job.needs).toEqual(["verify", "secrets"]);
    expect(job.if).toBe("${{ always() }}");
    expect(job.permissions).toBeUndefined();
    expect(job.steps?.map((step) => step.env)).toEqual([
      { RESULTS: "${{ join(needs.*.result, ' ') }}" },
    ]);
    expect(job.steps?.some((step) => step.uses !== undefined)).toBe(false);
  });

  it("ci-ok passes only when every job passed or was skipped", () => {
    expect(ciOkExit("success success")).toBe(0);
    expect(ciOkExit("skipped success")).toBe(0);
    expect(ciOkExit("success failure")).not.toBe(0);
    expect(ciOkExit("cancelled success")).not.toBe(0);
    expect(ciOkExit("skipped skipped failure")).not.toBe(0);
    expect(ciOkExit("")).not.toBe(0);
  });
});

type Badge = { href: string; alt: string; src: string };

// The badges of a Markdown or HTML text: each `<a href>` around an `<img alt src>`, with `&amp;` read as `&`.
const badgesOf = (html: string): Badge[] =>
  Array.from(
    html.matchAll(/<a href="([^"]*)"><img alt="([^"]*)" src="([^"]*)"><\/a>/g),
    ([, href = "", alt = "", src = ""]) => ({ href, alt, src: src.replaceAll("&amp;", "&") }),
  );

// The centered paragraphs before the first section of the README that hold shields badges.
const badgeRows = (): Badge[][] =>
  (readmeText().split(/^## /m)[0] ?? "")
    .split('<p align="center">')
    .map(badgesOf)
    .filter((row) => row.some(({ src }) => src.startsWith("https://img.shields.io/")));

// What each badge's image URL holds, in the order of each row.
const FIRST_ROW = [
  "https://img.shields.io/npm/v/@criptonlabs/agent-apis-xrpl?",
  "https://img.shields.io/npm/v/@criptonlabs/agent-apis-solana?",
  `https://img.shields.io/github/actions/workflow/status/${STARTER_REPOSITORY}/ci.yml?`,
  `https://img.shields.io/github/license/${STARTER_REPOSITORY}?`,
  "query=%24.engines.node",
  "https://img.shields.io/badge/pnpm-12-F69220?style=flat-square&logo=pnpm&logoColor=white",
  "https://img.shields.io/badge/TypeScript-strict-",
  "https://img.shields.io/badge/Conventional_Commits-",
  "https://img.shields.io/badge/versioned_with-changesets-",
  "https://img.shields.io/badge/secrets-gitleaks-",
  `https://img.shields.io/github/last-commit/${STARTER_REPOSITORY}?`,
];
const SECOND_ROW = [
  "https://img.shields.io/badge/MCP-kit_servers-",
  "https://img.shields.io/badge/x402-pay--per--call-",
  "https://img.shields.io/badge/Vercel_AI_SDK-",
  "https://img.shields.io/badge/OpenAI--compatible-LLM-",
  "https://img.shields.io/badge/XRP_Ledger-RLUSD-",
  "https://img.shields.io/badge/Solana-USDC_%7C_EURC-",
];

const DOCS_URL = "https://criptonlabs.github.io/agent-apis-sdk/";

describe("README badges and Orbi", () => {
  it("README badges list only what holds: the two rows in order", () => {
    const header = readmeText().split(/^## /m)[0] ?? "";
    const [first = [], second = [], template = []] = badgeRows();

    // Exactly the two rows and the paragraph of the template and documentation badges.
    expect(badgeRows()).toHaveLength(3);
    expect(template.map(({ href }) => href)).toEqual([
      `https://github.com/${STARTER_REPOSITORY}/generate`,
      DOCS_URL,
    ]);
    expect(badgesOf(header)).toHaveLength(FIRST_ROW.length + SECOND_ROW.length + 2);
    expect({ first: first.map(({ src }) => src) }).toEqual({
      first: FIRST_ROW.map((part) => expect.stringContaining(part)),
    });
    expect({ second: second.map(({ src }) => src) }).toEqual({
      second: SECOND_ROW.map((part) => expect.stringContaining(part)),
    });
  });

  it("README badges list only what holds: the starter's repository in the dynamic badges", () => {
    const [first = []] = badgeRows();
    const dynamic = first.filter(({ src }) => src.includes("raw.githubusercontent.com"));

    expect(dynamic).toHaveLength(1);
    for (const { src } of dynamic) {
      expect(decodeURIComponent(src)).toContain(
        `https://raw.githubusercontent.com/${STARTER_REPOSITORY}/main/package.json`,
      );
    }
    for (const { src } of [...first, ...(badgeRows()[1] ?? [])]) {
      expect(src).toContain("style=flat-square");
    }
  });

  it("README badges list only what holds: a Use this template badge", () => {
    const header = readmeText().split(/^## /m)[0] ?? "";
    const template = badgesOf(header).filter(
      ({ href }) => href === `https://github.com/${STARTER_REPOSITORY}/generate`,
    );

    expect(template).toHaveLength(1);
    expect(template[0]?.alt).toMatch(/use this template/i);
  });

  it("README badges list only what holds: no Mastra or ElizaOS badge", () => {
    const header = readmeText().split(/^## /m)[0] ?? "";

    expect(
      badgesOf(header).filter(({ alt, src }) => /mastra|eliza/i.test(`${alt} ${src}`)),
    ).toEqual([]);
  });

  it("README links the documentation site", () => {
    const readme = readmeText();
    const [header = ""] = readme.split(/^## /m);
    const intro = header.split("</h1>")[1]?.split("</p>")[0] ?? "";
    const section = sectionText(readme, "Documentation");
    const docsBadge = badgesOf(header).find(({ href }) => href === DOCS_URL);

    expect(intro).toContain(`<a href="${DOCS_URL}">`);
    expect(docsBadge?.alt).toMatch(/documentation/i);
    expect(docsBadge?.src).toContain("style=flat-square");
    expect(header).toContain('<a href="#documentation">Documentation</a>');
    expect(readme.split(/^## /m)[2]?.startsWith("Documentation\n")).toBe(true);
    expectAll(
      section,
      [
        "quickstart",
        "how-it-works",
        "configure",
        "examples",
        "views",
        "payments",
        "security",
        "reference",
      ].map((page) => `${DOCS_URL}${page}.html`),
    );
    expect(sectionText(readme, "Frameworks")).toContain(DOCS_URL);
  });

  it("README presents Orbi", () => {
    const readme = readmeText();
    const section = sectionText(readme, "Meet Orbi");

    expect(readme.split(/^## /m)[1]?.startsWith("Meet Orbi\n")).toBe(true);
    expect(readme.split(/^## /m)[0]).toContain('<a href="#meet-orbi">Meet Orbi</a>');
    expect(section).toContain(".github/assets/orbi.svg");
    expectAll(section.toLowerCase(), ["idle", "working", "done"]);
  });
});
