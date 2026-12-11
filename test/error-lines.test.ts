import { describe, expect, it } from "vite-plus/test";
import { describeError } from "../src/kit-error.ts";
import { createModel } from "../src/llm-model.ts";

/** A value with the shape of a kit error. */
function kitError(json: object): object {
  return { code: "rate-limited", toJSON: () => json };
}

describe("describeError", () => {
  it("shows the retry delay of a kit error", () => {
    const error = kitError({ code: "rate-limited", message: "Slow down.", retryAfterSeconds: 30 });

    expect(describeError(error)).toBe("rate-limited: Slow down. (retry after 30 s)");
  });

  it("shows an error with no message as its name and a colon", () => {
    expect(describeError(new TypeError(""))).toBe("TypeError: ");
  });

  it("shows the name and message, not a toString of the error's own", () => {
    const error = new RangeError("too far");
    error.toString = () => "custom text";

    expect(describeError(error)).toBe("RangeError: too far");
  });
});

describe("createModel", () => {
  it("names its provider llm", () => {
    const model = createModel({ baseURL: "http://127.0.0.1:9/v1", apiKey: undefined, model: "m" });

    expect(typeof model === "object" ? model.provider : model).toBe("llm.chat");
  });
});
