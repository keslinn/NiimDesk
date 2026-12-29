import { describe, expect, it } from "vitest";
import { ImageEncoder, PageColorType } from "@mmote/niimbluelib";
import { invertedPageInk, rasterInk, singleColorInk } from "$/utils/raster_ink";

const pixel = (r: number, g = r, b = r): Uint8ClampedArray =>
  Uint8ClampedArray.from([r, g, b, 255]);

describe("delivered page ink", () => {
  it("treats every non-white pixel as single-color ink", () => {
    expect(singleColorInk(pixel(0), 0)).toBe(true);
    expect(singleColorInk(pixel(128), 0)).toBe(true);
    expect(singleColorInk(pixel(254), 0)).toBe(true);
    expect(singleColorInk(pixel(255), 0)).toBe(false);
    // Any non-white channel also prints in the single-color mode.
    expect(singleColorInk(pixel(255, 255, 0), 0)).toBe(true);
  });

  it("keeps the red second plane out of the double-color black plane", () => {
    const ink = rasterInk(PageColorType.DoubleColor);
    expect(ink(pixel(0), 0)).toBe(true);
    expect(ink(pixel(255, 255, 255), 0)).toBe(false);
    // The SDK encoder sends exact red to the red plane and every other
    // non-white colour to the black plane.
    expect(ink(pixel(255, 0, 0), 0)).toBe(false);
    expect(ink(pixel(254, 0, 0), 0)).toBe(true);
    expect(ink(pixel(255, 0, 1), 0)).toBe(true);
  });

  it("matches the SDK level 0 boundary for grayscale ink", () => {
    const ink = rasterInk(PageColorType.Grayscale);
    for (let gray = 0; gray < 256; gray++) {
      expect(ink(pixel(gray), 0), `gray ${gray}`).toBe(
        ImageEncoder.colorToGrayLevel((gray << 16) | (gray << 8) | gray) !== 0,
      );
    }
    // The default dialog contrast maps white to 247, which is already level 0.
    expect(ink(pixel(247), 0)).toBe(false);
    expect(ink(pixel(246), 0)).toBe(true);
  });

  it("keeps grayscale and single-color ink distinct at the device threshold", () => {
    const gray = rasterInk(PageColorType.Grayscale);
    expect(gray(pixel(247), 0)).toBe(false);
    expect(singleColorInk(pixel(247), 0)).toBe(true);
  });

  it("uses the red, green and blue channels without assuming a gray pixel", () => {
    const ink = rasterInk(PageColorType.Grayscale);
    // BT.601 luminance of pure blue is 29, so the SDK level is 13, not 0.
    expect(ink(pixel(0, 0, 255), 0)).toBe(true);
    expect(ink(pixel(255, 255, 255), 0)).toBe(false);
  });

  it("uses only the pure-black boundary as bar evidence on an inverted page", () => {
    expect(invertedPageInk(pixel(0), 0)).toBe(true);
    expect(invertedPageInk(pixel(246), 0)).toBe(false);
    expect(invertedPageInk(pixel(255), 0)).toBe(false);
    expect(invertedPageInk(pixel(0, 0, 1), 0)).toBe(false);
    // The normal device rules count the grayscale background as ink; invert
    // turns that background black, so it must not be read as a bar.
    expect(rasterInk(PageColorType.Grayscale)(pixel(246), 0)).toBe(true);
    expect(singleColorInk(pixel(246), 0)).toBe(true);
  });
});
