import { describe, expect, it } from "vite-plus/test";
import { setEnvValues } from "../src/env-text.ts";

const NEW_MODEL = { LLM_MODEL: "new/model" };

describe("Lines whose name only looks like the value's name", () => {
  it.each(["exportLLM_MODEL=old\n", "xLLM_MODEL=old\n"])(
    "leaves %j as it is and adds the value",
    (text) => {
      expect(setEnvValues(text, NEW_MODEL)).toEqual({
        ok: true,
        text: `${text}LLM_MODEL=new/model\n`,
      });
    },
  );

  it.each(["exportLLM_MODEL", "LLM_export MODEL"])(
    "refuses an edit that would change the quoted value of %j",
    (key) => {
      const text = `LLM_MODEL=new/model\n${key}="a\nLLM_MODEL=old\n"\n`;

      expect(setEnvValues(text, NEW_MODEL)).toEqual({ ok: false, name: "LLM_MODEL" });
    },
  );
});
