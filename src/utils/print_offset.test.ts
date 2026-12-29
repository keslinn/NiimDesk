import { describe, expect, it } from "vitest";
import type { PreviewPropsOffset } from "$/types";
import { offsetRasterPixels, planPrintOffset } from "$/utils/print_offset";

const source = (): { data: Uint8ClampedArray; width: number; height: number } => {
  const width = 4;
  const height = 3;
  const data = new Uint8ClampedArray(width * height * 4).fill(255);
  const black = (x: number, y: number) => {
    const index = (y * width + x) * 4;
    data[index] = data[index + 1] = data[index + 2] = 0;
  };
  black(0, 0);
  black(2, 1);
  black(3, 2);
  return { data, width, height };
};

const at = (image: { data: Uint8ClampedArray; width: number }, x: number, y: number): number[] => {
  const index = (y * image.width + x) * 4;
  return Array.from(image.data.slice(index, index + 4));
};

const offset = (x: number, y: number, offsetType: "inner" | "outer"): PreviewPropsOffset => ({ x, y, offsetType });

describe("print offset planning", () => {
  it("leaves missing and zero offsets unchanged", () => {
    expect(planPrintOffset(4, 3, undefined)).toMatchObject({ ok: true, plan: { width: 4, height: 3, x: 0, y: 0, changed: false } });
    expect(planPrintOffset(4, 3, offset(0, 0, "inner"))).toMatchObject({ ok: true, plan: { changed: false } });
    expect(planPrintOffset(4, 3, offset(0.9, -0.9, "outer"))).toMatchObject({ ok: true, plan: { changed: false } });
  });

  it("plans inner shifts and outer expansions with Canvas truncation", () => {
    expect(planPrintOffset(4, 3, offset(1.9, -1.9, "inner"))).toMatchObject({
      ok: true,
      plan: { width: 4, height: 3, x: 1, y: -1 },
    });
    expect(planPrintOffset(4, 3, offset(2.9, 1.2, "outer"))).toMatchObject({
      ok: true,
      plan: { width: 6, height: 4, x: 2, y: 1 },
    });
    expect(planPrintOffset(4, 3, offset(-2.9, -1.2, "outer"))).toMatchObject({
      ok: true,
      plan: { width: 6, height: 4, x: 0, y: 0 },
    });
  });

  it("rejects non-finite and oversized outer rasters", () => {
    expect(planPrintOffset(4, 3, offset(Number.POSITIVE_INFINITY, 0, "inner")).ok).toBe(false);
    expect(planPrintOffset(4, 3, offset(20_000, 0, "outer")).ok).toBe(false);
    expect(planPrintOffset(16_000, 4_000, offset(1, 0, "outer")).ok).toBe(false);
  });

  it("uses effective integer raster dimensions for boundary checks", () => {
    expect(planPrintOffset(16_383.9, 5, offset(1, 0, "outer"))).toMatchObject({
      ok: true,
      plan: { width: 16_384, height: 5 },
    });
    expect(planPrintOffset(16_384, 5, offset(1, 0, "outer")).ok).toBe(false);
    expect(planPrintOffset(5, 16_383.9, offset(0, 1, "outer"))).toMatchObject({
      ok: true,
      plan: { width: 5, height: 16_384 },
    });
    expect(planPrintOffset(16_000, 3_125, offset(0, 0, "outer"))).toMatchObject({
      ok: true,
      plan: { width: 16_000, height: 3_125 },
    });
    expect(planPrintOffset(16_000, 3_125, offset(1, 0, "outer")).ok).toBe(false);
  });
});

describe("print offset pixels", () => {
  it("keeps the original pixels for absent/zero offsets", () => {
    const image = source();
    expect(offsetRasterPixels(image, undefined)).toBe(image);
    expect(offsetRasterPixels(image, offset(0, 0, "outer"))).toBe(image);
  });

  it("shifts and clips an inner raster against white", () => {
    const shifted = offsetRasterPixels(source(), offset(1, 1, "inner"));
    expect(shifted.width).toBe(4);
    expect(shifted.height).toBe(3);
    expect(at(shifted, 0, 0)).toEqual([255, 255, 255, 255]);
    expect(at(shifted, 1, 1)).toEqual([0, 0, 0, 255]);
    expect(at(shifted, 3, 2)).toEqual([0, 0, 0, 255]); // source 2,1 moved to 3,2
    expect(at(shifted, 2, 2)).toEqual([255, 255, 255, 255]);
  });

  it("clips negative inner offsets", () => {
    const shifted = offsetRasterPixels(source(), offset(-1, -1, "inner"));
    expect(shifted.width).toBe(4);
    expect(shifted.height).toBe(3);
    expect(at(shifted, 0, 0)).toEqual([255, 255, 255, 255]);
    expect(at(shifted, 0, 1)).toEqual([255, 255, 255, 255]);
    expect(at(shifted, 1, 0)).toEqual([0, 0, 0, 255]); // source 2,1 -> 1,0
    expect(at(shifted, 2, 1)).toEqual([0, 0, 0, 255]); // source 3,2 -> 2,1
  });

  it("expands outer rasters and leaves white margins", () => {
    const positive = offsetRasterPixels(source(), offset(2, 1, "outer"));
    expect(positive.width).toBe(6);
    expect(positive.height).toBe(4);
    expect(at(positive, 0, 0)).toEqual([255, 255, 255, 255]);
    expect(at(positive, 2, 1)).toEqual([0, 0, 0, 255]);
    expect(at(positive, 5, 3)).toEqual([0, 0, 0, 255]);
    expect(at(positive, 5, 0)).toEqual([255, 255, 255, 255]);

    const negative = offsetRasterPixels(source(), offset(-2, -1, "outer"));
    expect(negative.width).toBe(6);
    expect(negative.height).toBe(4);
    expect(at(negative, 0, 0)).toEqual([0, 0, 0, 255]);
    expect(at(negative, 2, 0)).toEqual([255, 255, 255, 255]);
    expect(at(negative, 2, 1)).toEqual([0, 0, 0, 255]); // negative outer leaves content at origin
    expect(at(negative, 3, 2)).toEqual([0, 0, 0, 255]);
    expect(at(negative, 5, 3)).toEqual([255, 255, 255, 255]);
  });

  it("truncates fractional offsets to canvas pixels", () => {
    const shifted = offsetRasterPixels(source(), offset(1.9, -1.9, "inner"));
    expect(at(shifted, 1, 0)).toEqual([255, 255, 255, 255]); // source 0,0 moved to 1,-1 (clipped)
    expect(at(shifted, 3, 0)).toEqual([0, 0, 0, 255]); // source 2,1 -> 3,0
  });
});
