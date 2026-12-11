import { describe, expect, it } from "vite-plus/test";
import { InvalidInputError } from "../src/catalog/types.ts";

describe("Invalid input error", () => {
  it("names the input and carries the invalid-input code", () => {
    const error = new InvalidInputError("amount");

    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe("InvalidInputError");
    expect(error.message).toBe("Invalid value for amount");
    expect(error.json).toEqual({ code: "invalid-input" });
  });
});
