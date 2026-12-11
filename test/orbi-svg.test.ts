import { readFileSync } from "node:fs";
import { describe, expect, it } from "vite-plus/test";
import { orbiSvg } from "../scripts/orbi-svg.ts";
import { HEX } from "../src/ui/palette.ts";
import type { Role } from "../src/ui/palette.ts";
import { orbiPixels } from "../src/ui/orbi.ts";
import type { OrbiState } from "../src/ui/orbi.ts";

const STATES: readonly OrbiState[] = ["idle", "working", "done"];
/** The only elements the image may hold. */
const ALLOWED_ELEMENTS: ReadonlySet<string> = new Set(["svg", "title", "style", "g", "rect"]);
const SVG_NAMESPACE = "http://www.w3.org/2000/svg";

const committed = (): Buffer =>
  readFileSync(new URL("../.github/assets/orbi.svg", import.meta.url));

/** One square pixel: its column, its row and its fill. */
type Pixel = string;

const pixelOf = (column: number, row: number, fill: string): Pixel =>
  `${column},${row},${fill.toLowerCase()}`;

/** The pixels that the grid of a state draws, with the palette's colors. */
function gridPixels(state: OrbiState): Pixel[] {
  const grid: readonly (readonly (Role | undefined)[])[] = orbiPixels(state);
  return grid.flatMap((cells, row) =>
    cells.flatMap((role, column) => (role === undefined ? [] : [pixelOf(column, row, HEX[role])])),
  );
}

const RECT =
  /<rect x="(\d+)" y="(\d+)" width="(\d+)" height="(\d+)" fill="(#[0-9a-fA-F]{6})"\s*\/>/g;
const STATE_GROUP = /<g class="orbi-(idle|working|done)"[^>]*>([\s\S]*?)<\/g>/g;

/** The pixels of the `<rect>` elements of a text, each at `x / size`, `y / size`. */
function rectPixels(text: string, size: number): Pixel[] {
  return Array.from(text.matchAll(RECT), ([, x = "", y = "", , , fill = ""]) =>
    pixelOf(Number(x) / size, Number(y) / size, fill),
  );
}

/** The side of one pixel: the width of the first `<rect>`. */
function pixelSize(svg: string): number {
  return Number(/<rect x="\d+" y="\d+" width="(\d+)"/.exec(svg)?.[1] ?? Number.NaN);
}

/** The pixels drawn for a state: those outside every state group, and those of its own group. */
function statePixels(svg: string, state: OrbiState): Pixel[] {
  const size = pixelSize(svg);
  const shared = svg.replace(STATE_GROUP, "");
  const own = Array.from(svg.matchAll(STATE_GROUP)).find(([, name]) => name === state)?.[2] ?? "";
  return [...rectPixels(shared, size), ...rectPixels(own, size)];
}

/** The body of the `prefers-reduced-motion: reduce` block of a style sheet. */
function reducedMotionBlock(style: string): string {
  const at = style.search(/@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{/);
  if (at === -1) return "";
  const open = style.indexOf("{", at);
  return style.slice(open + 1, style.indexOf("}\n}", open) + 1);
}

/** The declarations that the rules of a block give one class, as `property: value` pairs. */
function declarationsFor(block: string, className: string): Record<string, string> {
  const rules = Array.from(block.matchAll(/([^{}]+)\{([^{}]*)\}/g));
  const own = rules.filter(([, selectors = ""]) =>
    selectors.split(",").some((selector) => selector.trim() === `.${className}`),
  );
  const pairs = own.flatMap(([, , body = ""]) =>
    body
      .split(";")
      .map((part) => part.split(":").map((text) => text.trim()))
      .filter(([property]) => property !== undefined && property !== ""),
  );
  return Object.fromEntries(pairs);
}

describe("Orbi image matches its generator and is inert", () => {
  it.each([
    { state: "idle", opacity: "1" },
    { state: "working", opacity: "0" },
    { state: "done", opacity: "0" },
  ])(
    "Orbi image matches its generator and is inert: reduced motion shows $state at opacity $opacity, still",
    ({ state, opacity }) => {
      const svg: string = orbiSvg();
      const style = /<style>([\s\S]*?)<\/style>/.exec(svg)?.[1] ?? "";

      expect(declarationsFor(reducedMotionBlock(style), `orbi-${state}`)).toEqual({
        animation: "none",
        opacity,
      });
    },
  );

  it("Orbi image matches its generator and is inert: the committed file is the generated one", () => {
    const svg: string = orbiSvg();
    expect(Buffer.from(svg, "utf8").equals(committed())).toBe(true);
  });

  it.each(STATES)(
    "Orbi image matches its generator and is inert: the %s pixels are the mini Orbi grid",
    (state) => {
      const svg: string = orbiSvg();
      const size = pixelSize(svg);
      const rects = Array.from(svg.matchAll(RECT));

      expect(Number.isInteger(size) && size > 0).toBe(true);
      // Square pixels of one size, one per `<rect>`.
      expect(
        rects.filter(([, , , width, height]) => width !== `${size}` || height !== `${size}`),
      ).toEqual([]);
      expect(statePixels(svg, state).toSorted()).toEqual(gridPixels(state).toSorted());
    },
  );

  it("Orbi image matches its generator and is inert: role, title and the CSS animation", () => {
    const svg: string = orbiSvg();
    const style = /<style>([\s\S]*?)<\/style>/.exec(svg)?.[1] ?? "";

    expect(svg).toMatch(/^<svg [^>]*role="img"/);
    expect(svg).toMatch(/<title>[^<]+<\/title>/);
    expect(style).toMatch(/@keyframes\s/);
    expect(style).toMatch(/@media\s*\(prefers-reduced-motion:\s*reduce\)/);
    for (const state of STATES) expect(style).toContain(`.orbi-${state}`);
  });

  it("Orbi image matches its generator and is inert: nothing runs or loads", () => {
    const svg: string = orbiSvg();
    const urls = Array.from(svg.matchAll(/[a-z][a-z0-9+.-]*:\/\/[^\s"'<>)]*/gi), ([url]) => url);

    const elements = new Set(Array.from(svg.matchAll(/<\/?([^\s/>]+)/g), ([, name = ""]) => name));

    expect([...elements].filter((name) => !ALLOWED_ELEMENTS.has(name))).toEqual([]);
    expect(svg).not.toMatch(/<[!?]/);
    expect(svg).not.toMatch(/href/i);
    expect(svg).not.toMatch(/\son[a-z]+\s*=/i);
    expect(svg).not.toMatch(/url\(|@import|data:|javascript:/i);
    expect(urls.filter((url) => url !== SVG_NAMESPACE)).toEqual([]);
  });
});
