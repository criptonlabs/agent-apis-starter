import { constants, open, readFile, rename, rm } from "node:fs/promises";
import type { FileHandle } from "node:fs/promises";

export interface EnvFiles {
  /** The text of `.env`; undefined with no file; "invalid" when it is not a regular UTF-8 text file. */
  readEnv(): Promise<{ readonly text: string } | undefined | "invalid">;
  readExample(): Promise<string | undefined>;
  /** "leftover": a `.env.new` was already there, and nothing was touched. */
  saveEnv(text: string): Promise<"saved" | "leftover">;
  /** Lets only the owner read `.env`. */
  protectEnv(): Promise<void>;
}

const OWNER_ONLY = 0o600;

// Never through a link, whose target is another file; O_NONBLOCK keeps a named pipe from waiting.
const NO_LINK = constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK;

export function hasCode(error: unknown, code: string): boolean {
  return error instanceof Error && "code" in error && error.code === code;
}

/** What the promise gives, or undefined when it fails with that error code. */
async function unless<T>(code: string, promise: Promise<T>): Promise<T | undefined> {
  try {
    return await promise;
  } catch (error) {
    if (hasCode(error, code)) return undefined;
    throw error;
  }
}

/** Keeps a byte order mark, so that it is written back. */
function decodeText(bytes: Uint8Array): { readonly text: string } | "invalid" {
  try {
    return { text: new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes) };
  } catch {
    return "invalid";
  }
}

/** `.env` opened for reading: undefined with no file, "invalid" for a link. */
async function openEnv(): Promise<FileHandle | undefined | "invalid"> {
  try {
    return await open(".env", NO_LINK);
  } catch (error) {
    if (hasCode(error, "ENOENT")) return undefined;
    if (hasCode(error, "ELOOP")) return "invalid";
    throw error;
  }
}

async function writeAndClose(file: FileHandle, text: string): Promise<void> {
  try {
    // The umask can take permissions away from a new file.
    await file.chmod(OWNER_ONLY);
    await file.writeFile(text);
    await file.sync();
  } finally {
    await file.close();
  }
}

export const envFiles: EnvFiles = {
  async readEnv() {
    const file = await openEnv();
    if (file === undefined || file === "invalid") return file;
    try {
      const stats = await file.stat();
      return stats.isFile() ? decodeText(await file.readFile()) : "invalid";
    } finally {
      await file.close();
    }
  },

  readExample() {
    return unless("ENOENT", readFile(".env.example", "utf8"));
  },

  // A rename replaces .env in one step: a failure before it leaves the old file whole.
  async saveEnv(text) {
    // "x" refuses a file that is already there: it may hold the key of another run.
    const file = await unless("EEXIST", open(".env.new", "wx", OWNER_ONLY));
    if (file === undefined) return "leftover";
    try {
      await writeAndClose(file, text);
      await rename(".env.new", ".env");
    } catch (error) {
      await rm(".env.new");
      throw error;
    }
    return "saved";
  },

  async protectEnv() {
    const file = await open(".env", NO_LINK);
    try {
      await file.chmod(OWNER_ONLY);
    } finally {
      await file.close();
    }
  },
};
