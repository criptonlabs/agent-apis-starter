import { execFileSync } from "node:child_process";
import {
  chmod,
  constants,
  link,
  lstat,
  mkdir,
  open,
  readFile,
  readdir,
  readlink,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { envFiles } from "../src/env-files.ts";
import { LLM_KEY_NAME } from "./helpers/llm-key.ts";

// The developer's own .env is in the project folder, so these tests can only use files in a new
// folder of their own. Any other path is refused, here and in the code under test: before the test
// is in its folder, after it has ended, and for a path that does not start in the current folder.
const guard = await vi.hoisted(async () => {
  const { resolve, sep } = await import("node:path");
  const { fileURLToPath } = await import("node:url");

  const state = {
    folder: undefined as string | undefined,
    refused: [] as string[],
    afterCall: (): void => {},
  };

  function pathOf(value: unknown): string | undefined {
    if (value instanceof URL) return fileURLToPath(value);
    return typeof value === "string" || Buffer.isBuffer(value) ? value.toString() : undefined;
  }

  function isAllowed(value: unknown): boolean {
    const path = pathOf(value);
    if (path === undefined) return true;
    return (
      state.folder !== undefined && `${resolve(path)}${sep}`.startsWith(`${state.folder}${sep}`)
    );
  }

  function checkPaths(name: string, args: readonly unknown[]): void {
    const count = /^(rename|copyFile|cp|link|symlink)/.test(name) ? 2 : 1;
    if (args.slice(0, count).every(isAllowed)) return;
    state.refused.push(name);
    throw new Error(`${name} was called with a path outside the test's folder`);
  }

  function guardedFunction(name: string, original: (...args: unknown[]) => unknown) {
    return (...args: unknown[]): unknown => {
      checkPaths(name, args);
      const result = original(...args);
      if (result instanceof Promise) return result.finally(() => state.afterCall());
      state.afterCall();
      return result;
    };
  }

  function guardedMember(name: string, value: unknown): unknown {
    if (name === "default" || name === "promises") return guardedModule(value as object);
    const isFunction = typeof value === "function" && /^[a-z]/.test(name);
    return isFunction ? guardedFunction(name, value as (...args: unknown[]) => unknown) : value;
  }

  function guardedModule(module: object): Record<string, unknown> {
    return Object.fromEntries(
      Object.entries(module).map(([name, value]) => [name, guardedMember(name, value)]),
    );
  }

  return { state, guardedModule };
});

vi.mock("node:fs", async (original) => guard.guardedModule(await original<object>()));
vi.mock("node:fs/promises", async (original) => guard.guardedModule(await original<object>()));

const unguarded = await vi.importActual<typeof import("node:fs")>("node:fs");

const PROJECT = process.cwd();
const BYTE_ORDER_MARK = "\ufeff";
const OLD_TEXT = "# My settings\nLLM_API_KEY=old-made-up-key\n";
const NEW_TEXT = "# My settings\nLLM_API_KEY=new-made-up-key\nLLM_MODEL=new/model\n";

const ownFolders: string[] = [];

/** Files can be used only after this has proved that the current folder is a new and empty one, and that the guard works. */
function moveToNewFolder(): void {
  guard.state.folder = undefined;
  expect(unguarded.realpathSync(tmpdir()).startsWith(PROJECT)).toBe(false);
  const folder = unguarded.realpathSync(unguarded.mkdtempSync(join(tmpdir(), "env-files-")));
  ownFolders.push(folder);
  process.chdir(folder);
  expect(process.cwd()).toBe(folder);
  expect(unguarded.readdirSync(".")).toEqual([]);
  expect(() => lstat(".")).toThrow("outside the test's folder");
  guard.state.refused.length = 0;
  guard.state.folder = folder;
}

// Never back to the project folder: a write that is still running would end there.
function endTest(): void {
  guard.state.folder = undefined;
  guard.state.afterCall = () => {};
  for (const folder of ownFolders.splice(0)) {
    unguarded.rmSync(folder, { recursive: true, force: true });
  }
  expect(guard.state.refused.splice(0)).toEqual([]);
}

beforeEach(moveToNewFolder);
afterEach(endTest);

async function modeOf(name: string): Promise<string> {
  return ((await lstat(name)).mode & 0o777).toString(8);
}

async function contentOf(name: string): Promise<string> {
  const stats = await lstat(name);
  if (stats.isSymbolicLink()) return readlink(name);
  return stats.isFile() ? readFile(name, "hex") : "";
}

/** Everything in the current folder: a file written again, even with the same text, differs. */
async function folderState(): Promise<readonly object[]> {
  const names = (await readdir(".", { recursive: true })).sort();
  return Promise.all(
    names.map(async (name) => {
      const { mode, ino, mtimeMs } = await lstat(name);
      return { name, mode, ino, mtimeMs, content: await contentOf(name) };
    }),
  );
}

async function withUmask<T>(umask: number, run: () => Promise<T>): Promise<T> {
  const before = process.umask(umask);
  try {
    return await run();
  } finally {
    process.umask(before);
  }
}

/** A named pipe made with `mkfifo`; "no mkfifo" where the command is not there, as on Windows. */
function makePipe(name: string): "made" | "no mkfifo" {
  try {
    execFileSync("mkfifo", [name], { stdio: "ignore" });
    return "made";
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return "no mkfifo";
    throw error;
  }
}

/** Opens the pipe for writing, which lets go a reader that waits for one; with no reader, nothing happens. */
async function releasePipe(name: string): Promise<void> {
  try {
    await (await open(name, constants.O_WRONLY | constants.O_NONBLOCK)).close();
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "ENXIO")) throw error;
  }
}

/** What the promise gives, or "still waiting" after two seconds, so that a wait fails instead of hanging. */
async function withinTwoSeconds<T>(promise: Promise<T>): Promise<T | "still waiting"> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<"still waiting">((resolve) => {
    timer = setTimeout(resolve, 2000, "still waiting");
  });
  try {
    return await Promise.race([promise, late]);
  } finally {
    clearTimeout(timer);
  }
}

describe("Reading .env", () => {
  it("finds no file", async () => {
    expect(await envFiles.readEnv()).toBeUndefined();
    expect(await folderState()).toEqual([]);
  });

  it.each([
    { name: "with nothing in it", text: "" },
    { name: "with mixed line ends and no final one", text: "# one\r\nA=1\n\nB=2" },
    { name: "with a byte order mark", text: `${BYTE_ORDER_MARK}A=1\r\n` },
    { name: "with other letters", text: "NAME=Zo\u00eb \u20ac \u{1f511}\n" },
  ])("reads a file $name", async ({ text }) => {
    await writeFile(".env", text);
    const before = await folderState();

    expect(await envFiles.readEnv()).toEqual({ text });
    expect(await folderState()).toEqual(before);
  });

  it("`.env` that is not a regular file", async () => {
    const kinds = [
      {
        name: "a link",
        make: async () => {
          await writeFile("target.env", OLD_TEXT);
          await symlink("target.env", ".env");
        },
      },
      { name: "a link to nothing", make: () => symlink("target.env", ".env") },
      { name: "a folder", make: () => mkdir(".env") },
      {
        name: "not UTF-8 text",
        make: () => writeFile(".env", Buffer.from("LLM_MODEL=Zo\u00eb\n", "latin1")),
      },
      {
        name: "UTF-16 text",
        make: () => writeFile(".env", Buffer.from(`${BYTE_ORDER_MARK}A=1\n`, "utf16le")),
      },
    ];

    for (const { name, make } of kinds) {
      moveToNewFolder();
      await make();
      const before = await folderState();

      expect({ name, read: await envFiles.readEnv() }).toEqual({ name, read: "invalid" });
      expect(await folderState()).toEqual(before);
    }
  });
});

describe("A `.env` that is a named pipe", () => {
  it("is invalid at once, and is left in place", async ({ skip }) => {
    skip(makePipe(".env") === "no mkfifo", "mkfifo is not available, as on Windows");
    const before = await folderState();

    try {
      expect(await withinTwoSeconds(envFiles.readEnv())).toBe("invalid");
    } finally {
      await releasePipe(".env");
    }
    expect(await folderState()).toEqual(before);
    expect((await lstat(".env")).isFIFO()).toBe(true);
  });
});

describe("A folder that cannot be read", () => {
  // Permissions do not stop root, so these tests need another user.
  const isRoot = process.getuid?.() === 0;

  // By its full path: without permissions, "." cannot be looked up.
  async function withFolderMode<T>(mode: number, run: () => Promise<T>): Promise<T> {
    const folder = process.cwd();
    await chmod(folder, mode);
    try {
      return await run();
    } finally {
      await chmod(folder, 0o700);
    }
  }

  it.skipIf(isRoot)("reports an error for a .env that cannot be read, never no file", async () => {
    await writeFile(".env", OLD_TEXT);
    const before = await folderState();

    await withFolderMode(0o000, async () => {
      await expect(envFiles.readEnv()).rejects.toMatchObject({ code: "EACCES" });
      await expect(envFiles.readExample()).rejects.toMatchObject({ code: "EACCES" });
    });
    expect(await folderState()).toEqual(before);
  });

  it.skipIf(isRoot)(
    "reports an error when .env.new cannot be made, never a left file",
    async () => {
      await writeFile(".env", OLD_TEXT);
      const before = await folderState();

      await withFolderMode(0o500, async () => {
        await expect(envFiles.saveEnv(NEW_TEXT)).rejects.toMatchObject({ code: "EACCES" });
      });
      expect(await folderState()).toEqual(before);
    },
  );
});

describe("Reading .env.example", () => {
  it("reads the file", async () => {
    await writeFile(".env.example", `${LLM_KEY_NAME}=\r\nLLM_MODEL=\n`);

    expect(await envFiles.readExample()).toBe(`${LLM_KEY_NAME}=\r\nLLM_MODEL=\n`);
  });

  it("finds no file", async () => {
    await writeFile(".env", OLD_TEXT);

    expect(await envFiles.readExample()).toBeUndefined();
  });
});

describe("Saving .env", () => {
  const umasks = [
    { umask: 0o000, shown: "000" },
    { umask: 0o022, shown: "022" },
    { umask: 0o077, shown: "077" },
    { umask: 0o277, shown: "277" },
  ];

  it.each(umasks)("makes a new file with mode 600 and umask $shown", async ({ umask }) => {
    const saved = await withUmask(umask, () => envFiles.saveEnv(NEW_TEXT));

    expect(saved).toBe("saved");
    expect(await readdir(".")).toEqual([".env"]);
    expect(await modeOf(".env")).toBe("600");
    expect(await readFile(".env", "utf8")).toBe(NEW_TEXT);
  });

  it.each(umasks)("replaces a file with mode 644, umask $shown", async ({ umask }) => {
    await writeFile(".env", OLD_TEXT);
    await chmod(".env", 0o644);

    const saved = await withUmask(umask, () => envFiles.saveEnv(NEW_TEXT));

    expect(saved).toBe("saved");
    expect(await readdir(".")).toEqual([".env"]);
    expect(await modeOf(".env")).toBe("600");
    expect(await readFile(".env", "utf8")).toBe(NEW_TEXT);
  });

  it("replaces the file in one step, and never writes in the old one", async () => {
    await writeFile(".env", OLD_TEXT);
    await link(".env", "old.env");
    const seen = new Set<string>();
    guard.state.afterCall = () => {
      seen.add(unguarded.existsSync(".env") ? unguarded.readFileSync(".env", "utf8") : "no file");
    };

    await envFiles.saveEnv(NEW_TEXT);

    expect([...seen]).toEqual([OLD_TEXT, NEW_TEXT]);
    expect(await readFile("old.env", "utf8")).toBe(OLD_TEXT);
  });

  it("makes the new file readable by nobody else from the start", async () => {
    const modes = new Set<string>();
    guard.state.afterCall = () => {
      const stats = unguarded.lstatSync(".env.new", { throwIfNoEntry: false });
      if (stats !== undefined) modes.add((stats.mode & 0o777).toString(8));
    };

    await withUmask(0, () => envFiles.saveEnv(NEW_TEXT));

    expect([...modes]).toEqual(["600"]);
  });

  it("keeps every byte of what was read, a byte order mark included", async () => {
    const bytes = Buffer.from(`${BYTE_ORDER_MARK}# Zo\u00eb\r\nLLM_MODEL=one\n\n  B='x'\r\nC=2`);
    await writeFile(".env", bytes);
    const read = await envFiles.readEnv();

    expect(read).toEqual({ text: bytes.toString("utf8") });

    await envFiles.saveEnv((read as { readonly text: string }).text);

    expect((await readFile(".env")).toString("hex")).toBe(bytes.toString("hex"));
  });

  it("Write that fails", async () => {
    await writeFile(".env", OLD_TEXT);
    await writeFile(".env.new", `${LLM_KEY_NAME}=made-up-key-of-another-run\n`);
    const withLeftFile = await folderState();

    expect(await envFiles.saveEnv(NEW_TEXT)).toBe("leftover");
    expect(await folderState()).toEqual(withLeftFile);

    moveToNewFolder();
    await mkdir(".env");
    await writeFile(join(".env", "kept"), OLD_TEXT);
    const withFolder = await folderState();

    await expect(envFiles.saveEnv(NEW_TEXT)).rejects.toBeInstanceOf(Error);
    expect(await folderState()).toEqual(withFolder);
  });

  it.each([
    {
      name: "a file, with no .env",
      make: () => writeFile(".env.new", `${LLM_KEY_NAME}=made-up-key-of-another-run\n`),
    },
    { name: "an empty file", make: () => writeFile(".env.new", "") },
    {
      name: "a link",
      make: async () => {
        await writeFile("target.env", OLD_TEXT);
        await symlink("target.env", ".env.new");
      },
    },
    { name: "a link to nothing", make: () => symlink("target.env", ".env.new") },
    { name: "a folder", make: () => mkdir(".env.new") },
  ])("touches nothing when .env.new is already $name", async ({ make }) => {
    await make();
    const before = await folderState();

    expect(await envFiles.saveEnv(NEW_TEXT)).toBe("leftover");
    expect(await folderState()).toEqual(before);
  });
});

describe("Protecting .env", () => {
  it.each(["644", "666", "400", "600"])("sets mode 600 on a file with mode %s", async (mode) => {
    await writeFile(".env", OLD_TEXT);
    await chmod(".env", Number.parseInt(mode, 8));

    await envFiles.protectEnv();

    expect(await modeOf(".env")).toBe("600");
    expect(await readdir(".")).toEqual([".env"]);
    expect(await readFile(".env", "utf8")).toBe(OLD_TEXT);
  });

  it.each([
    { name: "a file", target: "target.env" },
    { name: "a file in another folder", target: join("folder", "target.env") },
  ])("refuses a .env that is a link to $name, and leaves it as it is", async ({ target }) => {
    await mkdir("folder");
    await writeFile(target, OLD_TEXT);
    await chmod(target, 0o644);
    await symlink(target, ".env");
    const before = await folderState();

    await expect(envFiles.protectEnv()).rejects.toBeInstanceOf(Error);
    expect(await modeOf(target)).toBe("644");
    expect(await folderState()).toEqual(before);
  });
});

describe("A saved .env is flushed to disk", () => {
  it("syncs the new file once, before it replaces .env", async () => {
    const probe = await open("probe", "w");
    const handles = Object.getPrototypeOf(probe) as { sync: () => Promise<void> };
    await probe.close();
    const synced: string[] = [];
    const sync = vi.spyOn(handles, "sync").mockImplementation(async function (this: unknown) {
      synced.push((await readdir(".")).toSorted().join(","));
    });
    try {
      expect(await envFiles.saveEnv(NEW_TEXT)).toBe("saved");
    } finally {
      sync.mockRestore();
    }

    expect(synced).toEqual([".env.new,probe"]);
    expect(await readFile(".env", "utf8")).toBe(NEW_TEXT);
  });
});

/** The number of file descriptors that the process has open. */
const openDescriptors = (): number => unguarded.readdirSync("/dev/fd").length;

describe("Every opened .env is closed", () => {
  it.each([
    { name: "protectEnv", act: () => envFiles.protectEnv() },
    { name: "readEnv", act: () => envFiles.readEnv() },
  ])("$name closes the file it opened", async ({ act }) => {
    await writeFile(".env", OLD_TEXT);
    const before = openDescriptors();
    await act();

    expect(openDescriptors()).toBe(before);
  });
});
