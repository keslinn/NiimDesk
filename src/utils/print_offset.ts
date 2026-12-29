import type { PreviewPropsOffset } from "$/types";
import {
  MAX_IMAGE_PIXELS,
  MAX_LABEL_DIMENSION,
  labelRasterError,
} from "$/utils/import_safety";
import type { RasterProblem } from "$/utils/print_failure";

export type RasterPixels = {
  data: Uint8ClampedArray;
  width: number;
  height: number;
};

export type PrintOffsetPlan = {
  width: number;
  height: number;
  /** Destination x/y for the source top-left, already truncated to canvas pixels. */
  x: number;
  y: number;
  changed: boolean;
};

export type PrintOffsetResult =
  | { ok: true; plan: PrintOffsetPlan }
  | { ok: false; reason: string; failure?: RasterProblem };

const truncate = (value: number): number => Math.trunc(value);

/** Tag the same raster limits the employee-facing reason describes. */
const rasterProblem = (width: number, height: number): RasterProblem | undefined => {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width < 1 || height < 1) {
    return { code: "minimum" };
  }
  if (width > MAX_LABEL_DIMENSION || height > MAX_LABEL_DIMENSION) {
    return { code: "dimension", width, height, limit: MAX_LABEL_DIMENSION };
  }
  if (truncate(width) * truncate(height) > MAX_IMAGE_PIXELS) {
    return { code: "pixels", width: truncate(width), height: truncate(height), limit: MAX_IMAGE_PIXELS };
  }
  return undefined;
};

/**
 * Match the effective Canvas behavior used by NiimBlue: putImageData and the
 * canvas width/height setter convert fractional values to integers by
 * truncating toward zero. outer expands by the truncated absolute value and
 * places content at max(offset, 0); inner keeps the source size and shifts by
 * the truncated signed value.
 */
export const planPrintOffset = (
  sourceWidth: number,
  sourceHeight: number,
  offset: PreviewPropsOffset | undefined,
): PrintOffsetResult => {
  // The render path reads an integer ImageData size. Canvas dimensions truncate
  // fractional CSS/JS values toward zero, so normalize here before checking or
  // expanding; the label JSON keeps the original fractional values.
  const sourceError = labelRasterError(sourceWidth, sourceHeight);
  if (sourceError) return { ok: false, reason: sourceError, failure: rasterProblem(sourceWidth, sourceHeight) };
  const rasterWidth = truncate(sourceWidth);
  const rasterHeight = truncate(sourceHeight);
  if (!offset) return { ok: true, plan: { width: rasterWidth, height: rasterHeight, x: 0, y: 0, changed: false } };
  if (!Number.isFinite(offset.x) || !Number.isFinite(offset.y)) {
    return { ok: false, reason: "Label offset x and y must be finite numbers.", failure: { code: "offset-finite" } };
  }

  const x = truncate(offset.x);
  const y = truncate(offset.y);
  if (x === 0 && y === 0) {
    return { ok: true, plan: { width: rasterWidth, height: rasterHeight, x: 0, y: 0, changed: false } };
  }

  let width = rasterWidth;
  let height = rasterHeight;
  let destX = x;
  let destY = y;
  if (offset.offsetType === "outer") {
    width = rasterWidth + Math.trunc(Math.abs(offset.x));
    height = rasterHeight + Math.trunc(Math.abs(offset.y));
    destX = Math.trunc(Math.max(offset.x, 0));
    destY = Math.trunc(Math.max(offset.y, 0));
    const error = labelRasterError(width, height);
    if (error) {
      return {
        ok: false,
        reason: `Label offset expands the print raster to ${width} × ${height} px. ${error}`,
        failure: { code: "offset-expand", width, height, cause: rasterProblem(width, height)! },
      };
    }
  }

  return { ok: true, plan: { width, height, x: destX, y: destY, changed: true } };
};

/**
 * Apply a print offset to post-processed RGBA pixels. The returned image
 * is white outside the shifted source, so inner clipping and outer whitespace
 * are explicit; unchanged offsets return the original object.
 */
export const offsetRasterPixels = (
  source: RasterPixels,
  offset: PreviewPropsOffset | undefined,
): RasterPixels => {
  const planned = planPrintOffset(source.width, source.height, offset);
  if (!planned.ok) throw new Error(planned.reason);
  const plan = planned.plan;
  if (!plan.changed) return source;

  const data = new Uint8ClampedArray(plan.width * plan.height * 4).fill(255);
  for (let sy = 0; sy < source.height; sy += 1) {
    const dy = sy + plan.y;
    if (dy < 0 || dy >= plan.height) continue;
    for (let sx = 0; sx < source.width; sx += 1) {
      const dx = sx + plan.x;
      if (dx < 0 || dx >= plan.width) continue;
      const from = (sy * source.width + sx) * 4;
      const to = (dy * plan.width + dx) * 4;
      data[to] = source.data[from];
      data[to + 1] = source.data[from + 1];
      data[to + 2] = source.data[from + 2];
      data[to + 3] = source.data[from + 3];
    }
  }
  return { data, width: plan.width, height: plan.height };
};
