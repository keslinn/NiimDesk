import { isValidDpmm } from "./label_resolution";

/** Points per inch used to convert the document's internal pixel font sizes. */
export const POINTS_PER_INCH = 72;
export const MILLIMETRES_PER_INCH = 25.4;

/**
 * Font-size presets in points. The list is ordered and intentionally fixed:
 * 4–26 in 0.5 pt steps, 28/30, 33–72 in 3 pt steps, 76/80 and 90–130 in 10 pt
 * steps (68 values total, without 140).
 */
export const FONT_SIZE_PRESETS_PT: readonly number[] = Object.freeze((() => {
  const values: number[] = [];
  for (let index = 0; index <= 44; index++) values.push(4 + index * 0.5);
  values.push(28, 30);
  for (let index = 0; index <= 13; index++) values.push(33 + index * 3);
  values.push(76, 80);
  for (let index = 0; index <= 4; index++) values.push(90 + index * 10);
  return values;
})());

/**
 * Convert the document's internal font pixel size to points using the
 * document's design dpmm (not the output printDpmm, device or screen).
 */
export const pointsForPixels = (px: number, dpmm: number): number => {
  if (!Number.isFinite(px) || !isValidDpmm(dpmm)) return NaN;
  return (px * POINTS_PER_INCH) / (MILLIMETRES_PER_INCH * dpmm);
};

/** Convert a point size into the document's internal font pixels. */
export const pixelsForPoints = (pt: number, dpmm: number): number => {
  if (!Number.isFinite(pt) || !isValidDpmm(dpmm)) return NaN;
  return (pt * MILLIMETRES_PER_INCH * dpmm) / POINTS_PER_INCH;
};

const trimFixed = (value: number, decimals: number): string => {
  const fixed = value.toFixed(decimals);
  return fixed.includes(".") ? fixed.replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "") : fixed;
};

/**
 * Format points for display for up to two decimals, trimming trailing zeros.
 * A positive value that would display as 0 keeps enough decimals to remain
 * recognizable (for example 0.0028 instead of 0.00).
 */
export const formatFontSizePt = (pt: number): string => {
  if (!Number.isFinite(pt)) return "";
  if (pt === 0) return "0";
  if (Number(pt.toFixed(2)) !== 0) return trimFixed(pt, 2);
  for (let decimals = 3; decimals <= 12; decimals++) {
    if (Number(pt.toFixed(decimals)) !== 0) {
      // Keep a second significant digit for tiny positive values.
      const withSecond = decimals < 12 ? pt.toFixed(decimals + 1) : pt.toFixed(decimals);
      return trimFixed(Number(withSecond), decimals + 1);
    }
  }
  return pt.toPrecision(2);
};

const PRESET_EPSILON = 1e-6;

/**
 * Next strictly adjacent preset in the requested direction. `currentPt` is
 * the user-visible point value, so 50 steps up to 51 and down to 48, while an
 * exact preset moves to the next/previous preset. `allowed` filters presets
 * that cannot be written within the field's original pixel bounds.
 */
export const adjacentFontSizePreset = (
  currentPt: number,
  direction: 1 | -1,
  allowed: (presetPt: number) => boolean = () => true,
): number | undefined => {
  if (!Number.isFinite(currentPt)) return undefined;
  const candidates = FONT_SIZE_PRESETS_PT.filter((preset) =>
    allowed(preset) && (direction > 0
      ? preset > currentPt + PRESET_EPSILON
      : preset < currentPt - PRESET_EPSILON));
  return direction > 0 ? candidates[0] : candidates.at(-1);
};

/** Closest preset index for scrolling or focusing the dropdown near a value. */
export const nearestFontSizePresetIndex = (currentPt: number | undefined): number => {
  if (currentPt === undefined || !Number.isFinite(currentPt) || FONT_SIZE_PRESETS_PT.length === 0) return 0;
  let bestIndex = 0;
  let bestDistance = Infinity;
  FONT_SIZE_PRESETS_PT.forEach((preset, index) => {
    const distance = Math.abs(preset - currentPt);
    if (distance < bestDistance) {
      bestDistance = distance;
      bestIndex = index;
    }
  });
  return bestIndex;
};
