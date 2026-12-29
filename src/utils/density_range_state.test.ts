import { describe, expect, it } from "vitest";
import { densityRangeKey, resolveDensityRange } from "$/utils/density_range";
import {
  reconcileDensitySelection,
  shouldReconcileDensityRange,
  type DensitySelection,
} from "$/utils/density_range_state";

const b11 = resolveDensityRange({ densityMin: 6, densityMax: 15, densityDefault: 10 });
const d11 = resolveDensityRange({ densityMin: 1, densityMax: 3, densityDefault: 2 });
const b21 = resolveDensityRange({ densityMin: 1, densityMax: 5, densityDefault: 3 });
const et10 = resolveDensityRange({ densityMin: 3, densityMax: 3, densityDefault: 3 });

const locked = (density: number): DensitySelection => ({
  density,
  densityLocked: true,
  densityAutoFallback: false,
  savedDensity: density,
});

describe("density range reconciliation", () => {
  it("uses each new model's default while the saved density stays incompatible", () => {
    let state = locked(13);
    state = { ...state, ...reconcileDensitySelection(state, d11) };
    expect(state).toMatchObject({ density: 2, densityAutoFallback: true, savedDensity: 13 });
    state = { ...state, ...reconcileDensitySelection(state, b21) };
    expect(state).toMatchObject({ density: 3, densityAutoFallback: true, savedDensity: 13 });
    state = { ...state, ...reconcileDensitySelection(state, et10) };
    expect(state).toMatchObject({ density: 3, densityAutoFallback: true, savedDensity: 13 });
    state = { ...state, ...reconcileDensitySelection(state, b11) };
    expect(state).toMatchObject({ density: 13, densityAutoFallback: false, savedDensity: 13 });
  });

  it("does not reconcile the same range after a failed read/lock observation", () => {
    const previous = densityRangeKey(d11);
    expect(shouldReconcileDensityRange(previous, previous, true)).toBe(false);
    const current: DensitySelection = {
      density: 2,
      densityLocked: true,
      densityAutoFallback: true,
      savedDensity: 3,
    };
    // Even though the observed storage density (3) is now compatible, a
    // same-range failed unlock must leave the current print value at 2.
    expect(current).toMatchObject({ density: 2, savedDensity: 3 });
    expect(shouldReconcileDensityRange(previous, densityRangeKey(b21), true)).toBe(true);
  });

  it("requires an open range transition to reconcile", () => {
    expect(shouldReconcileDensityRange(undefined, "a", true)).toBe(false);
    expect(shouldReconcileDensityRange("a", "b", false)).toBe(false);
    expect(shouldReconcileDensityRange("a", "b", true)).toBe(true);
  });
});
