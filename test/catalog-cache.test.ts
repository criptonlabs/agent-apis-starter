import { execFileSync } from "node:child_process";
import {
  link,
  lstat,
  mkdir,
  mkdtemp,
  open,
  readFile,
  readdir,
  readlink,
  realpath,
  rm,
  symlink,
  writeFile,
  constants,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const PROJECT = process.cwd();
const FILE = ".cache/question-catalog.json";
const NEW_FILE = ".cache/question-catalog.json.new";
const CAP = 524_288;
const ENTRY = { etag: '"abc"', jws: "header.payload.signature" };

/** The module under test is imported inside each test, so a missing module fails each test alike. */
async function fileCache() {
  const { fileCatalogCache } = await import("../src/catalog/cache-file.ts");
  return fileCatalogCache();
}

const ownFolders: string[] = [];

/** Files can be used only after this has proved that the current folder is a new and empty one. */
async function moveToNewFolder(): Promise<void> {
  const folder = await realpath(await mkdtemp(join(tmpdir(), "catalog-cache-")));
  ownFolders.push(folder);
  if (folder.startsWith(PROJECT)) throw new Error("the test folder is inside the project");
  process.chdir(folder);
  const names = await readdir(".");
  if (process.cwd() !== folder || names.length > 0) throw new Error("not a new, empty folder");
}

beforeEach(moveToNewFolder);

// Never back to the project folder: a write that is still running would end there.
afterEach(async () => {
  for (const folder of ownFolders.splice(0)) await rm(folder, { recursive: true, force: true });
});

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

/** Names and contents only, for writes that may touch a folder's own time. */
async function treeOf(): Promise<readonly object[]> {
  const names = (await readdir(".", { recursive: true })).sort();
  return Promise.all(names.map(async (name) => ({ name, content: await contentOf(name) })));
}

function entryText(entry: object = ENTRY): string {
  return JSON.stringify(entry);
}

/** A valid entry text padded with spaces to exactly `size` bytes. */
function paddedTo(size: number): string {
  const text = entryText();
  return text + " ".repeat(size - Buffer.byteLength(text));
}

async function putCacheFile(text: string): Promise<void> {
  await mkdir(".cache", { recursive: true });
  await writeFile(FILE, text);
}

async function putLinkToValidEntry(): Promise<void> {
  await mkdir(".cache", { recursive: true });
  await writeFile("valid.json", entryText());
  await symlink("../valid.json", FILE);
}

async function putFolder(): Promise<void> {
  await mkdir(FILE, { recursive: true });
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

describe("Cache round trip", () => {
  it.each([
    { name: "with an entity tag", entry: { etag: '"abc"', jws: "a.b.c" } },
    { name: "with a null entity tag", entry: { etag: null, jws: "a.b.c" } },
  ])("writes and reads the same entry $name", async ({ entry }) => {
    const cache = await fileCache();

    await cache.write(entry);

    expect(await cache.read()).toEqual(entry);
    const stored: unknown = JSON.parse(await readFile(FILE, "utf8"));
    expect(Object.keys(stored as object).sort()).toEqual(["etag", "jws"]);
    expect(stored).toEqual(entry);
    expect(await readdir(".cache")).toEqual(["question-catalog.json"]);
  });

  it("reads no cache in an empty working directory", async () => {
    expect(await (await fileCache()).read()).toBeNull();
    expect(await folderState()).toEqual([]);
  });

  it("creates the cache folder with mode 0o700 under umask 0o022", async () => {
    const before = process.umask(0o022);
    try {
      await (await fileCache()).write(ENTRY);
    } finally {
      process.umask(before);
    }

    expect(((await lstat(".cache")).mode & 0o777).toString(8)).toBe("700");
  });
});

describe("Bad cache files read as none", () => {
  const badFiles: readonly { name: string; make: () => Promise<void> }[] = [
    { name: "a symbolic link to a valid entry", make: putLinkToValidEntry },
    { name: "a folder", make: putFolder },
    { name: "an empty file", make: () => putCacheFile("") },
    { name: "a file of 524,289 bytes", make: () => putCacheFile(paddedTo(CAP + 1)) },
    { name: "a file that is not JSON", make: () => putCacheFile("not json {") },
    { name: "a JSON array", make: () => putCacheFile(JSON.stringify([ENTRY])) },
    { name: "null", make: () => putCacheFile("null") },
    { name: "a third member", make: () => putCacheFile(entryText({ ...ENTRY, extra: 1 })) },
    {
      name: "an own __proto__ member",
      make: () => putCacheFile('{"__proto__":{"x":1},"etag":null,"jws":"x"}'),
    },
    { name: "no etag", make: () => putCacheFile(entryText({ jws: ENTRY.jws })) },
    { name: "no jws", make: () => putCacheFile(entryText({ etag: ENTRY.etag })) },
    { name: "a jws that is a number", make: () => putCacheFile(entryText({ etag: null, jws: 1 })) },
    {
      name: "an etag that is a number",
      make: () => putCacheFile(entryText({ etag: 1, jws: "x" })),
    },
  ];

  it.each(badFiles)("reads $name as no cache and changes nothing", async ({ make }) => {
    await make();
    const before = await folderState();

    expect(await (await fileCache()).read()).toBeNull();
    expect(await folderState()).toEqual(before);
  });

  it("reads a named pipe as no cache without waiting and changes nothing", async () => {
    await mkdir(".cache");
    if (makePipe(FILE) === "no mkfifo") return;
    const before = await folderState();

    const read = (await fileCache()).read();
    const result = await withinTwoSeconds(read);
    await releasePipe(FILE);

    expect(result).toBeNull();
    expect(await folderState()).toEqual(before);
  });

  it("reads a valid entry padded to exactly 524,288 bytes", async () => {
    await putCacheFile(paddedTo(CAP));
    expect((await lstat(FILE)).size).toBe(CAP);

    expect(await (await fileCache()).read()).toEqual(ENTRY);
  });
});

describe("Cache write never follows a link", () => {
  it("rejects when .new is a symbolic link and leaves its target alone", async () => {
    await mkdir(".cache");
    await writeFile("target.txt", "keep me");
    await symlink("../target.txt", NEW_FILE);
    const before = await treeOf();

    await expect((await fileCache()).write(ENTRY)).rejects.toBeInstanceOf(Error);

    expect(await readFile("target.txt", "utf8")).toBe("keep me");
    expect(await readlink(NEW_FILE)).toBe("../target.txt");
    expect(await treeOf()).toEqual(before);
  });

  it("rejects when .new is a symbolic link and keeps a valid cache file and the target", async () => {
    await putCacheFile(entryText());
    await writeFile("target.txt", "keep me");
    await symlink("../target.txt", NEW_FILE);
    const cacheBefore = await readFile(FILE, "hex");

    await expect((await fileCache()).write({ etag: null, jws: "x.y.z" })).rejects.toBeInstanceOf(
      Error,
    );

    expect(await readFile(FILE, "hex")).toBe(cacheBefore);
    expect(await readFile("target.txt", "utf8")).toBe("keep me");
    expect(await readlink(NEW_FILE)).toBe("../target.txt");
  });

  it(
    "rejects within one second when .new is a named pipe with no reader",
    { timeout: 5000 },
    async () => {
      await putCacheFile(entryText());
      if (makePipe(NEW_FILE) === "no mkfifo") return;
      const cacheBefore = await readFile(FILE, "hex");
      const before = await treeOf();

      const settled = (await fileCache()).write({ etag: null, jws: "x.y.z" }).then(
        () => "resolved" as const,
        (error: unknown) => error,
      );
      const late = new Promise<"hung">((resolve) => setTimeout(resolve, 1000, "hung"));
      const result = await Promise.race([settled, late]);
      await releasePipe(NEW_FILE);

      expect(result).toBeInstanceOf(Error);
      expect((await lstat(NEW_FILE)).isFIFO()).toBe(true);
      expect(await readFile(FILE, "hex")).toBe(cacheBefore);
      expect(await treeOf()).toEqual(before);
    },
  );

  it("rejects when .new is a hard link and leaves the victim file alone", async () => {
    await putCacheFile(entryText());
    await writeFile("victim.txt", "keep me");
    await link("victim.txt", NEW_FILE);

    await expect((await fileCache()).write({ etag: null, jws: "x.y.z" })).rejects.toBeInstanceOf(
      Error,
    );

    expect(await readFile("victim.txt", "utf8")).toBe("keep me");
  });

  it("rejects when .new is a named pipe with a reader and leaves the pipe alone", async () => {
    await putCacheFile(entryText());
    if (makePipe(NEW_FILE) === "no mkfifo") return;
    const cacheBefore = await readFile(FILE, "hex");
    const reader = await open(NEW_FILE, constants.O_RDONLY | constants.O_NONBLOCK);
    try {
      await expect((await fileCache()).write({ etag: null, jws: "x.y.z" })).rejects.toBeInstanceOf(
        Error,
      );
    } finally {
      await reader.close();
    }

    expect((await lstat(NEW_FILE)).isFIFO()).toBe(true);
    expect(await readFile(FILE, "hex")).toBe(cacheBefore);
  });

  it("replaces a longer stale .new file with exactly the new entry", async () => {
    await mkdir(".cache");
    await writeFile(NEW_FILE, `${entryText({ etag: null, jws: "x".repeat(4096) })}   `);

    await (await fileCache()).write(ENTRY);

    expect(await (await fileCache()).read()).toEqual(ENTRY);
    expect(await readFile(FILE, "utf8")).toBe(JSON.stringify(ENTRY));
  });

  it("writes the cache file with mode 0o600 under umask 0o022", async () => {
    const before = process.umask(0o022);
    try {
      await (await fileCache()).write(ENTRY);
    } finally {
      process.umask(before);
    }

    expect(((await lstat(FILE)).mode & 0o777).toString(8)).toBe("600");
  });

  it("rejects when .cache is a regular file and changes nothing", async () => {
    await writeFile(".cache", "not a folder");
    const before = await folderState();

    await expect((await fileCache()).write(ENTRY)).rejects.toBeInstanceOf(Error);

    expect(await folderState()).toEqual(before);
  });

  it("rejects when the rename fails and leaves no .new file", async () => {
    await mkdir(FILE, { recursive: true });
    await writeFile(`${FILE}/inside.txt`, "x");
    const before = await treeOf();

    await expect((await fileCache()).write(ENTRY)).rejects.toBeInstanceOf(Error);

    expect(await readdir(".cache")).toEqual(["question-catalog.json"]);
    expect(await treeOf()).toEqual(before);
  });
});

describe("A close failure never hides the real outcome", () => {
  afterEach(() => {
    vi.doUnmock("node:fs/promises");
    vi.resetModules();
  });

  function failure(code: string): Error {
    return Object.assign(new Error(code), { code });
  }

  /** Loads the module with `open` returning handles whose `close` rejects with EIO. */
  async function cacheWithBadClose(options: { writeFails: boolean }) {
    const actual = await vi.importActual<typeof import("node:fs/promises")>("node:fs/promises");
    vi.resetModules();
    vi.doMock("node:fs/promises", () => ({
      ...actual,
      open: async (...args: Parameters<typeof actual.open>) => {
        const handle = await actual.open(...args);
        const realClose = handle.close.bind(handle);
        handle.close = async () => {
          await realClose();
          throw failure("EIO");
        };
        if (options.writeFails) {
          const nospace = async () => {
            throw failure("ENOSPC");
          };
          handle.writeFile = nospace;
          handle.write = nospace as unknown as typeof handle.write;
        }
        return handle;
      },
    }));
    return fileCache();
  }

  it("never rejects a read when close rejects with EIO", async () => {
    await putCacheFile(entryText());
    const cache = await cacheWithBadClose({ writeFails: false });

    const result = await cache.read().then(
      (value) => ({ value }),
      (error: unknown) => ({ error }),
    );

    expect(result).not.toHaveProperty("error");
  });

  it("rejects a write with the original ENOSPC when close rejects with EIO", async () => {
    const cache = await cacheWithBadClose({ writeFails: true });

    const error: unknown = await cache.write(ENTRY).then(
      () => undefined,
      (caught: unknown) => caught,
    );

    expect(error).toBeInstanceOf(Error);
    expect((error as NodeJS.ErrnoException).code).toBe("ENOSPC");
  });
});

describe("Cache ignored by git", () => {
  it("has a .cache/ line in .gitignore", async () => {
    const text = await readFile(join(PROJECT, ".gitignore"), "utf8");

    expect(text.split(/\r?\n/)).toContain(".cache/");
  });
});
