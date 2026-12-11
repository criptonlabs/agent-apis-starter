import { PassThrough } from "node:stream";
import { setTimeout as delay } from "node:timers/promises";
import { describe, expect, it } from "vite-plus/test";
import { CANCELLED } from "../src/ui/keys.ts";
import { lineReader } from "../src/ui/line-reader.ts";

/** What a read gave within `ms`, or `TIMED_OUT`, so a lost line fails instead of hanging. */
const TIMED_OUT = "timed out" as const;
async function within<T>(read: Promise<T>, ms = 500): Promise<T | typeof TIMED_OUT> {
  return Promise.race([read, delay<typeof TIMED_OUT>(ms, TIMED_OUT)]);
}

describe("[5.4a] The line reader keeps the line after a cancel (D2)", () => {
  it("[5.4a] a read cancelled with cancel(), then a piped line, then a second read that gets that line", async () => {
    const input = new PassThrough();
    const reader = lineReader(input, new AbortController().signal);
    const first = reader.next();
    reader.cancel();

    expect(await within(first)).toBe(CANCELLED);
    input.write("hello\n");
    expect(await within(reader.next())).toBe("hello");
    reader.close();
  });

  it("[5.4a] a read cancelled with cancel(), then a second read open before the piped line, gets that line", async () => {
    const input = new PassThrough();
    const reader = lineReader(input, new AbortController().signal);
    const first = reader.next();
    reader.cancel();

    expect(await within(first)).toBe(CANCELLED);
    const second = reader.next();
    input.write("hello\n");
    expect(await within(second)).toBe("hello");
    reader.close();
  });
});
