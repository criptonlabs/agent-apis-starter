import { describe, expect, it } from "vite-plus/test";
import { DEFAULT_HISTORY_TURNS, readHistoryTurns } from "../src/chat-history.ts";

describe("readHistoryTurns", () => {
  it("returns 5 turns when AGENT_HISTORY_TURNS is unset", () => {
    expect(DEFAULT_HISTORY_TURNS).toBe(5);
    expect(readHistoryTurns({})).toEqual({ ok: true, turns: 5 });
  });

  it("returns 5 turns when AGENT_HISTORY_TURNS is empty", () => {
    expect(readHistoryTurns({ AGENT_HISTORY_TURNS: "" })).toEqual({ ok: true, turns: 5 });
  });

  it("returns the value of a positive integer", () => {
    expect(readHistoryTurns({ AGENT_HISTORY_TURNS: "12" })).toEqual({ ok: true, turns: 12 });
  });

  it("Invalid AGENT_HISTORY_TURNS", () => {
    const results = ["0", "-3", "2.5", "ten"].map((value) =>
      readHistoryTurns({ AGENT_HISTORY_TURNS: value }),
    );
    expect(results.map((result) => result.ok)).toEqual([false, false, false, false]);
    expect(
      results.map((result) =>
        ("message" in result ? result.message : "").includes("AGENT_HISTORY_TURNS"),
      ),
    ).toEqual([true, true, true, true]);
  });
});
