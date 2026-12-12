import { constants, mkdir, open, rename, rm } from "node:fs/promises";
import type { FileHandle } from "node:fs/promises";
import type { CatalogCache, CatalogCacheEntry } from "../networks/catalog.ts";

/** The largest cache file read; a served JWS is at most about 350 KB (design D4). */
const MAX_BYTES = 524_288;

// Never through a link, whose target is another file; O_NONBLOCK keeps a named pipe from waiting.
const READ_NO_LINK = constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK;

// A symbolic link at `.new` fails with ELOOP and a named pipe with no reader with ENXIO. No O_EXCL,
// so a stale `.new` never blocks a later write; no O_TRUNC, so no byte changes before the link check.
const WRITE_NO_LINK =
  constants.O_WRONLY | constants.O_CREAT | constants.O_NOFOLLOW | constants.O_NONBLOCK;

const OWNER_ONLY = 0o600;
const OWNER_ONLY_FOLDER = 0o700;

async function openCacheFile(): Promise<FileHandle | null> {
  try {
    return await open(".cache/question-catalog.json", READ_NO_LINK);
  } catch {
    return null;
  }
}

/** At most `limit + 1` bytes from the start, so that a longer file shows as too long. */
async function readAtMost(file: FileHandle, limit: number): Promise<Uint8Array> {
  const buffer = new Uint8Array(limit + 1);
  let total = 0;
  while (total < buffer.length) {
    const { bytesRead } = await file.read(buffer, total, buffer.length - total, total);
    if (bytesRead === 0) break;
    total += bytesRead;
  }
  return buffer.subarray(0, total);
}

/** The file's bytes when it is a regular file within the cap; null otherwise. */
async function boundedBytes(file: FileHandle): Promise<Uint8Array | null> {
  const stats = await file.stat();
  if (!stats.isFile() || stats.size > MAX_BYTES) return null;
  const bytes = await readAtMost(file, MAX_BYTES);
  return bytes.length > MAX_BYTES ? null : bytes;
}

function parsedJson(bytes: Uint8Array): unknown {
  try {
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    return undefined;
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Own members exactly `etag` and `jws`; an own `__proto__` member from JSON.parse counts as a third. */
function hasExactMembers(value: Record<string, unknown>): boolean {
  const keys = Object.keys(value);
  return keys.length === 2 && Object.hasOwn(value, "etag") && Object.hasOwn(value, "jws");
}

/** The entry when the value has exactly the cache shape; null for anything else. */
function entryOf(value: unknown): CatalogCacheEntry | null {
  if (!isPlainObject(value) || !hasExactMembers(value)) return null;
  const { etag, jws } = value;
  if (typeof jws !== "string") return null;
  if (etag !== null && typeof etag !== "string") return null;
  return { etag, jws };
}

async function readEntry(): Promise<CatalogCacheEntry | null> {
  const file = await openCacheFile();
  if (file === null) return null;
  try {
    const bytes = await boundedBytes(file);
    return bytes === null ? null : entryOf(parsedJson(bytes));
  } catch {
    return null;
  } finally {
    await closeQuietly(file);
  }
}

/** Closes a handle whose outcome is already decided; a failing close changes nothing. */
async function closeQuietly(file: FileHandle): Promise<void> {
  try {
    await file.close();
  } catch {
    // The read result or the write's first error stands.
  }
}

/** True only for a regular file with one link: a hard link at `.new` names another file too. */
async function isOwnRegularFile(file: FileHandle): Promise<boolean> {
  try {
    const stats = await file.stat();
    return stats.isFile() && stats.nlink === 1;
  } catch {
    return false;
  }
}

/** The `.new` handle when it is ours to write; otherwise it is closed, left in place, and refused. */
async function openNewFile(): Promise<FileHandle> {
  const file = await open(".cache/question-catalog.json.new", WRITE_NO_LINK, OWNER_ONLY);
  if (await isOwnRegularFile(file)) return file;
  await closeQuietly(file);
  throw new Error("The cache file .new is not a regular file with one link.");
}

/** Replaces the whole content, then closes; on a failure the first error is the one that rejects. */
async function fillAndClose(file: FileHandle, text: string): Promise<void> {
  try {
    await file.truncate(0);
    await file.writeFile(text);
  } catch (error) {
    await closeQuietly(file);
    throw error;
  }
  await file.close();
}

/** Removes a leftover `.new`; a failure here never hides the error that led to it. */
async function removeNewFile(): Promise<void> {
  try {
    await rm(".cache/question-catalog.json.new", { force: true });
  } catch {
    // Best effort only.
  }
}

// A rename replaces the cache file in one step: a failure before it leaves the old file whole.
async function writeEntry(entry: CatalogCacheEntry): Promise<void> {
  await mkdir(".cache", { recursive: true, mode: OWNER_ONLY_FOLDER });
  // Outside the try: a `.new` that is a link or a named pipe is not ours, so it stays as it is.
  const file = await openNewFile();
  try {
    await fillAndClose(file, JSON.stringify({ etag: entry.etag, jws: entry.jws }));
    await rename(".cache/question-catalog.json.new", ".cache/question-catalog.json");
  } catch (error) {
    await removeNewFile();
    throw error;
  }
}

/** The last accepted catalog in `.cache/question-catalog.json` below the working directory (D4). */
export function fileCatalogCache(): CatalogCache {
  return { read: readEntry, write: writeEntry };
}
