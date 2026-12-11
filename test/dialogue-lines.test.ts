import { describe, expect, it } from "vite-plus/test";
import { COMMAND_NAMES, classifyLine, optionNumber } from "../src/dialogue/lines.ts";
import type { Command } from "../src/dialogue/lines.ts";

const ESC = "\u001b";

/** The five commands, in the order of every list (D6, D-OP6). */
const COMMANDS: readonly (readonly [Command, string])[] = [
  ["help", "/help"],
  ["topics", "/topics"],
  ["cancel", "/cancel"],
  ["back", "/back"],
  ["exit", "/exit"],
];

const FORMER_ALIASES = ["/ayuda", "/temas", "/salir", "/cancelar", "/atras"];

describe("COMMAND_NAMES", () => {
  it("holds the five English names, in the order help, topics, cancel, back, exit", () => {
    expect(Object.entries(COMMAND_NAMES)).toEqual(
      COMMANDS.map(([command, name]) => [command, name]),
    );
  });
});

describe("classifyLine: commands", () => {
  it.each(COMMANDS)(
    "%s: the exact name is the command at the chat and at a prompt",
    (command, name) => {
      for (const at of ["chat", "prompt"] as const) {
        expect(classifyLine(name, at)).toEqual({ kind: "command", command });
      }
    },
  );

  it.each(COMMANDS)("%s: any case and spaces around are the same command", (command, name) => {
    const mixed = `${name.slice(0, 2).toUpperCase()}${name.slice(2)}`;
    for (const line of [name.toUpperCase(), `  ${name}  `, `\t${mixed} `]) {
      expect(classifyLine(line, "chat")).toEqual({ kind: "command", command });
      expect(classifyLine(line, "prompt")).toEqual({ kind: "command", command });
    }
  });

  it.each(FORMER_ALIASES)("%s at the chat is an unknown command", (alias) => {
    expect(classifyLine(alias, "chat")).toEqual({ kind: "unknownCommand" });
    expect(classifyLine(alias.toUpperCase(), "chat")).toEqual({ kind: "unknownCommand" });
  });

  it.each(FORMER_ALIASES)("%s at a prompt is a value", (alias) => {
    expect(classifyLine(alias, "prompt")).toEqual({ kind: "text", text: alias });
  });

  it.each(["/", "/x", "/fee now", "/help me", "/helpx", "//help", "/ help"])(
    "%s is no command: unknown at the chat, a value at a prompt",
    (line) => {
      expect(classifyLine(line, "chat")).toEqual({ kind: "unknownCommand" });
      expect(classifyLine(line, "prompt")).toEqual({ kind: "text", text: line });
    },
  );
});

describe("classifyLine: blank and ESC", () => {
  it.each(["", " ", "   ", "\t"])("%j is blank at the chat and at a prompt", (line) => {
    expect(classifyLine(line, "chat")).toEqual({ kind: "blank" });
    expect(classifyLine(line, "prompt")).toEqual({ kind: "blank" });
  });

  it.each([ESC, ` ${ESC} `, `${ESC}\t`])(
    "a line that is only ESC after trimming is escape",
    (line) => {
      expect(classifyLine(line, "chat")).toEqual({ kind: "escape" });
      expect(classifyLine(line, "prompt")).toEqual({ kind: "escape" });
    },
  );

  it.each([`${ESC}[A`, `${ESC}x`, `${ESC}${ESC}`, `a${ESC}`])(
    "ESC with other characters (an arrow key) is a value at a prompt",
    (line) => {
      expect(classifyLine(line, "prompt")).toEqual({ kind: "text", text: line });
    },
  );

  it("ESC followed by text at the chat is a question with the raw text", () => {
    expect(classifyLine(`${ESC}[A`, "chat")).toEqual({ kind: "text", text: `${ESC}[A` });
  });
});

describe("classifyLine: greetings", () => {
  it.each([
    ["hola", "es"],
    ["buenas", "es"],
    ["hi", "en"],
    ["hello", "en"],
    ["hey", "en"],
    ["¡Hola!", "es"],
    ["¿hola?", "es"],
    ["¡Buenas!!", "es"],
    ["hey.,?!", "en"],
    ["hola?!.", "es"],
    ["¿Hello?!", "en"],
    ["HOLA", "es"],
    ["HEY.", "en"],
    ["Hello,", "en"],
    ["hi?", "en"],
    ["  hello!!!  ", "en"],
  ] as const)("%j is a greeting in %s at the chat", (line, language) => {
    expect(classifyLine(line, "chat")).toEqual({ kind: "greeting", language });
  });

  it.each([
    "hello there",
    "hola amigo",
    "hi!x",
    "h ello",
    "holas",
    "say hi",
    "¡hola mundo!",
    "¡¡hola",
    "¿¡hola",
    "hola¡",
    ".hola",
  ])("%j is no greeting", (line) => {
    expect(classifyLine(line, "chat")).toEqual({ kind: "text", text: line });
  });

  it.each(["hola", "¡Hola!", "HEY.", "hello"])(
    "%j at a prompt is a value, never a greeting",
    (line) => {
      expect(classifyLine(line, "prompt")).toEqual({ kind: "text", text: line });
    },
  );

  it("a question at the chat is text", () => {
    expect(classifyLine("What is the XRPL fee?", "chat")).toEqual({
      kind: "text",
      text: "What is the XRPL fee?",
    });
  });
});

describe("classifyLine: trimmed to classify; text raw at the chat, trimmed at a prompt", () => {
  it("a chat question keeps its surrounding spaces", () => {
    expect(classifyLine("  What is the XRPL fee?\t", "chat")).toEqual({
      kind: "text",
      text: "  What is the XRPL fee?\t",
    });
  });

  it("a prompt value is trimmed", () => {
    expect(classifyLine("  rHb9CJAWyB4rj91VRWn96DkukG4bwdtyTh\t", "prompt")).toEqual({
      kind: "text",
      text: "rHb9CJAWyB4rj91VRWn96DkukG4bwdtyTh",
    });
    expect(classifyLine(" /ayuda ", "prompt")).toEqual({ kind: "text", text: "/ayuda" });
    expect(classifyLine(" hola ", "prompt")).toEqual({ kind: "text", text: "hola" });
  });

  it("an unknown command and a greeting are found after trimming at the chat", () => {
    expect(classifyLine("  /fee now ", "chat")).toEqual({ kind: "unknownCommand" });
    expect(classifyLine("\t¡Hola! ", "chat")).toEqual({ kind: "greeting", language: "es" });
  });
});

describe("optionNumber", () => {
  it.each([
    ["1", 3, 1],
    ["2", 3, 2],
    ["3", 3, 3],
    ["9", 9, 9],
  ] as const)("%s of %i options is option %i", (line, count, number) => {
    expect(optionNumber(line, count)).toBe(number);
  });

  it.each([
    ["0", 3],
    ["-1", 3],
    ["1.0", 3],
    ["4", 3],
    ["10", 9],
    ["+1", 3],
    ["1e0", 3],
    ["x", 3],
    ["", 3],
    ["1", 0],
  ] as const)("%j of %i options is no option", (line, count) => {
    expect(optionNumber(line, count)).toBeUndefined();
  });
});

describe("classifyLine: lower-casing is ASCII only", () => {
  const KELVIN_BACK = "/bac\u212A";

  it("/bac with a Kelvin sign at a prompt is a value", () => {
    expect(classifyLine(KELVIN_BACK, "prompt")).toEqual({ kind: "text", text: KELVIN_BACK });
  });

  it("/bac with a Kelvin sign at the chat is an unknown command", () => {
    expect(classifyLine(KELVIN_BACK, "chat")).toEqual({ kind: "unknownCommand" });
  });
});

describe("classifyLine: linear time", () => {
  it("1,000,000 trailing marks followed by a letter are classified within 1 s", () => {
    const line = `${"!".repeat(1_000_000)}x`;
    const started = performance.now();
    const kind = classifyLine(line, "chat");
    const elapsed = performance.now() - started;

    expect(kind).toEqual({ kind: "text", text: line });
    expect(elapsed).toBeLessThan(1_000);
  });
});
