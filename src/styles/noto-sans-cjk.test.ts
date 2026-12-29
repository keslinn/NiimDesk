// @vitest-environment node
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { describe, expect, it } from "vitest";

const cjkCss = readFileSync("src/styles/noto-sans-cjk.css", "utf8");
const baseCss = readFileSync("node_modules/@fontsource-variable/noto-sans/wght.css", "utf8");
const assetDirectory = "src/assets/fonts/noto-sans-sc";

type Range = [number, number];

function parseRanges(css: string): Range[] {
  return [...css.matchAll(/unicode-range:\s*([^;]+);/g)].flatMap(match =>
    match[1].split(",").map(part => {
      const [start, end] = part.trim().split("-").map(value => value.replace(/^U\+/i, ""));
      return [parseInt(start, 16), parseInt(end ?? start, 16)] as Range;
    }),
  );
}

const cjkFaces = [...cjkCss.matchAll(/@font-face\s*\{([\s\S]*?)\}/g)].map(match => match[1]);
const cjkRanges = parseRanges(cjkCss);
const baseRanges = parseRanges(baseCss);
const covers = (ranges: Range[], codePoint: number) =>
  ranges.some(([start, end]) => codePoint >= start && codePoint <= end);

describe("bundled Noto Sans SC fallback", () => {
  it("extends only the existing default family through unicode-range", () => {
    expect(cjkFaces.length).toBeGreaterThan(0);
    for (const face of cjkFaces) {
      expect(face).toContain("font-family: 'Noto Sans Variable'");
      expect(face).toContain("font-weight: 100 900");
      expect(face).toMatch(/unicode-range:/);
    }
    // CSS writes the second endpoint without a repeated U+ prefix.
    for (const match of cjkCss.matchAll(/unicode-range:\s*([^;]+);/g)) {
      for (const range of match[1].split(",")) {
        expect(range.trim()).toMatch(/^U\+[0-9A-F]+(?:-[0-9A-F]+)?$/);
      }
    }
    // Every referenced block is shipped next to the stylesheet license, and
    // no packaged block is left unreferenced.
    const referenced = new Set<string>();
    for (const [, file] of cjkCss.matchAll(/url\('\.\.\/assets\/fonts\/noto-sans-sc\/([^']+)'\)/g)) {
      referenced.add(file);
      const path = `${assetDirectory}/${file}`;
      expect(existsSync(path), path).toBe(true);
      expect(statSync(path).size, path).toBeGreaterThan(0);
    }
    expect([...referenced].sort()).toEqual(
      readdirSync(assetDirectory).filter(file => file.endsWith(".woff2")).sort(),
    );
    expect(existsSync(`${assetDirectory}/LICENSE`)).toBe(true);
    expect(readFileSync(`${assetDirectory}/LICENSE`, "utf8"))
      .toContain("SIL OPEN FONT LICENSE Version 1.1");
  });

  it("keeps the base Latin, numeric and symbol coverage on the original face", () => {
    const overlapping = cjkRanges.filter(([start, end]) =>
      baseRanges.some(([baseStart, baseEnd]) => Math.max(start, baseStart) <= Math.min(end, baseEnd)));
    expect(overlapping).toEqual([]);
    for (const text of ["AB-120", "azAZ09", "_/:.,%$#@", "¥×°©"]) {
      for (const character of text) {
        expect(covers(cjkRanges, character.codePointAt(0)!), character).toBe(false);
      }
    }
  });

  it("covers the common Simplified Chinese label text and punctuation", () => {
    for (const text of ["物料编号库存", "简体中文标签", "员工姓名", "鑫龘", "，。！？、；：（）《》"]) {
      for (const character of text) {
        expect(covers(cjkRanges, character.codePointAt(0)!), character).toBe(true);
      }
    }
  });
});
