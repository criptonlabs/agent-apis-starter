import { readFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { stripVTControlCharacters } from "node:util";
import { RLUSD_CURRENCY_HEX, RLUSD_ISSUER } from "@criptonlabs/agent-apis-xrpl";
import { Wallet } from "xrpl";
import { describe, expect, it, vi } from "vite-plus/test";
import type { Language } from "../src/dialogue/language.ts";
import { messagesFor } from "../src/dialogue/messages.ts";
import { NO_LLM_LINE } from "../src/llm-settings.ts";
import { NO_CANDIDATE } from "../src/resolve/options.ts";
import {
  ALL_TYPES,
  answerOf,
  API,
  apiPaths,
  apiRequests,
  CHAT_STARTED,
  CHAT_STARTED_ES,
  chatRequests,
  FAKE_KEY,
  fakeInterrupts,
  greetingLines,
  helpLines,
  installFetch,
  INTERRUPT,
  isOptionalPrompt,
  json,
  listingOf,
  llmRoute,
  OPENROUTER_CHAT,
  OPTION_PROMPT,
  optionLine,
  planOf,
  promptOf,
  quietTerminal,
  recorded,
  run,
  runInTerminal,
  runWith,
  seen,
  sentBodies,
  suggested,
  turnOut,
  TYPE_HINT,
  unknownCommandLine,
  XRPL_API,
} from "./helpers/agent-run.ts";
import type { Answer, FakeInterrupts, Routes, RunResult } from "./helpers/agent-run.ts";
import { chooses, choosesNone } from "./helpers/fake-llm.ts";
import { fgOf } from "./helpers/palette-sequences.ts";
import { xrplSeed } from "./helpers/secrets.ts";
import { indexCost, indexRoute, priceIndexBody, REQUIREMENTS_PATH } from "./helpers/price-index.ts";
import { CTRL_C, KEY, linesOf, runStyled, useTerminalTests } from "./helpers/terminal-run.ts";
import type { StyledResult } from "./helpers/terminal-run.ts";

// [5.2b] The dialogue driven by the agent (design D1, D3-D7, D9, D12, D15): plain, piped, JSON and
// styled runs. Every address is generated in memory, every seed is a throwaway made for one test,
// and the API and the LLM endpoint are fakes that record every request.

useTerminalTests();

const EN = messagesFor("en");
const ES = messagesFor("es");
const ESC = "\u001b";

const ADDRESS = Wallet.generate().classicAddress;
const OTHER_ADDRESS = Wallet.generate().classicAddress;
const THIRD_ADDRESS = Wallet.generate().classicAddress;
const BAD_ADDRESS = `${ADDRESS.slice(0, -1)}${ADDRESS.endsWith("a") ? "b" : "a"}`;
/** A throwaway XRPL family seed generated in memory for this file; never written, logged or funded. */
const SEED = xrplSeed("secp256k1");

/** The rules find no keyword in it. */
const NO_MATCH = "What can you check for me?";
/** Resolves to `xrpl.account_summary`, whose address is missing. */
const NO_ADDRESS = "account summary please";
/** Resolves to `xrpl.fee`. */
const FEE_QUESTION = "xrpl fee now";
/** Without an LLM, two types tie on it: `xrpl.fee`, then `xrpl.account_summary` (which needs an address). */
const FEE_OR_SUMMARY = "fee summary";
/** Resolves to `xrpl.account_lines` with the address. */
const LINES_QUESTION = `account lines of ${ADDRESS}`;
/** The rules resolve it to `xrpl.x402_preflight` with every required input but `asset`. */
const PREFLIGHT_QUESTION = `xrpl x402 preflight of 1000 from ${ADDRESS} to ${OTHER_ADDRESS}`;

const ADDRESS_PROMPT = promptOf("xrpl.account_summary", "address");
const ADDRESS_FORMAT = EN.formatLine("xrpl-address");
const OPTION_FORMAT_2 = EN.text("optionFormat", { count: "2" });
const ATTEMPTS_USED = EN.text("attemptsUsed");
const CANCELLED = EN.text("cancelled");

const FEE_ROUTE: Routes = { [`${XRPL_API}/fee`]: json(recorded("xrpl", "fee")) };
const SUMMARY_PATH = `/v1/xrpl/account/${ADDRESS}/summary`;
const SUMMARY_ROUTE: Routes = {
  [`${API}${SUMMARY_PATH}`]: json(recorded("xrpl", "account_summary")),
};
const LINES_PATH = `/v1/xrpl/account/${ADDRESS}/lines`;
const LINES_ROUTE: Routes = { [`${API}${LINES_PATH}`]: json(recorded("xrpl", "account_lines")) };
const PREFLIGHT_ROUTE: Routes = {
  [`${XRPL_API}/x402/preflight`]: json(recorded("xrpl", "x402_preflight")),
};
const READINESS_ROUTE: Routes = {
  [`${XRPL_API}/payment-readiness`]: json(recorded("xrpl", "payment_readiness")),
};

/** The err lines of an answered fee turn chosen by the rules. */
const FEE_TURN = [...planOf("xrpl.fee", "rules"), "xrpl_fee: ok"];
/** The out of an answered fee turn. */
const FEE_OUT = turnOut(answerOf("xrpl.fee"), "- /v1/xrpl/fee: no charge");
const FEE_OPTIONS = [optionLine(1, "xrpl.fee"), optionLine(2, "xrpl.account_summary")];

/** The guidance tail (D1): the three suggestions indented 2 spaces, then the chat's or the command line's line. */
function guidanceTail(chat: boolean, language: Language = "en"): string[] {
  const messages = messagesFor(language);
  return [
    ...suggested(language).map((question) => `  ${question}`),
    messages.text(chat ? "noCandidateChat" : "noCandidateCommandLine"),
  ];
}

/** The no-candidate block of an interactive terminal (D7): the line, then the guidance tail. */
function noCandidateBlock(chat: boolean, language: Language = "en"): string[] {
  return [messagesFor(language).text("noCandidate"), ...guidanceTail(chat, language)];
}

/**
 * A run in an interactive terminal without colors (the plain view, which asks on `err`): every
 * line is there from the start, and the input ends after them, so a missing prompt never hangs.
 * With `terminal`, `out` is a terminal too, so the language applies (D9).
 */
function inTerminal(
  argv: readonly string[],
  lines: readonly string[],
  terminal = false,
): Promise<RunResult> {
  const options = terminal
    ? { interactive: true, terminal: quietTerminal() }
    : { interactive: true };
  return runWith(argv, lines, options);
}

/** An LLM key and an OpenRouter route whose model answers in turn; any request beyond them throws. */
function modelAnswers(...answers: readonly (() => Response)[]): Routes {
  process.env["LLM_API_KEY"] = FAKE_KEY;
  return llmRoute(OPENROUTER_CHAT, ...answers);
}

/** Every run of 8 characters of a value, so a test can tell that nothing of it was printed. */
function runsOf(value: string): string[] {
  return Array.from({ length: Math.max(value.length - 7, 0) }, (_, start) =>
    value.slice(start, start + 8),
  );
}

/** The runs of `value` that `text` holds; none when nothing of it was printed. */
const heldRuns = (text: string, value: string): string[] =>
  runsOf(value).filter((part) => text.includes(part));

/** The screen's rows trimmed, so a styled note matches whatever its indent. */
const trimmedRows = (result: StyledResult): readonly string[] =>
  linesOf(result.shown).map((line) => line.trim());

/** Sets the language settings of a run: `AGENT_LANGUAGE` removed, then the given values. */
function setLocale(env: Readonly<Record<string, string>>): void {
  delete process.env.AGENT_LANGUAGE;
  Object.assign(process.env, env);
}

describe("[5.2b] Question with no candidate", () => {
  it("[5.2b] Question with no candidate in a chat: the no-LLM line, the block naming /topics and /help, then the next question", async () => {
    installFetch(FEE_ROUTE);
    const { code, out } = await inTerminal([], [NO_MATCH, FEE_QUESTION]);

    expect(seen.err).toEqual([CHAT_STARTED, NO_LLM_LINE, ...noCandidateBlock(true), ...FEE_TURN]);
    expect(seen.err).not.toContain(NO_CANDIDATE);
    expect(out).toBe([turnOut([]), FEE_OUT].join("\n"));
    expect(apiPaths()).toEqual(["/v1/xrpl/fee"]);
    expect(code).toBe(0);
  });

  it("[5.2b] Question with no candidate in a chat: in Spanish in a terminal, the block in Spanish and the no-LLM line in English", async () => {
    process.env.AGENT_LANGUAGE = "es";
    const { code } = await inTerminal([], [NO_MATCH], true);

    expect(seen.err).toEqual([CHAT_STARTED_ES, NO_LLM_LINE, ...noCandidateBlock(true, "es")]);
    expect(seen.requests).toEqual([]);
    expect(code).toBe(0);
  });

  it("[5.2b] Question with no candidate without a terminal: the same lines as before, with no suggestion", async () => {
    const { code, out } = await run([NO_MATCH]);

    expect(seen.err).toEqual([NO_LLM_LINE, NO_CANDIDATE]);
    expect(out).toBe(turnOut([]));
    expect(seen.requests).toEqual([]);
    expect(code).toBe(2);
  });

  it("[5.2b] Question with no candidate without a terminal: a piped chat under AGENT_LANGUAGE=es keeps the English line", async () => {
    process.env.AGENT_LANGUAGE = "es";
    const { code } = await run([], [NO_MATCH]);

    expect(seen.err).toEqual([CHAT_STARTED, NO_LLM_LINE, NO_CANDIDATE]);
    expect(code).toBe(0);
  });
});

describe("[5.2b] Option prompt", () => {
  it("[5.2b] Option prompt limit: `5`, `x` and `0` each get the line asking for 1 to 2, then the turn is left with exit 2", async () => {
    const { code, out } = await inTerminal([FEE_OR_SUMMARY], ["5", "x", "0"]);

    expect(seen.err).toEqual([
      NO_LLM_LINE,
      ...FEE_OPTIONS,
      OPTION_PROMPT,
      OPTION_FORMAT_2,
      OPTION_PROMPT,
      OPTION_FORMAT_2,
      OPTION_PROMPT,
      OPTION_FORMAT_2,
      ATTEMPTS_USED,
      ...guidanceTail(false),
    ]);
    expect(out).toBe(turnOut([]));
    expect(seen.requests).toEqual([]);
    expect(code).toBe(2);
  });

  it("[5.2b] Option lines in Spanish in a terminal: Spanish titles and the Spanish option prompt", async () => {
    process.env.AGENT_LANGUAGE = "es";
    installFetch(FEE_ROUTE);
    const { code } = await inTerminal([FEE_OR_SUMMARY], ["1"], true);

    expect(seen.err).toEqual([
      NO_LLM_LINE,
      optionLine(1, "xrpl.fee", undefined, "es"),
      optionLine(2, "xrpl.account_summary", undefined, "es"),
      ES.text("optionPrompt"),
      // The plan stays English (D9).
      ...planOf("xrpl.fee", "you"),
      "xrpl_fee: ok",
    ]);
    expect(code).toBe(0);
  });
});

describe("[5.2b] Format line for a rejected value", () => {
  it("[5.2b] Address with a bad checksum: the format line with its example, nothing of the value, and the address asked again", async () => {
    const { code, out, err } = await inTerminal([NO_ADDRESS], [BAD_ADDRESS]);

    expect(seen.err).toEqual([ADDRESS_PROMPT, ADDRESS_FORMAT, ADDRESS_PROMPT]);
    expect(ADDRESS_FORMAT).toContain("Example: ");
    expect(heldRuns(`${out}\n${err}`, BAD_ADDRESS)).toEqual([]);
    expect(seen.requests).toEqual([]);
    expect(code).toBe(2);
  });

  it("[5.2b] Empty Enter at a required input: each Enter shows the format line, none counts, and the plan runs", async () => {
    installFetch(SUMMARY_ROUTE);
    const { code } = await inTerminal([NO_ADDRESS], ["", "", "", ADDRESS]);

    expect(seen.err).toEqual([
      ADDRESS_PROMPT,
      ADDRESS_FORMAT,
      ADDRESS_PROMPT,
      ADDRESS_FORMAT,
      ADDRESS_PROMPT,
      ADDRESS_FORMAT,
      ADDRESS_PROMPT,
      ...planOf("xrpl.account_summary", "rules", { address: ADDRESS }),
      "xrpl_account_summary: ok",
    ]);
    expect(apiPaths()).toEqual([SUMMARY_PATH]);
    expect(code).toBe(0);
  });

  it.each([
    {
      name: "a throwaway XRPL family seed",
      value: () => xrplSeed("secp256k1"),
      line: "The value for address holds what looks like an XRPL family seed. Never paste a secret into an input.",
    },
    {
      name: "2,001 characters",
      value: () => "a".repeat(2001),
      line: "The value for address has more than 2,000 characters.",
    },
  ])(
    "[5.2b] Secret pasted at a prompt: $name gets the line that names it, and the address is asked again",
    async ({ value, line }) => {
      installFetch(SUMMARY_ROUTE);
      const pasted = value();
      const { code, out, err } = await inTerminal([NO_ADDRESS], [pasted, ADDRESS]);

      expect(seen.err).toEqual([
        ADDRESS_PROMPT,
        line,
        ADDRESS_PROMPT,
        ...planOf("xrpl.account_summary", "rules", { address: ADDRESS }),
        "xrpl_account_summary: ok",
      ]);
      expect(heldRuns(`${out}\n${err}`, pasted)).toEqual([]);
      expect(apiPaths()).toEqual([SUMMARY_PATH]);
      expect(code).toBe(0);
    },
  );
});

describe("[5.2b] Attempts per prompt", () => {
  it("[5.2b] Third rejected value ends the turn: the format line, the left line, three suggestions and the chat's line, then the next question", async () => {
    installFetch(FEE_ROUTE);
    const lines = [NO_ADDRESS, "abc", "123", "nope", FEE_QUESTION];
    const { code, out } = await inTerminal([], lines);

    expect(seen.err).toEqual([
      CHAT_STARTED,
      ADDRESS_PROMPT,
      ADDRESS_FORMAT,
      ADDRESS_PROMPT,
      ADDRESS_FORMAT,
      ADDRESS_PROMPT,
      ADDRESS_FORMAT,
      ATTEMPTS_USED,
      ...guidanceTail(true),
      ...FEE_TURN,
    ]);
    expect(out).toBe([turnOut([]), FEE_OUT].join("\n"));
    expect(apiPaths()).toEqual(["/v1/xrpl/fee"]);
    expect(code).toBe(0);
  });

  it("[5.2b] Attempt limit on the command line: no request, the command line's guidance, and exit 2", async () => {
    const { code, out } = await inTerminal([NO_ADDRESS], ["abc", "123", "nope"]);

    const end = [ADDRESS_FORMAT, ATTEMPTS_USED, ...guidanceTail(false)];
    expect(seen.err.slice(-end.length)).toEqual(end);
    expect(out).toBe(turnOut([]));
    expect(seen.requests).toEqual([]);
    expect(code).toBe(2);
  });
});

describe("[5.2b] Cancel at a prompt", () => {
  it.each([
    { name: "Esc then Enter", line: ESC },
    { name: "/cancel", line: "/cancel" },
  ])(
    "[5.2b] Cancel an input in a chat: $name prints Cancelled. and the chat answers the next question",
    async ({ line }) => {
      installFetch(FEE_ROUTE);
      const { code, out } = await inTerminal([], [NO_ADDRESS, line, FEE_QUESTION]);

      expect(seen.err).toEqual([CHAT_STARTED, ADDRESS_PROMPT, CANCELLED, ...FEE_TURN]);
      expect(out).toBe([turnOut([]), FEE_OUT].join("\n"));
      expect(apiPaths()).toEqual(["/v1/xrpl/fee"]);
      expect(code).toBe(0);
    },
  );

  it.each([
    { name: "Esc then Enter", line: ESC },
    { name: "/cancel", line: "/cancel" },
  ])("[5.2b] Cancel on the command line: $name sends nothing and exits 2", async ({ line }) => {
    const { code, out } = await inTerminal([NO_ADDRESS], [line]);

    expect(seen.err).toEqual([ADDRESS_PROMPT, CANCELLED]);
    expect(out).toBe(turnOut([]));
    expect(seen.requests).toEqual([]);
    expect(code).toBe(2);
  });
});

describe("[5.2b] Back at a prompt", () => {
  it("[5.2b] Back to the previous input: the source is asked again, and the plan runs with the second source", async () => {
    installFetch(READINESS_ROUTE);
    const id = "xrpl.payment_readiness";
    const optional = ["asset", "amount", "destinationTag", "credentials"].map((name) =>
      promptOf(id, name),
    );
    const lines = [ADDRESS, "/back", OTHER_ADDRESS, THIRD_ADDRESS, ...optional.map(() => "")];
    const { code } = await inTerminal(["xrpl payment readiness"], lines);
    const source = promptOf(id, "source");
    const destination = promptOf(id, "destination");
    const asked = [source, destination, source, destination, ...optional];
    const plan = planOf(id, "rules", { source: OTHER_ADDRESS, destination: THIRD_ADDRESS });

    expect(seen.err.slice(0, asked.length + plan.length)).toEqual([...asked, ...plan]);
    expect(apiPaths()).toEqual(["/v1/xrpl/payment-readiness"]);
    expect(code).toBe(0);
  });

  it("[5.2b] Back to the options: the options are printed again after /back, and the first type runs", async () => {
    installFetch(FEE_ROUTE);
    const { code } = await inTerminal([FEE_OR_SUMMARY], ["2", "/back", "1"]);

    expect(seen.err).toEqual([
      NO_LLM_LINE,
      ...FEE_OPTIONS,
      OPTION_PROMPT,
      ADDRESS_PROMPT,
      ...FEE_OPTIONS,
      OPTION_PROMPT,
      ...planOf("xrpl.fee", "you"),
      "xrpl_fee: ok",
    ]);
    expect(apiPaths()).toEqual(["/v1/xrpl/fee"]);
    expect(code).toBe(0);
  });
});

describe("[5.2b] Optional inputs offered", () => {
  const lines = (name: string): string => promptOf("xrpl.account_lines", name);

  it("[5.2b] Optional inputs asked and skipped: peer, limit and marker in order, and the plan's inputs the address and limit 10", async () => {
    installFetch(LINES_ROUTE);
    const { code } = await inTerminal([LINES_QUESTION], ["", "10", ""]);
    const asked = [lines("peer"), lines("limit"), lines("marker")];

    expect(asked.every(isOptionalPrompt)).toBe(true);
    expect(seen.err).toEqual([
      ...asked,
      ...planOf("xrpl.account_lines", "rules", { address: ADDRESS, limit: "10" }),
      "xrpl_account_lines: ok",
    ]);
    expect(apiPaths()).toEqual([LINES_PATH]);
    expect(code).toBe(0);
  });

  it("[5.2b] Optional input given in the question: limit is not asked, peer and marker are", async () => {
    const inputs = { address: ADDRESS, limit: "10" };
    installFetch({ ...modelAnswers(chooses("xrpl.account_lines", inputs)), ...LINES_ROUTE });
    // The limit is in the question, so the model's value for it is accepted (D3).
    const { code } = await inTerminal([`Tell me about ${ADDRESS}, limit 10 please`], ["", ""]);

    expect(seen.err).toEqual([
      lines("peer"),
      lines("marker"),
      ...planOf("xrpl.account_lines", "model", inputs),
      "xrpl_account_lines: ok",
    ]);
    expect(code).toBe(0);
  });

  it("[5.2b] Asset name typed at a prompt fills the issuer: issuer not asked, destinationTag is", async () => {
    installFetch(PREFLIGHT_ROUTE);
    const id = "xrpl.x402_preflight";
    const { code } = await inTerminal([PREFLIGHT_QUESTION], ["RLUSD", ""]);
    const inputs = {
      asset: RLUSD_CURRENCY_HEX,
      amount: "1000",
      payTo: OTHER_ADDRESS,
      payer: ADDRESS,
      issuer: RLUSD_ISSUER.mainnet,
    };

    expect(seen.err).toEqual([
      promptOf(id, "asset"),
      promptOf(id, "destinationTag"),
      ...planOf(id, "rules", inputs),
      "xrpl_x402_preflight: ok",
    ]);
    expect(code).toBe(0);
  });

  it("[5.2b] Optional inputs offered with a forced type: issuer and destinationTag asked once each", async () => {
    installFetch(PREFLIGHT_ROUTE);
    const id = "xrpl.x402_preflight";
    const argv = [
      "--type",
      id,
      "--input",
      "asset=USD",
      "--input",
      "amount=0.5",
      "--input",
      `payTo=${OTHER_ADDRESS}`,
      "--input",
      `payer=${ADDRESS}`,
    ];
    const { code } = await inTerminal(argv, [THIRD_ADDRESS, ""]);
    const inputs = {
      asset: "USD",
      amount: "0.5",
      payTo: OTHER_ADDRESS,
      payer: ADDRESS,
      issuer: THIRD_ADDRESS,
    };

    expect(seen.err).toEqual([
      promptOf(id, "issuer"),
      promptOf(id, "destinationTag"),
      ...planOf(id, "--type", inputs),
      "xrpl_x402_preflight: ok",
    ]);
    expect(apiPaths()).toEqual(["/v1/xrpl/x402/preflight"]);
    expect(code).toBe(0);
  });

  it("[5.2b] Optional inputs without a terminal: nothing is asked, and the plan's only input is the address", async () => {
    installFetch(LINES_ROUTE);
    const { code } = await run([LINES_QUESTION], ["", "10", ""]);

    expect(seen.err).toEqual([
      ...planOf("xrpl.account_lines", "rules", { address: ADDRESS }),
      "xrpl_account_lines: ok",
    ]);
    expect(code).toBe(0);
  });
});

describe("[5.2b] Greeting", () => {
  it.each([
    { line: "¡Hola!", language: "es" as const },
    { line: "HEY.", language: "en" as const },
  ])(
    "[5.2b] Spanish greeting in an English chat: $line gets the reply in $language, with no request",
    async ({ line, language }) => {
      installFetch(modelAnswers());
      const { code, out } = await inTerminal([], [line], true);

      expect(seen.err).toEqual([CHAT_STARTED, ...greetingLines(language)]);
      expect(seen.err.at(-1)).toContain("/help, /topics, /cancel, /back, /exit");
      expect(out).toBe(turnOut([]));
      expect(seen.requests).toEqual([]);
      expect(code).toBe(0);
    },
  );

  it("[5.2b] Greeting off a terminal is English: a piped chat's hola under AGENT_LANGUAGE=es", async () => {
    process.env.AGENT_LANGUAGE = "es";
    installFetch(modelAnswers());
    const { code, out } = await run([], ["hola"]);

    expect(seen.err).toEqual([CHAT_STARTED, ...greetingLines("en")]);
    expect(out).toBe(turnOut([]));
    expect(seen.requests).toEqual([]);
    expect(code).toBe(0);
  });

  it("[5.2b] Greeting on the command line: hello gets the reply and exits 0", async () => {
    const { code, out } = await run(["hello"]);

    expect(seen.err).toEqual(greetingLines("en"));
    expect(out).toBe(turnOut([]));
    expect(seen.requests).toEqual([]);
    expect(code).toBe(0);
  });

  it("[5.2b] Greeting on the command line: hello there is resolved as a question", async () => {
    const { code } = await run(["hello there"]);

    expect(seen.err).toEqual([NO_LLM_LINE, NO_CANDIDATE]);
    expect(code).toBe(2);
  });
});

describe("[5.2b] Chat commands", () => {
  it("[5.2b] Help in each language: English in a terminal, no cost line, no request", async () => {
    const { code, out } = await inTerminal([], ["/help"]);

    expect(seen.err).toEqual([CHAT_STARTED, ...helpLines("en")]);
    expect(out).toBe("");
    expect(seen.requests).toEqual([]);
    expect(code).toBe(0);
  });

  it("[5.2b] Help in each language: Spanish in a terminal, and /ayuda is an unknown command", async () => {
    process.env.AGENT_LANGUAGE = "es";
    const { code, out } = await inTerminal([], ["/help", "/ayuda"], true);

    expect(seen.err).toEqual([CHAT_STARTED_ES, ...helpLines("es"), unknownCommandLine("es")]);
    expect(unknownCommandLine("es")).toContain("/help, /topics, /cancel, /back, /exit");
    expect(out).toBe("");
    expect(seen.requests).toEqual([]);
    expect(code).toBe(0);
  });

  it("[5.2b] Help in each language: /HELP piped under AGENT_LANGUAGE=es is English", async () => {
    process.env.AGENT_LANGUAGE = "es";
    const { code, out } = await run([], ["/HELP"]);

    expect(seen.err).toEqual([CHAT_STARTED, ...helpLines("en")]);
    expect(out).toBe("");
    expect(code).toBe(0);
  });

  it("[5.2b] Exit command: the question after /exit is never resolved", async () => {
    installFetch(modelAnswers());
    const { code, out } = await run([], ["/exit", FEE_QUESTION]);

    expect(seen.err).toEqual([CHAT_STARTED]);
    expect(out).toBe("");
    expect(seen.requests).toEqual([]);
    expect(code).toBe(0);
  });

  it("[5.2b] Commands stay out of the history: /topics prints the listing, and the LLM request holds no message for it", async () => {
    installFetch({ ...modelAnswers(chooses("xrpl.fee")), ...FEE_ROUTE });
    const { code } = await run([], ["/topics", NO_MATCH]);
    const [body] = await sentBodies();

    expect(seen.err.slice(0, 1 + ALL_TYPES.length * 2)).toEqual([
      CHAT_STARTED,
      ...listingOf(ALL_TYPES)
        .split("\n")
        .slice(0, ALL_TYPES.length * 2),
    ]);
    expect(chatRequests()).toHaveLength(1);
    expect(body?.messages.filter(({ role }) => role !== "system")).toEqual([
      { role: "user", content: NO_MATCH },
    ]);
    expect(code).toBe(0);
  });

  it("[5.2b] The history after a greeting: the LLM request holds no message with hola", async () => {
    installFetch({ ...modelAnswers(chooses("xrpl.fee")), ...FEE_ROUTE });
    const { code } = await run([], ["hola", NO_MATCH]);
    const [body] = await sentBodies();

    expect(chatRequests()).toHaveLength(1);
    expect(body?.messages.filter(({ role }) => role !== "system")).toEqual([
      { role: "user", content: NO_MATCH },
    ]);
    expect(JSON.stringify(body?.messages)).not.toContain("hola");
    expect(apiPaths()).toEqual(["/v1/xrpl/fee"]);
    expect(code).toBe(0);
  });
});

describe("[5.2b] Unknown command", () => {
  it.each([
    { name: "/fee now", line: () => "/fee now", typed: "fee now" },
    {
      name: "/ and a throwaway seed",
      line: () => `/${SEED}`,
      typed: SEED,
    },
  ])(
    "[5.2b] Unknown command in a chat: $name gets the unknown-command line, nothing of it, and no request",
    async ({ line, typed }) => {
      installFetch(modelAnswers());
      const { code, out, err } = await run([], [line()]);

      expect(seen.err).toEqual([CHAT_STARTED, unknownCommandLine()]);
      expect(`${out}\n${err}`).not.toContain(typed);
      expect(heldRuns(`${out}\n${err}`, typed)).toEqual([]);
      expect(seen.requests).toEqual([]);
      expect(code).toBe(0);
    },
  );

  it("[5.2b] Unknown command on the command line: not echoed, the unknown-command line, none of the seed, exit 2", async () => {
    installFetch(modelAnswers());
    const result = await runStyled([`/${SEED}`]);

    expect(result.lines.filter((line) => line.startsWith("ask"))).toEqual([]);
    expect(trimmedRows(result)).toContain(unknownCommandLine());
    expect(heldRuns(result.raw, SEED)).toEqual([]);
    expect(seen.requests).toEqual([]);
    expect(result.code).toBe(2);
  });

  it("[5.2b] Line that starts with a slash is not checked as a question: no secret line on the command line", async () => {
    const result = await runStyled([`/${SEED}`]);

    expect(result.raw).not.toContain("holds what looks like");
    expect(trimmedRows(result)).toContain(unknownCommandLine());
    expect(heldRuns(result.raw, SEED)).toEqual([]);
    expect(seen.requests).toEqual([]);
    expect(result.code).toBe(2);
  });

  it("[5.2b] Line that starts with a slash is not checked as a question: in a styled chat, which goes on", async () => {
    installFetch(FEE_ROUTE);
    const result = await runStyled([], [`/${SEED}`, FEE_QUESTION]);

    expect(result.raw).not.toContain("holds what looks like");
    expect(trimmedRows(result)).toContain(unknownCommandLine());
    // The terminal echoes what is typed; the agent itself writes nothing of the line.
    expect(heldRuns(result.raw, SEED)).toEqual([]);
    expect(apiPaths()).toEqual(["/v1/xrpl/fee"]);
    expect(result.code).toBe(0);
  });
});

describe("[5.2b] Exit code of a question", () => {
  it.each(["hola", "/help"])(
    "[5.2b] Greeting and command exit with 0: %s sends no request",
    async (question) => {
      const { code } = await run([question]);

      expect(seen.requests).toEqual([]);
      expect(code).toBe(0);
    },
  );

  it("[5.2b] Cancelled question and unknown command exit with 2: /nope prints only its line, no cost line", async () => {
    const { code, out } = await inTerminal(["/nope"], []);

    expect(seen.err).toEqual([unknownCommandLine()]);
    expect(out).toBe("");
    expect(seen.requests).toEqual([]);
    expect(code).toBe(2);
  });

  it("[5.2b] a blank-only or ESC-only question on the command line gives the cost line and the disclaimer, and exits 2 (D-OP7 B)", async () => {
    const { code, out } = await run([ESC]);

    expect(seen.err).toEqual([]);
    expect(out).toBe(turnOut([]));
    expect(seen.requests).toEqual([]);
    expect(code).toBe(2);
  });
});

describe("[5.2b] Interface language", () => {
  it.each([
    { name: "LANG=es_ES.UTF-8", env: { LANG: "es_ES.UTF-8" }, language: "es" },
    {
      name: "LC_ALL=en_US.UTF-8 with LANG=es_ES.UTF-8",
      env: { LC_ALL: "en_US.UTF-8", LANG: "es_ES.UTF-8" },
      language: "en",
    },
    { name: "LANG=C", env: { LANG: "C" }, language: "en" },
    { name: "no locale variable", env: {}, language: "en" },
    { name: "LC_ALL=es with LANG=en", env: { LC_ALL: "es", LANG: "en" }, language: "es" },
    { name: "LC_ALL empty with LANG=es", env: { LC_ALL: "", LANG: "es" }, language: "es" },
    { name: "LANG=ES_ar.UTF-8", env: { LANG: "ES_ar.UTF-8" }, language: "es" },
    {
      name: "AGENT_LANGUAGE empty with LANG=es_ES.UTF-8",
      env: { AGENT_LANGUAGE: "", LANG: "es_ES.UTF-8" },
      language: "es",
    },
  ] as const)(
    "[5.2b] Language from the locale: $name gives the chat in $language",
    async ({ env, language }) => {
      setLocale(env);
      const { code } = await inTerminal([], ["/help"], true);

      const first = language === "es" ? CHAT_STARTED_ES : CHAT_STARTED;
      expect(seen.err).toEqual([first, ...helpLines(language)]);
      expect(code).toBe(0);
    },
  );

  it.each([
    {
      name: "AGENT_LANGUAGE=en with LANG=es_ES.UTF-8",
      env: { AGENT_LANGUAGE: "en", LANG: "es_ES.UTF-8" },
      language: "en",
    },
    {
      name: "AGENT_LANGUAGE=es with LC_ALL=en_US.UTF-8",
      env: { AGENT_LANGUAGE: "es", LC_ALL: "en_US.UTF-8" },
      language: "es",
    },
  ] as const)(
    "[5.2b] Language setting wins over the locale: $name gives the chat in $language",
    async ({ env, language }) => {
      setLocale(env);
      const { code } = await inTerminal([], ["/help"], true);

      const first = language === "es" ? CHAT_STARTED_ES : CHAT_STARTED;
      expect(seen.err).toEqual([first, ...helpLines(language)]);
      expect(code).toBe(0);
    },
  );

  it("[5.2b] The locale guard: under LANG=es_ES.UTF-8 the helpers' default stub keeps a terminal chat English", async () => {
    process.env.LANG = "es_ES.UTF-8";
    const { code } = await inTerminal([], ["/help", NO_MATCH], true);

    expect(seen.err).toEqual([
      CHAT_STARTED,
      ...helpLines("en"),
      NO_LLM_LINE,
      ...noCandidateBlock(true),
    ]);
    expect(code).toBe(0);
  });
});

/** A run under each language setting, with what it printed; `seen` is cleared between them. */
async function underBoth(start: () => Promise<RunResult>): Promise<Record<Language, string[]>> {
  const printed: Record<Language, string[]> = { en: [], es: [] };
  for (const language of ["en", "es"] as const) {
    process.env.AGENT_LANGUAGE = language;
    for (const list of [seen.requests, seen.out, seen.err, seen.errAtRequest]) list.length = 0;
    const { code, out, err } = await start();
    printed[language] = [String(code), out, err];
  }
  return printed;
}

describe("[5.2b] Output that is not a terminal stays English", () => {
  const QUESTIONS = [FEE_OR_SUMMARY, NO_MATCH];
  const ENGLISH_ERR = [
    CHAT_STARTED,
    NO_LLM_LINE,
    ...FEE_OPTIONS,
    TYPE_HINT,
    NO_LLM_LINE,
    NO_CANDIDATE,
  ];

  it("[5.2b] a piped chat that ends with two options and with no candidate", async () => {
    const printed = await underBoth(() => run([], QUESTIONS));

    expect(printed.es).toEqual(printed.en);
    expect(printed.es[2]).toBe(ENGLISH_ERR.join("\n"));
  });

  it("[5.2b] a piped chat with NO_COLOR=1", async () => {
    process.env.NO_COLOR = "1";
    const printed = await underBoth(() => run([], QUESTIONS));

    expect(printed.es).toEqual(printed.en);
    expect(printed.es[2]).toBe(ENGLISH_ERR.join("\n"));
  });

  it("[5.2b] a --json chat in a terminal: the documents and the err lines", async () => {
    const printed = await underBoth(() =>
      runWith(["--json"], QUESTIONS, { interactive: true, terminal: quietTerminal() }),
    );

    expect(printed.es).toEqual(printed.en);
    expect(printed.es[2]).toBe(ENGLISH_ERR.join("\n"));
    expect(printed.es[1]).toContain(JSON.stringify(suggested()));
  });
});

describe("[5.2b] Dialogue texts in two languages", () => {
  it("[5.2b] Spanish chat keeps the plan in English: every line but the first is the English chat's", async () => {
    installFetch(FEE_ROUTE);
    const printed = await underBoth(() => inTerminal([], [FEE_QUESTION], true));
    const esErr = printed.es[2]?.split("\n") ?? [];
    const enErr = printed.en[2]?.split("\n") ?? [];

    expect(esErr[0]).toBe(CHAT_STARTED_ES);
    expect(enErr[0]).toBe(CHAT_STARTED);
    expect(esErr.slice(1)).toEqual(FEE_TURN);
    expect(enErr.slice(1)).toEqual(FEE_TURN);
    expect(printed.es[1]).toBe(printed.en[1]);
    expect(printed.es[1]).toBe(FEE_OUT);
  });

  it("[5.2b] Same model request in English and Spanish: equal bodies, and the instructions of the record", async () => {
    installFetch(modelAnswers(choosesNone, choosesNone));
    const bodies: string[] = [];
    for (const language of ["en", "es"] as const) {
      process.env.AGENT_LANGUAGE = language;
      seen.requests.length = 0;
      await inTerminal([NO_MATCH], [], true);
      const [body] = await sentBodies();
      bodies.push(JSON.stringify(body));
    }
    const record = readFileSync(
      new URL("fixtures/model-instructions.txt", import.meta.url),
      "utf8",
    );
    const [instructions] = record.split("\n\n--- choose_question_type input schema ---\n");
    const [body] = await sentBodies();

    expect(bodies[1]).toBe(bodies[0]);
    expect(body?.messages[0]).toEqual({ role: "system", content: instructions });
    expect(apiRequests()).toEqual([]);
  });
});

describe("[5.2b] Echo of a command-line question in the styled view (D-OP7 C)", () => {
  it("[5.2b] /help on the command line is not echoed; its help lines are shown and it exits 0", async () => {
    const result = await runStyled(["/help"]);
    const rows = trimmedRows(result);

    expect(result.lines.filter((line) => line.startsWith("ask"))).toEqual([]);
    for (const line of helpLines()) expect(rows).toContain(line.trim());
    expect(seen.requests).toEqual([]);
    expect(result.code).toBe(0);
  });

  it("[5.2b] an ESC-only question on the command line is not echoed, and exits 2", async () => {
    const result = await runStyled([ESC]);

    expect(result.lines.filter((line) => line.startsWith("ask"))).toEqual([]);
    expect(seen.requests).toEqual([]);
    expect(result.code).toBe(2);
  });

  it("[5.2b] with --type the question is echoed as today, and the forced plan runs", async () => {
    installFetch(FEE_ROUTE);
    const result = await runStyled(["--type", "xrpl.fee", "/help"]);

    expect(result.lines).toContain("ask  /help");
    expect(apiPaths()).toEqual(["/v1/xrpl/fee"]);
    expect(result.code).toBe(0);
  });
});

describe("[5.2b] Greeting and chat texts in the styled view and with --json", () => {
  it("[5.2b] Greeting off a terminal is English: --json in a terminal under AGENT_LANGUAGE=es replies in English to hola", async () => {
    process.env.AGENT_LANGUAGE = "es";
    const { code, out } = await runWith(["--json", "hola"], [], {
      interactive: true,
      terminal: quietTerminal(),
    });

    // `--json` is never localized (D4, D9): the reply is English, whatever the greeting's language.
    expect(seen.err).toEqual(greetingLines("en"));
    expect(JSON.parse(out)).toMatchObject({ type: null, suggestions: suggested() });
    expect(seen.requests).toEqual([]);
    expect(code).toBe(0);
  });

  it("[5.2b] a greeting given on the command line is echoed in the styled view, like any question (D4 Echo)", async () => {
    const result = await runStyled(["hello"]);

    expect(result.lines).toContain("ask  hello");
    expect(trimmedRows(result)).toContain(greetingLines("en")[0]);
    expect(seen.requests).toEqual([]);
    expect(result.code).toBe(0);
  });

  it("[5.2b] the styled view does not print the chat's start line: the banner and its hint name the commands", async () => {
    const result = await runStyled([], ["/help"]);
    const started = EN.text("chatStarted");

    expect(result.raw).not.toContain(started);
    expect(seen.err).not.toContain(started);
    expect(result.lines).toContain("ask  ");
    expect(result.code).toBe(0);
  });

  it("[5.2b] the machine's say rows are muted notes in the styled view, never failed ones (D-OP7 C)", async () => {
    const result = await runStyled(["/help"]);
    const muted = fgOf("truecolor", "muted");
    const failed = fgOf("truecolor", "failed");

    for (const line of helpLines()) {
      expect(result.raw).toContain(`  ${muted}${line}`);
      expect(result.raw).not.toContain(`  ${failed}${line}`);
    }
    expect(result.code).toBe(0);
  });
});

// [5.4b] Interrupts per state (design D1, D2) in the plain view and without a terminal: the fake
// `Interrupts` is fired at a prompt, or by a fake answer while its request is in flight.

/** [5.4b] An answer that fires the interrupts while its request is in flight and answers a tick later. */
function interrupting(interrupts: FakeInterrupts, answer: () => Response): Answer {
  return async () => {
    interrupts.fire();
    await delay(5);
    return answer();
  };
}

/** [5.4b] The pro tier, whose option lines read the price index; the first read fires the interrupts. */
function proIndexInterrupted(interrupts: FakeInterrupts): Routes {
  process.env.CRIPTON_TIER = "pro";
  let reads = 0;
  const held: Answer = async () => {
    reads += 1;
    if (reads === 1) interrupts.fire();
    await delay(5);
    return Response.json(priceIndexBody());
  };
  return indexRoute(API, held);
}

describe("[5.4b] Ctrl+C at a prompt in the plain view", () => {
  it("[5.4b] Cancel an input in a chat: Ctrl+C prints Cancelled. and the chat answers the next question", async () => {
    installFetch(FEE_ROUTE);
    const interrupts = fakeInterrupts();
    const { code, out } = await runInTerminal(
      [],
      [NO_ADDRESS, INTERRUPT, FEE_QUESTION],
      [ADDRESS_PROMPT],
      interrupts,
    );

    // [5.5] L2: the prompt line is ended (an empty err line) before `Cancelled.`.
    expect(seen.err).toEqual([CHAT_STARTED, ADDRESS_PROMPT, "", CANCELLED, ...FEE_TURN]);
    expect(out).toBe([turnOut([]), FEE_OUT].join("\n"));
    expect(apiPaths()).toEqual(["/v1/xrpl/fee"]);
    expect(code).toBe(0);
  });

  it("[5.4b] Cancel on the command line: Ctrl+C sends nothing and exits 2", async () => {
    const interrupts = fakeInterrupts();
    const { code, out } = await runInTerminal(
      [NO_ADDRESS],
      [INTERRUPT],
      [ADDRESS_PROMPT],
      interrupts,
    );

    // [5.5] L2: the prompt line is ended before `Cancelled.`.
    expect(seen.err).toEqual([ADDRESS_PROMPT, "", CANCELLED]);
    expect(out).toBe(turnOut([]));
    expect(seen.requests).toEqual([]);
    expect(code).toBe(2);
  });

  it("[5.4b] Ctrl+C before the prompt's read opens: fired as the format line prints, it cancels the read that opens next, and the chat goes on", async () => {
    installFetch(FEE_ROUTE);
    const interrupts = fakeInterrupts();
    let fired = false;
    // The format line is a `say` in the same batch as the next `ask`: the state is `collecting`,
    // and no read is open yet.
    const onErr = (line: string): void => {
      if (line !== ADDRESS_FORMAT || fired) return;
      fired = true;
      interrupts.fire();
    };
    const { code, out } = await runWith(
      [],
      [NO_ADDRESS, BAD_ADDRESS, FEE_QUESTION],
      { interactive: true, interrupts },
      { onErr },
    );

    expect(interrupts.heard).toBeGreaterThan(0);
    expect(seen.err).toEqual([
      CHAT_STARTED,
      ADDRESS_PROMPT,
      ADDRESS_FORMAT,
      // The read is cancelled before it opens: its prompt is never printed. [5.5] L2: the line
      // where the Ctrl+C was echoed is ended before `Cancelled.`, as for an open read.
      "",
      CANCELLED,
      ...FEE_TURN,
    ]);
    expect(out).toBe([turnOut([]), FEE_OUT].join("\n"));
    expect(apiPaths()).toEqual(["/v1/xrpl/fee"]);
    expect(code).toBe(0);
  });

  it("[5.4b] Interrupt at a prompt without colors: Cancelled. after the address prompt, and the fee question answered", async () => {
    vi.stubEnv("NO_COLOR", "1");
    installFetch(FEE_ROUTE);
    const result = await runStyled([], [NO_ADDRESS, CTRL_C, FEE_QUESTION]);
    const prompt = seen.err.indexOf(ADDRESS_PROMPT);

    expect(prompt).toBeGreaterThanOrEqual(0);
    // [5.5] L2: the prompt line is ended before `Cancelled.`.
    expect(seen.err.slice(prompt + 1, prompt + 3)).toEqual(["", CANCELLED]);
    expect(apiPaths()).toEqual(["/v1/xrpl/fee"]);
    expect(result.code).toBe(0);
  });
});

describe("[5.4b] Interrupts without a terminal", () => {
  it("[5.4b] Interrupt while the model is asked in a piped chat: no plan, the second line not read, no API request", async () => {
    const interrupts = fakeInterrupts();
    process.env["LLM_API_KEY"] = FAKE_KEY;
    installFetch({
      ...FEE_ROUTE,
      [OPENROUTER_CHAT]: interrupting(interrupts, chooses("xrpl.fee")),
    });
    const { code } = await runWith([], [NO_MATCH, FEE_QUESTION], {
      interactive: false,
      interrupts,
    });

    expect(interrupts.heard).toBeGreaterThan(0);
    expect(code).toBe(0);
    expect(chatRequests()).toHaveLength(1);
    expect(apiRequests()).toEqual([]);
    expect(seen.err.filter((line) => line.startsWith("Plan"))).toEqual([]);
    expect(seen.err).not.toContain(CANCELLED);
  });

  it("[5.4b] Interrupt without a terminal: the step's request completes, the turn prints whole, and the next line is not read", async () => {
    const interrupts = fakeInterrupts();
    installFetch({
      [`${XRPL_API}/fee`]: interrupting(interrupts, () => Response.json(recorded("xrpl", "fee"))),
    });
    const { code, out } = await runWith([], [FEE_QUESTION, FEE_QUESTION], {
      interactive: false,
      interrupts,
    });

    expect(interrupts.heard).toBeGreaterThan(0);
    expect(apiPaths()).toEqual(["/v1/xrpl/fee"]);
    expect(out).toBe(FEE_OUT);
    expect(code).toBe(0);
  });

  it("[5.4b] Decision A: a piped chat whose turn ends with options, Ctrl+C during the index read: the option lines, the hint and the cost line, and no further line read", async () => {
    const interrupts = fakeInterrupts();
    installFetch({ ...proIndexInterrupted(interrupts), ...FEE_ROUTE });
    const { out } = await runWith([], [FEE_OR_SUMMARY, FEE_QUESTION], {
      interactive: false,
      interrupts,
    });

    expect(interrupts.heard).toBeGreaterThan(0);
    expect(seen.err).toEqual([
      CHAT_STARTED,
      NO_LLM_LINE,
      optionLine(1, "xrpl.fee", indexCost),
      optionLine(2, "xrpl.account_summary", indexCost),
      TYPE_HINT,
    ]);
    expect(out).toBe(turnOut([]));
    expect(apiPaths()).toEqual([REQUIREMENTS_PATH]);
  });
});

describe("[5.4b] Batch discard", () => {
  it("[5.4b] Batch discard: NO_COLOR, Ctrl+C while the index is read for the option views, then no Option number: prompt", async () => {
    vi.stubEnv("NO_COLOR", "1");
    const interrupts = fakeInterrupts();
    installFetch(proIndexInterrupted(interrupts));
    const result = await runStyled([FEE_OR_SUMMARY], [], { interrupts });

    expect(interrupts.heard).toBeGreaterThan(0);
    expect(seen.err).not.toContain(OPTION_PROMPT);
    expect(seen.err.filter((line) => /^\d\. /u.test(line))).toEqual([]);
    expect(seen.err).toContain(CANCELLED);
    expect(apiPaths()).toEqual([REQUIREMENTS_PATH]);
    expect(result.code).toBe(2);
  });
});

// [5.5] Gaps found at the group 5 close: the styled view's no-candidate and attempt-limit blocks
// (D7: muted notes), the Spanish block, a greeting in a styled chat, and the plain view's prompt
// line ended before `Cancelled.` (L2).

/** [5.5] Each line is a muted note of the styled view at truecolor, never a failed one (D7, D-OP7 C). */
function expectMutedNotes(result: StyledResult, lines: readonly string[]): void {
  const muted = fgOf("truecolor", "muted");
  const failed = fgOf("truecolor", "failed");
  for (const line of lines) {
    expect(result.raw).toContain(`  ${muted}${line}`);
    expect(result.raw).not.toContain(`  ${failed}${line}`);
  }
}

/** [5.5] Where `text` first shows in the run's terminal output, escape sequences stripped. */
const shownAt = (result: StyledResult, text: string): number =>
  stripVTControlCharacters(result.raw).indexOf(text);

const NONE_CLOSING = "Pick a question type › none";

describe("[5.5] None of these in the styled menu", () => {
  it("[5.5] None of these on the command line: the closing line, then the block with the three suggestions and the command line's guidance", async () => {
    const result = await runStyled([FEE_OR_SUMMARY], [KEY.up, KEY.enter]);

    expectMutedNotes(result, noCandidateBlock(false));
    expect(shownAt(result, NONE_CLOSING)).toBeGreaterThanOrEqual(0);
    expect(shownAt(result, NONE_CLOSING)).toBeLessThan(shownAt(result, EN.text("noCandidate")));
    expect(seen.requests).toEqual([]);
    expect(result.code).toBe(2);
  });

  it("[5.5] None of these in a chat: the block with the three suggestions and the chat's guidance, then the next question", async () => {
    installFetch(FEE_ROUTE);
    const result = await runStyled([], [FEE_OR_SUMMARY, KEY.up, KEY.enter, FEE_QUESTION]);

    expectMutedNotes(result, noCandidateBlock(true));
    expect(shownAt(result, NONE_CLOSING)).toBeLessThan(shownAt(result, EN.text("noCandidate")));
    expect(apiPaths()).toEqual(["/v1/xrpl/fee"]);
    expect(result.code).toBe(0);
  });
});

describe("[5.5] Attempt limit in the styled view", () => {
  it("[5.5] Third rejected value in a styled chat: the format line, the left line and the guidance tail as notes, then the next question", async () => {
    installFetch(FEE_ROUTE);
    const result = await runStyled([], [NO_ADDRESS, "abc", "123", "nope", FEE_QUESTION]);

    expectMutedNotes(result, [ADDRESS_FORMAT, ATTEMPTS_USED, ...guidanceTail(true)]);
    expect(shownAt(result, ATTEMPTS_USED)).toBeLessThan(shownAt(result, suggested()[0] ?? ""));
    expect(apiPaths()).toEqual(["/v1/xrpl/fee"]);
    expect(result.code).toBe(0);
  });
});

describe("[5.5] No-candidate block in the styled view", () => {
  it("[5.5] Question with no candidate in a styled chat: the block as muted notes", async () => {
    const result = await runStyled([], [NO_MATCH]);

    expectMutedNotes(result, noCandidateBlock(true));
    expect(result.code).toBe(0);
  });

  it("[5.5] Question with no candidate in a styled chat in Spanish: the Spanish block as muted notes", async () => {
    process.env.AGENT_LANGUAGE = "es";
    const result = await runStyled([], [NO_MATCH]);

    expectMutedNotes(result, noCandidateBlock(true, "es"));
    expect(result.raw).not.toContain(EN.text("noCandidate"));
    expect(result.code).toBe(0);
  });
});

describe("[5.5] Greeting in a styled chat", () => {
  it.each([
    { line: "HEY.", language: "en" as const },
    { line: "¡Hola!", language: "es" as const },
  ])(
    "[5.5] Greeting in a styled chat: $line gets the reply in $language as muted notes, with no request",
    async ({ line, language }) => {
      const result = await runStyled([], [line]);

      expectMutedNotes(result, greetingLines(language));
      expect(seen.requests).toEqual([]);
      expect(result.code).toBe(0);
    },
  );
});

describe("[5.5] L2: the plain view ends the prompt line before Cancelled.", () => {
  it("[5.5] Ctrl+C at an open input prompt without colors: the prompt, a line break, then Cancelled. on its own line", async () => {
    vi.stubEnv("NO_COLOR", "1");
    const result = await runStyled([NO_ADDRESS], [CTRL_C]);

    // The raw `err` text, each printed line joined with a line break: the prompt's line is ended
    // by an empty line, so `Cancelled.` never follows the terminal's `^C` on the same line.
    expect(result.err).toContain(`${ADDRESS_PROMPT}\n\n${CANCELLED}`);
    expect(result.code).toBe(2);
  });

  it("[5.5] Ctrl+C at the chat prompt without colors: the line is ended before the run exits", async () => {
    vi.stubEnv("NO_COLOR", "1");
    const result = await runStyled([], [CTRL_C]);

    expect(result.interrupts.heard).toBeGreaterThan(0);
    expect(result.err).toBe(`${CHAT_STARTED}\n`);
    expect(result.code).toBe(0);
  });
});
