import { describe, expect, it } from "vite-plus/test";
import { NO_CANDIDATE } from "../src/resolve/options.ts";

describe("The line for no candidate", () => {
  it("is the fixed text", () => {
    expect(NO_CANDIDATE).toBe(
      "No question type was chosen. List the question types with `pnpm agent --list` and run one with `pnpm agent --type <id>`.",
    );
  });
});
