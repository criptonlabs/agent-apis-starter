import { PassThrough, Writable } from "node:stream";
import { describe, expect, it, vi, beforeEach, afterEach } from "vite-plus/test";
import { createPrompts } from "../src/terminal.ts";

const ENTER = "\r";
const CTRL_C = "\u0003";

/** A terminal in memory: what is typed, what is shown, and each change of raw mode, in which the terminal shows nothing by itself. */
function fakeTerminal() {
  const rawModes: boolean[] = [];
  const shown: string[] = [];
  // Each text shown, and whether the terminal was in raw mode then.
  const writes: { readonly text: string; readonly raw: boolean | undefined }[] = [];
  const input = Object.assign(new PassThrough(), {
    isTTY: true,
    setRawMode: (mode: boolean): void => {
      rawModes.push(mode);
    },
  });
  const output = Object.assign(
    new Writable({
      write(chunk: Buffer, _encoding, done) {
        shown.push(chunk.toString());
        writes.push({ text: chunk.toString(), raw: rawModes.at(-1) });
        done();
      },
    }),
    { isTTY: true, columns: 80 },
  );
  return {
    input,
    prompts: createPrompts(input, output),
    press: (...keys: readonly string[]): void => {
      for (const key of keys) input.write(key);
    },
    type: (text: string): void => {
      for (const character of text) input.write(character);
    },
    isRaw: (): boolean | undefined => rawModes.at(-1),
    shown: (): string => shown.join(""),
    writes: (): readonly { readonly text: string; readonly raw: boolean | undefined }[] => writes,
  };
}

beforeEach(() => {
  vi.stubEnv("TERM", "xterm-256color");
  vi.spyOn(process, "stdin", "get").mockImplementation(() => {
    throw new Error("A test must not read the real terminal");
  });
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("A visible question that gets no answer", () => {
  it.each([
    { name: "Ctrl+C", end: (input: PassThrough) => input.write(CTRL_C) },
    { name: "the end of input", end: (input: PassThrough) => input.end() },
  ])("ends its line after $name", async ({ end }) => {
    const terminal = fakeTerminal();
    const answer = terminal.prompts.ask("Model: ");
    end(terminal.input);

    expect(await answer).toBeUndefined();
    expect(terminal.writes().at(-1)?.text).toBe("\n");
  });

  it("adds no line break of its own after an answer", async () => {
    const terminal = fakeTerminal();
    const answer = terminal.prompts.ask("Model: ");
    terminal.type("m");
    terminal.press(ENTER);

    expect(await answer).toBe("m");
    expect(
      terminal
        .writes()
        .map(({ text }) => text)
        .filter((text) => text === "\n"),
    ).toEqual([]);
  });
});

describe("A hidden question", () => {
  it("ends its line after the answer", async () => {
    const terminal = fakeTerminal();
    const answer = terminal.prompts.askHidden("Key: ");
    terminal.type("k");
    terminal.press(ENTER);

    expect(await answer).toBe("k");
    expect(terminal.writes().map(({ text }) => text)).toEqual(["Key: ", "\n"]);
  });
});
