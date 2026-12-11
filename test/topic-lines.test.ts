import { describe, expect, it } from "vite-plus/test";
import { bundledCatalog } from "../src/catalog/load.ts";
import { profileTypes } from "../src/catalog/profiles.ts";
import { SOLANA_TYPES } from "../src/catalog/solana.ts";
import type { QuestionType } from "../src/catalog/types.ts";
import { XRPL_TYPES } from "../src/catalog/xrpl.ts";
import { messagesFor } from "../src/dialogue/messages.ts";
import { topicLines } from "../src/dialogue/topics.ts";

const ALL_TYPES: readonly QuestionType[] = [...XRPL_TYPES, ...SOLANA_TYPES];

function typeOf(id: string): QuestionType {
  const type = ALL_TYPES.find((candidate) => candidate.id === id);
  if (type === undefined) throw new Error(`No type ${id}`);
  return type;
}

const typesOf = (ids: readonly string[]): readonly QuestionType[] => ids.map(typeOf);

const TOPICS = () => bundledCatalog().topics;

// Three types of three topics; the longest id is `xrpl.account_summary` (20 characters).
const SMALL = ["xrpl.fee", "xrpl.orderbook", "xrpl.account_summary"];
const WIDTH = "xrpl.account_summary".length;
const PAD = " ".repeat(WIDTH);

describe("topicLines: layout (D8)", () => {
  it("gives a heading per topic and two lines per type, ids padded across the whole listing", () => {
    const fee = typeOf("xrpl.fee");
    const book = typeOf("xrpl.orderbook");
    const summary = typeOf("xrpl.account_summary");

    expect(topicLines(typesOf(SMALL), TOPICS(), messagesFor("en"), false)).toEqual([
      "Network (1)",
      `  ${"xrpl.fee".padEnd(WIDTH)}  ${fee.titles.en}`,
      `  ${PAD}  Example: ${fee.examples.en[0] ?? ""}`,
      "Market (1)",
      `  ${"xrpl.orderbook".padEnd(WIDTH)}  ${book.titles.en}`,
      `  ${PAD}  Example: ${book.examples.en[0] ?? ""}`,
      "Accounts and tokens (1)",
      `  ${"xrpl.account_summary".padEnd(WIDTH)}  ${summary.titles.en}`,
      `  ${PAD}  Example: ${summary.examples.en[0] ?? ""}`,
    ]);
  });

  it("with routes, adds a line of full /v1 templates joined with a comma and a space", () => {
    const prepare = typeOf("xrpl.prepare_payment");
    const width = "xrpl.prepare_payment".length;

    expect(topicLines([prepare], TOPICS(), messagesFor("en"), true)).toEqual([
      "Payments (1)",
      `  xrpl.prepare_payment  ${prepare.titles.en}`,
      `  ${" ".repeat(width)}  Example: ${prepare.examples.en[0] ?? ""}`,
      `  ${" ".repeat(width)}  Routes: /v1/xrpl/payment-readiness, /v1/xrpl/paths, /v1/xrpl/fee`,
    ]);
  });

  it("with routes, lists the tool's routes only, never its aliases", () => {
    const health = typeOf("xrpl.network_health");
    const width = "xrpl.network_health".length;

    expect(health.aliases).toEqual(["/v1/xrpl/health"]);
    expect(topicLines([health], TOPICS(), messagesFor("en"), true)).toEqual([
      "Network (1)",
      `  xrpl.network_health  ${health.titles.en}`,
      `  ${" ".repeat(width)}  Example: ${health.examples.en[0] ?? ""}`,
      `  ${" ".repeat(width)}  Routes: /v1/xrpl/network/health`,
    ]);
  });

  it("in Spanish: topic titles, type titles, examples and labels", () => {
    const fee = typeOf("xrpl.fee");
    const prepare = typeOf("xrpl.prepare_payment");
    const width = "xrpl.prepare_payment".length;

    expect(topicLines([fee, prepare], TOPICS(), messagesFor("es"), true)).toEqual([
      "Red (1)",
      `  ${"xrpl.fee".padEnd(width)}  ${fee.titles.es}`,
      `  ${" ".repeat(width)}  Ejemplo: ${fee.examples.es[0] ?? ""}`,
      `  ${" ".repeat(width)}  Rutas: /v1/xrpl/fee`,
      "Pagos (1)",
      `  xrpl.prepare_payment  ${prepare.titles.es}`,
      `  ${" ".repeat(width)}  Ejemplo: ${prepare.examples.es[0] ?? ""}`,
      `  ${" ".repeat(width)}  Rutas: /v1/xrpl/payment-readiness, /v1/xrpl/paths, /v1/xrpl/fee`,
    ]);
  });

  it("skips the topics with no type of the active profile", () => {
    const lines = topicLines(
      profileTypes("operations", ALL_TYPES),
      TOPICS(),
      messagesFor("en"),
      false,
    );
    const headings = lines.filter((line) => !line.startsWith(" "));

    expect(headings).toEqual(["Network (9)"]);
    expect(lines).toHaveLength(1 + 9 * 2);
  });

  it("keeps catalog order within a topic and counts the types of the topic", () => {
    const ids = ["xrpl.fee", "xrpl.network_health", "solana.latest_slot"];
    const lines = topicLines(typesOf(ids), TOPICS(), messagesFor("en"), false);

    expect(lines[0]).toBe("Network (3)");
    expect(
      lines.filter((_, index) => index % 2 === 1).map((line) => line.trim().split(" ")[0]),
    ).toEqual(ids);
  });

  it("pads every id to the longest id of the whole listing, with no blank line between topics", () => {
    const types = profileTypes("general", ALL_TYPES);
    const width = Math.max(...types.map(({ id }) => id.length));
    const lines = topicLines(types, TOPICS(), messagesFor("en"), false);
    const typeLines = lines.filter(
      (line) => line.startsWith("  ") && !line.trimStart().startsWith("Example:"),
    );

    expect(lines).not.toContain("");
    expect(typeLines).toHaveLength(types.length);
    for (const line of typeLines) {
      expect(line.slice(2 + width, 4 + width)).toBe("  ");
      expect(line.charAt(4 + width)).not.toBe(" ");
    }
    for (const line of lines.filter((text) => text.trimStart().startsWith("Example:"))) {
      expect(line.startsWith(`  ${" ".repeat(width)}  Example: `)).toBe(true);
    }
  });
});
