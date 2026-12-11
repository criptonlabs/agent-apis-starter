import { randomBytes, randomInt } from "node:crypto";
import { describe, expect, it } from "vite-plus/test";
import { NETWORKS } from "../src/networks/index.ts";
import { questionRefusal, secretIn } from "../src/resolve/question-check.ts";

const secretLine = (kind: string): string =>
  `Question refused: it holds what looks like ${kind}. Never paste a secret into a question.`;

const KEY_ARRAY = secretLine("a JSON key array");

/** 64 random bytes, as a keypair file holds them. */
const keyBytes = (): number[] => [...randomBytes(64)];

const asked = (list: string): string | undefined =>
  questionRefusal(`Is this right? ${list}`, undefined, NETWORKS);

const part = (): string => randomBytes(12).toString("base64url");

describe("JSON key array edges", () => {
  it("refuses an array whose first and last bytes have one digit", () => {
    const bytes = [randomInt(10), ...keyBytes().slice(0, 62), randomInt(10)];

    expect(asked(`[${bytes.join(",")}]`)).toBe(KEY_ARRAY);
  });

  it("refuses an array with a space after every comma", () => {
    expect(asked(`[${keyBytes().join(", ")}]`)).toBe(KEY_ARRAY);
  });

  it("refuses an array that holds 255", () => {
    const bytes = keyBytes();
    bytes[5] = 255;

    expect(asked(`[${bytes.join(",")}]`)).toBe(KEY_ARRAY);
  });

  it.each(["", "0012", "-1", "1.5", "0x1", "1e2", "256"])(
    "accepts 64 items when one of them is %j",
    (odd) => {
      const items: string[] = keyBytes().map(String);
      items[10] = odd;

      expect(asked(`[${items.join(",")}]`)).toBeUndefined();
    },
  );
});

describe("Credit token edges", () => {
  it("refuses a token of three dotted parts", () => {
    expect(asked(`clc_${part()}.${part()}.${part()}`)).toBe(secretLine("a credit token"));
  });

  it.each(["\n", "\t"])("refuses a token that follows %j", (separator) => {
    const token = `clc_${part()}.${part()}.${part()}`;

    expect(questionRefusal(`Check${separator}${token}`, undefined, NETWORKS)).toBe(
      secretLine("a credit token"),
    );
  });

  it("refuses a token wrapped in quotes and brackets", () => {
    expect(asked(`("clc_${part()}.${part()}.${part()}").`)).toBe(secretLine("a credit token"));
  });

  it("accepts a token of two dotted parts", () => {
    expect(asked(`clc_${part()}.${part()}`)).toBeUndefined();
  });

  it("accepts the token prefix with no dotted parts", () => {
    expect(asked(`clc_${part()}`)).toBeUndefined();
  });

  it("accepts three dotted parts without the token prefix", () => {
    expect(asked(`${part()}.${part()}.${part()}`)).toBeUndefined();
  });
});

describe("Secret check stays linear", () => {
  it.each([
    { name: "an unclosed bracket run", text: "[".repeat(50_000) },
    { name: "a word with non-word characters inside", text: `a${"!".repeat(50_000)}a` },
  ])("Secret check stays linear: $name", ({ text }) => {
    const started = performance.now();
    const kind = secretIn(text, undefined, NETWORKS);
    const elapsed = performance.now() - started;

    expect(kind).toBeUndefined();
    // One second: a slow or busy runner passes, a quadratic pass does not.
    expect(elapsed).toBeLessThan(1_000);
  });
});
