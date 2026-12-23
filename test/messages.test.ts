import { readFileSync } from "node:fs";
import { describe, expect, it } from "vite-plus/test";
import { textProblem } from "../src/catalog/schema.ts";
import { required } from "../src/catalog/types.ts";
import type { InputKind } from "../src/catalog/types.ts";
import {
  messagesFor,
  messagesOf,
  parseMessages,
  parseMessagesText,
} from "../src/dialogue/messages.ts";
import type { MessageKey } from "../src/dialogue/messages.ts";
import { NETWORKS } from "../src/networks/index.ts";
import { checkedInput } from "../src/resolve/inputs.ts";

const HEX = "0123456789ABCDEF";

interface FormatRow {
  readonly kind: InputKind;
  readonly en: string;
  readonly es: string;
  readonly example: string | undefined;
}

/** The format texts and examples of D3, kind by kind. */
const FORMATS: readonly FormatRow[] = [
  {
    kind: "xrpl-address",
    en: "An XRPL classic address: it starts with r, has 25 to 35 characters and a valid checksum.",
    es: "Una dirección clásica de XRPL: empieza por r, tiene de 25 a 35 caracteres y una suma de control válida.",
    example: "rHb9CJAWyB4rj91VRWn96DkukG4bwdtyTh",
  },
  {
    kind: "solana-address",
    en: "A Solana address: base58 characters that decode to 32 bytes.",
    es: "Una dirección de Solana: caracteres base58 que decodifican a 32 bytes.",
    example: "1".repeat(32),
  },
  {
    kind: "xrpl-asset",
    en: "XRP in capitals, RLUSD in any case, or CODE.issuer: a 3-character or 40-hexadecimal code other than XRP, a dot, and an XRPL classic address with a valid checksum.",
    es: "XRP en mayúsculas, RLUSD en mayúsculas o minúsculas, o CODIGO.emisor: un código de 3 caracteres o de 40 hexadecimales que no sea XRP, un punto y una dirección clásica de XRPL con suma de control válida.",
    example: "RLUSD",
  },
  {
    kind: "xrpl-asset-or-mpt",
    en: "XRP in capitals, RLUSD in any case, CODE.issuer (a 3-character or 40-hexadecimal code other than XRP, a dot, and an XRPL classic address), or an MPT issuance id (48 hexadecimal characters).",
    es: "XRP en mayúsculas, RLUSD en mayúsculas o minúsculas, CODIGO.emisor (un código de 3 caracteres o de 40 hexadecimales que no sea XRP, un punto y una dirección clásica de XRPL), o un id de emisión MPT (48 caracteres hexadecimales).",
    example: "XRP",
  },
  {
    kind: "solana-mint",
    en: "USDC or EURC in any case, or a token mint address: base58 characters that decode to 32 bytes.",
    es: "USDC o EURC en mayúsculas o minúsculas, o la dirección del mint de un token: caracteres base58 que decodifican a 32 bytes.",
    example: "USDC",
  },
  {
    kind: "solana-mint-or-sol",
    en: "SOL in capitals, USDC or EURC in any case, or a token mint address: base58 characters that decode to 32 bytes.",
    es: "SOL en mayúsculas, USDC o EURC en mayúsculas o minúsculas, o la dirección del mint de un token: caracteres base58 que decodifican a 32 bytes.",
    example: "SOL",
  },
  {
    kind: "xrpl-currency",
    en: "XRP, RLUSD, a 3-character code (letters, digits or ?!@#$%^&*<>(){}[]|), or 40 hexadecimal characters other than XRP's.",
    es: "XRP, RLUSD, un código de 3 caracteres (letras, dígitos o ?!@#$%^&*<>(){}[]|), o 40 caracteres hexadecimales que no sean los de XRP.",
    example: "RLUSD",
  },
  {
    kind: "decimal",
    en: "A number: digits, and for decimals a dot with digits on both sides, with no sign, exponent or thousands separator.",
    es: "Un número: dígitos y, para decimales, un punto con dígitos a ambos lados, sin signo, exponente ni separador de miles.",
    example: "12.5",
  },
  {
    kind: "digits",
    en: "A whole number in the token's smallest unit: digits only.",
    es: "Un número entero en la unidad mínima del token: solo dígitos.",
    example: "1000000",
  },
  {
    kind: "integer",
    en: "A whole number: digits only, up to 9007199254740991.",
    es: "Un número entero: solo dígitos, hasta 9007199254740991.",
    example: "10",
  },
  { kind: "boolean", en: "true or false.", es: "true o false.", example: "true" },
  {
    kind: "hex64",
    en: "64 hexadecimal characters.",
    es: "64 caracteres hexadecimales.",
    example: HEX.repeat(4),
  },
  {
    kind: "hex48",
    en: "48 hexadecimal characters.",
    es: "48 caracteres hexadecimales.",
    example: HEX.repeat(3),
  },
  {
    kind: "base58-signature",
    en: "A Solana transaction signature: 64 bytes in base58.",
    es: "Una firma de transacción de Solana: 64 bytes en base58.",
    example: "1".repeat(64),
  },
  {
    kind: "base58-32",
    en: "A Solana blockhash: base58 characters that decode to 32 bytes.",
    es: "Un blockhash de Solana: caracteres base58 que decodifican a 32 bytes.",
    example: "1".repeat(32),
  },
  {
    kind: "word",
    en: "One word with no spaces, at most 128 characters.",
    es: "Una palabra sin espacios, de 128 caracteres como máximo.",
    example: undefined,
  },
];

const KINDS_WITH_EXAMPLE = FORMATS.filter(({ example }) => example !== undefined);

const MESSAGE_KEYS: readonly MessageKey[] = [
  "ready",
  "chatStarted",
  "readyHint",
  "nextHint",
  "optionPrompt",
  "optionFormat",
  "requiredPrompt",
  "optionalPrompt",
  "formatWithExample",
  "notUsed",
  "testNetwork",
  "attemptsUsed",
  "cancelled",
  "nothingToCancel",
  "nothingToGoBack",
  "unknownCommand",
  "noCandidate",
  "noCandidateChat",
  "noCandidateCommandLine",
  "greeting",
  "networksBoth",
  "commands",
  "helpIntro",
  "helpHelp",
  "helpTopics",
  "helpCancel",
  "helpBack",
  "helpExit",
  "listHeading",
  "listExample",
  "listRoutes",
];

interface RawFormat {
  format: string;
  example?: string;
}
type RawLanguage = Record<string, unknown> & { format: Record<string, RawFormat> };
type RawFile = Record<"en" | "es", RawLanguage>;

/** The bundled file as data, read fresh so that a test may change its copy. */
function bundled(): RawFile {
  const text = readFileSync(new URL("../src/dialogue/messages.json", import.meta.url), "utf8");
  return JSON.parse(text) as RawFile;
}

/** The text of a key in a raw language; a failure if it is not a string. */
function textOf(language: RawLanguage, key: string): string {
  const value = language[key];
  if (typeof value !== "string") throw new Error(`No text for ${key}`);
  return value;
}

function formatOf(language: RawLanguage, kind: InputKind): RawFormat {
  const entry = language.format[kind];
  if (entry === undefined) throw new Error(`No format for ${kind}`);
  return entry;
}

/** The `{name}` placeholders of a text, sorted, without repeats. */
function placeholders(value: string): string[] {
  const names = [...value.matchAll(/\{([A-Za-z]+)\}/g)].map((found) => found[1] ?? "");
  return [...new Set(names)].toSorted();
}

/** The texts of a raw language, key by key, the formats left out. */
function textsOf(language: RawLanguage): [string, string][] {
  return Object.entries(language)
    .filter(([key]) => key !== "format")
    .map(([key]) => [key, textOf(language, key)]);
}

/** Whether the kind's check takes the example: the `CheckResult` must be `{ ok: true, value }`. */
function passesCheck(kind: InputKind, example: string): boolean {
  return checkedInput(required("value", kind, "A value"), example, NETWORKS).ok;
}

describe("Message catalog holds both languages", () => {
  it("parses as shipped", () => {
    expect(() => parseMessages(bundled())).not.toThrow();
  });

  it("holds the keys of MessageKey and the formats, in both languages", () => {
    const file = bundled();

    for (const language of [file.en, file.es]) {
      expect(Object.keys(language).toSorted()).toEqual(
        [...MESSAGE_KEYS, "format"].map(String).toSorted(),
      );
      expect(Object.keys(language.format).toSorted()).toEqual(
        FORMATS.map(({ kind }) => kind).toSorted(),
      );
    }
  });

  it.each(MESSAGE_KEYS)("%s holds the same placeholders in both languages", (key) => {
    const file = bundled();

    expect(placeholders(textOf(file.es, key))).toEqual(placeholders(textOf(file.en, key)));
  });

  it("every text passes the catalog's text rule, is one line and holds at most 240 characters", () => {
    const file = bundled();
    const all = [file.en, file.es].flatMap((language) => [
      ...textsOf(language).map(([, value]) => value),
      ...Object.values(language.format).flatMap(({ format, example }) => [format, example ?? "x"]),
    ]);

    expect(all.length).toBeGreaterThan(MESSAGE_KEYS.length * 2);
    for (const value of all) {
      expect(textProblem(value)).toBeUndefined();
      expect(value).not.toContain("\n");
      expect(value.length).toBeLessThanOrEqual(240);
    }
  });
});

describe("Format texts", () => {
  it.each(FORMATS)("$kind: format and example in both languages", ({ kind, en, es, example }) => {
    const file = bundled();

    expect(formatOf(file.en, kind).format).toBe(en);
    expect(formatOf(file.es, kind).format).toBe(es);
    expect(formatOf(file.en, kind).example).toBe(example);
    expect(formatOf(file.es, kind).example).toBe(example);
  });

  it("holds no example for word and one for each of the 15 other kinds", () => {
    const file = bundled();

    expect(KINDS_WITH_EXAMPLE).toHaveLength(15);
    expect("example" in formatOf(file.en, "word")).toBe(false);
    expect("example" in formatOf(file.es, "word")).toBe(false);
    for (const { kind } of KINDS_WITH_EXAMPLE) {
      expect(typeof formatOf(file.en, kind).example).toBe("string");
      expect(typeof formatOf(file.es, kind).example).toBe("string");
    }
  });

  it.each(KINDS_WITH_EXAMPLE)("the example of $kind passes the kind's check", ({ kind }) => {
    const file = bundled();

    for (const language of [file.en, file.es]) {
      expect(passesCheck(kind, formatOf(language, kind).example ?? "")).toBe(true);
    }
  });

  it("the check of an example fails on a value of another shape", () => {
    expect(passesCheck("hex64", "not hex")).toBe(false);
    expect(passesCheck("boolean", "maybe")).toBe(false);
  });

  it.each(FORMATS)("formatLine of $kind composes the line in each language", (row) => {
    const english = messagesFor("en");
    const spanish = messagesFor("es");

    expect(english.language).toBe("en");
    expect(spanish.language).toBe("es");
    const withExample = (format: string, label: string): string =>
      row.example === undefined ? format : `${format} ${label} ${row.example}`;

    expect(english.formatLine(row.kind)).toBe(withExample(row.en, "Example:"));
    expect(spanish.formatLine(row.kind)).toBe(withExample(row.es, "Ejemplo:"));
  });

  it("the integer format names the largest whole number", () => {
    expect(messagesFor("en").formatLine("integer")).toBe(
      "A whole number: digits only, up to 9007199254740991. Example: 10",
    );
  });

  it("the word format line has no example", () => {
    expect(messagesFor("en").formatLine("word")).not.toContain("Example");
    expect(messagesFor("es").formatLine("word")).not.toContain("Ejemplo");
  });
});

const REFUSAL_HEAD = "The message catalog src/dialogue/messages.json is not valid: ";
const MAX_BYTES = 262_144;

/** The bundled file as JSON text of exactly `bytes` bytes: spaces after the JSON. */
function textOfSize(bytes: number): string {
  const json = JSON.stringify(bundled());
  return json + " ".repeat(bytes - Buffer.byteLength(json));
}

describe("parseMessagesText", () => {
  it("takes the bundled text", () => {
    expect(() => parseMessagesText(JSON.stringify(bundled()))).not.toThrow();
  });

  it("refuses text that is not JSON, naming it and never echoing it", () => {
    const text = '{"en": SECRET_CONTENT_HERE';

    expect(() => parseMessagesText(text)).toThrow(REFUSAL_HEAD + "(root): not valid JSON");
    expect(() => parseMessagesText(text)).not.toThrow(/SECRET_CONTENT_HERE/);
  });

  it("takes exactly 262144 bytes and refuses 262145", () => {
    expect(Buffer.byteLength(textOfSize(MAX_BYTES))).toBe(MAX_BYTES);
    expect(() => parseMessagesText(textOfSize(MAX_BYTES))).not.toThrow();
    expect(() => parseMessagesText(textOfSize(MAX_BYTES + 1))).toThrow(
      REFUSAL_HEAD + "(root): larger than 262144 bytes",
    );
  });

  it("checks the size before parsing, with a size-only line", () => {
    const text = `SECRET_CONTENT_HERE${"x".repeat(MAX_BYTES)}`;

    expect(() => parseMessagesText(text)).toThrow(/larger than 262144 bytes/);
    expect(() => parseMessagesText(text)).not.toThrow(/not valid JSON|SECRET_CONTENT_HERE/);
  });

  it("counts bytes, not characters", () => {
    const text = `"${"ñ".repeat(MAX_BYTES / 2)}"`;

    expect(text.length).toBeLessThanOrEqual(MAX_BYTES);
    expect(Buffer.byteLength(text)).toBeGreaterThan(MAX_BYTES);
    expect(() => parseMessagesText(text)).toThrow(/larger than 262144 bytes/);
  });
});

describe("parseMessages with invalid data", () => {
  it.each(["en", "es"] as const)(
    "refuses a kind without an example in %s alone, naming that example",
    (language) => {
      const file = bundled();
      delete file[language].format["decimal"]?.example;

      expect(() => parseMessages(file)).toThrow(
        new RegExp(`${language}\\.format\\.decimal\\.example`),
      );
    },
  );

  it("refuses word with an example, with the exact line and without the value", () => {
    const file = bundled();
    formatOf(file.en, "word").example = "INJECTED_VALUE";

    expect(() => parseMessages(file)).toThrow(REFUSAL_HEAD + "en.format.word: unknown member.");
    expect(() => parseMessages(file)).not.toThrow(/INJECTED_VALUE/);
  });

  it("refuses a key missing in Spanish", () => {
    const file = bundled();
    delete file.es["ready"];

    expect(() => parseMessages(file)).toThrow(/\S/);
  });

  it("refuses a key missing in English", () => {
    const file = bundled();
    delete file.en["cancelled"];

    expect(() => parseMessages(file)).toThrow(/\S/);
  });

  it("refuses an unknown key, with the exact line and without the key", () => {
    const file = bundled();
    file.es["INJECTED_KEY"] = "Extra";

    expect(() => parseMessages(file)).toThrow(REFUSAL_HEAD + "es: unknown member.");
    expect(() => parseMessages(file)).not.toThrow(/INJECTED_KEY/);
  });

  it("refuses a placeholder that differs between the languages", () => {
    const file = bundled();
    file.es["optionFormat"] = textOf(file.es, "optionFormat").replace("{count}", "{total}");

    expect(() => parseMessages(file)).toThrow(/\S/);
  });

  it("refuses a Spanish text that drops a placeholder", () => {
    const file = bundled();
    file.es["ready"] = "Listo.";

    expect(() => parseMessages(file)).toThrow(/\S/);
  });

  it("refuses a text that breaks the text rule", () => {
    const file = bundled();
    file.en["ready"] = " Ready.";

    expect(() => parseMessages(file)).toThrow(/\S/);
  });

  it("refuses a text of more than one line", () => {
    const file = bundled();
    file.en["cancelled"] = "Cancelled.\nTwice.";

    expect(() => parseMessages(file)).toThrow(/\S/);
  });

  it("refuses a text over 240 characters", () => {
    const file = bundled();
    file.en["cancelled"] = "x".repeat(241);

    expect(() => parseMessages(file)).toThrow(/\S/);
  });
});

describe("Messages.text", () => {
  it("fills the placeholders in each language", () => {
    expect(messagesFor("en").text("ready", { networks: "XRPL" })).toBe("Ready. Ask me about XRPL.");
    expect(messagesFor("es").text("ready", { networks: "XRPL" })).toBe(
      "Listo. Pregúntame sobre XRPL.",
    );
  });

  it("gives a text with no placeholder as it is", () => {
    expect(messagesFor("en").text("cancelled")).toBe("Cancelled.");
    expect(messagesFor("es").text("cancelled")).toBe("Cancelado.");
  });

  it("throws when a placeholder has no param", () => {
    expect(() => messagesFor("en").text("optionFormat")).toThrow(/\S/);
    expect(() => messagesFor("en").text("optionFormat", {})).toThrow(/\S/);
    expect(() => messagesFor("es").text("listHeading", { topic: "Fees" })).toThrow(/\S/);
  });

  it("fills a text with two placeholders in one pass", () => {
    expect(messagesFor("en").text("listHeading", { topic: "Fees", count: "3" })).toBe("Fees (3)");
  });

  it("never scans a filled value again", () => {
    const text = messagesFor("en").text("listHeading", { topic: "{count}", count: "3" });

    expect(text).toBe("{count} (3)");
    expect(messagesFor("en").text("commands", { commands: "{commands}" })).toBe(
      "Commands: {commands}.",
    );
  });

  it("a placeholder named like an inherited member is a missing param, never function text", () => {
    const file = bundled();
    file.en["cancelled"] = "Cancelled {constructor}.";
    file.es["cancelled"] = "Cancelado {constructor}.";

    for (const language of ["en", "es"] as const) {
      const messages = messagesOf(parseMessages(file), language);

      expect(() => messages.text("cancelled")).toThrow(/constructor/);
      expect(() => messages.text("cancelled", {})).toThrow(/constructor/);
      expect(messages.text("cancelled", { constructor: "x" })).toContain("x");
    }
  });
});

describe("Spanish texts name the English commands (D-OP6)", () => {
  it.each([
    [
      "chatStarted",
      "Chat iniciado. Escribe /help para ver los comandos. Termínalo con /exit o Ctrl+D (Ctrl+Z y luego Enter en Windows).",
    ],
    ["readyHint", "/help para los comandos · Ctrl+D para salir"],
    ["nextHint", "Haz otra pregunta, /help, o Ctrl+D para salir"],
    ["noCandidateChat", "Escribe /topics para ver todas las preguntas, o /help."],
  ] as const)("es %s is the D12 text", (key, text) => {
    expect(textOf(bundled().es, key)).toBe(text);
    expect(messagesFor("es").text(key)).toBe(text);
  });

  it.each([
    [
      "chatStarted",
      "Chat started. Type /help for the commands. End it with /exit or Ctrl+D (Ctrl+Z, then Enter, on Windows).",
    ],
    ["readyHint", "/help for commands · Ctrl+D to quit"],
    ["nextHint", "Ask another question, /help, or Ctrl+D to quit"],
    ["noCandidateChat", "Type /topics to see every question, or /help."],
  ] as const)("en %s is the D12 text", (key, text) => {
    expect(textOf(bundled().en, key)).toBe(text);
  });

  it("no Spanish text holds a former alias", () => {
    const file = bundled();
    const texts = [
      ...textsOf(file.es).map(([, value]) => value),
      ...Object.values(file.es.format).flatMap(({ format, example }) => [format, example ?? ""]),
    ];
    const aliases = ["/ayuda", "/temas", "/salir", "/cancelar", "/atras"];

    expect(texts.length).toBeGreaterThan(MESSAGE_KEYS.length);
    expect(texts.filter((value) => aliases.some((alias) => value.includes(alias)))).toEqual([]);
  });
});
