import { readFileSync } from "node:fs";
import { describe, expect, it } from "vite-plus/test";
import { isInteractive } from "../src/terminal-mode.ts";

const values: readonly (boolean | undefined)[] = [true, false, undefined];

const cases = values.flatMap((stdin) =>
  values.map((stdout) => ({ stdin, stdout, expected: stdin === true && stdout === true })),
);

describe("isInteractive", () => {
  it.each(cases)("stdin=$stdin stdout=$stdout gives $expected", ({ stdin, stdout, expected }) => {
    expect(isInteractive(stdin, stdout)).toBe(expected);
  });

  it("is interactive only when both streams are terminals", () => {
    expect(cases).toHaveLength(9);
    expect(cases.filter((entry) => entry.expected)).toHaveLength(1);
  });
});

describe("terminal detection sources", () => {
  const sources = [
    ["src/agent.ts", readFileSync("src/agent.ts", "utf8")],
    ["src/configure.ts", readFileSync("src/configure.ts", "utf8")],
  ] as const;

  it.each(sources)("%s imports isInteractive from ./terminal-mode.ts", (_name, source) => {
    expect(source).toMatch(
      /import\s*\{[^}]*\bisInteractive\b[^}]*\}\s*from\s*"\.\/terminal-mode\.ts"/,
    );
  });

  it.each(sources)("%s does not read isTTY itself", (_name, source) => {
    expect(source).not.toContain(".isTTY");
  });
});
