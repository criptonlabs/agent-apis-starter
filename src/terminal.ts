import { createInterface } from "node:readline";
import { Writable } from "node:stream";
import type { Readable } from "node:stream";

/** Both questions answer undefined after Ctrl+C or the end of the input. */
export interface Prompts {
  ask(question: string): Promise<string | undefined>;
  /** Shows nothing of what is typed. */
  askHidden(question: string): Promise<string | undefined>;
}

/** Readline shows what is typed in `shown`, and restores the terminal when it closes. */
function readAnswer(
  input: Readable,
  shown: Writable,
  question: string,
): Promise<string | undefined> {
  return new Promise((resolve) => {
    // Readline would wait forever for an input that has already ended.
    if (input.readableEnded) return resolve(undefined);
    const readline = createInterface({ input, output: shown, terminal: true, historySize: 0 });
    readline.once("close", () => resolve(undefined));
    // Ignores Ctrl+Z, which makes the terminal show what is typed next, even a key.
    readline.on("SIGTSTP", () => {});
    // Not the "line" event: at the end of the input it gives a half-typed answer.
    readline.question(question, (answer) => {
      resolve(answer);
      readline.close();
    });
  });
}

export function createPrompts(input: Readable, output: Writable): Prompts {
  return {
    async ask(question) {
      const answer = await readAnswer(input, output, question);
      if (answer === undefined) output.write("\n");
      return answer;
    },

    async askHidden(question) {
      const nowhere = new Writable({ write: (_chunk, _encoding, done) => done() });
      const answer = readAnswer(input, nowhere, "");
      // Only now: the terminal has already stopped showing what is typed.
      output.write(question);
      const key = await answer;
      output.write("\n");
      return key;
    },
  };
}
