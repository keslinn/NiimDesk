import { matchesAspect, unfoldedSize, validCableSize, type TailSide } from "../utils/preprint";
import { checkCableImage, type CableCheck } from "./cable";
import type { Pixels } from "./outline";

export interface TailReading {
  side: TailSide;
  bodyWidth: number;
  bodyHeight: number;
  total: number;
  check: Exclude<CableCheck, { kind: "blocked" }>;
}

// Measure the outside silhouette, not colour, ink coverage or a file name.
// A right tail makes columns narrower. A bottom tail makes rows narrower.
function readEdge(image: Pixels, side: TailSide): TailReading | undefined {
  const right = side === "right";
  const total = right ? image.width : image.height;
  const span = right ? image.height : image.width;
  const reach = new Uint16Array(total);
  const solid = (i: number, j: number) =>
    image.data[(right ? j * image.width + i : i * image.width + j) * 4 + 3] >= 128;
  for (let i = 0; i < total; i++) {
    let lo = 0, hi = span - 1;
    while (lo < span && !solid(i, lo)) lo++;
    while (hi >= lo && !solid(i, hi)) hi--;
    reach[i] = hi - lo + 1;
  }

  // The shoulder is the last broad section before the run of narrow
  // sections. A central notch, rounded end or short tab is not a tail.
  let body = total;
  while (body && reach[body - 1] <= span * .68) body--;
  const length = total - body;
  if (body < 8 || span < 8 || length < Math.max(5, body * .025)) return;
  if (reach[body - 1] - reach[body] < span * .1) return;
  for (let i = Math.floor(body * .15); i < body * .85; i++) {
    if (reach[i] < span * .85) return;
  }
  const thickness = reach[body + Math.floor(length / 2)];
  if (thickness < 3) return;
  for (let i = body + Math.ceil(length * .15); i < body + length * .85; i++) {
    if (Math.abs(reach[i] - thickness) > Math.max(2, thickness * .08)) return;
  }

  const bodyWidth = right ? body : image.width, bodyHeight = right ? image.height : body;
  // Apply the same one-strip, outer corners and fold checks as manual input.
  const check = checkCableImage(image, bodyWidth, bodyHeight);
  if (check.kind === "blocked" || (check.kind === "detected" && check.outline.margin)) return;
  return { side, bodyWidth, bodyHeight, total, check };
}

export function detectTail(image: Pixels): TailReading | undefined {
  const right = readEdge(image, "right"), bottom = readEdge(image, "bottom");
  if (right && bottom) return;
  return right ?? bottom;
}

// One common scale must explain the body and spread. Prefer a nearby
// nominal millimetre only when it yields the very same PNG split.
export function estimateTailMm(
  reading: TailReading, w: number, h: number, pixelWidth: number, pixelHeight: number,
): number | undefined {
  const { side, bodyWidth, bodyHeight, total } = reading;
  if (!(w > 0 && h > 0) || !matchesAspect(bodyWidth, bodyHeight, w, h)) return;
  const body = side === "right" ? bodyWidth : bodyHeight;
  const size = side === "right" ? w : h;
  const measured = size * (total - body) / body;
  // A visible extra pixel can represent an intentional fractional length.
  // Only snap sub-pixel differences, bounded to a tenth of a millimetre.
  const tolerance = Math.min(.1, size / body);
  for (const value of [Math.round(measured), Number(measured.toFixed(3)), Number(measured.toFixed(6))]) {
    if (value <= 0 || Math.abs(value - measured) >= tolerance) continue;
    if (Math.round(total * size / (size + value)) !== body) continue;
    const page = unfoldedSize(w, h, side, value);
    if (matchesAspect(pixelWidth, pixelHeight, page.width, page.height) && validCableSize(w, h, side, value)) {
      return value;
    }
  }
}
