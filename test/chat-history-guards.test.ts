import { describe, expect, it } from "vite-plus/test";
import { readHistoryTurns } from "../src/chat-history.ts";

const INVALID = {
  ok: false,
  message: "AGENT_HISTORY_TURNS must be a positive integer (for example 5).",
};

describe("AGENT_HISTORY_TURNS limits", () => {
  it("accepts 1, the fewest turns", () => {
    expect(readHistoryTurns({ AGENT_HISTORY_TURNS: "1" })).toEqual({ ok: true, turns: 1 });
  });

  it.each(["0", "9007199254740993", " 5", "5 ", "+5", "0x5", "1e2"])(
    "refuses %j with the fixed message",
    (value) => {
      expect(readHistoryTurns({ AGENT_HISTORY_TURNS: value })).toEqual(INVALID);
    },
  );
});
