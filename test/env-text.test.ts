import { parseEnv } from "node:util";
import { describe, expect, it } from "vite-plus/test";
import { setEnvValues } from "../src/env-text.ts";
import { LLM_KEY_NAME as KEY } from "./helpers/llm-key.ts";

const BYTE_ORDER_MARK = "\ufeff";
const NEW_MODEL = { LLM_MODEL: "new/model" };

function editedText(text: string, values: Readonly<Record<string, string>>): string {
  const edit = setEnvValues(text, values);
  if (!edit.ok) throw new Error(`refused because of ${edit.name}`);
  return edit.text;
}

/** What Node must read in the edited text: the new values, and every other one as it was. */
function expectedValues(text: string, values: Readonly<Record<string, string>>): object {
  return { ...parseEnv(text), ...values };
}

describe("setEnvValues", () => {
  it("Existing lines are kept", () => {
    const before = [
      `${BYTE_ORDER_MARK}# My settings, NOTE=1\r\n`,
      "\n",
      "# CRIPTON_TIER=pro\r\n",
      "  # CRIPTON_CREDITS_TOKEN=\n",
      `${KEY}=made-up-key # mine\r\n`,
      "LLM_MODEL_NOTES=kept\n",
      "MY_LLM_MODEL=kept\r\n",
      "\texport OTHER = 'a # b'  \n",
    ].join("");
    const after = [
      "\r\n",
      "# LLM_MODEL=commented\n",
      "a line with no value\r\n",
      'MULTI="one\ntwo"\n',
      " \t \n",
      "LAST=kept",
    ].join("");

    const edit = setEnvValues(`${before}LLM_MODEL=old/model${after}`, NEW_MODEL);

    expect(edit).toEqual({ ok: true, text: `${before}LLM_MODEL=new/model${after}` });
  });

  it("Value that needs quotes", () => {
    const text = [
      `# ${KEY}=\r\n`,
      "ONE='a # b'\r\n",
      `${KEY}=\r\n`,
      'TWO="it\'s"\n',
      "THREE=`a\"b'c`\n",
      "FOUR=plain # comment\n",
    ].join("");
    const keys = ['made#up"key', "made#up'key", "made#up`key", "made#up'\"key"];

    for (const key of keys) {
      const values = { LLM_API_KEY: key };

      expect(parseEnv(editedText(text, values))).toEqual(expectedValues(text, values));
    }
  });

  it("Value that cannot be stored", () => {
    const text = `${KEY}=old-key\nLLM_MODEL=old/model\n`;

    for (const key of ["made#up'\"`key", "made\rup"]) {
      expect(setEnvValues(text, { LLM_API_KEY: key })).toEqual({ ok: false, name: "LLM_API_KEY" });
      expect(setEnvValues(text, { ...NEW_MODEL, LLM_API_KEY: key })).toEqual({
        ok: false,
        name: "LLM_API_KEY",
      });
    }
  });

  it.each([
    { name: "no quotes for a plain value", value: "made-up-key", line: "made-up-key" },
    { name: "no quotes for an empty value", value: "", line: "" },
    { name: "no quotes for replacement signs", value: "a$&b$1$$c", line: "a$&b$1$$c" },
    { name: "no quotes for the three kinds", value: "a'b\"c`d", line: "a'b\"c`d" },
    { name: "single quotes", value: "a#b", line: "'a#b'" },
    { name: "double quotes", value: "a#b'c", line: '"a#b\'c"' },
    { name: "backticks", value: "a#b'c\"d", line: "`a#b'c\"d`" },
    { name: "backticks for a backslash and an n", value: "a#b'c\\nd", line: "`a#b'c\\nd`" },
  ])("writes $name", ({ value, line }) => {
    const text = editedText("A=1\nLLM_API_KEY=old\nB=2\n", { LLM_API_KEY: value });

    expect(text).toBe(`A=1\nLLM_API_KEY=${line}\nB=2\n`);
    expect(parseEnv(text)).toEqual({ A: "1", LLM_API_KEY: value, B: "2" });
  });

  it.each(
    ["LLM_MODEL", "LLM_API_KEY"].flatMap((name) =>
      ["", "  ", "\t"].map((indent) => ({ name, line: `${indent}export ${name}=` })),
    ),
  )("sets a value on an `export` line with none: $line", ({ name, line }) => {
    const value = name === "LLM_MODEL" ? "new/model" : "made-up-key";
    const text = editedText(`A=1\n${line}\r\nB=2\n`, { [name]: value });

    expect(text).toBe(`A=1\n${line}${value}\r\nB=2\n`);
  });

  it.each([
    { line: " \tLLM_MODEL \t= old ", edited: " \tLLM_MODEL \t=new/model" },
    { line: "export LLM_MODEL=old", edited: "export LLM_MODEL=new/model" },
    { line: "  export  LLM_MODEL = old", edited: "  export  LLM_MODEL =new/model" },
    { line: "\texport LLM_MODEL=old", edited: "\texport LLM_MODEL=new/model" },
  ])("keeps the indentation and `export` of the replaced line: $line", ({ line, edited }) => {
    const text = editedText(`A=1\n${line}\r\nB=2\n`, NEW_MODEL);

    expect(text).toBe(`A=1\n${edited}\r\nB=2\n`);
  });

  it.each([
    { name: "the only one", head: "A=1\n", line: "LLM_MODEL=old", tail: "\nB=2\n" },
    { name: "the first line", head: "", line: "LLM_MODEL=old", tail: "\r\nB=2\r\n" },
    { name: "with no final line break", head: "A=1\r\n", line: "LLM_MODEL=old", tail: "" },
    {
      name: "the last of two",
      head: "LLM_MODEL=first\n",
      line: "LLM_MODEL=second",
      tail: "\r\nB=2",
    },
    { name: "with spaces", head: "A=1\n", line: " \tLLM_MODEL \t= old ", tail: "\r\nB=2\n" },
    { name: "with `export`", head: "A=1\n", line: "export LLM_MODEL=old", tail: "\r\nB=2\n" },
    {
      name: "with `export` and spaces",
      head: "A=1\n",
      line: "  export  LLM_MODEL = old",
      tail: "\n",
    },
    { name: "with quotes", head: "A=1\n", line: "LLM_MODEL='old # one'", tail: "\n#\n" },
    { name: "after an empty one", head: "LLM_MODEL=\n", line: "LLM_MODEL=", tail: "\nB=2\n" },
    {
      name: "after a byte order mark and a comment",
      head: `${BYTE_ORDER_MARK}# LLM_MODEL=a\n`,
      line: "LLM_MODEL=old",
      tail: "\r\n",
    },
    {
      name: "after a byte order mark and the same name",
      head: `${BYTE_ORDER_MARK}LLM_MODEL=a\n`,
      line: "LLM_MODEL=old",
      tail: "\n",
    },
  ])("replaces only the active line: $name", ({ head, line, tail }) => {
    const before = `${head}${line}${tail}`;
    const text = editedText(before, NEW_MODEL);

    expect(text.startsWith(head)).toBe(true);
    expect(text.endsWith(tail)).toBe(true);
    expect(["LLM_MODEL=new/model", "exportLLM_MODEL=new/model"]).toContain(
      text.slice(head.length, text.length - tail.length).replace(/[ \t]/g, ""),
    );
    expect(parseEnv(text)).toEqual(expectedValues(before, NEW_MODEL));
  });

  it.each([
    { name: "absent", before: "A=1\r\nB=2\n" },
    { name: "only in a comment", before: "# LLM_MODEL=old\n  #LLM_MODEL=old\n" },
    { name: "part of a longer name", before: "LLM_MODEL_2=x\nMY_LLM_MODEL=y\n" },
    { name: "only in a value", before: "NOTE=LLM_MODEL=old\n" },
    { name: "on a line with no `=`", before: "LLM_MODEL\n" },
    { name: "only after a byte order mark", before: `${BYTE_ORDER_MARK}LLM_MODEL=old\nA=1\n` },
    { name: "absent, with no final line break", before: "A=1\nB=2" },
    { name: "absent, with Windows line ends and no final one", before: "A=1\r\nB=2" },
    { name: "absent, with a comment and no final line break", before: "A=1\n# end" },
    { name: "only after a byte order mark, with no break", before: `${BYTE_ORDER_MARK}LLM_MODEL=` },
    { name: "absent, with only a byte order mark", before: BYTE_ORDER_MARK },
  ])("adds a line at the end for a name that is $name", ({ before }) => {
    const text = editedText(before, NEW_MODEL);

    expect(text.startsWith(before)).toBe(true);
    expect(text.slice(before.length).trim()).toBe("LLM_MODEL=new/model");
    expect(parseEnv(text)).toEqual(expectedValues(before, NEW_MODEL));
  });

  it("adds every line to an empty text", () => {
    const text = editedText("", { LLM_BASE_URL: "", LLM_API_KEY: "made-up-key", ...NEW_MODEL });

    expect(text.replace(/\r?\n$/, "").split(/\r?\n/)).toEqual([
      "LLM_BASE_URL=",
      `${KEY}=made-up-key`,
      "LLM_MODEL=new/model",
    ]);
  });

  it("changes several values at once, and adds those that are missing", () => {
    const before = "LLM_MODEL=old\r\n# LLM_BASE_URL=\r\nLLM_API_KEY=old-key\nA=1\n";
    const kept = "LLM_MODEL=new/model\r\n# LLM_BASE_URL=\r\nLLM_API_KEY=\nA=1\n";
    const values = { ...NEW_MODEL, LLM_API_KEY: "", LLM_BASE_URL: "http://localhost:11434/v1" };
    const text = editedText(before, values);

    expect(text.startsWith(kept)).toBe(true);
    expect(text.slice(kept.length).trimEnd()).toBe("LLM_BASE_URL=http://localhost:11434/v1");
    expect(parseEnv(text)).toEqual(expectedValues(before, values));
  });

  it.each([
    { name: "holds a line like it", text: 'NOTE="one\nLLM_MODEL=inside\ntwo"\n' },
    {
      name: "holds a line like it, after the real one",
      text: "LLM_MODEL=a\nN='\nLLM_MODEL=b\n'\n",
    },
    { name: "is the old one and hides another name", text: 'LLM_MODEL="one\nHIDDEN=two"\n' },
  ])("refuses a text where a value of several lines $name", ({ text }) => {
    expect(setEnvValues(text, NEW_MODEL)).toEqual({ ok: false, name: "LLM_MODEL" });
  });

  it.each([
    { name: "a single quote before one", before: `${KEY}=\nA='1'\n`, key: "'made-up" },
    { name: "a double quote before one", before: `${KEY}=\nA="1"\nB=2\n`, key: '"made-up' },
    { name: "a backtick before one", before: `${KEY}=old\r\nA=\`1\`\r\n`, key: "`made-up" },
    { name: "a quote after an open one", before: `A='1\n${KEY}=\nB=2\n`, key: "made'up#" },
    { name: "a new line after an open one", before: 'A="1\nB=2', key: 'made"up#' },
  ])("never changes what Node reads elsewhere: $name", ({ before, key }) => {
    const values = { LLM_API_KEY: key };
    const edit = setEnvValues(before, values);
    const read = edit.ok ? parseEnv(edit.text) : edit;

    expect([expectedValues(before, values), { ok: false, name: "LLM_API_KEY" }]).toContainEqual(
      read,
    );
  });
});
