import { describe, expect, it } from "vitest";
import {
  FONT_SIZE_PRESETS_PT,
  adjacentFontSizePreset,
  formatFontSizePt,
  nearestFontSizePresetIndex,
  pixelsForPoints,
  pointsForPixels,
} from "./font_size_pt";

describe("font size point presets and conversion", () => {
  it("keeps the confirmed 68 presets from 4 to 130 pt without 140", () => {
    expect(FONT_SIZE_PRESETS_PT).toHaveLength(68);
    expect(FONT_SIZE_PRESETS_PT[0]).toBe(4);
    expect(FONT_SIZE_PRESETS_PT.at(-1)).toBe(130);
    expect(FONT_SIZE_PRESETS_PT).not.toContain(140);
    expect(Array.from(FONT_SIZE_PRESETS_PT.slice(0, 45))).toEqual(
      Array.from({ length: 45 }, (_, index) => 4 + index * 0.5),
    );
    expect(FONT_SIZE_PRESETS_PT.slice(45, 47)).toEqual([28, 30]);
    expect(Array.from(FONT_SIZE_PRESETS_PT.slice(47, 61))).toEqual(
      Array.from({ length: 14 }, (_, index) => 33 + index * 3),
    );
    expect(FONT_SIZE_PRESETS_PT.slice(61, 63)).toEqual([76, 80]);
    expect(FONT_SIZE_PRESETS_PT.slice(63)).toEqual([90, 100, 110, 120, 130]);
    expect([...FONT_SIZE_PRESETS_PT].sort((a, b) => a - b)).toEqual([...FONT_SIZE_PRESETS_PT]);
    expect(new Set(FONT_SIZE_PRESETS_PT).size).toBe(68);
  });

  it("converts via points per inch and the document design dpmm only", () => {
    expect(pointsForPixels(32, 8)).toBeCloseTo(32 * 72 / (25.4 * 8), 12);
    expect(formatFontSizePt(pointsForPixels(32, 8))).toBe("11.34");
    expect(formatFontSizePt(pointsForPixels(32, 11.81))).toBe("7.68");
    expect(pixelsForPoints(50.5, 8)).toBeCloseTo(50.5 * 25.4 * 8 / 72, 12);
    expect(pointsForPixels(pixelsForPoints(50.5, 8), 8)).toBeCloseTo(50.5, 12);
    expect(pointsForPixels(32, 11.81)).not.toBe(pointsForPixels(32, 8));
    expect(Number.isNaN(pointsForPixels(32, 0))).toBe(true);
    expect(Number.isNaN(pixelsForPoints(50, Number.NaN))).toBe(true);
  });

  it("rounds usually to two decimals and keeps tiny positive values recognizable", () => {
    expect(formatFontSizePt(50)).toBe("50");
    expect(formatFontSizePt(50.5)).toBe("50.5");
    expect(formatFontSizePt(11.338582677)).toBe("11.34");
    expect(formatFontSizePt(0.004)).toBe("0.004");
    expect(formatFontSizePt(0.000283)).toBe("0.00028");
    expect(formatFontSizePt(-0.004)).toBe("-0.004");
    expect(formatFontSizePt(1e-15)).toBe("1.0e-15");
    expect(formatFontSizePt(Number.NaN)).toBe("");
  });

  it("steps between strictly adjacent presets and stops at the endpoints", () => {
    expect(adjacentFontSizePreset(50, 1)).toBe(51);
    expect(adjacentFontSizePreset(50, -1)).toBe(48);
    expect(adjacentFontSizePreset(48, 1)).toBe(51);
    expect(adjacentFontSizePreset(48, -1)).toBe(45);
    expect(adjacentFontSizePreset(4, -1)).toBeUndefined();
    expect(adjacentFontSizePreset(4, 1)).toBe(4.5);
    expect(adjacentFontSizePreset(26, 1)).toBe(28);
    expect(adjacentFontSizePreset(30, 1)).toBe(33);
    expect(adjacentFontSizePreset(72, 1)).toBe(76);
    expect(adjacentFontSizePreset(80, 1)).toBe(90);
    expect(adjacentFontSizePreset(130, 1)).toBeUndefined();
    expect(adjacentFontSizePreset(130, -1)).toBe(120);
    expect(adjacentFontSizePreset(50.000000000001, 1)).toBe(51);
    expect(adjacentFontSizePreset(50, 1, (preset) => preset <= 50)).toBeUndefined();
    expect(adjacentFontSizePreset(50, -1, (preset) => preset >= 49)).toBeUndefined();
  });

  it("finds the nearest preset index for dropdown placement", () => {
    expect(nearestFontSizePresetIndex(undefined)).toBe(0);
    expect(nearestFontSizePresetIndex(50)).toBe(FONT_SIZE_PRESETS_PT.indexOf(51));
    expect(nearestFontSizePresetIndex(4)).toBe(0);
    expect(nearestFontSizePresetIndex(130)).toBe(67);
  });
});
