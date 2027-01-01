import { measureOutline, type Outline, type Pixels } from "./outline";

export type CableCheck =
  | { kind: "blocked"; reason: "vertical" | "multiple" | "shape" | "tail" | "empty" }
  | { kind: "confirm"; radiusPx: number; marked: boolean }
  | { kind: "detected"; outline: Extract<Outline, { kind: "rectangle" }>; marked: boolean };

// A series of repeated strokes across the middle, distinct from both sides
// of the line. No colour, brand, name or printer-specific assumptions.
function hasDashes(image: Pixels, width: number, height: number, vertical: boolean) {
  const along = vertical ? height : width, across = vertical ? width : height;
  const gap = Math.max(2, Math.round(across * 0.025));
  const at = (x: number, y: number) => 4 * (vertical ? x * image.width + y : y * image.width + x);
  const d = image.data;
  for (let y = Math.max(gap, Math.floor(across * .48)); y <= Math.min(across - gap - 1, Math.ceil(across * .52)); y++) {
    let first = -1, last = -1, strokes = 0, marked = 0, wasInk = false;
    for (let x = Math.floor(along * .04); x < along * .96; x++) {
      const mid = at(x, y), up = at(x, y - gap), down = at(x, y + gap);
      let ink = false;
      for (let c = 0; c < 4; c++) {
        if (Math.abs(d[mid + c] - d[up + c]) > 18 && Math.abs(d[mid + c] - d[down + c]) > 18) {
          ink = true;
          break;
        }
      }
      if (ink) {
        if (!wasInk) strokes++;
        if (first < 0) first = x;
        last = x;
        marked++;
      }
      wasInk = ink;
    }
    if (strokes >= 4 && marked >= along * .15 && last - first >= along * .68) return true;
  }
  return false;
}

// Only accept an unfolded PNG with one narrower, connected strip on the
// specified edge. A second pad, offset second body or solid spread is not
// a blank tail. Dimensions are supplied by the maker, never inferred here.
function hasSingleTail(image: Pixels, w: number, h: number) {
  const right = w < image.width;
  const start = right ? w : h, end = right ? image.width : image.height;
  const span = right ? h : w;
  const solid = (i: number, j: number) =>
    image.data[4 * (right ? j * image.width + i : i * image.width + j) + 3] >= 128;
  if (end - start < 3) return false;
  let first = -1, last = -1;
  for (let i = start + 1; i < end; i++) {
    let lo = 0, hi = span - 1;
    while (lo < span && !solid(i, lo)) lo++;
    while (hi >= 0 && !solid(i, hi)) hi--;
    if (hi < lo) return i >= end - 2 && first >= 0;
    if (hi - lo + 1 > span * .68) return false;
    for (let j = lo; j <= hi; j++) if (!solid(i, j)) return false;
    if (i === start + 1) {
      first = lo;
      last = hi;
      const center = (lo + hi) >> 1;
      if (!solid(start - 1, center) || !solid(start, center)) return false;
    }
    if (lo < first - 2 || hi > last + 2 || hi < first || lo > last) return false;
  }
  return first >= 0;
}

// A one-pixel fringe on a tight arc can fail the strict primary fit. Test
// the four diagonals and the rest of the perimeter before offering a manual
// choice. A free-hand outline must not become a rectangle via that choice.
function confirmableRadius(image: Pixels, w: number, h: number) {
  const short = Math.min(w, h);
  const radii: number[] = [];
  for (const right of [false, true]) for (const bottom of [false, true]) {
    const solid = (x: number, y: number) =>
      image.data[4 * ((bottom ? h - 1 - y : y) * image.width + (right ? w - 1 - x : x)) + 3] >= 128;
    let diagonal = 0;
    while (diagonal < short / 2 && !solid(diagonal, diagonal)) diagonal++;
    const radius = diagonal / (1 - Math.SQRT1_2);
    if (radius > short * .42) return;
    radii.push(radius);
    for (const horizontal of [false, true]) {
      const limit = (horizontal ? w : h) * .4;
      const depth = Math.floor((horizontal ? h : w) / 2);
      for (let x = 2; x < limit; x++) {
        let y = 0;
        while (y < depth && !(horizontal ? solid(x, y) : solid(y, x))) y++;
        if (y === depth || y > radius + 2) return;
        if (x < radius || y > 2) {
          const error = Math.hypot(Math.max(0, radius - x - .5), radius - y) - radius;
          if (Math.abs(error) > 2.5) return;
        }
      }
    }
  }
  const mean = radii.reduce((a, b) => a + b) / radii.length;
  if (Math.max(...radii) - Math.min(...radii) <= Math.max(4, mean * .25)) return mean;
}

export function checkCableImage(image: Pixels, w = image.width, h = image.height): CableCheck {
  if (w < 4 || h < 4 || w > image.width || h > image.height ||
      (w < image.width && h < image.height)) return { kind: "blocked", reason: "shape" };
  const spread = w < image.width || h < image.height;
  if (spread && !hasSingleTail(image, w, h)) return { kind: "blocked", reason: "tail" };
  const inside = (x: number, y: number) =>
    image.data[4 * (Math.floor(y * h) * image.width + Math.floor(x * w)) + 3] >= 128;
  if (inside(.2, .04) !== inside(.8, .04) && inside(.2, .96) !== inside(.8, .96) &&
      inside(.2, .04) !== inside(.2, .96)) return { kind: "blocked", reason: "multiple" };
  if (hasDashes(image, w, h, true)) return { kind: "blocked", reason: "vertical" };
  const marked = hasDashes(image, w, h, false);
  const pixels = { width: w, height: h, data: image.data };
  let outline = measureOutline(pixels, false, image.width);
  if (outline.kind === "unknown" && outline.reason === "uneven") {
    outline = measureOutline(pixels, true, image.width);
  }
  if (outline.kind === "rectangle") return { kind: "detected", outline, marked };
  if (outline.reason === "empty" || outline.reason === "multiple") return { kind: "blocked", reason: outline.reason };
  const radiusPx = outline.reason === "uneven" ? confirmableRadius(image, w, h) : undefined;
  if (radiusPx !== undefined) return { kind: "confirm", radiusPx, marked };
  return { kind: "blocked", reason: "shape" };
}
