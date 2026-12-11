import { createInterface } from "node:readline";
import type { Readable } from "node:stream";
import { CANCELLED } from "./keys.ts";
import type { LineRead } from "./keys.ts";

/** The lines of the input, read one at a time; one reader serves every prompt of a run. */
export interface LineReader {
  /** The styled view's prompt is written first; the plain view prints its prompts itself. */
  next(prompt?: string): Promise<LineRead>;
  /** Ends the open read with `CANCELLED`; nothing when no read is open. */
  cancel(): void;
  close(): void;
}

/**
 * The reader of the input's lines; a stop ends the input for the read that waits and for every later
 * one. A read that a cancel or a stop ends leaves its `lines.next()` in flight, and the next read
 * reuses it, so the line it gets is never lost (D2): a cancel settles only the read's own wait.
 */
export function lineReader(input: Readable, stop: AbortSignal): LineReader {
  const rl = createInterface({ input, terminal: false });
  const lines = rl[Symbol.asyncIterator]();
  const stopped = new Promise<undefined>((resolve) => {
    stop.addEventListener("abort", () => resolve(undefined), { once: true });
  });
  let inFlight: Promise<IteratorResult<string>> | undefined;
  let cancelOpen: (() => void) | undefined;
  const pendingLine = (): Promise<IteratorResult<string>> => {
    if (inFlight !== undefined) return inFlight;
    const read = lines.next();
    inFlight = read;
    // A failed read is not kept: the read that waits for it gets the failure, and a later one asks again.
    read.catch(() => {
      if (inFlight === read) inFlight = undefined;
    });
    return read;
  };
  const next = async (): Promise<LineRead> => {
    if (stop.aborted) return undefined;
    const read = pendingLine();
    const cancelled = new Promise<typeof CANCELLED>((resolve) => {
      cancelOpen = () => resolve(CANCELLED);
    });
    try {
      const result = await Promise.race([read, stopped, cancelled]);
      if (result === CANCELLED || result === undefined) return result;
      inFlight = undefined;
      return result.done === true ? undefined : result.value;
    } finally {
      cancelOpen = undefined;
    }
  };
  return {
    next,
    cancel: () => cancelOpen?.(),
    close: () => rl.close(),
  };
}
