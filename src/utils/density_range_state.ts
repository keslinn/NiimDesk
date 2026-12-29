import { isDensityInRange, type DensityRange } from "$/utils/density_range";

export interface DensitySelection {
  density: number;
  densityLocked: boolean;
  densityAutoFallback: boolean;
  savedDensity: number | undefined;
}

/** Only an actual range change while open may reconcile a saved density. */
export const shouldReconcileDensityRange = (
  previousKey: string | undefined,
  currentKey: string,
  wasOpen: boolean,
): boolean => wasOpen && previousKey !== undefined && previousKey !== currentKey;

/**
 * Reconcile a density choice after the printer's density range changed.
 * Automatic fallback uses each new model's default and restores the saved
 * density as soon as it is compatible again. A failed read/lock never calls
 * this for the same range, so it cannot change the current print value.
 */
export const reconcileDensitySelection = (
  state: DensitySelection,
  range: DensityRange,
): Pick<DensitySelection, "density" | "densityAutoFallback"> => {
  if (state.densityAutoFallback && state.densityLocked && state.savedDensity !== undefined) {
    if (isDensityInRange(state.savedDensity, range)) {
      return { density: state.savedDensity, densityAutoFallback: false };
    }
    return { density: range.default, densityAutoFallback: true };
  }
  if (!isDensityInRange(state.density, range)) {
    if (state.densityLocked && state.savedDensity !== undefined && isDensityInRange(state.savedDensity, range)) {
      return { density: state.savedDensity, densityAutoFallback: false };
    }
    return {
      density: range.default,
      densityAutoFallback: state.densityLocked && state.savedDensity !== undefined,
    };
  }
  return { density: state.density, densityAutoFallback: state.densityAutoFallback };
};
