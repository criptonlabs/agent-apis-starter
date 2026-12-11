import { once } from "node:events";
import { PassThrough, Writable } from "node:stream";
import { setTimeout as delay, setImmediate as nextTurn } from "node:timers/promises";
import { stripVTControlCharacters } from "node:util";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { createPrompts } from "../src/terminal.ts";

const QUESTION = "LLM_API_KEY (not shown while you type): ";
const FAKE_KEY = "made-up-key";
const ENTER = "\r";
const BACKSPACE = "\u007f";
const CTRL_C = "\u0003";
const CTRL_D = "\u0004";
const CTRL_U = "\u0015";
const CTRL_Z = "\u001a";
const ARROW_UP = "\u001b[A";
const ARROW_LEFT = "\u001b[D";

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

/** What is shown apart from the question, cursor movements and line breaks. */
function shownBeyond(question: string, shown: string): string {
  return stripVTControlCharacters(shown)
    .replaceAll(question, "")
    .replace(/[\r\n]/g, "");
}

/** These end a question whatever is typed; Ctrl+D ends it only when nothing is. */
const ENDINGS = [
  { name: "Ctrl+C", interrupt: (input: PassThrough) => input.write(CTRL_C) },
  { name: "the end of input", interrupt: (input: PassThrough) => input.end() },
];
const INTERRUPTIONS = [
  ...ENDINGS,
  { name: "Ctrl+D", interrupt: (input: PassThrough) => input.write(CTRL_D) },
];
const KINDS = ["ask", "askHidden"] as const;

beforeEach(() => {
  // A "dumb" terminal, as some shells and editors set it, has no keys to correct with.
  vi.stubEnv("TERM", "xterm-256color");
  vi.spyOn(process, "stdin", "get").mockImplementation(() => {
    throw new Error("A test must not read the real terminal");
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe("Hidden question", () => {
  it("Key is typed hidden", async () => {
    const terminal = fakeTerminal();
    const answer = terminal.prompts.askHidden(QUESTION);
    await nextTurn();

    expect(terminal.shown()).toContain(QUESTION);
    expect(terminal.isRaw()).toBe(true);

    terminal.type(`wrong${CTRL_U}made-up-kx${BACKSPACE}ez${BACKSPACE}y`);
    await nextTurn();

    expect(shownBeyond(QUESTION, terminal.shown())).toBe("");

    terminal.press(ENTER);

    expect(await answer).toBe(FAKE_KEY);
    expect(shownBeyond(QUESTION, terminal.shown())).toBe("");
    expect(terminal.isRaw()).toBe(false);
  });

  it("hides a key that is corrected in the middle", async () => {
    const terminal = fakeTerminal();
    const answer = terminal.prompts.askHidden(QUESTION);
    terminal.type("made-upkey");
    terminal.press(ARROW_LEFT, ARROW_LEFT, ARROW_LEFT, "-", ENTER);

    expect(await answer).toBe(FAKE_KEY);
    expect(shownBeyond(QUESTION, terminal.shown())).toBe("");
  });

  it("hides a key that is pasted with its line break", async () => {
    const terminal = fakeTerminal();
    const answer = terminal.prompts.askHidden(QUESTION);
    terminal.press(`${FAKE_KEY}\r\n`);

    expect(await answer).toBe(FAKE_KEY);
    expect(shownBeyond(QUESTION, terminal.shown())).toBe("");
    expect(terminal.isRaw()).toBe(false);

    const next = terminal.prompts.ask("Next: ");
    terminal.press("1", ENTER);

    expect(await next).toBe("1");
    expect(terminal.shown()).not.toContain(FAKE_KEY);
  });

  it("answers an empty text to Enter alone", async () => {
    const terminal = fakeTerminal();
    const answer = terminal.prompts.askHidden(QUESTION);
    terminal.press(ENTER);

    expect(await answer).toBe("");
  });

  it("is not brought back by the next questions", async () => {
    const terminal = fakeTerminal();
    const key = terminal.prompts.askHidden(QUESTION);
    terminal.press(FAKE_KEY, ENTER);

    expect(await key).toBe(FAKE_KEY);

    for (const kind of KINDS) {
      const next = terminal.prompts[kind]("Next: ");
      terminal.press(ARROW_UP, ENTER);

      expect(await next).toBe("");
    }
    expect(terminal.shown()).not.toContain(FAKE_KEY);
  });
});

describe("Terminal state", () => {
  it("shows the hidden question only once the terminal has stopped showing what is typed", async () => {
    const terminal = fakeTerminal();
    const answer = terminal.prompts.askHidden(QUESTION);
    await nextTurn();
    terminal.press(FAKE_KEY, ENTER);

    expect(await answer).toBe(FAKE_KEY);
    expect(terminal.writes().filter(({ text }) => text.includes(QUESTION))).toEqual([
      { text: QUESTION, raw: true },
    ]);
  });

  it.each(KINDS)("ignores Ctrl+Z while a question is open: %s", async (kind) => {
    // Without this, readline would stop the whole process.
    const kill = vi.spyOn(process, "kill").mockImplementation(() => true);
    const terminal = fakeTerminal();
    const answer = terminal.prompts[kind](QUESTION);
    terminal.type("made-");
    terminal.press(CTRL_Z);
    await nextTurn();

    expect(terminal.isRaw()).toBe(true);

    terminal.type("up-key");
    terminal.press(ENTER);

    expect(await answer).toBe(FAKE_KEY);
    expect(kill).not.toHaveBeenCalled();
    expect(terminal.isRaw()).toBe(false);
  });
});

describe("Visible question", () => {
  it("shows the question and what is typed, and answers the corrected text", async () => {
    const terminal = fakeTerminal();
    const answer = terminal.prompts.ask("LLM_MODEL: ");
    terminal.type(`new/modex${BACKSPACE}l${ENTER}`);

    expect(await answer).toBe("new/model");
    expect(terminal.shown()).toContain("LLM_MODEL: ");
    expect(shownBeyond("LLM_MODEL: ", terminal.shown())).toContain("new/mode");
    expect(terminal.isRaw()).toBe(false);
  });

  it("answers several questions in turn", async () => {
    const terminal = fakeTerminal();
    const answers: (string | undefined)[] = [];
    for (const [kind, text] of [
      ["ask", "1"],
      ["askHidden", FAKE_KEY],
      ["ask", "new/model"],
    ] as const) {
      const answer = terminal.prompts[kind]("Next: ");
      terminal.press(text, ENTER);
      answers.push(await answer);
    }

    expect(answers).toEqual(["1", FAKE_KEY, "new/model"]);
    expect(terminal.isRaw()).toBe(false);
  });
});

describe("No answer", () => {
  it("Interrupted set-up", async () => {
    for (const kind of KINDS) {
      for (const { name, interrupt } of INTERRUPTIONS) {
        const terminal = fakeTerminal();
        const answer = terminal.prompts[kind](QUESTION);
        await nextTurn();
        const rawWhenAsked = terminal.isRaw();
        interrupt(terminal.input);
        const seen = { kind, name, answer: await answer, rawWhenAsked, rawAfter: terminal.isRaw() };

        expect(seen).toEqual({
          kind,
          name,
          answer: undefined,
          rawWhenAsked: true,
          rawAfter: false,
        });
      }
    }
  });

  it.each(KINDS.flatMap((kind) => ENDINGS.map((ending) => ({ kind, ...ending }))))(
    "drops a half-typed answer: $kind, $name",
    async ({ kind, interrupt }) => {
      const terminal = fakeTerminal();
      const answer = terminal.prompts[kind](QUESTION);
      terminal.press("made-up");
      await nextTurn();
      interrupt(terminal.input);

      expect(await answer).toBeUndefined();
      expect(terminal.isRaw()).toBe(false);
    },
  );

  it.each(ENDINGS)("shows nothing of a half-typed key: $name", async ({ interrupt }) => {
    const terminal = fakeTerminal();
    const answer = terminal.prompts.askHidden(QUESTION);
    terminal.press("made-up");
    await nextTurn();
    interrupt(terminal.input);

    expect(await answer).toBeUndefined();
    expect(shownBeyond(QUESTION, terminal.shown())).toBe("");
  });

  it.each(KINDS)("answers at once on an input that has already ended: %s", async (kind) => {
    const terminal = fakeTerminal();
    terminal.input.end();
    terminal.input.resume();
    await once(terminal.input, "end");
    const answer = terminal.prompts[kind](QUESTION);
    const waited = delay(200).then(() => "still waiting");

    expect(await Promise.race([answer, waited])).toBeUndefined();
    expect(terminal.isRaw()).not.toBe(true);
  });

  it("has none when the input ends after an answer", async () => {
    const terminal = fakeTerminal();
    const first = terminal.prompts.ask("First: ");
    terminal.press("1", ENTER);
    terminal.input.end();

    expect(await first).toBe("1");
    expect(await terminal.prompts.askHidden(QUESTION)).toBeUndefined();
    expect(terminal.isRaw()).toBe(false);
  });
});
