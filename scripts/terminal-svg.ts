import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { DISCLAIMER } from "../src/agent-tools.ts";
import { XRPL_TYPES } from "../src/catalog/xrpl.ts";
import { messagesFor } from "../src/dialogue/messages.ts";
import type { PlanView } from "../src/engine/plan.ts";
import type { ApiCall } from "../src/networks/index.ts";
import { HEX, paint } from "../src/ui/palette.ts";
import {
  costLines,
  disclaimerLines,
  headerText,
  repeatLine,
  sectionHeading,
  sideWidthOf,
  startBanner,
  stepLine,
  turnBlock,
} from "../src/ui/render.ts";
import type { Status } from "../src/ui/render.ts";

/**
 * The README's terminal image: one answered free turn of the styled view, drawn from the starter's
 * own renderers over fixed sample data, so it shows what the screen shows. Run it from the
 * repository root with `node scripts/terminal-svg.ts`; it writes `.github/assets/terminal.svg`.
 */

const DEPTH = "truecolor";
/** The terminal is 80 columns wide; the view is at most 72 wide. */
const COLUMNS = 80;
const WIDTH = 72;
const CELL_WIDTH = 10;
const CELL_HEIGHT = 20;
const PADDING = 24;
const FONT_SIZE = 16;
const BASELINE = 15;
const ESC = String.fromCodePoint(0x1b);
const FONT = 'ui-monospace, SFMono-Regular, Menlo, Consolas, "DejaVu Sans Mono", monospace';
const TITLE =
  "pnpm agent answering the question xrpl fee now: the start banner with Orbi, the Plan section with each API route and its cost, then the Answer, Cost and Repeat lines and the disclaimer";

/** A fixed sample of what the fee route answers; only the answer's text depends on it. */
const SAMPLE_FEE = {
  fee: { economy_drops: 10, standard_drops: 10, priority_drops: 12 },
  congestion: { band: "low" },
  queue_full: false,
};

interface Style {
  readonly fg: string | undefined;
  readonly bg: string | undefined;
  readonly bold: boolean;
}

interface Cell {
  readonly char: string;
  readonly style: Style;
}

const PLAIN: Style = { fg: undefined, bg: undefined, bold: false };

function hexOf(red: number, green: number, blue: number): string {
  const part = (value: number): string => value.toString(16).padStart(2, "0");
  return `#${part(red)}${part(green)}${part(blue)}`;
}

const SIMPLE_CODES: ReadonlyMap<number, Partial<Style>> = new Map([
  [1, { bold: true }],
  [22, { bold: false }],
  [39, { fg: undefined }],
  [49, { bg: undefined }],
]);

/** The change of a 24-bit color sequence, `38;2;r;g;b` for the foreground and `48;2;r;g;b` for the background. */
function colorChange(params: readonly number[]): Partial<Style> {
  const [code, mode, ...channels] = params;
  if (mode !== 2) return {};
  const [red, green, blue] = channels.map((channel) => channel ?? 0);
  const color = hexOf(red ?? 0, green ?? 0, blue ?? 0);
  if (code === 38) return { fg: color };
  return code === 48 ? { bg: color } : {};
}

/** The style after one `ESC[...m` sequence of the palette: bold, a 24-bit color or the closing of one. */
function applySgr(style: Style, params: readonly number[]): Style {
  return { ...style, ...(SIMPLE_CODES.get(params[0] ?? 0) ?? colorChange(params)) };
}

/** The index of the `m` that ends the `ESC[...m` sequence at `at`; -1 when it is not a complete one. */
function sgrEnd(line: string, at: number): number {
  if (line[at + 1] !== "[") return -1;
  let end = at + 2;
  while (end < line.length && "0123456789;".includes(line[end] ?? "")) end += 1;
  return line[end] === "m" ? end : -1;
}

/** The numbers of the sequence from `at` to its `m` at `end`. */
function sgrParams(line: string, at: number, end: number): readonly number[] {
  return line
    .slice(at + 2, end)
    .split(";")
    .map(Number);
}

/** The style and the next index after the escape at `at`; a sequence that is not a complete SGR is skipped alone, so the loop always advances. */
function afterEscape(line: string, at: number, style: Style): { style: Style; at: number } {
  const end = sgrEnd(line, at);
  if (end < 0) return { style, at: at + 1 };
  return { style: applySgr(style, sgrParams(line, at, end)), at: end + 1 };
}

/** The cells of one line of the view: each character with the style its escape sequences give it. */
function cellsOf(line: string): readonly Cell[] {
  const cells: Cell[] = [];
  let style = PLAIN;
  let at = 0;
  while (at < line.length) {
    if (line.codePointAt(at) === ESC.codePointAt(0)) {
      const next = afterEscape(line, at, style);
      style = next.style;
      at = next.at;
      continue;
    }
    const char = String.fromCodePoint(line.codePointAt(at) ?? 0);
    cells.push({ char, style });
    at += char.length;
  }
  return cells;
}

/** The terminal's rows for a line: a line wider than the columns wraps onto the next row. */
function rowsOf(line: string): readonly (readonly Cell[])[] {
  const cells = cellsOf(line);
  const count = Math.max(1, Math.ceil(cells.length / COLUMNS));
  return Array.from({ length: count }, (_, row) => cells.slice(row * COLUMNS, (row + 1) * COLUMNS));
}

type Rect = readonly [x: number, y: number, width: number, height: number];

const HALF_WIDTH = CELL_WIDTH / 2;
const HALF_HEIGHT = CELL_HEIGHT / 2;
const TOP_LEFT: Rect = [0, 0, HALF_WIDTH, HALF_HEIGHT];
const TOP_RIGHT: Rect = [HALF_WIDTH, 0, HALF_WIDTH, HALF_HEIGHT];
const BOTTOM_LEFT: Rect = [0, HALF_HEIGHT, HALF_WIDTH, HALF_HEIGHT];
const BOTTOM_RIGHT: Rect = [HALF_WIDTH, HALF_HEIGHT, HALF_WIDTH, HALF_HEIGHT];
const TOP: Rect = [0, 0, CELL_WIDTH, HALF_HEIGHT];
const BOTTOM: Rect = [0, HALF_HEIGHT, CELL_WIDTH, HALF_HEIGHT];
const LEFT: Rect = [0, 0, HALF_WIDTH, CELL_HEIGHT];
const RIGHT: Rect = [HALF_WIDTH, 0, HALF_WIDTH, CELL_HEIGHT];

/** The block and quadrant glyphs, each as the rectangles of its filled parts. */
const BLOCKS: ReadonlyMap<string, readonly Rect[]> = new Map([
  ["▀", [TOP]],
  ["▄", [BOTTOM]],
  ["█", [[0, 0, CELL_WIDTH, CELL_HEIGHT]]],
  ["▌", [LEFT]],
  ["▐", [RIGHT]],
  ["▘", [TOP_LEFT]],
  ["▝", [TOP_RIGHT]],
  ["▖", [BOTTOM_LEFT]],
  ["▗", [BOTTOM_RIGHT]],
  ["▚", [TOP_LEFT, BOTTOM_RIGHT]],
  ["▞", [TOP_RIGHT, BOTTOM_LEFT]],
  ["▙", [LEFT, BOTTOM_RIGHT]],
  ["▛", [TOP, BOTTOM_LEFT]],
  ["▜", [TOP, BOTTOM_RIGHT]],
  ["▟", [RIGHT, BOTTOM_LEFT]],
]);

function escaped(text: string): string {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

function rect(x: number, y: number, width: number, height: number, fill: string): string {
  return `<rect x="${x}" y="${y}" width="${width}" height="${height}" fill="${fill}"/>`;
}

/** The backgrounds of a row, one rectangle for each run of cells with the same background. */
function backgrounds(cells: readonly Cell[], top: number): readonly string[] {
  const found: string[] = [];
  let start = 0;
  const flush = (end: number): void => {
    const color = cells[start]?.style.bg;
    if (color === undefined) return;
    found.push(
      rect(PADDING + start * CELL_WIDTH, top, (end - start) * CELL_WIDTH, CELL_HEIGHT, color),
    );
  };
  cells.forEach((cell, at) => {
    if (cell.style.bg === cells[start]?.style.bg) return;
    flush(at);
    start = at;
  });
  flush(cells.length);
  return found;
}

/** The filled parts of the block glyphs of a row, in the glyph's own color. */
function blocks(cells: readonly Cell[], top: number): readonly string[] {
  return cells.flatMap(({ char, style }, index) =>
    (BLOCKS.get(char) ?? []).map(([x, y, width, height]) =>
      rect(PADDING + index * CELL_WIDTH + x, top + y, width, height, style.fg ?? HEX.white),
    ),
  );
}

function textElement(run: readonly Cell[], from: number, top: number): string {
  const style = run[0]?.style ?? PLAIN;
  const text = run.map(({ char }) => char).join("");
  const length = run.length > 1 ? ` textLength="${run.length * CELL_WIDTH}"` : "";
  const weight = style.bold ? ' font-weight="700"' : "";
  const x = PADDING + from * CELL_WIDTH;
  const y = top + BASELINE;
  return `<text x="${x}" y="${y}" fill="${style.fg ?? HEX.white}"${weight}${length}>${escaped(text)}</text>`;
}

function isDrawn({ char }: Cell): boolean {
  return char !== " " && !BLOCKS.has(char);
}

function sameStyle(a: Cell | undefined, b: Cell | undefined): boolean {
  return a?.style.fg === b?.style.fg && a?.style.bold === b?.style.bold;
}

/** The text of a row, one element for each run of characters with one color and weight; spaces draw nothing. */
function texts(cells: readonly Cell[], top: number): readonly string[] {
  const found: string[] = [];
  let start = -1;
  const flush = (end: number): void => {
    if (start >= 0) found.push(textElement(cells.slice(start, end), start, top));
    start = -1;
  };
  cells.forEach((cell, at) => {
    if (!isDrawn(cell)) return flush(at);
    if (start >= 0 && !sameStyle(cell, cells[start])) flush(at);
    if (start < 0) start = at;
  });
  flush(cells.length);
  return found;
}

function rowElements(cells: readonly Cell[], row: number): readonly string[] {
  const top = PADDING + row * CELL_HEIGHT;
  return [...backgrounds(cells, top), ...blocks(cells, top), ...texts(cells, top)];
}

/** The plan of the `xrpl.fee` type, as `planView` has it, with the route's cost text fixed. */
function feePlan(): { readonly plan: PlanView; readonly tool: string } {
  const type = XRPL_TYPES.find(({ id }) => id === "xrpl.fee");
  if (type === undefined) throw new Error("The catalog has no xrpl.fee type");
  const routes = type.plan.flatMap((step) => step.routes);
  const plan: PlanView = {
    id: type.id,
    title: type.title,
    network: type.network,
    chosenBy: "rules",
    routes: routes.map((route) => ({ route, cost: "free (daily quota)" })),
    inputs: [],
    repeat: `pnpm agent --type ${type.id}`,
  };
  return { plan, tool: type.plan[0]?.tool ?? "" };
}

/** The lines of the screen: the banner, the question, the done turn block, the answer, the cost and the repeat line. */
function screenLines(): readonly string[] {
  const { plan, tool } = feePlan();
  const type = XRPL_TYPES.find(({ id }) => id === plan.id);
  const width = WIDTH;
  const header = headerText(DEPTH, sideWidthOf(COLUMNS, width), {
    networks: ["xrpl", "solana"],
    tier: "free",
    profile: "general",
    mode: "balanced",
  });
  const messages = messagesFor("en");
  const ready: Status = { kind: "ready", networks: ["xrpl", "solana"], chat: false, messages };
  const call: ApiCall = { path: plan.routes[0]?.route ?? "", ok: true, cost: { kind: "none" } };
  const done: Status = { kind: "done", calls: [call], chat: false, messages };
  const answer = type?.conclude([SAMPLE_FEE]) ?? "";
  return [
    ...startBanner(DEPTH, width, { header, status: ready, columns: COLUMNS }),
    `${paint(DEPTH, "brand", "ask")}  xrpl fee now`,
    "",
    ...turnBlock(DEPTH, width, {
      columns: COLUMNS,
      header,
      status: done,
      plan,
      steps: [stepLine(DEPTH, "ok", tool, `${tool}: ok`)],
    }),
    "",
    sectionHeading(DEPTH, width, "Answer"),
    `  ${answer}`,
    "",
    ...costLines(DEPTH, width, { calls: [call], creditsBefore: undefined }),
    "",
    repeatLine(DEPTH, plan),
    "",
    ...disclaimerLines(DEPTH, width, DISCLAIMER),
  ];
}

/** The image as an SVG document: the same text on every run, with no date and no random part. */
export function terminalSvg(): string {
  const rows = screenLines().flatMap(rowsOf);
  const width = COLUMNS * CELL_WIDTH + 2 * PADDING;
  const height = rows.length * CELL_HEIGHT + 2 * PADDING;
  const body = rows.flatMap((cells, row) => rowElements(cells, row));
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" role="img" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`,
    `<title>${escaped(TITLE)}</title>`,
    `<rect width="${width}" height="${height}" rx="12" fill="${HEX.ink}"/>`,
    `<rect x="0.5" y="0.5" width="${width - 1}" height="${height - 1}" rx="12" fill="none" stroke="#1c2a40"/>`,
    `<g font-family='${FONT}' font-size="${FONT_SIZE}" xml:space="preserve">`,
    `<g shape-rendering="crispEdges">`,
    ...body.filter((element) => element.startsWith("<rect")),
    `</g>`,
    ...body.filter((element) => element.startsWith("<text")),
    `</g>`,
    `</svg>`,
    "",
  ].join("\n");
}

if (import.meta.main) {
  // The path below is relative to the repository root, wherever the script is run from.
  process.chdir(fileURLToPath(new URL("..", import.meta.url)));
  writeFileSync(".github/assets/terminal.svg", terminalSvg());
}
