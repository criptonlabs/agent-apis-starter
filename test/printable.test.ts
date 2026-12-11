import { describe, expect, it } from "vite-plus/test";
import { printable, printableLine } from "../src/printable.ts";

describe("Printable text", () => {
  it.each([
    { name: "NUL", character: "\u0000", shown: "\\u0000" },
    { name: "BEL", character: "\u0007", shown: "\\u0007" },
    { name: "a lone carriage return", character: "\r", shown: "\\u000d" },
    { name: "ESC", character: "\u001b", shown: "\\u001b" },
    { name: "DEL", character: "\u007f", shown: "\\u007f" },
    { name: "a C1 control character", character: "\u009b", shown: "\\u009b" },
    { name: "a right-to-left mark", character: "\u200f", shown: "\\u200f" },
    { name: "a right-to-left override", character: "\u202e", shown: "\\u202e" },
    { name: "a left-to-right isolate", character: "\u2066", shown: "\\u2066" },
  ])("shows $name as its escape", ({ character, shown }) => {
    const text = `a${character}b${character}`;

    expect(printable(text)).toBe(`a${shown}b${shown}`);
    expect(printableLine(text)).toBe(`a${shown}b${shown}`);
  });

  it.each([
    { name: "tabs and line breaks", text: "\tone\n\n\ttwo\n" },
    { name: "accents", text: "Canción, naïve, Zürich" },
    { name: "an emoji outside the basic plane", text: "\u{1f469}\u{1f4bb}" },
    { name: "right-to-left text", text: "\u05e9\u05dc\u05d5\u05dd \u0645\u0631\u062d\u0628\u0627" },
  ])("keeps $name", ({ text }) => {
    expect(printable(text)).toBe(text);
  });

  it("turns a carriage return and line feed into one line break", () => {
    expect(printable("one\r\ntwo\r\n")).toBe("one\ntwo\n");
  });
});

describe("Printable line", () => {
  it("turns each line break into a space", () => {
    expect(printableLine("one\ntwo\r\nthree\n\nfour\tfive")).toBe("one two three  four\tfive");
  });
});

describe("Invisible characters are escaped", () => {
  it.each([
    { name: "a zero-width space", character: "\u200b", shown: "\\u200b" },
    { name: "a zero-width joiner", character: "\u200d", shown: "\\u200d" },
    { name: "a word joiner", character: "\u2060", shown: "\\u2060" },
    { name: "a byte order mark", character: "\ufeff", shown: "\\ufeff" },
    { name: "a soft hyphen", character: "\u00ad", shown: "\\u00ad" },
    { name: "a Mongolian vowel separator", character: "\u180e", shown: "\\u180e" },
    { name: "a line separator", character: "\u2028", shown: "\\u2028" },
    { name: "a paragraph separator", character: "\u2029", shown: "\\u2029" },
    { name: "the tag character U+E0041", character: "\u{e0041}", shown: "\\udb40\\udc41" },
    { name: "the cancel tag U+E007F", character: "\u{e007f}", shown: "\\udb40\\udc7f" },
  ])("shows $name as its escape", ({ character, shown }) => {
    const text = `a${character}b${character}`;

    expect(printable(text)).toBe(`a${shown}b${shown}`);
    expect(printableLine(text)).toBe(`a${shown}b${shown}`);
    expect(printable(text)).not.toContain(character);
  });

  it("keeps a JSON text that parses to the same value", () => {
    const value = {
      band: "low\u200b\u2060\ufeff\u00ad\u180e\u2028\u2029\u{e0041}",
      [`key\u200b`]: ["\u{e0041}x"],
    };
    const shown = printable(JSON.stringify(value, null, 2));

    expect(JSON.parse(shown)).toEqual(value);
    expect(shown).toContain("\\u200b");
    expect(shown).toContain("\\udb40\\udc41");
  });
});
