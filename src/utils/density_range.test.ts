import { describe, expect, it } from "vitest";
import { modelsLibrary } from "@mmote/niimbluelib";
import {
  clampDensity,
  isDensityInRange,
  resolveDensityRange,
} from "$/utils/density_range";

const model = (name: string) => modelsLibrary.find((entry) => entry.model === name);

describe("density range", () => {
  it("uses the SDK model bounds and default for representative printers", () => {
    expect(resolveDensityRange(model("D11"))).toMatchObject({ min: 1, max: 3, default: 2 });
    expect(resolveDensityRange(model("B21"))).toMatchObject({ min: 1, max: 5, default: 3 });
    expect(resolveDensityRange(model("B11"))).toMatchObject({ min: 6, max: 15, default: 10 });
    expect(resolveDensityRange(model("T2S"))).toMatchObject({ min: 1, max: 20, default: 15 });
  });

  it("represents a single-level range and keeps its only value", () => {
    const range = resolveDensityRange(model("ET10"));
    expect(range).toMatchObject({ min: 3, max: 3, default: 3, single: true });
    expect(isDensityInRange(3, range)).toBe(true);
    expect(isDensityInRange(2, range)).toBe(false);
    expect(clampDensity(9, range)).toBe(3);
  });

  it("falls back to 1..20/default 3 for missing or invalid metadata", () => {
    for (const meta of [
      undefined,
      {},
      { densityMin: 0, densityMax: 5, densityDefault: 3 },
      { densityMin: 2.5, densityMax: 5, densityDefault: 3 },
      { densityMin: 8, densityMax: 4, densityDefault: 5 },
      { densityMin: Number.NaN, densityMax: 5, densityDefault: 3 },
    ]) {
      expect(resolveDensityRange(meta)).toEqual({ min: 1, max: 20, default: 3, single: false });
    }
  });

  it("clamps an invalid model default into the valid range", () => {
    expect(resolveDensityRange({ densityMin: 6, densityMax: 15, densityDefault: 2 })).toMatchObject({
      min: 6,
      max: 15,
      default: 6,
    });
    expect(resolveDensityRange({ densityMin: 6, densityMax: 15, densityDefault: 30 })).toMatchObject({
      default: 6,
    });
    expect(resolveDensityRange({ densityMin: 6, densityMax: 15, densityDefault: Number.NaN })).toMatchObject({
      default: 6,
    });
  });

  it("clamps arbitrary input to the current integer range", () => {
    const range = resolveDensityRange({ densityMin: 6, densityMax: 15, densityDefault: 10 });
    expect(clampDensity(-2, range)).toBe(6);
    expect(clampDensity(8.6, range)).toBe(9);
    expect(clampDensity(99, range)).toBe(15);
    expect(clampDensity(Number.NaN, range)).toBe(10);
  });
});
