export interface DensityRange {
  min: number;
  max: number;
  default: number;
  single: boolean;
}

/** Upstream fallback when the connected model has no usable density range. */
export const FALLBACK_DENSITY_RANGE: DensityRange = {
  min: 1,
  max: 20,
  default: 3,
  single: false,
};

const isInteger = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value) && Number.isInteger(value);

const clamp = (value: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, value));

/**
 * Validate a printer model's density bounds/default. An invalid range falls
 * back to the upstream 1..20/default 3; an invalid default is clamped into a
 * valid model range so it can never point outside the offered controls.
 */
export const resolveDensityRange = (
  meta?: { densityMin?: unknown; densityMax?: unknown; densityDefault?: unknown } | null,
): DensityRange => {
  const min = meta?.densityMin;
  const max = meta?.densityMax;
  if (!isInteger(min) || !isInteger(max) || min < 1 || max < min) {
    return { ...FALLBACK_DENSITY_RANGE };
  }

  const fallbackDefault = clamp(3, min, max);
  const defaultCandidate = meta?.densityDefault;
  const defaultLevel = isInteger(defaultCandidate) && defaultCandidate >= min && defaultCandidate <= max
    ? defaultCandidate
    : fallbackDefault;

  return {
    min,
    max,
    default: defaultLevel,
    single: min === max,
  };
};

export const isDensityInRange = (value: number, range: DensityRange): boolean =>
  Number.isInteger(value) && value >= range.min && value <= range.max;

export const clampDensity = (value: number, range: DensityRange): number => {
  const rounded = Number.isFinite(value) ? Math.round(value) : range.default;
  return clamp(rounded, range.min, range.max);
};

export const densityRangeKey = (range: DensityRange): string =>
  `${range.min}:${range.max}:${range.default}`;
