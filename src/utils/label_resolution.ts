import { labelRasterError, MAX_LABEL_DIMENSION } from "$/utils/import_safety";

/** Resolution of label documents, in dots per millimetre (dpmm). */
export const DPMM_203 = 8;
export const DPMM_300 = 11.81;
export const DEFAULT_DPMM = DPMM_203;

/** The panel's declared range; the schema and submission use the same bounds. */
export const MIN_DPMM = 0.001;
export const MAX_DPMM = 1000;
/** Smallest millimetre value that can still round to one pixel at MAX_DPMM. */
export const MIN_SIZE_MM = 0.001;

export const isValidDpmm = (value: number): boolean =>
  Number.isFinite(value) && value >= MIN_DPMM && value <= MAX_DPMM;

/**
 * Document millimetres for a pixel distance. Common sizes keep one decimal;
 * a positive but tiny physical size keeps enough decimals not to become 0.
 */
export const millimetresForPixels = (px: number, dpmm: number): number => {
  const value = px / dpmm;
  if (!Number.isFinite(value) || value === 0) return 0;
  const one = Math.round(value * 10) / 10;
  if (one !== 0) return one;
  if (value >= 0.01) return Math.round(value * 100) / 100;
  return Math.round(value * 1000) / 1000;
};

/**
 * Display text that keeps the document's pixel size when submitted again.
 * Starts at one decimal, then adds decimals only if the displayed value would
 * round to different pixels (for example 16384 px at 1000 dpmm needs 16.384).
 */
export const formatMillimetres = (px: number, dpmm: number): string => {
  if (px === 0) return "0.0";
  const exact = px / dpmm;
  for (const decimals of [1, 2, 3]) {
    const factor = 10 ** decimals;
    const candidate = Math.round(exact * factor) / factor;
    if (pixelsForMillimetres(candidate, dpmm) === px) return candidate.toFixed(decimals);
  }
  return (Math.round(exact * 1000) / 1000).toFixed(3);
};

const trimFixed = (value: number, decimals: number): string => {
  const fixed = value.toFixed(decimals);
  if (!fixed.includes(".")) return fixed;
  const trimmed = fixed.replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "");
  return trimmed === "-0" ? "0" : trimmed;
};

/**
 * Convert a signed millimetre offset input into the label's design pixels.
 * Offsets keep signed, fractional-pixel precision; only binary multiplication
 * noise is removed (for example 1.1810000000000002 becomes 1.181).
 */
export const offsetPixelsForMillimetres = (mm: number, dpmm: number): number => {
  if (!Number.isFinite(mm) || !Number.isFinite(dpmm) || dpmm <= 0) return Number.NaN;
  const px = mm * dpmm;
  if (!Number.isFinite(px) || px === 0) return px === 0 ? 0 : px;
  return Number(px.toPrecision(12));
};

/**
 * Compact display for a signed offset stored as design pixels. The shortest
 * decimal millimetre value that maps back within half a thousandth of a pixel
 * (far below the one-pixel print raster) is shown, so old fractional pixels
 * keep their value and never expose a long floating-point tail.
 */
export const formatOffsetMillimetres = (px: number, dpmm: number): string => {
  if (!Number.isFinite(px) || !Number.isFinite(dpmm) || dpmm <= 0) return "";
  if (px === 0) return "0";
  const exact = px / dpmm;
  for (let decimals = 0; decimals <= 6; decimals++) {
    const factor = 10 ** decimals;
    const candidate = Math.round(exact * factor) / factor;
    if (candidate === 0 && px !== 0) continue;
    const back = offsetPixelsForMillimetres(candidate, dpmm);
    if (Number.isFinite(back) && Math.abs(back - px) <= 5e-4) return trimFixed(candidate, decimals);
  }
  const rounded = Math.round(exact * 1e6) / 1e6;
  return rounded === 0 ? "0" : String(rounded);
};

/**
 * Compact millimetres for a design-pixel length such as a whole-pixel tail
 * or a saved preset size. The shortest representation that converts back to
 * the same pixel value through the existing rounding rule is chosen, so
 * 37 mm at 8 dpmm stays "37" and 11.81 or custom valid dpmm values round-trip
 * without long binary tails. Fractional pixel values fall back to the offset
 * formatter rather than losing their fraction.
 */
export const formatCompactMillimetres = (px: number, dpmm: number): string => {
  if (!Number.isFinite(px) || !Number.isFinite(dpmm) || dpmm <= 0) return "";
  if (px === 0) return "0";
  if (Number.isInteger(px)) {
    const exact = px / dpmm;
    for (let decimals = 0; decimals <= 6; decimals++) {
      const factor = 10 ** decimals;
      const candidate = Math.round(exact * factor) / factor;
      if (candidate === 0 && px !== 0) continue;
      if (pixelsForMillimetres(candidate, dpmm) === px) return trimFixed(candidate, decimals);
    }
  }
  return formatOffsetMillimetres(px, dpmm);
};

/** Whether two design-pixel offsets are the same within display precision. */
export const sameOffsetPixels = (a: number, b: number): boolean =>
  a === b || (Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= 5e-4);

/** Native min for a millimetre input: the smallest value rounding to 1 px. */
export const minMillimetresForDpmm = (dpmm: number): number => 0.5 / dpmm;

/**
 * Native max for a millimetre input. The submission rule rounds first, so
 * values below (MAX + 0.5) / dpmm still produce at most MAX pixels, including
 * the rounded value shown for a document at exactly MAX pixels.
 */
export const maxMillimetresForDpmm = (dpmm: number): number =>
  (MAX_LABEL_DIMENSION + 0.5 - 1e-6) / dpmm;

/** Pixels for a millimetre input. Rounding matches the existing manual size
 * path; the untouched axis is never converted through a rounded millimetre. */
export const pixelsForMillimetres = (mm: number, dpmm: number): number => Math.round(mm * dpmm);

/**
 * Nominal dpi label for a resolution; 8 dpmm reports 203, 11.81 reports 300.
 * Small but valid resolutions keep sub-1 dpi precision instead of showing 0.
 */
export const dpiForDpmm = (dpmm: number): number => {
  const exact = dpmm * 25.4;
  // Handle sub-1 dpi before integer snapping (0.508 dpi -> 0.51, not 1).
  if (exact < 1) return Math.round(exact * 100) / 100;
  const nearest = Math.round(exact);
  // Nominal labels (8 -> 203, 11.81 -> 300) read as integers.
  if (Math.abs(exact - nearest) < 0.5) return nearest;
  return Math.round(exact * 10) / 10;
};

export type LabelSizeAxis = "width" | "height" | "both";

/**
 * Pixels for a manual millimetre edit. Only the edited axis is converted; the
 * other axis keeps its exact current pixel size. Returns null for non-finite,
 * non-positive or oversized results so callers keep the previous document.
 */
export const resizedLabelPixels = (
  current: { width: number; height: number },
  axis: LabelSizeAxis,
  widthMm: number,
  heightMm: number,
  dpmm: number,
): { width: number; height: number } | null => {
  if (!isValidDpmm(dpmm)) return null;
  if (axis !== "height" && !Number.isFinite(widthMm)) return null;
  if (axis !== "width" && !Number.isFinite(heightMm)) return null;
  if (axis !== "height" && widthMm <= 0) return null;
  if (axis !== "width" && heightMm <= 0) return null;

  const width = axis === "height" ? current.width : pixelsForMillimetres(widthMm, dpmm);
  const height = axis === "width" ? current.height : pixelsForMillimetres(heightMm, dpmm);
  if (labelRasterError(width, height)) return null;
  return { width, height };
};
