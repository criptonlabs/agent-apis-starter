import { describe, expect, it } from "vite-plus/test";
import { holds, phraseAt, wordsOf } from "../src/resolve/network-phrases.ts";
import { ALL_TYPES } from "./helpers/agent-run.ts";

describe("phraseAt", () => {
  it("starts at the first word by default", () => {
    expect(phraseAt(["fee", "now"], ["fee"])).toBe(true);
  });

  it("never matches an empty phrase", () => {
    expect(phraseAt(["fee"], [])).toBe(false);
    expect(holds(["fee"], [])).toBe(false);
  });
});

describe("wordsOf", () => {
  it("gives no empty word for marks at the start or the end", () => {
    expect(wordsOf("¿fee?")).toEqual(["fee"]);
    expect(wordsOf("")).toEqual([]);
    expect(wordsOf("?!")).toEqual([]);
  });

  it("gives every catalog keyword at least one word, none empty", () => {
    for (const type of ALL_TYPES) {
      for (const keyword of [...type.keywords.en, ...type.keywords.es]) {
        expect(wordsOf(keyword).length).toBeGreaterThan(0);
        expect(wordsOf(keyword)).not.toContain("");
      }
    }
  });
});
