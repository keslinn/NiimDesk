import { describe, expect, it } from "vitest";
import { offsetRasterPixels } from "../utils/print_offset";
import { encodePrintPage, rasterInk, sdkPageColor } from "./image";

// Decode the actual row planes instead of comparing two calls to the encoder.
describe.each(["single-color", "double-color", "grayscale"] as const)("AD07 %s raster", mode => {
  it.each([
    ["top", false], ["top", true], ["left", false], ["left", true],
  ] as const)("preserves offset dots and right padding for %s, reverse=%s", (printDirection, reverseFeed) => {
    const width = 11, height = 6;
    const data = new Uint8ClampedArray(width * height * 4).fill(255);
    // Gray levels for black, red, 136 and 247 are 15, 11, 7 and 0.
    const points = [
      { x: 0, y: 0, rgb: [0, 0, 0], level: 15 },
      { x: 10, y: 2, rgb: [255, 0, 0], level: 11 },
      { x: 7, y: 5, rgb: [136, 136, 136], level: 7 },
      { x: 4, y: 3, rgb: [247, 247, 247], level: 0 },
    ];
    for (const p of points) data.set(p.rgb, (p.y * width + p.x) * 4);
    const image = offsetRasterPixels({ data, width, height }, { offsetType: "outer", x: 2, y: -1 });
    const pixels = image.data.slice();
    const canvas = { ...image, getContext: () => ({ getImageData: () => image }) } as unknown as HTMLCanvasElement;
    const color = sdkPageColor(mode);
    const encoded = encodePrintPage(canvas, color, { printDirection, reverseFeed });
    expect(image.data).toEqual(pixels);
    const top = printDirection === "top";
    const rows = top ? 7 : 13;
    const cols = top ? 16 : 8;
    expect(encoded).toMatchObject({ pageColor: color, rows, cols });
    const expected = new Uint8Array(rows * cols);
    for (const {x, y, rgb, level} of points) {
      // Rotate before padding. For reverse feed flip the physical axes only.
      const a = reverseFeed ? 12 - (x + 2) : x + 2;
      const b = reverseFeed ? 6 - y : y;
      const out = top ? b * cols + a : a * cols + (6 - b);
      const value = mode === "grayscale" ? level : mode === "double-color" && rgb[0] === 255 ? 2 : 1;
      expected[out] = value;
      expect(rasterInk(color)(pixels, 4 * (y * image.width + x + 2)))
        .toBe(mode === "grayscale" ? level > 0 : value === 1);
    }
    const actual = new Uint8Array(rows * cols);
    let count = 0;
    for (const row of encoded.rowsData) {
      for (let r = 0; r < row.repeat; r++) {
        for (let i = 0; i < cols; i++) {
          const bit = 0x80 >> (i % 8);
          const black = (row.rowDataBlack?.[i >> 3] ?? 0) & bit;
          const red = (row.rowDataRed?.[i >> 3] ?? 0) & bit;
          const gray = (row.rowDataGray?.[i >> 1] ?? 0) >> (i % 2 ? 0 : 4);
          actual[count++] = mode === "grayscale" ? gray & 15 : Number(!!black) + 2 * Number(!!red);
        }
      }
    }
    expect(count).toBe(expected.length);
    expect(actual).toEqual(expected);
  });
});
